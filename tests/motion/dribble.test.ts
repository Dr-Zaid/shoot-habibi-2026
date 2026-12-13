/**
 * Step 5 of Milestone 2: the dribble touch meets the foot.
 * The bars (docs/plans/m2-player-movement.md, step 5), measured on dribbles from the real simulation (traces.ts,
 * DRIBBLE_CASES: walk, jog and sprint, straight and curving, right- and left-footed):
 * - the touch rhythm runs on the gait clock: one push per stride, on a step of the strong foot;
 * - at the moment of each push, the pushing foot's contact point (the laces: the plan's instep point) is within 15 cm
 *   of the ball's centre, at every speed from 1 to 8.5 m/s. Read from the solver's output pose through the plan's
 *   definition (contactOffset), never from the solver's own targets;
 * - the simulation stays deterministic;
 * - the bars of steps 1 to 4 still hold on every dribble: slip, moonwalk, joint turn (25 degrees), lean caps, nothing
 *   through the grass; and ball-less traces are untouched (the solver is exactly what it was without the dribble view).
 */
import { describe, expect, it } from 'vitest';
import {
  INSTEP,
  Locomotion,
  contactOffset,
  makeDribbleView,
  makeKickView,
  makeSkeleton,
  rotateVec,
  stepLength,
} from '../../src/motion';
import { SIM } from '../../src/sim/config';
import {
  DRIBBLE_CASES,
  SPEED,
  TRACE_1,
  TRACE_2,
  TRACE_3,
  TRACE_4,
  TRACE_5,
  TRACE_6_JUMPS,
  TRACE_6_SMOOTH,
  dribbleCaseName,
  dribbleTrace,
  fillDribbleView,
  fillKickView,
  runTrace,
  type DribbleCase,
  type TraceStep,
} from './traces';
import { contacts, leanAt, maxJointTurn, recordMotion, strideLeans, strides, type MotionRecord } from './measure';

const skel = makeSkeleton(1.8);
const fmt = (v: number, d = 1) => v.toFixed(d);
const footOf = (c: DribbleCase) => (c.strongFoot === 'left' ? 0 : 1);

interface Run {
  c: DribbleCase;
  name: string;
  steps: TraceStep[];
  rec: MotionRecord;
  /** Trace step indices of the pushes. */
  pushes: number[];
}
const cache = new Map<string, Run>();
function run(c: DribbleCase): Run {
  const def = dribbleTrace(c);
  let r = cache.get(def.name);
  if (!r) {
    const steps = runTrace(def);
    const pushes: number[] = [];
    steps.forEach((s, i) => {
      if (s.pushed) pushes.push(i);
    });
    r = { c, name: def.name, steps, rec: recordMotion(def, steps, skel), pushes };
    cache.set(def.name, r);
  }
  return r;
}

const OFF = new Float64Array(3);
const P = new Float64Array(3);
/** Distance from the pushing foot's contact point to the ball's centre at trace step i (plan definition, from the drawn pose). */
function touchDistance(r: Run, i: number): number {
  const s = r.steps[i]!;
  const e = i + 1;
  const f = footOf(r.c);
  contactOffset(skel, INSTEP, f, OFF);
  rotateVec(P, 0, r.rec.footRot, e * 8 + f * 4, OFF[0]!, OFF[1]!, OFF[2]!);
  for (let k = 0; k < 3; k++) P[k] = P[k]! + r.rec.ankle[e * 6 + f * 3 + k]!;
  return Math.hypot(P[0]! - s.ballX, P[1]! - s.ballY, P[2]! - s.ballZ);
}

const group = (c: DribbleCase) => (c.speed <= SPEED.walk + 1 ? 'walk' : c.speed <= SPEED.jog ? 'jog' : 'sprint');
const WALK_JOG = DRIBBLE_CASES.filter((c) => c.speed <= SPEED.jog);
const SPRINT = DRIBBLE_CASES.filter((c) => c.speed > SPEED.jog);

describe('the touch rhythm is on the gait clock', () => {
  it('one push per stride, on the strong foot: its own phase is at the push phase, and it is in the air', () => {
    for (const c of DRIBBLE_CASES) {
      const r = run(c);
      const f = footOf(c);
      const settled = r.pushes.filter((i) => r.steps[i]!.segment === 'dribble');
      expect(settled.length, r.name).toBeGreaterThan(3);
      for (const i of settled) {
        const ph = r.rec.footPhase[(i + 1) * 2 + f]!;
        // the push step is the first whose strong-foot phase is past the push phase (one step of the clock at most)
        expect(ph, `${r.name} at ${i}`).toBeGreaterThanOrEqual(SIM.possession.pushPhase);
        expect(ph, `${r.name} at ${i}`).toBeLessThan(SIM.possession.pushPhase + 0.06);
        // the strong foot is swinging towards the ball, the other foot is down or also passing
        expect(r.rec.contact[(i + 1) * 2 + f], `${r.name} at ${i}`).toBe(0);
      }
      // exactly one push per turn of the clock: the gaps between pushes are one stride
      for (let k = 1; k < settled.length; k++) {
        const a = r.steps[settled[k - 1]!]!;
        const b = r.steps[settled[k]!]!;
        const turns = b.gaitPhase - a.gaitPhase;
        expect(Math.abs(turns - Math.round(turns)), `${r.name}: push ${k}`).toBeLessThan(0.06);
      }
    }
  });

  it('the push period is the stride: 2 x step length / speed, at steady speed (walk, jog, sprint)', () => {
    const rows: string[] = [];
    for (const c of [{ speed: SPEED.walk }, { speed: SPEED.jog }, { speed: SPEED.sprint }]) {
      const r = run(c);
      const settled = r.pushes.filter((i) => r.steps[i]!.segment === 'dribble');
      const period = (r.steps[settled[settled.length - 1]!]!.t - r.steps[settled[0]!]!.t) / (settled.length - 1);
      // his real speed: with the ball a full sprint is slower than without it (Round 7: 0.90 of his top at dribbling 75)
      const speed = r.steps[settled[settled.length - 1]!]!.speed;
      const stride = (2 * stepLength(speed)) / speed;
      rows.push(`${group(c)} ${fmt(speed)} m/s: ${fmt(period, 3)} s (stride ${fmt(stride, 3)} s)`);
      expect(Math.abs(period - stride) / stride, r.name).toBeLessThan(0.03);
    }
    console.log(`[step5] push period measured: ${rows.join('; ')}; before (own clock): 0.45 s at walk and jog, 0.30 s at sprint`);
  });

  it('the left foot pushes half a stride from the right foot, when he is left-footed', () => {
    const right = run({ speed: SPEED.jog });
    const left = run({ speed: SPEED.jog, strongFoot: 'left' });
    const at = (r: Run) => r.steps[r.pushes.filter((i) => r.steps[i]!.segment === 'dribble')[2]!]!.gaitPhase;
    const d = Math.abs(((at(left) - at(right) + 1.5) % 1) - 0.5);
    expect(Math.abs(d - 0.5) < 0.06 || d < 0.06).toBe(true);
    expect(Math.abs(at(left) - at(right)), 'the clock stands at a different place').toBeGreaterThan(0.3);
  });

  it("the solver's clock is the simulation's while he dribbles", () => {
    let worst = 0;
    for (const c of DRIBBLE_CASES) {
      const def = dribbleTrace(c);
      const { steps } = run(c);
      const loco = new Locomotion(skel);
      const kv = makeKickView();
      const dv = makeDribbleView();
      loco.reset(def.startX, def.startY, def.startHeading);
      for (const s of steps) {
        loco.setKick(fillKickView(s, kv));
        loco.setDribble(fillDribbleView(s, dv));
        loco.step(s.x, s.y, s.heading, s.speed);
        if (dv.lock && s.speed > 0.3) worst = Math.max(worst, Math.abs(loco.phaseError));
      }
    }
    console.log(`[step5] worst difference between the solver's gait clock and the simulation's while dribbling: ${worst.toExponential(2)} of a stride`);
    expect(worst).toBeLessThan(1e-6);
  });
});

describe('the strong foot meets the ball at each push', () => {
  it('walk and jog, straight and curving, right- and left-footed: the contact point is within 15 cm of the ball centre', () => {
    const lines = new Map<string, number>();
    let all = 0;
    for (const c of WALK_JOG) {
      const r = run(c);
      expect(r.pushes.length, r.name).toBeGreaterThan(5);
      for (const i of r.pushes) {
        const d = touchDistance(r, i);
        all = Math.max(all, d);
        const g = `${group(c)}${c.radius ? ' curving' : ''}`;
        lines.set(g, Math.max(lines.get(g) ?? 0, d));
        expect(d, `${r.name}: push at ${fmt(r.steps[i]!.t, 2)} s (${fmt(r.steps[i]!.speed)} m/s): ${fmt(d * 100)} cm from the ball's centre`).toBeLessThan(0.15);
      }
    }
    console.log(`[step5] worst push-foot distance (cm): ${[...lines].map(([g, d]) => `${g} ${fmt(d * 100, 1)}`).join('; ')}; all ${fmt(all * 100, 1)}`);
  });

  it('speed sweep, 1 to 8.5 m/s: the contact point is within 15 cm of the ball centre at every speed', () => {
    const rows: string[] = [];
    for (let v = 1; v <= 8.5; v += 0.5) {
      const r = run({ speed: v });
      let worst = 0;
      for (const i of r.pushes) worst = Math.max(worst, touchDistance(r, i));
      rows.push(`${fmt(v)} m/s ${fmt(worst * 100, 1)}`);
      expect(worst, r.name).toBeLessThan(0.15);
    }
    console.log(`[step5] worst push-foot distance by speed (cm): ${rows.join('; ')}`);
  });

  it('sprint dribbles, straight and curving (right- and left-footed): the contact point is within 15 cm of the ball centre', () => {
    let worst = 0;
    for (const c of SPRINT) {
      const r = run(c);
      expect(r.pushes.length, r.name).toBeGreaterThan(8);
      for (const i of r.pushes) {
        const d = touchDistance(r, i);
        worst = Math.max(worst, d);
        expect(d, `${r.name}: push at ${fmt(r.steps[i]!.t, 2)} s`).toBeLessThan(0.15);
      }
    }
    console.log(`[step5] worst sprint push-foot distance: ${fmt(worst * 100, 1)} cm`);
  });

  it('the ball stays with him as before: the mean distance is the gap and it is never further than 1.28 m at a sprint', () => {
    const r = run({ speed: SPEED.sprint, seconds: 6 });
    const d = r.steps.filter((s) => s.segment === 'dribble').map((s) => Math.hypot(s.ballX - s.x, s.ballY - s.y));
    const mean = d.reduce((a, b) => a + b, 0) / d.length;
    expect(Math.max(...d)).toBeLessThan(1.28);
    expect(Math.abs(mean - SIM.possession.gapSprint)).toBeLessThan(0.04);
  });
});

describe('everything from steps 1 to 4 still holds with the ball at his feet', () => {
  const every = [...DRIBBLE_CASES, ...[1.0, 2.0, 3.0, 5.5, 7.0].map((speed) => ({ speed }))];

  it('no joint turns more than 25 degrees between two steps, at any speed', () => {
    let worst = { deg: 0, joint: '', name: '' };
    for (const c of every) {
      const r = run(c);
      const m = maxJointTurn(r.rec);
      if (m.deg > worst.deg) worst = { deg: m.deg, joint: m.joint, name: r.name };
      expect(m.deg, `${r.name}: ${m.joint} at entry ${m.at} (${r.rec.segment[m.at]})`).toBeLessThanOrEqual(25);
    }
    console.log(`[step5] worst joint turn ${fmt(worst.deg, 2)} deg (${worst.joint}, ${worst.name})`);
  });

  it('planted feet slip less than 3 cm (the ankle to heel-off, the ball of the foot to toe-off)', () => {
    let ankle = 0;
    let ball = 0;
    for (const c of every) {
      const r = run(c);
      for (const k of contacts(r.rec)) {
        ankle = Math.max(ankle, k.slip);
        ball = Math.max(ball, k.ballSlip);
        expect(k.slip, `${r.name}: ankle, foot ${k.foot} planted ${k.from}..${k.to}`).toBeLessThan(0.03);
        expect(k.ballSlip, `${r.name}: ball of foot, foot ${k.foot} planted ${k.from}..${k.to}`).toBeLessThan(0.03);
      }
    }
    console.log(`[step5] worst slip: ankle ${fmt(ankle * 100, 2)} cm, ball of foot ${fmt(ball * 100, 2)} cm`);
  });

  it('no moonwalking: the footprints add up to the pelvis within 5 percent', () => {
    let worst = 0;
    let count = 0;
    for (const c of every) {
      const r = run(c);
      for (const s of strides(r.rec)) {
        count++;
        worst = Math.max(worst, s.error);
        expect(s.error, `${r.name}: stride ${s.from}..${s.to} at ${fmt(s.speed)} m/s`).toBeLessThan(0.05);
        expect(s.errorAtSteps, `${r.name}: stride ${s.from}..${s.to} (read at the landing steps)`).toBeLessThan(0.05);
      }
    }
    expect(count).toBeGreaterThan(20);
    console.log(`[step5] worst moonwalk ${fmt(worst * 100, 2)} % over ${count} strides`);
  });

  it('the lean caps hold (25 degrees over a stride, 30 at any step), and nothing goes through the grass', () => {
    let stride = 0;
    let step = 0;
    let minToe = Infinity;
    for (const c of every) {
      const r = run(c);
      for (const l of strideLeans(r.rec)) {
        stride = Math.max(stride, l.deg);
        expect(l.deg, `${r.name}: stride ${l.from}..${l.to}`).toBeLessThanOrEqual(25);
      }
      for (let e = 0; e < r.rec.n; e++) {
        const d = leanAt(r.rec, e).deg;
        step = Math.max(step, d);
        expect(d, `${r.name}: entry ${e}`).toBeLessThanOrEqual(30);
        for (let f = 0; f < 2; f++) minToe = Math.min(minToe, r.rec.toeZ[e * 2 + f]!);
      }
    }
    console.log(`[step5] most lean: stride ${fmt(stride)} deg, step ${fmt(step)} deg; lowest toe ${fmt(minToe * 100, 2)} cm`);
    expect(minToe).toBeGreaterThan(-0.005);
  });

  it('without the ball nothing changes: the poses are exactly what the solver gives without the dribble view', () => {
    // (traces 1 and 6 run through the ball on the centre spot and pick it up on the run: up to that step the poses must match)
    let untouched = 0;
    for (const def of [TRACE_1, TRACE_2, TRACE_3, TRACE_4, TRACE_5, TRACE_6_SMOOTH, TRACE_6_JUMPS]) {
      const steps = runTrace(def);
      const first = steps.findIndex((s) => s.holdSteps > 0);
      const upTo = first < 0 ? steps.length : first;
      if (first < 0) untouched++;
      const a = recordMotion(def, steps, skel, true);
      const b = recordMotion(def, steps, skel, false);
      const n = 19 * 4 * (upTo + 1);
      expect(Array.from(a.local.subarray(0, n)), def.name).toEqual(Array.from(b.local.subarray(0, n)));
      expect(Array.from(a.rootPos.subarray(0, 3 * (upTo + 1))), def.name).toEqual(Array.from(b.rootPos.subarray(0, 3 * (upTo + 1))));
      expect(steps.slice(0, upTo).some((s) => s.pushed), def.name).toBe(false);
    }
    expect(untouched).toBeGreaterThanOrEqual(4);
  });

  it('the touch does not run on a held kick button or a lost ball: it fades, and nothing jumps', () => {
    // he dribbles at a jog, holds Pass for a second (the touch fades out, the backswing begins), lets go
    const base = dribbleTrace({ speed: SPEED.jog, seconds: 2 });
    const def = {
      ...base,
      name: 'dribble then pass',
      segments: [
        ...base.segments.slice(0, 3),
        { name: 'hold', seconds: 0.5, input: () => ({ ...base.segments[2]!.input(0, 0), pass: true }) },
        { name: 'let go', seconds: SIM.dt, input: () => base.segments[2]!.input(0, 0) },
        { name: 'after', seconds: 1.5, input: () => base.segments[2]!.input(0, 0) },
        { name: 'stop', seconds: 2, input: () => base.segments[3]!.input(0, 0) },
      ],
    };
    const steps = runTrace(def);
    const rec = recordMotion(def, steps, skel);
    expect(maxJointTurn(rec).deg).toBeLessThanOrEqual(25);
    for (const k of contacts(rec)) expect(k.slip).toBeLessThan(0.03);
    // no push while the button is held or a kick waits
    for (const s of steps) if (s.segment === 'hold' || s.segment === 'let go') expect(s.pushed).toBe(false);
  });
});

describe('determinism', () => {
  it('the same dribble gives exactly the same pushes, ball and poses twice', () => {
    for (const c of [{ speed: SPEED.jog, radius: 7 }, { speed: SPEED.sprint }]) {
      const def = dribbleTrace(c);
      const a = runTrace(def);
      const b = runTrace(def);
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      const ra = recordMotion(def, a, skel);
      const rb = recordMotion(def, b, skel);
      expect(Array.from(ra.local)).toEqual(Array.from(rb.local));
    }
  });
});
