import { beforeAll, describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../../src/data/teams';
import { BTN } from '../../src/net/protocol';
import { makeSkeleton, quatAngleBetween, type Skeleton } from '../../src/motion';
import { SolverFeed } from '../../src/render/feed';
import { matchLooks } from '../../src/render/kits';
import { Director, bodyGap, chooseShots, handheld, hidden, project, staticHit, tellGoal, viewAt, type GoalFacts, type GoalStory } from '../../src/render/replay-director';
import { Recorder, type StepPicture } from '../../src/render/replay-record';
import { GoalSequence, SkipGate, TIMING } from '../../src/render/replay-sequence';
import { TimeCurve, speedKeys } from '../../src/render/replay-time';
import { minuteText } from '../../src/render/replay';
import { GoalNet } from '../../src/render/stadium/net';
import { SIM } from '../../src/sim/config';
import { Match } from '../../src/sim/match';
import { World } from '../../src/sim/world';

// ------------------------------------------------------------------ a real goal, recorded as the page records it (no browser, no bodies)

interface Taped { rec: Recorder; skeletons: Skeleton[]; facts: GoalFacts; match: Match; seed: number; headed: boolean }

/** The first match from `seed` on that has a goal by `pick` (which match that is changes whenever the simulation does). */
function tape(seed: number, pick: (m: Match) => boolean): Taped {
  for (let s = seed; s < seed + 12; s++) {
    const t = tapeMatch(s, pick);
    if (t) return t;
  }
  throw new Error('no such goal in twelve matches');
}

/** Plays a match until a goal by `pick`, recording it the way `Stage.record` does, and on to the kick-off after it. */
function tapeMatch(seed: number, pick: (m: Match) => boolean): Taped | null {
  const skeletons = matchLooks(HOME_TEST, AWAY_TEST).map((l) => makeSkeleton(l.height, l.build));
  const make = () => new Match(HOME_TEST, AWAY_TEST, { seed, halfMinutes: 3, difficulty: 'normal', addedTime: true, computerSubs: true, humans: [{ team: 0 }], kickoffTeam: 0 });
  const scout = make();
  let goal = -1;
  while (!scout.finished && goal < 0) {
    scout.step([], [null]);
    if (scout.lastEvents.goal >= 0 && pick(scout)) goal = scout.steps;
  }
  if (goal < 0) return null;
  const m = make();
  while (m.steps < goal - 300) m.step([], [null]);
  const feed = new SolverFeed(skeletons);
  const nets = [new GoalNet(-1), new GoalNet(1)] as const;
  const rec = new Recorder(22, nets[0].rest);
  const w = m.world;
  const p: StepPicture = { rigs: feed.rigs, keeper: (i) => w.players[i]!.keeper.side !== 0, ball: [0, 0, 0], ballTurn: [0, 0, 0, 1], ballSpin: [0, 0, 0], ballCut: false, time: 0, moodHome: 0, moodAway: 0, netSide: 0, net: null, kicker: -1 };
  let facts: GoalFacts | null = null;
  let headed = false;
  const last = [0, 0, 0];
  for (let k = 0; k < 900; k++) {
    m.step([], [null]);
    feed.step(w, m.lastEvents.restart === 'kickoff');
    for (const n of nets) n.step(w.ball, false);
    p.ball = [w.ball.x, w.ball.y, w.ball.z];
    p.ballCut = k === 0 || Math.hypot(w.ball.x - last[0]!, w.ball.y - last[1]!) > 1.5;
    last.splice(0, 3, w.ball.x, w.ball.y, w.ball.z);
    const net = nets.find((n) => n.moving);
    p.net = net ? net.shape : null;
    p.netSide = net === nets[0] ? -1 : net ? 1 : 0;
    p.time = w.time;
    p.kicker = w.lastKick.step === w.steps - 1 ? w.lastKick.player : -1;
    rec.push(p);
    if (m.lastEvents.goal >= 0) headed = w.lastKick.part === 'header';
    if (m.lastEvents.goal >= 0) facts = { frame: rec.newest, last: rec.newest, side: w.ball.inNet as -1 | 1, scorer: feed.lastToucher, ownGoal: m.teamOf(feed.lastToucher) !== m.lastEvents.goal };
    if (facts && m.state !== 'goal') break;
  }
  if (!facts) throw new Error('the goal did not come again');
  rec.trim(rec.newest - 1);
  facts.last = rec.newest;
  return { rec, skeletons, facts, match: m, seed, headed };
}

// (Round 7 merge: seed 6's first goal became a tackle that rolled the ball in, with no kick to find; the fourth tape now takes the first goal
// struck by a kick in the two seconds before it, which is what this tape is for)
const goals: Taped[] = [];
beforeAll(() => {
  goals.push(tape(1, (m) => m.world.ball.inNet === -1), tape(1, (m) => m.world.ball.inNet === 1), tape(4, (m) => Math.abs(m.world.lastKick.y) > 8), tape(6, (m) => m.world.lastKick.step >= m.world.steps - 120));
}, 60_000);

describe('the recorder', () => {
  const rest = new Float32Array(30).map((_, i) => i / 10);
  const rig = () => {
    const f = new SolverFeed([makeSkeleton(1.8, 1)]);
    return f.rigs[0]!;
  };
  const step = (over: Partial<StepPicture>): StepPicture => ({ rigs: [rig()], keeper: () => false, ball: [0, 0, 0], ballTurn: [0, 0, 0, 1], ballSpin: [0, 0, 0], ballCut: false, time: 0, moodHome: 0, moodAway: 0, netSide: 0, net: null, kicker: -1, ...over });

  it('keeps about eight seconds in a few megabytes, made once', () => {
    const r = new Recorder(22, new GoalNet(1).rest);
    expect(r.capacity).toBe(480);
    expect(r.bytes).toBeLessThan(8e6);
  });

  it('blends positions between two steps and turns the ball the whole way round, even more than half a turn a step', () => {
    const r = new Recorder(1, rest);
    const turn = 4.5; // radians in one step: a 30 m/s ball on the ground
    for (let i = 0; i < 4; i++) {
      const a = (i * turn) / 2;
      r.push(step({ ball: [i, 2 * i, 1], ballTurn: [Math.sin(a), 0, 0, Math.cos(a)], ballSpin: [turn, 0, 0], time: i }));
    }
    const f = r.sample(1.25, r.frame());
    expect(f.ball[0]).toBeCloseTo(1.25, 5);
    expect(f.ball[1]).toBeCloseTo(2.5, 5);
    const a = (1.25 * turn) / 2;
    expect(quatAngleBetween(f.ballTurn, 0, Float64Array.of(Math.sin(a), 0, 0, Math.cos(a)), 0)).toBeLessThan(1e-3);
    expect(f.time).toBeCloseTo(1.25, 5);
  });

  it('never blends across a cut: a ball put elsewhere, a player put elsewhere, or steps that were not recorded', () => {
    const r = new Recorder(1, rest);
    const here = rig();
    here.live = true;
    r.push(step({ rigs: [here], ball: [0, 0, 0] }));
    here.pose.rootPos[0] = 20;
    here.reset = true;
    r.push(step({ rigs: [here], ball: [30, 0, 0], ballCut: true }));
    here.pose.rootPos[0] = 21;
    here.reset = false;
    r.gap();
    r.push(step({ rigs: [here], ball: [31, 0, 0], time: 5 }));
    const f = r.frame();
    expect(r.sample(0.9, f).ball[0]).toBe(0);
    expect(f.rigs[0]!.pose.rootPos[0]).toBe(0);
    expect(r.sample(1.9, f).ball[0]).toBe(30);
    expect(f.rigs[0]!.pose.rootPos[0]).toBe(20);
    expect(f.time).toBe(0);
  });

  it('gives the net back to a quarter of a millimetre, and a still net when nothing was kept', () => {
    const r = new Recorder(1, rest);
    const bulge = rest.map((v) => v + 0.123);
    r.push(step({}));
    r.push(step({ netSide: 1, net: bulge }));
    r.push(step({ netSide: 1, net: bulge }));
    const f = r.frame();
    expect(r.sample(0, f).netSide).toBe(0);
    r.sample(1.5, f);
    expect(f.netSide).toBe(1);
    for (let i = 0; i < rest.length; i++) expect(Math.abs(f.net[i]! - bulge[i]!)).toBeLessThan(0.00026);
    expect(r.sample(0.5, f).net[3]).toBeCloseTo(rest[3]! + 0.0615, 3);
  });

  it('costs live play next to nothing: well under a tenth of a millisecond a step', () => {
    const { rec, skeletons } = goals[0]!;
    const feed = new SolverFeed(skeletons);
    const r = new Recorder(22, new GoalNet(1).rest);
    const p = step({ rigs: feed.rigs });
    for (let i = 0; i < 2000; i++) r.push(p);
    const runs: number[] = [];
    for (let k = 0; k < 20; k++) {
      const t = performance.now();
      for (let i = 0; i < 100; i++) r.push(p);
      runs.push((performance.now() - t) / 100);
    }
    // (the quickest of twenty runs: the machine may be busy with something else)
    expect(Math.min(...runs)).toBeLessThan(0.1);
    expect(rec.capacity).toBe(r.capacity);
  });

  it('forgets the oldest, clamps what is asked for, and drops frames when told to', () => {
    const r = new Recorder(1, rest, 1);
    for (let i = 0; i < 100; i++) r.push(step({ ball: [i, 0, 0] }));
    expect([r.oldest, r.newest]).toEqual([40, 99]);
    const p = [0, 0, 0];
    r.ballAt(3, p);
    expect(p[0]).toBe(40);
    r.trim(90);
    r.ballAt(500, p);
    expect(p[0]).toBe(90);
    r.clear();
    r.push(step({ ball: [7, 0, 0] }));
    r.ballAt(0, p);
    expect(p[0]).toBe(7);
  });

  it('plays a recorded goal back exactly on the steps, and smoothly between them', () => {
    const { rec, facts } = goals[0]!;
    const f = rec.frame();
    const before = [0, 0, 0];
    const now = [0, 0, 0];
    let worst = 0;
    for (let k = facts.frame - 60; k < facts.frame; k += 0.1) {
      rec.hipsAt(facts.scorer, k, before);
      rec.hipsAt(facts.scorer, k + 0.1, now);
      worst = Math.max(worst, Math.hypot(now[0]! - before[0]!, now[1]! - before[1]!));
    }
    // a tenth of a step at 9.5 m/s is 1.6 cm: no jump anywhere
    expect(worst).toBeLessThan(0.017);
    rec.sample(facts.frame + 0.5, f);
    expect(f.rigs.filter((r) => r.live).length).toBeGreaterThanOrEqual(20);
  });
});

describe('the net', () => {
  /** A ball sent into the right-hand goal at `speed`: how far the net went out, and how far the drawn ball was ever outside it. */
  function shoot(speed: number) {
    const w = new World();
    const net = new GoalNet(1);
    w.placeBall(46, 1);
    Object.assign(w.ball, { vx: speed, vz: 2, z: 0.6 });
    let bulge = 0;
    let through = -Infinity;
    for (let k = 0; k < 90; k++) {
      w.step([]);
      net.step(w.ball, false);
      if (w.ball.inNet !== 1) continue;
      const at = [w.ball.x, w.ball.y, w.ball.z];
      net.pocket(w.ball, at);
      // the back of the net where the ball is: the furthest out of the knots around it
      let wall = -Infinity;
      for (let i = 0; i < net.rest.length; i += 3) {
        bulge = Math.max(bulge, net.shape[i]! - net.rest[i]!);
        if (net.rest[i]! > SIM.goal.depth - 0.1 && Math.hypot(net.rest[i + 1]! - at[2]!, net.rest[i + 2]! + at[1]!) < 0.2) wall = Math.max(wall, net.shape[i]!);
      }
      through = Math.max(through, at[0]! - SIM.pitch.length / 2 - wall);
    }
    return { bulge, through };
  }

  it('bulges for every shot that reaches it, more for a harder one (it used to stay still unless the ball stopped right at it)', () => {
    const [soft, firm, hard] = [11, 19, 28].map(shoot) as [ReturnType<typeof shoot>, ReturnType<typeof shoot>, ReturnType<typeof shoot>];
    expect(soft.bulge).toBeGreaterThan(0.15);
    expect(firm.bulge).toBeGreaterThan(soft.bulge);
    expect(hard.bulge).toBeGreaterThan(firm.bulge);
    expect(hard.bulge).toBeLessThan(1.1);
  });

  it('keeps the drawn ball inside it while it rides in the pocket', () => {
    for (const v of [11, 19, 28]) expect(shoot(v).through).toBeLessThan(0);
  });
});

describe('slow motion', () => {
  const c = new TimeCurve([{ at: 100, rate: 1 }, { at: 130, rate: 0.25 }, { at: 145, rate: 0.25 }, { at: 160, rate: 0.5 }]);

  it('runs forwards all the way, from the first frame to the last, at the speeds asked for', () => {
    expect(c.at(0)).toBe(100);
    expect(c.at(c.duration)).toBe(160);
    let last = 100;
    for (let u = 1 / 60; u < c.duration; u += 1 / 60) {
      const f = c.at(u);
      expect(f).toBeGreaterThan(last);
      const rate = f - last;
      expect(rate).toBeGreaterThan(0.24);
      expect(rate).toBeLessThan(1.01);
      last = f;
    }
    const u = c.when(137);
    expect((c.at(u + 0.1) - c.at(u)) / 6).toBeCloseTo(0.25, 2);
  });

  it('answers when a frame is shown, and changes speed without a jerk', () => {
    for (const f of [101, 120, 138.5, 159]) expect(c.at(c.when(f))).toBeCloseTo(f, 6);
    for (let f = 100; f < 160; f += 0.5) expect(Math.abs(c.rateAt(f + 0.5) - c.rateAt(f))).toBeLessThan(0.02);
  });

  it('drops keys that have no room, and refuses one that runs backwards', () => {
    expect(speedKeys({ at: 5, rate: 1 }, { at: 3, rate: 1 }, { at: 9, rate: 0.5 }).map((k) => k.at)).toEqual([5, 9]);
    expect(() => new TimeCurve([{ at: 5, rate: 1 }, { at: 4, rate: 1 }])).toThrow();
  });
});

describe('the director', () => {
  it('finds the kick, the man and the net in real goals', () => {
    for (const { rec, facts, headed, seed } of goals) {
      const s = tellGoal(rec, facts);
      expect(rec.kicker(s.contact), `seed ${seed}, goal frame ${facts.frame}, contact ${s.contact}, scorer ${facts.scorer}`).toBe(facts.scorer);
      expect(s.contact).toBeLessThan(s.frame);
      expect(s.hit).toBeGreaterThan(s.frame);
      expect(Math.abs(s.crossY)).toBeLessThan(SIM.goal.width / 2);
      expect(s.dirX * facts.side).toBeGreaterThan(0);
      // (Track P, 2026-12-13: there are headers now, and one of these goals is one; the story must say which)
      expect(s.header).toBe(headed);
    }
  });

  it('chooses two or three different cameras by what happened', () => {
    const s = (over: Partial<GoalStory>): GoalStory => ({ frame: 100, last: 200, side: 1, scorer: 9, ownGoal: false, contact: 70, first: 0, ball: [45, 6, 0.1], dirX: 1, dirY: 0, distance: 10, header: false, hit: 106, crossY: 1, crossZ: 1, ...over });
    expect(chooseShots(s({}))).toEqual(['strike', 'mouth', 'net']);
    expect(chooseShots(s({ crossY: -3 }))).toEqual(['strike', 'net', 'mouth']);
    expect(chooseShots(s({ distance: 25 }))).toContain('chase');
    expect(chooseShots(s({ ownGoal: true }))).not.toContain('strike');
  });

  it('cuts every goal into two or three shots, six to nine seconds long', () => {
    for (const g of goals) {
      const shots = new Director(g.rec, g.skeletons).direct(tellGoal(g.rec, g.facts));
      const total = shots.reduce((a, s) => a + s.curve.duration, 0);
      expect(shots.length).toBeGreaterThanOrEqual(2);
      expect(shots.length).toBeLessThanOrEqual(3);
      expect(total).toBeGreaterThan(6);
      expect(total).toBeLessThan(9);
    }
  });

  it('never puts a camera through a player, a post, the net, a board or the ground, on any frame', () => {
    for (const g of goals) {
      const d = new Director(g.rec, g.skeletons);
      for (const shot of d.direct(tellGoal(g.rec, g.facts))) {
        for (let u = 0; u <= shot.curve.duration; u += 1 / 60) {
          const v = viewAt(shot, u);
          expect(staticHit([v.x, v.y, v.z])).toBe('');
          expect(bodyGap([v.x, v.y, v.z], d.bodies(shot.curve.at(u)))).toBeGreaterThan(0.45);
        }
      }
    }
  });

  it('moves smoothly: no jump in place, aim or lens from one frame to the next', () => {
    for (const g of goals) {
      for (const shot of new Director(g.rec, g.skeletons).direct(tellGoal(g.rec, g.facts))) {
        let a = viewAt(shot, 0);
        for (let u = 1 / 60; u <= shot.curve.duration; u += 1 / 60) {
          const b = viewAt(shot, u);
          expect(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)).toBeLessThan(0.2);
          const turn = Math.abs(Math.atan2(b.ty - b.y, b.tx - b.x) - Math.atan2(a.ty - a.y, a.tx - a.x));
          expect(Math.min(turn, 2 * Math.PI - turn)).toBeLessThan(0.06);
          expect(Math.abs(b.fov - a.fov)).toBeLessThan(0.4);
          a = b;
        }
      }
    }
  });

  it('has the ball in the picture, and mostly in plain sight, as it crosses the line and meets the net', () => {
    for (const g of goals) {
      const story = tellGoal(g.rec, g.facts);
      const d = new Director(g.rec, g.skeletons);
      let seen = 0;
      for (const shot of d.direct(story)) {
        if (shot.kind === 'strike') continue;
        const ball = [0, 0, 0];
        g.rec.ballAt(story.frame, ball);
        const v = viewAt(shot, shot.curve.when(story.frame));
        const p = project(v, 16 / 9, ball);
        expect(p[2]).toBeGreaterThan(0);
        expect(Math.abs(p[0])).toBeLessThan(0.95);
        expect(Math.abs(p[1])).toBeLessThan(0.95);
        if (hidden([v.x, v.y, v.z], ball, SIM.ball.radius, d.bodies(story.frame)) < 0.3) seen++;
      }
      expect(seen).toBeGreaterThanOrEqual(1);
    }
  });

  it('knows what stands in the way', () => {
    const half = SIM.pitch.length / 2;
    expect(staticHit([half, SIM.goal.width / 2, 1])).toBe('frame');
    expect(staticHit([half + 1, 0, 1])).toBe('net');
    expect(staticHit([0, 0, 0.1])).toBe('ground');
    expect(staticHit([-57.7, 0, 0.8])).toBe('boards');
    expect(staticHit([-58.5, 0, 3])).toBe('');
    expect(staticHit([0, 37, 2])).toBe('stand');
    const nobody = { joints: [], who: [] };
    const post = SIM.goal.width / 2 + SIM.goal.post;
    expect(hidden([half - 4, post, 1], [half + 4, post, 1], 0.11, nobody)).toBeGreaterThan(0.5);
    expect(hidden([half - 4, 0, 1], [half + 1, 0, 1], 0.11, nobody)).toBe(0);
  });

  it('puts what it looks at where it was asked to on the screen', () => {
    const v = { x: 0, y: 0, z: 1, tx: 10, ty: 3, tz: 0.5, fov: 30, fx: 0, fy: 0, fz: 0, sx: -0.3, sy: 0.1, blur: 0 };
    const p = project(v, 16 / 9, [10, 3, 0.5]);
    expect(p[0]).toBeCloseTo(-0.3, 1);
    expect(p[1]).toBeCloseTo(0.1, 1);
    const right = project({ ...v, sx: 0, sy: 0 }, 16 / 9, [10, 2, 0.5]);
    expect(right[0]).toBeGreaterThan(0); // the pitch's left is +y
  });

  it('holds the camera like a hand: under half a degree', () => {
    const o = { yaw: 0, pitch: 0 };
    for (let u = 0; u < 10; u += 0.05) {
      handheld(u, 40, 1.3, o);
      expect(Math.hypot(o.yaw, o.pitch)).toBeLessThan(0.0087);
    }
  });

  it('with reduced motion the cameras stand still', () => {
    const g = goals[0]!;
    for (const shot of new Director(g.rec, g.skeletons, true).direct(tellGoal(g.rec, g.facts))) {
      const a = viewAt(shot, 0);
      const b = viewAt(shot, shot.curve.duration);
      expect(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)).toBeLessThan(1e-6);
    }
  });
});

describe('the order of things after a goal', () => {
  const STEPS = 120;
  const dt = 1 / 60;
  /** Runs the sequence against a pretend match that shows a goal for `left` steps. */
  function run(seq: GoalSequence, left: number, until: (t: number) => boolean, onHold: () => void = () => {}): { t: number; steps: number } {
    let acc = 0;
    let t = 0;
    let steps = 0;
    while (seq.active && !until(t)) {
      if (!seq.holding) {
        acc += seq.pace(dt);
        while (acc >= dt && !seq.holding) {
          acc -= dt;
          steps++;
          if (steps < left) seq.stepped();
          else if (steps === left && seq.over()) {
            seq.length = 8;
            onHold();
          }
        }
      }
      seq.tick(dt);
      t += dt;
    }
    return { t, steps };
  }

  it('goal, celebration, replay, back; the match is held only for the replay, and shut behind the wipe at both cuts', () => {
    const seq = new GoalSequence(STEPS);
    seq.goal();
    const seen: string[] = [];
    let wipeAtHold = NaN;
    run(seq, STEPS, () => {
      if (seen[seen.length - 1] !== seq.phase) seen.push(seq.phase);
      return false;
    }, () => (wipeAtHold = seq.wipe));
    expect(seen).toEqual(['goal', 'celebrate', 'replay', 'back']);
    expect(wipeAtHold).toBe(0);
    expect(seq.active).toBe(false);
    expect(seq.wipe).toBe(-1);
  });

  it('closes the wipe before the cut, however the celebration is paced', () => {
    const seq = new GoalSequence(STEPS);
    seq.goal();
    let before = -1;
    run(seq, STEPS, () => {
      if (seq.phase === 'celebrate') before = seq.wipe;
      return seq.holding;
    });
    expect(before).toBeGreaterThan(-0.25);
  });

  it('still shows the replay when the half ends in the celebration, or on the very step of the goal', () => {
    for (const left of [1, 20, 70]) {
      const seq = new GoalSequence(STEPS);
      seq.goal();
      let held = false;
      run(seq, left, () => false, () => (held = true));
      expect(held).toBe(true);
      expect(seq.active).toBe(false);
    }
    const same = new GoalSequence(STEPS);
    same.goal();
    expect(same.over()).toBe(true);
    expect(same.wipe).toBe(0);
  });

  it('skips to the kick-off at once, from the celebration and from the replay', () => {
    const a = new GoalSequence(STEPS);
    a.goal();
    run(a, STEPS, () => a.phase === 'celebrate');
    expect(a.skip()).toBe(true);
    expect(a.wipe).toBe(0);
    expect(a.pace(dt)).toBe(TIMING.flush);
    expect(a.over()).toBe(false); // no replay
    expect(a.phase).toBe('back');
    const b = new GoalSequence(STEPS);
    b.goal();
    run(b, STEPS, () => b.holding);
    expect(b.skip()).toBe(true);
    expect(b.holding).toBe(false);
    expect(b.skip()).toBe(false);
  });

  it('stands still while the game is paused', () => {
    const seq = new GoalSequence(STEPS);
    seq.goal();
    run(seq, STEPS, () => seq.holding);
    const at = [seq.t, seq.wipe];
    for (let i = 0; i < 600; i++) seq.tick(0);
    expect([seq.t, seq.wipe]).toEqual(at);
  });
});

describe('skipping', () => {
  it('a button held since the goal does not skip; a fresh press does', () => {
    const g = new SkipGate();
    g.press(0, BTN.shoot);
    expect(g.press(0, BTN.shoot)).toBe(false);
    expect(g.press(0, 0)).toBe(false);
    expect(g.press(0, BTN.shoot)).toBe(true);
    expect(g.press(0, BTN.shoot)).toBe(false);
    expect(g.press(0, BTN.shoot | BTN.pass)).toBe(true);
  });

  it('a controller seen for the first time with a button down has not pressed it', () => {
    expect(new SkipGate().press(1, BTN.pass)).toBe(false);
  });

  it('the press that skipped is kept from the match until it has been let go', () => {
    const g = new SkipGate();
    g.press(0, 0);
    g.press(0, BTN.pass);
    g.keep();
    expect(g.pass(0, BTN.pass)).toBe(0);
    expect(g.pass(0, BTN.pass | BTN.shoot)).toBe(BTN.shoot);
    expect(g.pass(0, 0)).toBe(0);
    expect(g.pass(0, BTN.pass)).toBe(BTN.pass);
    expect(g.pass(1, BTN.pass)).toBe(BTN.pass);
  });
});

describe('the caption', () => {
  it('says the minute the way football does', () => {
    const at = (minute: number, half: 1 | 2, added = false) => minuteText({ clock: { minute, second: 0 }, half, inAddedTime: added });
    expect(at(0, 1)).toBe("1'");
    expect(at(22, 1)).toBe("23'");
    expect(at(45, 1, true)).toBe("45+1'");
    expect(at(91, 2, true)).toBe("90+2'");
  });
});

describe('the match does not know', () => {
  it('a goal that was watched, replayed and skipped ends in the same match as one that ran straight through', () => {
    // the page holds the match by not stepping it: the same steps with the same inputs, so there is nothing to compare but the steps themselves
    const { match, seed } = goals[0]!;
    const again = new Match(HOME_TEST, AWAY_TEST, { seed, halfMinutes: 3, difficulty: 'normal', addedTime: true, computerSubs: true, humans: [{ team: 0 }], kickoffTeam: 0 });
    while (again.steps < match.steps) again.step([], [null]);
    expect(again.world.snapshot()).toEqual(match.world.snapshot());
  });
});
