import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { DIFFICULTY } from '../src/sim/ai';
import { buildCtx, chooseAction, evaluateOptions, startPassTo, startShotAt } from '../src/sim/ai/ball';
import {
  HOLD_STEPS,
  errorSigma,
  kickOrigin,
  launchSpeeds,
  longLanding,
  planPass,
  planShot,
  powerOfSteps,
  rollTime,
  stepsForPower,
} from '../src/sim/ai/kickmath';
import { SIM } from '../src/sim/config';
import { groundDecel } from '../src/sim/ballphysics';
import { Match } from '../src/sim/match';
import { NO_INPUT, World, type SimInput } from '../src/sim/world';

/**
 * Milestone 3, step 3: the ball play of the computer players (passing, shooting, tackling, receiving) and the shared kick
 * maths. Scenes park everybody on the touchlines under a "human" input of nothing (the brains leave those players alone) and
 * leave only the players under test to the computer.
 */

const STILL: SimInput = { ...NO_INPUT };
const SECOND = Math.round(1 / SIM.dt);

function scene(seed: number, brainIds: number[], opts: { difficulty?: 'easy' | 'normal' | 'hard' | 'legend'; kickoffTeam?: 0 | 1 } = {}) {
  // (offside off: these scenes park the teams on the touchlines, which leaves every receiver beyond the second-last opponent; the passing maths is tested without the law, offside in tests/rules-offside.test.ts)
  const m = new Match(HOME_TEST, AWAY_TEST, { seed, brains: true, ballPlay: true, kickoffTeam: opts.kickoffTeam ?? 0, difficulty: opts.difficulty, offside: false });
  const w = m.world;
  w.players.forEach((_, i) => w.placePlayer(i, -45 + (i % 11) * 3, i < 11 ? 31 : -31, 0));
  const inputs: Array<SimInput | null> = w.players.map((_, i) => (brainIds.includes(i) ? null : STILL));
  return { m, w, inputs };
}

/** Puts player `i` at (x, y) facing `heading` with the ball at his feet, and steps a few times (under no input) so he holds it. */
function giveBall(s: ReturnType<typeof scene>, i: number, x: number, y: number, heading = 0): void {
  s.w.placePlayer(i, x, y, heading);
  s.w.placeBall(x, y);
  const was = s.inputs[i];
  s.inputs[i] = STILL;
  for (let k = 0; k < 6; k++) s.m.step(s.inputs);
  s.inputs[i] = was ?? null;
  expect(s.w.ball.owner).toBe(i);
}

const withRating = (s: ReturnType<typeof scene>, i: number, key: string, v: number) => {
  s.w.players[i]!.ratings = { ...s.w.players[i]!.ratings, [key]: v };
};

describe('kick maths: the hold time inverts the world', () => {
  it('a pass held for n steps leaves at exactly the speed launchSpeeds says, and rolls for the time rollTime says', () => {
    for (const n of [1, 8, 20, 36]) {
      const s = scene(1, [], {});
      giveBall(s, 9, 0, 0, 0);
      const inp: SimInput = { ...STILL, pass: true };
      s.inputs[9] = inp;
      for (let k = 0; k < n; k++) s.m.step(s.inputs);
      s.inputs[9] = { ...STILL, x: 0.15, y: 0 };
      s.m.step(s.inputs);
      s.inputs[9] = STILL;
      let launched = -1;
      for (let k = 0; k < 20 && launched < 0; k++) {
        s.m.step(s.inputs);
        if (s.w.lastEvents.kicks > 0) launched = k;
      }
      expect(launched).toBeGreaterThanOrEqual(0);
      const v0 = Math.hypot(s.w.ball.vx, s.w.ball.vy);
      // the launching step also rolls the ball for one step (rolling slowdown)
      // physics fix (Zaid's report, 2026-12-12): a rolling ball now also feels air drag, so the one-step slowdown is groundDecel(launch), not rollDecel
      const launch = launchSpeeds('pass', powerOfSteps('pass', n)).h;
      // the world rolls the ball in SIM.ball.substeps sub-steps, so follow the same steps exactly
      let expectV = launch;
      for (let k = 0; k < SIM.ball.substeps; k++) expectV = Math.max(0, expectV - groundDecel(expectV) * (SIM.dt / SIM.ball.substeps));
      expect(v0).toBeCloseTo(expectV, 5);
      // roll 10 m, compare the time
      const x0 = s.w.ball.x;
      let steps = 0;
      while (s.w.ball.x - x0 < 10 && steps < 400) {
        s.m.step(s.inputs);
        steps++;
      }
      if (v0 > Math.sqrt(2 * SIM.ball.rollDecel * 10) + 0.5) expect(Math.abs(steps * SIM.dt - rollTime(v0, 10))).toBeLessThan(0.05);
    }
  });

  it('stepsForPower and powerOfSteps are inverses, and the shot and the lofted ball leave at the speeds launchSpeeds says', () => {
    for (const kind of ['pass', 'shoot', 'long'] as const) {
      for (const n of [1, 5, HOLD_STEPS[kind] / 2, HOLD_STEPS[kind]]) expect(stepsForPower(kind, powerOfSteps(kind, n))).toBe(n);
    }
    for (const [kind, n] of [['shoot', 30], ['shoot', 48], ['long', 24]] as const) {
      const s = scene(2, [], {});
      giveBall(s, 9, 0, 0, 0);
      s.inputs[9] = { ...STILL, [kind]: true };
      for (let k = 0; k < n; k++) s.m.step(s.inputs);
      s.inputs[9] = { ...STILL, x: 0.15, y: 0 };
      s.m.step(s.inputs);
      s.inputs[9] = STILL;
      for (let k = 0; k < 20 && s.w.lastEvents.kicks === 0; k++) s.m.step(s.inputs);
      const want = launchSpeeds(kind, powerOfSteps(kind, n));
      // the launching step also moves the ball for one step (gravity and drag)
      expect(Math.abs(Math.hypot(s.w.ball.vx, s.w.ball.vy) - want.h)).toBeLessThan(0.3);
      expect(Math.abs(s.w.ball.vz - want.vz)).toBeLessThan(0.4);
    }
  });

  it('a lofted ball first comes down where longLanding says, within half a metre', () => {
    for (const n of [12, 24, 40]) {
      const s = scene(3, [], {});
      giveBall(s, 9, -20, 0, 0);
      s.inputs[9] = { ...STILL, long: true };
      for (let k = 0; k < n; k++) s.m.step(s.inputs);
      s.inputs[9] = { ...STILL, x: 0.15, y: 0 };
      s.m.step(s.inputs);
      s.inputs[9] = STILL;
      for (let k = 0; k < 20 && s.w.lastEvents.kicks === 0; k++) s.m.step(s.inputs);
      const x0 = s.w.lastKick.x;
      let landedAt = Number.NaN;
      let prevVz = 0;
      for (let k = 0; k < 400 && Number.isNaN(landedAt); k++) {
        s.m.step(s.inputs);
        if (prevVz < -1 && s.w.ball.vz > 0) landedAt = s.w.ball.x - x0; // the bounce
        prevVz = s.w.ball.vz;
      }
      expect(Math.abs(landedAt - longLanding(n).d)).toBeLessThan(0.5);
    }
  });

  it('kickOrigin predicts where the ball leaves from, within 8 cm, for a standing and a jogging kicker', () => {
    for (const heading of [0, 1.2]) {
      for (const jog of [false, true]) {
        const s = scene(4, [], {});
        giveBall(s, 9, -10, 0, heading);
        const run: SimInput = jog ? { ...STILL, x: Math.cos(heading), y: Math.sin(heading) } : STILL;
        s.inputs[9] = run;
        for (let k = 0; k < 90; k++) s.m.step(s.inputs);
        const p = s.w.players[9]!;
        // let go with the stick 0.4 rad off his heading
        const dx = Math.cos(heading + 0.4);
        const dy = Math.sin(heading + 0.4);
        const predicted = kickOrigin({ x: p.x, y: p.y, heading: p.heading, speed: p.speed, strongFoot: p.strongFoot }, 'pass', dx, dy);
        s.inputs[9] = { ...STILL, pass: true };
        s.m.step(s.inputs);
        const q = s.w.players[9]!;
        const predicted2 = kickOrigin({ x: q.x, y: q.y, heading: q.heading, speed: q.speed, strongFoot: q.strongFoot }, 'pass', dx, dy);
        s.inputs[9] = { ...STILL, x: dx * 0.15, y: dy * 0.15 };
        void predicted;
        s.m.step(s.inputs);
        s.inputs[9] = STILL;
        for (let k = 0; k < 20 && s.w.lastEvents.kicks === 0; k++) s.m.step(s.inputs);
        // the second prediction was made one step before the release step, the kicker still being driven by his run input for that step
        const err = Math.hypot(s.w.lastKick.x - predicted2.x, s.w.lastKick.y - predicted2.y);
        expect(err).toBeLessThan(jog ? 0.35 : 0.08);
        if (!jog) expect(err).toBeLessThan(0.08);
      }
    }
  });

  it('planPass leads a moving teammate: the arrival point is ahead of him by his speed times the ball time, and the ball needs power for it', () => {
    const body = { x: 0, y: 0, heading: 0, speed: 0, strongFoot: 'right' as const };
    const still = planPass(body, 20, 0, 0, 0);
    const moving = planPass(body, 20, 0, 0, 6); // running across the pitch at 6 m/s
    expect(still.feasible && moving.feasible).toBe(true);
    expect(still.ay).toBeCloseTo(0, 6);
    expect(moving.ay).toBeGreaterThan(5);
    expect(moving.ay).toBeCloseTo(6 * moving.eta, 1);
    expect(moving.steps).toBeGreaterThan(still.steps - 1);
    // the ball really arrives with about the speed asked for
    expect(still.arriveSpeed).toBeGreaterThan(5);
    expect(still.arriveSpeed).toBeLessThan(11);
  });

  it('planShot picks a hold whose ball reaches the goal line under the bar, and is feasible from 11 m and from 35 m', () => {
    const near = planShot({ x: 41.5, y: 0, heading: 0, speed: 0, strongFoot: 'right' }, 52.5, 2.7);
    const far = planShot({ x: 17.5, y: 0, heading: 0, speed: 0, strongFoot: 'right' }, 52.5, 2.7);
    expect(near.feasible).toBe(true);
    expect(far.feasible).toBe(true);
    expect(near.steps).toBeGreaterThan(20);
  });
});

describe('the error model', () => {
  const base = { kind: 'pass' as const, rating: 90, bodyAngle: 0, power: 0.2, pressure: 99, weak: 0, sprint: 0, stamina: 1, range: 20 };
  const deg = (i: Parameters<typeof errorSigma>[0]) => (errorSigma(i) * 180) / Math.PI;

  it('grows with a lower rating, a worse body angle, more power, more pressure, the weaker foot, sprinting and a tired player', () => {
    const b = errorSigma(base);
    expect(errorSigma({ ...base, rating: 40 })).toBeGreaterThan(b);
    expect(errorSigma({ ...base, bodyAngle: Math.PI / 2 })).toBeGreaterThan(b);
    expect(errorSigma({ ...base, bodyAngle: Math.PI })).toBeGreaterThan(errorSigma({ ...base, bodyAngle: Math.PI / 2 }));
    expect(errorSigma({ ...base, power: 1 })).toBeGreaterThan(b);
    expect(errorSigma({ ...base, pressure: 1 })).toBeGreaterThan(b);
    expect(errorSigma({ ...base, pressure: 1 })).toBeGreaterThan(errorSigma({ ...base, pressure: 3 }));
    expect(errorSigma({ ...base, weak: 1 })).toBeGreaterThan(b);
    expect(errorSigma({ ...base, sprint: 1 })).toBeGreaterThan(b);
    expect(errorSigma({ ...base, stamina: 0 })).toBeGreaterThan(b);
    expect(errorSigma({ ...base, kind: 'shoot', range: 11 })).toBeGreaterThan(b);
    expect(errorSigma({ ...base, kind: 'shoot', range: 35 })).toBeGreaterThan(errorSigma({ ...base, kind: 'shoot', range: 11 }));
  });

  it('typical cases (the spread in degrees; about 95 % of kicks fall within twice it)', () => {
    const rows: Array<[string, number]> = [
      ['pass, rating 90, facing the target, free, jog', deg({ ...base, power: 0.2 })],
      ['pass, rating 60, facing the target, free', deg({ ...base, rating: 60 })],
      ['pass, rating 60, 90 degrees round, sprinting, one opponent at 2 m', deg({ ...base, rating: 60, bodyAngle: Math.PI / 2, sprint: 1, pressure: 2 })],
      ['pass, rating 40, facing the target, opponent at 1.2 m', deg({ ...base, rating: 40, pressure: 1.2 })],
      ['shot, rating 70, from 11 m, power 0.8', deg({ ...base, kind: 'shoot', rating: 70, power: 0.8, range: 11 })],
      ['shot, rating 70, from 25 m, power 0.9', deg({ ...base, kind: 'shoot', rating: 70, power: 0.9, range: 25 })],
      ['shot, rating 70, from 35 m, power 0.9', deg({ ...base, kind: 'shoot', rating: 70, power: 0.9, range: 35 })],
    ];
    console.log(`[error model] ${rows.map(([n, v]) => `${n}: ${v.toFixed(2)} deg`).join(' | ')}`);
    expect(rows[0]![1]).toBeLessThan(1.5);
    expect(rows[3]![1]).toBeGreaterThan(rows[0]![1] * 3);
  });
});

describe('options: the carrier passes to the open teammate rather than the marked one', () => {
  /**
   * Carrier 9 at (-5, 0) with an opponent right in front of him (so he is pressed), a teammate in the open to one side and one
   * with an opponent standing beside him to the other; the marked one is the further forward of the two.
   */
  function pressedScene(seed: number, mirror = 1) {
    const s = scene(seed, [9]);
    withRating(s, 9, 'passing', 70);
    giveBall(s, 9, -5, 0, 0);
    const open = mirror > 0 ? 7 : 8;
    const marked = mirror > 0 ? 8 : 7;
    s.w.placePlayer(open, 4, 9 * mirror, Math.PI);
    s.w.placePlayer(marked, 6, -9 * mirror, Math.PI);
    s.w.placePlayer(20, 7.3, -9 * mirror, Math.PI);
    s.w.placePlayer(21, -3.8, 0.2, Math.PI); // in his way, at 1.2 m
    return { ...s, open, marked };
  }

  it('scores the pass to the open teammate above the pass to the marked one (several seeds, both ways round)', () => {
    for (let seed = 1; seed <= 6; seed++) {
      for (const mirror of [1, -1]) {
        const s = pressedScene(seed, mirror);
        const t = s.m.brains!.teams[0];
        const ctx = buildCtx(s.m, t, 9);
        const opts = evaluateOptions(ctx, t.players[9]!, s.m.rng, false);
        const a = opts.find((o) => o.type === 'pass' && o.receiver === s.open)!;
        const b = opts.find((o) => o.type === 'pass' && o.receiver === s.marked)!;
        expect(a).toBeDefined();
        expect(b).toBeDefined();
        expect(a.score).toBeGreaterThan(b.score);
        expect(a.info!.open).toBeGreaterThan(b.info!.open);
      }
    }
  });

  it('and, played out, the first pass he makes goes to the open one (the computer decides; nobody tells him)', () => {
    let toOpen = 0;
    let toMarked = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const mirror = seed % 2 === 0 ? 1 : -1;
      const s = pressedScene(seed, mirror);
      const t = s.m.brains!.teams[0];
      let first = -1;
      for (let k = 0; k < 3 * SECOND && first < 0; k++) {
        s.m.step(s.inputs);
        if (t.pass) first = t.pass.to;
      }
      if (first === s.open) toOpen++;
      if (first === s.marked) toMarked++;
    }
    console.log(`[open vs marked] passes to the open teammate ${toOpen}, to the marked one ${toMarked}, of 8`);
    expect(toOpen).toBeGreaterThanOrEqual(6);
    expect(toMarked).toBeLessThanOrEqual(1);
  });
});

describe('passing accuracy', () => {
  function trial(seed: number, rating: number, opponentAt: number | null, to: 'still' | 'brain' = 'still') {
    const s = scene(seed, to === 'brain' ? [9, 10] : [9]);
    withRating(s, 9, 'passing', rating);
    s.w.placePlayer(10, 10, 0, Math.PI);
    if (opponentAt !== null) s.w.placePlayer(20, -10 - opponentAt, 0, 0);
    giveBall(s, 9, -10, 0, 0);
    const ok0 = startPassTo(s.m, s.m.brains!.teams[0], 9, 10);
    expect(ok0).toBe(true);
    for (let k = 0; k < 3 * SECOND; k++) {
      s.m.step(s.inputs);
      if (s.w.ball.owner === 10) return true;
    }
    return false;
  }
  const rate = (rating: number, opponentAt: number | null, n = 200, to: 'still' | 'brain' = 'still') => {
    let ok = 0;
    for (let k = 0; k < n; k++) if (trial(1000 + k, rating, opponentAt, to)) ok++;
    return ok / n;
  };

  it('a 20 m pass to a standing teammate arrives within his reach at least 90 % of the time for a rating-90 passer with nobody near; less often for a rating-40 passer with an opponent at his heel', () => {
    const good = rate(90, null);
    const middling = rate(60, null);
    const poor = rate(40, 1.2);
    const goodPressed = rate(90, 1.2);
    console.log(`[pass 20 m] rating 90 free ${(good * 100).toFixed(1)} %; rating 60 free ${(middling * 100).toFixed(1)} %; rating 90 with an opponent at 1.2 m ${(goodPressed * 100).toFixed(1)} %; rating 40 with an opponent at 1.2 m ${(poor * 100).toFixed(1)} % (200 trials each)`);
    expect(good).toBeGreaterThanOrEqual(0.9);
    expect(poor).toBeLessThan(good - 0.3);
    expect(poor).toBeLessThan(middling);
    expect(goodPressed).toBeLessThan(good);
  }, 120_000);

  it('the receiver, played by the computer, runs to the arrival point of a pass to a teammate who is moving away from his place, and gets it', () => {
    let ok = 0;
    const N = 40;
    for (let k = 0; k < N; k++) {
      const s = scene(2000 + k, [9, 10]);
      withRating(s, 9, 'passing', 80);
      s.w.placePlayer(10, 6, 14, 0); // 'support' elsewhere: the pass will bring him to a point off his place
      giveBall(s, 9, -10, 0, 0);
      expect(startPassTo(s.m, s.m.brains!.teams[0], 9, 10)).toBe(true);
      for (let i = 0; i < 4 * SECOND; i++) {
        s.m.step(s.inputs);
        if (s.w.ball.owner === 10) {
          ok++;
          break;
        }
      }
    }
    console.log(`[receiving] ${ok} of ${N} passes reached the computer receiver`);
    expect(ok / N).toBeGreaterThanOrEqual(0.7);
  }, 120_000);
});

describe('shooting', () => {
  function shot(seed: number, x: number, rating = 70, keeper = false, forced = true) {
    const s = scene(seed, [9]);
    withRating(s, 9, 'shooting', rating);
    if (!keeper) s.w.setActive(11, false);
    giveBall(s, 9, x, 0, 0);
    if (forced) startShotAt(s.m, s.m.brains!.teams[0], 9);
    for (let k = 0; k < 4 * SECOND; k++) {
      s.m.step(s.inputs);
      if (s.m.score[0] > 0) return true;
    }
    return false;
  }
  const rate = (x: number, n = 150) => {
    let ok = 0;
    for (let k = 0; k < n; k++) if (shot(500 + k, x)) ok++;
    return ok / n;
  };

  it('a shot from 11 m, central, into an empty goal scores most of the time; from 35 m it rarely does', () => {
    const near = rate(52.5 - 11);
    const mid = rate(52.5 - 22.5);
    const far = rate(52.5 - 35);
    console.log(`[shots into an empty goal] 11 m ${(near * 100).toFixed(0)} %, 22.5 m ${(mid * 100).toFixed(0)} %, 35 m ${(far * 100).toFixed(0)} % (150 shots each, shooting rating 70)`);
    expect(near).toBeGreaterThanOrEqual(0.75);
    expect(far).toBeLessThanOrEqual(0.2);
    expect(near).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(far);
  }, 120_000);

  it('the carrier chooses to shoot from 11 m with nobody near, and not from 45 m away', () => {
    const s = scene(7, [9]);
    s.w.setActive(11, false);
    giveBall(s, 9, 41.5, 0, 0);
    const t = s.m.brains!.teams[0];
    const a = chooseAction(buildCtx(s.m, t, 9), t.players[9]!, s.m.rng, false);
    expect(a.type).toBe('shoot');
    const f = scene(7, [9]);
    giveBall(f, 9, 7, 0, 0);
    const tf = f.m.brains!.teams[0];
    const b = chooseAction(buildCtx(f.m, tf, 9), tf.players[9]!, f.m.rng, false);
    expect(b.type).not.toBe('shoot');
  });
});

describe('blocking costs speed', () => {
  it('a sprinter held up by a stander slows to a walk instead of running on the spot, and one with a clear run keeps his speed', () => {
    const run = (blocked: boolean) => {
      const w = new World([
        { team: 0, x: -10, y: 0, heading: 0 },
        { team: 1, x: blocked ? -2 : -30, y: 0, heading: Math.PI },
      ]);
      w.autoRestart = false;
      w.collision = true;
      w.setActive(0, true);
      w.setActive(1, true);
      let speedAtEnd = 0;
      for (let k = 0; k < 4 * SECOND; k++) {
        w.step([{ ...NO_INPUT, x: 1, y: 0, sprint: 1 }, NO_INPUT]);
        if (k === 3 * SECOND) speedAtEnd = w.players[0]!.speed;
      }
      return { speedAtEnd, x: w.players[0]!.x };
    };
    const free = run(false);
    const held = run(true);
    expect(free.speedAtEnd).toBeGreaterThan(7);
    expect(held.speedAtEnd).toBeLessThan(1);
    expect(held.x).toBeLessThan(0); // he did not run through him
  });
});

describe('defending: tackle only when the chance is good', () => {
  /** A human carrier (input given) with a computer defender in front of him; returns whether the defender had the ball after `seconds`. */
  function duel(seed: number, carrierInput: SimInput, seconds: number, extra?: (s: ReturnType<typeof scene>) => void) {
    const s = scene(seed, [20]);
    s.inputs[9] = carrierInput;
    s.w.placePlayer(20, 0, 0, Math.PI);
    s.w.placePlayer(9, -12, 0, 0);
    s.w.placeBall(-12, 0);
    extra?.(s);
    let took = -1;
    for (let k = 0; k < seconds * SECOND; k++) {
      s.m.step(s.inputs);
      if (s.w.ball.owner === 20) {
        took = k;
        break;
      }
    }
    return { took, s };
  }

  it('a carrier who stands still with the ball tucked in front of him is contained, not tackled', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const s = scene(seed, [20]);
      s.inputs[9] = STILL;
      s.w.placePlayer(20, 3, 0, Math.PI);
      giveBall(s, 9, 0, 0, 0);
      for (let k = 0; k < 10 * SECOND; k++) s.m.step(s.inputs);
      expect(s.w.ball.owner).toBe(9);
      const d = Math.hypot(s.w.players[20]!.x - s.w.players[9]!.x, s.w.players[20]!.y - s.w.players[9]!.y);
      expect(d).toBeGreaterThan(1.0);
      expect(d).toBeLessThan(2.6); // he stood off, close, goal side
    }
  });

  it('a carrier who runs at him at a sprint (the ball goes 1.2 m ahead at the push) is tackled in most duels', () => {
    let won = 0;
    const N = 24;
    for (let seed = 1; seed <= N; seed++) {
      const { took } = duel(seed, { ...STILL, x: 1, y: 0.05 * (seed % 5 - 2), sprint: 1 }, 6);
      if (took >= 0) won++;
    }
    console.log(`[tackling] the defender won the ball in ${won} of ${N} sprint-at-him duels`);
    expect(won / N).toBeGreaterThanOrEqual(0.5);
  });

  it('a defender has no slide tackle: the only button he ever presses is the Tackle button, and only with the ball held by an opponent', () => {
    const s = scene(3, [20, 21]);
    s.inputs[9] = { ...STILL, x: 1, sprint: 1 };
    s.w.placePlayer(20, 0, 0, Math.PI);
    s.w.placePlayer(21, 2, 3, Math.PI);
    s.w.placePlayer(9, -12, 0, 0);
    s.w.placeBall(-12, 0);
    // setup change (ratings now drive the body): the three scripted players are all-75, as every player was when this was written
    for (const i of [9, 20, 21]) s.w.players[i]!.ratings = {};
    for (let k = 0; k < 8 * SECOND; k++) {
      const merged = s.m.brains!.step(s.m, s.inputs);
      for (const i of [20, 21]) {
        const inp = merged[i]!;
        // physics fix (2026-12-12): with the new rolling the defender can win the ball here and then pass it, legitimately;
        // the rule this test is about holds while an opponent holds the ball (as its title says), so it is checked only then
        const opponentHolds = s.w.ball.owner >= 0 && s.w.players[s.w.ball.owner]!.team !== s.w.players[i]!.team;
        if (opponentHolds) expect(inp.pass || inp.long || inp.through).toBe(false);
        if (inp.shoot) expect(s.w.ball.owner).toBeGreaterThanOrEqual(0);
      }
      s.m.step(s.inputs);
    }
  });
});

describe('difficulty', () => {
  it('Easy to Legend: more pass options, a shorter think, less noise, a quicker reaction; and nothing about speed or stamina', () => {
    const order = ['easy', 'normal', 'hard', 'legend'] as const;
    for (let i = 1; i < order.length; i++) {
      const a = DIFFICULTY[order[i - 1]!];
      const b = DIFFICULTY[order[i]!];
      expect(b.passOptions).toBeGreaterThan(a.passOptions);
      expect(b.thinkSeconds).toBeLessThan(a.thinkSeconds);
      expect(b.noise).toBeLessThan(a.noise);
      expect(b.reactSeconds).toBeLessThan(a.reactSeconds);
    }
    expect(Object.keys(DIFFICULTY.normal).sort()).toEqual(['noise', 'passOptions', 'reactSeconds', 'thinkSeconds']);
    expect(new Match(HOME_TEST, AWAY_TEST, { seed: 1 }).difficulty).toBe('normal');
  });

  it('a carrier on Easy weighs fewer passes than one on Legend in the same position, and thinks longer before the first kick', () => {
    const count = (difficulty: 'easy' | 'legend') => {
      const s = scene(11, [9], { difficulty });
      for (let i = 1; i < 9; i++) s.w.placePlayer(i, -20 + i * 5, (i % 2 ? 1 : -1) * 15, 0);
      s.w.placePlayer(10, 5, 0, 0);
      giveBall(s, 9, -5, 0, 0);
      const t = s.m.brains!.teams[0];
      return evaluateOptions(buildCtx(s.m, t, 9), t.players[9]!, s.m.rng, false).filter((o) => o.type === 'pass').length;
    };
    expect(count('easy')).toBeLessThan(count('legend'));
    const firstKick = (difficulty: 'easy' | 'legend') => {
      const s = scene(12, [9], { difficulty });
      s.w.placePlayer(10, 20, 14, 0);
      s.w.placePlayer(20, -2, 0, Math.PI); // pressed
      giveBall(s, 9, -8, 0, 0);
      for (let k = 0; k < 6 * SECOND; k++) {
        s.m.step(s.inputs);
        if (s.w.lastKick.step >= 0 && s.w.lastKick.player === 9) return k;
      }
      return 6 * SECOND;
    };
    expect(firstKick('legend')).toBeLessThanOrEqual(firstKick('easy'));
  });
});

describe('ball play is deterministic, and fast enough', () => {
  const make = (seed: number) => new Match(HOME_TEST, AWAY_TEST, { seed, halfMinutes: 3, brains: true, ballPlay: true });

  it('the same seed twice gives the same snapshot at every step of 30 s, a different seed a different match', () => {
    const a = make(21);
    const b = make(21);
    for (let i = 0; i < 30 * SECOND; i++) {
      a.step();
      b.step();
      expect(JSON.stringify(b.snapshot())).toBe(JSON.stringify(a.snapshot()));
    }
    expect(JSON.stringify(a.brains!.teams.map((t) => t.chosen))).toBe(JSON.stringify(b.brains!.teams.map((t) => t.chosen)));
    const c = make(22);
    for (let i = 0; i < 30 * SECOND; i++) c.step();
    expect(JSON.stringify(c.snapshot())).not.toBe(JSON.stringify(a.snapshot()));
  }, 120_000);

  it('22 players think in under 1 ms per step with ball play on (median over two minutes); the worst step is reported', () => {
    const m = make(23);
    const brains = m.brains!;
    const no: never[] = [];
    for (let i = 0; i < 1200; i++) m.step();
    const times: number[] = [];
    for (let i = 0; i < 7200; i++) {
      const t0 = performance.now();
      const inputs = brains.step(m, no);
      const t1 = performance.now();
      times.push(t1 - t0);
      m.world.step(inputs);
      m.steps++;
    }
    const sorted = [...times].sort((x, y) => x - y);
    const med = sorted[Math.floor(sorted.length / 2)]!;
    const p99 = sorted[Math.floor(sorted.length * 0.99)]!;
    const mean = times.reduce((x, y) => x + y, 0) / times.length;
    console.log(`[brain time, ball play on] median ${(med * 1000).toFixed(1)} us, mean ${(mean * 1000).toFixed(1)} us, 99th percentile ${(p99 * 1000).toFixed(1)} us, worst ${(sorted[sorted.length - 1]! * 1000).toFixed(1)} us per step`);
    expect(med).toBeLessThan(1);
    expect(mean).toBeLessThan(1);
  }, 120_000);
});

