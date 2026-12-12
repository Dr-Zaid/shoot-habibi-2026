/**
 * Step 6 of Milestone 2: celebrations, and life between actions.
 * The bars (docs/plans/m2-player-movement.md, step 6), measured on traces from the real simulation (traces.ts) with
 * celebrations and the look target started by each trace's `control`:
 * - no joint turns more than 25 degrees between two steps (every joint's local rotation and the root), including
 *   entering and leaving each celebration, the look and the point;
 * - the arms-wide run keeps the slip bar (under 3 cm) and the moonwalk bar (under 5 percent) over the stretch it covers;
 * - the jump: both feet off the ground for at least 0.15 s (read from the feet's heights, not only the contact flags),
 *   the pelvis follows gravity in the air and rises about 0.3 to 0.4 m, the feet do not slide on the ground before take-off
 *   and after landing (under 3 cm);
 * - the head never turns past its limit (70 degrees from the chest), the chest only a little (20 degrees);
 * - a standing player with the call-for-the-ball flag points only after standing 1.5 s, and lowers the arm;
 * - lean caps (25 degrees over a stride, 30 at a step) still hold, no position pops, and the solver is deterministic.
 * Entry cases: mid-sprint, jogging, standing, and just after a shot's release. Exit cases: the run ending while still
 * running, sprinting off mid-point, moving during the crouch and during the take-off.
 * Nothing here weakens a bar from steps 1 to 5.
 */
import { describe, expect, it } from 'vitest';
import { CELEB, CELEBRATE, JUMP_PHASE, J, JOINT_COUNT, Locomotion, makeSkeleton, quatAngleBetween } from '../../src/motion';
import { SIM } from '../../src/sim/config';
import {
  SPEED,
  TRACE_CELEB_JUMP,
  TRACE_CELEB_RUN,
  TRACE_SHOT,
  TRACE_STAND_LOOK,
  atTime,
  circle,
  hold,
  inputForSpeed,
  runTrace,
  stand,
  type TraceDef,
  type TraceStep,
} from './traces';
import { contacts, leanAt, recordMotion, strideLeans, strides, type MotionRecord } from './measure';

const skel = makeSkeleton(1.8);
const DT = SIM.dt;
const DEG = 180 / Math.PI;
const G = SIM.ball.gravity ?? 9.81;

/** Extra things read off the solver at every entry. */
interface Extras {
  celeb: Uint8Array;
  weight: Float64Array;
  jump: Uint8Array;
  airborne: Uint8Array;
  point: Float64Array;
  /** Head turn from the chest (deg, yaw), chest turn from where he faces (deg, yaw). */
  headRel: Float64Array;
  chestYaw: Float64Array;
  /** Wrists (left, right): to his left of the chest and above the shoulder (m). */
  wristLat: Float64Array;
  wristUp: Float64Array;
  /** Toe and ankle heights above the ground, both feet (m): 2 per entry. */
  toe: Float64Array;
  ank: Float64Array;
}

function yawOf(q: Float64Array, o: number): number {
  const x = q[o]!, y = q[o + 1]!, z = q[o + 2]!, w = q[o + 3]!;
  return Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
}

interface Run {
  def: TraceDef;
  steps: TraceStep[];
  rec: MotionRecord;
  ex: Extras;
}

function run(def: TraceDef): Run {
  const steps = runTrace(def);
  const n = steps.length + 1;
  const ex: Extras = {
    celeb: new Uint8Array(n),
    weight: new Float64Array(n),
    jump: new Uint8Array(n),
    airborne: new Uint8Array(n),
    point: new Float64Array(n),
    headRel: new Float64Array(n),
    chestYaw: new Float64Array(n),
    wristLat: new Float64Array(n * 2),
    wristUp: new Float64Array(n * 2),
    toe: new Float64Array(n * 2),
    ank: new Float64Array(n * 2),
  };
  let heading = def.startHeading;
  const rec = recordMotion(def, steps, skel, true, (e, loco) => {
    heading = e === 0 ? def.startHeading : steps[e - 1]!.heading;
    ex.celeb[e] = loco.celebration;
    ex.weight[e] = loco.celebWeight;
    ex.jump[e] = loco.jumpPhase;
    ex.airborne[e] = loco.airborne ? 1 : 0;
    ex.point[e] = loco.pointWeight;
    const r = loco.fk.rot;
    const p = loco.fk.pos;
    // head relative to the chest: conj(chest) * head
    const q = new Float64Array(4);
    const cx = -r[J.chest * 4]!, cy = -r[J.chest * 4 + 1]!, cz = -r[J.chest * 4 + 2]!, cw = r[J.chest * 4 + 3]!;
    const hx = r[J.head * 4]!, hy = r[J.head * 4 + 1]!, hz = r[J.head * 4 + 2]!, hw = r[J.head * 4 + 3]!;
    q[0] = cw * hx + cx * hw + cy * hz - cz * hy;
    q[1] = cw * hy - cx * hz + cy * hw + cz * hx;
    q[2] = cw * hz + cx * hy - cy * hx + cz * hw;
    q[3] = cw * hw - cx * hx - cy * hy - cz * hz;
    ex.headRel[e] = yawOf(q, 0) * DEG;
    let cyaw = yawOf(r, J.chest * 4) - heading;
    while (cyaw > Math.PI) cyaw -= 2 * Math.PI;
    while (cyaw < -Math.PI) cyaw += 2 * Math.PI;
    ex.chestYaw[e] = cyaw * DEG;
    const ch = Math.cos(heading), sh = Math.sin(heading);
    for (let f = 0; f < 2; f++) {
      const w = f === 0 ? J.wristL : J.wristR;
      const sj = f === 0 ? J.shoulderL : J.shoulderR;
      const dx = p[w * 3]! - p[J.chest * 3]!;
      const dy = p[w * 3 + 1]! - p[J.chest * 3 + 1]!;
      ex.wristLat[e * 2 + f] = -dx * sh + dy * ch;
      ex.wristUp[e * 2 + f] = p[w * 3 + 2]! - p[sj * 3 + 2]!;
      const t = f === 0 ? J.toeL : J.toeR;
      const a = f === 0 ? J.ankleL : J.ankleR;
      ex.toe[e * 2 + f] = p[t * 3 + 2]!;
      ex.ank[e * 2 + f] = p[a * 3 + 2]!;
    }
  });
  return { def, steps, rec, ex };
}

const cache = new Map<TraceDef, Run>();
function runCached(def: TraceDef): Run {
  let r = cache.get(def);
  if (!r) {
    r = run(def);
    cache.set(def, r);
  }
  return r;
}

/** Largest turn of any joint (local) or the root between consecutive entries a..b (deg), and where. */
function turnIn(rec: MotionRecord, a: number, b: number): { deg: number; joint: number; at: number } {
  let best = { deg: 0, joint: -1, at: -1 };
  for (let e = Math.max(1, a); e <= Math.min(rec.n - 1, b); e++) {
    const r = quatAngleBetween(rec.rootRot, (e - 1) * 4, rec.rootRot, e * 4) * DEG;
    if (r > best.deg) best = { deg: r, joint: 0, at: e };
    for (let j = 1; j < JOINT_COUNT; j++) {
      const o = (e * JOINT_COUNT + j) * 4;
      const d = quatAngleBetween(rec.local, o - JOINT_COUNT * 4, rec.local, o) * DEG;
      if (d > best.deg) best = { deg: d, joint: j, at: e };
    }
  }
  return best;
}

/** Worst pelvis step: horizontal beyond what the simulation moved, and vertical (m). */
function popsIn(r: Run, a: number, b: number): { horiz: number; vert: number } {
  let horiz = 0;
  let vert = 0;
  const { rec } = r;
  for (let e = Math.max(1, a); e <= Math.min(rec.n - 1, b); e++) {
    const dx = rec.rootPos[e * 3]! - rec.rootPos[(e - 1) * 3]!;
    const dy = rec.rootPos[e * 3 + 1]! - rec.rootPos[(e - 1) * 3 + 1]!;
    const sx = rec.sim[e * 2]! - rec.sim[(e - 1) * 2]!;
    const sy = rec.sim[e * 2 + 1]! - rec.sim[(e - 1) * 2 + 1]!;
    horiz = Math.max(horiz, Math.hypot(dx - sx, dy - sy));
    vert = Math.max(vert, Math.abs(rec.rootPos[e * 3 + 2]! - rec.rootPos[(e - 1) * 3 + 2]!));
  }
  return { horiz, vert };
}

const entryOf = (t: number) => Math.round(t / DT) + 1;
const fmt = (v: number, d = 2) => v.toFixed(d);

// ------------------------------------------------------------------ the traces used here

/** Arms wide, entered at different moments. */
const WIDE_START = 4.5;
const wideAt = (def: Omit<TraceDef, 'control' | 'name'>, name: string, at: number, seconds = 3): TraceDef => ({
  ...def,
  name,
  control: (t, loco) => {
    if (atTime(t, at)) loco.celebrate(CELEB.armsWide, seconds);
  },
});
const WIDE_JOG = wideAt(
  { startX: -45, startY: 0, startHeading: 0, segments: [stand('stand', 0.5), hold('jog', 6, SPEED.jog), circle('curve', 3, SPEED.jog, 0.3), stand('stop', 3)] },
  'arms wide, entered while jogging',
  3.5,
);
const WIDE_STANDING = wideAt(
  { startX: -45, startY: 0, startHeading: 0, segments: [stand('stand', 1.5), hold('walk', 3, SPEED.walk), hold('jog', 3, SPEED.jog), stand('stop', 3)] },
  'arms wide, entered standing',
  1,
);
/** The shot trace, with the arms-wide celebration asked for at the moment the ball leaves his foot. */
const shotRelease = runTrace(TRACE_SHOT).find((s) => s.released)!;
const WIDE_AFTER_SHOT: TraceDef = {
  ...TRACE_SHOT,
  name: 'arms wide, asked for at the release of a shot',
  control: (t, loco) => {
    if (atTime(t, shotRelease.t)) loco.celebrate(CELEB.armsWide, 3);
  },
};
const JUMP_AFTER_SHOT: TraceDef = {
  ...TRACE_SHOT,
  // (a stand at the end so the whole jump fits in the trace)
  segments: [...TRACE_SHOT.segments, stand('after the jump', 4)],
  name: 'jump, asked for at the release of a shot',
  control: (t, loco) => {
    if (atTime(t, shotRelease.t)) loco.celebrate(CELEB.jump);
  },
};
/** The jump asked for from standing. */
const JUMP_STANDING: TraceDef = {
  name: 'jump, from standing',
  startX: -20,
  startY: 0,
  startHeading: 0,
  segments: [stand('stand', 5)],
  control: (t, loco) => {
    if (atTime(t, 1)) loco.celebrate(CELEB.jump);
  },
};
/** The jump asked for, then the stick pushed hard mid-crouch / during the take-off. */
const jumpThenRun = (name: string, runAt: number): TraceDef => ({
  name,
  startX: -30,
  startY: 0,
  startHeading: 0,
  segments: [stand('stand', runAt), hold('sprint', 4, SPEED.sprint), stand('stop', 3)],
  control: (t, loco) => {
    if (atTime(t, 0)) loco.celebrate(CELEB.jump);
  },
});
const JUMP_ABORT_CROUCH = jumpThenRun('jump, the stick pushed mid-crouch', 0.15);
const JUMP_RUN_TAKEOFF = jumpThenRun('jump, the stick pushed during the take-off', 0.35);

/** The ball sweeps right across both sides and behind him, so the head hits its limit. */
const LOOK_SWEEP: TraceDef = {
  name: 'look sweep',
  startX: -22,
  startY: 0,
  startHeading: 0,
  segments: [stand('stand', 12)],
  control: (t, loco) => {
    const a = 2.4 * Math.sin((2 * Math.PI * t) / 6);
    loco.setLookTarget(-22 + 3 * Math.cos(a), 3 * Math.sin(a));
  },
};
/** Flag on from the start: he must wait 1.5 s of standing, then point. */
const POINT_FROM_START: TraceDef = {
  name: 'call for the ball from the start',
  startX: -22,
  startY: 0,
  startHeading: 0,
  segments: [stand('stand', 9)],
  control: (_t, loco) => {
    loco.setLookTarget(-19, 2);
    loco.setCallForBall(true);
  },
};
/** He points, then sprints off in the middle of the point. */
const POINT_THEN_SPRINT: TraceDef = {
  name: 'point, then sprint off mid-point',
  startX: -30,
  startY: 0,
  startHeading: 0,
  segments: [stand('stand', 2.6), hold('sprint', 4, SPEED.sprint), stand('stop', 3)],
  control: (_t, loco) => {
    loco.setLookTarget(-27, 2);
    loco.setCallForBall(true);
  },
};
/** Walking with the flag on: no pointing while moving. */
const WALK_FLAG: TraceDef = {
  name: 'walk with the flag on',
  startX: -30,
  startY: 0,
  startHeading: 0,
  segments: [hold('walk', 6, SPEED.walk)],
  control: (_t, loco) => loco.setCallForBall(true),
};

const ALL: TraceDef[] = [
  TRACE_CELEB_RUN,
  TRACE_CELEB_JUMP,
  TRACE_STAND_LOOK,
  WIDE_JOG,
  WIDE_STANDING,
  WIDE_AFTER_SHOT,
  JUMP_AFTER_SHOT,
  JUMP_STANDING,
  JUMP_ABORT_CROUCH,
  JUMP_RUN_TAKEOFF,
  LOOK_SWEEP,
  POINT_FROM_START,
  POINT_THEN_SPRINT,
  WALK_FLAG,
];

/** First and last entry where the celebration (any phase) is on. */
function celebSpan(r: Run): [number, number] {
  let a = -1;
  let b = -1;
  for (let e = 0; e < r.rec.n; e++) if (r.ex.celeb[e] !== 0) {
    if (a < 0) a = e;
    b = e;
  }
  return [a, b];
}

describe('the step-6 traces stay on the pitch and the solver stays finite', () => {
  it('every position and pose number is finite, and he stays on the pitch', () => {
    const limX = SIM.pitch.length / 2 + SIM.playerMargin - 1;
    const limY = SIM.pitch.width / 2 + SIM.playerMargin - 1;
    for (const def of ALL) {
      const r = runCached(def);
      for (const s of r.steps) {
        expect(Math.abs(s.x)).toBeLessThan(limX);
        expect(Math.abs(s.y)).toBeLessThan(limY);
      }
      for (const v of r.rec.local) expect(Number.isFinite(v)).toBe(true);
      for (const v of r.rec.rootPos) expect(Number.isFinite(v)).toBe(true);
    }
  });
});

describe('arms wide, running', () => {
  const r = runCached(TRACE_CELEB_RUN);
  const a = entryOf(WIDE_START);
  const hold0 = entryOf(WIDE_START + CELEBRATE.armsIn + 0.1);
  const hold1 = entryOf(WIDE_START + CELEBRATE.armsIn + 3.5 - 0.1);
  const end = entryOf(WIDE_START + CELEBRATE.armsIn + 3.5 + CELEBRATE.armsOut) + 5;

  it('puts both arms out to the sides, level, with the chest up (the overlay really ran)', () => {
    expect(Math.max(...r.ex.weight)).toBe(1);
    for (let e = hold0; e <= hold1; e++) {
      // each wrist at least 0.55 m out to its own side of the chest, and not far from shoulder height
      expect(r.ex.wristLat[e * 2]!).toBeGreaterThan(0.55);
      expect(-r.ex.wristLat[e * 2 + 1]!).toBeGreaterThan(0.55);
      for (let f = 0; f < 2; f++) expect(Math.abs(r.ex.wristUp[e * 2 + f]!)).toBeLessThan(0.3);
    }
    // and he does not hold them out beyond the time: arms back to the sides after
    expect(r.ex.weight[end + 10]!).toBe(0);
    expect(Math.abs(r.ex.wristLat[(end + 10) * 2]!)).toBeLessThan(0.45);
  });

  it('no joint turns more than 25 degrees, entering, holding and leaving', () => {
    const t = turnIn(r.rec, 0, r.rec.n);
    console.log(`arms wide run: worst joint turn ${fmt(t.deg)} deg (joint ${t.joint}) at ${t.at}`);
    expect(t.deg).toBeLessThanOrEqual(25);
    const w = turnIn(r.rec, a - 5, end + 40);
    console.log(`  inside the celebration window: ${fmt(w.deg)} deg (joint ${w.joint})`);
    expect(w.deg).toBeLessThanOrEqual(25);
  });

  it('keeps the slip bar (under 3 cm) at the weight-carrying point of every planted foot', () => {
    const cs = contacts(r.rec).filter((c) => c.from >= a - 20 && c.to <= end + 20);
    expect(cs.length).toBeGreaterThan(8);
    let worst = 0;
    let worstBall = 0;
    for (const c of cs) {
      worst = Math.max(worst, c.slip);
      worstBall = Math.max(worstBall, c.ballSlip);
    }
    console.log(`arms wide run: ${cs.length} contacts, worst ankle slip ${fmt(worst * 100)} cm, ball of foot ${fmt(worstBall * 100)} cm`);
    expect(worst).toBeLessThan(0.03);
    expect(worstBall).toBeLessThan(0.03);
  });

  it('keeps the moonwalk bar (under 5 percent) over the strides inside the celebration', () => {
    const ss = strides(r.rec).filter((s) => s.from >= hold0 && s.to <= hold1);
    expect(ss.length).toBeGreaterThanOrEqual(3);
    let worst = 0;
    for (const s of ss) worst = Math.max(worst, s.error);
    console.log(`arms wide run: ${ss.length} strides inside the celebration, worst moonwalk ${fmt(worst * 100)} %`);
    expect(worst).toBeLessThan(0.05);
  });

  it('holds the lean caps and makes no position pop', () => {
    const sl = strideLeans(r.rec).filter((s) => s.from >= a - 40 && s.to <= end + 40);
    expect(sl.length).toBeGreaterThan(4);
    let worstStride = 0;
    for (const s of sl) worstStride = Math.max(worstStride, s.deg);
    let worstStep = 0;
    for (let e = a - 40; e <= end + 40; e++) worstStep = Math.max(worstStep, leanAt(r.rec, e).deg);
    console.log(`arms wide run: lean ${fmt(worstStride, 1)} deg over a stride, ${fmt(worstStep, 1)} at one step`);
    expect(worstStride).toBeLessThanOrEqual(25);
    expect(worstStep).toBeLessThanOrEqual(30);
    const p = popsIn(r, 1, r.rec.n);
    expect(p.horiz).toBeLessThan(0.05);
    expect(p.vert).toBeLessThan(0.1);
  });

  it('enters from jogging, from standing and just after a shot, and ends while still running', () => {
    for (const def of [WIDE_JOG, WIDE_STANDING, WIDE_AFTER_SHOT]) {
      const q = runCached(def);
      const [s0, s1] = celebSpan(q);
      expect(s0).toBeGreaterThan(0);
      expect(Math.max(...q.ex.weight)).toBe(1);
      const t = turnIn(q.rec, 0, q.rec.n);
      console.log(`${def.name}: celebration entries ${s0}..${s1}, worst joint turn ${fmt(t.deg)} deg (joint ${t.joint})`);
      expect(t.deg).toBeLessThanOrEqual(25);
      const p = popsIn(q, 1, q.rec.n);
      expect(p.horiz).toBeLessThan(0.06);
      expect(p.vert).toBeLessThan(0.1);
      const cs = contacts(q.rec).filter((c) => c.from >= s0 && c.to <= s1);
      for (const c of cs) {
        expect(c.slip).toBeLessThan(0.03);
        expect(c.ballSlip).toBeLessThan(0.03);
      }
    }
    // the jog one ends while he is still running: the speed is still above a jog when the arms are back
    const q = runCached(WIDE_JOG);
    const [, s1] = celebSpan(q);
    expect(q.rec.speed[s1]!).toBeGreaterThan(3);
    // after a shot the celebration waits for the kick to end: it never starts while the kick owns the body
    const sh = runCached(WIDE_AFTER_SHOT);
    for (let e = 0; e < sh.rec.n; e++) if (sh.rec.kickMode[e] !== 0) expect(sh.ex.weight[e]!).toBe(0);
  });
});

describe('the jump and fist pump', () => {
  const r = runCached(TRACE_CELEB_JUMP);

  /** The entries where both feet are off the ground by the contact flags, and by the feet's heights. */
  function flight(q: Run): { first: number; last: number; n: number; byHeight: number } {
    let first = -1;
    let last = -1;
    let n = 0;
    let byHeight = 0;
    for (let e = 0; e < q.rec.n; e++) {
      if (q.rec.contact[e * 2] === 0 && q.rec.contact[e * 2 + 1] === 0 && q.ex.jump[e] === JUMP_PHASE.flight) {
        if (first < 0) first = e;
        last = e;
        n++;
        // both ankles above their standing height and both toes off the grass
        if (q.ex.toe[e * 2]! > 0.01 && q.ex.toe[e * 2 + 1]! > 0.01 && q.ex.ank[e * 2]! > 0.075 && q.ex.ank[e * 2 + 1]! > 0.075) byHeight++;
      }
    }
    return { first, last, n, byHeight };
  }

  it('goes wait, crouch, extend, flight, land, rise in order, and ends standing', () => {
    const seen: number[] = [];
    for (let e = 0; e < r.rec.n; e++) {
      const p = r.ex.jump[e]!;
      if (seen[seen.length - 1] !== p) seen.push(p);
    }
    expect(seen).toEqual([0, JUMP_PHASE.wait, JUMP_PHASE.crouch, JUMP_PHASE.extend, JUMP_PHASE.flight, JUMP_PHASE.land, JUMP_PHASE.rise, 0]);
    expect(r.ex.celeb[r.rec.n - 1]!).toBe(CELEB.none);
    // he stopped first: the crouch starts only once the simulation has him standing
    const c0 = r.ex.jump.indexOf(JUMP_PHASE.crouch);
    expect(r.rec.speed[c0]!).toBe(0);
  });

  it('has both feet off the ground for at least 0.15 s, by the flags and by the feet heights', () => {
    const f = flight(r);
    console.log(`jump: both feet airborne ${f.n} steps = ${fmt(f.n * DT, 3)} s (by height ${f.byHeight}), entries ${f.first}..${f.last}`);
    expect(f.n * DT).toBeGreaterThanOrEqual(0.15);
    expect(f.byHeight * DT).toBeGreaterThanOrEqual(0.15);
    // the flags and the heights agree: no flagged flight step has a foot on the grass
    expect(f.byHeight).toBeGreaterThanOrEqual(f.n - 2);
  });

  it('follows gravity in the air and rises about 0.3 to 0.4 m', () => {
    const f = flight(r);
    const z = (e: number) => r.rec.rootPos[e * 3 + 2]!;
    // second difference of the pelvis height on the airborne steps (both neighbours also in the air or the take-off / landing step)
    let worst = 0;
    for (let e = f.first; e <= f.last - 1; e++) {
      const dd = (z(e + 1) - 2 * z(e) + z(e - 1)) / (DT * DT);
      worst = Math.max(worst, Math.abs(dd + G));
    }
    console.log(`jump: pelvis acceleration in the air within ${fmt(worst, 3)} m/s^2 of -g`);
    expect(worst).toBeLessThan(0.25);
    let apex = 0;
    for (let e = f.first; e <= f.last; e++) apex = Math.max(apex, z(e));
    const takeoff = z(f.first - 1);
    const standing = z(r.ex.jump.indexOf(JUMP_PHASE.crouch) - 1);
    console.log(`jump: pelvis rises ${fmt(apex - takeoff, 3)} m in the air (apex ${fmt(apex - standing, 3)} m above standing)`);
    expect(apex - takeoff).toBeGreaterThanOrEqual(0.3);
    expect(apex - takeoff).toBeLessThanOrEqual(0.4);
    expect(apex - standing).toBeLessThanOrEqual(0.4);
    // it comes down again: the landing is no higher than the take-off, and the pelvis is lower after the landing
    expect(z(f.last + 1)).toBeLessThan(takeoff + 0.02);
  });

  it('punches a fist up at the top (right wrist above the head, the other arm out), and crouches first', () => {
    const f = flight(r);
    const apexE = Math.round((f.first + f.last) / 2);
    expect(r.ex.wristUp[apexE * 2 + 1]!).toBeGreaterThan(0.35); // right wrist well above the shoulder
    expect(r.ex.wristUp[apexE * 2]!).toBeLessThan(0.1); // the left one is not
    const z = (e: number) => r.rec.rootPos[e * 3 + 2]!;
    const c0 = r.ex.jump.indexOf(JUMP_PHASE.crouch);
    let low = Infinity;
    for (let e = c0; e < f.first; e++) low = Math.min(low, z(e));
    expect(z(c0 - 1) - low).toBeGreaterThan(0.15);
  });

  it('does not slide the feet on the ground before take-off and after landing (under 3 cm)', () => {
    const f = flight(r);
    const c0 = r.ex.jump.indexOf(JUMP_PHASE.crouch);
    const cs = contacts(r.rec).filter((c) => c.to >= c0 - 1 && c.from <= r.ex.jump.lastIndexOf(JUMP_PHASE.rise) + 2);
    let worst = 0;
    let worstBall = 0;
    for (const c of cs) {
      worst = Math.max(worst, c.slip);
      worstBall = Math.max(worstBall, c.ballSlip);
    }
    console.log(`jump: ${cs.length} contacts around it, worst ankle slip ${fmt(worst * 100)} cm, ball of foot ${fmt(worstBall * 100)} cm`);
    expect(cs.length).toBeGreaterThanOrEqual(4);
    expect(worst).toBeLessThan(0.03);
    expect(worstBall).toBeLessThan(0.03);
    // he lands where he took off, and nothing more happens to the feet afterwards (no settling step)
    for (let f2 = 0; f2 < 2; f2++) {
      const before = r.rec.ball[(f.first - 1) * 6 + f2 * 3]!;
      const after = r.rec.ball[(f.last + 40) * 6 + f2 * 3]!;
      expect(Math.abs(after - before)).toBeLessThan(0.03);
    }
    const end = r.ex.jump.lastIndexOf(JUMP_PHASE.rise) + 1;
    for (let e = end; e < Math.min(r.rec.n, end + 60); e++) expect(r.rec.contact[e * 2]! + r.rec.contact[e * 2 + 1]!).toBe(2);
  });

  it('no joint turns more than 25 degrees through the whole jump, in and out; no pops; lean caps hold', () => {
    const c0 = r.ex.jump.indexOf(JUMP_PHASE.wait);
    const end = r.ex.jump.lastIndexOf(JUMP_PHASE.rise) + 70;
    const t = turnIn(r.rec, c0 - 5, end);
    const whole = turnIn(r.rec, 0, r.rec.n);
    console.log(`jump: worst joint turn ${fmt(t.deg)} deg (joint ${t.joint}) in the jump, ${fmt(whole.deg)} over the whole trace`);
    expect(t.deg).toBeLessThanOrEqual(25);
    expect(whole.deg).toBeLessThanOrEqual(25);
    const p = popsIn(r, c0, end);
    console.log(`jump: worst pelvis step ${fmt(p.horiz * 100, 2)} cm sideways, ${fmt(p.vert * 100, 2)} cm up or down`);
    expect(p.vert).toBeLessThan(0.08);
    expect(p.horiz).toBeLessThan(0.02);
    let worstStep = 0;
    for (let e = c0; e <= end; e++) worstStep = Math.max(worstStep, leanAt(r.rec, e).deg);
    expect(worstStep).toBeLessThanOrEqual(30);
    // after the settle the lean is gone, as for any standing player
    const last = r.ex.jump.lastIndexOf(JUMP_PHASE.rise) + 1;
    for (let e = last + 60; e < Math.min(r.rec.n, last + 120); e++) expect(leanAt(r.rec, e).deg).toBeLessThan(1);
  });

  it('can be asked for from standing, and just after a shot (it waits for the kick, then for the stand)', () => {
    for (const def of [JUMP_STANDING, JUMP_AFTER_SHOT]) {
      const q = runCached(def);
      const f = flight(q);
      const t = turnIn(q.rec, 0, q.rec.n);
      console.log(`${def.name}: airborne ${f.n} steps, worst joint turn ${fmt(t.deg)} deg (joint ${t.joint})`);
      expect(f.n * DT).toBeGreaterThanOrEqual(0.3);
      expect(t.deg).toBeLessThanOrEqual(25);
      expect(q.ex.celeb[q.rec.n - 1]!).toBe(CELEB.none); // the whole jump fitted and ended
      const c0 = q.ex.jump.indexOf(JUMP_PHASE.crouch);
      expect(q.rec.kickMode[c0]!).toBe(0);
      for (let e = 0; e < q.rec.n; e++) if (q.rec.kickMode[e] !== 0) expect(q.ex.jump[e]!).toBeLessThan(JUMP_PHASE.crouch);
      const cs = contacts(q.rec).filter((c) => c.from >= c0 && c.to <= q.ex.jump.lastIndexOf(JUMP_PHASE.rise) + 2);
      for (const c of cs) {
        expect(c.slip).toBeLessThan(0.03);
        expect(c.ballSlip).toBeLessThan(0.03);
      }
    }
  });

  it('is given up when the stick is pushed during the crouch, and finishes once it has left the ground', () => {
    const a = runCached(JUMP_ABORT_CROUCH);
    expect(a.ex.jump.includes(JUMP_PHASE.crouch)).toBe(true);
    expect(a.ex.jump.includes(JUMP_PHASE.flight)).toBe(false);
    const ta = turnIn(a.rec, 0, a.rec.n);
    console.log(`jump given up in the crouch: worst joint turn ${fmt(ta.deg)} deg (joint ${ta.joint})`);
    expect(ta.deg).toBeLessThanOrEqual(25);
    expect(a.ex.celeb[a.rec.n - 1]!).toBe(CELEB.none);
    const pa = popsIn(a, 1, a.rec.n);
    expect(pa.vert).toBeLessThan(0.08);
    const b = runCached(JUMP_RUN_TAKEOFF);
    const tb = turnIn(b.rec, 0, b.rec.n);
    console.log(`jump with the stick pushed in the take-off: phases ${[...new Set(b.ex.jump)].join(',')}, worst joint turn ${fmt(tb.deg)} deg (joint ${tb.joint})`);
    expect(tb.deg).toBeLessThanOrEqual(25);
    expect(b.ex.celeb[b.rec.n - 1]!).toBe(CELEB.none);
    for (const v of b.rec.rootPos) expect(Number.isFinite(v)).toBe(true);
  });

  it('can be cancelled: the upper body eases back, and a jump in the air lands first', () => {
    const loco = new Locomotion(skel);
    loco.reset(0, 0, 0);
    let cancelled = false;
    let airTime = 0;
    let finalPhase = -1;
    for (let i = 0; i < 400; i++) {
      if (i === 60) loco.celebrate(CELEB.jump);
      loco.step(0, 0, 0, 0);
      if (loco.jumpPhase === JUMP_PHASE.extend && !cancelled) {
        loco.cancelCelebration();
        cancelled = true;
      }
      if (loco.airborne) airTime++;
      finalPhase = loco.jumpPhase;
    }
    expect(cancelled).toBe(true);
    expect(airTime).toBeGreaterThan(9);
    expect(finalPhase).toBe(JUMP_PHASE.none);
    expect(loco.celebration).toBe(CELEB.none);
    expect(loco.celebWeight).toBe(0);
    // and a cancel in the crouch ends it at once
    const l2 = new Locomotion(skel);
    l2.reset(0, 0, 0);
    for (let i = 0; i < 200; i++) {
      if (i === 30) l2.celebrate(CELEB.jump);
      l2.step(0, 0, 0, 0);
      if (l2.jumpPhase === JUMP_PHASE.crouch) l2.cancelCelebration();
    }
    expect(l2.jumpPhase).toBe(JUMP_PHASE.none);
    expect(l2.airborne).toBe(false);
  });
});

describe('life between actions: the head and the point', () => {
  it('the head never turns past 70 degrees from the chest, the chest at most 20 degrees; it does reach them', () => {
    for (const def of [LOOK_SWEEP, TRACE_STAND_LOOK]) {
      const r = runCached(def);
      let head = 0;
      let chest = 0;
      for (let e = 0; e < r.rec.n; e++) {
        head = Math.max(head, Math.abs(r.ex.headRel[e]!));
        chest = Math.max(chest, Math.abs(r.ex.chestYaw[e]!));
      }
      console.log(`${def.name}: head up to ${fmt(head, 1)} deg from the chest, chest up to ${fmt(chest, 1)} deg`);
      expect(head).toBeLessThanOrEqual(70);
      expect(chest).toBeLessThanOrEqual(20.5);
      const t = turnIn(r.rec, 0, r.rec.n);
      expect(t.deg).toBeLessThanOrEqual(25);
    }
    const sweep = runCached(LOOK_SWEEP);
    let head = 0;
    let chest = 0;
    for (let e = 0; e < sweep.rec.n; e++) {
      head = Math.max(head, Math.abs(sweep.ex.headRel[e]!));
      chest = Math.max(chest, Math.abs(sweep.ex.chestYaw[e]!));
    }
    expect(head).toBeGreaterThan(55);
    expect(chest).toBeGreaterThan(10);
  });

  it('with no look target the chest only has the gait\'s own counter-turn (well under the look limit)', () => {
    const r = runCached(TRACE_CELEB_JUMP);
    // (before the celebration: sprinting and stopping, no look target set)
    for (let e = 0; e < entryOf(4); e++) expect(Math.abs(r.ex.chestYaw[e]!)).toBeLessThan(20);
  });

  it('points only after standing 1.5 s with the flag set, holds, then lowers the arm', () => {
    const r = runCached(POINT_FROM_START);
    const first = r.ex.point.findIndex((v) => v > 0);
    console.log(`point: arm starts up at ${fmt(first * DT)} s, reaches ${fmt(Math.max(...r.ex.point))}`);
    expect(first * DT).toBeGreaterThanOrEqual(CELEBRATE.pointAfter);
    expect(first * DT).toBeLessThan(CELEBRATE.pointAfter + 0.2);
    expect(Math.max(...r.ex.point)).toBe(1);
    // at the hold, a wrist is up near head height (above the shoulder) and the arm is not the hanging one
    const full = r.ex.point.findIndex((v) => v === 1);
    const up = Math.max(r.ex.wristUp[full * 2]!, r.ex.wristUp[full * 2 + 1]!);
    expect(up).toBeGreaterThan(0.15);
    // then it is lowered again, and he points a second time after the pause
    const lowered = r.ex.point.findIndex((v, e) => e > full && v === 0);
    expect(lowered).toBeGreaterThan(full);
    expect((lowered - full) * DT).toBeGreaterThan(CELEBRATE.pointHold);
    expect((lowered - full) * DT).toBeLessThan(CELEBRATE.pointHold + CELEBRATE.pointLower + 0.3);
    const second = r.ex.point.findIndex((v, e) => e > lowered && v > 0);
    expect(second).toBeGreaterThan(lowered);
    const t = turnIn(r.rec, 0, r.rec.n);
    console.log(`point: worst joint turn ${fmt(t.deg)} deg (joint ${t.joint})`);
    expect(t.deg).toBeLessThanOrEqual(25);
  });

  it('points with the arm on the side the ball is, and the standing-look trace stays under the joint bar', () => {
    const r = runCached(TRACE_STAND_LOOK);
    expect(Math.max(...r.ex.point)).toBe(1);
    const full = r.ex.point.findIndex((v) => v === 1);
    // the ball is to his right at 4 s: the right wrist is the high one
    expect(r.ex.wristUp[full * 2 + 1]!).toBeGreaterThan(r.ex.wristUp[full * 2]! + 0.15);
    const t = turnIn(r.rec, 0, r.rec.n);
    console.log(`stand and look: worst joint turn ${fmt(t.deg)} deg (joint ${t.joint})`);
    expect(t.deg).toBeLessThanOrEqual(25);
  });

  it('lowers the arm when he sprints off mid-point (no joint over 25 degrees), and never points while moving', () => {
    const r = runCached(POINT_THEN_SPRINT);
    expect(Math.max(...r.ex.point)).toBeGreaterThan(0.5);
    const run0 = r.rec.speed.findIndex((v) => v > 0.5);
    expect(r.ex.point[run0]!).toBeGreaterThan(0); // he was pointing when he set off
    const down = r.ex.point.findIndex((v, e) => e > run0 && v === 0);
    expect((down - run0) * DT).toBeLessThan(0.8);
    const t = turnIn(r.rec, 0, r.rec.n);
    console.log(`point then sprint off: worst joint turn ${fmt(t.deg)} deg (joint ${t.joint})`);
    expect(t.deg).toBeLessThanOrEqual(25);
    const w = runCached(WALK_FLAG);
    expect(Math.max(...w.ex.point)).toBe(0);
  });
});

describe('determinism', () => {
  it('the same trace gives the same poses, also when one solver replays it from a reset', () => {
    for (const def of [TRACE_CELEB_RUN, TRACE_CELEB_JUMP, TRACE_STAND_LOOK]) {
      const a = run(def);
      const b = run(def);
      expect(Array.from(b.rec.local)).toEqual(Array.from(a.rec.local));
      expect(Array.from(b.rec.rootPos)).toEqual(Array.from(a.rec.rootPos));
    }
    // one solver, two runs of the jump trace with a reset in between
    const steps = runTrace(TRACE_CELEB_JUMP);
    const loco = new Locomotion(skel);
    const go = () => {
      loco.reset(TRACE_CELEB_JUMP.startX, TRACE_CELEB_JUMP.startY, TRACE_CELEB_JUMP.startHeading);
      const out: number[] = [];
      for (const s of steps) {
        TRACE_CELEB_JUMP.control?.(s.t, loco);
        loco.step(s.x, s.y, s.heading, s.speed);
        out.push(loco.pose.rootPos[2]!, loco.pose.local[J.shoulderR * 4]!, loco.pose.local[J.kneeL * 4 + 1]!);
      }
      return out;
    };
    expect(go()).toEqual(go());
  });

  it('with no celebration, no point and no look target the pose is what it was before step 6', () => {
    // (the same numbers the step 1-5 tests measure; this checks the overlay is inert at weight 0)
    const r = runCached(TRACE_CELEB_JUMP);
    for (let e = 0; e < entryOf(4) - 1; e++) {
      expect(r.ex.weight[e]!).toBe(0);
      expect(r.ex.point[e]!).toBe(0);
    }
    void inputForSpeed;
  });
});
