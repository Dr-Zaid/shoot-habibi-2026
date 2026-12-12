/**
 * Step 7a of Milestone 2: the bars at every height. Players will be 1.65 m to 1.95 m tall, so the movement bars of
 * steps 2 to 5 are run again with a skeleton AND a simulation player of 1.65, 1.80 and 1.95 m:
 * - kick contact point within 10 cm of the ball at the release step (traces 7 and 8);
 * - dribble push foot within 15 cm of the ball at each push (the dribble cases, walk to full sprint);
 * - planted-foot slip under 3 cm, no moonwalking (under 5 percent), no joint turn over 25 degrees, lean caps (25
 *   degrees over a stride, 30 at any step), standing lean under 1 degree, a sprint pelvis of at least 0.93 of standing.
 * The simulation's height (`Player.height`) scales its kick spot and its touch rhythm (see `heightScale` in
 * src/sim/world.ts); the traces pair it with the skeleton's height. The worst value of each bar at each height is printed.
 */
import { describe, expect, it } from 'vitest';
import { INSTEP, SIDE_FOOT, contactOffset, makeSkeleton, rotateVec, type KickStyle, type Skeleton } from '../../src/motion';
import type { KickKind } from '../../src/sim/world';
import {
  DRIBBLE_CASES,
  TRACE_1,
  TRACE_2,
  TRACE_3,
  TRACE_4,
  TRACE_4_TIGHT,
  TRACE_5,
  TRACE_6_JUMPS,
  TRACE_6_SMOOTH,
  TRACE_7_CASES,
  TRACE_8_CASES,
  dribbleTrace,
  kickTrace,
  runTrace,
  type TraceDef,
  type TraceStep,
} from './traces';
import { contacts, leanAt, maxJointTurn, recordMotion, standingEntries, strideLeans, strides, type MotionRecord } from './measure';

export const HEIGHTS = [1.65, 1.7, 1.8, 1.9, 1.95];
const fmt = (v: number, d = 2) => v.toFixed(d);

interface Run {
  def: TraceDef;
  steps: TraceStep[];
  rec: MotionRecord;
}
const cache = new Map<string, Run>();
/** Run a trace with a simulation player and a skeleton of the same height. */
function run(base: TraceDef, height: number, skel: Skeleton): Run {
  const key = `${base.name}@${height}`;
  let r = cache.get(key);
  if (!r) {
    const def: TraceDef = { ...base, height };
    const steps = runTrace(def);
    r = { def, steps, rec: recordMotion(def, steps, skel) };
    cache.set(key, r);
  }
  return r;
}

const styleOf = (k: KickKind): KickStyle => (k === 'pass' || k === 'through' ? SIDE_FOOT : INSTEP);
const OFF = new Float64Array(3);
const P = new Float64Array(3);
/** Distance from foot f's contact point (plan definition, from the drawn pose) to (x, y, z) at record entry e. */
function contactDistance(skel: Skeleton, rec: MotionRecord, e: number, f: number, style: KickStyle, x: number, y: number, z: number): number {
  contactOffset(skel, style, f, OFF);
  rotateVec(P, 0, rec.footRot, e * 8 + f * 4, OFF[0]!, OFF[1]!, OFF[2]!);
  for (let c = 0; c < 3; c++) P[c] = P[c]! + rec.ankle[e * 6 + f * 3 + c]!;
  return Math.hypot(P[0]! - x, P[1]! - y, P[2]! - z);
}

export interface Worst {
  kickContact: number;
  pushFoot: number;
  ankleSlip: number;
  ballSlip: number;
  moonwalk: number;
  jointTurn: number;
  leanStride: number;
  leanStep: number;
  standingLean: number;
  sprintPelvis: number;
}

const LOCO = [TRACE_1, TRACE_2, TRACE_3, TRACE_4, TRACE_4_TIGHT, TRACE_5, TRACE_6_SMOOTH, TRACE_6_JUMPS];

/** Every bar, at one height, over every trace; the first failing value is named in the message. */
export function barsAt(height: number): Worst {
  const skel = makeSkeleton(height);
  const w: Worst = {
    kickContact: 0, pushFoot: 0, ankleSlip: 0, ballSlip: 0, moonwalk: 0, jointTurn: 0, leanStride: 0, leanStep: 0, standingLean: 0, sprintPelvis: 1,
  };
  const common = (name: string, rec: MotionRecord, moonwalk: boolean, standing = false) => {
    for (const c of contacts(rec)) {
      w.ankleSlip = Math.max(w.ankleSlip, c.slip);
      w.ballSlip = Math.max(w.ballSlip, c.ballSlip);
      expect.soft(c.slip, `${name} @${height}: ankle slip, foot ${c.foot} planted ${c.from}..${c.to} (${c.segment})`).toBeLessThan(0.03);
      expect.soft(c.ballSlip, `${name} @${height}: ball-of-foot slip, foot ${c.foot} planted ${c.from}..${c.to} (${c.segment})`).toBeLessThan(0.03);
    }
    const m = maxJointTurn(rec);
    w.jointTurn = Math.max(w.jointTurn, m.deg);
    expect.soft(m.deg, `${name} @${height}: ${m.joint} at entry ${m.at} (${rec.segment[m.at]})`).toBeLessThanOrEqual(25);
    for (const l of strideLeans(rec)) {
      w.leanStride = Math.max(w.leanStride, l.deg);
      expect.soft(l.deg, `${name} @${height}: stride lean ${l.from}..${l.to} (${l.segment})`).toBeLessThanOrEqual(25);
    }
    for (let e = 0; e < rec.n; e++) {
      const d = leanAt(rec, e).deg;
      w.leanStep = Math.max(w.leanStep, d);
      expect.soft(d, `${name} @${height}: step lean at entry ${e} (${rec.segment[e]})`).toBeLessThanOrEqual(30);
    }
    if (standing) for (const e of standingEntries(rec, 1)) {
      const l = leanAt(rec, e).deg;
      w.standingLean = Math.max(w.standingLean, l);
      expect.soft(l, `${name} @${height}: standing lean at entry ${e}`).toBeLessThan(1);
    }
    if (moonwalk) {
      for (const s of strides(rec)) {
        w.moonwalk = Math.max(w.moonwalk, s.error, s.errorAtSteps);
        expect.soft(s.error, `${name} @${height}: moonwalk, stride ${s.from}..${s.to} (${rec.segment[s.from]})`).toBeLessThan(0.05);
        expect.soft(s.errorAtSteps, `${name} @${height}: moonwalk at the steps, stride ${s.from}..${s.to}`).toBeLessThan(0.05);
      }
    }
  };

  // walk, jog, sprint, starts, stops, circles, reversal (traces 1 to 6)
  for (const base of LOCO) common(base.name, run(base, height, skel).rec, true, true);
  {
    const { rec } = run(TRACE_1, height, skel);
    const es = [...Array(rec.n).keys()].filter((e) => rec.segment[e] === 'sprint' && rec.segment[e - 120] === 'sprint');
    let sum = 0;
    for (const e of es) sum += rec.rootPos[e * 3 + 2]!;
    w.sprintPelvis = sum / es.length / skel.restRootHeight;
    expect.soft(w.sprintPelvis, `sprint pelvis @${height}`).toBeGreaterThanOrEqual(0.93);
  }

  // pass and shot (traces 7 and 8)
  for (const c of [...TRACE_7_CASES, ...TRACE_8_CASES]) {
    const base = kickTrace(c);
    const { rec, steps, def } = run(base, height, skel);
    const release = steps.findIndex((s) => s.released);
    expect.soft(release, `${def.name} @${height}: the ball leaves`).toBeGreaterThan(0);
    const s = steps[release]!;
    const foot = c.strongFoot === 'left' ? 0 : 1;
    const d = contactDistance(skel, rec, release + 1, foot, styleOf(c.kind), s.releaseX, s.releaseY, s.releaseZ);
    w.kickContact = Math.max(w.kickContact, d);
    expect.soft(d, `${def.name} @${height}: contact point ${fmt(d * 100)} cm from the ball's centre`).toBeLessThan(0.1);
    common(def.name, rec, false);
  }

  // the dribble: walk to full sprint, straight and curving
  for (const c of DRIBBLE_CASES) {
    const base = dribbleTrace(c);
    const { rec, steps, def } = run(base, height, skel);
    const foot = c.strongFoot === 'left' ? 0 : 1;
    let pushes = 0;
    steps.forEach((s, i) => {
      if (!s.pushed) return;
      pushes++;
      const d = contactDistance(skel, rec, i + 1, foot, INSTEP, s.ballX, s.ballY, s.ballZ);
      w.pushFoot = Math.max(w.pushFoot, d);
      expect.soft(d, `${def.name} @${height}: push at ${fmt(s.t)} s, ${fmt(d * 100)} cm from the ball's centre`).toBeLessThan(0.15);
    });
    expect.soft(pushes, `${def.name} @${height}: pushes`).toBeGreaterThan(3);
    common(def.name, rec, true);
  }
  return w;
}

describe('every bar at 1.65, 1.80 and 1.95 m (skeleton and simulation player of the same height)', () => {
  for (const h of HEIGHTS) {
    it(`${h.toFixed(2)} m: kick contact, push foot, slip, moonwalk, joint turn, lean and sprint pelvis`, () => {
      const w = barsAt(h);
      console.log(
        `[step7a] ${h.toFixed(2)} m worst: kick contact ${fmt(w.kickContact * 100)} cm (bar 10); push foot ${fmt(w.pushFoot * 100, 1)} cm (15); ` +
          `ankle slip ${fmt(w.ankleSlip * 100)} cm / ball-of-foot ${fmt(w.ballSlip * 100)} cm (3); moonwalk ${fmt(w.moonwalk * 100)} % (5); ` +
          `joint turn ${fmt(w.jointTurn, 1)} deg (25); lean stride ${fmt(w.leanStride, 1)} / step ${fmt(w.leanStep, 1)} deg (25 / 30); ` +
          `standing lean ${fmt(w.standingLean, 2)} deg (1); sprint pelvis ${fmt(w.sprintPelvis, 3)} (0.93)`,
      );
    });
  }
});
