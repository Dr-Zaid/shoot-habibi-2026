/**
 * The computer players at a restart (Milestone 4, step 2): who takes it, where everybody goes, and how he walks there. Nobody is
 * placed: every player walks (or runs) to his spot through a SimInput, the same stick and sprint a human's phone sends, so he is as
 * quick as his legs. The spots are planned once, when the set-up begins (`planSetPiece`); `walkInput` steers a player to his spot.
 *
 *  - Throw-in: the nearest outfield player takes it; two or three teammates offer short options (square, forward, back) and the
 *    opponents pick them up; everybody else keeps the team's shape for the ball's place.
 *  - Goal kick: the keeper takes it; his team spreads out to receive; the opponents hold a high line just outside the penalty area.
 *  - Corner: the nearest outfield player takes it; the attackers fill the near post, the far post, the penalty spot and the edge of the
 *    area, two stay back; the defenders cover both posts, mark the places and keep the rest of the shape.
 *  - Dropped ball: the nearest outfield player of the team that gets it; everybody else keeps 4 m away in the shape.
 * Nobody is sent where the laws forbid: opponents stand beyond the distance asked of them (2 m, 9.15 m, outside the penalty area, 4 m),
 * and teammates keep 3 m from the ball so they do not get in the taker's way.
 */
import { STARTERS } from '../../data/team';
import { SIM } from '../config';
import { FORMATIONS } from '../formations';
import { FK, goalGeometry, planWall, pushFromPoints, wallSize } from '../rules/freekick';
import { RESTART, inPenaltyArea, type RestartKind, type SetPiece } from '../rules/restarts';
import type { Player, SimInput } from '../world';
import { chooseKicker } from './freekick';
import { keeperSpot } from './keeper';
import { setMove } from './steer';
import type { AiMatch } from './team';
import { AI } from './tuning';

const L = SIM.pitch.length;
const W = SIM.pitch.width;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const sign = (v: number): -1 | 1 => (v < 0 ? -1 : 1);

interface Pt {
  x: number;
  y: number;
}

/** A throw-in's run down the line (Round 8): from a place `fromAlong` m on and `fromIn` m in from the line, he runs to `along` m on and `inField` m in (m, from the throw). */
const THROW_RUN = { fromAlong: 2, fromIn: 15, along: 14, inField: 3 };
/** Teammates keep at least this far (m) from the ball at a restart, so they are not in the taker's way. */
const MATE_CLEAR = 3;

/**
 * The outfield player of `team` who takes a restart at (x, y): the nearest one on his feet (the keeper for a goal kick). `avoid(i)`
 * rules a player out (a second human's own player, say). Ties go to the lower index.
 */
export function chooseTaker(m: AiMatch, kind: RestartKind, team: 0 | 1, x: number, y: number, avoid: (i: number) => boolean = () => false): number {
  const base = team * STARTERS;
  if (kind === 'goalKick') return base;
  if (kind === 'freeKick' || kind === 'penalty') return chooseKicker(m, kind, team, x, y, avoid);
  let best = -1;
  let bestD = Infinity;
  for (let slot = 1; slot < STARTERS; slot++) {
    const i = base + slot;
    const p = m.world.players[i] as Player;
    if (!p.active || avoid(i)) continue;
    // a man on the ground counts as further off: somebody on his feet takes it
    const d = Math.hypot(p.x - x, p.y - y) + (p.knocked > 0 || p.slide.active ? 20 : 0);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best >= 0 ? best : base + 1;
}

/** Where slot `slot` of a team in `formation` stands for a block built round a ball at (ballU, ballV) in the team's own terms (the shape of `TeamBrain.plan`, without the smoothing). */
function shapeSpot(s: { depth: number; wide: number }, dir: number, ballU: number, ballV: number, attack: boolean): Pt {
  const T = AI.shape;
  const len = attack ? T.lengthIn : T.lengthOut;
  const half = (attack ? T.widthIn : T.widthOut) / 2;
  const b = clamp(attack ? ballU - T.attackBallShare * len : T.defendFollow * ballU + T.defendFrontAhead - len, T.backLimit, T.frontLimit - len);
  const shift = clamp(T.sideShift * ballV, -T.sideShiftMax, T.sideShiftMax);
  const vLimit = W / 2 - T.sideInset;
  const u = b + s.depth * len;
  const v = clamp(s.wide * half + shift, -vLimit, vLimit);
  return { x: u * dir, y: v * dir };
}

/** Pushes a point out to `d` metres from (cx, cy), straight away from it (or towards the middle of the pitch if it is on it). */
function pushFrom(p: Pt, cx: number, cy: number, d: number): Pt {
  const dx = p.x - cx;
  const dy = p.y - cy;
  const dist = Math.hypot(dx, dy);
  if (dist >= d) return p;
  if (dist < 1e-6) {
    const ux = -cx;
    const uy = -cy;
    const ul = Math.hypot(ux, uy) || 1;
    return { x: cx + (ux / ul) * d, y: cy + (uy / ul) * d };
  }
  return { x: cx + (dx / dist) * d, y: cy + (dy / dist) * d };
}

/** Pushes a point out of the penalty area of the goal on `side`, by the shorter way (the front edge or the side edge), a margin beyond the line. */
function pushOutOfArea(p: Pt, side: number): Pt {
  if (!inPenaltyArea(side, p.x, p.y)) return p;
  const front = L / 2 - SIM.keeper.areaDepth - RESTART.margin;
  const toFront = p.x * side - front;
  const toSide = SIM.keeper.areaHalfWidth + RESTART.margin - Math.abs(p.y);
  if (toFront <= toSide) return { x: side * front, y: p.y };
  return { x: p.x, y: sign(p.y) * (SIM.keeper.areaHalfWidth + RESTART.margin) };
}

/** Keeps a spot on the pitch (a man may stand a little outside the lines, but not far). */
const inside = (p: Pt): Pt => ({ x: clamp(p.x, -L / 2 + 1, L / 2 - 1), y: clamp(p.y, -W / 2 + 1, W / 2 - 1) });

/** The nearest unassigned player of a list to a point, removed from the list; null when none is left. */
function takeNearest(pool: number[], players: readonly Player[], at: Pt): number {
  let best = -1;
  let bestD = Infinity;
  for (let k = 0; k < pool.length; k++) {
    const p = players[pool[k] as number] as Player;
    const d = Math.hypot(p.x - at.x, p.y - at.y);
    if (d < bestD) {
      bestD = d;
      best = k;
    }
  }
  if (best < 0) return -1;
  return pool.splice(best, 1)[0] as number;
}

/**
 * A free kick (Milestone 4, step 3): a direct kick near enough to goal (and not taken quickly) gets a wall of the defending side's
 * nearest men, set across the way to the near post 9.15 m from the ball, with the keeper covering the open side; the attackers'
 * places keep 1 m from it (the legality pass below). Without a wall the opponents simply keep their distance. Fills `sp.wall` and `sp.keeper`.
 */
function planFreeKickRoles(m: AiMatch, sp: SetPiece, targets: Array<Pt | null>, foes: number[]): void {
  const attackSide = m.attackDir[sp.team] as -1 | 1;
  const opp = 1 - sp.team;
  const g = goalGeometry(sp.x, sp.y, attackSide);
  sp.wall = [];
  sp.keeper = -1;
  const kIdx = opp * STARTERS;
  if (!(sp.direct && !sp.quick && g.dist <= FK.wallRange)) {
    // no wall: a keeper the ball is within 9.15 m of stands on his line, where the law lets him
    const kt = targets[kIdx] as Pt;
    if (Math.hypot(kt.x - sp.x, kt.y - sp.y) < RESTART.freeKickDistance + RESTART.margin) {
      targets[kIdx] = { x: attackSide * (L / 2 - RESTART.keeperLineSlack * 0.5), y: clamp(sp.y * 0.3, -SIM.goal.width / 2 + 0.8, SIM.goal.width / 2 - 0.8) };
      sp.keeper = kIdx;
    }
    return;
  }
  const plan = planWall(sp.x, sp.y, attackSide, wallSize(g.dist, g.angle));
  const pool = foes.slice();
  for (const pt of plan.pts) {
    const j = takeNearest(pool, m.world.players, pt);
    if (j < 0) break;
    targets[j] = pt;
    sp.wall.push(j);
  }
  targets[kIdx] = plan.keeper;
  sp.keeper = kIdx;
}

/**
 * A penalty (Law 14): the defending keeper on his line, the others outside the area and the arc and behind the mark: two of each side
 * on the arc's edge for the rebound, everybody else well back, in a staggered line.
 */
function planPenaltyRoles(m: AiMatch, sp: SetPiece, targets: Array<Pt | null>, mates: number[], foes: number[]): void {
  const side = sp.side as -1 | 1;
  const goalX = side * (L / 2);
  const depthX = (d: number) => goalX - side * d;
  const kIdx = (1 - sp.team) * STARTERS;
  sp.keeper = kIdx;
  targets[kIdx] = { x: goalX - side * 0.3, y: 0 };
  const w = m.world;
  const spread = (pool: number[], edge: readonly Pt[]) => {
    for (const r of edge) {
      const i = takeNearest(pool, w.players, r);
      if (i < 0) break;
      targets[i] = r;
    }
    let k = 0;
    for (const i of pool) {
      const t = targets[i] as Pt;
      targets[i] = { x: depthX(FK.penaltyOthersDepth + (k % 3) * 1.4), y: clamp(t.y, -W / 2 + 2, W / 2 - 2) };
      k++;
    }
  };
  const edge = (y: number): Pt => ({ x: depthX(FK.penaltyArcDepth), y });
  spread(mates.slice(), [edge(FK.penaltyArcWidth), edge(-FK.penaltyArcWidth)]);
  spread(foes.slice(), [edge(12.5), edge(-12.5)]);
}

/**
 * Fills `sp.targets` for every player of the set-up: the taker, the teammates' places and the opponents' places, all legal. The
 * taker has already been chosen (`sp.taker`). Deterministic: no random numbers.
 */
export function planSetPiece(m: AiMatch, sp: SetPiece): void {
  const w = m.world;
  const spot: Pt = { x: sp.x, y: sp.y };
  const team = sp.team;
  const opp = (1 - team) as 0 | 1;
  const dirT = m.attackDir[team] as number;
  const dirO = m.attackDir[opp] as number;
  // the places in the shape of each side: its formation's own, or (after a sending-off) the shape for the men it has left
  m.brains?.teams[team].sync(w);
  m.brains?.teams[opp].sync(w);
  const spotsOf = (t: 0 | 1, slot: number) => m.brains?.teams[t].spots[slot] ?? (FORMATIONS[m.teams[t].formation].play[slot] as { depth: number; wide: number });
  const targets: Array<Pt | null> = new Array<Pt | null>(2 * STARTERS).fill(null);
  const baseOf = (t: number) => t * STARTERS;

  // ---- the shape both teams keep unless a role says otherwise: with the ball where it is (a goal kick: a stand-in ball)
  let ballUT = spot.x * dirT;
  let ballUO = spot.x * dirO;
  if (sp.kind === 'goalKick') {
    ballUT = -15;
    ballUO = L / 2 - SIM.keeper.areaDepth - 4;
  }
  const bvT = spot.y * dirT;
  const bvO = spot.y * dirO;
  for (let s = 1; s < STARTERS; s++) {
    // the side taking the restart is in its attacking phase, the other defends (a man who is off the pitch has no place)
    if ((w.players[baseOf(team) + s] as Player).active) targets[baseOf(team) + s] = shapeSpot(spotsOf(team, s), dirT, ballUT, bvT, true);
    if ((w.players[baseOf(opp) + s] as Player).active) targets[baseOf(opp) + s] = shapeSpot(spotsOf(opp, s), dirO, ballUO, bvO, false);
  }
  // keepers: where the keeper's brain would put them for this ball
  const keeperTarget = (t: 0 | 1): Pt => {
    const d = m.attackDir[t] as number;
    return keeperSpot(spot.x, spot.y, -(L / 2) * d);
  };
  targets[baseOf(team)] = keeperTarget(team);
  targets[baseOf(opp)] = keeperTarget(opp);

  const mates: number[] = [];
  const foes: number[] = [];
  for (let s = 1; s < STARTERS; s++) {
    if (baseOf(team) + s !== sp.taker && (w.players[baseOf(team) + s] as Player).active) mates.push(baseOf(team) + s);
    if ((w.players[baseOf(opp) + s] as Player).active) foes.push(baseOf(opp) + s);
  }

  // ---- the roles
  if (sp.kind === 'throwIn') {
    const n = -sign(spot.y); // into the pitch
    const opts: Pt[] = [
      { x: spot.x + 7 * dirT, y: spot.y + 5 * n },
      { x: spot.x, y: spot.y + 10 * n },
      { x: spot.x - 7 * dirT, y: spot.y + 5 * n },
    ];
    const pool = mates.slice();
    sp.run = null;
    for (const o of opts) {
      const at = inside(o);
      const i = takeNearest(pool, w.players, at);
      if (i < 0) break;
      targets[i] = at;

      // an opponent picks him up, goal side
      const j = takeNearest(foes, w.players, at);
      if (j >= 0) targets[j] = inside({ x: at.x - dirO * 0 + dirT * 1.6, y: at.y });
    }
    // a fourth man (Round 8) waits further in and, once the throw is given the go, runs diagonally down the line: somebody on the move to
    // throw to, and the three places above kept
    const from = inside({ x: spot.x + THROW_RUN.fromAlong * dirT, y: spot.y + THROW_RUN.fromIn * n });
    // (with ball play only: without it nobody throws to him, and the throw-in passing from side to side on its countdown had him sprint at
    // every one of them until he was spent)
    const runner = m.ballPlay === true ? takeNearest(pool, w.players, from) : -1;
    if (runner >= 0) {
      targets[runner] = from;
      sp.run = { i: runner, ...inside({ x: spot.x + THROW_RUN.along * dirT, y: spot.y + THROW_RUN.inField * n }) };
    }
  } else if (sp.kind === 'corner') {
    const gx = sp.side * (L / 2);
    const inward = -sp.side;
    const cs = sp.cornerSide;
    const roles: Pt[] = [
      { x: gx + inward * 11, y: 0 }, // the penalty spot
      { x: gx + inward * 5, y: cs * 2.4 }, // the near post
      { x: gx + inward * 5.5, y: -cs * 3.8 }, // the far post
      { x: gx + inward * 17.5, y: -cs * 5 }, // the edge of the area
      { x: gx + inward * 18.5, y: cs * 8 }, // the edge, near side
      { x: gx + inward * 30, y: -cs * 2 }, // a man back
      { x: gx + inward * 36, y: cs * 12 }, // another, further back
    ];
    const pool = mates.slice();
    const placed: Pt[] = [];
    for (const r of roles) {
      const i = takeNearest(pool, w.players, r);
      if (i < 0) break;
      targets[i] = r;
      placed.push(r);
    }
    // the defenders: both posts first, then one on each of the nearest places, goal side of them
    const dpool = foes.slice();
    for (const post of [
      { x: gx + inward * 0.8, y: cs * 3.2 },
      { x: gx + inward * 0.8, y: -cs * 3.2 },
    ]) {
      const j = takeNearest(dpool, w.players, post);
      if (j >= 0) targets[j] = post;
    }
    for (const r of placed.slice(0, 5)) {
      const j = takeNearest(dpool, w.players, r);
      if (j < 0) break;
      const toGoalX = gx - r.x;
      const toGoalY = -r.y;
      const l = Math.hypot(toGoalX, toGoalY) || 1;
      targets[j] = { x: r.x + (toGoalX / l) * 1.2, y: r.y + (toGoalY / l) * 1.2 };
    }
  } else if (sp.kind === 'freeKick') {
    planFreeKickRoles(m, sp, targets, foes);
  } else if (sp.kind === 'penalty') {
    planPenaltyRoles(m, sp, targets, mates, foes);
  } else if (sp.kind === 'droppedBall') {
    // nothing special: the shape
  }

  // ---- the taker
  const takerTeam = sp.taker < STARTERS ? 0 : 1;
  const dTaker = m.attackDir[takerTeam] as number;
  if (sp.kind === 'throwIn') {
    targets[sp.taker] = { x: spot.x - dTaker * 0.0, y: spot.y + sign(spot.y) * 0.45 };
  } else if (sp.kind === 'corner') {
    targets[sp.taker] = { x: spot.x + sp.side * 0.4, y: spot.y + sp.cornerSide * 0.4 };
  } else if (sp.kind === 'goalKick') {
    // the keeper walks to the ball from his goal line side
    targets[sp.taker] = { x: spot.x + sp.side * 0.3, y: spot.y };
  } else {
    const p = w.players[sp.taker] as Player;
    const ux = p.x - spot.x;
    const uy = p.y - spot.y;
    const ul = Math.hypot(ux, uy) || 1;
    targets[sp.taker] = { x: spot.x + (ux / ul) * 0.4, y: spot.y + (uy / ul) * 0.4 };
  }

  // ---- legal everywhere
  for (let i = 0; i < 2 * STARTERS; i++) {
    let t = targets[i];
    if (!t || i === sp.taker) continue;
    const isMate = i < STARTERS === (team === 0);
    if (sp.kind === 'penalty') continue; // every place was made legal when it was planned
    if (sp.kind === 'freeKick') {
      if (sp.wall.includes(i) || i === sp.keeper) continue;
      if (isMate) {
        t = pushFrom(t, spot.x, spot.y, MATE_CLEAR);
        if (sp.wall.length >= 3) t = pushFromPoints(t, sp.wall.map((j) => targets[j] as Pt), FK.attackerClear);
      } else {
        t = pushFrom(t, spot.x, spot.y, RESTART.freeKickDistance + RESTART.margin);
        if (i % STARTERS !== 0 && sp.side !== 0) t = pushOutOfArea(t, sp.side);
      }
      targets[i] = t;
      continue;
    }
    if (sp.kind === 'throwIn') t = isMate ? pushFrom(t, spot.x, spot.y, MATE_CLEAR) : pushFrom(t, spot.x, spot.y, RESTART.throwInDistance + RESTART.margin);
    else if (sp.kind === 'corner') t = isMate ? pushFrom(t, spot.x, spot.y, MATE_CLEAR) : pushFrom(t, spot.x, spot.y, RESTART.cornerDistance + RESTART.margin);
    else if (sp.kind === 'droppedBall') t = pushFrom(t, spot.x, spot.y, RESTART.droppedDistance + RESTART.margin);
    else {
      // a goal kick: the keeper stays out of the way of the spot; the opponents stay out of the area; nobody else is within 3 m
      t = pushFrom(t, spot.x, spot.y, MATE_CLEAR);
      if (!isMate && i % STARTERS !== 0) t = pushOutOfArea(t, sp.side);
    }
    targets[i] = t;
  }
  // the opponents' keeper is a special case at a goal kick: he is beyond the other end and stays there (his own keeper spot, fine)
  sp.targets = targets;
}

/**
 * Steers `me` to (tx, ty): a stick and a sprint amount for the speed the distance asks for (as `steer` does in open play), stopping
 * on the spot. `moving` is the hysteresis flag of this player (start further than 0.7 m, stop nearer than 0.25 m). Returns whether
 * he is on the move.
 */
export function walkInput(me: Player, tx: number, ty: number, out: SimInput, moving: boolean): boolean {
  const S = AI.steer;
  const dx = tx - me.x;
  const dy = ty - me.y;
  const d = Math.hypot(dx, dy);
  const go = moving ? d >= S.stop : d >= S.start;
  out.pass = false;
  out.shoot = false;
  out.through = false;
  out.long = false;
  out.slide = false;
  if (!go) {
    setMove(out, 0, 0, 0);
    return false;
  }
  let speed: number = d >= S.sprintFrom ? SIM.player.sprintSpeed : d >= S.fastFrom ? S.fastSpeed : SIM.player.jogSpeed;
  speed = Math.min(speed, Math.sqrt(2 * S.arriveDecel * Math.max(0, d - S.stop)));
  setMove(out, dx / d, dy / d, speed);
  return true;
}
