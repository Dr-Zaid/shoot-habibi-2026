/**
 * The human's kick assist (Milestone 3, step 6). When a person lets go of Pass, Through or Long, the ball goes to the
 * teammate best lined up with the stick, using the same pass maths as the computer players (kickmath.ts: where the ball
 * really leaves from, the receiver led by the time the ball takes) and the same error model, with the passer's own ratings.
 * Shoot keeps the stick's direction (with the error model; no aim help).
 *
 * The rules, in one place:
 *  - Direction: a teammate inside a cone round the stick (round the way he faces if the stick is at rest) is chosen by
 *    `angle / cone + distanceWeight x distance / maxRange` (the lowest wins), so of two players equally lined up the nearer
 *    one gets it. The keeper is never chosen. Nobody in the cone: the stick's direction, with the error.
 *  - Power: the power the person gave (the hold) is kept as long as the ball would reach the receiver at a speed between
 *    `minArrive` and `maxArrive`; outside that (a ball that dies short, or one that would arrive wildly hard) it is moved to the
 *    nearest edge. A lofted ball keeps the person's hold while it would land within `longTolerance` of the receiver's place,
 *    otherwise it takes the hold that lands on him.
 *  - A through ball is aimed `throughAhead` metres beyond the receiver's place at arrival, along the way he runs (towards the
 *    goal he attacks if he stands still): a pass into space ahead of a runner.
 *  - Error: `errorSigma` of the kick (passing or shooting rating, body angle, power, nearest opponent, weaker foot, sprint,
 *    tiredness, range), drawn from the human control's own generator.
 */
import { STARTERS } from '../../data/team';
import { SIM } from '../config';
import type { Rng } from '../rng';
import { wrapPi, type KickKind, type Player } from '../world';
import {
  aimFrom,
  errorSigma,
  HOLD_STEPS,
  launchSpeeds,
  longLanding,
  planLong,
  planThrow,
  rollSpeedAfter,
  throwLanding,
  rollTime,
  rotate,
  sampleError,
  weakShare,
  type Body,
} from './kickmath';
import type { AiMatch } from './team';
import { AI } from './tuning';

export const ASSIST = {
  /** Half the width of the cone round the stick (degrees). */
  coneDeg: 50,
  /** Teammates nearer or further than this (m) are not looked at. */
  minRange: 4,
  maxRange: 55,
  /** Of two teammates equally lined up, how much the further one loses: score = angle / cone + this x distance / maxRange. */
  distanceWeight: 0.5,
  /** A ground ball arrives at the receiver at a speed in this band (m/s), else the power is moved to its edge. */
  minArrive: 4,
  maxArrive: 18,
  /** A lofted ball keeps the person's hold while it lands within this share of the distance of the receiver's place. */
  longTolerance: 0.25,
  /** How far beyond the receiver a through ball is aimed (m). */
  throughAhead: 5,
  /** The distance (m) taken for the error of a pass that goes nowhere in particular. */
  freeRange: 20,
} as const;

const DT = SIM.dt;
const K = SIM.kick;
const L = SIM.pitch.length;
const W = SIM.pitch.width;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** What the assist decided for one kick. */
export interface KickAssist {
  /** The unit direction to send the ball (the error included). */
  dx: number;
  dy: number;
  /** The power (0..1) to kick with. */
  power: number;
  /** The teammate aimed at (world index), or -1 when the kick goes where the stick points. */
  receiver: number;
  /** Where the ball should arrive (NaN without a receiver) and the seconds it takes after contact. */
  ax: number;
  ay: number;
  eta: number;
}

/** The longest hold of each button in seconds. */
function holdSeconds(kind: KickKind): number {
  return kind === 'shoot' ? K.shootHold : kind === 'long' ? K.longHold : K.passHold;
}

/** The power (0..1) a button held for `seconds` gives. */
export function powerOfHold(kind: KickKind, seconds: number): number {
  return clamp(seconds / holdSeconds(kind), 0, 1);
}

/** The ground power (0..1) of a pass or through ball that leaves at `speed` m/s. */
function powerForSpeed(kind: KickKind, speed: number): number {
  const base = kind === 'through' ? speed / K.throughFactor : speed;
  return clamp((base - K.passMin) / (K.passMax - K.passMin), 0, 1);
}

const ratingOf = (p: Player, key: string) => p.ratings[key] ?? AI.error.defaultRating;
const sprintShare = (p: Player) => clamp((p.speed - SIM.player.closeSpeed) / (SIM.player.sprintSpeed - SIM.player.closeSpeed), 0, 1);

function nearestOpponent(m: AiMatch, me: Player): number {
  let d = Infinity;
  for (const p of m.world.players) if (p.active && p.team !== me.team) d = Math.min(d, Math.hypot(p.x - me.x, p.y - me.y));
  return d;
}

/** The teammate best lined up with the direction `aim` (rad) from this player, or -1. */
export function pickReceiver(m: AiMatch, index: number, aim: number): number {
  const w = m.world;
  const me = w.players[index] as Player;
  const cone = (ASSIST.coneDeg * Math.PI) / 180;
  let best = -1;
  let bestScore = Infinity;
  const base = me.team * STARTERS;
  for (let slot = 1; slot < STARTERS; slot++) {
    const i = base + slot;
    if (i === index) continue;
    const mate = w.players[i] as Player;
    if (!mate.active) continue;
    const dx = mate.x - me.x;
    const dy = mate.y - me.y;
    const d = Math.hypot(dx, dy);
    if (d < ASSIST.minRange || d > ASSIST.maxRange) continue;
    const angle = Math.abs(wrapPi(Math.atan2(dy, dx) - aim));
    if (angle > cone) continue;
    const score = angle / cone + (ASSIST.distanceWeight * d) / ASSIST.maxRange;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

/**
 * What happens to a kick the player at `index` lets go of. `stickX`/`stickY` is his stick at that moment, `power` the power
 * his hold gave. The random numbers come from `rng`, drawn in a fixed order (two for the error).
 */
export function assistKick(m: AiMatch, index: number, kindIn: KickKind, stickX: number, stickY: number, power: number, rng: Rng, throwIn = false): KickAssist {
  // a throw-in's throw: whatever button he used, it is a pass, aimed at the teammate best lined up, with the throw's own flight
  const kind: KickKind = throwIn ? 'pass' : kindIn;
  const w = m.world;
  const me = w.players[index] as Player;
  const stick = Math.hypot(stickX, stickY);
  const aim = stick > SIM.player.stickDeadzone ? Math.atan2(stickY, stickX) : me.heading;
  const body: Body = { x: me.x, y: me.y, heading: me.heading, speed: me.speed, strongFoot: me.strongFoot };
  const out: KickAssist = { dx: Math.cos(aim), dy: Math.sin(aim), power, receiver: -1, ax: Number.NaN, ay: Number.NaN, eta: 0 };
  let range: number = ASSIST.freeRange;

  if (kind === 'shoot') {
    const dir = m.attackDir[me.team] as number;
    range = Math.hypot((L / 2) * dir - me.x, me.y);
  } else {
    const r = pickReceiver(m, index, aim);
    if (r >= 0) {
      out.receiver = r;
      range = throwIn ? planAssistedThrow(body, w.players[r] as Player, power, out) : planAssisted(m, body, kind, r, power, out);
    }
  }

  const sigma = errorSigma({
    kind,
    rating: ratingOf(me, kind === 'shoot' ? 'shooting' : 'passing'),
    bodyAngle: Math.abs(wrapPi(Math.atan2(out.dy, out.dx) - me.heading)),
    power: out.power,
    pressure: nearestOpponent(m, me),
    weak: weakShare(me, out.dx, out.dy),
    sprint: sprintShare(me),
    stamina: me.stamina,
    range,
  });
  const d = rotate(out.dx, out.dy, sampleError(rng, sigma));
  out.dx = d.x;
  out.dy = d.y;
  return out;
}

/** Aims a pass, through ball or lofted ball at teammate `r` into `out` (direction, power, where and when it arrives); returns the distance to travel. */
function planAssisted(m: AiMatch, body: Body, kind: KickKind, r: number, power: number, out: KickAssist): number {
  const mate = m.world.players[r] as Player;
  const moving = mate.speed > 1.2;
  const runDir = moving ? mate.heading : (m.attackDir[mate.team] as number) > 0 ? 0 : Math.PI;
  const ux = Math.cos(runDir);
  const uy = Math.sin(runDir);
  const vx = moving ? ux * mate.speed : 0;
  const vy = moving ? uy * mate.speed : 0;
  const ahead = kind === 'through' ? ASSIST.throughAhead : 0;
  const lead = (t: number) => ({
    x: clamp(mate.x + vx * t + ux * ahead, -L / 2 - 1, L / 2 + 1),
    y: clamp(mate.y + vy * t + uy * ahead, -W / 2 - 1, W / 2 + 1),
  });

  if (kind === 'long') return planAssistedLong(body, mate, vx, vy, power, out);

  let p = power;
  let t = 0;
  let a = aimFrom(body, kind, mate.x, mate.y);
  let ax = mate.x;
  let ay = mate.y;
  for (let i = 0; i < 5; i++) {
    const d = Math.hypot(ax - a.ox, ay - a.oy);
    let v0 = launchSpeeds(kind, p).h;
    const arrive = rollSpeedAfter(v0, d);
    if (arrive < ASSIST.minArrive) p = powerForSpeed(kind, Math.sqrt(ASSIST.minArrive * ASSIST.minArrive + 2 * SIM.ball.rollDecel * d));
    else if (arrive > ASSIST.maxArrive) p = powerForSpeed(kind, Math.sqrt(ASSIST.maxArrive * ASSIST.maxArrive + 2 * SIM.ball.rollDecel * d));
    v0 = launchSpeeds(kind, p).h;
    const tt = rollTime(v0, d);
    t = Number.isFinite(tt) ? tt : v0 / SIM.ball.rollDecel;
    const l = lead(t);
    ax = l.x;
    ay = l.y;
    a = aimFrom(body, kind, ax, ay);
  }
  out.dx = a.dx;
  out.dy = a.dy;
  out.power = p;
  out.ax = ax;
  out.ay = ay;
  out.eta = t;
  return Math.hypot(ax - a.ox, ay - a.oy);
}

/** Aims a throw-in's throw at teammate `mate` into `out`: the person's hold is kept while the throw would come down near him, else the hold that does. */
function planAssistedThrow(body: Body, mate: Player, power: number, out: KickAssist): number {
  const moving = mate.speed > 1.2;
  const vx = moving ? Math.cos(mate.heading) * mate.speed : 0;
  const vy = moving ? Math.sin(mate.heading) * mate.speed : 0;
  const plan = planThrow(body, mate.x, mate.y, vx, vy);
  if (!plan.feasible) {
    // too far (or too near) for any throw to come down on him: it goes at him with the power the person gave
    const a = aimFrom(body, 'pass', mate.x, mate.y);
    out.dx = a.dx;
    out.dy = a.dy;
    out.ax = mate.x;
    out.ay = mate.y;
    out.eta = 0;
    return Math.hypot(mate.x - a.ox, mate.y - a.oy);
  }
  const steps = clamp(Math.round(power * HOLD_STEPS.pass), 1, HOLD_STEPS.pass);
  const land = throwLanding(steps);
  if (steps >= 2 && Math.abs(land.d - plan.distance) <= ASSIST.longTolerance * plan.distance) {
    const ax = clamp(mate.x + vx * land.t, -L / 2 - 1, L / 2 + 1);
    const ay = clamp(mate.y + vy * land.t, -W / 2 - 1, W / 2 + 1);
    const a = aimFrom(body, 'pass', ax, ay);
    out.dx = a.dx;
    out.dy = a.dy;
    out.ax = ax;
    out.ay = ay;
    out.eta = land.t;
    return Math.hypot(ax - a.ox, ay - a.oy);
  }
  out.dx = plan.dx;
  out.dy = plan.dy;
  out.power = plan.power;
  out.ax = plan.ax;
  out.ay = plan.ay;
  out.eta = plan.eta;
  return plan.distance;
}

function planAssistedLong(body: Body, mate: Player, vx: number, vy: number, power: number, out: KickAssist): number {
  const plan = planLong(body, mate.x, mate.y, vx, vy);
  if (!plan.feasible) {
    // too close (or too far) for a loft to land on him: it goes at him with the power the person gave
    const a = aimFrom(body, 'long', mate.x, mate.y);
    out.dx = a.dx;
    out.dy = a.dy;
    out.ax = mate.x;
    out.ay = mate.y;
    out.eta = 0;
    return Math.hypot(mate.x - a.ox, mate.y - a.oy);
  }
  const steps = clamp(Math.round(power * HOLD_STEPS.long), 1, HOLD_STEPS.long);
  const land = longLanding(steps);
  if (steps >= 6 && Math.abs(land.d - plan.distance) <= ASSIST.longTolerance * plan.distance) {
    // the person's hold lands close enough to him: keep it, and lead him by the time that ball takes
    const ax = clamp(mate.x + vx * land.t, -L / 2 - 1, L / 2 + 1);
    const ay = clamp(mate.y + vy * land.t, -W / 2 - 1, W / 2 + 1);
    const a = aimFrom(body, 'long', ax, ay);
    out.dx = a.dx;
    out.dy = a.dy;
    out.ax = ax;
    out.ay = ay;
    out.eta = land.t;
    return Math.hypot(ax - a.ox, ay - a.oy);
  }
  out.dx = plan.dx;
  out.dy = plan.dy;
  out.power = plan.power;
  out.ax = plan.ax;
  out.ay = plan.ay;
  out.eta = plan.eta;
  return plan.distance;
}

/** Steps from letting go to the ball being picked up, for the pass record's life: the kick's contact delay plus the flight and some slack. */
export function passLifeSteps(kind: KickKind, eta: number): number {
  return Math.max(1, Math.round(K.contact[kind] / DT)) + Math.round((eta + 3) / DT);
}
