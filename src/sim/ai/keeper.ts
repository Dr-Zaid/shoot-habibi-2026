/**
 * The goalkeeper's brain (Milestone 3, step 4). He acts through a SimInput like everybody (steering, and the Tackle button
 * for a smother) plus the keeper-only abilities that live in the World and work only for the player marked as a keeper,
 * inside his own penalty area: `World.keeperDive` and the hands (catch, parry) that the World resolves when the ball is in
 * reach. Deterministic: every random number comes from the generator passed in, in a fixed order.
 *
 *  - Positioning: on the line from the middle of his goal to the ball, a little off his line, further out as the ball comes
 *    closer and more central (narrowing the angle).
 *  - Coming out: for a loose ball he can get to before any opponent, at a place inside his area, he goes and claims it. In a one-on-one
 *    (an opponent running at goal with the ball and nobody goal side of him) he comes off his line to narrow the angle (Round 7,
 *    section F: so a chip over him has its purpose), then closes the runner down in his area.
 *  - Saving: a shot on target is seen once (cached), and after a reaction time from his rating he dives to where the ball will
 *    pass (or shuffles to it, if that is near enough or he has time to walk).
 *  - Holding: a caught ball is his; after a short wait he throws or kicks it through the ordinary kick path (ball.ts).
 */
import { STARTERS } from '../../data/team';
import { SIM } from '../config';
import { pathOf, type BallMotion } from '../ballphysics';
import type { Rng } from '../rng';
import { wrapPi, type SimInput } from '../world';
import { carrierDecide, interceptPoint } from './ball';
import { levelOf, type AiMatch, type PlayerBrain, type TeamBrain } from './team';
import { AI } from './tuning';
import { SHOT_STYLE } from './shotstyle';

const K = AI.keeper;
const L = SIM.pitch.length;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** Where the keeper of the goal whose middle is at (goalX, 0) stands for a ball at (bx, by): on the line from the goal's middle to the ball. */
export function keeperSpot(bx: number, by: number, goalX: number): { x: number; y: number } {
  const inward = goalX > 0 ? -1 : 1;
  const dx = bx - goalX;
  const dy = by;
  const d = Math.hypot(dx, dy);
  if (d < 1e-6) return { x: goalX + inward * K.lineMin, y: 0 };
  // central: 1 with the ball straight out in front of the goal, 0 level with the goal line. close: 1 within `nearBall`, 0 beyond `farBall`.
  const central = Math.max(0, (dx * inward) / d);
  const close = 1 - clamp((d - K.nearBall) / (K.farBall - K.nearBall), 0, 1);
  const out = K.lineMin + (K.lineMax - K.lineMin) * central * close + K.lineFar * central * (1 - close);
  return { x: goalX + (dx / d) * out, y: (dy / d) * out };
}

/** Where a ball crosses a vertical plane x = planeX, and when, by the world's own flight rules. */
export interface Crossing {
  t: number;
  y: number;
  z: number;
}

/**
 * The ball's crossing of the plane x = planeX within `maxSeconds`, or null if it does not cross. Read from the ball's own path
 * (`pathOf`: the function that moves it, played ahead with its spin), so a curling, dipping or floating shot is seen as it will fly.
 */
export function predictCrossing(b: BallMotion, planeX: number, maxSeconds: number): Crossing | null {
  const path = pathOf(b);
  const n = Math.round(maxSeconds / SIM.dt);
  for (let i = 1; i <= n; i++) {
    path.upTo(i);
    const x0 = path.x[i - 1] as number;
    const x1 = path.x[i] as number;
    if ((x0 - planeX) * (x1 - planeX) <= 0 && x0 !== x1) {
      const f = (planeX - x0) / (x1 - x0);
      const y0 = path.y[i - 1] as number;
      const z0 = path.z[i - 1] as number;
      return { t: (i - 1 + f) * SIM.dt, y: y0 + ((path.y[i] as number) - y0) * f, z: z0 + ((path.z[i] as number) - z0) * f };
    }
    if (x0 === x1 && path.z[i] === path.z[i - 1]) return null; // it has come to rest
  }
  return null;
}

/** Is a free ball on its way between the posts and under the bar of the goal on the line x = goalX, if nobody touches it? */
export function headedIn(b: BallMotion, goalX: number): boolean {
  const c = b.vx * goalX > 0 ? predictCrossing(b, goalX, 4) : null;
  return c !== null && c.z < SIM.goal.height && Math.abs(c.y) < SIM.goal.width / 2;
}

const teamOfIndex = (i: number): 0 | 1 => (i < STARTERS ? 0 : 1);

/** His reaction time to a shot (s): from his goalkeeping rating, scaled by the difficulty. */
export function reactionSeconds(rating: number, difficulty: 'easy' | 'normal' | 'hard' | 'legend'): number {
  return lerp(K.reactSlow, K.reactFast, clamp(rating / 99, 0, 1)) * K.reactBy[difficulty];
}

const skillOf = (rating: number | undefined) => clamp((rating ?? AI.error.defaultRating) / 99, 0, 1);

/**
 * At his decision tick (10 a second): where he is heading. Holding the ball he waits, then it is the ordinary carrier's
 * choice (a pass or a clearance). Otherwise: a shot being answered, a dribbler to close down, a loose ball to claim, or his place.
 */
export function keeperDecide(t: TeamBrain, pb: PlayerBrain, index: number, m: AiMatch, rng: Rng): void {
  const w = m.world;
  const me = w.players[index]!;
  const k = me.keeper;
  const ball = w.ball;
  const mem = pb.kp;
  const stand = () => {
    pb.tx = me.x;
    pb.ty = me.y;
    pb.speedCmd = 0;
  };

  if (ball.owner === index) {
    pb.state = 'carry';
    if (k.mode !== 'ready') return stand();
    if (k.holding) {
      if (!pb.hadBall) {
        pb.hadBall = true;
        pb.thinkUntil = m.steps + Math.round(rng.range(K.holdMin, K.holdMax) / SIM.dt);
      }
      if (!pb.act && m.steps < pb.thinkUntil) return stand();
    }
    return carrierDecide(t, pb, index, m, rng);
  }

  pb.state = 'keeper';
  pb.tx = pb.spotX;
  pb.ty = pb.spotY;
  if (k.side === 0) return;
  if (mem.threat) {
    // a shot is on its way: he stays where he is until he has reacted, then goes where he decided
    pb.tx = me.x;
    pb.ty = me.y;
    if (!Number.isNaN(mem.setY)) {
      pb.state = 'chase';
      pb.ty = mem.setY;
    }
    return;
  }

  if (ball.owner >= 0) {
    // an opponent with the ball in my area: close him down, and try the tackle when he is within reach
    const o = w.players[ball.owner]!;
    if (o.team !== t.team && w.inArea(k.side, ball.x, ball.y) && Math.hypot(ball.x - me.x, ball.y - me.y) <= K.smotherRange) {
      pb.state = 'chase';
      pb.tx = ball.x + Math.cos(o.heading) * o.speed * 0.2;
      pb.ty = ball.y + Math.sin(o.heading) * o.speed * 0.2;
      pb.tackleGate = rng.chance(lerp(K.smotherChanceLo, K.smotherChanceHi, skillOf(me.ratings.goalkeeping)));
    } else if (o.team !== t.team && t.keeperOutUntil > m.steps) {
      // a human's Call help held (Milestone 4, step 1): he comes out towards the ball, along the line from the middle of his goal, stopping `outStopShort` short of it and never beyond `outMax` from the goal line
      const goalX = k.side * (L / 2);
      const dx = ball.x - goalX;
      const d = Math.hypot(dx, ball.y);
      const out = clamp(d - K.outStopShort, K.lineMin, K.outMax);
      pb.state = 'chase';
      pb.tx = goalX + (dx / d) * out;
      pb.ty = (ball.y / d) * out;
    } else if (o.team !== t.team && oneOnOne(m, t.team, k.side, ball.owner)) {
      // a one-on-one (Round 7, section F): off his line along the line from the middle of his goal to the ball, narrowing the angle
      const O = SHOT_STYLE.oneOnOne;
      const goalX = k.side * (L / 2);
      const dx = ball.x - goalX;
      const d = Math.hypot(dx, ball.y);
      const ahead = Math.max(0, -(Math.cos(o.heading) * dx + Math.sin(o.heading) * ball.y) / d) * o.speed * O.lead; // metres he closes in `lead` s
      const out = O.minOut + (O.maxOut - O.minOut) * clamp((O.range - (d - ahead)) / (O.range - O.near), 0, 1);
      pb.state = 'chase';
      pb.tx = goalX + (dx / d) * out;
      pb.ty = (ball.y / d) * out;
    }
    return;
  }

  // a loose ball: if he can meet it before anyone else, at a place inside his area, he goes for it
  const goalX = k.side * (L / 2);
  if (Math.abs(ball.x - goalX) > SIM.keeper.areaDepth + 12) return;
  const at = interceptPoint(m, me);
  if (!at.ok) return;
  if (k.side * at.x < L / 2 - SIM.keeper.areaDepth + K.areaInset || Math.abs(at.y) > SIM.keeper.areaHalfWidth - K.areaInset) return;
  let tOpp = Infinity;
  let tMate = Infinity;
  for (let i = 0; i < w.players.length; i++) {
    const p = w.players[i]!;
    if (i === index || !p.active || i % STARTERS === 0) continue;
    const tt = K.oppReact + Math.max(0, Math.hypot(p.x - at.x, p.y - at.y) - 0.9) / K.oppSpeed;
    if (p.team === t.team) tMate = Math.min(tMate, tt);
    else tOpp = Math.min(tOpp, tt);
  }
  if (at.t + K.claimMargin <= tOpp && at.t <= tMate + K.mateGrace) {
    pb.state = 'chase';
    pb.tx = at.x;
    pb.ty = at.y;
  }
}

/**
 * Is the carrier `owner` through on goal against the keeper of the goal on side `side` (team `team` defends it)? He is within
 * `SHOT_STYLE.oneOnOne.range` of the goal's middle, inside the width of the area, running towards goal, and no outfield man of the keeper's
 * team is goal side of him near his line to goal (or right on him).
 */
export function oneOnOne(m: AiMatch, team: number, side: number, owner: number): boolean {
  const O = SHOT_STYLE.oneOnOne;
  const w = m.world;
  const c = w.players[owner]!;
  const goalX = side * (L / 2);
  const dx = goalX - c.x;
  const dy = -c.y;
  const d = Math.hypot(dx, dy);
  if (d > O.range || d < 1 || Math.abs(c.y) > O.wide) return false;
  const ux = dx / d;
  const uy = dy / d;
  if ((Math.cos(c.heading) * ux + Math.sin(c.heading) * uy) * c.speed < O.closing) return false;
  const base = team * STARTERS;
  for (let s = 1; s < STARTERS; s++) {
    const p = w.players[base + s]!;
    if (!p.active || p.knocked > 0 || p.slide.active) continue;
    const rx = p.x - c.x;
    const ry = p.y - c.y;
    const along = rx * ux + ry * uy;
    if (Math.hypot(rx, ry) <= O.cover) return false;
    if (along > 0 && along < d && Math.abs(rx * uy - ry * ux) <= O.cover) return false;
  }
  return true;
}

/**
 * Every step, after the steering: sees a shot, reacts to it, dives or steps, and tries the smother tackle. Writes into `out`
 * (the Tackle button for one step). Does nothing while he is diving or on the ground.
 */
export function keeperAct(t: TeamBrain, pb: PlayerBrain, index: number, m: AiMatch, rng: Rng, out: SimInput): void {
  const w = m.world;
  const me = w.players[index]!;
  const k = me.keeper;
  const mem = pb.kp;
  if (k.side === 0) return;
  if (k.mode !== 'ready') {
    mem.threat = false;
    mem.decided = false;
    mem.pending = false;
    mem.setY = Number.NaN;
    return;
  }
  const ball = w.ball;
  const gs = k.side;
  const goalX = gs * (L / 2);

  // a shot that came off somebody on its way is a new shot: what he decided is forgotten and he has to react again
  if (mem.hits !== w.bodyHits) {
    mem.hits = w.bodyHits;
    mem.threat = false;
    mem.decided = false;
    mem.pending = false;
    mem.setY = Number.NaN;
  }

  // ---- a shot on target? Found once when it appears, then only checked cheaply.
  let shot = false;
  if (
    ball.owner < 0 &&
    ball.inNet === 0 &&
    ball.vx * gs > K.shotMinSpeed &&
    (goalX - ball.x) * gs > 0 &&
    (ball.lastTouch < 0 || teamOfIndex(ball.lastTouch) !== t.team)
  ) {
    const tl = (goalX - ball.x) / ball.vx;
    if (tl < 3 && Math.abs(ball.y + ball.vy * tl) < SIM.goal.width / 2 + K.frame + 1) {
      if (mem.threat) shot = true;
      else {
        const c = predictCrossing(ball, goalX, 3);
        shot = c !== null && Math.abs(c.y) < SIM.goal.width / 2 + K.frame && c.z < SIM.goal.height + K.bar;
      }
    }
  }
  if (shot && !mem.threat) {
    mem.threat = true;
    mem.decided = false;
    mem.setY = Number.NaN;
    const react = reactionSeconds(me.ratings.goalkeeping ?? AI.error.defaultRating, levelOf(m, t.team));
    mem.actAt = m.steps + Math.max(1, Math.round(react / SIM.dt));
  } else if (!shot && mem.threat) {
    mem.threat = false;
    mem.decided = false;
    mem.pending = false;
    mem.setY = Number.NaN;
  }

  // ---- the reaction time is over: where will it pass, and what does he do about it?
  if (mem.threat && !mem.decided && m.steps >= mem.actAt) {
    mem.decided = true;
    // the same three numbers are drawn at every decision
    const n1 = rng.range(-1, 1);
    const n2 = rng.range(-1, 1);
    const down = rng.range(K.downMin, K.downMax);
    const c = predictCrossing(ball, me.x, 3);
    if (c) {
      const skill = skillOf(me.ratings.goalkeeping);
      const noise = lerp(K.noiseWorst, K.noiseBest, skill);
      const cy = c.y + n1 * noise;
      const cz = Math.max(0.1, c.z + n2 * noise * 0.8);
      const dy = cy - me.y;
      const tLeft = Math.max(0, c.t - 0.05);
      // with time to spare he can step across at a jog (after a moment to turn and start) instead of diving
      const walk = Math.abs(dy) - K.stepReach <= K.stepSpeed * Math.max(0, tLeft - K.stepStart);
      if (cz <= K.standHeight && (Math.abs(dy) <= K.standReach || walk)) {
        // near enough to meet standing, or time to step across: no dive, so no time on the ground
        mem.setY = cy;
        pb.state = 'chase';
        pb.tx = me.x;
        pb.ty = cy;
      } else {
        // a dive: he starts it so that he is at full stretch about as the ball gets there (not before, or he would be on the ground when it arrives)
        const wait = Math.max(0, c.t - K.arriveShare * w.diveSeconds(Math.abs(dy), cz));
        mem.pending = true;
        mem.diveAt = m.steps + Math.round(wait / SIM.dt);
        mem.diveY = cy;
        mem.diveZ = cz;
        mem.diveDown = down;
      }
    }
  }
  if (mem.pending && m.steps >= mem.diveAt) {
    mem.pending = false;
    w.keeperDive(index, me.x, mem.diveY, mem.diveZ, mem.diveDown);
  }

  // ---- the smother: an opponent's ball within reach in my area
  if (pb.tackleGate && ball.owner >= 0) {
    const o = w.players[ball.owner]!;
    if (
      o.team !== t.team &&
      w.inArea(gs, ball.x, ball.y) &&
      Math.hypot(ball.x - me.x, ball.y - me.y) <= K.smotherReach &&
      m.steps >= pb.tackleAt &&
      me.tackleLock <= 0 &&
      ball.protect <= 0 &&
      Math.abs(wrapPi(Math.atan2(me.y - o.y, me.x - o.x) - o.heading)) <= SIM.possession.tackleArc - 0.1
    ) {
      out.shoot = true;
      pb.tackleAt = m.steps + K.smotherCooldownSteps;
      pb.tackleGate = false;
    }
  }
}
