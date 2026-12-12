/**
 * The movement guard's measuring, shared by the match guard (tests/motion/match-guard*.test.ts: whole computer matches) and
 * the stress guard (tests/motion/stress-guard.test.ts: a World driven by adversarial inputs). Both feed the solvers through
 * the very code the game page uses (src/render/feed.ts: SolverFeed) and measure every player on every step:
 *  - the pose the body is drawn from is finite, and it is the solver's own pose (the feed adds no limiter of its own);
 *  - no joint turns more than 25 degrees between two steps: every joint's local rotation and the root's rotation, planted legs
 *    included (the plan's definition, docs/plans/m2-player-movement.md);
 *  - no planted foot slips 3 cm or more: the ankle from heel strike to heel-off, the ball of the foot from heel strike to
 *    toe-off (the definitions of tests/motion/measure.ts), from forward kinematics of the drawn pose, measured as play runs;
 *  - the drawn pelvis stays within `MAX_PELVIS_OFF_M` of where the simulation has the player (a limit that held the body
 *    back, or a kick that flew off with it, would show here even with every joint and foot inside the bars).
 * Cuts (a solver restarted: the player has just become active, the simulation placed him, a keeper got up after a dive) are
 * outside the bars, counted and checked to be only those three. A keeper's dive and time down are drawn by the body's holder
 * on top of a solver standing where the dive began (src/render/feed.ts); that standing pose is measured like everybody's.
 */
import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../../src/data/teams';
import { J, JOINT_COUNT, JOINT_NAMES, forwardKinematics, makeFkOutput, makeSkeleton, quatAngleBetween, type Skeleton } from '../../src/motion';
import { SolverFeed } from '../../src/render/feed';
import { matchLooks } from '../../src/render/kits';
import { Match } from '../../src/sim/match';
import type { World } from '../../src/sim/world';

export const MAX_JOINT_TURN_DEG = 25;
export const MAX_SLIP_M = 0.03;
export const MAX_PELVIS_OFF_M = 1;

export interface Worst {
  value: number;
  step: number;
  player: number;
  what: string;
}
const none = (): Worst => ({ value: 0, step: -1, player: -1, what: '' });
const note = (w: Worst, value: number, step: number, player: number, what: string) => {
  if (value > w.value) Object.assign(w, { value, step, player, what });
};

/** The largest turn between two poses (degrees) and the joint it was in. */
export function turnBetween(aRoot: Float64Array, aLocal: Float64Array, bRoot: Float64Array, bLocal: Float64Array): { deg: number; joint: string } {
  let deg = (quatAngleBetween(aRoot, 0, bRoot, 0) * 180) / Math.PI;
  let joint = 'root';
  for (let j = 1; j < JOINT_COUNT; j++) {
    const d = (quatAngleBetween(aLocal, j * 4, bLocal, j * 4) * 180) / Math.PI;
    if (d > deg) {
      deg = d;
      joint = JOINT_NAMES[j]!;
    }
  }
  return { deg, joint };
}

/** One player's planted feet: how far the ankle (to heel-off) and the ball of the foot (to toe-off) have moved from where the foot landed. */
export class FootTracker {
  private readonly on = [false, false];
  private readonly heel = [true, true];
  private readonly a0 = [new Float64Array(2), new Float64Array(2)];
  private readonly b0 = [new Float64Array(2), new Float64Array(2)];

  end(): void {
    this.on[0] = this.on[1] = false;
  }

  /** Returns the slip so far of foot f while it is planted, or null when it is in the air. */
  update(f: number, planted: boolean, heelUp: boolean, pos: Float64Array, ankleJoint: number, toeJoint: number): { ankle: number; ball: number; newContact: boolean } | null {
    if (!planted) {
      this.on[f] = false;
      return null;
    }
    const ax = pos[ankleJoint * 3]!;
    const ay = pos[ankleJoint * 3 + 1]!;
    const bx = pos[toeJoint * 3]!;
    const by = pos[toeJoint * 3 + 1]!;
    let fresh = false;
    if (!this.on[f]) {
      fresh = true;
      this.on[f] = true;
      this.heel[f] = true;
      this.a0[f]!.set([ax, ay]);
      this.b0[f]!.set([bx, by]);
    }
    if (heelUp) this.heel[f] = false;
    const ankle = this.heel[f] ? Math.hypot(ax - this.a0[f]![0]!, ay - this.a0[f]![1]!) : 0;
    const ball = Math.hypot(bx - this.b0[f]![0]!, by - this.b0[f]![1]!);
    return { ankle, ball, newContact: fresh };
  }
}

export interface GuardResult {
  steps: number;
  samples: number;
  contacts: number;
  nonFinite: number;
  notSolverPose: number;
  turnsOver: number;
  slipsOver: number;
  turn: Worst;
  ankle: Worst;
  ball: Worst;
  pelvisOff: Worst;
  pelvisOver: number;
  cuts: Map<string, number>;
  cutsPlaced: number;
  /** Players the simulation placed (`World.placePlayer`, watched by `watchPlacements`) whose solver did not restart on that step. */
  missedPlacements: number;
  /** How many placements were watched. */
  watchedPlacements: number;
  dives: number;
  holds: number;
  kicks: number;
  awaySteps: number;
  /** Steps a slide tackle, a knock-down and a throw-in were drawn (Milestone 4 drawing): a count of 0 would mean a guard says nothing about it. */
  slideSteps: number;
  fallSteps: number;
  throwSteps: number;
  /** The solver's own limits (summed over the players when the run ends): see src/motion/locomotion.ts. */
  freeLeg: number;
  pelvis: number;
  reach: number;
  boundTurned: number;
  boundLifted: number;
  leashed: number;
  over: string[];
}

export function newResult(): GuardResult {
  return {
    steps: 0,
    samples: 0,
    contacts: 0,
    nonFinite: 0,
    notSolverPose: 0,
    turnsOver: 0,
    slipsOver: 0,
    turn: none(),
    ankle: none(),
    ball: none(),
    pelvisOff: none(),
    pelvisOver: 0,
    cuts: new Map(),
    cutsPlaced: 0,
    missedPlacements: 0,
    watchedPlacements: 0,
    dives: 0,
    holds: 0,
    kicks: 0,
    awaySteps: 0,
    slideSteps: 0,
    fallSteps: 0,
    throwSteps: 0,
    freeLeg: 0,
    pelvis: 0,
    reach: 0,
    boundTurned: 0,
    boundLifted: 0,
    leashed: 0,
    over: [],
  };
}

/** Measures every player's drawn pose after each feed step. */
export class FeedChecker {
  readonly r = newResult();
  private readonly fk = makeFkOutput(JOINT_COUNT);
  private readonly prevLocal: Float64Array[];
  private readonly prevRoot: Float64Array[];
  private readonly havePrev: boolean[];
  private readonly feet: FootTracker[];
  private readonly flagged: boolean[][];
  private readonly wasDiving: boolean[];
  private readonly wasHolding: boolean[];
  /** Players placed since the last check (see `watchPlacements`). */
  private readonly placed = new Set<number>();

  constructor(private readonly skels: readonly Skeleton[]) {
    const n = skels.length;
    this.prevLocal = Array.from({ length: n }, () => new Float64Array(JOINT_COUNT * 4));
    this.prevRoot = Array.from({ length: n }, () => new Float64Array(4));
    this.havePrev = new Array<boolean>(n).fill(false);
    this.feet = Array.from({ length: n }, () => new FootTracker());
    this.flagged = Array.from({ length: n }, () => [false, false]);
    this.wasDiving = new Array<boolean>(n).fill(false);
    this.wasHolding = new Array<boolean>(n).fill(false);
  }

  /**
   * Watches `world.placePlayer` and `world.resetKickoff` (independently of how the feed sees placements): every active player
   * they place must have his solver restarted on that step (a cut), wherever in the step the placement happened.
   */
  watchPlacements(world: World): void {
    const place = world.placePlayer.bind(world);
    world.placePlayer = (index: number, x: number, y: number, heading: number) => {
      if (world.players[index]?.active) this.placed.add(index);
      place(index, x, y, heading);
    };
    // the World's own kick-off after a goal (practice: `autoRestart`) puts everybody back without placePlayer
    const kickoff = world.resetKickoff.bind(world);
    world.resetKickoff = () => {
      world.players.forEach((p, i) => {
        if (p.active) this.placed.add(i);
      });
      kickoff();
    };
  }

  /** Call after every `feed.step(world)`; `s` is the step's number (for the printout). */
  check(world: World, feed: SolverFeed, s: number): void {
    const r = this.r;
    const fk = this.fk;
    r.steps++;
    for (const i of this.placed) {
      r.watchedPlacements++;
      const rig = feed.rigs[i]!;
      if (!rig.reset) {
        r.missedPlacements++;
        if (r.over.length < 20) r.over.push(`placement not cut: step ${s} player ${i}`);
      }
    }
    this.placed.clear();
    if (world.lastKick.step === world.steps - 1 && world.lastKick.player >= 0) r.kicks++;
    for (let i = 0; i < this.skels.length; i++) {
      const rig = feed.rigs[i]!;
      const p = world.players[i]!;
      if (p.keeper.side !== 0) {
        const diving = p.keeper.mode === 'diving';
        if (diving && !this.wasDiving[i]) r.dives++;
        if (p.keeper.holding && !this.wasHolding[i]) r.holds++;
        this.wasDiving[i] = diving;
        this.wasHolding[i] = p.keeper.holding;
        if (p.keeper.mode !== 'ready') r.awaySteps++;
      }
      if (!p.active || !rig.live) {
        this.havePrev[i] = false;
        continue;
      }
      if (rig.action.kind === 1) r.slideSteps++;
      else if (rig.action.kind === 2) r.fallSteps++;
      if (rig.action.throwState !== 0) r.throwSteps++;
      const loco = rig.loco;
      const pose = rig.pose;
      let finite = true;
      for (let k = 0; k < 3; k++) if (!Number.isFinite(pose.rootPos[k]!)) finite = false;
      for (let k = 0; k < 4; k++) if (!Number.isFinite(pose.rootRot[k]!)) finite = false;
      for (let k = 0; k < JOINT_COUNT * 4; k++) if (!Number.isFinite(pose.local[k]!)) finite = false;
      if (!finite) r.nonFinite++;
      // the drawn pose is the solver's own, to the last bit
      let same = true;
      for (let k = 0; k < 3; k++) if (pose.rootPos[k] !== loco.pose.rootPos[k]) same = false;
      for (let k = 0; k < 4; k++) if (pose.rootRot[k] !== loco.pose.rootRot[k]) same = false;
      for (let k = 0; k < JOINT_COUNT * 4; k++) if (pose.local[k] !== loco.pose.local[k]) same = false;
      if (!same) r.notSolverPose++;
      const kind = p.keeper.side !== 0 ? 'keeper' : 'outfield';

      if (rig.reset) {
        r.cuts.set(rig.cut, (r.cuts.get(rig.cut) ?? 0) + 1);
        if (rig.cut === 'placed') r.cutsPlaced++;
        this.feet[i]!.end();
      } else {
        if (this.havePrev[i]) {
          r.samples++;
          const t = turnBetween(this.prevRoot[i]!, this.prevLocal[i]!, pose.rootRot, pose.local);
          note(r.turn, t.deg, s, i, t.joint);
          if (t.deg > MAX_JOINT_TURN_DEG) {
            r.turnsOver++;
            if (r.over.length < 20) r.over.push(`turn ${t.deg.toFixed(1)} deg ${t.joint} step ${s} player ${i} (${kind}) speed ${p.speed.toFixed(2)}`);
          }
        }
        // the drawn pelvis against where the simulation has him (a diving keeper's solver stands where the dive began)
        if (!rig.away) {
          const off = Math.hypot(pose.rootPos[0]! - p.x, pose.rootPos[1]! - p.y);
          note(r.pelvisOff, off, s, i, kind);
          if (off >= MAX_PELVIS_OFF_M) {
            r.pelvisOver++;
            if (r.over.length < 20) r.over.push(`pelvis ${off.toFixed(2)} m from the player step ${s} player ${i} (${kind}) speed ${p.speed.toFixed(2)}`);
          }
        }
      }
      this.prevLocal[i]!.set(pose.local);
      this.prevRoot[i]!.set(pose.rootRot);
      this.havePrev[i] = true;

      // planted feet, from forward kinematics of the drawn pose
      forwardKinematics(this.skels[i]!, pose, fk);
      for (let f = 0; f < 2; f++) {
        const c = this.feet[i]!.update(f, loco.contact[f] === 1 && !rig.reset, loco.heelUp[f] === 1, fk.pos, f === 0 ? J.ankleL : J.ankleR, f === 0 ? J.toeL : J.toeR);
        if (c === null) continue;
        if (c.newContact) {
          r.contacts++;
          this.flagged[i]![f] = false;
        }
        note(r.ankle, c.ankle, s, i, `foot ${f}`);
        note(r.ball, c.ball, s, i, `foot ${f}`);
        if ((c.ankle >= MAX_SLIP_M || c.ball >= MAX_SLIP_M) && !this.flagged[i]![f]) {
          this.flagged[i]![f] = true;
          r.slipsOver++;
          if (r.over.length < 20) r.over.push(`slip ankle ${(c.ankle * 100).toFixed(1)} ball ${(c.ball * 100).toFixed(1)} cm foot ${f} step ${s} player ${i} (${kind}) speed ${p.speed.toFixed(2)}`);
        }
      }
    }
  }

  /** Reads the solvers' own counters at the end of the run. */
  finish(feed: SolverFeed): GuardResult {
    const r = this.r;
    for (const rig of feed.rigs) {
      r.freeLeg += rig.loco.freeLegLimited;
      r.pelvis += rig.loco.pelvisLimited;
      r.reach += rig.loco.reachDrops;
      r.boundTurned += rig.loco.boundTurned;
      r.boundLifted += rig.loco.boundLifted;
      r.leashed += rig.loco.leashed;
    }
    return r;
  }
}

/** One line for the printout: the bars, the cuts and how often each of the solver's limits acted. */
export function describeResult(label: string, r: GuardResult, placements: number): string {
  const cutList = [...r.cuts].map(([k, v]) => `${k} ${v}`).join(', ') || 'none';
  const cutTotal = [...r.cuts.values()].reduce((a, b) => a + b, 0);
  return (
    `[guard] ${label}: ${r.steps} steps, ${r.kicks} kicks, ${r.dives} keeper dives, ${r.holds} keeper holds, ${r.awaySteps} keeper steps diving or down, ${r.slideSteps} steps in a slide, ${r.fallSteps} knocked down, ${r.throwSteps} holding or throwing a throw-in. ` +
    `${r.samples} joint-turn samples, ${r.contacts} planted feet. Worst joint turn ${r.turn.value.toFixed(2)} deg (${r.turn.what}, player ${r.turn.player}, step ${r.turn.step}); ` +
    `worst ankle slip ${(r.ankle.value * 100).toFixed(2)} cm, ball of the foot ${(r.ball.value * 100).toFixed(2)} cm; pelvis at most ${r.pelvisOff.value.toFixed(2)} m from the player. ` +
    `Over the bars: ${r.turnsOver} turns, ${r.slipsOver} slips. Outside the bars (cuts, the solver restarted): ${cutTotal} steps [${cutList}], ${placements} placements by the simulation (${r.watchedPlacements} watched, ${r.missedPlacements} not cut). ` +
    `The solver's limits acted: a leg off the ground held to its turn ${r.freeLeg} times, the pelvis held for a planted leg ${r.pelvis} times, the pelvis lowered for a planted foot's reach ${r.reach} times; ` +
    `the pelvis was pulled back to its leash ${r.leashed} times; the last stage bounded ${r.boundTurned} joint turns and lifted ${r.boundLifted} drifting feet.`
  );
}

// ------------------------------------------------------------------ the match guard

export interface MatchGuardResult extends GuardResult {
  seed: number;
  finished: boolean;
  score: string;
  goals: number;
  placements: number;
}

/** One whole computer-against-computer match (3-minute halves, 21,600 steps) through the feed, measured on every step. */
export function runMatchGuard(seed: number): MatchGuardResult {
  const looks = matchLooks(HOME_TEST, AWAY_TEST);
  const skels = looks.map((l) => makeSkeleton(l.height, l.build));
  const feed = new SolverFeed(skels);
  const m = new Match(HOME_TEST, AWAY_TEST, { seed, halfMinutes: 3, difficulty: 'normal', kickoffTeam: 0 });
  const checker = new FeedChecker(skels);
  checker.watchPlacements(m.world);
  for (let s = 0; s < 2 * m.halfSteps + 10 && !m.finished; s++) {
    m.step();
    feed.step(m.world, m.lastEvents.restart === 'kickoff');
    checker.check(m.world, feed, s);
  }
  const r = checker.finish(feed);
  return { ...r, seed, finished: m.finished, score: m.score.join('-'), goals: m.score[0]! + m.score[1]!, placements: feed.placements };
}

/**
 * The tests for these seeds, one whole match each. The solver keeps both bars by construction (see the top of
 * src/motion/locomotion.ts); its last stage should act rarely, so a match where it acts more than `MAX_LAST_STAGE` times
 * fails too (a sign that a stage before it has broken).
 */
export const MAX_LAST_STAGE = 50;

export function defineMatchGuard(seeds: readonly number[]): void {
  describe('movement guard: 22 solvers through whole computer matches', () => {
    for (const seed of seeds) {
      it(`seed ${seed}: finite poses, no joint turns more than 25 degrees, no planted foot slips 3 cm; restarts only at cuts`, () => {
        const r = runMatchGuard(seed);
        console.log(describeResult(`seed ${seed}, score ${r.score}`, r, r.placements));
        for (const line of r.over) console.log('[guard] over the bar:', line);

        expect(r.finished).toBe(true);
        expect(r.nonFinite).toBe(0);
        expect(r.notSolverPose).toBe(0);
        // the bars, over the whole match
        expect(r.turnsOver).toBe(0);
        expect(r.turn.value).toBeLessThanOrEqual(MAX_JOINT_TURN_DEG);
        expect(r.slipsOver).toBe(0);
        expect(r.ankle.value).toBeLessThan(MAX_SLIP_M);
        expect(r.ball.value).toBeLessThan(MAX_SLIP_M);
        // the only steps outside the bars are cuts: first activation, a placement by the simulation, a keeper getting up
        for (const why of r.cuts.keys()) expect(['active', 'placed', 'getUp']).toContain(why);
        expect(r.cutsPlaced).toBe(r.placements);
        // (Milestone 4) every placement by the simulation (kick-offs, half-time, restarts), seen independently of the feed, is a cut
        expect(r.watchedPlacements).toBeGreaterThan(0);
        expect(r.missedPlacements).toBe(0);
        expect(r.cuts.get('active') ?? 0).toBe(22);
        // the match did what the bars are about: kicks, a goalkeeper at work
        expect(r.kicks).toBeGreaterThan(50);
        expect(r.dives + r.holds).toBeGreaterThan(0);
        // (Milestone 4 drawing) throw-ins are drawn through this guard when the match has one; whether a given seed's short match
        // contains a throw-in is chance (seed 12 had none after the 2026-12-13 rebalance), so coverage of the throw-in movement is
        // guaranteed by the dedicated throw-in scenario in tests/motion/action-guard.test.ts, and here the count is only reported
        // (computer players do slide since Milestone 4 step 1; the slide steps are in the printed line above)
        // (Milestone 4) the body is drawn where the player is, and the last stage is a net, not the way the bars are met
        expect(r.pelvisOver).toBe(0);
        expect(r.boundTurned + r.boundLifted).toBeLessThanOrEqual(MAX_LAST_STAGE);
      }, 600_000);
    }
  });
}
