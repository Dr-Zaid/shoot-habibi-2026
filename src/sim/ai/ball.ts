/**
 * The computer player with and against the ball (Milestone 3, step 3).
 *
 *  - The carrier weighs his options (a pass to each teammate he considers, a lofted ball, a shot, a clearance, a dribble
 *    in a few directions), each as a value: the chance it works times what the ball is worth where it ends up, plus the
 *    chance it fails times what losing the ball there costs (`valueAt`, `lossAt`). He takes the best, with a little
 *    noise. A kick is made through the world's own rules: the button is held for the hold time that gives the power
 *    (kickmath.ts) and let go with the stick on the aim, turned by the random error of the error model.
 *  - A defender's standing tackle is defend.ts; his slide is here (`wantsSlide`).
 *  - A receiver runs to where the ball will be (`interceptPoint`).
 * Everything here ends in a SimInput: a stick, a sprint amount and buttons held then let go.
 */
import { STARTERS, type TeamStyle } from '../../data/team';
import { SIM } from '../config';
import { passStopTime, passTime, pathOf } from '../ballphysics';
import { tiredFactor } from '../body';
import type { Rng } from '../rng';
import { turnRate, wrapPi, type Player, type SimInput } from '../world';
import {
  aimFrom,
  chanceWithin,
  errorSigma,
  computerShootScale,
  kickAt,
  launchSpeeds,
  longLanding,
  planLong,
  planPass,
  planThrow,
  phi,
  planShot,
  HOLD_STEPS,
  planChip,
  planFinesse,
  finesseTurn,
  shotAt,
  powerOfSteps,
  throwLanding,
  rotate,
  sampleError,
  weakShare,
  type Body,
  type KickPlan,
} from './kickmath';
import { defendDraw, standTackle } from './defend';
import { planCross } from './air';
import { receiverOffside } from './onside';
import { setMove } from './steer';
import { levelOf, type AiMatch, type KickAct, type PlayerBrain, type TeamBrain } from './team';
import { AI, DIFFICULTY, STYLE, type DifficultyValues } from './tuning';
import { naturalCurl } from '../strike';
import { SHOT_STYLE } from './shotstyle';

const L = SIM.pitch.length;
const W = SIM.pitch.width;
const B = AI.ball;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

export function difficultyOf(m: AiMatch, team: number): DifficultyValues {
  return DIFFICULTY[levelOf(m, team)];
}

// ------------------------------------------------------------------ what a place is worth

/** What the ball is worth at a place for the team attacking in direction `dir`: 0 on its own goal line, about 0.88 from 13 m out from the other. */
export function valueAt(x: number, dir: number): number {
  const u = clamp((x * dir) / (L / 2), -1, 1);
  return (Math.min(u, 0.75) + 1) / 2;
}

/** What losing the ball there costs: -1 on its own goal line, about -0.3 in the other half's far end. */
export function lossAt(x: number, dir: number): number {
  const v = valueAt(x, dir);
  return -(0.3 + 0.7 * (1 - v) * (1 - v));
}

// ------------------------------------------------------------------ what he sees

interface Opp {
  index: number;
  x: number;
  y: number;
  gk: boolean;
}

export interface Ctx {
  m: AiMatch;
  t: TeamBrain;
  slot: number;
  index: number;
  me: Player;
  body: Body;
  dir: number;
  opps: Opp[];
  /** Distance to the nearest opponent (m). */
  near: number;
  diff: DifficultyValues;
  /** How his team plays now (tempo, directness). */
  style: TeamStyle;
}

export function buildCtx(m: AiMatch, t: TeamBrain, slot: number): Ctx {
  const w = m.world;
  const index = t.base + slot;
  const me = w.players[index] as Player;
  const oppBase = (1 - t.team) * STARTERS;
  const opps: Opp[] = [];
  let near = Infinity;
  for (let s = 0; s < STARTERS; s++) {
    const p = w.players[oppBase + s] as Player;
    if (!p.active) continue;
    opps.push({ index: oppBase + s, x: p.x, y: p.y, gk: s === 0 });
    near = Math.min(near, Math.hypot(p.x - me.x, p.y - me.y));
  }
  return {
    m,
    t,
    slot,
    index,
    me,
    body: { x: me.x, y: me.y, heading: me.heading, speed: me.speed, strongFoot: me.strongFoot, shotMax: w.bodyOf(me).shotMax },
    dir: m.attackDir[t.team] as number,
    opps,
    near,
    diff: difficultyOf(m, t.team),
    style: t.style,
  };
}

/**
 * What the carrier will be like at the moment he lets go of the button, `steps` steps from now: he turns towards the aim at
 * his turn rate while he charges (the stick is on the aim) and slows towards a walk. So a long charge cancels a bad body angle.
 */
function atRelease(p: Player, angle: number, steps: number): { bodyAngle: number; sprint: number } {
  const t = steps * SIM.dt;
  const bodyAngle = Math.max(0, Math.abs(angle) - turnRate(p.speed) * t);
  const speed = Math.max(Math.min(p.speed, SIM.player.closeSpeed), p.speed - SIM.player.decel * t);
  return { bodyAngle, sprint: clamp((speed - SIM.player.closeSpeed) / (SIM.player.sprintSpeed - SIM.player.closeSpeed), 0, 1) };
}

const ratingOf = (p: Player, key: string) => p.ratings[key] ?? AI.error.defaultRating;
const sprintShare = (p: Player) => clamp((p.speed - SIM.player.closeSpeed) / (SIM.player.sprintSpeed - SIM.player.closeSpeed), 0, 1);

function nearestOppTo(ctx: Ctx, x: number, y: number): number {
  let d = Infinity;
  for (const o of ctx.opps) d = Math.min(d, Math.hypot(o.x - x, o.y - y));
  return d;
}

/** How free a receiver is at a spot: 0 with an opponent on him, 1 with none within `openRange`. */
function openness(ctx: Ctx, x: number, y: number): number {
  return clamp(nearestOppTo(ctx, x, y) / B.openRange, 0, 1);
}

/**
 * The chance that no opponent gets to a ball travelling along the lane first. For each opponent: the ball's time to the
 * place on the lane nearest him, against his time to it (his reaction, then running at `oppSpeed`, his foot reaching
 * `oppReach`), through a soft step of width `riskScale`. Only the lane up to `until` metres counts: at the far end it is the
 * receiver's own fight (see `openness`).
 */
function laneRisk(ctx: Ctx, ox: number, oy: number, ax: number, ay: number, ballTime: (s: number) => number, until: number): number {
  const dx = ax - ox;
  const dy = ay - oy;
  const D = Math.hypot(dx, dy) || 1;
  const ux = dx / D;
  const uy = dy / D;
  let keep = 1;
  for (const o of ctx.opps) {
    const rx = o.x - ox;
    const ry = o.y - oy;
    const s = rx * ux + ry * uy;
    if (s < 1.5 || s > until) continue; // behind the kicker (he is not in the way), or at the far end
    const perp = Math.hypot(rx - ux * s, ry - uy * s);
    const tb = ballTime(s);
    if (!Number.isFinite(tb)) continue;
    const to = B.oppReact + Math.max(0, perp - B.oppReach) / B.oppSpeed;
    keep *= 1 - sigmoid((tb - to) / B.riskScale);
  }
  return 1 - keep;
}

/**
 * The chance that a shot or a lofted ball hits an opponent's body on its way (the keeper is left out of a shot: `evalShot` weighs him
 * himself). For each opponent on the way: the height the ball has where he stands (`kickAt`, the ball's own flight), half the width of a man
 * and the ball, against where the aim error may send it.
 */
function bodyRisk(ctx: Ctx, plan: KickPlan, sigma: number): number {
  const kind = plan.kind === 'shoot' ? 'shoot' : 'long';
  const C = SIM.body;
  let keep = 1;
  for (const o of ctx.opps) {
    if (kind === 'shoot' && o.gk) continue;
    const rx = o.x - plan.ox;
    const ry = o.y - plan.oy;
    const s = rx * plan.dx + ry * plan.dy;
    if (s < 0 || s > plan.distance - 0.5) continue;
    const lofted = kind === 'shoot' ? null : kickAt(kind, plan.steps, s, ctx.body.shotMax);
    const at = kind === 'shoot' ? shotAt(plan.steps, s, ctx.body.shotMax, plan.style ?? 'plain', plan.curl ?? 1) : lofted ? { ...lofted, left: 0 } : null;
    const man = ctx.m.world.players[o.index] as Player;
    if (!at || at.z > man.height + SIM.ball.radius) continue;
    const half = C.torsoApart / 2 + C.torsoRadius + SIM.ball.radius;
    // how far he is from where the ball is as it passes him: a finesse bends `left` metres off its launch line
    const perp = Math.abs(plan.dx * ry - plan.dy * rx - at.left);
    const spread = 0.1 + s * sigma;
    keep *= 1 - (phi((half - perp) / spread) - phi((-half - perp) / spread));
  }
  return 1 - keep;
}

// ------------------------------------------------------------------ the options

export type ActionType = 'pass' | 'long' | 'shoot' | 'clear' | 'dribble';

export interface Action {
  type: ActionType;
  /** The value of the option (higher is better). */
  score: number;
  /** The receiver's world index, or -1. */
  receiver: number;
  plan: KickPlan | null;
  /** A dribble: the direction (rad) and the speed (m/s). */
  angle: number;
  speed: number;
  /** For a shot the point on the goal line, for a pass or a clearance where the ball should arrive. */
  tx: number;
  ty: number;
  /** A throw-in's throw (Milestone 4, step 2): the kick is the Pass button, the world makes it a throw. */
  thrown?: boolean;
  /** A cross: a lofted ball meant to reach the receiver's head in the box (ai/air.ts `planCross`). */
  cross?: boolean;
  /** How the score came about, for tests and tuning: the chance it works, the lane's interception risk, the aim's accuracy, the receiver's freedom, the distance. */
  info?: { pSucc: number; risk: number; acc: number; open: number; distance: number; sigmaDeg: number };
}

const NONE = -1;

function evalPass(ctx: Ctx, mi: number, rng: Rng, loft: boolean): Action | null {
  const w = ctx.m.world;
  const mate = w.players[mi] as Player;
  const moving = mate.speed > 1.2;
  const vx = moving ? Math.cos(mate.heading) * mate.speed : 0;
  const vy = moving ? Math.sin(mate.heading) * mate.speed : 0;
  const plan = loft ? planLong(ctx.body, mate.x, mate.y, vx, vy) : planPass(ctx.body, mate.x, mate.y, vx, vy);
  if (!plan.feasible) return null;
  const D = plan.distance;
  if (D < B.passMin || D > (loft ? B.longMax : B.passMax)) return null;
  // offside (Milestone 4, step 4): he does not play the ball to a teammate who would be offside when it leaves his foot
  if (receiverOffside(ctx.m, ctx.t, mate, plan.steps * SIM.dt)) return null;

  const rating = ratingOf(ctx.me, 'passing');
  const rel = atRelease(ctx.me, wrapPi(Math.atan2(plan.dy, plan.dx) - ctx.me.heading), plan.steps);
  const sigma = errorSigma({
    kind: loft ? 'long' : 'pass',
    rating,
    bodyAngle: rel.bodyAngle,
    power: plan.power,
    pressure: ctx.near,
    weak: weakShare(ctx.me, plan.dx, plan.dy),
    sprint: rel.sprint,
    stamina: ctx.me.stamina,
    range: D,
  });
  const reach = SIM.possession.gainReach + 0.3; // the receiver steps to a ball a little off line
  const pAcc = chanceWithin(Math.atan2(reach, D), sigma);

  let risk: number;
  if (loft) {
    // in the air nobody cuts it out on the way; what counts is who is nearest where it comes down
    risk = 0.08;
    for (const o of ctx.opps) {
      const to = B.oppReact + Math.max(0, Math.hypot(o.x - plan.ax, o.y - plan.ay) - B.oppReach) / B.oppSpeed;
      risk = 1 - (1 - risk) * (1 - sigmoid((plan.eta - to) / B.riskScale) * 0.6);
    }
    // step 5: ... but an opponent at the kicker's feet takes the ball as it is struck, before it has risen (a fifth of the lofted balls were lost that way)
    for (const o of ctx.opps) if (Math.hypot(o.x - plan.ox, o.y - plan.oy) < B.snatchReach) risk = 1 - (1 - risk) * B.snatchKeep;
    risk = 1 - (1 - risk) * (1 - bodyRisk(ctx, plan, sigma)); // ... and one further out stops it with his body while it is still low
  } else {
    risk = laneRisk(ctx, plan.ox, plan.oy, plan.ax, plan.ay, (s) => passTime(plan.speed, s), D - 2);
  }
  const open = openness(ctx, plan.ax, plan.ay);
  const control = loft ? B.longControl : 1;
  const pSucc = (1 - risk) * pAcc * control * (1 - 0.4 * (1 - open));
  const dir = ctx.dir;
  const target = valueAt(plan.ax, dir) - B.openPenalty * (1 - open);
  const lost = lossAt((plan.ox + plan.ax) / 2, dir);
  // a direct side likes the ball forward, and over the top; a side of short passes does not
  const direct = (ctx.style.directness - 0.5) * 2;
  const taste = direct * (STYLE.forward * clamp(((plan.ax - ctx.me.x) * dir) / 10, -1, 3) + (loft ? STYLE.long * pSucc : 0));
  const score = pSucc * target + (1 - pSucc) * lost + taste + B.forward * clamp(((plan.ax - ctx.me.x) * dir) / 10, -1, 2) + rng.range(-ctx.diff.noise, ctx.diff.noise);
  return { type: loft ? 'long' : 'pass', score, receiver: mi, plan, angle: 0, speed: 0, tx: plan.ax, ty: plan.ay, info: { pSucc, risk, acc: pAcc, open, distance: D, sigmaDeg: (sigma * 180) / Math.PI } };
}

/**
 * A throw to teammate `mi` (a throw-in): the same weighing as a lofted pass (nobody cuts it out on the way; what counts is who is
 * nearest where it comes down), with the throw's own flight. The numbers (the accuracy, the freedom of the receiver, what the place
 * is worth, what losing the ball there costs) are the pass's.
 */
function evalThrow(ctx: Ctx, mi: number, rng: Rng): Action | null {
  const w = ctx.m.world;
  const mate = w.players[mi] as Player;
  const moving = mate.speed > 1.2;
  const vx = moving ? Math.cos(mate.heading) * mate.speed : 0;
  const vy = moving ? Math.sin(mate.heading) * mate.speed : 0;
  const plan = planThrow(ctx.body, mate.x, mate.y, vx, vy);
  if (!plan.feasible) return null;
  const D = plan.distance;
  const rel = atRelease(ctx.me, wrapPi(Math.atan2(plan.dy, plan.dx) - ctx.me.heading), plan.steps);
  const sigma = errorSigma({
    kind: 'pass',
    rating: ratingOf(ctx.me, 'passing'),
    bodyAngle: rel.bodyAngle,
    power: plan.power,
    pressure: ctx.near,
    weak: weakShare(ctx.me, plan.dx, plan.dy),
    sprint: 0,
    stamina: ctx.me.stamina,
    range: D,
  });
  const pAcc = chanceWithin(Math.atan2(SIM.possession.gainReach + 0.3, D), sigma);
  let risk = 0.05;
  for (const o of ctx.opps) {
    const to = B.oppReact + Math.max(0, Math.hypot(o.x - plan.ax, o.y - plan.ay) - B.oppReach) / B.oppSpeed;
    risk = 1 - (1 - risk) * (1 - sigmoid((plan.eta - to) / B.riskScale) * 0.6);
  }
  const open = openness(ctx, plan.ax, plan.ay);
  const pSucc = (1 - risk) * pAcc * (1 - 0.4 * (1 - open));
  const target = valueAt(plan.ax, ctx.dir) - B.openPenalty * (1 - open);
  const lost = lossAt((plan.ox + plan.ax) / 2, ctx.dir);
  const score = pSucc * target + (1 - pSucc) * lost + rng.range(-ctx.diff.noise, ctx.diff.noise);
  return { type: 'pass', score, receiver: mi, plan, angle: 0, speed: 0, tx: plan.ax, ty: plan.ay, thrown: true, info: { pSucc, risk, acc: pAcc, open, distance: D, sigmaDeg: (sigma * 180) / Math.PI } };
}

function evalShot(ctx: Ctx, rng: Rng): Action | null {
  const goalX = (SIM.pitch.length / 2) * ctx.dir;
  const me = ctx.me;
  const toGoal = Math.abs(goalX - me.x);
  if (toGoal > B.shootRange || toGoal < 1) return null;
  if (Math.abs(me.y) > SIM.pitch.width / 2) return null;
  const gk = ctx.opps.find((o) => o.gk);
  const half = SIM.goal.width / 2 - B.postMargin;
  // the corner away from the keeper (the nearer corner if he is on the line)
  const aimY = gk && Math.abs(gk.y - me.y * 0.5) > 0.2 ? (gk.y > me.y * 0.5 ? -half : half) : me.y >= 0 ? -half : half;
  const pressed = ctx.near < 3;
  const plain = planShot(ctx.body, goalX, aimY, pressed ? 20 : undefined);
  // Round 7, section F: the finesse and the chip are weighed against the power shot by the same chance of scoring; the best is taken
  let best = plain.feasible ? shotChance(ctx, plain, gk, aimY) : -1;
  let plan = plain;
  let ty = aimY;
  const F = SHOT_STYLE.finesse;
  if (toGoal >= F.minDist && toGoal <= F.maxDist && Math.abs(me.y) >= F.minWide) {
    // from the edge of the box at an angle: placed in the far corner, bending back in
    const farY = (me.y > 0 ? -1 : 1) * (SIM.goal.width / 2 - F.postMargin);
    const way = naturalCurl(me.x, me.y, goalX - me.x, farY - me.y, me.strongFoot);
    const f = planFinesse(ctx.body, goalX, farY, way, pressed ? 20 : undefined);
    if (f.feasible) {
      const c = shotChance(ctx, f, gk, farY);
      if (c > best) {
        best = c;
        plan = f;
        ty = farY;
      }
    }
  }
  const C = SHOT_STYLE.chip;
  // the keeper where he will be when the ball leaves the foot (the button's hold and the swing), carried on by his own run: a keeper
  // coming out is chipped where he is going, not where he was when the shooter looked up
  const gp = gk ? (ctx.m.world.players[gk.index] as Player) : null;
  const lead = ((plain.feasible ? plain.steps : HOLD_STEPS.shoot / 2) + Math.round(SIM.kick.contact.shoot / SIM.dt)) * SIM.dt;
  // (no further than the place he is running to: a keeper stops on his spot, he does not run on through it)
  const kb = gk ? ctx.m.brains?.teams[(1 - ctx.t.team) as 0 | 1]?.players[0] : undefined;
  const run = gp ? Math.min(gp.speed * lead, kb ? Math.hypot(kb.tx - gp.x, kb.ty - gp.y) : Infinity) : 0;
  const kx = gp ? gp.x + Math.cos(gp.heading) * run : 0;
  const ky = gp ? gp.y + Math.sin(gp.heading) * run : 0;
  const off = Math.abs(goalX - kx);
  if (gk && off >= C.sense[levelOf(ctx.m, ctx.t.team)] && toGoal >= C.minDist && toGoal <= C.maxDist && off <= toGoal - C.ahead) {
    // the keeper is well off his line between him and the goal: over him, into the goal behind
    const chipY = clamp(-ky * 0.5, -half / 2, half / 2);
    const along = Math.hypot(kx - me.x, ky - me.y);
    const c = planChip(ctx.body, goalX, chipY, along, C.overZ, C.underZ);
    if (c.feasible && !coveredBehind(ctx, kx, ky, goalX, chipY, C.cover)) {
      const ch = shotChance(ctx, c, gk, chipY);
      if (ch > best) {
        best = ch;
        plan = c;
        ty = chipY;
      }
    }
  }
  if (best < 0) return null;
  const score = best * B.goalValue + (1 - best) * B.missValue + rng.range(-ctx.diff.noise, ctx.diff.noise);
  return { type: 'shoot', score, receiver: NONE, plan, angle: 0, speed: 0, tx: goalX, ty };
}

/** Is an outfield opponent within `r` m of the segment from (ax, ay) to (bx, by)? (Somebody behind the keeper to clear a chip.) */
function coveredBehind(ctx: Ctx, ax: number, ay: number, bx: number, by: number, r: number): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy || 1;
  for (const o of ctx.opps) {
    if (o.gk) continue;
    const f = clamp(((o.x - ax) * dx + (o.y - ay) * dy) / l2, 0, 1);
    if (Math.hypot(o.x - (ax + f * dx), o.y - (ay + f * dy)) <= r) return true;
  }
  return false;
}

/** The chance a shot of this plan (a power shot, a finesse or a chip) at (goal line, aimY) scores: on target, past the bodies, past the keeper. */
function shotChance(ctx: Ctx, plan: KickPlan, gk: Opp | undefined, aimY: number): number {
  const me = ctx.me;
  const goalX = plan.ax;
  const rel = atRelease(me, wrapPi(Math.atan2(plan.dy, plan.dx) - me.heading), plan.steps);
  const sigma = errorSigma({
    kind: 'shoot',
    rating: ratingOf(me, 'shooting'),
    bodyAngle: rel.bodyAngle,
    power: plan.power,
    pressure: ctx.near,
    weak: weakShare(me, plan.dx, plan.dy),
    sprint: rel.sprint,
    stamina: me.stamina,
    range: plan.distance,
    style: plan.style,
  }) * computerShootScale(plan.distance);
  // the chance the error leaves the ball between the posts: the angles to the two posts, from where the ball leaves, measured from the aim
  // (wrapped: shooting at the goal at -x the angles straddle +-180 degrees; unwrapped, that side's shots were judged far wider than they are)
  const post = SIM.goal.width / 2 - SIM.goal.post;
  const aim = Math.atan2(aimY - plan.oy, goalX - plan.ox);
  const left = wrapPi(Math.atan2(post - plan.oy, goalX - plan.ox) - aim);
  const right = wrapPi(Math.atan2(-post - plan.oy, goalX - plan.ox) - aim);
  const lo = Math.min(left, right);
  const hi = Math.max(left, right);
  const pOn = Math.max(0, phi(hi / sigma) - phi(lo / sigma));
  // outfield opponents in the way: only a body stops a ball too fast to control (a chip goes over them)
  const block = plan.style === 'chip' ? 0 : bodyRisk(ctx, plan, sigma);
  // the keeper is a stand-in until step 4: the further the corner from where he stands, the less he saves
  let save = gk ? clamp(0.62 - 0.1 * (Math.abs(aimY - gk.y) - 1.5), 0.15, 0.62) : 0;
  if (gk && plan.style === 'finesse') save = Math.min(0.62, save + SHOT_STYLE.finesse.saveExtra);
  if (gk && plan.style === 'chip') save = SHOT_STYLE.chip.save;
  return pOn * (1 - block) * (1 - save);
}

/**
 * A cross to teammate `mi` in the box (Track P): the lofted ball that reaches him at head height (`planCross`). What it is worth: the chance
 * it gets to him (the aim, as for a lofted pass), the chance he wins it in the air (how near the nearest defender is to where it comes, and
 * whether the keeper can come for it), and the chance his header scores from there; else the ball is likely lost.
 */
function evalCross(ctx: Ctx, mi: number, rng: Rng, corner: boolean): Action | null {
  const C = AI.air;
  const w = ctx.m.world;
  const dir = ctx.dir;
  const me = ctx.me;
  if (!corner && (me.x * dir < L / 2 - C.crossDepth || Math.abs(me.y) < C.crossWide)) return null;
  const mate = w.players[mi] as Player;
  if (mate.x * dir < L / 2 - C.boxDepth || Math.abs(mate.y) > C.boxWide) return null;
  const goalX = dir * (L / 2);
  // he attacks the ball: the cross is aimed a step ahead of him, towards the goal
  const gx = goalX - mate.x;
  const gy = -mate.y;
  const gl = Math.hypot(gx, gy) || 1;
  const moving = mate.speed > 1.2;
  const plan = planCross(ctx.body, mate.x + (gx / gl) * 1.2, mate.y + (gy / gl) * 1.2, moving ? Math.cos(mate.heading) * mate.speed * 0.5 : 0, moving ? Math.sin(mate.heading) * mate.speed * 0.5 : 0, mate.height);
  if (!plan.feasible || plan.distance < 10) return null;
  if (receiverOffside(ctx.m, ctx.t, mate, plan.steps * SIM.dt)) return null;
  const rel = atRelease(me, wrapPi(Math.atan2(plan.dy, plan.dx) - me.heading), plan.steps);
  const sigma = errorSigma({ kind: 'long', rating: ratingOf(me, 'passing'), bodyAngle: rel.bodyAngle, power: plan.power, pressure: ctx.near, weak: weakShare(me, plan.dx, plan.dy), sprint: rel.sprint, stamina: me.stamina, range: plan.distance });
  // he moves to meet it and has a jump and a lean: the ball need only come within `crossReach` of the planned spot
  const pAcc = chanceWithin(Math.atan2(AI.air.crossReach, plan.distance), sigma);
  let oppD = Infinity;
  let keeperIn = false;
  for (const o of ctx.opps) {
    const d = Math.hypot(o.x - plan.ax, o.y - plan.ay);
    if (o.gk) keeperIn = d < 3 + plan.eta * 4 && Math.abs(goalX - plan.ax) < 7;
    else oppD = Math.min(oppD, d);
  }
  const mateD = Math.hypot(mate.x - plan.ax, mate.y - plan.ay);
  const pWin = (0.15 + 0.7 * sigmoid((oppD - mateD - 0.5) / 0.9)) * (keeperIn ? 0.45 : 1);
  const toGoal = Math.hypot(goalX - plan.ax, plan.ay);
  const pHead = clamp(C.headGoal - C.headGoalFall * (toGoal - 6), 0.03, C.headGoal);
  const pHit = pAcc * pWin;
  const score =
    pHit * pHead * B.goalValue + pHit * (1 - pHead) * valueAt(plan.ax, dir) * 0.6 + (1 - pHit) * lossAt(plan.ax, dir) + (corner ? C.cornerBonus : 0) + rng.range(-ctx.diff.noise, ctx.diff.noise);
  return { type: 'long', score, receiver: mi, plan, angle: 0, speed: 0, tx: plan.ax, ty: plan.ay, cross: true, info: { pSucc: pHit, risk: 1 - pWin, acc: pAcc, open: 0, distance: plan.distance, sigmaDeg: (sigma * 180) / Math.PI } };
}

/** The aim spread (rad) assumed for a clearance when its line is judged. */
const CLEAR_SPREAD = (4 * Math.PI) / 180;

function evalClear(ctx: Ctx, rng: Rng): Action | null {
  const me = ctx.me;
  const dir = ctx.dir;
  // step 5: towards the touchline he is nearer to, unless an opponent stands in the first few metres of that line and the other one is freer: a keeper
  // clearing straight into the striker standing in front of him got the ball back in his hands, again and again (7 s on end in the balance run).
  // Which one is freer is read from the ball's flight against the opponents' bodies (`bodyRisk`), with a spread of 4 degrees
  const tx = clamp(me.x + dir * 32, -L / 2 + 6, L / 2 - 6);
  const near = me.y >= 0 ? 1 : -1;
  let best: { plan: KickPlan; keep: number } | null = null;
  for (const side of [near, -near]) {
    const plan = planLong(ctx.body, tx, side * (W / 2 - 9), 0, 0);
    if (!plan.feasible) continue;
    const keep = 1 - bodyRisk(ctx, plan, CLEAR_SPREAD);
    if (!best || keep > best.keep + 0.1) best = { plan, keep };
  }
  if (!best) return null;
  const { plan } = best;
  const pKeep = B.clearKeep * best.keep;
  const score = pKeep * valueAt(plan.ax, dir) + (1 - pKeep) * lossAt(best.keep < 0.5 ? me.x : plan.ax, dir) + rng.range(-ctx.diff.noise, ctx.diff.noise);
  return { type: 'clear', score, receiver: NONE, plan, angle: 0, speed: 0, tx: plan.ax, ty: plan.ay };
}

/** The best way to keep the ball on foot: a direction among a few, and the speed to run it at. */
function evalDribble(ctx: Ctx, pb: PlayerBrain, rng: Rng): Action {
  const me = ctx.me;
  const dir = ctx.dir;
  const goalX = (L / 2) * dir;
  const base = Math.atan2(-me.y * 0.5, goalX - me.x);
  let best: Action | null = null;
  for (const deg of B.dribbleAngles) {
    const a = base + (deg * Math.PI) / 180;
    const len = B.dribbleLength;
    const dx = clamp(me.x + Math.cos(a) * len, -L / 2 + 1.5, L / 2 - 1.5);
    const dy = clamp(me.y + Math.sin(a) * len, -W / 2 + 1.5, W / 2 - 1.5);
    // the threat on the path: opponents near the line from him to the end of it
    const sx = dx - me.x;
    const sy = dy - me.y;
    const sl = Math.hypot(sx, sy) || 1;
    let keep = 1;
    for (const o of ctx.opps) {
      const s = clamp(((o.x - me.x) * sx + (o.y - me.y) * sy) / (sl * sl), 0, 1);
      const d = Math.hypot(o.x - (me.x + sx * s), o.y - (me.y + sy * s));
      keep *= 1 - 0.8 * clamp(1 - d / B.threatRange, 0, 1);
    }
    let score = keep * valueAt(dx, dir) + (1 - keep) * lossAt(me.x, dir);
    score += rng.range(-ctx.diff.noise, ctx.diff.noise) * 0.3;
    if (!Number.isNaN(pb.dribbleDir) && Math.abs(wrapPi(a - pb.dribbleDir)) < 0.35) score += B.stickiness;
    if (!best || score > best.score) best = { type: 'dribble', score, receiver: NONE, plan: null, angle: a, speed: 0, tx: dx, ty: dy };
  }
  const b = best as Action;
  b.speed = ctx.near > 6.5 ? B.dribbleOpen : B.dribbleTight;
  return b;
}

/**
 * Round 7: the keeper with the ball in his hands. He plays it short (the ball put down at his feet and passed along the ground: the match
 * does the putting down, src/sim/match.ts `keeperPutDown`) only when nobody presses him (no opponent within `pressNear` m) and the teammate is
 * free (no opponent within `freeMate` m of where the ball arrives) and the pass is likely to arrive (`minSucc`); otherwise he kicks it long
 * out of his hands (a lofted ball up the pitch, or a clearance). With the ball put down he could be tackled, so short is for when it is safe.
 */
export const KEEPER_OUT = {
  pressNear: 12,
  freeMate: 8,
  minSucc: 0.7,
} as const;

/** May the keeper (the ball in his hands) play this ground pass short? */
function keeperShortOk(ctx: Ctx, a: Action): boolean {
  if (ctx.near < KEEPER_OUT.pressNear || (a.info?.pSucc ?? 0) < KEEPER_OUT.minSucc) return false;
  for (const o of ctx.opps) if (Math.hypot(o.x - a.tx, o.y - a.ty) < KEEPER_OUT.freeMate) return false;
  return true;
}

/**
 * Every option the carrier weighs, scored, in the order they are evaluated. `allowed` is false for a pass that the
 * carrier does not take yet (nobody is pressing him and it is not clearly better than running).
 */
export function evaluateOptions(ctx: Ctx, pb: PlayerBrain, rng: Rng, thinking: boolean): Array<Action & { allowed: boolean }> {
  const keeper = ctx.slot === 0;
  const out: Array<Action & { allowed: boolean }> = [];
  const dribble: Action | null = keeper ? null : evalDribble(ctx, pb, rng);
  if (dribble) out.push({ ...dribble, allowed: true });
  if (thinking && dribble) return out;

  const tempo = (ctx.style.tempo - 0.5) * 2;
  const pressed = ctx.near <= B.passRadius + STYLE.passRadius * tempo * 0.5;
  const w = ctx.m.world;
  const mates: number[] = [];
  for (let s = 0; s < STARTERS; s++) {
    if (s === ctx.slot) continue;
    const p = w.players[ctx.t.base + s] as Player;
    if (p.active) mates.push(ctx.t.base + s);
  }
  const dist = (i: number) => Math.hypot((w.players[i] as Player).x - ctx.me.x, (w.players[i] as Player).y - ctx.me.y);
  mates.sort((a, b) => dist(a) - dist(b) || a - b);
  const seen = mates.filter((i) => dist(i) >= B.passMin).slice(0, ctx.diff.passOptions);

  // the options, scored in the order they are evaluated (so the random numbers are drawn in a fixed order); whether each is allowed is settled below
  const cands: Array<{ a: Action; gate: boolean }> = [];
  const add = (a: Action | null, gate: boolean) => {
    if (a) cands.push({ a, gate });
  };
  // step 5: a keeper with an opponent on top of him does not roll the ball out to a teammate (it went straight to the striker, who gave it
  // back to the keeper's hands, again and again): he clears it (if a clearance can be made from where he stands)
  const keeperClear = keeper && ctx.near < B.keeperClearNear ? evalClear(ctx, rng) : null;
  if (keeperClear) add(keeperClear, false);
  else {
    for (const mi of seen) {
      add(evalPass(ctx, mi, rng, false), true);
      if (dist(mi) >= B.longFrom) add(evalPass(ctx, mi, rng, true), true);
    }
    // step 5: a lofted ball to a team-mate a long way off (a switch of play, a ball over the top) was only looked at for the few nearest team-mates, so
    // it never was: the far ones are looked at too, as many as `passOptions - 3` (Easy 1, Normal 2, Hard 5, Legend 7), nearest first
    if (B.longScan) {
      let far = 0;
      for (const mi of mates) {
        if (far >= Math.max(1, ctx.diff.passOptions - 3)) break;
        if (seen.includes(mi) || dist(mi) < B.longFrom) continue;
        far++;
        add(evalPass(ctx, mi, rng, true), true);
      }
    }
    // the cross (Track P): from the wing in the last third, to each teammate in the box
    if (!keeper && ctx.me.x * ctx.dir >= L / 2 - AI.air.crossDepth && Math.abs(ctx.me.y) >= AI.air.crossWide) {
      for (const mi of mates) add(evalCross(ctx, mi, rng, false), true);
    }
    if (!keeper) add(evalShot(ctx, rng), false);
    if ((ctx.near <= B.clearRadius && ctx.me.x * ctx.dir < -(L / 2) * B.clearThird) || keeper) add(evalClear(ctx, rng), false);
  }

  if (dribble) {
    // step 5: impatience. While a safe pass is on (a ground pass of at most `safeRange` m that is likely to arrive: `safePass`), the longer he has run with the ball the less
    // the dribble is worth against it, so the build-up goes pass by pass instead of one man running the length of the pitch. It fades out as he
    // nears their goal (full from `impatienceFar` m from the goal line, none within `impatienceNear` m): the patience is for the build-up, in the box he decides.
    // how far he looks for it grows with the difficulty, as the number of pass options does (Easy 0.6 x, Normal 1 x, Hard 1.6 x, Legend 2 x)
    const safeRange = (B.safeRange * ctx.diff.passOptions) / 5;
    const safe = cands.some((c) => c.a.type === 'pass' && (c.a.info?.pSucc ?? 0) >= B.safePass && (c.a.info?.distance ?? Infinity) <= safeRange);
    if (safe) {
      const toGoal = L / 2 - ctx.me.x * ctx.dir;
      const fade = clamp((toGoal - B.impatienceNear) / (B.impatienceFar - B.impatienceNear), 0, 1);
      dribble.score -= B.impatience * Math.max(0.2, 1 + STYLE.impatience * tempo * 0.5) * fade * Math.max(0, (ctx.m.steps - pb.heldSince) * SIM.dt);
      (out[0] as Action).score = dribble.score;
    }
  }
  const floor = dribble ? dribble.score + B.passMargin : -Infinity;
  // step 5: a carrier with nowhere to run (the dribble's best end is within `corneredWithin` of him: the goal line, a corner) or who
  // has held the ball longer than `holdSeconds` is not kept from passing by the gate; found by the balance run (a 20 s stand-still in a corner)
  const cornered = dribble !== null && Math.hypot(dribble.tx - ctx.me.x, dribble.ty - ctx.me.y) < B.corneredWithin;
  const held = (ctx.m.steps - pb.heldSince) * SIM.dt > B.holdSeconds;
  // ... and then the dribble itself is not an option any more (it scored best because the ball is worth most near their goal, though it goes nowhere)
  if (dribble && (cornered || held)) (out[0] as Action & { allowed: boolean }).allowed = false;
  // (Round 7: a keeper with the ball in his hands plays short only to a free man with nobody pressing him: `keeperShortOk`)
  const inHands = keeper && ctx.me.keeper.holding;
  for (const c of cands) out.push({ ...c.a, allowed: (!c.gate || pressed || keeper || cornered || held || c.a.score >= floor) && !(inHands && c.a.type === 'pass' && !keeperShortOk(ctx, c.a)) });
  // step 5: in a scrum (the ball has not left one small place for `scrumSeconds`) the only thing to do is to get it away
  if (ctx.t.scrumSteps * SIM.dt > B.scrumSeconds && !keeper) {
    if (!out.some((o) => o.type === 'clear')) {
      const c = evalClear(ctx, rng);
      if (c) out.push({ ...c, allowed: true });
    }
    if (out.some((o) => o.type === 'clear')) for (const o of out) o.allowed = o.type === 'clear';
  }
  return out;
}

/**
 * The carrier's choice: the best allowed option. While he is still looking up (`thinking`), only the dribble. A computer
 * carrier is not tempted to pass until a defender is within `passRadius`, or a pass is clearly better than running
 * (`passMargin`): he runs into space and passes when closed down.
 */
export function chooseAction(ctx: Ctx, pb: PlayerBrain, rng: Rng, thinking: boolean): Action {
  const options = evaluateOptions(ctx, pb, rng, thinking);
  let best: Action | null = null;
  for (const a of options) if (a.allowed && (!best || a.score > best.score)) best = a;
  if (best) return best;
  const clear = evalClear(ctx, rng);
  if (clear) return clear;
  // nothing at all can be done (a clearance is not possible from here): stand still with the ball
  return options[0] ?? { type: 'dribble', score: -1, receiver: NONE, plan: null, angle: ctx.me.heading, speed: 0, tx: ctx.me.x, ty: ctx.me.y };
}

/**
 * The taker's choice at a restart (Milestone 4, step 2): there is no dribble and no shot. A throw-in: the best throw to a teammate
 * (every teammate within range is weighed, the nearest first; if none can be reached, the nearest gets it anyway). A corner: the best
 * pass or lofted ball to a teammate, or a clearance into the box if none is on.
 */
export function chooseRestart(ctx: Ctx, pb: PlayerBrain, rng: Rng, kind: 'throwIn' | 'corner'): Action {
  const w = ctx.m.world;
  const mates: number[] = [];
  for (let s = 1; s < STARTERS; s++) {
    if (s === ctx.slot) continue;
    const p = w.players[ctx.t.base + s] as Player;
    if (p.active) mates.push(ctx.t.base + s);
  }
  const dist = (i: number) => Math.hypot((w.players[i] as Player).x - ctx.me.x, (w.players[i] as Player).y - ctx.me.y);
  mates.sort((a, b) => dist(a) - dist(b) || a - b);
  let best: Action | null = null;
  if (kind === 'throwIn') {
    for (const mi of mates.slice(0, ctx.diff.passOptions + 2)) {
      const a = evalThrow(ctx, mi, rng);
      if (a && (!best || a.score > best.score)) best = a;
    }
    if (!best && mates.length === 0) return chooseAction(ctx, pb, rng, false); // nobody else is left on the pitch (a team of two): no throw
    if (!best) {
      // nobody can be reached: the nearest teammate, with the strongest throw that still lands short of him or the weakest that carries
      const mate = w.players[mates[0] as number] as Player;
      const plan = planThrow(ctx.body, mate.x, mate.y, 0, 0);
      best = { type: 'pass', score: 0, receiver: mates[0] as number, plan, angle: 0, speed: 0, tx: plan.ax, ty: plan.ay, thrown: true };
    }
    return best;
  }
  for (const o of evaluateOptions(ctx, pb, rng, false)) {
    if ((o.type === 'pass' || o.type === 'long') && (!best || o.score > best.score)) best = o;
  }
  // the corner's delivery to a head in the box (Track P)
  for (const mi of mates) {
    const c = evalCross(ctx, mi, rng, true);
    if (c && (!best || c.score > best.score)) best = c;
  }
  if (best) return best;
  const clear = evalClear(ctx, rng);
  if (clear) return clear;
  return chooseAction(ctx, pb, rng, false);
}

// ------------------------------------------------------------------ doing it

/** Starts what the carrier chose: a dribble sets his heading and speed, a kick starts the button hold. */
export function startAction(ctx: Ctx, pb: PlayerBrain, a: Action): void {
  const m = ctx.m;
  ctx.t.chosen[a.type] = (ctx.t.chosen[a.type] ?? 0) + 1;
  if (a.cross) ctx.t.chosen.cross = (ctx.t.chosen.cross ?? 0) + 1;
  if (a.type === 'dribble') {
    pb.dribbleDir = a.angle;
    pb.tx = a.tx;
    pb.ty = a.ty;
    pb.speedCmd = a.speed;
    return;
  }
  const plan = a.plan as KickPlan;
  const act: KickAct = {
    kind: plan.kind,
    phase: 'charge',
    start: m.steps,
    steps: plan.steps,
    released: -1,
    receiver: a.receiver,
    tx: a.tx,
    ty: a.ty,
    tvx: 0,
    tvy: 0,
    shot: a.type === 'shoot',
    thrown: a.thrown === true,
    cross: a.cross === true,
  };
  if (plan.style === 'finesse' || plan.style === 'chip') {
    ctx.t.chosen[plan.style] = (ctx.t.chosen[plan.style] ?? 0) + 1;
    act.style = plan.style;
    act.curl = plan.curl ?? 1;
  }
  if (a.receiver >= 0) {
    const mate = m.world.players[a.receiver] as Player;
    if (mate.speed > 1.2) {
      act.tvx = Math.cos(mate.heading) * mate.speed;
      act.tvy = Math.sin(mate.heading) * mate.speed;
    }
    ctx.t.pass = { from: ctx.index, to: a.receiver, x: plan.ax, y: plan.ay, until: m.steps + plan.steps + Math.round((plan.eta + 3) / SIM.dt), cross: a.cross === true };
  }
  pb.act = act;
  pb.dribbleDir = Number.NaN;
}

/** Forces a pass to one teammate now (tests and the human's pass assist use the same planning): returns false if it cannot be made. */
export function startPassTo(m: AiMatch, t: TeamBrain, slot: number, receiver: number, loft = false): boolean {
  const ctx = buildCtx(m, t, slot);
  const mate = m.world.players[receiver] as Player;
  const moving = mate.speed > 1.2;
  const vx = moving ? Math.cos(mate.heading) * mate.speed : 0;
  const vy = moving ? Math.sin(mate.heading) * mate.speed : 0;
  const plan = loft ? planLong(ctx.body, mate.x, mate.y, vx, vy) : planPass(ctx.body, mate.x, mate.y, vx, vy);
  if (!plan.feasible) return false;
  const pb = t.players[slot] as PlayerBrain;
  startAction(ctx, pb, { type: loft ? 'long' : 'pass', score: 0, receiver, plan, angle: 0, speed: 0, tx: plan.ax, ty: plan.ay });
  pb.state = 'carry';
  return true;
}

/** Forces a shot now at the corner the carrier would choose, or at `aimY` on the goal line. */
export function startShotAt(m: AiMatch, t: TeamBrain, slot: number, aimY?: number): boolean {
  const ctx = buildCtx(m, t, slot);
  const goalX = (SIM.pitch.length / 2) * ctx.dir;
  const half = SIM.goal.width / 2 - B.postMargin;
  const y = aimY ?? (ctx.me.y >= 0 ? -half : half);
  const plan = planShot(ctx.body, goalX, y);
  const pb = t.players[slot] as PlayerBrain;
  startAction(ctx, pb, { type: 'shoot', score: 0, receiver: NONE, plan, angle: 0, speed: 0, tx: goalX, ty: y });
  pb.state = 'carry';
  return true;
}

/** The carrier's decision, at his decision tick: what he does with the ball. */
export function carrierDecide(t: TeamBrain, pb: PlayerBrain, index: number, m: AiMatch, rng: Rng): void {
  pb.state = 'carry';
  if (pb.act) return;
  const ctx = buildCtx(m, t, index - t.base);
  if (!pb.hadBall) {
    pb.hadBall = true;
    pb.heldSince = m.steps;
    pb.thinkUntil = m.steps + Math.round((ctx.diff.thinkSeconds * (1 - STYLE.think * (ctx.style.tempo - 0.5))) / SIM.dt);
    if (Number.isNaN(pb.dribbleDir)) pb.dribbleDir = Math.atan2(ctx.me.y * -0.5, (L / 2) * ctx.dir - ctx.me.x);
  }
  const sp = m.setPiece;
  if (sp && sp.taker === index && (sp.kind === 'throwIn' || sp.kind === 'corner' || sp.kind === 'freeKick')) {
    // the taker of a throw-in, a corner or a free kick he does not shoot: he looks up, stands still, then plays his throw or his cross or pass (no dribbling off with the ball)
    if (m.steps < pb.heldSince + Math.round(Math.min(ctx.diff.thinkSeconds, B.restartThink) / SIM.dt)) {
      pb.speedCmd = 0;
      pb.tx = ctx.me.x;
      pb.ty = ctx.me.y;
      return;
    }
    startAction(ctx, pb, chooseRestart(ctx, pb, rng, sp.kind === 'throwIn' ? 'throwIn' : 'corner'));
    return;
  }
  const a = chooseAction(ctx, pb, rng, m.steps < pb.thinkUntil);
  startAction(ctx, pb, a);
  if (a.type === 'dribble') return;
  // the carrier does not keep walking away from the kick: the stick will be put on the aim
}

// ------------------------------------------------------------------ every step

const BUTTON = { pass: 'pass', shoot: 'shoot', long: 'long', through: 'through' } as const;

/** Where the ball should be sent now, with the receiver's current position, as a unit direction and where it leaves from. */
function aimNow(m: AiMatch, me: Player, a: KickAct): { dx: number; dy: number } {
  const body: Body = { x: me.x, y: me.y, heading: me.heading, speed: me.speed, strongFoot: me.strongFoot, shotMax: m.world.bodyOf(me).shotMax };
  const w = m.world;
  let tx = a.tx;
  let ty = a.ty;
  if (a.receiver >= 0 && !a.cross) {
    const mate = w.players[a.receiver] as Player;
    const moving = mate.speed > 1.2;
    const vx = moving ? Math.cos(mate.heading) * mate.speed : 0;
    const vy = moving ? Math.sin(mate.heading) * mate.speed : 0;
    let T = 0;
    const v0 = launchSpeeds(a.kind, powerOfSteps(a.kind, a.steps)).h;
    if (a.kind === 'long') T = longLanding(a.steps).t;
    if (a.thrown) T = throwLanding(a.steps).t;
    for (let i = 0; i < 3; i++) {
      tx = clamp(mate.x + vx * T, -L / 2 - 1, L / 2 + 1);
      ty = clamp(mate.y + vy * T, -W / 2 - 1, W / 2 + 1);
      if (a.kind === 'long' || a.thrown) break;
      const o = aimFrom(body, a.kind, tx, ty);
      const t2 = passTime(v0, Math.hypot(tx - o.ox, ty - o.oy));
      T = Number.isFinite(t2) ? t2 : passStopTime(v0);
    }
  }
  const o = aimFrom(body, a.kind, tx, ty);
  if (a.style === 'finesse') {
    // sent off the line to the target by its bend, so that it bends back onto it (Round 7, section F)
    const turn = finesseTurn(a.steps, Math.hypot(tx - o.ox, ty - o.oy), body.shotMax, a.curl ?? 1);
    if (turn !== null) {
      const d = rotate(o.dx, o.dy, turn);
      return { dx: d.x, dy: d.y };
    }
  }
  return { dx: o.dx, dy: o.dy };
}

/**
 * Every step, after the steering: the carrier's kick (hold the button, then let go with the stick on the aim and the
 * error), and a defender's tackle. Writes buttons into `out` (all up when it is called).
 */
export function applyBall(m: AiMatch, t: TeamBrain, slot: number, index: number, out: SimInput, rng: Rng): void {
  const w = m.world;
  const me = w.players[index] as Player;
  const pb = t.players[slot] as PlayerBrain;
  const ball = w.ball;
  out.shotStyle = undefined;
  out.curl = undefined;

  const act = pb.act;
  if (act) {
    if (act.style && act.phase === 'charge') {
      // a finesse or a chip: said on every step the button is held and on the step it is let go, as a person's controller says it
      out.shotStyle = act.style;
      out.curl = act.curl ?? 0;
    }
    if (ball.owner !== index && act.phase === 'charge') {
      pb.act = null; // the ball went (tackled, or a heavy touch): nothing to kick
      if (t.pass && t.pass.from === index && ball.owner >= 0) t.pass = null;
    } else if (act.phase === 'charge') {
      if (m.steps - act.start < act.steps) {
        const aim = aimNow(m, me, act);
        out[BUTTON[act.kind]] = true;
        setMove(out, aim.dx, aim.dy, SIM.player.closeSpeed);
      } else {
        const aim = aimNow(m, me, act);
        const sigma = errorSigma({
          kind: act.kind,
          rating: ratingOf(me, act.kind === 'shoot' ? 'shooting' : 'passing'),
          bodyAngle: Math.abs(wrapPi(Math.atan2(aim.dy, aim.dx) - me.heading)),
          power: powerOfSteps(act.kind, act.steps),
          pressure: nearestOpponent(m, t, me),
          weak: weakShare(me, aim.dx, aim.dy),
          sprint: sprintShare(me),
          stamina: me.stamina,
          range: Math.hypot(act.tx - me.x, act.ty - me.y),
          style: act.style,
        }) * (act.kind === 'shoot' ? computerShootScale(Math.hypot(act.tx - me.x, act.ty - me.y)) : 1);
        const dir = rotate(aim.dx, aim.dy, sampleError(rng, sigma));
        out.x = dir.x * 0.15;
        out.y = dir.y * 0.15;
        out.sprint = 0;
        act.phase = 'wait';
        act.released = m.steps;
        if (t.pass && t.pass.from === index) t.pass.until = Math.max(t.pass.until, m.steps + 240);
      }
    } else {
      // the kick is on its way: stand still (the world turns him to the kick and counts the delay)
      out.x = 0;
      out.y = 0;
      out.sprint = 0;
      if ((!me.kick.active && m.steps > act.released) || m.steps > act.released + 30) pb.act = null;
    }
    return;
  }

  // ---- a defender's tackle
  if (ball.owner < 0) {
    pb.chanceSince = -1;
    return;
  }
  const owner = w.players[ball.owner] as Player;
  if (owner.team === me.team || slot === 0) {
    pb.chanceSince = -1;
    return;
  }
  // step 5: in a scrum (the ball has stayed in one small place for `scrumSeconds`) the defenders hold their tackles, so the carrier can get the ball away:
  // two players taking it off each other every half second, 10 s on end, was the longest stuck state the balance run found
  // ... for `scrumHold` seconds: a carrier who stands on it longer is not in a scrum but standing still with the ball, and gets challenged
  if (t.scrum && t.scrumSteps * SIM.dt > B.scrumSeconds && t.scrumSteps * SIM.dt <= B.scrumSeconds + B.scrumHold) {
    pb.chanceSince = -1;
    return;
  }
  if (wantsSlide(m, t, pb, me, index, owner, out)) return;
  standTackle(m, t, slot, pb, me, index, owner, out);
}

/**
 * The computer's slide tackle (see `AI.slide`): when the ball is out of a standing tackle's reach but inside what a slide covers,
 * he is running at it, and either the chance is good (his tackle gate has opened, the ball has been taken away from the carrier's feet,
 * he is in front of or beside the carrier, and he is not the last man unless the carrier is close to his goal) or he is rash, he goes in:
 * the slide button for one step with the stick on the ball. Returns true when he did (nothing else is done on that step).
 */
function wantsSlide(m: AiMatch, t: TeamBrain, pb: PlayerBrain, me: Player, index: number, owner: Player, out: SimInput): boolean {
  const w = m.world;
  const ball = w.ball;
  const S = AI.slide;
  if (m.steps < pb.slideAt || !w.canSlide(index)) return false;
  const sc = SIM.slide;
  const dBall = Math.hypot(ball.x - me.x, ball.y - me.y);
  const v0 = clamp(me.speed + sc.boost, sc.minSpeed, sc.maxSpeed);
  const travel = (v0 * v0) / (2 * sc.decel) + sc.footAhead;
  if (dBall < S.minDistance || dBall > travel - S.reachMargin) {
    pb.slideSince = -1;
    return false;
  }
  const aim = Math.atan2(ball.y + ball.vy * 0.12 - me.y, ball.x + ball.vx * 0.12 - me.x);
  if (me.speed > sc.freeTurnSpeed && Math.abs(wrapPi(aim - me.heading)) > (S.facing * Math.PI) / 180) return false;
  let go = pb.rash && owner.speed >= S.rashCarrierSpeed && Math.abs(wrapPi(Math.atan2(me.y - owner.y, me.x - owner.x) - owner.heading)) <= (S.rashAngle * Math.PI) / 180;
  if (!go) {
    if (!pb.tackleGate) {
      pb.slideSince = -1;
      return false;
    }
    const exposed = Math.hypot(ball.x - owner.x, ball.y - owner.y) > Math.max(S.exposedMin, usualGap(owner) + S.exposedExtra);
    const fromFront = Math.abs(wrapPi(Math.atan2(me.y - owner.y, me.x - owner.x) - owner.heading)) <= (S.maxAngle * Math.PI) / 180;
    if (!exposed || !fromFront) {
      pb.slideSince = -1;
      return false;
    }
    // not the last man unless the carrier is close to his goal: is another outfield teammate between the carrier and our goal?
    const d = m.attackDir[me.team] as number;
    let covered = false;
    for (let s = 1; s < STARTERS && !covered; s++) {
      const j = t.base + s;
      if (j === index) continue;
      const mate = w.players[j] as Player;
      if (!mate.active || mate.knocked > 0 || mate.slide.active) continue;
      if ((owner.x - mate.x) * d > 0.5 && Math.abs(mate.y - owner.y) <= 12) covered = true;
    }
    if (!covered && Math.hypot(-d * (L / 2) - owner.x, owner.y) > S.desperateDistance) return false;
    if (pb.slideSince < 0) pb.slideSince = m.steps;
    if (m.steps - pb.slideSince < Math.round((difficultyOf(m, t.team).reactSeconds * 0.5) / SIM.dt)) return false;
    go = true;
  }
  if (!go) return false;
  out.x = Math.cos(aim);
  out.y = Math.sin(aim);
  out.slide = true;
  pb.slideAt = m.steps + S.cooldownSteps;
  pb.tackleGate = false;
  pb.rash = false;
  pb.slideSince = -1;
  return true;
}

function nearestOpponent(m: AiMatch, t: TeamBrain, me: Player): number {
  const oppBase = (1 - t.team) * STARTERS;
  let d = Infinity;
  for (let s = 0; s < STARTERS; s++) {
    const p = m.world.players[oppBase + s] as Player;
    if (p.active) d = Math.min(d, Math.hypot(p.x - me.x, p.y - me.y));
  }
  return d;
}

/** The ball carrier's usual distance from his feet at his speed (the world's gap), and so whether his touch has taken it away from him. */
function usualGap(o: Player): number {
  const c = SIM.possession;
  const pl = SIM.player;
  const s = o.speed;
  let gap: number;
  if (s <= pl.closeSpeed) gap = c.gapWalk;
  else if (s <= pl.jogSpeed) gap = c.gapWalk + (c.gapJog - c.gapWalk) * ((s - pl.closeSpeed) / (pl.jogSpeed - pl.closeSpeed));
  else gap = c.gapJog + (c.gapSprint - c.gapJog) * clamp((s - pl.jogSpeed) / (pl.sprintSpeed - pl.jogSpeed), 0, 1);
  return gap * Math.min(1, o.height / pl.height);
}

/** At a decision tick: does this defender see a chance to tackle (his tackling rating and luck), does he slide in or dive in rashly, how well does he time it. */
export function considerTackle(t: TeamBrain, pb: PlayerBrain, index: number, m: AiMatch, rng: Rng): void {
  const w = m.world;
  const ball = w.ball;
  pb.dive = false;
  if (ball.owner < 0) {
    pb.tackleGate = false;
    return;
  }
  const owner = w.players[ball.owner] as Player;
  const me = w.players[index] as Player;
  if (owner.team === me.team || Math.hypot(ball.x - me.x, ball.y - me.y) > 4) {
    pb.tackleGate = false;
    return;
  }
  const rating = ratingOf(me, 'tackling');
  const p = AI.defend.tackleChanceLo + ((AI.defend.tackleChanceHi - AI.defend.tackleChanceLo) * rating) / 99;
  // one draw gives both: the low end of the number opens the tackle gate (as before), the top end makes him rash (he slides in
  // whatever the angle). The two ends never overlap (the gate chance is at most 0.8, the rash chance about 0.01), and no extra draw
  // is taken, so the match's sequence of random numbers is exactly what it was.
  const u = rng.next();
  pb.tackleGate = u < p;
  pb.rash = u >= 1 - AI.slide.rash[levelOf(m, t.team)];
  defendDraw(m, t, pb, me, owner, rng);
}

// ------------------------------------------------------------------ receiving

/**
 * Where a player should run to meet a loose ball: the first place along the ball's path (`pathOf`: the ball's own motion played ahead,
 * spin and bounces included) where it is low enough to take and he can be by the time it is there; if he can reach none, where the ball
 * will come to rest, or the last place looked at.
 */
export function interceptPoint(m: AiMatch, me: Player): { x: number; y: number; t: number; ok: boolean } {
  const b = m.world.ball;
  const path = pathOf(b);
  // his own body (`body.ts`): a slow or a tired man cannot meet the balls a quick one can, and the receiver's real speed is what decides where the ball is met
  const body = m.world.bodyOf(me);
  const accel = body.accel;
  const top = body.top * tiredFactor(me.stamina, me.exhausted);
  // the seconds to cover `d` metres from a running start of `v0` m/s towards it (accelerating to the top speed): a player already
  // running at the ball is not counted from a standstill, which put him a step behind every ball he could in fact have met
  const reachTime = (d: number, v0: number) => {
    if (d <= 0) return 0;
    const tTop = Math.max(0, (top - v0) / accel);
    const dTop = v0 * tTop + 0.5 * accel * tTop * tTop;
    if (d <= dTop) return (-v0 + Math.sqrt(v0 * v0 + 2 * accel * d)) / accel;
    return tTop + (d - dTop) / top;
  };
  const mvx = Math.cos(me.heading) * me.speed;
  const mvy = Math.sin(me.heading) * me.speed;
  let px = b.x;
  let py = b.y;
  let found = false;
  let tFound = 4;
  // when he can meet it nowhere: the place on its path where he comes nearest to being in time (he catches the ball as it slows)
  let bx = b.x;
  let by = b.y;
  let bSlack = Infinity;
  for (let k = 1; k <= 40; k++) {
    const t = k * 0.1;
    const i = Math.round(t / SIM.dt);
    path.upTo(i);
    // a ball above his knee cannot be taken (the world gives it to a foot only below `gainMaxHeight`): the receiver runs to where it comes
    // down, not to a point under its flight, where he used to stand while it went over his head (3 of 4 lofted balls were lost that way)
    if ((path.z[i] as number) > SIM.possession.gainMaxHeight) continue;
    px = path.x[i] as number;
    py = path.y[i] as number;
    const dx = px - me.x;
    const dy = py - me.y;
    const dd = Math.hypot(dx, dy);
    const along = dd > 1e-6 ? Math.min(top, Math.max(0, (mvx * dx + mvy * dy) / dd)) : 0;
    const slack = reachTime(Math.max(0, dd - 0.5), along) - t;
    if (slack <= 0) {
      found = true;
      tFound = t;
      break;
    }
    if (slack < bSlack) {
      bSlack = slack;
      bx = px;
      by = py;
    }
  }
  if (!found) {
    px = bx;
    py = by;
  }
  return { x: clamp(px, -L / 2 - 1, L / 2 + 1), y: clamp(py, -W / 2 - 1, W / 2 + 1), t: tFound, ok: found };
}

/** True while `p` has a pass coming to him from a teammate, or has just been told one is. */
export function isReceiver(t: TeamBrain, index: number): boolean {
  const pr = t.pass;
  return pr !== null && pr.to === index && pr.from !== index;
}

