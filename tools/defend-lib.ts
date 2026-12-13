/**
 * How the computer defends against a person, measured (tools/defend.mjs). Two things, both on whole teams with the full game:
 *  - `carrierTrial`: a person's player has the ball near the middle of the pitch and does one simple thing with it (stands, walks, jogs,
 *    sprints at goal, turns a lot, shields). How long until a defender is near him, challenges him, has the ball off him?
 *  - `humanMatch`: a whole match played by a scripted person (`ScriptedPerson`: the stick and the four buttons, with a person's reaction time).
 * Only the stick and the buttons go in. Deterministic. No browser.
 */
import { AWAY_TEST, HOME_TEST, TEAMS, teamById } from '../src/data/teams';
import { SIM } from '../src/sim/config';
import { Match } from '../src/sim/match';
import { Rng } from '../src/sim/rng';
import { NO_INPUT, wrapPi, type Player, type SimInput } from '../src/sim/world';

/** Re-exported so `tools/defend.mjs --tune` can override a tuning value in the same bundle the matches run in. */
export { AI, DEFENCE, DIFFICULTY, STYLE } from '../src/sim/ai/tuning';
export { SIM } from '../src/sim/config';

type Level = 'easy' | 'normal' | 'hard' | 'legend';
const SPS = Math.round(1 / SIM.dt);
const L = SIM.pitch.length;

export const CARRIERS = ['still', 'walk', 'jog', 'sprint', 'turns', 'shield'] as const;
export type Carrier = (typeof CARRIERS)[number];

export interface CarrierResult {
  carrier: Carrier;
  difficulty: Level;
  seed: number;
  /** Seconds until a defender is within 2 m, until the first challenge (a tackle or a slide, won or not), until the ball is gone (NaN: not in the time). */
  near: number;
  challenge: number;
  lost: number;
  /** He carried the ball into the penalty area. */
  box: boolean;
  /** A foul was given against the defenders before the ball was gone. */
  foul: boolean;
}

const LIMIT = 15;
const STARTERS_N = 11;

/** A standing tackle as the world keeps it (read loosely, so the tool also runs on a world without one). */
const standing = (p: Player): boolean => (p as unknown as { stand?: { active: boolean } }).stand?.active === true;

export function carrierTrial(carrier: Carrier, difficulty: Level, seed: number): CarrierResult {
  const m = new Match(HOME_TEST, AWAY_TEST, { seed, kickoffTeam: 0, difficulty, humans: [{ team: 0 }] });
  const w = m.world;
  const rng = new Rng(seed * 7919 + 13);
  const dir = m.attackDir[0] as number;
  const me = 5 + rng.int(6); // a midfielder or a striker
  const x0 = rng.range(-6, 6) * dir;
  const y0 = rng.range(-18, 18);
  w.placePlayer(me, x0, y0, dir > 0 ? 0 : Math.PI);
  w.placeBall(x0 + 0.4 * dir, y0);
  w.ball.lastTouch = me;
  (m.control as { ctrl: number[] }).ctrl[0] = me;
  const p = w.players[me] as Player;
  const r: CarrierResult = { carrier, difficulty, seed, near: NaN, challenge: NaN, lost: NaN, box: false, foul: false };
  let turnAt = 0;
  let heading = dir > 0 ? 0 : Math.PI;
  for (let s = 0; s < LIMIT * SPS; s++) {
    const goal = Math.atan2(-p.y, (L / 2) * dir - p.x);
    const inp: SimInput = { ...NO_INPUT };
    const go = (a: number, mag: number, sprint = 0, close = 0) => {
      inp.x = Math.cos(a) * mag;
      inp.y = Math.sin(a) * mag;
      inp.sprint = sprint;
      inp.close = close;
    };
    if (carrier === 'walk') go(goal, 0.42);
    else if (carrier === 'jog') go(goal, 1);
    else if (carrier === 'sprint') go(goal, 1, 1);
    else if (carrier === 'turns') {
      if (s >= turnAt) {
        turnAt = s + Math.round(rng.range(0.5, 1) * SPS);
        heading = goal + rng.range(-1.9, 1.9);
      }
      go(heading, 1);
    } else if (carrier === 'shield') {
      let d = 6;
      let who: Player | null = null;
      for (let i = 11; i < 22; i++) {
        const q = w.players[i] as Player;
        const e = Math.hypot(q.x - p.x, q.y - p.y);
        if (q.active && e < d) {
          d = e;
          who = q;
        }
      }
      if (who) go(Math.atan2(p.y - who.y, p.x - who.x), 0.3, 0, 1); // his back to the nearest man, the ball on the far side
    }
    m.step([], [inp]);
    const t = (s + 1) / SPS;
    if (s > 0 && w.ball.owner !== me && m.state === 'play' && Number.isNaN(r.lost) && s > 5) {
      r.lost = t;
      if (Number.isNaN(r.challenge)) r.challenge = t;
      break;
    }
    if (m.foulCount > 0) {
      r.foul = true;
      if (Number.isNaN(r.challenge)) r.challenge = t;
      break;
    }
    if (m.state !== 'play') break;
    for (let i = 11; i < 22; i++) {
      const q = w.players[i] as Player;
      if (Number.isNaN(r.near) && Math.hypot(q.x - p.x, q.y - p.y) <= 2) r.near = t;
      if (Number.isNaN(r.challenge) && (q.slide.active || standing(q))) r.challenge = t;
    }
    if (Number.isNaN(r.challenge) && w.lastChallenges.some((c) => c.tackler >= 11)) r.challenge = t;
    if (w.inArea(dir, p.x, p.y)) {
      r.box = true;
      break;
    }
  }
  return r;
}

// ------------------------------------------------------------------ a sprint from halfway at goal, with or without a person defending (Round 7, A)

/** Who defends against the sprinter: the computer alone, or the computer with a person on that side who stands idle or chases him. */
export const SPRINT_DEFENDERS = ['computer', 'idle', 'chase'] as const;
export type SprintDefender = (typeof SPRINT_DEFENDERS)[number];
export const SPRINT_LANES = ['middle', 'wing'] as const;
export type SprintLane = (typeof SPRINT_LANES)[number];
export type SprintOutcome = 'box' | 'tackled' | 'loose' | 'foul' | 'stopped' | 'timeout';

export interface SprintResult {
  defender: SprintDefender;
  lane: SprintLane;
  difficulty: Level;
  seed: number;
  outcome: SprintOutcome;
  /** Seconds until the outcome. */
  t: number;
}

/**
 * A person's man (home player 7) has the ball at halfway (`middle`: a few metres either side of the middle; `wing`: 25 m out, 5 m into
 * the other half) and sprints straight at goal with the stick and full sprint, nothing else. The other side is the computer at
 * `difficulty`; with `idle` or `chase` a second person plays it too: `idle` sends nothing, `chase` holds the stick straight at the
 * sprinter with full sprint (and no button: he never tackles). Did the sprinter carry the ball into the penalty area?
 * `box`: yes. `tackled`: the other side has the ball. `loose`: the ball came off him otherwise. `foul`: a foul was given. `stopped`:
 * play stopped otherwise (the ball out). At most 15 s. The trial the orchestrator measured on 2026-12-13 (same places, same seeds).
 */
export function sprintTrial(defender: SprintDefender, lane: SprintLane, difficulty: Level, seed: number): SprintResult {
  const humans = defender === 'computer' ? [{ team: 0 as const }] : [{ team: 0 as const }, { team: 1 as const }];
  const m = new Match(HOME_TEST, AWAY_TEST, { seed, kickoffTeam: 0, difficulty, humans });
  const w = m.world;
  const dir = m.attackDir[0] as number;
  const me = 7;
  const wide = lane === 'wing';
  const x0 = (wide ? 5 : 0) * dir;
  const y0 = wide ? 25 * (seed % 2 ? 1 : -1) : (seed % 7) - 3;
  w.placePlayer(me, x0, y0, dir > 0 ? 0 : Math.PI);
  w.placeBall(x0 + 0.4 * dir, y0);
  w.ball.lastTouch = me;
  (m.control as { ctrl: number[] }).ctrl[0] = me;
  const p = w.players[me] as Player;
  const done = (outcome: SprintOutcome, s: number): SprintResult => ({ defender, lane, difficulty, seed, outcome, t: (s + 1) / SPS });
  for (let s = 0; s < LIMIT * SPS; s++) {
    const goal = Math.atan2(-p.y, (L / 2) * dir - p.x);
    const ins: Array<SimInput | null> = [{ ...NO_INPUT, x: Math.cos(goal), y: Math.sin(goal), sprint: 1 }];
    if (defender !== 'computer') {
      const d = w.players[m.controlled(1)] as Player;
      const a = Math.atan2(p.y - d.y, p.x - d.x);
      ins.push(defender === 'idle' ? { ...NO_INPUT } : { ...NO_INPUT, x: Math.cos(a), y: Math.sin(a), sprint: 1 });
    }
    m.step([], ins);
    if (m.foulCount > 0) return done('foul', s);
    if (m.state !== 'play') return done('stopped', s);
    if (s > 5 && w.ball.owner !== me) return done(w.ball.owner >= 11 ? 'tackled' : 'loose', s);
    if (w.inArea(dir, p.x, p.y)) return done('box', s);
  }
  return done('timeout', LIMIT * SPS - 1);
}

/** An opponent this close (m) to the line from the carrier to a teammate shuts the lane (the support tests' `LANE`, tests/ai-support-harness.ts). */
export const OPEN_LANE = 2.5;

/** Teammates of player `c` (outfield, not him) 8 to 25 m away with no opponent within `OPEN_LANE` m of the line to them (the one on the carrier himself, within 2 m of him, left out): the support tests' measure. */
export function openLanes(m: Match, c: number): number {
  const w = m.world;
  const me = w.players[c] as Player;
  let open = 0;
  for (let s = 1; s < STARTERS_N; s++) {
    const i = me.team * STARTERS_N + s;
    if (i === c) continue;
    const t = w.players[i] as Player;
    if (!t.active) continue;
    const d = Math.hypot(t.x - me.x, t.y - me.y);
    if (d < 8 || d > 25) continue;
    const dx = t.x - me.x;
    const dy = t.y - me.y;
    const L2 = dx * dx + dy * dy;
    let best = Infinity;
    for (const q of w.players) {
      if (!q.active || q.team === me.team) continue;
      const u = Math.max(0, Math.min(1, ((q.x - me.x) * dx + (q.y - me.y) * dy) / L2));
      if (u * Math.sqrt(L2) < 2) continue;
      best = Math.min(best, Math.hypot(q.x - (me.x + dx * u), q.y - (me.y + dy * u)));
    }
    if (best >= OPEN_LANE) open++;
  }
  return open;
}

export interface LaneResult {
  difficulty: Level;
  seed: number;
  /** Samples taken (every 0.25 s while he had the ball in the middle third), and the open lanes counted in them altogether. */
  samples: number;
  open: number;
  /** Samples with two or more open lanes. */
  two: number;
  /** Samples in which a teammate ahead of the ball was making a run forward (the run state, faster than 5 m/s), and in which one was wider than the carrier on his side and ahead of him (an overlap). */
  beyond: number;
  overlap: number;
}

/**
 * A person's man (home player 7) gets the ball 15 m inside his own half (across the pitch by the seed) and sprints straight at goal through
 * the middle third. Every 0.25 s while he has the ball there: how many teammates offer him a clear pass lane (`openLanes`)?
 */
export function laneTrial(difficulty: Level, seed: number): LaneResult {
  const m = new Match(HOME_TEST, AWAY_TEST, { seed, kickoffTeam: 0, difficulty, humans: [{ team: 0 }] });
  const w = m.world;
  const rng = new Rng(seed * 2741 + 5);
  const dir = m.attackDir[0] as number;
  const me = 7;
  const x0 = -15 * dir;
  const y0 = rng.range(-20, 20);
  w.placePlayer(me, x0, y0, dir > 0 ? 0 : Math.PI);
  w.placeBall(x0 + 0.4 * dir, y0);
  w.ball.lastTouch = me;
  (m.control as { ctrl: number[] }).ctrl[0] = me;
  const p = w.players[me] as Player;
  const r: LaneResult = { difficulty, seed, samples: 0, open: 0, two: 0, beyond: 0, overlap: 0 };
  for (let s = 0; s < LIMIT * SPS; s++) {
    const goal = Math.atan2(-p.y, (L / 2) * dir - p.x);
    m.step([], [{ ...NO_INPUT, x: Math.cos(goal), y: Math.sin(goal), sprint: 1 }]);
    if (m.state !== 'play' || (s > 5 && w.ball.owner !== me)) break;
    const u = p.x * dir;
    if (u > L / 6) break;
    if (s < SPS / 2 || s % 15 !== 0 || u < -L / 6) continue;
    r.samples++;
    const open = openLanes(m, me);
    r.open += open;
    if (open >= 2) r.two++;
    let beyond = false;
    let overlap = false;
    for (let k = 1; k < 11; k++) {
      if (k === me) continue;
      const q = w.players[k] as Player;
      if (!q.active) continue;
      const qu = q.x * dir;
      // a run forward: ahead of the ball, in the brains' run state, going at more than 5 m/s
      const pb = m.brains?.teams[0].players[k];
      if (qu > u + 3 && pb?.state === 'run' && q.speed > 5 && Math.cos(q.heading) * dir > 0.5) beyond = true;
      // wider than the carrier on his side and ahead of him: an overlap
      if (qu > u + 2 && Math.abs(q.y) > Math.abs(p.y) + 5 && Math.sign(q.y) === (p.y >= 0 ? 1 : -1)) overlap = true;
    }
    if (beyond) r.beyond++;
    if (overlap) r.overlap++;
  }
  return r;
}

// ------------------------------------------------------------------ a person who stands still with the ball (the judge's cheat, Track P)

export const ZONES = ['ownBox', 'middle', 'theirBox'] as const;
export type Zone = (typeof ZONES)[number];

export interface StillResult {
  away: string;
  difficulty: Level;
  zone: Zone;
  seed: number;
  /** Seconds until the first challenge on him (a tackle or a slide that reached the ball or the man, or a foul), and until he lost the ball (NaN: not in the time). */
  challenge: number;
  lost: number;
}

/**
 * A person's man (home, team 0) stands still with the ball and touches nothing, against the computer team `away` at `difficulty`, at his
 * own penalty area, the halfway line or the opponents' penalty area. How long until he is challenged, and until the ball is off him?
 */
export function stillTrial(away: string, difficulty: Level, zone: Zone, seed: number, limit = 12): StillResult {
  const team = teamById(away) ?? AWAY_TEST;
  const m = new Match(HOME_TEST, team, { seed, kickoffTeam: 0, difficulty, humans: [{ team: 0 }] });
  const w = m.world;
  const rng = new Rng(seed * 104729 + 7);
  const dir = m.attackDir[0] as number;
  const me = 3 + rng.int(6);
  const u = zone === 'ownBox' ? -(L / 2 - 10) : zone === 'middle' ? rng.range(-3, 3) : L / 2 - 12;
  const x0 = u * dir;
  const y0 = rng.range(-9, 9);
  w.placePlayer(me, x0, y0, dir > 0 ? 0 : Math.PI);
  w.placeBall(x0 + 0.45 * dir, y0);
  w.ball.lastTouch = me;
  (m.control as { ctrl: number[] }).ctrl[0] = me;
  // the judge's situation: two of theirs already near him (4 and 6 m off, goal side), as they were when he stopped
  const near = [12 + rng.int(9), 0];
  near[1] = near[0] === 20 ? 19 : (near[0] as number) + 1;
  near.forEach((i, k) => w.placePlayer(i as number, x0 + dir * (4 + 2 * k) * 0.8, y0 + (k === 0 ? 2.4 : -3.6), dir > 0 ? Math.PI : 0));
  const r: StillResult = { away: team.id, difficulty, zone, seed, challenge: NaN, lost: NaN };
  for (let s = 0; s < limit * SPS; s++) {
    m.step([], [{ ...NO_INPUT }]);
    const t = (s + 1) / SPS;
    if (Number.isNaN(r.challenge) && (w.lastChallenges.some((c) => c.victim === me) || m.foulCount > 0)) r.challenge = t;
    if (s > 5 && w.ball.owner !== me) {
      r.lost = t;
      if (Number.isNaN(r.challenge)) r.challenge = t;
      break;
    }
    if (m.state !== 'play') break;
  }
  return r;
}

// ------------------------------------------------------------------ a person who plays a whole match

export interface PersonOptions {
  /** He taps Tackle when the ball is near his man's feet (a standing tackle). Off: Press alone. */
  tap: boolean;
}

/**
 * A moderately good person: he sees the others and the ball as they were `SEE` steps ago (a person's reaction time), changes his mind five
 * times a second and points the stick a few degrees wrong. With the ball he runs at
 * goal, passes to an open teammate ahead when closed down, shoots within about 20 m. Without it he holds Press, taps Tackle when the ball is
 * near his man's feet, switches when his man is out of it, and calls help near his own goal.
 */
const SEE = 15;
/** The spread of the stick's direction (rad, either way). */
const STICK = 0.14;

export class ScriptedPerson {
  private readonly seen: Array<Array<{ x: number; y: number }>> = [];
  private readonly rng: Rng;
  private aim = 0;
  private sprint = 0;
  private button: 'pass' | 'shoot' | 'through' | 'long' | null = null;
  private left = 0;
  private restUntil = 0;
  private thinkAt = 0;
  private readonly inp: SimInput = { ...NO_INPUT };

  constructor(
    private readonly m: Match,
    private readonly h: number,
    private readonly team: 0 | 1,
    seed: number,
    private readonly opts: PersonOptions,
  ) {
    this.rng = new Rng((seed * 104729 + 7 + h * 31) >>> 0);
  }

  private nearest(x: number, y: number, team: number, except = -1): { d: number; i: number } {
    let d = Infinity;
    let i = -1;
    for (let s = 0; s < 11; s++) {
      const j = team * 11 + s;
      const q = this.at(j);
      if (!(this.m.world.players[j] as Player).active || j === except) continue;
      const e = Math.hypot(q.x - x, q.y - y);
      if (e < d) {
        d = e;
        i = j;
      }
    }
    return { d, i };
  }

  /** Where player `j` was when he last saw him (22: the ball). */
  private at(j: number): { x: number; y: number } {
    return (this.seen[0] as Array<{ x: number; y: number }>)[j] as { x: number; y: number };
  }

  step(): SimInput {
    const m = this.m;
    this.seen.push([...m.world.players, m.world.ball].map((p) => ({ x: p.x, y: p.y })));
    if (this.seen.length > SEE) this.seen.shift();
    const w = m.world;
    const out = this.inp;
    const idx = m.controlled(this.h);
    out.x = out.y = out.sprint = out.close = 0;
    out.pass = out.shoot = out.through = out.long = false;
    const p = w.players[idx];
    if (!p) return out;
    const dir = m.attackDir[this.team] as number;
    const owner = w.ball.owner;
    const mine = owner === idx;
    const theirs = owner >= 0 && m.teamOf(owner) !== this.team;
    if (m.steps >= this.thinkAt) {
      this.thinkAt = m.steps + 12;
      if (mine) this.attack(p, idx, dir);
      else if (theirs) this.defend(p, idx, owner);
      else {
        this.aim = Math.atan2(w.ball.y + w.ball.vy * 0.4 - p.y, w.ball.x + w.ball.vx * 0.4 - p.x);
        this.sprint = 1;
      }
    }
    if (m.steps + 12 === this.thinkAt) this.aim += this.rng.range(-STICK, STICK);
    out.x = Math.cos(this.aim);
    out.y = Math.sin(this.aim);
    out.sprint = this.sprint;
    if (theirs) {
      out.pass = true;
      out.x *= 0;
      out.y *= 0;
    }
    if (this.left > 0 && this.button) {
      out[this.button] = true;
      this.left--;
      if (this.left === 0) this.restUntil = m.steps + (theirs ? 36 : 18);
    }
    return out;
  }

  private press(b: 'pass' | 'shoot' | 'through' | 'long', steps: number): void {
    if (this.left > 0 || this.m.steps < this.restUntil) return;
    this.button = b;
    this.left = steps;
  }

  private attack(p: Player, idx: number, dir: number): void {
    const w = this.m.world;
    const gx = (L / 2) * dir;
    const toGoal = Math.hypot(gx - p.x, p.y);
    const opp = 1 - this.team;
    if (this.left > 0) return; // the stick stays on the aim while a button is held
    if (toGoal < 20 && Math.abs(p.y) < 16) {
      const gk = this.at(opp * 11);
      this.aim = Math.atan2((gk.y > 0 ? -1 : 1) * 2.4 - p.y, gx - p.x);
      this.sprint = 0;
      this.press('shoot', 22);
      return;
    }
    const near = this.nearest(p.x, p.y, opp);
    const set = this.m.state === 'setPiece';
    if (near.d < 4.5 || set) {
      // closed down: the most open teammate, ahead if there is one
      let best = -Infinity;
      let at = -1;
      for (let s = 1; s < 11; s++) {
        const j = this.team * 11 + s;
        const q = this.at(j);
        if (j === idx || !(w.players[j] as Player).active) continue;
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d < 6 || d > 28) continue;
        let lane = this.nearest(q.x, q.y, opp).d;
        for (const f of [0.35, 0.6, 0.8]) lane = Math.min(lane, this.nearest(p.x + (q.x - p.x) * f, p.y + (q.y - p.y) * f, opp).d);
        const score = Math.min(lane, 5) + (0.14 * (q.x - p.x) * dir) + this.rng.range(0, 1);
        if (lane > 1.5 && score > best) {
          best = score;
          at = j;
        }
      }
      if (at >= 0) {
        const q = this.at(at);
        this.aim = Math.atan2(q.y - p.y, q.x - p.x);
        this.sprint = 0;
        this.press('pass', 8 + this.rng.int(8));
        return;
      }
    }
    // run at goal, round the man in front
    let a = Math.atan2(-p.y * 0.6, gx - p.x);
    if (near.i >= 0 && near.d < 6) {
      const q = this.at(near.i);
      const off = wrapPi(Math.atan2(q.y - p.y, q.x - p.x) - a);
      if (Math.abs(off) < 0.8) a += off > 0 ? -0.8 : 0.8;
    }
    this.aim = a;
    this.sprint = p.stamina > 0.3 ? 0.8 : 0;
  }

  private defend(p: Player, idx: number, owner: number): void {
    const o = this.at(owner);
    const seenBall = this.at(22);
    const ball = Math.hypot(seenBall.x - p.x, seenBall.y - p.y);
    this.aim = Math.atan2(o.y - p.y, o.x - p.x);
    this.sprint = 0;
    const dir = this.m.attackDir[this.team] as number;
    if (ball < 1.6 && this.opts.tap) this.press('shoot', 5);
    else if (ball > 14 && this.nearest(o.x, o.y, this.team, idx).d < ball - 6) this.press('through', 4);
    else if (o.x * dir < -20 && ball > 3) this.press('long', 6);
  }
}

export interface HumanMatchResult {
  difficulty: Level;
  seed: number;
  /** The person's goals first. */
  score: [number, number];
  shots: [number, number];
  /** Share of the ball the person's team had, and how often each side won it off the other in play. */
  possession: number;
  wins: [number, number];
  fouls: [number, number];
  /** How the person's own standing tackles ended, and his fouls by how far round the man's front he came (front under 60 degrees, side, behind over 120). */
  taps: Record<string, number>;
  foulFrom: [number, number, number];
}

/** Who plays the home side: the scripted person with Press and the Tackle tap, with Press alone, a person who sends nothing, or nobody (the computer). */
export type Who = 'tap' | 'press' | 'idle' | 'none';

export function humanMatch(difficulty: Level, seed: number, person: Who): HumanMatchResult {
  const m = new Match(HOME_TEST, AWAY_TEST, { seed, difficulty, addedTime: true, computerSubs: true, humans: person === 'none' ? [] : [{ team: 0 }] });
  const who = person === 'tap' || person === 'press' ? new ScriptedPerson(m, 0, 0, seed, { tap: person === 'tap' }) : null;
  const r: HumanMatchResult = { difficulty, seed, score: [0, 0], shots: [0, 0], possession: 0, wins: [0, 0], fouls: [0, 0], taps: {}, foulFrom: [0, 0, 0] };
  let seen = '';
  const held = [0, 0];
  let last = -1;
  let kick = -1;
  while (!m.finished) {
    m.step([], [who ? who.step() : null]);
    const me = m.world.players[m.controlled(0)];
    const st = me && me.stand.active ? me.stand.outcome : '';
    if (st !== '' && st !== 'open' && st !== seen) r.taps[st] = (r.taps[st] ?? 0) + 1;
    seen = st;
    for (const c of m.world.lastChallenges) if (c.tackler === m.controlled(0) && !c.ballFirst) r.foulFrom[c.approach < Math.PI / 3 ? 0 : c.approach < (2 * Math.PI) / 3 ? 1 : 2]++;
    const o = m.world.ball.owner;
    if (o >= 0) {
      const t = m.teamOf(o);
      held[t]!++;
      if (last >= 0 && t !== last && m.state === 'play') r.wins[t]!++;
      last = t;
    }
    if (m.world.lastKick.step !== kick) {
      kick = m.world.lastKick.step;
      if (m.world.lastKick.kind === 'shoot') r.shots[m.teamOf(m.world.lastKick.player)]!++;
    }
    if (m.state !== 'play') last = -1;
  }
  for (const e of m.refEvents) if (e.kind !== 'offside') r.fouls[e.foulingTeam]!++;
  r.score = [m.score[0], m.score[1]];
  r.possession = held[0]! / Math.max(1, held[0]! + held[1]!);
  return r;
}

// ------------------------------------------------------------------ how a team plays, in numbers

export const TEAM_IDS = TEAMS.map((t) => t.id);

/** One team's share of a computer-against-computer match. */
export interface PlayStats {
  team: string;
  goals: number;
  against: number;
  shots: number;
  /** Mean place (m from its own goal line) of the four deepest outfield men while the other team has the ball, and the sum of the block's width with the ball (m). */
  line: number;
  lineN: number;
  width: number;
  widthN: number;
  passes: number;
  /** Long balls (a lofted kick, or a pass that arrived over 25 m away), the mean metres forward per pass added up, and the spells of possession of at least one second. */
  longs: number;
  forward: number;
  spells: number;
  spellSeconds: number;
  /** Where it won the ball off the other side in play, by thirds of the pitch seen from its own goal. */
  won: [number, number, number];
  /** Passes the other side made in its own 60 %, and this team's tackles, slides and interceptions there (the pressing figure PPDA is the first over the second). */
  oppPasses: number;
  actions: number;
  /** How the side got the ball: standing tackles by outcome, slides, and the rest (interceptions and loose balls). */
  stands: Record<string, number>;
  slides: number;
  cut: number;
  fouls: number;
}

export function teamMatch(home: string, away: string, seed: number, difficulty: Level): [PlayStats, PlayStats] {
  const teams = [teamById(home), teamById(away)] as const;
  if (!teams[0] || !teams[1]) throw new Error(`unknown team ${home} or ${away}`);
  const m = new Match(teams[0], teams[1], { seed, difficulty, addedTime: true, computerSubs: true, kickoffTeam: seed % 2 === 1 ? 0 : 1 });
  const w = m.world;
  const blank = (team: string): PlayStats => ({ team, goals: 0, against: 0, shots: 0, line: 0, lineN: 0, width: 0, widthN: 0, passes: 0, longs: 0, forward: 0, spells: 0, spellSeconds: 0, won: [0, 0, 0], oppPasses: 0, actions: 0, stands: {}, slides: 0, cut: 0, fouls: 0 });
  const r: [PlayStats, PlayStats] = [blank(home), blank(away)];
  let last = -1;
  let start = 0;
  let kick = -1;
  let from: { x: number; y: number; team: number } | null = null;
  let tackled = -1e9;
  const on = new Array<string>(22).fill('');
  const sl = new Array<boolean>(22).fill(false);
  while (!m.finished) {
    m.step();
    const o = w.ball.owner;
    const live = m.state === 'play';
    for (let i = 0; i < 22; i++) {
      const p = w.players[i] as Player;
      const t = m.teamOf(i);
      const s = p.stand.active ? p.stand.outcome : '';
      if (s !== '' && s !== 'open' && s !== on[i]) {
        r[t].stands[s] = (r[t].stands[s] ?? 0) + 1;
        if (p.x * (m.attackDir[t] as number) > -0.1 * L) r[t].actions++;
        if (s === 'won' || s === 'loose') tackled = m.steps;
      }
      on[i] = s;
      if (p.slide.active && !sl[i]) {
        r[t].slides++;
        tackled = m.steps;
        if (p.x * (m.attackDir[t] as number) > -0.1 * L) r[t].actions++;
      }
      sl[i] = p.slide.active;
    }
    if (w.lastKick.step !== kick) {
      kick = w.lastKick.step;
      const t = m.teamOf(w.lastKick.player);
      if (w.lastKick.kind === 'shoot') r[t].shots++;
      else {
        r[t].passes++;
        if (w.lastKick.kind === 'long') r[t].longs++;
        from = { x: w.lastKick.x, y: w.lastKick.y, team: t };
        if (w.lastKick.x * (m.attackDir[t] as number) < 0.1 * L) r[1 - t]!.oppPasses++;
      }
    }
    if (o >= 0) {
      const t = m.teamOf(o);
      if (from) {
        if (t === from.team) {
          const d = Math.hypot(w.ball.x - from.x, w.ball.y - from.y);
          if (d > 25 && w.lastKick.kind !== 'long') r[t].longs++;
          r[t].forward += (w.ball.x - from.x) * (m.attackDir[t] as number);
        }
        from = null;
      }
      if (t !== last) {
        if (last >= 0 && live) {
          const u = w.ball.x * (m.attackDir[t] as number);
          r[t].won[u < -L / 6 ? 0 : u < L / 6 ? 1 : 2]++;
          if (m.steps - tackled > 90) {
            r[t].cut++;
            if (u > -0.1 * L) r[t].actions++;
          }
        }
        if (last >= 0 && m.steps - start > SPS) {
          r[last as 0 | 1].spells++;
          r[last as 0 | 1].spellSeconds += (m.steps - start) / SPS;
        }
        last = t;
        start = m.steps;
      }
    }
    if (!live) last = -1;
    if (live && o >= 0 && m.steps % 30 === 0) {
      const t = m.teamOf(o);
      const d = (1 - t) as 0 | 1;
      const us: number[] = [];
      for (let s = 1; s < 11; s++) {
        const p = w.players[d * 11 + s] as Player;
        if (p.active) us.push(p.x * (m.attackDir[d] as number));
      }
      us.sort((a, b) => a - b);
      r[d].line += us.slice(0, 4).reduce((a, b) => a + b, 0) / 4 + L / 2;
      r[d].lineN++;
      let lo = Infinity;
      let hi = -Infinity;
      for (let s = 1; s < 11; s++) {
        const p = w.players[t * 11 + s] as Player;
        if (!p.active) continue;
        lo = Math.min(lo, p.y);
        hi = Math.max(hi, p.y);
      }
      r[t].width += hi - lo;
      r[t].widthN++;
    }
  }
  for (const e of m.refEvents) if (e.kind !== 'offside') r[e.foulingTeam].fouls++;
  for (const t of [0, 1] as const) {
    r[t].goals = m.score[t];
    r[t].against = m.score[1 - t]!;
  }
  return r;
}
