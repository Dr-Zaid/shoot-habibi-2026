/**
 * The ball in the air and the standing tackle, drawn (Track P, mechanics step 1): the header (with or without a jump), the chest cushion,
 * the thigh trap, the volley, and the standing tackle's step and side-foot poke. Plain TypeScript: no three.js, no browser APIs, no clock,
 * no randomness, no allocation per step. The solver (src/motion/locomotion.ts) owns one `AirBody`; the caller (src/render/feed.ts, the
 * review page's traces) fills one `AirView` from the simulation each step (`World.players[i].air` and `.stand`).
 *
 * How each is built. The body is posed from a few curves over the time to the touch (the simulation's contact step): the trunk, the neck,
 * the arms; the pelvis is over the simulation's place, at the height the knees and the jump give. The legs are two-bone IK to where the
 * feet must be:
 *  - a planted foot stays exactly where it was put (it is locked), and it is reported as planted only while the leg reaches it exactly;
 *  - a foot that has to move steps: it lifts and swings to its new spot in a few steps (reported in the air);
 *  - the working foot (the volley's, the poke's, the thigh's) is driven to the ball so that it meets it on the contact step;
 *  - the header: both feet planted in the crouch, both off the ground from the simulation's take-off to its landing (tucked a little),
 *    both planted again where they come down. The head is put on the ball at the touch: what is left between the drawn head and the ball
 *    is taken out by moving the whole body, eased in over the last steps before the touch and out after it (`reachIn`).
 * The movement bars hold as everywhere: the drawn rotations never turn more than `turnStep` a step (the last stage, as the solver's own),
 * and a planted foot that the leg can no longer reach exactly is lifted, so no planted foot slips. The body is blended in from the pose last
 * drawn and, at the end, out into the solver's own standing pose, with the feet reported in the air while a blend runs.
 */
import { DEG, quatConjugate, quatFromAxisAngle, quatFromYawPitchRoll, quatMul, quatNormalize, quatSetIdentity, quatAngleBetween } from './math';
import { forwardKinematics, makeFkOutput, type FkOutput } from './fk';
import { makeIkResult, solveTwoBone } from './ik';
import { J, makePose, type Pose, type Skeleton } from './skeleton';
import { slerpQuat } from './action';

/** Which touch is drawn (0: none). */
export const AIRK = { none: 0, header: 1, volley: 2, chest: 3, thigh: 4, poke: 5 } as const;

/** What the solver is told, filled by the caller from the simulation after each step. Steps count from the start of the touch. */
export interface AirView {
  kind: number;
  step: number;
  /** The step of the touch (planned; for the poke, the step its foot reaches the ball, or the planned one until it has). */
  contact: number;
  /** The jump: the step he leaves the ground and the step he lands (-1: no jump), and how far his feet are off the ground now (m). */
  takeoff: number;
  land: number;
  lift: number;
  /** The step it is over. */
  total: number;
  /** The working foot (volley, poke, thigh): 0 left, 1 right. */
  foot: number;
  /** The ball now, and the middle of the part that meets it, where the simulation has it now (the ball now, for the poke). */
  ballX: number;
  ballY: number;
  ballZ: number;
  hitX: number;
  hitY: number;
  hitZ: number;
  /** Where the body turns to face for the touch (unit, along the ground). */
  faceX: number;
  faceY: number;
  /** The touch has been decided (made, lost or missed); the poke missed and he stumbles. */
  resolved: boolean;
  stumble: boolean;
  /** His part met the ball on this step (a header, a cushion, a volley made; a poke that reached the ball). */
  touched: boolean;
}

export function makeAirView(): AirView {
  return { kind: AIRK.none, step: 0, contact: 0, takeoff: -1, land: -1, lift: 0, total: 0, foot: 1, ballX: 0, ballY: 0, ballZ: 0, hitX: 0, hitY: 0, hitZ: 0, faceX: 1, faceY: 0, resolved: false, stumble: false, touched: false };
}

// The tuning (steps at 60 Hz; metres for a 1.80 m player, scaled by height where used).
/** The body is taken this many steps before the touch (a jump: before the crouch), and blended in over `inSteps`. */
const takeBefore = 14;
const takeBeforeJump = 6;
const inSteps = 8;
/** Blended out into the standing pose over this many steps at the end. */
const outSteps = 10;
/** The crouch before a jump (steps) and how deep (m at 1.80 m); the landing's give (m) over `landGive` steps. */
const crouchSteps = 9;
const crouchDepth = 0.13;
const landDepth = 0.12;
const landGive = 10;
/** A foot steps in this many steps; a planted foot further than `stepAt` (m, scaled) from where it belongs under him steps there. */
const stepSteps = 7;
const stepAt = 0.42;
const stepLift = 0.1;
/** The most any drawn rotation turns in a step (rad), and how far the body turns towards the face direction a step (rad). */
const turnStep = 24.9 * DEG;
const yawStep = 9 * DEG;
/** The head (or the foot) is put on the ball over this many steps before the touch and let go over `reachOut` after; never moved more than `reachMax` (m). */
const reachIn = 7;
const reachOut = 8;
const reachMax = 0.45;
const reachFeet = 0.3;
/** A planted foot is reported planted only while the leg's ankle is within this of its locked spot (m). */
const lockTol = 0.012;
/** The pelvis's height in these actions as a share of its rest height: the knees a little bent, so a planted leg reaches its foot exactly. */
const standZ = 0.95;
/** Leg reach clamps (shares of thigh + shin), as the solver's. */
const soft = 0.97;
const maxReach = 0.998;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (t: number) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};
const TAU = Math.PI * 2;
const wrapPi = (a: number) => {
  let x = a;
  while (x > Math.PI) x -= TAU;
  while (x < -Math.PI) x += TAU;
  return x;
};
/** A bump: 0 outside [a, c], rising smoothly to 1 at b. */
const bump = (t: number, a: number, b: number, c: number) => (t <= a || t >= c ? 0 : t <= b ? smooth((t - a) / (b - a)) : 1 - smooth((t - b) / (c - b)));
const ypr = (local: Float64Array, joint: number, yaw: number, pitch: number, roll: number) => quatFromYawPitchRoll(local, joint * 4, yaw, pitch, roll);

/**
 * The cushions, the volley and the poke (degrees and metres): the weight rises from `from` steps before the touch to 1 at it and falls to 0
 * `to` steps after; then the spine, chest, neck and head pitch, the arms out (roll) and forward (pitch), the elbows, the pelvis's drop and
 * the body's lean. Chest: back, chest open, arms out. Thigh: over the knee. Volley: over the ball (back for a high one, `high`). Poke: low.
 */
const POSES: Record<number, readonly number[]> = {
  //        from  to  spine chest neck head roll pitch elbow drop lean
  [AIRK.chest]: [-12, 10, -6, -9, 14, 8, 55, -20, 35, 0.06, 0],
  [AIRK.thigh]: [-12, 10, 6, 4, 20, 12, 35, 0, 30, 0.03, 0],
  [AIRK.volley]: [-12, 12, 8, 6, 18, 10, 55, -15, 25, 0.05, 0],
  [AIRK.poke]: [-7, 10, 10, 6, 18, 10, 35, -10, 25, 0.1, 6],
};

const P_NONE = 0;
const P_IN = 1;
const P_CORE = 2;
const P_OUT = 3;

const HIP = [J.hipL, J.hipR] as const;
const KNEE = [J.kneeL, J.kneeR] as const;
const ANKLE = [J.ankleL, J.ankleR] as const;
const TOE = [J.toeL, J.toeR] as const;
const SH = [J.shoulderL, J.shoulderR] as const;
const EL = [J.elbowL, J.elbowR] as const;

/** A foot's state: locked on the grass, swinging to a spot, or free (driven to a target: in the air of a jump, or the working foot). */
const F_LOCK = 0;
const F_SWING = 1;
const F_FREE = 2;

export class AirBody {
  active = false;
  kind: number = AIRK.none;
  /** 1 while that foot is planted (as the solver's `contact`). */
  readonly contact = new Uint8Array(2);
  /** Steps since it took the body. */
  t = 0;
  private phase = P_NONE;
  private outT = 0;
  /** Steps of the blend in (shorter when the touch is close: a late press). */
  private inN: number = inSteps;
  private yaw = 0;
  private readonly from: Pose;
  private readonly stand: Pose;
  private standYaw = 0;
  private readonly target: Pose;
  private readonly prev: Pose;
  private readonly fk2: FkOutput;
  private readonly ik = makeIkResult();
  private readonly k: number;
  private readonly thigh: number;
  private readonly shank: number;
  private readonly ankleH: number;
  private readonly hipHalf: number;
  /** How far the toe is ahead of the ankle (m). */
  private readonly toeF: number;
  private readonly rest: number;
  // the feet
  private readonly fState = new Uint8Array(2);
  private readonly spot = new Float64Array(6);
  private readonly swFrom = new Float64Array(6);
  private readonly swTo = new Float64Array(6);
  private readonly swT = new Float64Array(2);
  private readonly aim = new Float64Array(6);
  private readonly fPitch = new Float64Array(2);
  /** The way a locked foot points (yaw, rad): fixed while it is on the grass, so its toes do not slide round the ankle. */
  private readonly spotYaw = new Float64Array(2);
  /** The body's shift that puts the head (or the foot) on the ball, as last drawn. */
  private readonly shift = new Float64Array(3);
  // scratch
  private readonly qa = new Float64Array(4);
  private readonly qb = new Float64Array(4);
  private readonly qc = new Float64Array(4);
  private readonly up = new Float64Array(4);
  private readonly lo = new Float64Array(4);

  constructor(private readonly skel: Skeleton) {
    this.from = makePose(skel.count);
    this.stand = makePose(skel.count);
    this.target = makePose(skel.count);
    this.prev = makePose(skel.count);
    this.fk2 = makeFkOutput(skel.count);
    const o = skel.offset;
    this.k = skel.height / 1.8;
    this.thigh = Math.abs(o[J.kneeL * 3 + 2]!);
    this.shank = Math.abs(o[J.ankleL * 3 + 2]!);
    this.ankleH = Math.abs(o[J.toeL * 3 + 2]!);
    this.hipHalf = Math.abs(o[J.hipL * 3 + 1]!);
    this.toeF = o[J.toeL * 3]!;
    this.rest = skel.restRootHeight;
  }

  clear(): void {
    this.active = false;
    this.phase = P_NONE;
    this.contact.fill(0);
  }

  /** Will a touch with this view take the body now? */
  wantsStart(v: AirView): boolean {
    if (this.active || v.kind === AIRK.none || v.step >= v.total - 2) return false;
    if (v.kind === AIRK.poke) return true;
    const at = v.takeoff >= 0 ? v.takeoff - crouchSteps - takeBeforeJump : v.contact - takeBefore;
    return v.step >= at;
  }

  /**
   * Begin: `drawn` is the pose as last drawn and `fk` its forward kinematics; `planted` the solver's contact flags; `stand` the solver's
   * standing pose at the player's place, facing `heading` (the blend at the end goes into it).
   */
  begin(v: AirView, drawn: Pose, fk: FkOutput, planted: Uint8Array, stand: Pose, heading: number): void {
    copyPose(drawn, this.from);
    copyPose(drawn, this.prev);
    copyPose(stand, this.stand);
    this.standYaw = heading;
    this.active = true;
    this.kind = v.kind;
    this.phase = P_IN;
    this.t = 0;
    this.outT = 0;
    // pressed late, the blend in is cut short so the body is its own before the crouch ends (or before the touch)
    this.inN = inLength(v);
    this.yaw = heading;
    this.shift.fill(0);
    for (let f = 0; f < 2; f++) {
      const a = ANKLE[f]! * 3;
      set3(this.spot, f * 3, fk.pos[a]!, fk.pos[a + 1]!, this.ankleH);
      set3(this.aim, f * 3, fk.pos[a]!, fk.pos[a + 1]!, fk.pos[a + 2]!);
      this.fPitch[f] = 0;
      // a foot that was planted stays where it is; one in the air comes down under him first
      const tt = TOE[f]! * 3;
      this.spotYaw[f] = Math.atan2(fk.pos[tt + 1]! - fk.pos[a + 1]!, fk.pos[tt]! - fk.pos[a]!);
      if (planted[f] && fk.pos[a + 2]! < this.ankleH + 0.03) this.fState[f] = F_LOCK;
      else this.startStep(f, fk.pos[a]!, fk.pos[a + 1]!, fk.pos[a + 2]!, this.spot[f * 3]!, this.spot[f * 3 + 1]!);
    }
  }

  /**
   * One step: the pose into `out`, for a player the simulation has at (x, y) facing `heading`. Returns true on the step the body is back on
   * its feet in the standing pose (the solver is then restarted at the player).
   */
  step(v: AirView, x: number, y: number, heading: number, out: Pose): boolean {
    this.t++;
    // the touch changed under him (a cushion turned into a volley or a header by a press): the new one is blended in from here
    if (this.phase !== P_OUT && v.kind !== AIRK.none && v.kind !== this.kind) {
      copyPose(this.prev, this.from);
      this.kind = v.kind;
      this.phase = P_IN;
      this.t = 1;
      this.inN = inLength(v);
    }
    const gone = v.kind !== this.kind || v.step >= v.total - 1;
    if (this.phase === P_IN && this.t >= this.inN) this.phase = P_CORE;
    if (this.phase !== P_OUT && gone) {
      this.phase = P_OUT;
      this.outT = 0;
      copyPose(this.prev, this.from);
    }
    // the way the body faces: towards the touch, turned at most `yawStep` a step
    const want = this.phase === P_OUT ? heading : Math.atan2(v.faceY, v.faceX);
    this.yaw += clamp(wrapPi(want - this.yaw), -yawStep, yawStep);
    let done = false;
    if (this.phase === P_OUT) {
      this.outT++;
      const e = smooth(this.outT / outSteps);
      this.makeStand(heading, x, y);
      blendPose(this.skel, this.from, this.target, e, out);
      this.contact.fill(0);
      if (this.outT >= outSteps) copyPose(out, this.from);
    } else {
      this.makeTarget(v, x, y);
      if (this.phase === P_IN) {
        const e = smooth(this.t / this.inN);
        blendPose(this.skel, this.from, this.target, e, out);
        this.contact.fill(0);
      } else copyPose(this.target, out);
    }
    const bounded = this.bound(out);
    const fp = this.fk2.pos;
    forwardKinematics(this.skel, out, this.fk2);
    // while a blend runs (no foot is planted then) nothing goes under the grass: the body is raised as much as it would
    if (this.phase !== P_CORE) {
      let low = Infinity;
      for (let j = 0; j < this.skel.count; j++) low = Math.min(low, fp[j * 3 + 2]!);
      if (low < 0.002) {
        out.rootPos[2] = out.rootPos[2]! + (0.002 - low);
        forwardKinematics(this.skel, out, this.fk2);
      }
    }
    // a planted foot the leg no longer reaches exactly is lifted (it will step)
    for (let f = 0; f < 2; f++) {
      if (!this.contact[f]) continue;
      const a = ANKLE[f]! * 3;
      if (Math.hypot(fp[a]! - this.spot[f * 3]!, fp[a + 1]! - this.spot[f * 3 + 1]!) > lockTol) {
        this.contact[f] = 0;
        if (this.fState[f] === F_LOCK) this.startStep(f, fp[a]!, fp[a + 1]!, fp[a + 2]!, fp[a]!, fp[a + 1]!);
      }
    }
    copyPose(out, this.prev);
    // over when the blend has run and the drawn pose is the standing pose (a turn bounded on the way takes the steps it needs)
    // (the blend has reached the stand when nothing had to be bounded: the drawn pose is then the standing pose exactly)
    if (this.phase === P_OUT && this.outT > outSteps && !bounded) done = true;
    if (this.phase === P_OUT && this.outT > outSteps + 40) done = true;
    // (the solver restarts itself at the player when this is true, and that clears the rest: `clear`)
    if (done) this.active = false;
    return done;
  }

  // ------------------------------------------------------------------ the pose

  private makeTarget(v: AirView, x: number, y: number): void {
    const sh = this.shift;
    const fk2 = this.fk2;
    const skel = this.skel;
    const tg = this.target;
    const L = tg.local;
    for (let j = 0; j < skel.count; j++) quatSetIdentity(L, j * 4);
    const k = this.k;
    const c = v.contact;
    const s = v.step;
    const jump = v.takeoff >= 0;
    // ---- the trunk, the neck and the arms by kind
    let pelvisDrop = 0;
    let pitch = 0;
    let spine = 0;
    let chest = 0;
    let neck = 0;
    let head = 0;
    let armPitch = 0;
    let armRoll = 10 * DEG;
    let elbow = 15 * DEG;
    const into = s - c; // steps from the touch (negative before it)
    if (v.kind === AIRK.header) {
      const stoop = clamp((1.68 * k - v.hitZ) / (0.6 * k), 0, 1);
      // arch back as the ball comes, then the neck and the trunk snap through it at the touch
      const arch = bump(into, -14, -4, 0);
      const snap = bump(into, -3, 1, 9);
      spine = (-8 * arch + 10 * snap + 28 * stoop * (1 - bump(into, 2, 14, 40))) * DEG;
      chest = (-10 * arch + 12 * snap + 14 * stoop) * DEG;
      neck = (-14 * arch + 22 * snap) * DEG;
      head = (-8 * arch + 10 * snap) * DEG;
      pitch = 14 * DEG * stoop;
      if (jump) {
        const crouch = bump(s, v.takeoff - crouchSteps, v.takeoff - 1, v.takeoff + 2);
        const give = bump(s, v.land - 1, v.land + 3, v.land + landGive);
        pelvisDrop = crouchDepth * k * crouch + landDepth * k * give;
        // the arms: back in the crouch, up with the jump (for height and to hold off the other man), down after the touch
        const up = bump(s, v.takeoff - 2, v.takeoff + 4, c + 6);
        armPitch = (35 * crouch - 105 * up) * DEG;
        armRoll = (10 + 30 * up) * DEG;
        elbow = (15 + 55 * up) * DEG;
        pitch += (10 * crouch + 8 * give) * DEG;
      } else {
        const w = bump(into, -10, 0, 12);
        pelvisDrop = (0.05 * w + 0.1 * stoop) * k;
        armRoll = 10 * DEG + 25 * DEG * w;
        elbow = 15 * DEG + 30 * DEG * w;
      }
    } else {
      // the others from `POSES`: one weight over the time round the touch (and the stumble after a missed poke)
      const P = POSES[v.kind]!;
      const w = bump(into, P[0]!, 0, P[1]!);
      const st = v.stumble ? bump(into, 2, 10, 26) : 0;
      const high = v.kind === AIRK.volley ? clamp((v.hitZ - 0.35) / 0.6, 0, 1) : 0;
      spine = ((P[2]! - 22 * high) * w + 14 * st) * DEG;
      chest = ((P[3]! - 12 * high) * w + 8 * st) * DEG;
      neck = P[4]! * w * DEG;
      head = P[5]! * w * DEG;
      armRoll = (10 + P[6]! * w + 25 * st) * DEG;
      armPitch = (P[7]! * w + 25 * st) * DEG;
      elbow = (15 + P[8]! * w) * DEG;
      pelvisDrop = (P[9]! * w + 0.06 * st) * k;
      pitch = (P[10]! * w + 10 * st) * DEG;
    }
    ypr(L, J.spine, 0, spine, 0);
    ypr(L, J.chest, 0, chest, 0);
    ypr(L, J.neck, 0, neck, 0);
    ypr(L, J.head, 0, head, 0);
    for (let f = 0; f < 2; f++) {
      const sg = f === 0 ? 1 : -1;
      ypr(L, SH[f]!, 0, armPitch, sg * armRoll);
      quatFromAxisAngle(L, EL[f]! * 4, 0, 1, 0, -elbow);
    }
    // ---- the root: over the simulation's place, the jump's lift, the knees' drop, the shift that puts the head on the ball
    quatFromYawPitchRoll(tg.rootRot, 0, this.yaw, pitch, 0);
    const reachW = bump(into, -reachIn, 0, reachOut);
    tg.rootPos[0] = x + sh[0]! * reachW;
    tg.rootPos[1] = y + sh[1]! * reachW;
    tg.rootPos[2] = this.rest * standZ - pelvisDrop + v.lift + sh[2]! * reachW;
    // the body part on the ball: what the head (header, chest) misses by is the shift (the feet are not moved for it: the legs bend)
    if (v.kind === AIRK.header || v.kind === AIRK.chest) {
      // the middle of the drawn head (or the chest, across only) goes where the simulation's part meets the ball
      forwardKinematics(skel, tg, fk2);
      const j = v.kind === AIRK.header ? J.head : J.chest;
      const hx = fk2.pos[j * 3]!;
      const hy = fk2.pos[j * 3 + 1]!;
      const hz = fk2.pos[j * 3 + 2]!;
      if (into <= 0) {
        // the shift that would put it there, fixed at the touch (the head follows where the ball is meant to be met)
        const w0 = reachW > 1e-6 ? reachW : 1;
        const sx = (v.hitX - hx) / w0 + sh[0]!;
        const sy = (v.hitY - hy) / w0 + sh[1]!;
        const sz = v.kind === AIRK.chest ? 0 : (v.hitZ - hz) / w0 + sh[2]!;
        // in the air the whole body may lean to it; with the feet on the grass only a little across, and the knees take the height
        const across = (jump ? reachMax : reachFeet) * k;
        const l = Math.hypot(sx, sy);
        const m = l > across ? across / l : 1;
        sh[0] = sh[0]! + (sx * m - sh[0]!) * 0.5;
        sh[1] = sh[1]! + (sy * m - sh[1]!) * 0.5;
        sh[2] = sh[2]! + (clamp(sz, -(jump ? 0.35 : 0.2) * k, (jump ? 0.25 : 0.0) * k) - sh[2]!) * 0.5;
      }
    }
    // ---- the legs
    forwardKinematics(skel, tg, fk2);
    this.feet(v, x, y);
    for (let f = 0; f < 2; f++) this.leg(f, tg);
  }

  /** Where each foot goes this step: locked, stepping, in the air of the jump, or the working foot's way to the ball and back. */
  private feet(v: AirView, x: number, y: number): void {
    const aim = this.aim;
    const spot = this.spot;
    const swFrom = this.swFrom;
    const swTo = this.swTo;
    const fState = this.fState;
    const fPitch = this.fPitch;
    const contact = this.contact;
    const ankleH = this.ankleH;
    const swT = this.swT;
    const k = this.k;
    const c = v.contact;
    const s = v.step;
    const fx = Math.cos(this.yaw);
    const fy = Math.sin(this.yaw);
    const lx = -fy;
    const ly = fx;
    const jump = v.takeoff >= 0;
    const flying = jump && s >= v.takeoff && s < v.land;
    const work = v.kind === AIRK.volley || v.kind === AIRK.poke || v.kind === AIRK.thigh ? v.foot : -1;
    for (let f = 0; f < 2; f++) {
      const side = f === 0 ? 1 : -1;
      const hx = this.fk2.pos[HIP[f]! * 3]!;
      const hy = this.fk2.pos[HIP[f]! * 3 + 1]!;
      // where this foot belongs under him: below the hip, a little out
      const homeX = x + lx * side * (this.hipHalf + 0.03 * k);
      const homeY = y + ly * side * (this.hipHalf + 0.03 * k);
      const a = f * 3;
      if (flying) {
        // off the ground: the ankles hang under the hips, tucked back a little at the top of the jump
        const tuck = bump(s, v.takeoff, Math.round((v.takeoff + v.land) / 2), v.land);
        fState[f] = F_FREE;
        aim[a] = hx - fx * 0.1 * k * tuck;
        aim[a + 1] = hy - fy * 0.1 * k * tuck;
        // the feet are as far off the grass as the jump takes them, tucked up a little at the top
        aim[a + 2] = ankleH + v.lift + 0.12 * k * tuck;
        fPitch[f] = 30 * DEG;
        contact[f] = 0;
        continue;
      }
      if (jump && s === v.land) {
        // coming down: where the foot is now, on the grass
        set3(spot, a, aim[a]!, aim[a + 1]!, ankleH);
        this.spotYaw[f] = this.yaw + side * 0.1;
        fState[f] = F_LOCK;
      }
      if (f === work && s >= c - 12 && s <= c + 10 && this.phase !== P_OUT) {
        this.workFoot(v, f, x, y);
        continue;
      }
      if (f === work && fState[f] === F_FREE) this.startStep(f, aim[a]!, aim[a + 1]!, aim[a + 2]!, homeX, homeY);
      if (fState[f] === F_SWING) {
        swT[f] = swT[f]! + 1 / stepSteps;
        const u = smooth(swT[f]!);
        set3(aim, a, swFrom[a]! + (swTo[a]! - swFrom[a]!) * u, swFrom[a + 1]! + (swTo[a + 1]! - swFrom[a + 1]!) * u, swFrom[a + 2]! + (ankleH - swFrom[a + 2]!) * u + stepLift * k * Math.sin(Math.PI * u));
        fPitch[f] = 0;
        contact[f] = 0;
        if (swT[f]! >= 1) {
          fState[f] = F_LOCK;
          this.spotYaw[f] = this.yaw + side * 0.1;
          set3(spot, a, swTo[a]!, swTo[a + 1]!, ankleH);
        }
        continue;
      }
      // locked: stays put, unless he has gone too far from it (then it steps under him, from here)
      if (Math.hypot(spot[a]! - homeX, spot[a + 1]! - homeY) > stepAt * k && !(jump && s < v.takeoff && s >= v.takeoff - crouchSteps)) this.startStep(f, spot[a]!, spot[a + 1]!, spot[a + 2]!, homeX, homeY);
      set3(aim, a, spot[a]!, spot[a + 1]!, ankleH);
      fPitch[f] = 0;
      contact[f] = fState[f] === F_LOCK && this.phase === P_CORE ? 1 : 0;
    }
  }

  /** The volley's, the poke's or the thigh's foot: back, to the ball on the contact step, through, and back down beside the other. */
  private workFoot(v: AirView, f: number, x: number, y: number): void {
    const aim = this.aim;
    const fState = this.fState;
    const fPitch = this.fPitch;
    const contact = this.contact;
    const ankleH = this.ankleH;
    const k = this.k;
    const a = f * 3;
    const into = v.step - v.contact;
    const fx = Math.cos(this.yaw);
    const fy = Math.sin(this.yaw);
    const side = f === 0 ? 1 : -1;
    fState[f] = F_FREE;
    contact[f] = 0;
    // the ankle where the striking point (half-way to the toe) is on the ball's middle
    const toe = this.toeF;
    let bx = v.hitX - fx * toe * 0.5;
    let by = v.hitY - fy * toe * 0.5;
    let bz = Math.max(ankleH, v.hitZ);
    if (v.kind === AIRK.poke) {
      // the inside of the foot to the ball: the ankle a little to the ball's far side of the foot
      bx = v.ballX - fx * toe * 0.3 + fy * side * 0.04 * k;
      by = v.ballY - fy * toe * 0.3 - fx * side * 0.04 * k;
      bz = Math.max(ankleH, v.ballZ - 0.04);
    }
    if (v.kind === AIRK.thigh) {
      // the knee up under the ball (its top a ball's radius below the ball's middle), the shin hanging a little back from it
      bx = v.hitX - fx * 0.08 * k;
      by = v.hitY - fy * 0.08 * k;
      bz = Math.max(ankleH + 0.05, v.hitZ - 0.12 * k - this.shank * 0.95);
    }
    // under his hip, a little out: where the foot comes back down
    const hx = x - fy * side * (this.hipHalf + 0.03 * k);
    const hy = y + fx * side * (this.hipHalf + 0.03 * k);
    // a poke into nothing (a miss): the foot comes back along the grass, not up after the far ball
    if (v.stumble) {
      bx = hx + fx * 0.3 * k;
      by = hy + fy * 0.3 * k;
      bz = ankleH;
    }
    if (!v.resolved && into < 4) {
      // the backswing, then forward: at the ball from 4 steps before the planned touch, and held on it until it is met
      const back = v.kind === AIRK.volley ? 1 : v.kind === AIRK.poke ? 0.3 : 0;
      const u = smooth((into + 12) / 8);
      const wx = hx - fx * 0.35 * k * back;
      const wy = hy - fy * 0.35 * k * back;
      const wz = ankleH + 0.25 * k * back;
      const e = into >= -5 ? 1 : 0.6;
      set3(aim, a, aim[a]! + (wx + (bx - wx) * u - aim[a]!) * e, aim[a + 1]! + (wy + (by - wy) * u - aim[a + 1]!) * e, aim[a + 2]! + (wz + (bz - wz) * u - aim[a + 2]!) * e);
      fPitch[f] = (v.kind === AIRK.volley ? 45 : 15) * DEG;
      return;
    }
    // after the touch: the volley follows through and up; the poke and the thigh come back down; then it steps beside the other foot
    const through = v.kind === AIRK.volley ? 1 : 0;
    const u = smooth(into / 10);
    const tx = bx + fx * 0.5 * k * through;
    const ty = by + fy * 0.35 * k * through;
    const tz = bz + 0.3 * k * through;
    const pass = bump(into, 0, 3, 10);
    const ex = (tx * pass + hx * (1 - pass)) * u + bx * (1 - u);
    const ey = (ty * pass + hy * (1 - pass)) * u + by * (1 - u);
    const ez = Math.max(ankleH, (tz * pass + ankleH * (1 - pass)) * u + bz * (1 - u));
    set3(aim, a, aim[a]! + (ex - aim[a]!) * 0.5, aim[a + 1]! + (ey - aim[a + 1]!) * 0.5, aim[a + 2]! + (ez - aim[a + 2]!) * 0.5);
    if (into >= 9) this.startStep(f, aim[a]!, aim[a + 1]!, aim[a + 2]!, hx, hy);
  }

  private startStep(f: number, fx: number, fy: number, fz: number, tx: number, ty: number): void {
    const swFrom = this.swFrom;
    const swTo = this.swTo;
    const fState = this.fState;
    const contact = this.contact;
    const ankleH = this.ankleH;
    const swT = this.swT;
    const a = f * 3;
    fState[f] = F_SWING;
    swT[f] = 0;
    set3(swFrom, a, fx, fy, fz);
    set3(swTo, a, tx, ty, ankleH);
    contact[f] = 0;
  }

  /** Two-bone IK from the hip to the foot's aim, the knee forward; the foot level when planted, pointed in the air. */
  private leg(f: number, tg: Pose): void {
    const aim = this.aim;
    const spot = this.spot;
    const fState = this.fState;
    const fPitch = this.fPitch;
    const contact = this.contact;
    const ankleH = this.ankleH;
    const p = this.fk2.pos;
    const h = HIP[f]! * 3;
    const a = f * 3;
    const fx = Math.cos(this.yaw);
    const fy = Math.sin(this.yaw);
    const side = f === 0 ? 1 : -1;
    // the knee points forward and a little out
    const px = fx - fy * side * 0.15;
    const py = fy + fx * side * 0.15;
    solveTwoBone(p[h]!, p[h + 1]!, p[h + 2]!, aim[a]!, aim[a + 1]!, aim[a + 2]!, px, py, 0, this.thigh, this.shank, soft, maxReach, this.up, 0, this.lo, 0, this.ik);
    // the hip's local turn: the pelvis's world turn undone
    quatConjugate(this.qa, 0, this.fk2.rot, 0);
    quatMul(tg.local, HIP[f]! * 4, this.qa, 0, this.up, 0);
    quatNormalize(tg.local, HIP[f]! * 4);
    quatConjugate(this.qa, 0, this.up, 0);
    quatMul(tg.local, KNEE[f]! * 4, this.qa, 0, this.lo, 0);
    quatNormalize(tg.local, KNEE[f]! * 4);
    // the foot: level along the way he faces (planted), or pitched, never with the toes in the grass
    const toeF = this.toeF;
    const az = this.ik.end[2]!;
    const pitch = Math.min(fPitch[f]!, Math.asin(clamp((az - ankleH - 0.004) / toeF, -0.5, 1)));
    quatFromYawPitchRoll(this.qb, 0, fState[f] === F_LOCK ? this.spotYaw[f]! : this.yaw + side * 0.1, pitch, 0);
    quatConjugate(this.qa, 0, this.lo, 0);
    quatMul(tg.local, ANKLE[f]! * 4, this.qa, 0, this.qb, 0);
    quatNormalize(tg.local, ANKLE[f]! * 4);
    // a planted foot the leg cannot reach exactly is not planted
    if (Math.hypot(this.ik.end[0]! - aim[a]!, this.ik.end[1]! - aim[a + 1]!, this.ik.end[2]! - aim[a + 2]!) > lockTol) contact[f] = 0;
  }

  /** The standing pose turned to where he faces now, as the target of the end. */
  private makeStand(heading: number, x: number, y: number): void {
    const t = this.target;
    t.local.set(this.stand.local);
    quatFromAxisAngle(this.qa, 0, 0, 0, 1, wrapPi(heading - this.standYaw));
    quatMul(t.rootRot, 0, this.qa, 0, this.stand.rootRot, 0);
    quatNormalize(t.rootRot, 0);
    t.rootPos.set(this.stand.rootPos);
    // the stand is where he is now (the solver is restarted there)
    t.rootPos[0] = x;
    t.rootPos[1] = y;
  }

  /** The last stage: no drawn rotation turns more than `turnStep` from the one drawn on the step before. */
  private bound(out: Pose): boolean {
    let acted = boundQ(out.rootRot, 0, this.prev.rootRot, 0, turnStep, this.qc);
    for (let j = 1; j < this.skel.count; j++) acted = boundQ(out.local, j * 4, this.prev.local, j * 4, turnStep, this.qc) || acted;
    return acted;
  }
}

/** Turns q (at o) back to at most `max` from `from` (at fo), the short way. Returns true when it had to. */
function boundQ(q: Float64Array, o: number, from: Float64Array, fo: number, max: number, scratch: Float64Array): boolean {
  const ang = quatAngleBetween(q, o, from, fo);
  if (ang <= max) return false;
  // (not finite: the one before is kept)
  if (ang === ang) slerpQuat(scratch, 0, from, fo, q, o, max / ang);
  for (let i = 0; i < 4; i++) q[o + i] = ang === ang ? scratch[i]! : from[fo + i]!;
  return true;
}

/** Steps of the blend in: shorter when the touch is close (a late press), so the body is its own before the crouch ends or the touch. */
function inLength(v: AirView): number {
  return clamp((v.takeoff >= 0 ? v.takeoff - 3 : v.kind === AIRK.poke ? v.contact - 1 : v.contact - 3) - v.step, 3, inSteps);
}

/** Three numbers into an array at `o`. */
function set3(arr: Float64Array, o: number, x: number, y: number, z: number): void {
  arr[o] = x;
  arr[o + 1] = y;
  arr[o + 2] = z;
}

function copyPose(a: Pose, b: Pose): void {
  b.rootPos.set(a.rootPos);
  b.rootRot.set(a.rootRot);
  b.local.set(a.local);
}

/** out = from towards target by e, every rotation spherically; the root's place in a straight line. */
function blendPose(skel: Skeleton, from: Pose, target: Pose, e: number, out: Pose): void {
  slerpQuat(out.rootRot, 0, from.rootRot, 0, target.rootRot, 0, e);
  for (let j = 1; j < skel.count; j++) slerpQuat(out.local, j * 4, from.local, j * 4, target.local, j * 4, e);
  quatSetIdentity(out.local, 0);
  for (let i = 0; i < 3; i++) out.rootPos[i] = from.rootPos[i]! + (target.rootPos[i]! - from.rootPos[i]!) * e;
}
