/**
 * The goalkeeper's bars (src/motion/keeper/). The scenes of src/review/keeper-scenes.ts (the ones the review page draws: every kind of save, each
 * also the other way round, at three heights) and whole computer matches go through the very feed the game page uses, and every step is measured:
 *  - hands to the ball: on the step the simulation says his hands met it, the nearer hand touches it;
 *  - continuity: no joint turns more than 25 degrees a step, the hips never jump, a held ball stays with him, no cut when he gets up;
 *  - the ground: nothing of him in it, and lying down he rests on it;
 *  - the joints: knees and elbows bend the right way, hips, back, neck, wrists and ankles inside what a man can do;
 *  - the posts and the bar: no part of him in them, at both ends;
 *  - his path: the hips within a metre of where the simulation has him, and on it once he stands.
 * (The movement guards of every player, tests/motion/guard-lib.ts, measure the keepers' dives too: slips, turns, cuts.)
 */
import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../../src/data/teams';
import { J, JOINT_NAMES, Locomotion, makeFkOutput, forwardKinematics, makeSkeleton, quatAngleBetween, rotateVec, type Skeleton } from '../../src/motion';
import { FLESH, KeeperLocomotion } from '../../src/motion/keeper';
import { SolverFeed } from '../../src/render/feed';
import { matchLooks } from '../../src/render/kits';
import { KEEPER_SCENES, KeeperRun } from '../../src/review/keeper-scenes';
import { SIM } from '../../src/sim/config';
import { Match } from '../../src/sim/match';
import { World, type SaveRecord } from '../../src/sim/world';
import { MAX_JOINT_TURN_DEG } from './guard-lib';

const BALL_R = SIM.ball.radius;
const RAD = 180 / Math.PI;
/** From the wrist to the fingertips (m at 1.80 m; the first body's hand is this long, the realistic one's longer). */
const HAND = 0.13;
const v = new Float64Array(3);

/** How far each hand (a line from the wrist to the fingertips) is from the ball's surface (m; a little below 0: pressed on to it). */
function handGaps(l: Locomotion, b: Pick<SaveRecord, 'x' | 'y' | 'z'>): [number, number] {
  return [J.wristL, J.wristR].map((w) => {
    let near = Infinity;
    for (let t = 0; t <= 1; t += 0.05) {
      rotateVec(v, 0, l.fk.rot, w * 4, 0, 0, (-HAND * t * l.skel.height) / 1.8);
      near = Math.min(near, Math.hypot(l.fk.pos[w * 3]! + v[0]! - b.x, l.fk.pos[w * 3 + 1]! + v[1]! - b.y, l.fk.pos[w * 3 + 2]! + v[2]! - b.z));
    }
    return near - BALL_R;
  }) as [number, number];
}

/** The lowest part of him above the grass (m), the toes measured at their bone (a boot's sole is the ground itself). */
function lowest(l: Locomotion): number {
  let low = Infinity;
  for (let j = 0; j < l.skel.count; j++) low = Math.min(low, l.fk.pos[j * 3 + 2]! - (j === J.toeL || j === J.toeR ? 0 : (FLESH[j]! * l.skel.height) / 1.8));
  return low;
}

interface Limits {
  worst: Record<string, number>;
  at: Record<string, string>;
}
const LIMITS: Record<string, number> = { knee: 158, kneeBack: 3, elbow: 158, elbowBack: 3, hipBack: 52, hipFront: 135, hipOut: 80, back: 62, neck: 78, wrist: 74, ankle: 64 };

const signed = (deg: number): number => deg - 360 * Math.round(deg / 360);

/** The joints against what a man's can do, in degrees: the worst seen of each. */
function joints(l: Locomotion, out: Limits): void {
  const note = (k: string, deg: number) => {
    if (deg > (out.worst[k] ?? -Infinity)) out.at[k] = l instanceof KeeperLocomotion ? l.doing : '';
    out.worst[k] = Math.max(out.worst[k] ?? -Infinity, deg);
  };
  const local = l.pose.local;
  const none = Float64Array.of(0, 0, 0, 1);
  const turn = (j: number) => quatAngleBetween(local, j * 4, none, 0) * RAD;
  // (the legs are measured while they are the keeper's own: a goal kick is the solver's, like anybody's kick)
  const legs = !(l instanceof KeeperLocomotion) || (l.keeperLegs > 0 && l.kickMode === 0);
  for (const [hip, sg] of legs ? ([[J.hipL, 1], [J.hipR, -1]] as const) : []) {
    rotateVec(v, 0, local, hip * 4, 0, 0, -1);
    const across = Math.asin(Math.max(-1, Math.min(1, v[1]! * sg))) * RAD;
    const fore = Math.atan2(v[0]!, -v[2]!) * RAD;
    note('hipFront', fore);
    if (v[2]! < 0) note('hipBack', -fore);
    note('hipOut', across);
    // a hinge: its own turn about the joint's axis, forwards or backwards
    const knee = signed(2 * Math.atan2(local[(hip + 1) * 4 + 1]!, local[(hip + 1) * 4 + 3]!) * RAD);
    note('knee', knee);
    note('kneeBack', -knee);
    note('ankle', turn(hip + 2));
  }
  // (and the rest of him while it is: the solver's own look about is any player's)
  if (l instanceof KeeperLocomotion && l.keeperUpper === 0) return;
  for (const sh of [J.shoulderL, J.shoulderR]) {
    const elbow = signed(-2 * Math.atan2(local[(sh + 1) * 4 + 1]!, local[(sh + 1) * 4 + 3]!) * RAD);
    note('elbow', elbow);
    note('elbowBack', -elbow);
    note('wrist', turn(sh + 2));
  }
  note('back', turn(J.spine) + turn(J.chest));
  note('neck', turn(J.neck) + turn(J.head));
}

class Measure {
  turn = 0;
  turnAt = '';
  step = 0;
  stepAt = '';
  low = Infinity;
  off = 0;
  ball = 0;
  readonly limits: Limits = { worst: {}, at: {} };
  private local: Float64Array | null = null;
  private root = new Float64Array(7);
  private held: number[] | null = null;

  /** One step of the keeper `i` after `feed.step`. `cut`: he was put somewhere else. */
  add(feed: SolverFeed, world: World, i: number, s: number): void {
    const rig = feed.rigs[i]!;
    const l = rig.loco;
    const p = world.players[i]!;
    const now = Float64Array.of(...rig.pose.rootPos, ...rig.pose.rootRot);
    if (this.local && !rig.reset) {
      const see = (deg: number, what: string) => {
        if (deg > this.turn) {
          this.turn = deg;
          this.turnAt = `${what}, step ${s}, ${l instanceof KeeperLocomotion ? l.doing : ''}`;
        }
      };
      for (let j = 1; j < l.skel.count; j++) see(quatAngleBetween(this.local, j * 4, rig.pose.local, j * 4) * RAD, JOINT_NAMES[j]!);
      see(quatAngleBetween(this.root, 3, now, 3) * RAD, 'root');
      this.step = Math.max(this.step, Math.hypot(now[0]! - this.root[0]!, now[1]! - this.root[1]!, now[2]! - this.root[2]!));
    }
    if (rig.reset) this.held = null;
    if (this.step > 0.25 && !this.stepAt) this.stepAt = `step ${s} ${l instanceof KeeperLocomotion ? l.doing : ''} ${now.slice(0, 3)} from ${this.root.slice(0, 3)} sim ${p.x} ${p.y}`;
    this.local = rig.pose.local.slice();
    this.root = now;
    this.low = Math.min(this.low, lowest(l));
    this.off = Math.max(this.off, Math.hypot(now[0]! - p.x, now[1]! - p.y));
    if (l instanceof KeeperLocomotion) joints(l, this.limits);
    const at = new Float64Array(3);
    if (world.ball.owner === i && feed.heldBall(world, at)) {
      if (this.held) this.ball = Math.max(this.ball, Math.hypot(at[0]! - this.held[0]!, at[1]! - this.held[1]!, at[2]! - this.held[2]!));
      this.held = [...at];
    } else this.held = null;
  }

  expectBars(): void {
    expect(this.turn, this.turnAt).toBeLessThanOrEqual(MAX_JOINT_TURN_DEG);
    expect(this.low).toBeGreaterThan(-0.02);
    expect(this.off).toBeLessThan(1);
    expect(this.step, this.stepAt).toBeLessThan(0.25);
    for (const [k, max] of Object.entries(LIMITS)) expect(this.limits.worst[k] ?? 0, `${k} (${this.limits.at[k]})`).toBeLessThan(max);
  }
}

const SAVES: Record<string, { kind: RegExp; diving: boolean }> = {
  keeperLow: { kind: /parry/, diving: true },
  keeperHigh: { kind: /parry/, diving: true },
  keeperTips: { kind: /parry|beaten/, diving: true },
  keeperHeld: { kind: /catch/, diving: true },
  keeperCatch: { kind: /catch/, diving: false },
  keeperOver: { kind: /catch/, diving: false },
  keeperPunch: { kind: /parry|beaten/, diving: false },
  keeperBlock: { kind: /parry|beaten/, diving: false },
  keeperScoop: { kind: /catch/, diving: false },
};

describe('every kind of save, both ways, at three heights', () => {
  for (const [name, scene] of Object.entries(KEEPER_SCENES)) {
    it(scene.label, () => {
      const worst = new Measure();
      const gaps: number[] = [];
      let bounded = 0;
      for (const height of [1.75, 1.88, 1.95]) for (const mirror of [1, -1] as const) {
        const run = new KeeperRun(scene, makeSkeleton(height), mirror);
        const m = new Measure();
        let saved = false;
        let rest = Infinity;
        let hips = Infinity;
        for (let s = 0; s < scene.steps; s++) {
          run.step();
          const w = run.world;
          if (w.ball.inNet !== 0 && s > scene.at + 150) break; // (the practice pitch kicks off again by itself)
          m.add(run.feed, w, 0, s);
          const save = w.lastSave;
          if (SAVES[name] && !saved && save.step === w.steps - 1) {
            saved = true;
            expect(save.kind).toMatch(SAVES[name]!.kind);
            expect(save.diving).toBe(SAVES[name]!.diving);
            const gap = handGaps(run.keeper, save);
            gaps.push(Math.min(...gap));
            expect(Math.min(...gap), `${name} ${height}`).toBeLessThan(0.06);
            expect(Math.min(...gap), `${name} ${height}`).toBeGreaterThan(-0.07); // (a hand does not go into the ball)
            if (name !== 'keeperTips') expect(Math.max(...gap), `${name} ${height}: the other hand`).toBeLessThan(0.2);
          }
          if (w.players[0]!.keeper.mode === 'down') {
            rest = Math.min(rest, Math.abs(lowest(run.keeper)));
            hips = Math.min(hips, run.feed.rigs[0]!.pose.rootPos[2]!);
          }
          expect(run.feed.rigs[0]!.reset && s > 0).toBe(false); // getting up is not a cut
        }
        if (SAVES[name]) expect(saved, `${name} ${height} ${mirror}: a save`).toBe(true);
        if (scene.dive) {
          expect(rest).toBeLessThan(0.012); // he lies on the grass, not over it
          expect(hips).toBeLessThan(0.37 * height / 1.8);
          expect(run.world.players[0]!.keeper.mode).toBe('ready');
        }
        m.expectBars();
        bounded = Math.max(bounded, run.keeper.bounded);
        if (m.turn > worst.turn) Object.assign(worst, { turn: m.turn, turnAt: m.turnAt });
        worst.low = Math.min(worst.low, m.low);
        worst.off = Math.max(worst.off, m.off);
        worst.step = Math.max(worst.step, m.step);
        worst.ball = Math.max(worst.ball, m.ball);
      }
      expect(bounded).toBeLessThan(30); // the bound on the joints is a net, not how he moves
      console.log(`[keeper] ${name}: worst turn ${worst.turn.toFixed(1)} deg (${worst.turnAt}), bounded at most ${bounded} joint turns, lowest ${(worst.low * 100).toFixed(1)} cm, hips at most ${worst.off.toFixed(2)} m off the simulation and ${(worst.step * 100).toFixed(0)} cm a step${gaps.length ? `, hand to ball ${gaps.map((g) => (g * 100).toFixed(1)).join(' ')} cm` : ''}`);
    });
  }

  it('is the same every time, and the mirror image the other way', () => {
    const a = new KeeperRun(KEEPER_SCENES.keeperHigh!, makeSkeleton(1.85));
    const b = new KeeperRun(KEEPER_SCENES.keeperHigh!, makeSkeleton(1.85));
    const c = new KeeperRun(KEEPER_SCENES.keeperHigh!, makeSkeleton(1.85), -1);
    for (let s = 0; s < 200; s++) {
      a.step();
      b.step();
      c.step();
      expect(Array.from(b.feed.rigs[0]!.pose.local)).toEqual(Array.from(a.feed.rigs[0]!.pose.local));
      if (a.world.lastSave.step < 0 || s < 60) expect(c.feed.rigs[0]!.pose.rootPos[1]!).toBeCloseTo(-a.feed.rigs[0]!.pose.rootPos[1]!, 2);
    }
  });
});

describe('the ball put down from his hands', () => {
  // (the match puts it at his feet in a single step, src/sim/match.ts `keeperPutDown`; his hands take it down, on time for his foot however soon he plays it)
  for (const name of ['keeperRoll', 'keeperRollMove', 'keeperRollQuick']) {
    it(`${KEEPER_SCENES[name]!.label}: no jump, on the grass where the simulation has it before his foot meets it`, () => {
      let worst = 0;
      for (const height of [1.75, 1.88, 1.95]) for (const mirror of [1, -1] as const) {
        const run = new KeeperRun(KEEPER_SCENES[name]!, makeSkeleton(height), mirror);
        const held = new Float64Array(3);
        const was = new Float64Array(3);
        let put = false;
        let kicked = false;
        for (let s = 0; s < KEEPER_SCENES[name]!.steps; s++) {
          run.step();
          const w = run.world;
          const inHands = run.feed.heldBall(w, held);
          const at = inHands ? held : Float64Array.of(w.ball.x, w.ball.y, w.ball.z);
          if (w.ball.owner === 0 && !w.players[0]!.keeper.holding) put = true;
          if (w.lastKick.step === w.steps - 1 && w.lastKick.player === 0) {
            // the step his foot meets it: it was drawn on the grass, where the simulation had it
            expect(put).toBe(true);
            expect(was[2]!, `${name} ${height}: on the grass when he plays it`).toBeLessThan(SIM.ball.radius + 0.01);
            kicked = true;
          }
          if (put && !kicked && s > 0) worst = Math.max(worst, Math.hypot(at[0]! - was[0]!, at[1]! - was[1]!, at[2]! - was[2]!));
          was.set(at);
        }
        expect(kicked, `${name} ${height} ${mirror}: the pass`).toBe(true);
      }
      console.log(`[keeper] ${name}: the ball put down moves at most ${(worst * 100).toFixed(1)} cm a step`);
      expect(worst).toBeLessThan(0.22);
    });
  }
});

describe('the goal\'s frame', () => {
  it('a dive along his line towards either post, at either end, never goes through a post or the bar', () => {
    let nearest = Infinity;
    for (const side of [-1, 1] as const) for (const way of [-1, 1]) for (const out of [0.3, 0.45, 0.8]) for (const from of [1.2, 1.9, 2.6]) for (const z of [0.2, 1.1, 2.3]) {
      const goalX = (side * SIM.pitch.length) / 2;
      const w = new World([{ team: 0, x: goalX - side * out, y: way * from, heading: side > 0 ? Math.PI : 0 }, { team: 1, x: 0, y: 20, heading: 0 }]);
      w.setActive(0, true);
      w.setActive(1, true);
      w.setKeeper(0, side, 9);
      w.ball.x = goalX - side * 18;
      const skel = makeSkeleton(1.9);
      const feed = new SolverFeed([skel, skel]);
      for (let s = 0; s < 190; s++) {
        if (s === 40) {
          Object.assign(w.ball, { vx: side * 22, vy: way * 4.4, vz: 4 });
          w.keeperDive(0, goalX - side * out, way * 4.2, z, 1.4);
        }
        w.step([null, null]);
        feed.step(w);
        const l = feed.rigs[0]!.loco;
        for (let j = 0; j < skel.count; j++) {
          const [x, y, h] = [l.fk.pos[j * 3]!, l.fk.pos[j * 3 + 1]!, l.fk.pos[j * 3 + 2]!];
          const r = (FLESH[j]! * skel.height) / 1.8 + 0.06;
          const post = h < 2.5 ? Math.hypot(x - goalX - side * 0.06, Math.abs(y) - 3.72) : Infinity;
          const bar = Math.abs(y) < 3.72 ? Math.hypot(x - goalX - side * 0.06, h - 2.5) : Infinity;
          nearest = Math.min(nearest, post - r, bar - r);
        }
      }
    }
    console.log(`[keeper] nearest he comes to the frame, 108 dives along his line: ${(nearest * 100).toFixed(1)} cm`);
    expect(nearest).toBeGreaterThan(-0.02);
  });
});

describe('real matches', () => {
  it('in six computer matches his hands are on the ball at every save he could see coming', () => {
    const skels = matchLooks(HOME_TEST, AWAY_TEST).map((l) => makeSkeleton(l.height, l.build)) as Skeleton[];
    const gaps: number[] = [];
    let blind = 0;
    const worst = [new Measure(), new Measure()];
    let bounded = 0;
    let leashed = 0;
    let steps = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const feed = new SolverFeed(skels);
      const m = new Match(HOME_TEST, AWAY_TEST, { seed, halfMinutes: 3, difficulty: 'normal', kickoffTeam: 0 });
      const seen = [0, 0];
      let kicked = -99;
      while (!m.finished) {
        m.step();
        feed.step(m.world, m.lastEvents.restart === 'kickoff');
        if (m.world.lastKick.step === m.world.steps - 1) kicked = m.world.steps;
        for (const [n, i] of [0, 11].entries()) {
          const l = feed.rigs[i]!.loco;
          if (!(l instanceof KeeperLocomotion)) continue;
          steps++;
          worst[n]!.add(feed, m.world, i, m.steps);
          const save = m.world.lastSave;
          // (a restart's ball set down within his reach while he is still in a dive, and picked up there, is not a save he saw coming:
          // seed 3 has one since Track P, 2026-12-13; his hands were never meant to be on it)
          if (save.player === i && save.step === m.world.steps - 1 && !(m.world.restartLock !== null && save.diving)) {
            // (a ball struck from a pace or two away, or turned off somebody, leaves no time for a hand to move: those are counted apart)
            if (seen[n]! >= 4 || m.world.steps - kicked > 20) gaps.push(Math.min(...handGaps(l, save)));
            else blind++;
          }
          seen[n] = l.view.contact < 60 && !l.view.miss ? seen[n]! + 1 : 0;
        }
      }
      bounded += [0, 11].reduce((a, i) => a + (feed.rigs[i]!.loco as KeeperLocomotion).bounded, 0);
      leashed += [0, 11].reduce((a, i) => a + (feed.rigs[i]!.loco as KeeperLocomotion).heldToMiddle, 0);
    }
    gaps.sort((a, b) => a - b);
    const at = (q: number) => (gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * q))]! * 100).toFixed(1);
    console.log(`[keeper] six matches: ${gaps.length} saves seen coming, nearer hand to the ball median ${at(0.5)} cm, 90th ${at(0.9)} cm, worst ${at(1)} cm; ${blind} from too near to move a hand; ${bounded} joint turns bounded in ${steps} keeper steps; hips held to the simulation's middle or its jumps ${leashed} times; worst turn ${Math.max(worst[0]!.turn, worst[1]!.turn).toFixed(1)} deg, lowest ${(Math.min(worst[0]!.low, worst[1]!.low) * 100).toFixed(1)} cm`);
    for (const m of worst) m.expectBars();
    expect(gaps.length).toBeGreaterThan(30);
    expect(gaps[Math.floor(gaps.length * 0.9)]!).toBeLessThan(0.06);
    expect(gaps[gaps.length - 1]!).toBeLessThan(0.15);
    expect(blind).toBeLessThan(gaps.length * 0.25);
    expect(bounded / steps).toBeLessThan(0.02);
  }, 300_000);

  it('far from the play he is the solver\'s own figure, bit for bit', () => {
    const skel = makeSkeleton(1.85);
    const w = new World([{ team: 0, x: -51, y: 0, heading: 0 }, { team: 1, x: 40, y: 20, heading: 0 }]);
    w.setActive(0, true);
    w.setActive(1, true);
    w.setKeeper(0, -1, 9);
    w.ball.x = 45;
    const feed = new SolverFeed([skel, skel]);
    const plain = new Locomotion(skel);
    const fk = makeFkOutput(skel.count);
    for (let s = 0; s < 240; s++) {
      w.step([{ x: s > 60 && s < 160 ? 1 : 0, y: 0.2, pass: false, shoot: false, through: false, long: false, sprint: 0, close: 0 }, null]);
      feed.step(w);
      const p = w.players[0]!;
      if (s === 0) plain.reset(p.x, p.y, p.heading);
      plain.setLookTarget(w.ball.x, w.ball.y);
      plain.step(p.x, p.y, p.heading, p.speed);
      forwardKinematics(skel, plain.pose, fk);
      if (s > 2) for (let k = 0; k < fk.pos.length; k++) expect(feed.rigs[0]!.loco.fk.pos[k]!).toBeCloseTo(fk.pos[k]!, 9);
    }
  });
});
