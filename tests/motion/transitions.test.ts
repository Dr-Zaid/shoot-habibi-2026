/**
 * Step 3 of Milestone 2: starting, stopping, turning, standing.
 * The bars (docs/plans/m2-player-movement.md, step 3), measured on traces 2 to 6 from the real simulation, which is not
 * changed to make them easier (its braking of 9 m/s^2 and jog turn rate of 14 rad/s are harsher than people):
 * - planted-foot slip under 3 cm, at the point carrying the weight: the ankle from heel strike to heel-off, the ball
 *   of the foot from heel strike to toe-off;
 * - no moonwalking (under 5 percent) where the speed is steady; on a curve the angles swept round the turn centre;
 * - no joint turns more than 25 degrees between two steps (every joint's local rotation, and the root), across every change;
 * - the lean is towards the turn centre in a turn, forward when speeding up (and back when braking); at most 25 degrees
 *   averaged over a stride and 30 degrees at any step;
 * - within 1 s of standing still the lean is under 1 degree.
 * The step-2 bars (step rate, knee hinge, nothing through the grass) are run over these traces too.
 *
 * Lean is measured as the plan defines it: mid-ankles to chest against the vertical. While running it swings with the
 * legs every step, so its direction is read from the stride average (strideLeans); standing is checked every step.
 */
import { describe, expect, it } from 'vitest';
import { J, Locomotion, makeSkeleton, runStepRate } from '../../src/motion';
import { SIM } from '../../src/sim/config';
import {
  CIRCLE,
  SPEED,
  TRACE_1,
  TRACE_2,
  TRACE_3,
  TRACE_4,
  TRACE_4_TIGHT,
  TRACE_5,
  TRACE_6_JUMPS,
  TRACE_6_SMOOTH,
  runTrace,
  type TraceDef,
  type TraceStep,
} from './traces';
import {
  contacts,
  jointTurnTable,
  kneeBend,
  leanAt,
  maxJointTurn,
  recordMotion,
  standingEntries,
  stepRateIn,
  strideLeans,
  strides,
  type MotionRecord,
} from './measure';

const skel = makeSkeleton(1.8);
const runs = new Map<string, { def: TraceDef; steps: TraceStep[]; rec: MotionRecord }>();
function run(def: TraceDef) {
  let r = runs.get(def.name);
  if (!r) {
    const steps = runTrace(def);
    r = { def, steps, rec: recordMotion(def, steps, skel) };
    runs.set(def.name, r);
  }
  return r;
}
/** Traces 2 to 6 (the plan's list for step 3), plus the tight circles. */
const NEW = [TRACE_2, TRACE_3, TRACE_4, TRACE_4_TIGHT, TRACE_5];
const STEP3 = [...NEW, TRACE_6_SMOOTH, TRACE_6_JUMPS];
const ALL = [TRACE_1, ...STEP3];
const fmt = (v: number, d = 2) => v.toFixed(d);
const short = (def: TraceDef) => def.name.split(':')[0]!;

describe('the step-3 traces themselves', () => {
  it('stay on the pitch, never touch the ball, and do what they say', () => {
    const limX = SIM.pitch.length / 2 + SIM.playerMargin - 1;
    const limY = SIM.pitch.width / 2 + SIM.playerMargin - 1;
    for (const def of NEW) {
      const { steps } = run(def);
      for (const s of steps) {
        expect(Math.abs(s.x)).toBeLessThan(limX);
        expect(Math.abs(s.y)).toBeLessThan(limY);
        expect(s.ballOwner).toBe(-1);
      }
    }
    // trace 2 ends at full sprint, trace 3 ends standing
    expect(run(TRACE_2).steps.at(-1)!.speed).toBeCloseTo(SPEED.sprint, 6);
    expect(run(TRACE_3).steps.at(-1)!.speed).toBe(0);
    // trace 5: full sprint when the stick reverses, and he ends up running the other way
    const t5 = run(TRACE_5).steps;
    const atReverse = t5.find((s) => s.segment === 'reverse')!;
    expect(t5[atReverse.i - 1]!.speed).toBeCloseTo(SPEED.sprint, 6);
    const lastRev = t5.filter((s) => s.segment === 'reverse').at(-1)!;
    expect(Math.cos(lastRev.heading)).toBeLessThan(-0.999);
    // trace 4: the circles have the radius they are meant to (speed / turn rate over the second half of the lap)
    for (const [def, r] of [[TRACE_4, CIRCLE.radius], [TRACE_4_TIGHT, CIRCLE.tightRadius]] as const) {
      for (const seg of ['circle left', 'circle right']) {
        const c = run(def).steps.filter((s) => s.segment === seg);
        const late = c.slice(Math.floor(c.length / 2));
        let turned = 0;
        let travelled = 0;
        for (let i = 1; i < late.length; i++) {
          let d = late[i]!.heading - late[i - 1]!.heading;
          while (d > Math.PI) d -= 2 * Math.PI;
          while (d < -Math.PI) d += 2 * Math.PI;
          turned += d;
          travelled += late[i]!.speed * SIM.dt;
        }
        expect(Math.sign(turned)).toBe(seg === 'circle left' ? 1 : -1);
        const radius = travelled / Math.abs(turned);
        expect(radius).toBeGreaterThan(r * 0.95);
        expect(radius).toBeLessThan(r * 1.05);
        expect(travelled / ((late.length - 1) * SIM.dt)).toBeGreaterThan(SPEED.jog * 0.97);
      }
    }
  });
});

describe('starting, stopping, turning, standing (traces 2 to 6)', () => {
  it('planted feet slip less than 3 cm: the ankle to heel-off, the ball of the foot to toe-off', () => {
    const lines: string[] = [];
    for (const def of ALL) {
      const { rec } = run(def);
      const cs = contacts(rec);
      let ankle = 0;
      let ball = 0;
      for (const c of cs) {
        ankle = Math.max(ankle, c.slip);
        ball = Math.max(ball, c.ballSlip);
        expect(c.slip, `${def.name}: ankle (to heel-off), foot ${c.foot} planted ${c.from}..${c.to} (${c.segment})`).toBeLessThan(0.03);
        expect(c.ballSlip, `${def.name}: ball of foot, foot ${c.foot} planted ${c.from}..${c.to} (${c.segment})`).toBeLessThan(0.03);
      }
      lines.push(`${short(def)} ankle ${fmt(ankle * 100)} ball ${fmt(ball * 100)}`);
    }
    console.log('[step3] worst slip (cm):', lines.join('; '));
  });

  it('does not moonwalk where the speed is steady (under 5 percent)', () => {
    const lines: string[] = [];
    for (const def of STEP3) {
      const { rec } = run(def);
      const ss = strides(rec);
      let worst = 0;
      let worstSteps = 0;
      for (const s of ss) {
        worst = Math.max(worst, s.error);
        worstSteps = Math.max(worstSteps, s.errorAtSteps);
        expect(s.error, `${def.name}: stride ${s.from}..${s.to} (${rec.segment[s.from]}) at ${fmt(s.speed)} m/s`).toBeLessThan(0.05);
        expect(s.errorAtSteps, `${def.name}: stride ${s.from}..${s.to}, pelvis at the landing steps`).toBeLessThan(0.05);
      }
      lines.push(`${short(def)} ${ss.length} strides, worst ${fmt(worst * 100)} % (${fmt(worstSteps * 100)} % at the steps)`);
    }
    console.log('[step3] moonwalk:', lines.join('; '));
    // the circles of traces 4 and 4b are measured too, as angles round the turn centre
    for (const def of [TRACE_4, TRACE_4_TIGHT]) {
      const rec = run(def).rec;
      const onCircle = strides(rec).filter((s) => rec.segment[s.from]!.startsWith('circle'));
      expect(onCircle.length).toBeGreaterThan(6);
      expect(onCircle.every((s) => s.curved)).toBe(true);
    }
  });

  it('no joint turns more than 25 degrees between two steps, across every change', () => {
    for (const def of ALL) {
      const { rec } = run(def);
      const m = maxJointTurn(rec);
      console.log(`[step3] ${short(def)}: max joint turn ${fmt(m.deg)} deg (${m.joint}, step ${m.at}, ${rec.segment[m.at]})`);
      console.log('[step3]   per joint:', Object.entries(jointTurnTable(rec)).map(([k, v]) => `${k} ${fmt(v, 1)}`).join(', '));
      expect(m.deg, `${def.name}: ${m.joint} at step ${m.at} (${rec.segment[m.at]})`).toBeLessThanOrEqual(25);
    }
  });

  it('leans towards the centre of a turn', () => {
    const lines: string[] = [];
    for (const def of [TRACE_4, TRACE_4_TIGHT]) {
      const { rec } = run(def);
      const ls = strideLeans(rec);
      let max = 0;
      let count = 0;
      for (const seg of ['circle left', 'circle right'] as const) {
        const sign = seg === 'circle left' ? 1 : -1;
        const inSeg = ls.filter((l) => l.segment === seg && rec.segment[l.to] === seg);
        // after the first stride the turn is under way
        for (const l of inSeg.slice(1)) {
          count++;
          max = Math.max(max, l.deg);
          expect(sign * l.left, `${def.name}: ${seg}, stride ${l.from}..${l.to}`).toBeGreaterThan(0);
          // and mostly sideways: no large forward or back lean while circling at a steady speed
          expect(Math.abs(l.forward), `${def.name}: ${seg}, stride ${l.from}..${l.to}`).toBeLessThan(Math.abs(l.left));
        }
      }
      expect(count).toBeGreaterThan(4);
      lines.push(`${short(def)} max ${fmt(max, 1)} deg over ${count} strides`);
    }
    // the reversal leans into its turn too
    const r5 = run(TRACE_5).rec;
    const turning = strideLeans(r5).filter((l) => Math.abs(l.turnRate) > 1.5);
    expect(turning.length).toBeGreaterThan(0);
    for (const l of turning) expect(Math.sign(l.left), `trace 5 stride ${l.from}..${l.to}`).toBe(Math.sign(l.turnRate));
    lines.push(`trace 5 reversal ${turning.map((l) => `${fmt(l.left, 1)} (${fmt(l.turnRate, 1)} rad/s)`).join(', ')}`);
    console.log('[step3] lean in turns (stride average):', lines.join('; '));
  });

  it('the lean never goes past 25 degrees averaged over a stride, or 30 degrees at any step', () => {
    const lines: string[] = [];
    for (const def of ALL) {
      const { rec } = run(def);
      let stride = 0;
      for (const l of strideLeans(rec)) {
        stride = Math.max(stride, l.deg);
        expect(l.deg, `${def.name}: stride ${l.from}..${l.to} (${l.segment})`).toBeLessThanOrEqual(25);
      }
      let step = 0;
      for (let e = 0; e < rec.n; e++) {
        const d = leanAt(rec, e).deg;
        step = Math.max(step, d);
        expect(d, `${def.name}: entry ${e} (${rec.segment[e]})`).toBeLessThanOrEqual(30);
      }
      lines.push(`${short(def)} stride ${fmt(stride, 1)} / step ${fmt(step, 1)}`);
    }
    console.log('[step3] most lean (deg):', lines.join('; '));
  });

  it('leans forward when speeding up and back when braking', () => {
    const r2 = run(TRACE_2).rec;
    const speedingUp = strideLeans(r2).filter((l) => l.accel > 2);
    expect(speedingUp.length).toBeGreaterThan(2);
    for (const l of speedingUp) expect(l.forward, `trace 2 stride ${l.from}..${l.to} at ${fmt(l.speed)} m/s`).toBeGreaterThan(0);
    // rising to upright at speed: the lean at the end of the start is smaller than at its beginning
    const first = speedingUp[0]!;
    const atSpeed = strideLeans(r2).filter((l) => l.speed > SPEED.sprint - 0.05).at(-1)!;
    expect(atSpeed.forward).toBeLessThan(first.forward);
    const r3 = run(TRACE_3).rec;
    const braking = strideLeans(r3).filter((l) => l.accel < -3);
    for (const l of braking) expect(l.forward, `trace 3 stride ${l.from}..${l.to}`).toBeLessThan(0);
    // per step, the stop: the most the body leans back
    let stopMax = 0;
    for (let e = 0; e < r3.n; e++) if (r3.segment[e] === 'stop') stopMax = Math.max(stopMax, -leanAt(r3, e).forward);
    console.log(
      `[step3] lean: start ${speedingUp.map((l) => `${fmt(l.forward, 1)}@${fmt(l.speed, 1)}`).join(' ')}, at speed ${fmt(atSpeed.forward, 1)}; ` +
        `braking strides ${braking.map((l) => fmt(l.forward, 1)).join(' ')}; stop, most lean back per step ${fmt(stopMax, 1)} deg`,
    );
  });

  it('within 1 s of standing still the lean is under 1 degree, both feet down', () => {
    const lines: string[] = [];
    for (const def of ALL) {
      const { rec } = run(def);
      const es = standingEntries(rec, 1);
      let worst = 0;
      for (const e of es) {
        const l = leanAt(rec, e).deg;
        worst = Math.max(worst, l);
        expect(l, `${def.name}: entry ${e} (${rec.segment[e]})`).toBeLessThan(1);
        expect(rec.contact[e * 2], `${def.name}: entry ${e}`).toBe(1);
        expect(rec.contact[e * 2 + 1], `${def.name}: entry ${e}`).toBe(1);
      }
      if (es.length) lines.push(`${short(def)} ${fmt(worst, 2)} deg over ${es.length} steps`);
    }
    // every trace that ends in a stop was checked
    for (const def of [TRACE_3, TRACE_4, TRACE_5]) expect(standingEntries(run(def).rec, 1).length).toBeGreaterThan(30);
    console.log('[step3] standing lean (per step, from 1 s after stopping):', lines.join('; '));
  });

  it('step rate holds at steady sprint in the new traces, knees bend only forwards, nothing goes through the grass', () => {
    const lines: string[] = [];
    for (const def of [TRACE_2, TRACE_3]) {
      const r = stepRateIn(run(def).rec, 'sprint');
      const fit = runStepRate(SPEED.sprint);
      lines.push(`${short(def)} ${fmt(r.rate, 3)} steps/s (fit ${fmt(fit, 3)}, ${r.steps} landings)`);
      expect(r.steps).toBeGreaterThanOrEqual(3);
      expect(Math.abs(r.rate - fit) / fit).toBeLessThan(0.05);
    }
    let minBend = Infinity, maxBend = -Infinity, maxOff = 0, minToe = Infinity, minAnkle = Infinity;
    for (const def of STEP3) {
      const { rec } = run(def);
      for (let e = 0; e < rec.n; e++) {
        for (let f = 0; f < 2; f++) {
          const k = kneeBend(rec, e, f);
          minBend = Math.min(minBend, k.bend);
          maxBend = Math.max(maxBend, k.bend);
          maxOff = Math.max(maxOff, k.offHinge);
          minToe = Math.min(minToe, rec.toeZ[e * 2 + f]!);
          minAnkle = Math.min(minAnkle, rec.ankle[e * 6 + f * 3 + 2]!);
        }
      }
    }
    console.log(`[step3] step rate: ${lines.join('; ')}; knee ${fmt(minBend, 1)}..${fmt(maxBend, 1)} deg, off hinge ${fmt(maxOff, 4)}; lowest toe ${fmt(minToe * 100)} cm, ankle ${fmt(minAnkle * 100)} cm`);
    expect(minBend).toBeGreaterThan(2);
    expect(maxBend).toBeLessThan(150);
    expect(maxOff).toBeLessThan(0.01);
    expect(minToe).toBeGreaterThan(-0.005);
    expect(minAnkle).toBeGreaterThan(0.05);
  });

  it('sprints upright: the pelvis averages at least 0.93 of its standing height at a steady full sprint', () => {
    const { rec } = run(TRACE_1);
    const es = [...Array(rec.n).keys()].filter((e) => rec.segment[e] === 'sprint' && rec.segment[e - 120] === 'sprint');
    let sum = 0;
    for (const e of es) sum += rec.rootPos[e * 3 + 2]!;
    const share = sum / es.length / skel.restRootHeight;
    console.log(`[step3] steady sprint pelvis: ${fmt(share, 3)} of standing height over ${es.length} steps`);
    expect(share).toBeGreaterThanOrEqual(0.93);
  });

  it('the arms keep swinging down by the body in turns (no elbow raised out)', () => {
    const lines: string[] = [];
    for (const def of [TRACE_4, TRACE_4_TIGHT, TRACE_5]) {
      const loco = new Locomotion(skel);
      loco.reset(def.startX, def.startY, def.startHeading);
      let closest = Infinity;
      for (const s of run(def).steps) {
        loco.step(s.x, s.y, s.heading, s.speed);
        const p = loco.fk.pos;
        for (const [sh, el] of [[J.shoulderL, J.elbowL], [J.shoulderR, J.elbowR]] as const) {
          // how far the elbow hangs below the shoulder, along the chest's own up axis
          const c = J.chest * 4;
          const r = loco.fk.rot;
          const qx = r[c]!, qy = r[c + 1]!, qz = r[c + 2]!, qw = r[c + 3]!;
          const ux = 2 * (qx * qz + qw * qy), uy = 2 * (qy * qz - qw * qx), uz = 1 - 2 * (qx * qx + qy * qy);
          const below = -((p[el * 3]! - p[sh * 3]!) * ux + (p[el * 3 + 1]! - p[sh * 3 + 1]!) * uy + (p[el * 3 + 2]! - p[sh * 3 + 2]!) * uz);
          closest = Math.min(closest, below);
        }
      }
      lines.push(`${short(def)} ${fmt(closest, 3)} m`);
      // the upper arm is 0.335 m: the elbow stays well below the shoulder, never lifting towards shoulder height (0.15 m
      // is the upper arm 63 degrees from the trunk; the full sprint's forward swing reaches about 60)
      expect(closest).toBeGreaterThan(0.15);
    }
    console.log('[step3] elbow below shoulder (chest frame), least:', lines.join('; '));
  });

  it('is deterministic and a taller player keeps the bars', () => {
    const steps = run(TRACE_5).steps;
    const a = recordMotion(TRACE_5, steps, skel);
    const b = recordMotion(TRACE_5, steps, skel);
    expect(Array.from(a.local)).toEqual(Array.from(b.local));
    const tall = makeSkeleton(1.95, 1.1);
    for (const def of [TRACE_3, TRACE_5]) {
      const rec = recordMotion(def, run(def).steps, tall);
      for (const c of contacts(rec)) {
        expect(c.slip).toBeLessThan(0.03);
        expect(c.ballSlip).toBeLessThan(0.03);
      }
      expect(maxJointTurn(rec).deg).toBeLessThanOrEqual(25);
      for (const e of standingEntries(rec, 1)) expect(leanAt(rec, e).deg).toBeLessThan(1);
    }
  });
});
