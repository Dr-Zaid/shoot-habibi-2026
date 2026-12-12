/**
 * Milestone 3, step 7: the movement guard. Whole computer-against-computer matches (3-minute halves, 21,600 steps each, three
 * seeds, at least one with goals) are run, and after every simulation step the same code the game page uses
 * (src/render/feed.ts: SolverFeed) feeds all 22 movement solvers. For every player and every step:
 *  - the pose the body is drawn from is finite, and it is the solver's own pose (the feed adds no limiter of its own);
 *  - no joint turns more than 25 degrees between two steps: every joint's local rotation and the root's rotation, planted legs
 *    included (the plan's definition, docs/plans/m2-player-movement.md);
 *  - no planted foot slips 3 cm or more: the ankle from heel strike to heel-off, the ball of the foot from heel strike to
 *    toe-off (the definitions of tests/motion/measure.ts), from forward kinematics of the drawn pose, measured as the match runs.
 *
 * What is outside the bars (counted and printed, never silently skipped): the step on which a solver is restarted, which is a
 * cut, not motion. The feed restarts a solver only when the player has just become active, when the simulation has placed him
 * (`World.placePlayer`: kick-offs, and the stand-in restart's taker and the players it moves aside), or when a goalkeeper gets
 * up after a dive. The guard checks that every restart is one of these and that every placement restarted its solver. On a
 * restart step the pose is not compared with the one before, and a foot planted before it ends its contact there (its slip is
 * measured up to the restart).
 *
 * Also not measured: a goalkeeper's dive and his time on the ground are drawn by the body's holder (src/render/players.ts:
 * the tip-over, the drop, the shift to where the simulation has him) on top of a solver that stands where the dive began.
 * His steps diving or down are inside the bars like everybody's, measured on that standing solver pose; the holder's own
 * movement, and the step when he is stood up again (a restart), are not. They are counted and printed.
 *
 * How the bars hold in a match (Milestone 3 fixes in src/motion/locomotion.ts, each against a cause the guard found): the
 * gait's shape eased from the simulation's jolts; the pelvis's turn bounded; feet in the air carried round with his turn and
 * kept within the leg's reach; the kick's knee, entry, landing and exit made continuous; a planted foot that cannot be reached
 * lifted. Last, a safety net: a leg off the ground (the kicking leg too), and the pelvis over a planted leg, turn no faster
 * than `LOCO.freeLegStep` (24.95 degrees), with the solver's own feet where they are drawn. It acts a few dozen times in a
 * match (printed per match); without it a match still has a few dozen turns over 25 degrees. It never acts on the
 * Milestone 2 traces.
 */
import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../../src/data/teams';
import { J, JOINT_COUNT, JOINT_NAMES, forwardKinematics, makeFkOutput, makeSkeleton, quatAngleBetween } from '../../src/motion';
import { SolverFeed } from '../../src/render/feed';
import { matchLooks } from '../../src/render/kits';
import { Match } from '../../src/sim/match';

const MAX_JOINT_TURN_DEG = 25;
const MAX_SLIP_M = 0.03;
/** One match each; seed 2 has two goals (the scorer's celebration and the kick-off placements after it). */
const SEEDS = [11, 2, 3] as const;

interface Worst {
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
function turnBetween(aRoot: Float64Array, aLocal: Float64Array, bRoot: Float64Array, bLocal: Float64Array): { deg: number; joint: string } {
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
class FootTracker {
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

interface GuardResult {
  seed: number;
  finished: boolean;
  steps: number;
  score: string;
  samples: number;
  contacts: number;
  nonFinite: number;
  notSolverPose: number;
  turnsOver: number;
  slipsOver: number;
  turn: Worst;
  ankle: Worst;
  ball: Worst;
  cuts: Map<string, number>;
  placements: number;
  cutsPlaced: number;
  dives: number;
  holds: number;
  kicks: number;
  goals: number;
  awaySteps: number;
  freeLeg: number;
  pelvis: number;
  reach: number;
  over: string[];
}

function runGuard(seed: number): GuardResult {
  const looks = matchLooks(HOME_TEST, AWAY_TEST);
  const skels = looks.map((l) => makeSkeleton(l.height, l.build));
  const feed = new SolverFeed(skels);
  const m = new Match(HOME_TEST, AWAY_TEST, { seed, halfMinutes: 3, difficulty: 'normal', kickoffTeam: 0 });
  const n = looks.length;
  const fk = makeFkOutput(JOINT_COUNT);
  const prevLocal = Array.from({ length: n }, () => new Float64Array(JOINT_COUNT * 4));
  const prevRoot = Array.from({ length: n }, () => new Float64Array(4));
  const havePrev = new Array<boolean>(n).fill(false);
  const feet = Array.from({ length: n }, () => new FootTracker());
  const flagged = Array.from({ length: n }, () => [false, false]);
  const wasDiving = new Array<boolean>(n).fill(false);
  const wasHolding = new Array<boolean>(n).fill(false);
  const r: GuardResult = {
    seed,
    finished: false,
    steps: 0,
    score: '',
    samples: 0,
    contacts: 0,
    nonFinite: 0,
    notSolverPose: 0,
    turnsOver: 0,
    slipsOver: 0,
    turn: none(),
    ankle: none(),
    ball: none(),
    cuts: new Map(),
    placements: 0,
    cutsPlaced: 0,
    dives: 0,
    holds: 0,
    kicks: 0,
    goals: 0,
    awaySteps: 0,
    freeLeg: 0,
    pelvis: 0,
    reach: 0,
    over: [],
  };

  for (let s = 0; s < 2 * m.halfSteps + 10 && !m.finished; s++) {
    m.step();
    feed.step(m.world, m.lastEvents.restart === 'kickoff');
    if (m.world.lastKick.step === m.world.steps - 1 && m.world.lastKick.player >= 0) r.kicks++;
    for (let i = 0; i < n; i++) {
      const rig = feed.rigs[i]!;
      const p = m.world.players[i]!;
      if (p.keeper.side !== 0) {
        const diving = p.keeper.mode === 'diving';
        if (diving && !wasDiving[i]) r.dives++;
        if (p.keeper.holding && !wasHolding[i]) r.holds++;
        wasDiving[i] = diving;
        wasHolding[i] = p.keeper.holding;
        if (p.keeper.mode !== 'ready') r.awaySteps++;
      }
      if (!p.active || !rig.live) {
        havePrev[i] = false;
        continue;
      }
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
        feet[i]!.end();
      } else if (havePrev[i]) {
        r.samples++;
        const t = turnBetween(prevRoot[i]!, prevLocal[i]!, pose.rootRot, pose.local);
        note(r.turn, t.deg, s, i, t.joint);
        if (t.deg > MAX_JOINT_TURN_DEG) {
          r.turnsOver++;
          if (r.over.length < 20) r.over.push(`turn ${t.deg.toFixed(1)} deg ${t.joint} step ${s} player ${i} (${kind}) speed ${p.speed.toFixed(2)}`);
        }
      }
      prevLocal[i]!.set(pose.local);
      prevRoot[i]!.set(pose.rootRot);
      havePrev[i] = true;

      // planted feet, from forward kinematics of the drawn pose
      forwardKinematics(skels[i]!, pose, fk);
      for (let f = 0; f < 2; f++) {
        const c = feet[i]!.update(f, loco.contact[f] === 1 && !rig.reset, loco.heelUp[f] === 1, fk.pos, f === 0 ? J.ankleL : J.ankleR, f === 0 ? J.toeL : J.toeR);
        if (c === null) continue;
        if (c.newContact) {
          r.contacts++;
          flagged[i]![f] = false;
        }
        note(r.ankle, c.ankle, s, i, `foot ${f}`);
        note(r.ball, c.ball, s, i, `foot ${f}`);
        if ((c.ankle >= MAX_SLIP_M || c.ball >= MAX_SLIP_M) && !flagged[i]![f]) {
          flagged[i]![f] = true;
          r.slipsOver++;
          if (r.over.length < 20) r.over.push(`slip ankle ${(c.ankle * 100).toFixed(1)} ball ${(c.ball * 100).toFixed(1)} cm foot ${f} step ${s} player ${i} (${kind}) speed ${p.speed.toFixed(2)}`);
        }
      }
    }
  }
  r.finished = m.finished;
  r.steps = m.steps;
  r.score = m.score.join('-');
  r.goals = m.score[0]! + m.score[1]!;
  r.placements = feed.placements;
  for (const rig of feed.rigs) {
    r.freeLeg += rig.loco.freeLegLimited;
    r.pelvis += rig.loco.pelvisLimited;
    r.reach += rig.loco.reachDrops;
  }
  return r;
}

describe('movement guard: 22 solvers through whole computer matches', () => {
  for (const seed of SEEDS) {
    it(`seed ${seed}: finite poses, no joint turns more than 25 degrees, no planted foot slips 3 cm; restarts only at cuts`, () => {
      const r = runGuard(seed);
      const cutList = [...r.cuts].map(([k, v]) => `${k} ${v}`).join(', ') || 'none';
      const cutTotal = [...r.cuts.values()].reduce((a, b) => a + b, 0);
      console.log(
        `[guard] seed ${seed}: ${r.steps} steps, score ${r.score}, ${r.kicks} kicks, ${r.dives} keeper dives, ${r.holds} keeper holds, ${r.awaySteps} keeper steps diving or down. ` +
          `${r.samples} joint-turn samples, ${r.contacts} planted feet. Worst joint turn ${r.turn.value.toFixed(2)} deg (${r.turn.what}, player ${r.turn.player}, step ${r.turn.step}); ` +
          `worst ankle slip ${(r.ankle.value * 100).toFixed(2)} cm, ball of the foot ${(r.ball.value * 100).toFixed(2)} cm. ` +
          `Over the bars: ${r.turnsOver} turns, ${r.slipsOver} slips. Outside the bars (cuts, the solver restarted): ${cutTotal} steps [${cutList}], ${r.placements} placements by the simulation. ` +
          `The solver's limits acted: a leg off the ground held to its turn ${r.freeLeg} times, the pelvis held for a planted leg ${r.pelvis} times, the pelvis lowered for a planted foot's reach ${r.reach} times.`,
      );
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
      expect(r.cuts.get('active') ?? 0).toBe(22);
      // the match did what the bars are about: kicks, a goalkeeper at work
      expect(r.kicks).toBeGreaterThan(50);
      expect(r.dives + r.holds).toBeGreaterThan(0);
    }, 600_000);
  }
});
