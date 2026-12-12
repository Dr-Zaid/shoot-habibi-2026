/**
 * Runs the movement solver along a trace and measures its output the way the plan defines the bars
 * (docs/plans/m2-player-movement.md, "Definitions the tests use"). Everything is read from the solver's output pose
 * (forward kinematics) and its contact flags, never from its internal formulas.
 */
import { J, JOINT_COUNT, JOINT_NAMES, Locomotion, makeDribbleView, makeKickView, makeSkeleton, quatAngleBetween, type Skeleton } from '../../src/motion';
import { SIM } from '../../src/sim/config';
import { fillDribbleView, fillKickView, type TraceDef, type TraceStep } from './traces';

export interface MotionRecord {
  /** Entries: 0 is the standing pose before the first step, then one per trace step. */
  n: number;
  speed: Float64Array;
  segment: string[];
  /** Ankle world positions, 6 per entry (left x y z, right x y z). */
  ankle: Float64Array;
  /** Toe world heights, 2 per entry. */
  toeZ: Float64Array;
  /** Ball of the foot (the toe joint) world positions, 6 per entry (left x y z, right x y z). */
  ball: Float64Array;
  /** Chest joint world position, 3 per entry. */
  chest: Float64Array;
  /** The simulation's heading at each entry. */
  heading: Float64Array;
  contact: Uint8Array;
  /** 1 while a planted foot's heel is up (heel-off to toe-off), 2 per entry. */
  heelUp: Uint8Array;
  /** The simulation's position (x, y), 2 per entry. */
  sim: Float64Array;
  local: Float64Array;
  rootRot: Float64Array;
  rootPos: Float64Array;
  phase: Float64Array;
  footPhase: Float64Array;
  /** Ankle world rotations, 8 per entry (left, right). */
  footRot: Float64Array;
  /** The solver's kick mode at each entry (0 none). */
  kickMode: Uint8Array;
}

export function recordMotion(
  def: TraceDef,
  steps: TraceStep[],
  skel: Skeleton = makeSkeleton(1.8),
  dribble = true,
  /** Step 6: called after every entry is saved (entry 0 is the standing pose before the first step), to read anything else off the solver. */
  probe?: (entry: number, loco: Locomotion) => void,
): MotionRecord {
  const n = steps.length + 1;
  const rec: MotionRecord = {
    n,
    speed: new Float64Array(n),
    segment: new Array<string>(n),
    ankle: new Float64Array(n * 6),
    toeZ: new Float64Array(n * 2),
    ball: new Float64Array(n * 6),
    chest: new Float64Array(n * 3),
    heading: new Float64Array(n),
    contact: new Uint8Array(n * 2),
    heelUp: new Uint8Array(n * 2),
    sim: new Float64Array(n * 2),
    local: new Float64Array(n * JOINT_COUNT * 4),
    rootRot: new Float64Array(n * 4),
    rootPos: new Float64Array(n * 3),
    phase: new Float64Array(n),
    footPhase: new Float64Array(n * 2),
    footRot: new Float64Array(n * 8),
    kickMode: new Uint8Array(n),
  };
  const loco = new Locomotion(skel);
  const view = makeKickView();
  const dview = makeDribbleView();
  loco.reset(def.startX, def.startY, def.startHeading);
  const save = (e: number, speed: number, segment: string, heading: number, x: number, y: number) => {
    rec.sim[e * 2] = x;
    rec.sim[e * 2 + 1] = y;
    rec.speed[e] = speed;
    rec.segment[e] = segment;
    rec.heading[e] = heading;
    for (let c = 0; c < 3; c++) rec.chest[e * 3 + c] = loco.fk.pos[J.chest * 3 + c]!;
    for (let f = 0; f < 2; f++) {
      rec.ankle[e * 6 + f * 3] = loco.ankleX(f);
      rec.ankle[e * 6 + f * 3 + 1] = loco.ankleY(f);
      rec.ankle[e * 6 + f * 3 + 2] = loco.ankleZ(f);
      rec.toeZ[e * 2 + f] = loco.fk.pos[(f === 0 ? J.toeL : J.toeR) * 3 + 2]!;
      for (let c = 0; c < 3; c++) rec.ball[e * 6 + f * 3 + c] = loco.fk.pos[(f === 0 ? J.toeL : J.toeR) * 3 + c]!;
      rec.contact[e * 2 + f] = loco.contact[f]!;
      for (let c = 0; c < 4; c++) rec.footRot[e * 8 + f * 4 + c] = loco.fk.rot[(f === 0 ? J.ankleL : J.ankleR) * 4 + c]!;
      rec.heelUp[e * 2 + f] = loco.heelUp[f]!;
      rec.footPhase[e * 2 + f] = loco.footPhase[f]!;
    }
    rec.local.set(loco.pose.local, e * JOINT_COUNT * 4);
    rec.rootRot.set(loco.pose.rootRot, e * 4);
    rec.rootPos.set(loco.pose.rootPos, e * 3);
    rec.phase[e] = loco.phase;
    rec.kickMode[e] = loco.kickMode;
    probe?.(e, loco);
  };
  save(0, 0, steps[0]?.segment ?? '', def.startHeading, def.startX, def.startY);
  steps.forEach((s, i) => {
    // what he knows of the ball and the kick (step 4); traces without a kick never start one
    def.control?.(s.t, loco);
    loco.setKick(fillKickView(s, view));
    if (dribble) loco.setDribble(fillDribbleView(s, dview));
    loco.step(s.x, s.y, s.heading, s.speed);
    save(i + 1, s.speed, s.segment, s.heading, s.x, s.y);
  });
  return rec;
}

// ------------------------------------------------------------------ planted-foot slip

export interface Contact {
  foot: number;
  /** First and last entry with the foot planted. */
  from: number;
  to: number;
  /**
   * Largest ground-plane distance of the ankle from where it landed, from heel strike to heel-off: while the ankle
   * (heel) carries the weight (m). Once the heel is up the ankle rises round the ball of the foot and is not measured.
   */
  slip: number;
  /** The same for the ball of the foot (the toe joint), from heel strike to toe-off: the whole contact. */
  ballSlip: number;
  meanSpeed: number;
  segment: string;
}

export function contacts(rec: MotionRecord): Contact[] {
  const out: Contact[] = [];
  for (let f = 0; f < 2; f++) {
    let from = -1;
    for (let e = 0; e <= rec.n; e++) {
      const on = e < rec.n && rec.contact[e * 2 + f] === 1;
      if (on && from < 0) from = e;
      if (!on && from >= 0) {
        const to = e - 1;
        const x0 = rec.ankle[from * 6 + f * 3]!;
        const y0 = rec.ankle[from * 6 + f * 3 + 1]!;
        const bx0 = rec.ball[from * 6 + f * 3]!;
        const by0 = rec.ball[from * 6 + f * 3 + 1]!;
        let slip = 0;
        let ballSlip = 0;
        let sp = 0;
        let heel = true;
        for (let k = from; k <= to; k++) {
          if (rec.heelUp[k * 2 + f]) heel = false;
          if (heel) slip = Math.max(slip, Math.hypot(rec.ankle[k * 6 + f * 3]! - x0, rec.ankle[k * 6 + f * 3 + 1]! - y0));
          ballSlip = Math.max(ballSlip, Math.hypot(rec.ball[k * 6 + f * 3]! - bx0, rec.ball[k * 6 + f * 3 + 1]! - by0));
          sp += rec.speed[k]!;
        }
        out.push({ foot: f, from, to, slip, ballSlip, meanSpeed: sp / (to - from + 1), segment: rec.segment[from]! });
        from = -1;
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------ touch-downs, strides, step rate

/** Entries where foot f lands (its contact flag goes from 0 to 1). */
export function touchDowns(rec: MotionRecord, f: number): number[] {
  const out: number[] = [];
  for (let e = 1; e < rec.n; e++) if (rec.contact[e * 2 + f] === 1 && rec.contact[(e - 1) * 2 + f] === 0) out.push(e);
  return out;
}

/** True when the speed stays within `tol` (share) of its mean over entries a..b. */
export function steady(rec: MotionRecord, a: number, b: number, tol = 0.01): boolean {
  let lo = Infinity;
  let hi = -Infinity;
  for (let e = Math.max(0, a); e <= Math.min(rec.n - 1, b); e++) {
    lo = Math.min(lo, rec.speed[e]!);
    hi = Math.max(hi, rec.speed[e]!);
  }
  const mean = (lo + hi) / 2;
  return mean > 0.5 && (hi - lo) / mean <= tol;
}

export interface Stride {
  from: number;
  to: number;
  speed: number;
  /** True when measured as angles round the turn centre (radians) rather than distances (m). */
  curved: boolean;
  footprint: number;
  pelvis: number;
  /** |footprint - pelvis| / pelvis */
  error: number;
  /** The same, with the pelvis read plainly at the two landing steps (no placing inside the step). */
  pelvisAtSteps: number;
  errorAtSteps: number;
}

/**
 * Pelvis position at the exact moment foot f landed, between entry e-1 and e. The foot's own phase says how far
 * past landing the step went, so the moment can be placed inside the step.
 */
function pelvisAtLanding(rec: MotionRecord, e: number, f: number, out: number[]): void {
  const after = rec.footPhase[e * 2 + f]!; // just past 0
  const before = rec.footPhase[(e - 1) * 2 + f]!; // just below 1
  const span = after + (1 - before);
  const a = span > 1e-12 ? (1 - before) / span : 1;
  for (let c = 0; c < 2; c++) out[c] = rec.rootPos[(e - 1) * 3 + c]! + (rec.rootPos[e * 3 + c]! - rec.rootPos[(e - 1) * 3 + c]!) * a;
}

/** Centre of the circle through three points (x, y), or null if they are (nearly) in a line. */
function circumcentre(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): [number, number] | null {
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-9) return null;
  const a2 = ax * ax + ay * ay, b2 = bx * bx + by * by, c2 = cx * cx + cy * cy;
  return [(a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d, (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d];
}

/** Angle swept from (ax, ay) to (bx, by) around the centre (radians, unsigned, under PI). */
function swept(cx: number, cy: number, ax: number, ay: number, bx: number, by: number): number {
  return Math.abs(Math.atan2((ax - cx) * (by - cy) - (ay - cy) * (bx - cx), (ax - cx) * (bx - cx) + (ay - cy) * (by - cy)));
}

/** A stride counts as curved when the heading turns more than this over it (radians). */
export const CURVED_STRIDE = 0.05;

/**
 * Moonwalking: for each full stride (left landing to the next left landing) at steady speed, after the first two
 * strides of that steady stretch, the distance between the two footprints against the distance the pelvis moved.
 * On a curve (the heading turns more than CURVED_STRIDE over the stride) the plan's definition compares instead the
 * angle each sweeps round the turn centre: leaning into a turn puts the feet on a wider circle than the pelvis. The
 * centre is the circle through the simulation's positions at the start, middle and end of the stride.
 */
export function strides(rec: MotionRecord): Stride[] {
  const tds = touchDowns(rec, 0);
  const out: Stride[] = [];
  const p0 = [0, 0];
  const p1 = [0, 0];
  for (let k = 2; k + 1 < tds.length; k++) {
    const a = tds[k]!;
    const b = tds[k + 1]!;
    if (!steady(rec, tds[k - 2]!, b)) continue;
    pelvisAtLanding(rec, a, 0, p0);
    pelvisAtLanding(rec, b, 0, p1);
    const fax = rec.ankle[a * 6]!, fay = rec.ankle[a * 6 + 1]!, fbx = rec.ankle[b * 6]!, fby = rec.ankle[b * 6 + 1]!;
    let dh = rec.heading[b]! - rec.heading[a]!;
    while (dh > Math.PI) dh -= 2 * Math.PI;
    while (dh < -Math.PI) dh += 2 * Math.PI;
    const m = (a + b) >> 1;
    const c = Math.abs(dh) > CURVED_STRIDE
      ? circumcentre(rec.sim[a * 2]!, rec.sim[a * 2 + 1]!, rec.sim[m * 2]!, rec.sim[m * 2 + 1]!, rec.sim[b * 2]!, rec.sim[b * 2 + 1]!)
      : null;
    let footprint: number, pelvis: number, pelvisAtSteps: number;
    if (c) {
      footprint = swept(c[0], c[1], fax, fay, fbx, fby);
      pelvis = swept(c[0], c[1], p0[0]!, p0[1]!, p1[0]!, p1[1]!);
      pelvisAtSteps = swept(c[0], c[1], rec.rootPos[a * 3]!, rec.rootPos[a * 3 + 1]!, rec.rootPos[b * 3]!, rec.rootPos[b * 3 + 1]!);
    } else {
      footprint = Math.hypot(fbx - fax, fby - fay);
      pelvis = Math.hypot(p1[0]! - p0[0]!, p1[1]! - p0[1]!);
      pelvisAtSteps = Math.hypot(rec.rootPos[b * 3]! - rec.rootPos[a * 3]!, rec.rootPos[b * 3 + 1]! - rec.rootPos[a * 3 + 1]!);
    }
    out.push({
      from: a,
      to: b,
      speed: rec.speed[a]!,
      curved: !!c,
      footprint,
      pelvis,
      error: Math.abs(footprint - pelvis) / pelvis,
      pelvisAtSteps,
      errorAtSteps: Math.abs(footprint - pelvisAtSteps) / pelvisAtSteps,
    });
  }
  return out;
}

/**
 * Steps per second at steady speed in a segment: every landing of either foot, after the speed has settled and two
 * further strides have passed. (count - 1) / (time from first to last landing).
 */
export function stepRateIn(rec: MotionRecord, segment: string): { speed: number; rate: number; steps: number } {
  const all = [...touchDowns(rec, 0), ...touchDowns(rec, 1)].filter((e) => rec.segment[e] === segment).sort((a, b) => a - b);
  // keep landings where the speed has been steady since four landings (two strides) before
  const keep: number[] = [];
  for (let i = 4; i < all.length; i++) if (steady(rec, all[i - 4]!, all[i]!, 0.005)) keep.push(all[i]!);
  if (keep.length < 3) return { speed: NaN, rate: NaN, steps: keep.length };
  const first = keep[0]!;
  const last = keep[keep.length - 1]!;
  let sp = 0;
  for (let e = first; e <= last; e++) sp += rec.speed[e]!;
  return { speed: sp / (last - first + 1), rate: (keep.length - 1) / ((last - first) * SIM.dt), steps: keep.length };
}

// ------------------------------------------------------------------ joint turn

export interface JointTurn {
  /** Largest turn between two consecutive steps (degrees), the joint and the entry where it happened. */
  deg: number;
  joint: string;
  at: number;
}

/** For every joint's local rotation, and for the root's rotation, the angle turned between consecutive steps. */
export function maxJointTurn(rec: MotionRecord): JointTurn {
  let best: JointTurn = { deg: 0, joint: '', at: -1 };
  for (let e = 1; e < rec.n; e++) {
    const r = (quatAngleBetween(rec.rootRot, (e - 1) * 4, rec.rootRot, e * 4) * 180) / Math.PI;
    if (r > best.deg) best = { deg: r, joint: 'root', at: e };
    for (let j = 1; j < JOINT_COUNT; j++) {
      const o = (e * JOINT_COUNT + j) * 4;
      const d = (quatAngleBetween(rec.local, o - JOINT_COUNT * 4, rec.local, o) * 180) / Math.PI;
      if (d > best.deg) best = { deg: d, joint: JOINT_NAMES[j]!, at: e };
    }
  }
  return best;
}

/** The largest turn of any joint (and the root) between entries a and b (degrees). */
export function jointTurnBetween(rec: MotionRecord, a: number, b: number): number {
  let best = (quatAngleBetween(rec.rootRot, a * 4, rec.rootRot, b * 4) * 180) / Math.PI;
  for (let j = 1; j < JOINT_COUNT; j++) {
    const d = (quatAngleBetween(rec.local, (a * JOINT_COUNT + j) * 4, rec.local, (b * JOINT_COUNT + j) * 4) * 180) / Math.PI;
    if (d > best) best = d;
  }
  return best;
}

/** Per joint, the largest turn between consecutive steps (degrees). */
export function jointTurnTable(rec: MotionRecord): Record<string, number> {
  const t: Record<string, number> = { root: 0 };
  for (let j = 1; j < JOINT_COUNT; j++) t[JOINT_NAMES[j]!] = 0;
  for (let e = 1; e < rec.n; e++) {
    t.root = Math.max(t.root!, (quatAngleBetween(rec.rootRot, (e - 1) * 4, rec.rootRot, e * 4) * 180) / Math.PI);
    for (let j = 1; j < JOINT_COUNT; j++) {
      const o = (e * JOINT_COUNT + j) * 4;
      const name = JOINT_NAMES[j]!;
      t[name] = Math.max(t[name]!, (quatAngleBetween(rec.local, o - JOINT_COUNT * 4, rec.local, o) * 180) / Math.PI);
    }
  }
  return t;
}

/** Knee bend from its local rotation (degrees), and how far that rotation is from a pure hinge (degrees). */
export function kneeBend(rec: MotionRecord, e: number, f: number): { bend: number; offHinge: number } {
  const o = (e * JOINT_COUNT + (f === 0 ? J.kneeL : J.kneeR)) * 4;
  let x = rec.local[o]!, y = rec.local[o + 1]!, z = rec.local[o + 2]!, w = rec.local[o + 3]!;
  if (w < 0) {
    x = -x; y = -y; z = -z; w = -w;
  }
  return { bend: (2 * Math.atan2(y, w) * 180) / Math.PI, offHinge: (2 * Math.asin(Math.min(1, Math.hypot(x, z))) * 180) / Math.PI };
}

// ------------------------------------------------------------------ lean

/**
 * Lean (plan, "Definitions the tests use"): the angle between the line from the mid-ankles to the chest and the
 * vertical. Also split into its forward part (along the heading) and its left part, both in degrees, signed.
 */
export interface Lean {
  deg: number;
  forward: number;
  left: number;
}

function leanOf(dx: number, dy: number, dz: number, heading: number): Lean {
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  const fwd = dx * c + dy * s;
  const left = -dx * s + dy * c;
  const R = 180 / Math.PI;
  return { deg: Math.atan2(Math.hypot(dx, dy), dz) * R, forward: Math.atan2(fwd, dz) * R, left: Math.atan2(left, dz) * R };
}

/** Lean at one entry. */
export function leanAt(rec: MotionRecord, e: number): Lean {
  const mx = (rec.ankle[e * 6]! + rec.ankle[e * 6 + 3]!) / 2;
  const my = (rec.ankle[e * 6 + 1]! + rec.ankle[e * 6 + 4]!) / 2;
  const mz = (rec.ankle[e * 6 + 2]! + rec.ankle[e * 6 + 5]!) / 2;
  return leanOf(rec.chest[e * 3]! - mx, rec.chest[e * 3 + 1]! - my, rec.chest[e * 3 + 2]! - mz, rec.heading[e]!);
}

export interface StrideLean extends Lean {
  from: number;
  to: number;
  segment: string;
  /** Mean speed (m/s), speed change over the stride (m/s^2), mean turn rate (rad/s) over the stride. */
  speed: number;
  accel: number;
  turnRate: number;
}

/**
 * Lean averaged over each stride (left landing to the next left landing): per-step lean swings with the legs while
 * running, so the direction of the lean is read from the stride average. The mid-ankle to chest vector is averaged
 * over the stride, then turned into angles against the mean heading.
 */
export function strideLeans(rec: MotionRecord): StrideLean[] {
  const tds = touchDowns(rec, 0);
  const out: StrideLean[] = [];
  for (let k = 0; k + 1 < tds.length; k++) {
    const a = tds[k]!;
    const b = tds[k + 1]!;
    let dx = 0, dy = 0, dz = 0, sp = 0;
    for (let e = a; e < b; e++) {
      dx += rec.chest[e * 3]! - (rec.ankle[e * 6]! + rec.ankle[e * 6 + 3]!) / 2;
      dy += rec.chest[e * 3 + 1]! - (rec.ankle[e * 6 + 1]! + rec.ankle[e * 6 + 4]!) / 2;
      dz += rec.chest[e * 3 + 2]! - (rec.ankle[e * 6 + 2]! + rec.ankle[e * 6 + 5]!) / 2;
      sp += rec.speed[e]!;
    }
    const n = b - a;
    let dh = rec.heading[b]! - rec.heading[a]!;
    while (dh > Math.PI) dh -= 2 * Math.PI;
    while (dh < -Math.PI) dh += 2 * Math.PI;
    const mid = Math.atan2(Math.sin(rec.heading[a]!) + Math.sin(rec.heading[b]!), Math.cos(rec.heading[a]!) + Math.cos(rec.heading[b]!));
    const l = leanOf(dx / n, dy / n, dz / n, mid);
    out.push({
      ...l,
      from: a,
      to: b,
      segment: rec.segment[a]!,
      speed: sp / n,
      accel: (rec.speed[b]! - rec.speed[a]!) / (n * SIM.dt),
      turnRate: dh / (n * SIM.dt),
    });
  }
  return out;
}

/** Entries after the player has stood still (speed 0) for at least `after` seconds, up to the next move. */
export function standingEntries(rec: MotionRecord, after: number): number[] {
  const out: number[] = [];
  let still = 0;
  for (let e = 1; e < rec.n; e++) {
    still = rec.speed[e] === 0 ? still + SIM.dt : 0;
    if (still >= after - 1e-9) out.push(e);
  }
  return out;
}
