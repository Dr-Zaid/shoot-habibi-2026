/**
 * The computer players and the ball in the air (Track P, mechanics step 1). Everything ends in a SimInput, as a person's phone would send:
 *  - `meetPoint`: where a man runs to meet a loose ball. While it is up, the first place on its flight where his head (with his jump) or
 *    his chest can meet it in time; on the ground, `interceptPoint` as before.
 *  - `airAct`: the man going for a ball in the air presses the button his intent needs (Shoot at goal, Long to clear, Pass to head it on to
 *    a teammate) and lets go when the touch is about as far off as his jump needs, with the stick on his aim and the error of his rating.
 *    A ball he would rather take on the chest or the thigh he leaves to the world (it cushions by itself).
 *  - `planCross`: a lofted ball from the wing that reaches a teammate in the box at head height (ball.ts weighs it as an option, and the
 *    corner taker delivers with it).
 * Deterministic: the only random numbers are the match generator's, drawn in a fixed order.
 */
import { STARTERS } from '../../data/team';
import { riseSeconds, jumpHeight, headHeight, type AirPlan } from '../air';
import { pathOf } from '../ballphysics';
import { tiredFactor } from '../body';
import { SIM } from '../config';
import type { Rng } from '../rng';
import type { Player, SimInput } from '../world';
import { aimFrom, HOLD_STEPS, kickAt, longLanding, powerOfSteps, launchSpeeds, sampleError, type Body, type KickPlan } from './kickmath';
import { interceptPoint, isReceiver } from './ball';
import { setMove } from './steer';
import type { AiMatch, PlayerBrain, TeamBrain } from './team';
import { AI } from './tuning';

const L = SIM.pitch.length;
const W = SIM.pitch.width;
const DT = SIM.dt;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** The ball is up (above a foot's reach for control on the ground) or on its way up. */
export function ballUp(m: AiMatch): boolean {
  const b = m.world.ball;
  return b.owner < 0 && b.inNet === 0 && (b.z > SIM.possession.gainMaxHeight + 0.1 || b.vz > 1.5);
}

/**
 * Where a man should run to meet a loose ball. In the air: the first sample of its flight (0.1 s apart, 4 s ahead) low enough for his
 * head at the top of his jump and high enough for his thigh, that he can get under in time. Otherwise, and when he can meet none of
 * those, `interceptPoint` (where it comes down low enough to take). `cushion`: he means to take it on the chest or the thigh (the
 * receiver of a pass), so only those heights count.
 */
export function meetPoint(m: AiMatch, me: Player, cushion = false): { x: number; y: number; t: number; ok: boolean } {
  if (!ballUp(m)) return interceptPoint(m, me);
  const w = m.world;
  const b = w.ball;
  const path = pathOf(b);
  const body = w.bodyOf(me);
  const top = body.top * tiredFactor(me.stamina, me.exhausted);
  // (a man meaning to take the ball on his chest or his thigh, the receiver of a pass, goes to where it is low enough for that)
  const hi = cushion ? SIM.air.chestTop * me.height : headHeight(me.height) + 0.12 + jumpHeight(me.ratings.heading ?? 75) * 0.9;
  const lo = SIM.air.thighLow * me.height;
  const mvx = Math.cos(me.heading) * me.speed;
  const mvy = Math.sin(me.heading) * me.speed;
  for (let k = 2; k <= 40; k++) {
    const t = k * 0.1;
    const i = Math.round(t / DT);
    path.upTo(i);
    const z = path.z[i] as number;
    if (z > hi || z < lo) continue;
    const px = path.x[i] as number;
    const py = path.y[i] as number;
    const dx = px - me.x;
    const dy = py - me.y;
    const dd = Math.hypot(dx, dy);
    const v0 = dd > 1e-6 ? clamp((mvx * dx + mvy * dy) / dd, 0, top) : 0;
    const tTop = Math.max(0, (top - v0) / body.accel);
    const dTop = v0 * tTop + 0.5 * body.accel * tTop * tTop;
    const need = Math.max(0, dd - SIM.air.lean);
    const tReach = need <= dTop ? (-v0 + Math.sqrt(v0 * v0 + 2 * body.accel * need)) / body.accel : tTop + (need - dTop) / top;
    // he must be there a moment early when he has to jump for it
    if (tReach + (z > headHeight(me.height) + 0.12 ? SIM.air.crouchSeconds + 0.15 : 0) <= t) {
      return { x: clamp(px, -L / 2 - 1, L / 2 + 1), y: clamp(py, -W / 2 - 1, W / 2 + 1), t, ok: true };
    }
  }
  return interceptPoint(m, me);
}

/**
 * Where the second ball will be (Round 8): `AI.air.secondBack` m short, along its way, of where the ball in the air comes down through head
 * height (the first sample of its flight, 0.1 s apart, at most 4 s on, below 2.4 m on its way down). Null when it does not come down in that
 * time or is not moving.
 */
export function secondSpot(m: AiMatch): { x: number; y: number } | null {
  const b = m.world.ball;
  const h = Math.hypot(b.vx, b.vy);
  if (h < 1) return null;
  const path = pathOf(b);
  for (let k = 1; k <= 40; k++) {
    const i = Math.round((k * 0.1) / DT);
    path.upTo(i);
    const z = path.z[i] as number;
    if (z > 2.4 || z >= (path.z[Math.max(0, i - 1)] as number)) continue;
    const back = AI.air.secondBack;
    return { x: clamp((path.x[i] as number) - (b.vx / h) * back, -L / 2 + 1, L / 2 - 1), y: clamp((path.y[i] as number) - (b.vy / h) * back, -W / 2 + 1, W / 2 - 1) };
  }
  return null;
}

/** How many steps a computer player holds the button for a touch in the air (the power is a small part of a header: his rating is most of it). */
const HOLD = 10;

/** The steps before the touch at which he wants to let go: the jump's own time and a little more. */
function idealLead(plan: AirPlan): number {
  return Math.round((riseSeconds(plan.apex) + (plan.apex > 0 ? SIM.air.crouchSeconds : 0) + 0.1) / DT);
}

/** What he means to do with the ball in the air, and where: Shoot at goal, Long away from his own, Pass to a teammate; null: leave it (a cushion). */
function chooseAirAim(m: AiMatch, t: TeamBrain, index: number, plan: AirPlan, rng: Rng): { kind: 'shoot' | 'pass' | 'long'; dx: number; dy: number; to?: number } | null {
  const w = m.world;
  const me = w.players[index] as Player;
  const dir = m.attackDir[t.team] as number;
  const goalX = dir * (L / 2);
  const ownX = -goalX;
  const cx = plan.x;
  const cy = plan.y;
  const toGoal = Math.hypot(goalX - cx, cy);
  const jump = plan.apex > 0;
  const head = plan.kind === 'header';
  const rating = (head ? (me.ratings.heading ?? 75) : (me.ratings.shooting ?? 75)) / 99;
  const err = () => sampleError(rng, lerp(4, 1.5, rating) * (Math.PI / 180));
  // at goal: close enough, and in front of it
  if (toGoal <= (head ? AI.air.headShootRange : AI.air.volleyShootRange) && Math.abs(cy) < AI.air.shootWidth && (goalX - cx) * dir > 1) {
    const gk = w.players[(1 - t.team) * STARTERS] as Player;
    const half = SIM.goal.width / 2 - 0.6;
    const aimY = Math.abs(gk.y - half) > Math.abs(gk.y + half) ? half : -half;
    const a = Math.atan2(aimY - cy, goalX - cx) + err();
    return { kind: 'shoot', dx: Math.cos(a), dy: Math.sin(a) };
  }
  // near his own goal: away, high and wide
  if (Math.hypot(ownX - cx, cy) < AI.air.clearRange) {
    const a = Math.atan2(Math.sign(cy || 1) * 0.7, dir) + err();
    return { kind: 'long', dx: Math.cos(a), dy: Math.sin(a) };
  }
  // a teammate's pass to him: he lets it come down to his chest or his thigh and cushions it, unless a man of theirs is on him for it
  // (then he goes up and heads it on)
  if (isReceiver(t, index) && t.pass?.cross !== true) {
    let challenged = false;
    for (let o = 1; o < STARTERS && !challenged; o++) {
      const q = w.players[(1 - t.team) * STARTERS + o] as Player;
      if (q.active && Math.hypot(q.x - cx, q.y - cy) < AI.air.challenged) challenged = true;
    }
    if (!challenged) return null;
  }
  // the knock-down (Round 8): the man waiting for the second ball, when he is free, gets it
  if (t.second >= 1 && t.base + t.second !== index) {
    const j = t.base + t.second;
    const p = w.players[j] as Player;
    const d = Math.hypot(p.x - cx, p.y - cy);
    let open = Infinity;
    for (let o = 0; o < STARTERS; o++) {
      const q = w.players[(1 - t.team) * STARTERS + o] as Player;
      if (q.active) open = Math.min(open, Math.hypot(q.x - p.x, q.y - p.y));
    }
    if (p.active && d >= 3 && d <= AI.air.passReach && open >= AI.air.secondFree) {
      const a = Math.atan2(p.y - cy, p.x - cx) + err();
      return { kind: 'pass', dx: Math.cos(a), dy: Math.sin(a), to: j };
    }
  }
  // a headed pass: the most forward open teammate within reach of a header, else on towards their goal
  let best = -1;
  let bestScore = -Infinity;
  for (let s = 1; s < STARTERS; s++) {
    const j = t.base + s;
    if (j === index) continue;
    const p = w.players[j] as Player;
    if (!p.active) continue;
    const d = Math.hypot(p.x - cx, p.y - cy);
    if (d < 5 || d > AI.air.passReach) continue;
    let open = Infinity;
    for (let o = 0; o < STARTERS; o++) {
      const q = w.players[(1 - t.team) * STARTERS + o] as Player;
      if (q.active) open = Math.min(open, Math.hypot(q.x - p.x, q.y - p.y));
    }
    const score = ((p.x - cx) * dir) / 10 + Math.min(open, 6) / 3 - d / 15;
    if (score > bestScore) {
      bestScore = score;
      best = j;
    }
  }
  if (best >= 0 && bestScore > 0) {
    const p = w.players[best] as Player;
    const a = Math.atan2(p.y - cy, p.x - cx) + err();
    return { kind: 'pass', dx: Math.cos(a), dy: Math.sin(a), to: best };
  }
  if (!jump) return null;
  const a = Math.atan2(-cy * 0.3, dir) + err();
  return { kind: (cx - ownX) * dir < L / 2 ? 'long' : 'pass', dx: Math.cos(a), dy: Math.sin(a) };
}

/**
 * Every step, after the steering and the ball play, for a computer outfield player: the ball in the air. While he holds a button for one
 * (`pb.air`), he runs for the spot and lets go at the planned step, the stick on the aim. Otherwise, if he is the man for this ball (the
 * chaser or the receiver, or it comes right at him), the world's own planning (`World.airChance`) says when the touch can be: when it is
 * about as far off as his jump needs he presses.
 */
export function airAct(m: AiMatch, t: TeamBrain, slot: number, index: number, out: SimInput, rng: Rng): void {
  const w = m.world;
  const me = w.players[index] as Player;
  const pb = t.players[slot] as PlayerBrain;
  if (slot === 0 || me.air.active || me.kick.active || !m.ballPlay) {
    pb.air = null;
    return;
  }
  const b = w.ball;
  const act = pb.air;
  if (act) {
    if (b.owner >= 0 || m.steps > act.release + 2) {
      pb.air = null;
      return;
    }
    if (m.steps < act.release) {
      out[act.kind] = true;
      const dx = act.bodyX - me.x;
      const dy = act.bodyY - me.y;
      const d = Math.hypot(dx, dy);
      if (d > 0.15) setMove(out, dx / d, dy / d, Math.min(SIM.player.sprintSpeed, d / Math.max(DT, (act.release - m.steps) * DT) + 1));
      else setMove(out, 0, 0, 0);
    } else {
      // let go, the stick just over the dead zone on the aim
      out[act.kind] = false;
      out.x = act.dx * 0.15;
      out.y = act.dy * 0.15;
      out.sprint = 0;
      // a headed pass: the teammate it is meant for knows it is coming (he runs to meet it, as for any pass)
      if (act.to >= 0) {
        const mate = w.players[act.to] as Player;
        t.pass = { from: index, to: act.to, x: mate.x, y: mate.y, until: m.steps + Math.round(3 / DT) };
      }
      pb.air = null;
    }
    return;
  }
  if (!ballUp(m) || w.restartLock || b.lastTouch === index) return;
  const near = Math.hypot(b.x - me.x, b.y - me.y);
  const mine = t.chaser === slot || isReceiver(t, index);
  if (!mine && near > AI.air.anyoneNear) return;
  const plan = w.airChance(index, Math.cos(me.heading), Math.sin(me.heading));
  if (!plan) return;
  const lead = idealLead(plan);
  if (plan.lead > lead + HOLD || plan.lead < Math.min(lead, HOLD) - 2) return;
  const aim = chooseAirAim(m, t, index, plan, rng);
  if (!aim) return;
  const hold = Math.max(1, Math.min(HOLD, plan.lead - lead));
  pb.air = { kind: aim.kind, release: m.steps + hold, dx: aim.dx, dy: aim.dy, bodyX: plan.bodyX, bodyY: plan.bodyY, to: aim.to ?? -1 };
  out[aim.kind] = true;
}

/** The computer's hold on a button for a touch in the air: which button, the step he lets go, the aim, and the spot he runs for. */
export interface AirAct {
  kind: 'shoot' | 'pass' | 'long';
  release: number;
  dx: number;
  dy: number;
  bodyX: number;
  bodyY: number;
  /** The teammate a headed pass is for (-1: none). */
  to: number;
}

/**
 * A cross to a teammate at (tx, ty), moving at (tvx, tvy): the lofted kick (the Long button) whose ball passes him at head height, coming
 * down. For each hold the ball's own flight (`kickAt`) gives its height at his distance; the hold that puts it nearest `AI.air.crossZ` wins,
 * he led by the time it takes. Not feasible when no hold gets it between `crossZLo` and `crossZHi` there.
 */
export function planCross(p: Body, tx: number, ty: number, tvx: number, tvy: number, height = 1.8): KickPlan {
  const want = headHeight(height) + AI.air.crossAbove;
  let ax = tx;
  let ay = ty;
  let best = { steps: -1, err: Infinity, t: 0, z: 0 };
  let a = aimFrom(p, 'long', ax, ay);
  for (let it = 0; it < 3; it++) {
    const dist = Math.hypot(ax - a.ox, ay - a.oy);
    best = { steps: -1, err: Infinity, t: 0, z: 0 };
    for (let n = 4; n <= HOLD_STEPS.long; n += 2) {
      const at = kickAt('long', n, dist);
      if (!at) continue;
      // coming down at him, not still climbing: past the top of the flight
      if (dist < longLanding(n).d * 0.5) continue;
      const err = Math.abs(at.z - want);
      if (err < best.err) best = { steps: n, err, t: at.t, z: at.z };
    }
    if (best.steps < 0) break;
    ax = clamp(tx + tvx * best.t, -L / 2 + 1, L / 2 - 1);
    ay = clamp(ty + tvy * best.t, -W / 2 + 1, W / 2 - 1);
    a = aimFrom(p, 'long', ax, ay);
  }
  const power = best.steps > 0 ? powerOfSteps('long', best.steps) : 0;
  return {
    kind: 'long',
    steps: Math.max(1, best.steps),
    power,
    speed: launchSpeeds('long', power).h,
    ox: a.ox,
    oy: a.oy,
    dx: a.dx,
    dy: a.dy,
    distance: Math.hypot(ax - a.ox, ay - a.oy),
    ax,
    ay,
    eta: best.t,
    feasible: best.steps > 0 && best.z >= want - AI.air.crossBand && best.z <= want + AI.air.crossBand,
    arriveSpeed: 0,
  };
}
