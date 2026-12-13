/**
 * Round 8 (docs/plans/m8-runs-headers.md): the ball in the air and runs in behind, measured in a real `Match` (tools/air.mjs, and the
 * permanent bars in tests/air-scenes.test.ts). Only the stick and the buttons go in; deterministic; no browser.
 *
 *  - `kickScene`: a lofted ball (a keeper's long kick, a long ball up the middle, a cross from either wing, a computer's throw-in, a
 *    person's long pass to a teammate) struck in a settled match. Was a player of the attacking side at the spot when it came down (or
 *    first touched it)? Was it headed or touched before it was left to bounce? Who won it, was it a duel?
 *  - `duelTrial`: two men, one of each side, under one high ball: do both jump, who wins, does either pass through the other?
 *  - `runTrial`: a person's man carries the ball into the other half: how often is a teammate on a run in behind, onside now and beyond the
 *    last defender a second later?
 */
import { STARTERS } from '../src/data/team';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { HOLD_STEPS, longLanding } from '../src/sim/ai/kickmath';
import { pathOf } from '../src/sim/ballphysics';
import { SIM } from '../src/sim/config';
import { Match } from '../src/sim/match';
import { Rng } from '../src/sim/rng';
import { NO_INPUT, type Player, type SimInput } from '../src/sim/world';
import { ScriptedPerson } from './defend-lib';

export type Level = 'easy' | 'normal' | 'hard' | 'legend';
const SPS = Math.round(1 / SIM.dt);
const L = SIM.pitch.length;
const W = SIM.pitch.width;

/**
 * keeper, middle, crossL, crossR: the kick is scripted (the stick and Long, no pass assist): a ball with nobody in mind, a clearance.
 * throw: the computer's own throw-in. pKeeper, pLong, pCross, pThrow: a person's kick with the pass assist, at a teammate placed for it (a
 * keeper's long kick to the striker, a long ball 28 to 38 m up to a forward, a cross to a man at the penalty spot, a throw-in down the
 * line), with a man of theirs on him.
 */
export const SCENES = ['keeper', 'middle', 'crossL', 'crossR', 'throw', 'pKeeper', 'pLong', 'pCross', 'pThrow'] as const;
export type Scene = (typeof SCENES)[number];

export interface SceneResult {
  scene: Scene;
  difficulty: Level;
  seed: number;
  /** The ball was struck as planned (the kicker still had it). */
  valid: boolean;
  /** A player of the attacking side (not the kicker) within `AT_SPOT` m of the ball when it was first touched or first bounced. */
  atSpot: boolean;
  /** It was touched (a header, a chest, a volley, a foot) before it bounced, or within `LATE_TOUCH` s of the bounce. */
  touched: boolean;
  /** The side that touched it first (-1: nobody in the time), and whether that touch was in the air (a header or a volley or a cushion). */
  firstTeam: number;
  firstAir: boolean;
  firstHeader: boolean;
  /** The first touch was a duel in the air (both sides up for it). */
  duel: boolean;
  /** The receiver the pass was meant for (-1: none), whether he touched it first, and whether his side then had it. */
  receiver: number;
  receiverFirst: boolean;
  kept: boolean;
  /** Why the scene was not valid ('' when it was). */
  why: string;
  /** A throw-in: a teammate within 25 m of the thrower was on the move (faster than 3 m/s) when it was let go. */
  option: boolean;
}

/** Within this many metres of the ball counts as being at the spot. */
export const AT_SPOT = 2.5;
/** A touch this soon after the first bounce still counts as attacking the ball (a half-volley, a ball killed on the bounce). */
export const LATE_TOUCH = 0.4;

const input = (o: Partial<SimInput> = {}): SimInput => ({ ...NO_INPUT, ...o });

/** The hold of the Long button that lands nearest `d` metres away. */
function holdFor(d: number): number {
  let best = 1;
  let err = Infinity;
  for (let n = 2; n <= HOLD_STEPS.long; n++) {
    const e = Math.abs(longLanding(n).d - d);
    if (e < err) {
      err = e;
      best = n;
    }
  }
  return best;
}

/** The outfield player of `team` nearest (x, y), not `except`. */
function nearestOf(m: Match, team: number, x: number, y: number, except = -1): number {
  let best = -1;
  let bd = Infinity;
  for (let s = 1; s < STARTERS; s++) {
    const i = team * STARTERS + s;
    const p = m.world.players[i] as Player;
    if (i === except || !p.active) continue;
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return best;
}

/** Nobody of the other side within 10 m of the man on the ball: he has the time to strike it (a pressed kicker is another scene). */
function keepAway(m: Match, kicker: number): void {
  const w = m.world;
  const k = w.players[kicker] as Player;
  for (let s = 1; s < STARTERS; s++) {
    const i = (1 - k.team) * STARTERS + s;
    const p = w.players[i] as Player;
    const d = Math.hypot(p.x - k.x, p.y - k.y);
    if (d < 10) w.placePlayer(i, k.x + ((p.x - k.x) / (d || 1)) * 10, k.y + ((p.y - k.y) / (d || 1)) * 10, p.heading);
  }
}

/**
 * The match settles round the man on the ball: 3 s for the team brains' shapes to follow the ball (the block moves smoothly), every outfield
 * player but him put on the place his brain gives him then, and `after` s more for everybody to be moving in it. `hold` steps the match
 * with the kicker standing on the ball.
 */
function settle(m: Match, kicker: number, hold: () => void, after = 0.8): void {
  const w = m.world;
  for (let s = 0; s < 3 * SPS; s++) {
    hold();
    keepAway(m, kicker);
  }
  if (m.brains) {
    for (let t = 0; t < 2; t++) {
      const tb = m.brains.teams[t as 0 | 1];
      for (let s = 1; s < STARTERS; s++) {
        const i = t * STARTERS + s;
        const pb = tb.players[s];
        if (i === kicker || !pb) continue;
        w.placePlayer(i, pb.spotX, pb.spotY, Math.atan2(w.ball.y - pb.spotY, w.ball.x - pb.spotX));
      }
    }
  }
  keepAway(m, kicker);
  for (let s = 0; s < Math.round(after * SPS); s++) {
    hold();
    keepAway(m, kicker);
  }
}

export function kickScene(scene: Scene, difficulty: Level, seed: number): SceneResult {
  const person = scene.startsWith('p');
  const m = new Match(HOME_TEST, AWAY_TEST, { seed, kickoffTeam: 0, difficulty, humans: person ? [{ team: 0 }] : [] });
  const w = m.world;
  const rng = new Rng(seed * 7919 + 101);
  const dir = m.attackDir[0] as number;
  const r: SceneResult = { scene, difficulty, seed, valid: false, atSpot: false, touched: false, firstTeam: -1, firstAir: false, firstHeader: false, duel: false, receiver: -1, receiverFirst: false, kept: false, why: '', option: false };

  if (scene === 'pThrow') {
    const u = rng.range(-10, 25);
    const side = seed % 2 ? 1 : -1;
    m.awardRestart('throwIn', 0, u * dir, side * (W / 2));
    const n = Math.round(HOLD_STEPS.pass * 0.6);
    let pressed = 0;
    for (let s = 0; s < 15 * SPS; s++) {
      const sp = m.setPiece;
      const me = m.controlled(0);
      const p = w.players[me] as Player;
      // down the line: 15 m on, 4 m in from it
      const a = Math.atan2(side * (W / 2 - 4) - p.y, p.x + 15 * dir - p.x);
      let o: Partial<SimInput> = {};
      if (sp && sp.taker === me && sp.goStep >= 0 && m.steps - sp.goStep >= 30) {
        if (pressed < n) o = { pass: true, x: Math.cos(a), y: Math.sin(a) };
        else o = { x: Math.cos(a), y: Math.sin(a) };
        pressed++;
      }
      if (pressed === n + 1) {
        for (let k = 1; k < STARTERS; k++) {
          const q = w.players[k] as Player;
          if (k !== me && q.active && q.speed > 3 && Math.hypot(q.x - p.x, q.y - p.y) < 25) r.option = true;
        }
      }
      const k0 = w.lastKick.step;
      m.step([], [input(o)]);
      if (w.lastKick.step !== k0 && w.lastKick.player === me && m.state === 'play') {
        r.valid = true;
        r.receiver = m.brains?.teams[0].pass?.to ?? -1;
        follow(m, me, r, [input({})]);
        return r;
      }
    }
    r.why = 'no throw';
    return r;
  }

  if (scene === 'throw') {
    const u = rng.range(5, 30);
    const side = seed % 2 ? 1 : -1;
    m.awardRestart('throwIn', 0, u * dir, side * (W / 2));
    // until the throw is taken (at most 15 s)
    let s = 0;
    for (; s < 15 * SPS; s++) {
      m.step([]);
      if (w.lastKick.step >= 0 && w.lastKick.step === w.steps - 1 && m.state === 'play') break;
    }
    if (s >= 15 * SPS) return r;
    r.valid = true;
    r.receiver = m.brains?.teams[0].pass?.to ?? -1;
    follow(m, w.lastKick.player, r, []);
    return r;
  }

  // where the kick is from, and where it is meant to land (u: towards the goal team 0 attacks)
  let fu = 0;
  let fv = 0;
  let tu = 0;
  let tv = 0;
  if (scene === 'keeper' || scene === 'pKeeper') {
    fu = -(L / 2 - 18);
    fv = rng.range(-6, 6);
    tu = rng.range(2, 14);
    tv = rng.range(-10, 10);
  } else if (scene === 'middle' || scene === 'pLong') {
    fu = rng.range(-22, -14);
    fv = rng.range(-8, 8);
    tu = fu + rng.range(28, 38);
    tv = rng.range(-8, 8);
  } else {
    const side = scene === 'crossL' || (scene === 'pCross' && seed % 2 === 1) ? 1 : -1;
    fu = L / 2 - rng.range(10, 16);
    fv = side * rng.range(24, 29);
    tu = L / 2 - rng.range(8, 12);
    tv = -side * rng.range(0, 4);
  }
  const fx = fu * dir;
  const fy = fv;
  const tx = tu * dir;
  const ty = tv;
  const kicker = scene === 'keeper' || scene === 'pKeeper' ? 0 : nearestOf(m, 0, fx, fy);
  let aim = Math.atan2(ty - fy, tx - fx);
  let wiggle = 0;
  if (scene === 'pKeeper') {
    // the person's keeper catches a ball in his area (it comes to him at chest height); control goes to him, and he kicks it out of his hands
    const gx = -(L / 2 - 8) * dir;
    w.placePlayer(0, gx, fv, dir > 0 ? 0 : Math.PI);
    w.placeBall(gx + 5 * dir, fv);
    w.ball.z = 1.2;
    w.ball.vx = -7 * dir;
    w.ball.vz = 1.5;
    w.ball.lastTouch = 15;
    for (let s = 0; s < 90 && !(w.ball.owner === 0 && (w.players[0] as Player).keeper.holding); s++) m.step([], [input({ x: 0.2 * dir })]);
    if (!(w.ball.owner === 0 && (w.players[0] as Player).keeper.holding)) {
      r.why = 'no catch';
      return r;
    }
    aim = Math.atan2(ty - fv, tx - gx);
  } else {
    w.placePlayer(kicker, fx, fy, aim);
    w.placeBall(fx + 0.4 * Math.cos(aim), fy + 0.4 * Math.sin(aim));
    w.ball.lastTouch = kicker;
    if (person) (m.control as unknown as { ctrl: number[] }).ctrl[0] = kicker;
  }
  const hold = (o: Partial<SimInput>): void => {
    // (a person's keeper with the ball in his hands: the stick nudged to and fro, so he is not idle and does not play it out himself)
    if (scene === 'pKeeper' && o.x === undefined) o = { ...o, x: (wiggle++ % 2 ? 0.2 : -0.2) * dir };
    if (person) m.step([], [input(o)]);
    else {
      const ins: Array<SimInput | null> = [];
      ins[kicker] = input(o);
      m.step(ins);
    }
  };
  settle(m, kicker, () => hold({}), person ? 0.5 : 0.8);
  if (person) {
    // the man it is for: a forward (by the seed) on the spot, a man of theirs 3 m goal side of him; a moment for both to be moving
    const mate = nearestOf(m, 0, tx, ty, kicker);
    const foe = nearestOf(m, 1, tx, ty);
    w.placePlayer(mate, tx, ty, Math.atan2(fy - ty, fx - tx));
    w.placePlayer(foe, tx + 3 * dir, ty, Math.atan2(fy - ty, fx - tx));
    for (let s = 0; s < Math.round(0.3 * SPS); s++) {
      hold({});
      keepAway(m, kicker);
    }
  }
  if (w.ball.owner !== kicker || m.state !== 'play') {
    r.why = `settle: owner ${w.ball.owner} state ${m.state}`;
    return r;
  }
  const kp = w.players[kicker] as Player;
  if (scene === 'pKeeper') aim = Math.atan2(ty - kp.y, tx - kp.x);
  const n = holdFor(Math.hypot(tx - kp.x, ty - kp.y));
  const sx = Math.cos(aim) * (person ? 1 : 0.15);
  const sy = Math.sin(aim) * (person ? 1 : 0.15);
  for (let s = 0; s < n; s++) hold({ long: true, x: sx, y: sy });
  const before = w.lastKick.step;
  for (let s = 0; s < 20 && w.lastKick.step === before; s++) hold({ x: sx, y: sy });
  if (w.lastKick.step === before || w.lastKick.player !== kicker) {
    r.why = `kick: owner ${w.ball.owner} last ${w.lastKick.player} state ${m.state}`;
    return r;
  }
  r.valid = true;
  r.receiver = m.brains?.teams[0].pass?.to ?? -1;
  // a person who has let go: from now on he moves the stick only if he wants to (he does not: the receiver runs by himself)
  follow(m, kicker, r, person ? [input({})] : null);
  return r;
}

/** Plays on from a kick by `kicker` and fills in what happened to the ball (at most 6 s). `human`: the people's inputs, null without. */
function follow(m: Match, kicker: number, r: SceneResult, human: SimInput[] | null): void {
  const w = m.world;
  const b = w.ball;
  const air0 = w.lastAir.step;
  const duels0 = w.airDuels;
  let bounced = -1;
  let prevVz = b.vz;
  let wasUp = false;
  for (let s = 0; s < 6 * SPS; s++) {
    if (human) m.step([], human);
    else m.step([]);
    if (m.state !== 'play') return;
    if (b.z > 1) wasUp = true;
    const touchedBy = b.owner >= 0 ? b.owner : b.lastTouch !== kicker && b.lastTouch >= 0 ? b.lastTouch : w.lastAir.step > air0 ? w.lastAir.player : -1;
    if (touchedBy >= 0) {
      const team = touchedBy < STARTERS ? 0 : 1;
      r.firstTeam = team;
      r.firstAir = w.lastAir.step > air0 && w.lastAir.player === touchedBy;
      r.firstHeader = r.firstAir && w.lastAir.kind === 'header';
      r.duel = w.airDuels > duels0;
      r.touched = bounced < 0 || (w.steps - bounced) * SIM.dt <= LATE_TOUCH;
      if (bounced < 0) r.atSpot = team === 0 || anyNear(m, kicker);
      r.receiverFirst = touchedBy === r.receiver;
      // his side has it a moment later
      for (let k = 0; k < Math.round(1.5 * SPS) && m.state === 'play'; k++) {
        if (b.owner >= 0) break;
        if (human) m.step([], human);
        else m.step([]);
      }
      r.kept = b.owner >= 0 ? b.owner < STARTERS : b.lastTouch >= 0 && b.lastTouch < STARTERS;
      return;
    }
    if (bounced < 0 && wasUp && prevVz < -0.5 && b.vz > 0 && b.z < 0.5) {
      bounced = w.steps;
      r.atSpot = anyNear(m, kicker);
    }
    prevVz = b.vz;
  }
}

/** A player of team 0 (not the kicker) within `AT_SPOT` m of the ball. */
function anyNear(m: Match, kicker: number): boolean {
  const b = m.world.ball;
  for (let s = 1; s < STARTERS; s++) {
    const p = m.world.players[s] as Player;
    if (s !== kicker && p.active && Math.hypot(p.x - b.x, p.y - b.y) <= AT_SPOT) return true;
  }
  return false;
}

// ------------------------------------------------------------------ two men under one high ball

export interface DuelResult {
  seed: number;
  /** Who should have the better of it (0: the attacker, team 0; 1: the defender): the better header, or the man nearer the drop. */
  better: 0 | 1;
  /** What made him better: his heading (88 against 62, both 5 m off across the ball's line) or his place (in front of the other on the ball's line, both 75). */
  by: 'rating' | 'place';
  /** Both left the ground for it. */
  bothJumped: boolean;
  /** Who touched it first: 0 the attacker, 1 the defender, -1 neither (or somebody else). */
  winner: number;
  /** The nearest the two bodies came (m) between the kick and a moment after the touch. */
  minGap: number;
}

/**
 * A long ball (scripted, nobody in mind) into the other half. Once it is struck, its real drop (where it comes down through head height)
 * is read from the ball's own flight, and one attacker (team 0) and one defender (team 1) are put either side of it across its line,
 * everybody else at least 15 m away. Odd seeds: the two differ in heading (88 and 62) at 5 m each; even seeds: both 75, one in front of
 * the other on the ball's line. Which of them is favoured goes by the seed too.
 */
export function duelTrial(difficulty: Level, seed: number): DuelResult {
  const m = new Match(HOME_TEST, AWAY_TEST, { seed, kickoffTeam: 0, difficulty });
  const w = m.world;
  const rng = new Rng(seed * 4241 + 3);
  const dir = m.attackDir[0] as number;
  const fx = -20 * dir;
  const fy = rng.range(-8, 8);
  const kicker = nearestOf(m, 0, fx, fy);
  const px = rng.range(14, 24) * dir;
  const py = rng.range(-10, 10);
  const aim = Math.atan2(py - fy, px - fx);
  w.placePlayer(kicker, fx, fy, aim);
  w.placeBall(fx + 0.4 * Math.cos(aim), fy + 0.4 * Math.sin(aim));
  w.ball.lastTouch = kicker;
  // everybody else well away from the drop while the kick is struck
  const away = (except: number[]): void => {
    for (let i = 0; i < 2 * STARTERS; i++) {
      if (except.includes(i) || i === kicker || i % STARTERS === 0) continue;
      const p = w.players[i] as Player;
      if (Math.hypot(p.x - px, p.y - py) < 15) w.placePlayer(i, px - dir * (i < STARTERS ? 20 : -20), p.y > py ? py + 18 : py - 18, p.heading);
    }
  };
  away([]);
  const ins: Array<SimInput | null> = [];
  const n = holdFor(Math.hypot(px - fx, py - fy));
  const sx = Math.cos(aim) * 0.15;
  const sy = Math.sin(aim) * 0.15;
  const res: DuelResult = { seed, better: seed % 4 < 2 ? 0 : 1, by: seed % 2 ? 'rating' : 'place', bothJumped: false, winner: -1, minGap: Infinity };
  for (let s = 0; s < n; s++) {
    ins[kicker] = input({ long: true, x: sx, y: sy });
    m.step(ins);
  }
  const k0 = w.lastKick.step;
  for (let s = 0; s < 20 && w.lastKick.step === k0; s++) {
    ins[kicker] = input({ x: sx, y: sy });
    m.step(ins);
  }
  // the real drop: where the ball comes down through 2.4 m
  const path = pathOf(w.ball);
  path.upTo(400);
  let dx = px;
  let dy = py;
  for (let i = 2; i < 400; i++) {
    if ((path.z[i] as number) < 2.4 && (path.z[i] as number) < (path.z[i - 1] as number)) {
      dx = path.x[i] as number;
      dy = path.y[i] as number;
      break;
    }
  }
  const a = nearestOf(m, 0, dx, dy, kicker);
  const d = nearestOf(m, 1, dx, dy);
  const pa = w.players[a] as Player;
  const pd = w.players[d] as Player;
  pa.height = pd.height = 1.82;
  const good = res.better === 0 ? pa : pd;
  const poor = res.better === 0 ? pd : pa;
  // (new rating objects: the team's own data is shared by every match)
  const rate = (p: Player, heading: number): void => {
    (p as unknown as { ratings: Record<string, number> }).ratings = { ...p.ratings, strength: 75, heading };
  };
  rate(good, res.by === 'rating' ? 88 : 75);
  rate(poor, res.by === 'rating' ? 62 : 75);
  // across the ball's line, the attacker on one side and the defender on the other (which side by the seed)
  const bl = Math.hypot(w.ball.vx, w.ball.vy) || 1;
  const nx = -w.ball.vy / bl;
  const ny = w.ball.vx / bl;
  const sa = rng.chance(0.5) ? 1 : -1;
  if (res.by === 'rating') {
    w.placePlayer(a, dx + nx * sa * 5, dy + ny * sa * 5, Math.atan2(-ny * sa, -nx * sa));
    w.placePlayer(d, dx - nx * sa * 5, dy - ny * sa * 5, Math.atan2(ny * sa, nx * sa));
  } else {
    // in front and behind: the favoured man 2.5 m short of the drop on the ball's line (it comes to him first), the other 2.5 m beyond it,
    // each 3 m off the line on his own side
    const ux = w.ball.vx / bl;
    const uy = w.ball.vy / bl;
    const fa = res.better === 0 ? -2.5 : 2.5;
    const fd = -fa;
    w.placePlayer(a, dx + ux * fa + nx * sa * 3, dy + uy * fa + ny * sa * 3, Math.atan2(-uy, -ux));
    w.placePlayer(d, dx + ux * fd - nx * sa * 3, dy + uy * fd - ny * sa * 3, Math.atan2(-uy, -ux));
  }
  away([a, d]);
  const air0 = w.lastAir.step;
  let upA = false;
  let upD = false;
  const look = (): void => {
    if (pa.air.active && pa.air.apex > 0) upA = true;
    if (pd.air.active && pd.air.apex > 0) upD = true;
    res.minGap = Math.min(res.minGap, Math.hypot(pa.x - pd.x, pa.y - pd.y));
  };
  for (let s = 0; s < 5 * SPS && m.state === 'play'; s++) {
    m.step([]);
    look();
    const b = w.ball;
    const by = w.lastAir.step > air0 ? w.lastAir.player : b.owner >= 0 ? b.owner : b.lastTouch !== kicker ? b.lastTouch : -1;
    if (by >= 0) {
      res.winner = by === a ? 0 : by === d ? 1 : -1;
      // a moment more for the loser's jump to show
      for (let k = 0; k < 12; k++) {
        m.step([]);
        look();
      }
      break;
    }
  }
  res.bothJumped = upA && upD;
  return res;
}

// ------------------------------------------------------------------ runs in behind

export interface RunResult {
  difficulty: Level;
  seed: number;
  /** Samples (every 0.25 s while the person's side had the ball in the other half), and those with a runner in behind available. */
  samples: number;
  runner: number;
  /** Samples with a teammate on the defenders' shoulder: onside, within 2.5 m of the line, with at least 12 m of room behind it. */
  shoulder: number;
  /** Spells of his side on the ball in their half (a new spell when the carrier's side changes or play stops), and those with a runner available at some sample. */
  spells: number;
  spellsRun: number;
}

/** Where the offside line of team 1's defence is (the second-last of them, towards their goal), in u (team 0's attacking direction). */
function lineU(m: Match): number {
  const dir = m.attackDir[0] as number;
  const us: number[] = [];
  for (let s = 0; s < STARTERS; s++) {
    const p = m.world.players[STARTERS + s] as Player;
    if (p.active) us.push(p.x * dir);
  }
  us.sort((x, y) => y - x);
  return us[1] ?? L / 2;
}

/**
 * A whole match: the scripted person of tools/defend-lib.ts (the stick and the buttons, a person's reaction time) on the home side against
 * the computer. Every 0.25 s while his side has the ball in the other half: is a teammate (not the carrier) on a run in behind, onside now
 * (not beyond the line and the ball) and, at his speed, at least 1 m beyond the last defender a second from now, going forward at more
 * than 4 m/s? And is one on the defenders' shoulder (onside, within 2.5 m of the line, 12 m of room behind it)?
 */
export function runTrial(difficulty: Level, seed: number): RunResult {
  const m = new Match(HOME_TEST, AWAY_TEST, { seed, difficulty, addedTime: true, computerSubs: true, humans: [{ team: 0 }] });
  const who = new ScriptedPerson(m, 0, 0, seed, { tap: true });
  const w = m.world;
  const dir = m.attackDir[0] as number;
  const r: RunResult = { difficulty, seed, samples: 0, runner: 0, shoulder: 0, spells: 0, spellsRun: 0 };
  let k = 0;
  let inSpell = false;
  let spellRun = false;
  while (!m.finished) {
    m.step([], [who.step()]);
    if (++k % 15 !== 0) continue;
    const o = w.ball.owner;
    const d = m.attackDir[0] as number;
    const ours = m.state === 'play' && o >= 0 && o < STARTERS && (w.players[o] as Player).x * d >= 0;
    if (m.state !== 'play' || (o >= STARTERS && o >= 0)) {
      if (inSpell && spellRun) r.spellsRun++;
      inSpell = false;
      spellRun = false;
    }
    if (!ours) continue;
    if (!inSpell) {
      inSpell = true;
      r.spells++;
    }
    const u = (w.players[o] as Player).x * d;
    r.samples++;
    const lu = lineU(m);
    const line = Math.max(lu, u);
    let run = false;
    let sh = false;
    for (let s = 1; s < STARTERS; s++) {
      const q = w.players[s] as Player;
      if (s === o || !q.active) continue;
      const qu = q.x * d;
      const vu = Math.cos(q.heading) * q.speed * d;
      if (qu <= line && vu > 4 && qu + vu > lu + 1) run = true;
      if (qu <= line && qu >= lu - 2.5 && L / 2 - lu >= 12) sh = true;
    }
    if (run) {
      r.runner++;
      spellRun = true;
    }
    if (sh) r.shoulder++;
  }
  if (inSpell && spellRun) r.spellsRun++;
  void dir;
  return r;
}
