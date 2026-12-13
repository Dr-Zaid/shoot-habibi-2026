/**
 * Step 4 of Milestone 2: pass and shot.
 * The bars (docs/plans/m2-player-movement.md, step 4), measured on traces 7 and 8 from the real simulation:
 * - the kick contact point (instep for a shot, inside of the foot for a pass, as the plan defines it) is within 10 cm of
 *   the ball's centre at the step the simulation releases the ball, in every case, and the ball leaves from that spot;
 * - no joint turns more than 25 degrees between two steps (every joint's local rotation, and the root), all through;
 * - planted feet slip less than 3 cm (the ankle to heel-off, the ball of the foot to toe-off);
 * - the lean caps of step 3 still hold (25 degrees over a stride, 30 at any step).
 * The contact point is read from the solver's output pose (ankle position and rotation after forward kinematics),
 * through the plan's definition in contactOffset, never from the solver's own targets.
 */
import { describe, expect, it } from 'vitest';
import { INSTEP, SIDE_FOOT, contactOffset, makeSkeleton, quatAngleBetween, quatMul, rotateVec, type KickStyle } from '../../src/motion';
import { SIM } from '../../src/sim/config';
import { NO_INPUT, contactSteps, type KickKind } from '../../src/sim/world';
import {
  SPEED,
  TRACE_7_CASES,
  TRACE_8_CASES,
  TRACE_9_CASES,
  inputForSpeed,
  kickCaseName,
  kickTrace,
  runTrace,
  type KickCase,
  type TraceDef,
  type TraceStep,
} from './traces';
import { contacts, kneeBend, leanAt, maxJointTurn, recordMotion, strideLeans, type MotionRecord } from './measure';

const skel = makeSkeleton(1.8);
const fmt = (v: number, d = 1) => v.toFixed(d);
const styleOf = (k: KickKind): KickStyle => (k === 'pass' || k === 'through' ? SIDE_FOOT : INSTEP);

interface Run {
  name: string;
  def: TraceDef;
  steps: TraceStep[];
  rec: MotionRecord;
  /** Trace step index where the button was let go, and where the ball left (record entries are index + 1). */
  letGo: number;
  release: number;
}
const cache = new Map<string, Run>();
function run(def: TraceDef, s = skel): Run {
  const key = `${def.name}@${s.height}`;
  let r = cache.get(key);
  if (!r) {
    const steps = runTrace(def);
    const letGo = steps.findIndex((t) => t.segment === 'let go');
    const release = steps.findIndex((t) => t.released);
    r = { name: def.name, def, steps, rec: recordMotion(def, steps, s), letGo, release };
    cache.set(key, r);
  }
  return r;
}
const runCase = (c: KickCase) => run(kickTrace(c));

const OFF = new Float64Array(3);
const P = new Float64Array(3);
const TQ = new Float64Array(8);
/** The contact point of foot f at record entry e (plan definition, from the drawn pose). */
function contactPoint(rec: MotionRecord, e: number, f: number, style: KickStyle): Float64Array {
  contactOffset(skel, style, f, OFF);
  rotateVec(P, 0, rec.footRot, e * 8 + f * 4, OFF[0]!, OFF[1]!, OFF[2]!);
  for (let c = 0; c < 3; c++) P[c] = P[c]! + rec.ankle[e * 6 + f * 3 + c]!;
  return P;
}

const ALL_CASES = [...TRACE_7_CASES, ...TRACE_8_CASES];
const footOf = (c: KickCase) => (c.strongFoot === 'left' ? 0 : 1);

describe('the kick traces themselves (7 and 8)', () => {
  it('each kicks exactly once, the contact delay after the button is let go, with the ball his until then, on the pitch', () => {
    for (const c of ALL_CASES) {
      const { steps, letGo, release, name } = runCase(c);
      expect(letGo, name).toBeGreaterThan(0);
      expect(release - letGo, name).toBe(contactSteps(c.kind));
      expect(steps.filter((s) => s.released).length, name).toBe(1);
      for (let i = 0; i < release; i++) expect(steps[i]!.ballOwner, `${name} step ${i}`).toBe(0);
      expect(steps[release]!.ballOwner, name).toBe(-1);
      for (const s of steps) {
        expect(Math.abs(s.x), name).toBeLessThan(SIM.pitch.length / 2);
        expect(Math.abs(s.y), name).toBeLessThan(SIM.pitch.width / 2);
      }
    }
    // the cases cover what trace 7 asks: pass and shot, from standing, a jog and a sprint, both power extremes
    expect(TRACE_7_CASES.length).toBe(12);
  });
});

describe('pass and shot (traces 7 and 8)', () => {
  it('the contact point is within 10 cm of the ball centre at the release step, and the ball leaves from that spot', () => {
    const lines = new Map<string, number>();
    let worstAll = 0;
    for (const c of ALL_CASES) {
      const { rec, steps, release, name } = runCase(c);
      const s = steps[release]!;
      const e = release + 1;
      const f = footOf(c);
      const cp = contactPoint(rec, e, f, styleOf(c.kind));
      const d = Math.hypot(cp[0]! - s.releaseX, cp[1]! - s.releaseY, cp[2]! - s.releaseZ);
      worstAll = Math.max(worstAll, d);
      const group = `${c.kind} ${c.speed === 0 ? 'standing' : c.speed <= SPEED.jog ? 'jog' : 'sprint'}${c.circle ? ' mid-turn' : ''}${c.aim ? ' sideways' : ''}${c.strongFoot === 'left' ? ' left-footed' : ''}`;
      lines.set(group, Math.max(lines.get(group) ?? 0, d));
      expect(d, `${name}: contact point ${fmt(d * 100)} cm from the ball's centre`).toBeLessThan(0.1);
      // the ball leaves from that spot: its first step of flight starts there
      const v = Math.hypot(s.ballSpeed, 0);
      expect(Math.hypot(s.ballX - s.releaseX, s.ballY - s.releaseY), name).toBeLessThanOrEqual(v * SIM.dt + 0.01);
      // the kicking foot is in the air at contact, the plant foot on the ground
      expect(rec.contact[e * 2 + f], name).toBe(0);
      expect(rec.contact[e * 2 + (1 - f)], name).toBe(1);
    }
    console.log(`[step4] worst contact distance (cm): ${[...lines].map(([g, d]) => `${g} ${fmt(d * 100, 2)}`).join('; ')}; all ${fmt(worstAll * 100, 2)}`);
  });

  it('no joint turns more than 25 degrees between two steps, all through the kick (every joint and the root)', () => {
    let worst = { deg: 0, joint: '', at: -1, name: '' };
    for (const c of ALL_CASES) {
      const { rec, name } = runCase(c);
      const m = maxJointTurn(rec);
      if (m.deg > worst.deg) worst = { ...m, name };
      expect(m.deg, `${name}: ${m.joint} at entry ${m.at} (${rec.segment[m.at]}, kick mode ${rec.kickMode[m.at]})`).toBeLessThanOrEqual(25);
    }
    console.log(`[step4] worst joint turn ${fmt(worst.deg, 2)} deg (${worst.joint}, ${worst.name}, entry ${worst.at})`);
  });

  it('planted feet slip less than 3 cm: the ankle to heel-off, the ball of the foot to toe-off', () => {
    let ankle = 0;
    let ball = 0;
    for (const c of ALL_CASES) {
      const { rec, name } = runCase(c);
      for (const k of contacts(rec)) {
        ankle = Math.max(ankle, k.slip);
        ball = Math.max(ball, k.ballSlip);
        expect(k.slip, `${name}: ankle, foot ${k.foot} planted ${k.from}..${k.to} (${k.segment})`).toBeLessThan(0.03);
        expect(k.ballSlip, `${name}: ball of foot, foot ${k.foot} planted ${k.from}..${k.to} (${k.segment})`).toBeLessThan(0.03);
      }
    }
    console.log(`[step4] worst slip: ankle ${fmt(ankle * 100, 2)} cm, ball of foot ${fmt(ball * 100, 2)} cm`);
  });

  it('the lean caps hold: at most 25 degrees over a stride and 30 at any step; nothing goes through the grass', () => {
    let stride = 0;
    let step = 0;
    let minToe = Infinity;
    for (const c of ALL_CASES) {
      const { rec, name } = runCase(c);
      for (const l of strideLeans(rec)) {
        stride = Math.max(stride, l.deg);
        expect(l.deg, `${name}: stride ${l.from}..${l.to}`).toBeLessThanOrEqual(25);
      }
      for (let e = 0; e < rec.n; e++) {
        const d = leanAt(rec, e).deg;
        step = Math.max(step, d);
        expect(d, `${name}: entry ${e} (${rec.segment[e]})`).toBeLessThanOrEqual(30);
        for (let f = 0; f < 2; f++) minToe = Math.min(minToe, rec.toeZ[e * 2 + f]!);
      }
    }
    console.log(`[step4] most lean: stride ${fmt(stride)} deg, step ${fmt(step)} deg; lowest toe ${fmt(minToe * 100, 2)} cm`);
    expect(minToe).toBeGreaterThan(-0.005);
  });

  it('the plant foot lands beside and a little behind the ball wherever there is time; the knees; the swing order', () => {
    const rows: string[] = [];
    const checks: (() => void)[] = [];
    let strictlyBefore = 0;
    for (const c of TRACE_7_CASES) {
      const { rec, steps, release, letGo, name } = runCase(c);
      const s = steps[release]!;
      const e = release + 1;
      const f = footOf(c);
      const pf = 1 - f;
      const dx = s.kickDirX;
      const dy = s.kickDirY;
      // plant ankle relative to the ball, in the frame of the kick
      const rx = rec.ankle[e * 6 + pf * 3]! - s.releaseX;
      const ry = rec.ankle[e * 6 + pf * 3 + 1]! - s.releaseY;
      const behind = -(rx * dx + ry * dy);
      const beside = Math.abs(-rx * dy + ry * dx);
      const kick = kneeBend(rec, e, f).bend;
      const support = kneeBend(rec, e, pf).bend;
      // the swing order over the down-swing (release to contact): the thigh's fastest turn comes before the shank's
      // fastest straightening (the knee extending)
      let hipPeak = 0, hipAt = 0, kneePeak = 0, kneeAt = 0;
      const hip = f === 0 ? 5 : 12;
      for (let k = Math.max(1, e - contactSteps(c.kind) + 1); k <= e; k++) {
        const a = kneeBend(rec, k - 1, f).bend - kneeBend(rec, k, f).bend;
        if (a > kneePeak) {
          kneePeak = a;
          kneeAt = k;
        }
        // the thigh's own turn in the world (pelvis turn times the hip's local turn), as the research measures it
        quatMul(TQ, 0, rec.rootRot, k * 4, rec.local, (k * 19 + hip) * 4);
        quatMul(TQ, 4, rec.rootRot, (k - 1) * 4, rec.local, ((k - 1) * 19 + hip) * 4);
        const d = quatAngleBetween(TQ, 0, TQ, 4);
        if (d > hipPeak) {
          hipPeak = d;
          hipAt = k;
        }
      }
      // time to place it: standing (the set-up step), or the plant foot already swinging forward under him when the
      // button was let go (pose drawn just before the release step). Otherwise (on the wrong foot, or the plant foot
      // just lifted behind him at speed) it gets as near as a stepping foot can in the delay.
      const st = steps[letGo - 1]!;
      const ahead = (rec.ankle[letGo * 6 + pf * 3]! - st.x) * Math.cos(st.heading) + (rec.ankle[letGo * 6 + pf * 3 + 1]! - st.y) * Math.sin(st.heading);
      const time = c.speed === 0 || (rec.contact[letGo * 2 + pf] === 0 && ahead > -0.1);
      rows.push(`${kickCaseName(c)}: plant ${fmt(beside * 100, 0)} beside / ${fmt(behind * 100, 0)} behind cm${time ? '' : ' (no time: plant foot behind him or down at release)'}, knee kick ${fmt(kick, 0)} support ${fmt(support, 0)} deg, hip peak ${hipAt - e} knee peak ${kneeAt - e}`);
      checks.push(() => {
      if (time) {
        // Scurr and Hall: 32.7 cm beside (spread 7), 9.7 cm behind (spread 8.1)
        expect(Math.abs(beside - 0.33), name).toBeLessThan(0.07);
        expect(Math.abs(behind - 0.1), name).toBeLessThan(0.1);
      } else {
        // on the wrong foot the plant foot gets as near as a foot can move in the delay: beside the ball, further back
        expect(beside, name).toBeGreaterThan(0.15);
        expect(beside, name).toBeLessThan(0.5);
        expect(behind, name).toBeLessThan(0.65);
      }
      // the supporting knee is bent at contact
      expect(support, name).toBeGreaterThan(10);
      // thigh, then shank: the thigh's fastest turn never comes after the knee's fastest straightening
      expect(hipAt, name).toBeLessThanOrEqual(kneeAt);
      expect(kneePeak, name).toBeGreaterThan(3);
      });
      if (hipAt < kneeAt) strictlyBefore++;
    }
    console.log('[step4] at contact:\n  ' + rows.join('\n  '));
    for (const c of checks) c();
    // ... and comes strictly before it in all but one case (a sprint shot released with the kicking leg already in
    // mid-swing: there both are fastest on the contact step itself)
    expect(strictlyBefore).toBeGreaterThanOrEqual(TRACE_7_CASES.length - 1);
  });

  it('some releases catch him on the wrong foot (plant foot down, kicking foot in the air) and still meet the ball', () => {
    let wrong = 0;
    for (const c of TRACE_8_CASES.filter((k) => k.offset)) {
      const { rec, letGo } = runCase(c);
      const e = letGo; // the pose drawn before the release step: what the release caught him in
      const f = footOf(c);
      if (rec.contact[e * 2 + (1 - f)] === 1 && rec.contact[e * 2 + f] === 0) wrong++;
    }
    console.log(`[step4] wrong-foot releases in the stride sweep: ${wrong}`);
    expect(wrong).toBeGreaterThan(2);
  });

  it('a kick cancelled during the delay (tackled) finishes its swing in the air, within the bars', () => {
    // he jogs with the ball along +x; an opponent stands in his path and holds Tackle from the moment he lets go
    const runUp = SPEED.jog / SIM.player.accel + 1.5;
    const plain: TraceDef = {
      name: 'kick, for the tackle',
      startX: -48,
      startY: 12,
      startHeading: 0,
      withBall: true,
      segments: [
        { name: 'run-up', seconds: runUp, input: () => inputForSpeed(SPEED.jog) },
        { name: 'hold', seconds: SIM.dt, input: () => ({ ...inputForSpeed(SPEED.jog), pass: true }) },
        { name: 'let go', seconds: SIM.dt, input: () => inputForSpeed(SPEED.jog) },
        { name: 'after', seconds: 1.2, input: () => inputForSpeed(SPEED.jog) },
        { name: 'stop', seconds: 1.5, input: () => ({ ...NO_INPUT }) },
      ],
    };
    // the opponent stands 1.2 m beyond where the ball is when the button is let go, and holds Tackle from then on
    const first = runTrace(plain);
    const letGoAt = first.findIndex((s) => s.segment === 'let go');
    const at = first[letGoAt]!;
    const def: TraceDef = {
      ...plain,
      name: 'kick cancelled by a tackle',
      p2: { x: at.ballX + 1.2, y: at.ballY, heading: Math.PI, input: (t) => ({ ...NO_INPUT, shoot: t > (letGoAt + 0.5) * SIM.dt }) },
    };
    const { rec, steps } = run(def);
    // the opponent took it during the delay: no kick, and the kick that was waiting was cancelled
    expect(steps.some((s) => s.kickActive)).toBe(true);
    expect(steps.some((s) => s.ballOwner === 1)).toBe(true);
    expect(steps.some((s) => s.released)).toBe(false);
    expect(steps.some((s) => s.kickActive)).toBe(true);
    let swung = false;
    for (let e = 0; e < rec.n; e++) if (rec.kickMode[e] === 3) swung = true;
    expect(swung).toBe(true);
    expect(maxJointTurn(rec).deg).toBeLessThanOrEqual(25);
    for (const k of contacts(rec)) {
      expect(k.slip).toBeLessThan(0.03);
      expect(k.ballSlip).toBeLessThan(0.03);
    }
  });

  it('is deterministic, hands back to the gait, and a taller player keeps the bars', () => {
    const c: KickCase = { kind: 'shoot', speed: SPEED.jog, power: 'full' };
    const a = runCase(c);
    const b = recordMotion(a.def, a.steps, skel);
    expect(Array.from(b.local)).toEqual(Array.from(a.rec.local));
    // the kick ends: the solver is back in the gait well before the trace ends
    expect(a.rec.kickMode[a.rec.n - 1]).toBe(0);
    const tall = makeSkeleton(1.95, 1.1);
    for (const k of [c, { kind: 'pass', speed: 0, power: 'full' } as KickCase]) {
      const r = run(kickTrace(k), tall);
      expect(maxJointTurn(r.rec).deg).toBeLessThanOrEqual(25);
      for (const ct of contacts(r.rec)) expect(ct.slip).toBeLessThan(0.03);
      // the contact bar for a taller body (its own contact point definition)
      const s = r.steps[r.release]!;
      const e = r.release + 1;
      contactOffset(tall, styleOf(k.kind), 1, OFF);
      rotateVec(P, 0, r.rec.footRot, e * 8 + 4, OFF[0]!, OFF[1]!, OFF[2]!);
      const d = Math.hypot(P[0]! + r.rec.ankle[e * 6 + 3]! - s.releaseX, P[1]! + r.rec.ankle[e * 6 + 4]! - s.releaseY, P[2]! + r.rec.ankle[e * 6 + 5]! - s.releaseZ);
      expect(d).toBeLessThan(0.1);
    }
  });
});

describe('the chip and the finesse (trace 9, Round 7): the same bars as every kick', () => {
  /** The striking surface: a finesse curled the way the inside of his foot sends it is struck with the side of the foot. */
  const surface = (c: KickCase, curl: number): KickStyle => (c.finish === 'finesse' && curl === (footOf(c) === 1 ? 1 : -1) ? SIDE_FOOT : styleOf(c.kind));
  for (const s of [skel, makeSkeleton(1.65, 0.92), makeSkeleton(1.95, 1.1)]) {
    it(`${s.height} m: one kick each, the contact point within 10 cm of the ball's centre, no joint over 25 degrees, no slip, the lean caps, nothing through the grass`, () => {
      let worst = 0;
      let turn = 0;
      let slip = 0;
      for (const c of TRACE_9_CASES) {
        const { rec, steps, release, letGo, name } = run(kickTrace(c), s);
        expect(release - letGo, name).toBe(contactSteps(c.kind));
        expect(steps.filter((t) => t.released).length, name).toBe(1);
        expect(steps[letGo]!.kickStyle === c.finish || steps[release]!.kickStyle === c.finish, `${name}: struck as a ${c.finish}`).toBe(true);
        const st = steps[release]!;
        const e = release + 1;
        const f = footOf(c);
        contactOffset(s, surface(c, st.kickCurl), f, OFF);
        rotateVec(P, 0, rec.footRot, e * 8 + f * 4, OFF[0]!, OFF[1]!, OFF[2]!);
        const d = Math.hypot(P[0]! + rec.ankle[e * 6 + f * 3]! - st.releaseX, P[1]! + rec.ankle[e * 6 + f * 3 + 1]! - st.releaseY, P[2]! + rec.ankle[e * 6 + f * 3 + 2]! - st.releaseZ);
        worst = Math.max(worst, d);
        expect(d, `${name}: contact point ${fmt(d * 100)} cm from the ball's centre`).toBeLessThan(0.1);
        expect(rec.contact[e * 2 + f], name).toBe(0);
        expect(rec.contact[e * 2 + (1 - f)], name).toBe(1);
        const m = maxJointTurn(rec);
        turn = Math.max(turn, m.deg);
        expect(m.deg, `${name}: ${m.joint} at entry ${m.at}`).toBeLessThanOrEqual(25);
        for (const k of contacts(rec)) {
          slip = Math.max(slip, k.slip, k.ballSlip);
          expect(k.slip, `${name}: ankle, foot ${k.foot} planted ${k.from}..${k.to}`).toBeLessThan(0.03);
          expect(k.ballSlip, `${name}: ball of foot, foot ${k.foot} planted ${k.from}..${k.to}`).toBeLessThan(0.03);
        }
        for (const l of strideLeans(rec)) expect(l.deg, `${name}: stride ${l.from}..${l.to}`).toBeLessThanOrEqual(25);
        for (let i = 0; i < rec.n; i++) {
          expect(leanAt(rec, i).deg, `${name}: entry ${i}`).toBeLessThanOrEqual(30);
          for (let ft = 0; ft < 2; ft++) expect(rec.toeZ[i * 2 + ft]!, `${name}: entry ${i}`).toBeGreaterThan(-0.005);
        }
        expect(rec.kickMode[rec.n - 1], `${name}: back in the gait`).toBe(0);
      }
      console.log(`[round7] ${s.height} m chip and finesse: worst contact ${fmt(worst * 100, 2)} cm, joint turn ${fmt(turn, 2)} deg, slip ${fmt(slip * 100, 2)} cm`);
    });
  }
});
