/**
 * The human's kick assist (Milestone 3, step 6). When a person lets go of Pass, Through or Long, the ball goes to the
 * teammate best lined up with the stick, using the same pass maths as the computer players (kickmath.ts: where the ball
 * really leaves from, the receiver led by the time the ball takes) and the same error model, with the passer's own ratings.
 * Shoot keeps the stick's direction (with the error model; no aim help). A finesse (Round 7, section F) is sent off that line by its own
 * bend, so that it bends back onto it where it meets the goal line: the stick says where it ends up, the bend says how it gets there.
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
import { passLaunchSpeed, passSpeedAfter, passStopTime, passTime } from '../ballphysics';
import type { Rng } from '../rng';
import { wrapPi, type KickKind, type Player } from '../world';
import { naturalCurl, type KickStyle } from '../strike';
import {
  aimFrom,
  errorSigma,
  finesseTurn,
  kickOrigin,
  HOLD_STEPS,
  launchSpeeds,
  longLanding,
  planLong,
  planThrow,
  throwLanding,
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
  /**
   * A ground ball arrives at the receiver at a speed in this band (m/s), else the power is moved to its edge. The slow end is 8 m/s
   * (it was 4): a ball that creeps in takes two seconds over twenty metres and is cut out or left short; the fast end is 14 (it was 18):
   * a receiver running onto a ball adds his own speed to it, and the world bounces anything over 22 m/s relative off him.
   */
  minArrive: 8,
  maxArrive: 14,
  /** A lofted ball keeps the person's hold while it lands within this share of the distance of the receiver's place. */
  longTolerance: 0.25,
  /** How far beyond the receiver a through ball is aimed (m). */
  throughAhead: 5,
  /** The distance (m) taken for the error of a pass that goes nowhere in particular. */
  freeRange: 20,
  /**
   * Open players first: an opponent nearer than `laneClear` m to the line from the passer to the teammate (or standing on the teammate)
   * adds up to `lanePenalty` to his score, so of two teammates the stick points at about equally, the open one gets the ball. A loft goes
   * over the lane, so for a lofted ball only an opponent on the receiver himself counts.
   */
  laneClear: 3.5,
  lanePenalty: 0.7,
  /** A lofted ball is not for a teammate nearer than this (m); a through ball not for one more than `throughBehind` m behind the passer. */
  longMinRange: 12,
  throughBehind: 2,
  /**
   * The preview's steadiness (human.ts): the teammate who is the target stays the target unless another's score is better by more than
   * `hysteresis` (the score runs about 0 to 1.5), and after the target changes it stays for at least `dwellSteps` steps (15 = a quarter of
   * a second) unless he stops being a candidate at all. So with a steady stick the target changes at most once per quarter second.
   */
  hysteresis: 0.08,
  dwellSteps: 15,
  /**
   * The pass assist steadies the passer's aim: a ball sent to a chosen teammate has this share of the usual angular error (the same error
   * model, the passer's own ratings, the pressure on him, his body angle and so on all still count, the whole spread is just smaller).
   * Without it a 60-rated passer put one pass in six more than 4 m wide of a teammate 17 m away, which no receiver can reach.
   */
  errorShare: 0.5,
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
  /** A shot struck as a finesse or a chip (Round 7, section F), and a finesse's way, settled here (+1 it bends left, -1 right). Absent: plain. */
  style?: KickStyle;
  curl?: number;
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

/** A teammate the stick points at, with his score (lower is better). */
export interface ReceiverScore {
  index: number;
  score: number;
}

/**
 * The smallest distance (m) any opponent has to the line from (ox, oy) to (tx, ty), looked at from 1.5 m out (the passer's own
 * marker is not "in the lane") to `tail` m beyond the teammate (so an opponent standing on him counts).
 */
export function laneClearance(m: AiMatch, team: number, ox: number, oy: number, tx: number, ty: number, tail = 1.5): number {
  const dx = tx - ox;
  const dy = ty - oy;
  const D = Math.hypot(dx, dy) || 1;
  const ux = dx / D;
  const uy = dy / D;
  let best = Infinity;
  for (const p of m.world.players) {
    if (!p.active || p.team === team) continue;
    const rx = p.x - ox;
    const ry = p.y - oy;
    const s = rx * ux + ry * uy;
    if (s < 1.5 || s > D + tail) continue;
    best = Math.min(best, Math.hypot(rx - ux * s, ry - uy * s));
  }
  return best;
}

/** Every teammate the stick (or the way he faces) points at for this kind of kick, and his score: angle / cone + distance weight + a lane penalty. */
export function receiverScores(m: AiMatch, index: number, aim: number, kind: KickKind = 'pass'): ReceiverScore[] {
  const w = m.world;
  const me = w.players[index] as Player;
  const cone = (ASSIST.coneDeg * Math.PI) / 180;
  const dir = m.attackDir[me.team] as number;
  const out: ReceiverScore[] = [];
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
    if (kind === 'long' && d < ASSIST.longMinRange) continue;
    if (kind === 'through' && dx * dir < -ASSIST.throughBehind) continue;
    const angle = Math.abs(wrapPi(Math.atan2(dy, dx) - aim));
    if (angle > cone) continue;
    // a loft is cut out only where it comes down: an opponent standing on the receiver
    const clear = kind === 'long' ? laneClearance(m, me.team, mate.x - 3, mate.y, mate.x, mate.y, 0.5) : laneClearance(m, me.team, me.x, me.y, mate.x, mate.y);
    const blocked = clear >= ASSIST.laneClear ? 0 : 1 - clear / ASSIST.laneClear;
    out.push({ index: i, score: angle / cone + (ASSIST.distanceWeight * d) / ASSIST.maxRange + ASSIST.lanePenalty * blocked });
  }
  return out;
}

/**
 * The teammate this kick would go to, or -1: the best score among the teammates inside the cone round `aim`. `incumbent` is the
 * teammate who is the target now (the preview's state): he keeps it unless another is better by `ASSIST.hysteresis`, and with
 * `hold` he keeps it whatever (the dwell time after a change), as long as he is still a candidate.
 */
export function pickReceiver(m: AiMatch, index: number, aim: number, kind: KickKind = 'pass', incumbent = -1, hold = false): number {
  const all = receiverScores(m, index, aim, kind);
  let best = -1;
  let bestScore = Infinity;
  let inc = Infinity;
  for (const c of all) {
    if (c.score < bestScore) {
      bestScore = c.score;
      best = c.index;
    }
    if (c.index === incumbent) inc = c.score;
  }
  if (incumbent >= 0 && Number.isFinite(inc) && (hold || bestScore > inc - ASSIST.hysteresis)) return incumbent;
  return best;
}

/** The direction (rad) a kick is aimed along: the stick, or the way he faces when it is at rest. */
export function aimOf(me: Player, stickX: number, stickY: number): number {
  return Math.hypot(stickX, stickY) > SIM.player.stickDeadzone ? Math.atan2(stickY, stickX) : me.heading;
}

/** Where a teammate will be in `t` seconds: running on the way he runs, but no further than the place a computer teammate is heading for. */
function mateAt(m: AiMatch, index: number, mate: Player, t: number): { x: number; y: number } {
  if (mate.speed <= 1.2) return { x: mate.x, y: mate.y };
  let travel = mate.speed * t;
  const brain = m.brains?.teams[mate.team as 0 | 1].players[index % STARTERS];
  if (brain && brain.moving && (m.control?.humanOf(index) ?? -1) < 0 && index % STARTERS !== 0) {
    travel = Math.min(travel, Math.hypot(brain.tx - mate.x, brain.ty - mate.y));
  }
  return { x: mate.x + Math.cos(mate.heading) * travel, y: mate.y + Math.sin(mate.heading) * travel };
}

/**
 * What happens to a kick the player at `index` lets go of. `stickX`/`stickY` is his stick at that moment, `power` the power
 * his hold gave. The random numbers come from `rng`, drawn in a fixed order (two for the error).
 */
export function assistKick(m: AiMatch, index: number, kindIn: KickKind, stickX: number, stickY: number, power: number, rng: Rng, throwIn = false, forced?: number, shot?: { style: 'power' | 'finesse' | 'chip'; curl: number }): KickAssist {
  // a throw-in's throw: whatever button he used, it is a pass, aimed at the teammate best lined up, with the throw's own flight
  const kind: KickKind = throwIn ? 'pass' : kindIn;
  const w = m.world;
  const me = w.players[index] as Player;
  const aim = aimOf(me, stickX, stickY);
  const body: Body = { x: me.x, y: me.y, heading: me.heading, speed: me.speed, strongFoot: me.strongFoot, shotMax: w.bodyOf(me).shotMax };
  const out: KickAssist = { dx: Math.cos(aim), dy: Math.sin(aim), power, receiver: -1, ax: Number.NaN, ay: Number.NaN, eta: 0 };
  let range: number = ASSIST.freeRange;

  if (kind === 'shoot') {
    const dir = m.attackDir[me.team] as number;
    range = Math.hypot((L / 2) * dir - me.x, me.y);
    if (shot?.style === 'chip') out.style = 'chip';
    if (shot?.style === 'finesse') {
      out.style = 'finesse';
      const o = kickOrigin(body, 'shoot', out.dx, out.dy);
      out.curl = shot.curl !== 0 ? Math.sign(shot.curl) : naturalCurl(o.x, o.y, out.dx, out.dy, me.strongFoot);
      // where the stick's line meets the goal line he attacks (no further than 40 m): the bend brings the ball back onto it there
      const gx = (L / 2) * dir;
      if (out.dx * dir > 0.05) {
        const along = Math.min(40, (gx - o.x) / out.dx);
        const turn = along > 2 ? finesseTurn(Math.max(1, Math.round(clamp(power, 0, 1) * HOLD_STEPS.shoot)), along, body.shotMax, out.curl) : null;
        if (turn !== null) {
          const d = rotate(out.dx, out.dy, turn);
          out.dx = d.x;
          out.dy = d.y;
        }
      }
    }
  } else {
    // `forced`: the target the preview showed (human.ts), so what was shown is what the ball goes to
    const r = forced !== undefined ? forced : pickReceiver(m, index, aim, kind);
    if (r >= 0) {
      out.receiver = r;
      range = throwIn ? planAssistedThrow(body, w.players[r] as Player, power, out) : planAssisted(m, body, kind, r, power, out);
    }
  }

  const sigma = (out.receiver >= 0 ? ASSIST.errorShare : 1) * errorSigma({
    kind,
    rating: ratingOf(me, kind === 'shoot' ? 'shooting' : 'passing'),
    bodyAngle: Math.abs(wrapPi(Math.atan2(out.dy, out.dx) - me.heading)),
    power: out.power,
    pressure: nearestOpponent(m, me),
    weak: weakShare(me, out.dx, out.dy),
    sprint: sprintShare(me),
    stamina: me.stamina,
    range,
    style: out.style,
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
  const lead = (t: number) => {
    const at = mateAt(m, r, mate, t);
    return { x: clamp(at.x + ux * ahead, -L / 2 - 1, L / 2 + 1), y: clamp(at.y + uy * ahead, -W / 2 - 1, W / 2 + 1) };
  };

  if (kind === 'long') return planAssistedLong(body, mate, vx, vy, power, out);

  let p = power;
  let t = 0;
  let a = aimFrom(body, kind, mate.x, mate.y);
  let ax = mate.x;
  let ay = mate.y;
  for (let i = 0; i < 5; i++) {
    const d = Math.hypot(ax - a.ox, ay - a.oy);
    let v0 = launchSpeeds(kind, p).h;
    const arrive = passSpeedAfter(v0, d);
    if (arrive < ASSIST.minArrive) p = powerForSpeed(kind, passLaunchSpeed(ASSIST.minArrive, d));
    else if (arrive > ASSIST.maxArrive) p = powerForSpeed(kind, passLaunchSpeed(ASSIST.maxArrive, d));
    v0 = launchSpeeds(kind, p).h;
    const tt = passTime(v0, d);
    t = Number.isFinite(tt) ? tt : passStopTime(v0);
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
