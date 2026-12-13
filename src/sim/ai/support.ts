/**
 * Support play: what the teammates of the ball carrier do while their team has the ball (Milestone 4, the "teammates with
 * purpose" fix). It reads the carrier exactly as it reads anyone: a position and a velocity, whether a computer or a person
 * drives him.
 *
 *  - Three teammates offer a real option each: one AHEAD of the ball (a forward diagonal), one SQUARE (level with it, across), one
 *    BEHIND it as the safe ball. Each stands where no opponent is near the line from the carrier and no opponent is close to him
 *    (an open lane to an open man), at a sensible distance, and the three stay apart from one another.
 *  - The spots are worked out again at every team update from where the carrier is and where he is going, and a spot keeps its
 *    place unless another is clearly better (a little stickiness, so nobody dithers).
 *  - A supporter who is marked checks towards the ball (a few metres closer to the carrier, never nearer than `minDistance`), and
 *    a striker with space behind the last defender makes a run in behind (and stays short of running far past the last defender:
 *    onside play comes later).
 *  - Who takes which role is the cheapest assignment by running distance (a little by distance from his own place in the shape),
 *    keeping the player who had the role last time when it is close.
 * Nothing here steers anybody: it sets targets (`PlayerBrain.supX/supY`, `runX/runY`) that `decide` and `steer` turn into a SimInput.
 */
import { STARTERS } from '../../data/team';
import { SIM } from '../config';
import type { Player } from '../world';
import { valueAt } from './ball';
import type { AiMatch, HumanInputs, PlayerBrain, SupportRole, TeamBrain } from './team';
import { AI } from './tuning';

const L = SIM.pitch.length;
const W = SIM.pitch.width;
const S = AI.support;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const DEG = Math.PI / 180;

interface Opp {
  x: number;
  y: number;
  gk: boolean;
}

interface Cand {
  x: number;
  y: number;
  score: number;
}

/** The smallest distance of any opponent to the segment from (ox, oy) to (tx, ty), counted from 1.5 m out to `tail` m beyond its end. */
function clearance(opps: readonly Opp[], ox: number, oy: number, tx: number, ty: number, tail: number): number {
  const dx = tx - ox;
  const dy = ty - oy;
  const D = Math.hypot(dx, dy) || 1;
  const ux = dx / D;
  const uy = dy / D;
  let best = Infinity;
  for (const o of opps) {
    const rx = o.x - ox;
    const ry = o.y - oy;
    const s = rx * ux + ry * uy;
    if (s < 1.5 || s > D + tail) continue;
    best = Math.min(best, Math.hypot(rx - ux * s, ry - uy * s));
  }
  return best;
}

function nearestOpp(opps: readonly Opp[], x: number, y: number): number {
  let d = Infinity;
  for (const o of opps) d = Math.min(d, Math.hypot(o.x - x, o.y - y));
  return d;
}

/**
 * The way to a spot when the straight run would pass within `S.avoid` m of the carrier: a point on that circle round him, on the side the
 * run is already bending towards, else null (the run is clear, or he is already inside the circle and just leaves).
 */
function detour(owner: Player, me: Player, tx: number, ty: number): { x: number; y: number } | null {
  const dx = tx - me.x;
  const dy = ty - me.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-6) return null;
  const u = clamp(((owner.x - me.x) * dx + (owner.y - me.y) * dy) / len2, 0, 1);
  const px = me.x + dx * u;
  const py = me.y + dy * u;
  const gap = Math.hypot(px - owner.x, py - owner.y);
  const own = Math.hypot(me.x - owner.x, me.y - owner.y);
  if (gap >= S.avoid || own < S.avoid * 0.9) return null;
  // the side of the carrier the closest point is on (straight through him: the side his body is turned away from the run)
  let sx = px - owner.x;
  let sy = py - owner.y;
  let sl = Math.hypot(sx, sy);
  if (sl < 0.5) {
    const L = Math.sqrt(len2);
    sx = -dy / L;
    sy = dx / L;
    sl = 1;
  }
  const r = S.avoid * 1.15;
  return { x: owner.x + (sx / sl) * r, y: owner.y + (sy / sl) * r };
}

const ROLES: readonly SupportRole[] = ['ahead', 'square', 'back'];

/**
 * Where the three supporters stand and who they are; also a striker's run in behind. Called at a team update when this team's
 * player `owner` has the ball. Sets `t.supports`, and for each supporter `supX`, `supY`, `supRole`.
 */
export function planSupport(t: TeamBrain, m: AiMatch, owner: Player, human: HumanInputs): void {
  const w = m.world;
  const dir = m.attackDir[t.team] as number;
  const carrierSlot = owner.team === t.team ? w.players.indexOf(owner) - t.base : -1;
  const opps: Opp[] = [];
  const oppBase = (1 - t.team) * STARTERS;
  for (let s = 0; s < STARTERS; s++) {
    const p = w.players[oppBase + s] as Player;
    if (p.active) opps.push({ x: p.x, y: p.y, gk: s === 0 });
  }

  // ---- the run in behind (a striker): one at a time, with a rest between
  behindRun(t, m, owner, dir, opps, human, carrierSlot);

  // ---- where the carrier is and where he is going
  const moving = owner.speed > 1;
  const rx = owner.x + (moving ? clamp(Math.cos(owner.heading) * owner.speed * S.lookAhead, -S.lookMax, S.lookMax) : 0);
  const ry = owner.y + (moving ? clamp(Math.sin(owner.heading) * owner.speed * S.lookAhead, -S.lookMax, S.lookMax) : 0);

  // ---- the eligible players: outfield, not a human's, not the carrier, not on a run
  const slots: number[] = [];
  for (let s = 1; s < STARTERS; s++) {
    if (s === carrierSlot || !t.eligible(s, human) || (t.players[s] as PlayerBrain).runUntil > m.steps) continue;
    slots.push(s);
  }
  const n = Math.min(S.count, slots.length);
  if (n === 0) {
    for (const p of t.players) p.supRole = p.supRoleLast = null;
    return;
  }

  // ---- the best spot for each role
  const uLo = t.backLine - S.blockSlack;
  const uHi = t.frontLine + S.blockSlack;
  const vLim = W / 2 - S.sideInset;
  const spots: Cand[] = [];
  for (let k = 0; k < n; k++) {
    const role = ROLES[k] as SupportRole;
    const win = S.roles[role];
    let best: Cand | null = null;
    // the worth of a spot for this role (without the liking for where the role stood a moment ago)
    const worth = (x: number, y: number): number => {
      const d = Math.hypot(x - owner.x, y - owner.y);
      const lane = clamp((clearance(opps, owner.x, owner.y, x, y, 2.5) - S.laneBad) / (S.laneGood - S.laneBad), 0, 1);
      const free = clamp((nearestOpp(opps, x, y) - S.markBad) / (S.markGood - S.markBad), 0, 1);
      let score = S.laneWeight * lane + S.freeWeight * free - Math.abs(d - win.ideal) * S.rangeWeight;
      if (role === 'ahead') score += S.progressWeight * valueAt(x, dir);
      score += S.wideWeight * (Math.abs(y) / vLim);
      // far enough from the spots already taken
      for (const o of spots) if (Math.hypot(o.x - x, o.y - y) < S.apart) score -= S.apartPenalty;
      return score;
    };
    const prev = t.supLast[k];
    for (const deg of win.angles) {
      for (const r of win.ranges) {
        const a = deg * DEG;
        // local frame: forward is the attacking direction, left is v (positive); both signs flip with the direction
        const x0 = rx + (Math.cos(a) * dir * r);
        const y0 = ry + Math.sin(a) * dir * r;
        const x = clamp(clamp(x0 * dir, uLo, uHi) * dir, -L / 2 + 2, L / 2 - 2);
        const y = clamp(clamp(y0 * dir, t.shift - t.half - S.blockSlack, t.shift + t.half + S.blockSlack) * dir, -vLim, vLim);
        const d = Math.hypot(x - owner.x, y - owner.y);
        if (d < S.minDistance - 0.01) continue;
        let score = worth(x, y);
        // keeps its place: near where this role stood a moment ago
        if (prev && Math.hypot(prev.x - x, prev.y - y) < S.stickRadius) score += S.stickBonus;
        if (!best || score > best.score) best = { x, y, score };
      }
    }
    // a role that stood somewhere decent a moment ago changes sides or depth only for a clearly better place: otherwise the man
    // sent to the old spot (often one who is a long way off and slow) would turn round half way and cut back through the carrier
    if (best && prev && Math.hypot(prev.x - owner.x, prev.y - owner.y) >= S.minDistance - 0.01 && Math.hypot(prev.x - best.x, prev.y - best.y) >= S.stickRadius) {
      const keep = worth(prev.x, prev.y) + S.stickBonus;
      if (best.score < keep + S.holdMargin) best = { x: prev.x, y: prev.y, score: keep };
    }
    if (!best) {
      // no spot of this role is far enough (the carrier is in a corner): straight out from him towards the middle
      const x = clamp(owner.x + dir * S.minDistance * 0.9, -L / 2 + 2, L / 2 - 2);
      best = { x, y: clamp(owner.y - Math.sign(owner.y || 1) * 4, -vLim, vLim), score: -9 };
    }
    spots.push(best);
    t.supLast[k] = { x: best.x, y: best.y };
  }

  // ---- who takes which: the cheapest way to cover the three spots, by distance run (a little by his place in the shape)
  const cost = (slot: number, k: number): number => {
    const pb = t.players[slot] as PlayerBrain;
    const p = w.players[t.base + slot] as Player;
    const sp = spots[k] as Cand;
    // the run counts in time, not metres: a slow man (his own top speed, `body.ts`) is further from the spot than a quick one, so the quick man goes to the far one
    const slow = SIM.player.sprintSpeed / w.bodyOf(p).top;
    let c = (1 - S.shapeShare) * Math.hypot(p.x - sp.x, p.y - sp.y) * slow + S.shapeShare * Math.hypot(pb.spotX - sp.x, pb.spotY - sp.y);
    if (pb.supRoleLast === ROLES[k]) c -= S.roleBonus;
    return c;
  };
  const minWidth = 2 * t.half - S.widthSlack;
  // the cost of one way of giving the roles out: the distances run, plus a price for leaving the ten outfield players narrower than `minWidth`
  const total = (who: readonly number[]): number => {
    let acc = 0;
    for (let k = 0; k < n; k++) acc += cost(who[k] as number, k);
    let vMin = carrierSlot >= 1 ? owner.y * dir : Infinity;
    let vMax = carrierSlot >= 1 ? owner.y * dir : -Infinity;
    for (let q = 1; q < STARTERS; q++) {
      if (q === carrierSlot || !t.alive[q]) continue;
      const at = who.indexOf(q);
      const v = (at >= 0 ? (spots[at] as Cand).y : (t.players[q] as PlayerBrain).spotY) * dir;
      if (v < vMin) vMin = v;
      if (v > vMax) vMax = v;
    }
    return acc + S.widthCost * Math.max(0, minWidth - (vMax - vMin));
  };
  const pick: number[] = new Array(n).fill(-1);
  let bestCost = Infinity;
  const chosen: number[] = [];
  const search = (k: number): void => {
    if (k === n) {
      const c = total(chosen);
      if (c < bestCost) {
        bestCost = c;
        for (let i = 0; i < n; i++) pick[i] = chosen[i] as number;
      }
      return;
    }
    for (const s of slots) {
      if (chosen.includes(s)) continue;
      chosen[k] = s;
      search(k + 1);
      chosen.length = k;
    }
  };
  search(0);
  // the roles stay with the players who had them unless another way is clearly cheaper (`switchMargin` m): no swapping about
  const held: number[] = [];
  for (let k = 0; k < n; k++) {
    const who = t.players.findIndex((p, q) => p.supRoleLast === ROLES[k] && slots.includes(q) && !held.includes(q));
    if (who < 0) break;
    held.push(who);
  }
  if (held.length === n && total(held) <= bestCost + S.switchMargin) for (let k = 0; k < n; k++) pick[k] = held[k] as number;

  // ---- hand out the jobs; a supporter who is marked checks towards the ball
  for (const p of t.players) p.supRole = null;
  for (let k = 0; k < n; k++) {
    const slot = pick[k] as number;
    const pb = t.players[slot] as PlayerBrain;
    const me = w.players[t.base + slot] as Player;
    const sp = spots[k] as Cand;
    let tx = sp.x;
    let ty = sp.y;
    // marked: an opponent within `markedWithin` of where he stands now, and he is already near his spot
    let mx = 0;
    let my = 0;
    let md = Infinity;
    for (const o of opps) {
      const d = Math.hypot(o.x - me.x, o.y - me.y);
      if (d < md) {
        md = d;
        mx = o.x;
        my = o.y;
      }
    }
    if (md < S.markedWithin && Math.hypot(sp.x - me.x, sp.y - me.y) < S.checkNear) {
      const dx = owner.x - me.x;
      const dy = owner.y - me.y;
      const D = Math.hypot(dx, dy) || 1;
      const step = Math.min(S.checkStep, Math.max(0, D - S.minDistance));
      // a few metres towards the ball, and away from the marker sideways
      let ox = me.x + (dx / D) * step;
      let oy = me.y + (dy / D) * step;
      const sx = -dy / D;
      const sy = dx / D;
      const side = (mx - me.x) * sx + (my - me.y) * sy >= 0 ? -1 : 1;
      ox += sx * side * S.checkAside;
      oy += sy * side * S.checkAside;
      if (Math.hypot(ox - owner.x, oy - owner.y) >= S.minDistance) {
        tx = clamp(ox, -L / 2 + 2, L / 2 - 2);
        ty = clamp(oy, -vLim, vLim);
        pb.checking = true;
      } else pb.checking = false;
    } else pb.checking = false;
    // a spot on the far side of the carrier is reached round him, never through him (a slow man whose spot flipped to the other
    // flank would otherwise run straight at the ball carrier and stand on him)
    const around = detour(owner, me, tx, ty);
    if (around) {
      tx = around.x;
      ty = around.y;
    }
    pb.supX = tx;
    pb.supY = ty;
    pb.supRole = ROLES[k] as SupportRole;
    t.supports[slot] = true;
  }
  for (const p of t.players) p.supRoleLast = p.supRole;
}

/**
 * A striker makes a run in behind when there is space: the team has the ball in the opponents' half or the middle third, the last
 * outfield defender is far enough from his goal for the space to be worth running into, and the carrier could play the ball there. He
 * runs to a point `S.behind.past` metres beyond the last defender (never past `S.behind.limit` of the pitch: no running far past the
 * last man), in the widest gap of the defence, for a few seconds. One run at a time, and a rest after it.
 */
function behindRun(t: TeamBrain, m: AiMatch, owner: Player, dir: number, opps: readonly Opp[], human: HumanInputs, carrierSlot: number): void {
  const B = S.behind;
  if (t.runnerSlot >= 0) {
    const pb = t.players[t.runnerSlot] as PlayerBrain;
    const me = m.world.players[t.base + t.runnerSlot] as Player;
    if (pb.runUntil <= m.steps || Math.hypot(pb.runX - me.x, pb.runY - me.y) < B.arrived || !t.eligible(t.runnerSlot, human)) {
      pb.runUntil = Math.min(pb.runUntil, m.steps);
      pb.behind = false;
      t.runnerSlot = -1;
      t.runRestUntil = m.steps + Math.round(B.restSeconds / SIM.dt);
    } else return;
  }
  if (m.steps < t.runRestUntil || carrierSlot < 0) return;
  const cu = owner.x * dir;
  if (cu < B.carrierFrom) return;
  // timed for the passer (Round 8): he goes while the carrier can play it, facing their goal and not closed down (with ball play: without
  // it there is no passer to time a run for)
  const play = m.ballPlay === true;
  const goalA = Math.atan2(-owner.y, (L / 2) * dir - owner.x);
  if (play && (Math.abs(Math.atan2(Math.sin(owner.heading - goalA), Math.cos(owner.heading - goalA))) > B.readyAngle || nearestOpp(opps, owner.x, owner.y) < B.readyFree)) return;
  // the last outfield defender: the opponent furthest towards his own goal, which is the furthest along our attack
  let lastU = -Infinity;
  for (const o of opps) if (!o.gk) lastU = Math.max(lastU, o.x * dir);
  if (!Number.isFinite(lastU) || lastU > B.spaceLimit) return;
  const targetU = Math.min(lastU + B.past, B.limit);
  if (targetU - cu < B.minAhead || (play && targetU < lastU + 1)) return;
  // the gaps between the defenders near the last line (across the pitch), and for each wide enough one the striker who could run into it
  const vs: number[] = [-(W / 2 - 4)];
  for (const o of opps) if (!o.gk && o.x * dir > lastU - B.lineDepth) vs.push(o.y * dir);
  vs.push(W / 2 - 4);
  vs.sort((a, b) => a - b);
  const tx = targetU * dir;
  let best = -1;
  let bestScore = -Infinity;
  let bestY = 0;
  for (let i = 0; i + 1 < vs.length; i++) {
    const lo = vs[i] as number;
    const hi = vs[i + 1] as number;
    if (hi - lo < B.minGap) continue;
    const ty = ((hi + lo) / 2) * dir;
    // the carrier must be able to find him there: not a long way off, and the lane not shut
    if (Math.hypot(tx - owner.x, ty - owner.y) > B.maxPass) continue;
    const lane = clearance(opps, owner.x, owner.y, tx, ty, 0);
    if (lane < B.laneNeed) continue;
    for (let s = STARTERS - 2; s < STARTERS; s++) {
      const pb = t.players[s] as PlayerBrain;
      if (s === carrierSlot || !t.eligible(s, human) || pb.runUntil > m.steps) continue;
      const p = m.world.players[t.base + s] as Player;
      // (a man with too little left in his legs would make the run at a jog: he waits for the next one)
      if (play && p.stamina < B.fresh) continue;
      const d = Math.hypot(p.x - tx, p.y - ty);
      if (d > B.maxRun) continue;
      const score = -d + 0.5 * Math.min(lane, 8) + 0.2 * (hi - lo);
      if (score > bestScore) {
        bestScore = score;
        best = s;
        bestY = ty;
      }
    }
  }
  if (best < 0) return;
  const pb = t.players[best] as PlayerBrain;
  pb.runX = tx;
  pb.runY = bestY;
  pb.behind = true;
  pb.runUntil = m.steps + Math.round(B.seconds / SIM.dt);
  t.runnerSlot = best;
  t.supports[best] = false;
}
