/**
 * Step 2 of Milestone 2: walk, jog and sprint in a straight line.
 * The bars (docs/plans/m2-player-movement.md, step 2), measured on traces 1 and 6 from the real simulation:
 * planted-foot slip under 3 cm; moonwalking under 5 percent; no joint turns more than 25 degrees between two steps;
 * step rate within 5 percent of the fit at 4, 6 and 8 m/s.
 */
import { describe, expect, it } from 'vitest';
import { Locomotion, makeSkeleton, runStepRate, stepLength, stepRate, dutyFactor, contactTime } from '../../src/motion';
import { TRACE_1, TRACE_6_JUMPS, TRACE_6_SMOOTH, runTrace, SPEED, type TraceDef } from './traces';
import { contacts, jointTurnBetween, kneeBend, leanAt, maxJointTurn, jointTurnTable, recordMotion, stepRateIn, strides, type MotionRecord } from './measure';
import { SIM } from '../../src/sim/config';

const skel = makeSkeleton(1.8);
const runs = new Map<string, { def: TraceDef; rec: MotionRecord }>();
function run(def: TraceDef) {
  let r = runs.get(def.name);
  if (!r) {
    const steps = runTrace(def);
    r = { def, rec: recordMotion(def, steps, skel) };
    runs.set(def.name, r);
  }
  return r;
}
const TRACES = [TRACE_1, TRACE_6_SMOOTH, TRACE_6_JUMPS];
const fmt = (v: number, d = 2) => v.toFixed(d);

describe('the traces themselves', () => {
  it('stay clear of the pitch edge and reach the speeds they ask for', () => {
    const limit = SIM.pitch.length / 2 + SIM.playerMargin - 1;
    for (const def of TRACES) {
      const steps = runTrace(def);
      for (const s of steps) expect(Math.abs(s.x)).toBeLessThan(limit);
      expect(Math.min(...steps.map((s) => s.stamina))).toBeGreaterThan(SIM.player.staminaRecover);
    }
    const t1 = runTrace(TRACE_1);
    const end = (seg: string) => t1.filter((s) => s.segment === seg).at(-1)!.speed;
    expect(end('stand')).toBe(0);
    expect(end('walk')).toBeCloseTo(SPEED.walk, 6);
    expect(end('jog')).toBeCloseTo(SPEED.jog, 6);
    expect(end('sprint')).toBeCloseTo(SPEED.sprint, 6);
    const t6 = runTrace(TRACE_6_JUMPS);
    const end6 = (seg: string) => t6.filter((s) => s.segment === seg).at(-1)!.speed;
    expect(end6('4 m/s')).toBeCloseTo(4, 6);
    expect(end6('6 m/s')).toBeCloseTo(6, 6);
    expect(end6('8 m/s')).toBeCloseTo(8, 6);
  });
});

describe('gait numbers', () => {
  it('follow the running fit from 3.1 m/s and the walking numbers at 1.31 m/s', () => {
    for (const v of [3.1, 4, 6, 8, 9]) {
      expect(stepRate(v)).toBeCloseTo(0.31 * v + 1.58, 12);
      expect(stepLength(v) * stepRate(v)).toBeCloseTo(v, 12);
      expect(dutyFactor(v)).toBeCloseTo((contactTime(v) * stepRate(v)) / 2, 12);
    }
    expect(stepRate(1.31)).toBeCloseTo(1.94, 12);
    expect(dutyFactor(1.31)).toBeCloseTo(0.6, 12);
    // walking has no flight; running does
    for (let v = 0; v <= 2.2; v += 0.1) expect(dutyFactor(v)).toBeGreaterThanOrEqual(0.5);
    for (let v = 3; v <= 9; v += 0.5) expect(dutyFactor(v)).toBeLessThan(0.5);
  });
});

describe('walk, jog, sprint (traces 1 and 6)', () => {
  it('planted feet slip less than 3 cm, at walk, jog and sprint', () => {
    const worst: Record<string, number> = {};
    for (const def of TRACES) {
      const { rec } = run(def);
      const cs = contacts(rec);
      expect(cs.length).toBeGreaterThan(20);
      for (const c of cs) {
        worst[def.name] = Math.max(worst[def.name] ?? 0, c.slip);
        expect(c.slip, `${def.name}: foot ${c.foot} planted ${c.from}..${c.to} at ${fmt(c.meanSpeed)} m/s`).toBeLessThan(0.03);
      }
      // every gait is covered: contacts at a walk, a jog and a sprint
      expect(cs.some((c) => c.meanSpeed > 1 && c.meanSpeed < 2)).toBe(true);
      if (def !== TRACE_6_SMOOTH) expect(cs.some((c) => c.meanSpeed > 3.9 && c.meanSpeed < 4.6)).toBe(true);
      expect(cs.some((c) => c.meanSpeed > 7.9)).toBe(true);
    }
    console.log('[gait] worst slip (cm):', Object.entries(worst).map(([k, v]) => `${k} ${fmt(v * 100, 3)}`).join('; '));
  });

  it('does not moonwalk: per stride, footprints and pelvis travel agree within 5 percent', () => {
    let worst = 0;
    let worstAtSteps = 0;
    let count = 0;
    const bySpeed: string[] = [];
    for (const def of TRACES) {
      const { rec } = run(def);
      const ss = strides(rec);
      for (const s of ss) {
        count++;
        worst = Math.max(worst, s.error);
        worstAtSteps = Math.max(worstAtSteps, s.errorAtSteps);
        expect(s.error, `${def.name}: stride ${s.from}..${s.to} at ${fmt(s.speed)} m/s: footprints ${fmt(s.footprint, 3)} m, pelvis ${fmt(s.pelvis, 3)} m`).toBeLessThan(0.05);
        // the plain reading too: the pelvis taken at the two landing steps themselves
        expect(s.errorAtSteps, `${def.name}: stride ${s.from}..${s.to}, pelvis at the landing steps ${fmt(s.pelvisAtSteps, 3)} m`).toBeLessThan(0.05);
      }
      bySpeed.push(...new Set(ss.map((s) => fmt(s.speed, 1))));
    }
    // strides were measured at a walk, a jog and a sprint
    expect(bySpeed).toContain(fmt(SPEED.walk, 1));
    expect(bySpeed).toContain(fmt(SPEED.jog, 1));
    expect(bySpeed).toContain(fmt(SPEED.sprint, 1));
    expect(count).toBeGreaterThan(10);
    console.log(`[gait] moonwalk: ${count} strides, worst ${fmt(worst * 100, 3)} % (pelvis placed at the exact landing), ${fmt(worstAtSteps * 100, 3)} % (pelvis read at the landing steps)`);
  });

  it('no joint turns more than 25 degrees between two steps, across every change of speed', () => {
    for (const def of TRACES) {
      const { rec } = run(def);
      const m = maxJointTurn(rec);
      console.log(`[gait] ${def.name}: max joint turn ${fmt(m.deg)} deg (${m.joint}, step ${m.at}, ${rec.segment[m.at]})`);
      console.log('[gait]   per joint:', Object.entries(jointTurnTable(rec)).map(([k, v]) => `${k} ${fmt(v, 1)}`).join(', '));
      expect(m.deg, `${def.name}: ${m.joint} at step ${m.at}`).toBeLessThanOrEqual(25);
    }
  });

  it('step rate is within 5 percent of the fit at 4, 6 and 8 m/s, counted from the landings', () => {
    const { rec } = run(TRACE_6_JUMPS);
    const out: string[] = [];
    for (const [seg, v] of [['4 m/s', 4], ['6 m/s', 6], ['8 m/s', 8]] as const) {
      const r = stepRateIn(rec, seg);
      expect(r.steps).toBeGreaterThanOrEqual(5);
      expect(r.speed).toBeCloseTo(v, 3);
      const fit = runStepRate(v);
      out.push(`${v} m/s: ${fmt(r.rate, 3)} steps/s (fit ${fmt(fit, 3)}, ${fmt(((r.rate - fit) / fit) * 100, 2)} %, ${r.steps} landings)`);
      expect(Math.abs(r.rate - fit) / fit).toBeLessThan(0.05);
    }
    // the steady parts of trace 1 follow the same numbers
    const t1 = run(TRACE_1).rec;
    for (const [seg, v] of [['walk', SPEED.walk], ['jog', SPEED.jog], ['sprint', SPEED.sprint]] as const) {
      const r = stepRateIn(t1, seg);
      out.push(`trace 1 ${seg} ${v} m/s: ${fmt(r.rate, 3)} steps/s (expected ${fmt(stepRate(v), 3)})`);
      expect(Math.abs(r.rate - stepRate(v)) / stepRate(v)).toBeLessThan(0.05);
    }
    console.log('[gait] step rate:', out.join('; '));
  });

  it('walking keeps a foot on the ground (about 60 percent ground time); running has flight', () => {
    const { rec } = run(TRACE_1);
    const share = (seg: string) => {
      let both = 0, none = 0, total = 0, groundL = 0;
      for (let e = 0; e < rec.n; e++) {
        if (rec.segment[e] !== seg || e < rec.n * 0) continue;
        total++;
        const l = rec.contact[e * 2]!, r = rec.contact[e * 2 + 1]!;
        if (l && r) both++;
        if (!l && !r) none++;
        if (l) groundL++;
      }
      return { both: both / total, none: none / total, ground: groundL / total };
    };
    const walk = share('walk');
    const jog = share('jog');
    const sprint = share('sprint');
    console.log(`[gait] ground time: walk ${fmt(walk.ground * 100, 1)} % (flight ${fmt(walk.none * 100, 1)} %), jog ${fmt(jog.ground * 100, 1)} %, sprint ${fmt(sprint.ground * 100, 1)} %`);
    expect(walk.none).toBeLessThan(0.01);
    expect(walk.ground).toBeGreaterThan(0.55);
    expect(walk.ground).toBeLessThan(0.65);
    expect(jog.none).toBeGreaterThan(0.2);
    expect(sprint.none).toBeGreaterThan(0.3);
    expect(sprint.ground).toBeGreaterThan(0.2);
    expect(sprint.ground).toBeLessThan(0.3);
  });

  it('knees only bend forwards, as a hinge, and no foot goes through the grass', () => {
    let minBend = Infinity;
    let maxBend = -Infinity;
    let maxOff = 0;
    let minToe = Infinity;
    let minAnkle = Infinity;
    for (const def of TRACES) {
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
    console.log(`[gait] knee bend ${fmt(minBend, 1)}..${fmt(maxBend, 1)} deg, off hinge ${fmt(maxOff, 4)} deg; lowest toe ${fmt(minToe * 100, 2)} cm, lowest ankle ${fmt(minAnkle * 100, 2)} cm`);
    expect(minBend).toBeGreaterThan(2);
    expect(maxBend).toBeLessThan(150);
    expect(maxOff).toBeLessThan(0.01);
    expect(minToe).toBeGreaterThan(-0.005);
    expect(minAnkle).toBeGreaterThan(0.05);
  });

  // Changed in step 3. Until then this test was "standing still holds a neutral stance: both feet down, nothing moving":
  // it asserted both feet planted through the standing segment of trace 1 and every joint's local rotation identical
  // (to 9 decimals) at its first and last step, a frozen pose. Step 3 adds standing life (a slow weight shift from foot
  // to foot and breathing, as the plan asks), so the pose is no longer frozen. The bar is now: both feet planted and
  // unmoved, every joint turning under 1 degree a step, and the lean under 1 degree.
  it('standing still: both feet stay down where they are, and the body only breathes and shifts its weight slowly', () => {
    const { rec } = run(TRACE_1);
    const standing = [...Array(rec.n).keys()].filter((e) => rec.segment[e] === 'stand');
    const a = standing[0]!;
    let maxTurn = 0;
    for (const e of standing) {
      expect(rec.contact[e * 2]).toBe(1);
      expect(rec.contact[e * 2 + 1]).toBe(1);
      for (let c = 0; c < 6; c++) expect(rec.ankle[e * 6 + c]).toBeCloseTo(rec.ankle[a * 6 + c]!, 9);
      expect(leanAt(rec, e).deg).toBeLessThan(1);
    }
    for (const e of standing.slice(1)) {
      const t = jointTurnBetween(rec, e - 1, e);
      maxTurn = Math.max(maxTurn, t);
    }
    console.log(`[gait] standing: largest joint turn ${fmt(maxTurn, 3)} deg a step`);
    expect(maxTurn).toBeLessThan(1);
  });

  it('is deterministic: the same trace gives the same poses', () => {
    const steps = runTrace(TRACE_6_JUMPS);
    const a = recordMotion(TRACE_6_JUMPS, steps, skel);
    const b = recordMotion(TRACE_6_JUMPS, steps, skel);
    expect(Array.from(a.local)).toEqual(Array.from(b.local));
    expect(Array.from(a.ankle)).toEqual(Array.from(b.ankle));
  });

  it('a taller player keeps every bar too', () => {
    const tall = makeSkeleton(1.95, 1.1);
    const steps = runTrace(TRACE_1);
    const rec = recordMotion(TRACE_1, steps, tall);
    for (const c of contacts(rec)) expect(c.slip).toBeLessThan(0.03);
    for (const s of strides(rec)) expect(s.error).toBeLessThan(0.05);
    expect(maxJointTurn(rec).deg).toBeLessThanOrEqual(25);
  });

  it('the solver allocates nothing it keeps between steps (same arrays every step)', () => {
    const loco = new Locomotion(skel);
    loco.reset(0, 0, 0);
    const local = loco.pose.local;
    const pos = loco.fk.pos;
    for (let i = 0; i < 120; i++) loco.step(i * 0.1, 0, 0, 6);
    expect(loco.pose.local).toBe(local);
    expect(loco.fk.pos).toBe(pos);
  });
});
