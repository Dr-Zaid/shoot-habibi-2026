/**
 * The actions that take the body over (Milestone 4 drawing): the slide tackle, being knocked down by one, and the throw-in.
 * Plain TypeScript: no three.js, no browser APIs, no clock, no randomness, no allocation per step. The solver
 * (src/motion/locomotion.ts) owns one `ActionBody` and the caller (src/render/feed.ts, src/review/traces.ts) fills one
 * `ActionView` from the simulation each step.
 *
 * - The slide: he drops low and slides on his hip, the leading leg (his strong foot) straight out along the slide, the other
 *   leg bent under him, the arms out for balance. He stays down for as long as the simulation holds him, then gets up in the
 *   simulation's last `riseSeconds`.
 * - Knocked down: taken out by a slide he falls forward onto his front, arms out ahead, one knee bent, head up; he lies for
 *   the middle of the knock-down time and gets up in the last part.
 * - The throw-in: an upper-body overlay on the standing (or walking) body, feet on the ground: the ball is held in both hands
 *   above and behind the head, he arches back as he charges, then brings both arms forward over the head in the contact delay
 *   the simulation gives a throw; after the release the arms come down.
 *
 * How it keeps the bars (docs/plans/m2-player-movement.md, "Definitions the tests use"). The slide and the knock-down own the
 * whole body: the gait is not run while they last, and both feet are reported as not planted, so no foot can slip. The body is
 * blended from the pose last drawn to the action's pose over `IN_STEPS`, and from the action's pose to the standing pose over
 * `OUT_STEPS` or more, by one eased weight on every joint's rotation (a spherical blend, so no joint turns more than 1.5 times
 * its whole difference divided by the steps), and the solver's last stage (`boundTurns`) bounds what is left. The stand it ends in is
 * the solver's own standing pose, so when the solver is restarted at the player's place the pose does not change.
 * The throw-in changes only the arms, the trunk's lean and the head, by weights that move at fixed rates.
 */
import {
  DEG,
  quatConjugate,
  quatFromAxisAngle,
  quatFromYawPitchRoll,
  quatMul,
  quatSetIdentity,
  quatNormalize,
} from './math';
import { forwardKinematics, makeFkOutput } from './fk';
import { J, makePose, type Pose, type Skeleton } from './skeleton';

/** Which action owns the body (0: none). */
export const ACT = { none: 0, slide: 1, knocked: 2 } as const;
/** Where the throw-in is (0: not a throw-in). */
export const THROW = { none: 0, hold: 1, throw: 2 } as const;

/** What the solver is told about the actions, filled by the caller from the simulation after each step. */
export interface ActionView {
  /** ACT: a slide in progress, or a knock-down in progress (0: neither). */
  kind: number;
  /** Seconds until the simulation ends it (the slide's steps left; the knock-down's time left). */
  remaining: number;
  /** The simulation says he is in the last part, getting up (the slide's 'rise' phase). */
  rising: boolean;
  /** The leading leg of a slide: 0 left, 1 right (his strong foot). */
  lead: number;
  /** THROW: he holds the ball for a throw-in, or the throw is under way (the contact delay). */
  throwState: number;
  /** The throw's progress, 0 at the release of the button to 1 at the release of the ball. */
  throwU: number;
  /** How far the throw-in is charged (the button held), 0..1. */
  throwCharge: number;
}

export function makeActionView(): ActionView {
  return { kind: ACT.none, remaining: 0, rising: false, lead: 1, throwState: THROW.none, throwU: 0, throwCharge: 0 };
}

export const ACTION = {
  /** Steps to drop into a slide and into a fall (the eased weight takes at most 1.5 times the whole difference over this many a step). */
  slideIn: 12,
  fallIn: 12,
  /** The fewest steps to get up, whatever the simulation says (an abrupt end of a slide or a knock-down gets up in this). */
  riseMin: 12,
  /** A knock-down gets up in its last this many seconds. */
  knockRise: 0.26,
  /** Not started when this little time is left (a slide that is already ending). */
  minRemaining: 0.3,
  /** The heading the body follows turns at most this much a step (rad). */
  yawStep: 8 * DEG,
  /** The pelvis sits this far behind the simulation's position in a slide (m, scaled by height), so the leading foot is where the simulation puts the feet. */
  slideBack: 0.15,
  /** The lowest any joint centre may be (m): the limbs' own thickness, so nothing goes under the grass. */
  floor: 0.045,
  // ---- the throw-in (rates are steps for the whole way)
  throwIn: 18,
  throwOut: 24,
  /** Shoulder pitch and elbow bend (rad, positive pitch is back) at the top of the wind-up and at the release. */
  windPitch: -150 * DEG,
  windElbow: 122 * DEG,
  windRoll: 22 * DEG,
  releasePitch: -170 * DEG,
  releaseElbow: 22 * DEG,
  releaseRoll: 10 * DEG,
  /** Extra arch and elbow bend with a full charge. */
  chargePitch: -10 * DEG,
  chargeElbow: 12 * DEG,
  /** Trunk pitch (spine and chest each) at the wind-up and at the release. */
  windArch: -10 * DEG,
  releaseArch: 7 * DEG,
  chargeArch: -6 * DEG,
} as const;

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

/** out = a turned towards b by t of the angle between them (spherical, the shorter way). `out` may be a or b. */
export function slerpQuat(out: Float64Array, oo: number, a: Float64Array, ao: number, b: Float64Array, bo: number, t: number): void {
  let dot = a[ao]! * b[bo]! + a[ao + 1]! * b[bo + 1]! + a[ao + 2]! * b[bo + 2]! + a[ao + 3]! * b[bo + 3]!;
  const sign = dot < 0 ? -1 : 1;
  dot = Math.min(1, Math.abs(dot));
  const half = Math.acos(dot);
  const sinHalf = Math.sin(half);
  let ka = 1 - t;
  let kb = t * sign;
  if (sinHalf > 1e-9) {
    ka = Math.sin((1 - t) * half) / sinHalf;
    kb = (Math.sin(t * half) / sinHalf) * sign;
  }
  const x = ka * a[ao]! + kb * b[bo]!;
  const y = ka * a[ao + 1]! + kb * b[bo + 1]!;
  const z = ka * a[ao + 2]! + kb * b[bo + 2]!;
  const w = ka * a[ao + 3]! + kb * b[bo + 3]!;
  const n = Math.hypot(x, y, z, w) || 1;
  out[oo] = x / n;
  out[oo + 1] = y / n;
  out[oo + 2] = z / n;
  out[oo + 3] = w / n;
}

const ypr = (local: Float64Array, joint: number, yaw: number, pitch: number, roll: number) => quatFromYawPitchRoll(local, joint * 4, yaw, pitch, roll);

/**
 * A shoulder's pitch and roll (q = Ry(pitch) Rx(roll), the way the gait builds it), into out[0], out[1]. A shoulder is blended
 * in these two angles, not as a rotation: the arm swings through the front from hanging to overhead, where a spherical blend
 * of the rotations would take the short way round, behind him, whenever the two are more than half a turn apart.
 */
function shoulderAngles(q: Float64Array, o: number, out: Float64Array): void {
  const x = q[o]!, y = q[o + 1]!, z = q[o + 2]!, w = q[o + 3]!;
  out[0] = Math.asin(clamp(2 * (w * y - z * x), -1, 1));
  out[1] = Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y));
}

/** Which phase the body is in: not owned, dropping into the action, in it, or getting up. */
const P_NONE = 0;
const P_IN = 1;
const P_OUT = 2;

export class ActionBody {
  /** The slide or knock-down owns the body (the solver does not run the gait). */
  active = false;
  /** ACT of the one that owns it. */
  kind: number = ACT.none;
  /** 1 while the body is dropping into it or in it; the blend's weight in the stand-up. For the tests and the sheets. */
  weight = 0;
  private phase = P_NONE;
  private t = 0;
  private n = 1;
  private yaw = 0;
  private readonly from: Pose;
  private readonly target: Pose;
  /** The solver's own standing pose, as captured when the action began (root rotation with the heading taken out). */
  private readonly stand: Pose;
  private standYaw = 0;
  private readonly fk;
  private readonly qa = new Float64Array(4);
  private readonly qb = new Float64Array(4);
  private readonly ang = new Float64Array(2);
  private readonly k: number;
  private lead = 1;
  // the throw-in overlay
  throwWeight = 0;
  private throwU = 0;
  private throwCharge = 0;
  private throwWas = 0;
  private readonly hand = new Float64Array(3);

  constructor(private readonly skel: Skeleton) {
    this.from = makePose(skel.count);
    this.target = makePose(skel.count);
    this.stand = makePose(skel.count);
    this.fk = makeFkOutput(skel.count);
    this.k = skel.height / 1.8;
  }

  /** Forget everything (the solver was restarted). */
  clear(): void {
    this.active = false;
    this.kind = ACT.none;
    this.weight = 0;
    this.phase = P_NONE;
    this.t = 0;
    this.throwWeight = 0;
    this.throwU = 0;
    this.throwCharge = 0;
    this.throwWas = 0;
  }

  /** Will a slide or a knock-down with this view begin now? */
  wantsStart(v: ActionView): boolean {
    if (this.active || v.kind === ACT.none || v.rising) return false;
    return v.remaining > ACTION.minRemaining;
  }

  /**
   * Begin: `drawn` is the pose as last drawn (the blend starts from it); `stand` is the solver's standing pose at the
   * player's place (the blend ends in it); `heading` is where the body faces now.
   */
  begin(v: ActionView, drawn: Pose, stand: Pose, standHeading: number, heading: number): void {
    this.copyPose(drawn, this.from);
    this.copyPose(stand, this.stand);
    this.standYaw = standHeading;
    this.active = true;
    this.kind = v.kind;
    this.lead = v.lead;
    this.phase = P_IN;
    this.t = 0;
    this.n = v.kind === ACT.slide ? ACTION.slideIn : ACTION.fallIn;
    this.yaw = heading;
    this.weight = 0;
  }

  private copyPose(a: Pose, b: Pose): void {
    b.rootPos.set(a.rootPos);
    b.rootRot.set(a.rootRot);
    b.local.set(a.local);
  }

  /**
   * One step: writes the body's pose into `out` (position, root rotation, every joint), for a player the simulation has at
   * (x, y) facing `heading`. Returns true on the step the body is back on its feet and the solver must be restarted at the
   * player: `out` is then the standing pose (to within the rounding of the solver's own).
   */
  step(v: ActionView, x: number, y: number, heading: number, drawn: Pose, out: Pose): boolean {
    // the heading the body follows
    this.yaw += clamp(wrapPi(heading - this.yaw), -ACTION.yawStep, ACTION.yawStep);
    // when does he get up? when the simulation says so, or when it has let go of him
    if (this.phase === P_IN || this.phase === P_NONE) {
      const gone = v.kind !== this.kind;
      const ending = this.kind === ACT.slide ? v.rising : v.remaining <= ACTION.knockRise;
      if (gone || ending) {
        // the blend to the stand starts from what is drawn now; it takes the time the simulation has left, at least `riseMin`
        this.copyPose(drawn, this.from);
        this.phase = P_OUT;
        this.t = 0;
        const left = gone ? 0 : Math.round(v.remaining / (1 / 60));
        this.n = Math.max(ACTION.riseMin, left);
      }
    }
    this.t++;
    const u = clamp(this.t / this.n, 0, 1);
    const e = smooth(u);
    if (this.phase === P_IN) {
      this.makeTarget(v, this.t);
      this.blend(this.from, this.target, e, x, y, out, ACTION.slideBack * this.k * (this.kind === ACT.slide ? e : 0));
      this.weight = e;
    } else {
      this.makeStand(this.yaw);
      this.blend(this.from, this.target, e, x, y, out, 0);
      this.weight = 1 - e;
    }
    if (this.kind === ACT.knocked) {
      // Reach before impact, then fold a knee under the hips while pressing up.
      const rise = this.phase === P_OUT;
      const pulse = 4 * e * (1 - e);
      const knee = this.lead === 0 ? J.kneeL : J.kneeR;
      const addPitch = (joint: number, degrees: number) => {
        quatFromAxisAngle(this.qa, 0, 0, 1, 0, degrees * DEG * pulse);
        quatMul(out.local, joint * 4, this.qa, 0, out.local, joint * 4);
      };
      addPitch(J.shoulderL, rise ? -20 : -29);
      addPitch(J.shoulderR, rise ? -16 : -24);
      addPitch(J.spine, rise ? 18 : 8);
      addPitch(knee, rise ? 44 : 17);
      addPitch(this.lead === 0 ? J.hipL : J.hipR, rise ? -48 : -12);
    }
    this.lift(out);
    if (this.phase === P_OUT && u >= 1) {
      this.active = false;
      this.kind = ACT.none;
      this.phase = P_NONE;
      this.weight = 0;
      return true;
    }
    return false;
  }

  /** The standing pose turned to where he faces now, as the target of the stand-up. */
  private makeStand(heading: number): void {
    const t = this.target;
    t.local.set(this.stand.local);
    // the stand's root rotation is Rz(standYaw) * body: turn it to this heading
    quatFromAxisAngle(this.qa, 0, 0, 0, 1, wrapPi(heading - this.standYaw));
    quatMul(t.rootRot, 0, this.qa, 0, this.stand.rootRot, 0);
    quatNormalize(t.rootRot, 0);
    t.rootPos[2] = this.stand.rootPos[2]!;
  }

  /** out = from towards target by e; the pelvis is over the simulation's place (x, y), `back` metres behind it along the body's heading. */
  private blend(from: Pose, target: Pose, e: number, x: number, y: number, out: Pose, back: number): void {
    slerpQuat(out.rootRot, 0, from.rootRot, 0, target.rootRot, 0, e);
    const n = this.skel.count;
    for (let j = 1; j < n; j++) {
      if (j === J.shoulderL || j === J.shoulderR) {
        shoulderAngles(from.local, j * 4, this.ang);
        const p0 = this.ang[0]!;
        const r0 = this.ang[1]!;
        // (Round 7: what the pitch and roll leave out of the drawn shoulder, a twist as hands on the hips have, fades out with
        // the blend, so the first step starts exactly where he was drawn. Not a half turn: an arm above the head (the fall's)
        // decomposes with one, which was always left out.)
        quatFromYawPitchRoll(this.qa, 0, 0, p0, r0);
        quatConjugate(this.qa, 0, this.qa, 0);
        quatMul(this.qb, 0, from.local, j * 4, this.qa, 0);
        shoulderAngles(target.local, j * 4, this.ang);
        quatFromYawPitchRoll(out.local, j * 4, 0, p0 + (this.ang[0]! - p0) * e, r0 + (this.ang[1]! - r0) * e);
        if (Math.abs(this.qb[3]!) < 1 - 1e-9 && Math.abs(this.qb[3]!) > 0.64) {
          quatSetIdentity(this.qa, 0);
          slerpQuat(this.qb, 0, this.qb, 0, this.qa, 0, e);
          quatMul(out.local, j * 4, this.qb, 0, out.local, j * 4);
        }
      } else slerpQuat(out.local, j * 4, from.local, j * 4, target.local, j * 4, e);
    }
    quatSetIdentity(out.local, 0);
    out.rootPos[0] = x - Math.cos(this.yaw) * back;
    out.rootPos[1] = y - Math.sin(this.yaw) * back;
    out.rootPos[2] = from.rootPos[2]! + (target.rootPos[2]! - from.rootPos[2]!) * e;
  }

  /** Raise the body (never lower it) so that no joint centre is below `floor`: a smooth function of the pose, so no jump. */
  private lift(out: Pose): void {
    forwardKinematics(this.skel, out, this.fk);
    let low = Infinity;
    for (let j = 0; j < this.skel.count; j++) low = Math.min(low, this.fk.pos[j * 3 + 2]!);
    const floor = ACTION.floor * this.k;
    if (low < floor) out.rootPos[2] = out.rootPos[2]! + (floor - low);
  }

  // ------------------------------------------------------------------ the poses

  /** The slide's or the fall's pose at `t` steps, into `target` (the root's rotation includes the heading the body follows). */
  private makeTarget(v: ActionView, t: number): void {
    const tg = this.target;
    const local = tg.local;
    for (let j = 0; j < this.skel.count; j++) quatSetIdentity(local, j * 4);
    if (v.kind === ACT.slide) this.slideTarget(local, tg);
    else this.fallTarget(local, tg, t);
  }

  private bodyRot(tg: Pose, pitch: number, roll: number): void {
    // Rz(yaw) * Rx(roll) * Ry(pitch): pitched over first (feet forward, head back), then rolled on to his side
    quatFromAxisAngle(this.qa, 0, 0, 1, 0, pitch);
    quatFromAxisAngle(this.qb, 0, 1, 0, 0, roll);
    quatMul(this.qa, 0, this.qb, 0, this.qa, 0);
    quatFromAxisAngle(this.qb, 0, 0, 0, 1, this.yaw);
    quatMul(tg.rootRot, 0, this.qb, 0, this.qa, 0);
    quatNormalize(tg.rootRot, 0);
  }

  /** On his hip, the leading (strong-foot) leg straight out along the slide, the other leg bent under, arms out for balance. */
  private slideTarget(local: Float64Array, tg: Pose): void {
    // the leading leg is on top: lying on his right side puts the left leg on top (m = +1)
    const m = this.lead === 0 ? 1 : -1;
    const A = SLIDE;
    this.bodyRot(tg, A.pitch, m * A.roll);
    tg.rootPos[2] = A.height * this.k;
    const top = m > 0 ? { hip: J.hipL, knee: J.kneeL, ankle: J.ankleL, sh: J.shoulderL, el: J.elbowL } : { hip: J.hipR, knee: J.kneeR, ankle: J.ankleR, sh: J.shoulderR, el: J.elbowR };
    const low = m > 0 ? { hip: J.hipR, knee: J.kneeR, ankle: J.ankleR, sh: J.shoulderR, el: J.elbowR } : { hip: J.hipL, knee: J.kneeL, ankle: J.ankleL, sh: J.shoulderL, el: J.elbowL };
    // m is the side of the top leg (left +1): hip roll out of the pelvis is positive for the left leg
    ypr(local, top.hip, 0, A.topHipPitch, m * A.topHipOut);
    ypr(local, top.knee, 0, A.topKnee, 0);
    ypr(local, top.ankle, 0, A.topAnkle, 0);
    ypr(local, low.hip, 0, A.lowHipPitch, -m * A.lowHipOut);
    ypr(local, low.knee, 0, A.lowKnee, 0);
    ypr(local, low.ankle, 0, A.lowAnkle, 0);
    ypr(local, J.spine, 0, A.spine, 0);
    ypr(local, J.chest, 0, A.chest, -m * A.chestRoll);
    ypr(local, J.neck, 0, A.neck, 0);
    ypr(local, J.head, 0, A.head, 0);
    ypr(local, top.sh, 0, A.topArmPitch, m * A.topArmOut);
    quatFromAxisAngle(local, top.el * 4, 0, 1, 0, -A.topElbow);
    ypr(local, low.sh, 0, A.lowArmPitch, -m * A.lowArmOut);
    quatFromAxisAngle(local, low.el * 4, 0, 1, 0, -A.lowElbow);
  }

  /** Face down on the grass, arms out ahead to break the fall, one knee bent, head up. */
  private fallTarget(local: Float64Array, tg: Pose, _t: number): void {
    const F = FALL;
    const m = this.lead === 0 ? 1 : -1;
    this.bodyRot(tg, F.pitch, m * F.roll);
    tg.rootPos[2] = F.height * this.k;
    // the bent knee is the strong foot's
    const bent = m > 0 ? { hip: J.hipL, knee: J.kneeL, ankle: J.ankleL } : { hip: J.hipR, knee: J.kneeR, ankle: J.ankleR };
    const flat = m > 0 ? { hip: J.hipR, knee: J.kneeR, ankle: J.ankleR } : { hip: J.hipL, knee: J.kneeL, ankle: J.ankleL };
    ypr(local, bent.hip, 0, F.bentHip, m * F.bentOut);
    ypr(local, bent.knee, 0, F.bentKnee, 0);
    ypr(local, bent.ankle, 0, F.ankle, 0);
    ypr(local, flat.hip, 0, F.flatHip, -m * F.flatOut);
    ypr(local, flat.knee, 0, F.flatKnee, 0);
    ypr(local, flat.ankle, 0, F.ankle, 0);
    ypr(local, J.spine, 0, F.spine, 0);
    ypr(local, J.chest, 0, F.chest, 0);
    ypr(local, J.neck, 0, F.neck, 0);
    ypr(local, J.head, 0, F.head, 0);
    for (const sg of [1, -1] as const) {
      ypr(local, sg === 1 ? J.shoulderL : J.shoulderR, 0, F.armPitch, sg * F.armOut);
      quatFromAxisAngle(local, (sg === 1 ? J.elbowL : J.elbowR) * 4, 0, 1, 0, -F.elbow);
    }
  }

  // ------------------------------------------------------------------ the throw-in

  /**
   * The throw-in's weight and progress for this step. `ballHeld`: he holds the ball for the throw. Called every step by the
   * solver; with no throw-in anywhere near, nothing here changes anything.
   */
  throwStep(v: ActionView): void {
    const state = v.throwState;
    if (state !== THROW.none) {
      this.throwWeight = Math.min(1, this.throwWeight + 1 / ACTION.throwIn);
      this.throwCharge = v.throwCharge;
      this.throwU = state === THROW.throw ? clamp(v.throwU, 0, 1) : 0;
    } else if (this.throwWeight > 0) {
      // after the release the arms stay where the throw ended and then come down; after an abandoned throw-in they just come down
      this.throwU = this.throwWas === THROW.throw ? 1 : 0;
      this.throwWeight = Math.max(0, this.throwWeight - 1 / ACTION.throwOut);
    } else {
      this.throwU = 0;
    }
    this.throwWas = state !== THROW.none ? state : this.throwWeight > 0 ? this.throwWas : 0;
  }

  /** Blend the throw-in's arms, arch and head over the gait's pose in `local`. */
  throwApply(local: Float64Array, q: Float64Array): void {
    const w = smooth(this.throwWeight);
    if (w <= 0) return;
    const A = ACTION;
    const c = this.throwCharge;
    const u = this.throwU;
    const wp = A.windPitch + A.chargePitch * c;
    const we = A.windElbow + A.chargeElbow * c;
    const pitch = wp + (A.releasePitch - wp) * u;
    const elbow = we + (A.releaseElbow - we) * u;
    const roll = A.windRoll + (A.releaseRoll - A.windRoll) * u;
    for (let f = 0; f < 2; f++) {
      const sg = f === 0 ? 1 : -1;
      const sh = f === 0 ? J.shoulderL : J.shoulderR;
      const el = f === 0 ? J.elbowL : J.elbowR;
      shoulderAngles(local, sh * 4, this.ang);
      const p0 = this.ang[0]!;
      const r0 = this.ang[1]!;
      // (a twist the pitch and roll leave out fades with the weight, as in `blend`)
      quatFromYawPitchRoll(this.qa, 0, 0, p0, r0);
      quatConjugate(this.qa, 0, this.qa, 0);
      quatMul(this.qb, 0, local, sh * 4, this.qa, 0);
      quatFromYawPitchRoll(local, sh * 4, 0, p0 + (pitch - p0) * w, r0 + (sg * roll - r0) * w);
      if (Math.abs(this.qb[3]!) < 1 - 1e-9 && Math.abs(this.qb[3]!) > 0.64) {
        quatSetIdentity(this.qa, 0);
        slerpQuat(this.qb, 0, this.qb, 0, this.qa, 0, w);
        quatMul(local, sh * 4, this.qb, 0, local, sh * 4);
      }
      // the elbow: a bend about one axis, blended as an angle
      const b0 = -2 * Math.atan2(local[el * 4 + 1]!, local[el * 4 + 3]!);
      quatFromAxisAngle(local, el * 4, 0, 1, 0, -(b0 + (elbow - b0) * w));
      quatSetIdentity(local, (f === 0 ? J.wristL : J.wristR) * 4);
    }
    // the arch: back while he winds up and charges, forward as he lets go
    const arch = (A.windArch + A.chargeArch * c + (A.releaseArch - A.windArch - A.chargeArch * c) * u) * w;
    quatFromYawPitchRoll(q, 0, 0, arch, 0);
    quatMul(local, J.spine * 4, q, 0, local, J.spine * 4);
    quatMul(local, J.chest * 4, q, 0, local, J.chest * 4);
    // the head tips back to see the ball above him, and comes forward as it is thrown
    quatFromYawPitchRoll(q, 0, 0, (-14 * DEG * (1 - u) + 4 * DEG * u) * w, 0);
    quatMul(local, J.neck * 4, q, 0, local, J.neck * 4);
  }

  /** Where the ball sits in his hands (world space) after the last step's forward kinematics `pos` (3 numbers a joint): between the two hands. */
  handsMid(pos: Float64Array, out: Float64Array): void {
    let x = 0;
    let y = 0;
    let z = 0;
    for (const [e, wr] of [[J.elbowL, J.wristL], [J.elbowR, J.wristR]] as const) {
      const dx = pos[wr * 3]! - pos[e * 3]!;
      const dy = pos[wr * 3 + 1]! - pos[e * 3 + 1]!;
      const dz = pos[wr * 3 + 2]! - pos[e * 3 + 2]!;
      const d = Math.hypot(dx, dy, dz) || 1;
      const reach = 0.1 * this.k;
      x += pos[wr * 3]! + (dx / d) * reach;
      y += pos[wr * 3 + 1]! + (dy / d) * reach;
      z += pos[wr * 3 + 2]! + (dz / d) * reach;
    }
    out[0] = x / 2;
    out[1] = y / 2;
    out[2] = z / 2;
  }
}

/** The slide's pose, in radians. Angles of limbs are in the body's frame: the body is first pitched over and rolled on to its side. */
const SLIDE = {
  /** The body lies back (head behind, feet ahead) and rolled on to its side. */
  pitch: -80 * DEG,
  roll: 74 * DEG,
  /** Pelvis height above the grass when the lowest joint is not the limit (m at 1.80 m). */
  height: 0.2,
  topHipPitch: -10 * DEG,
  topHipOut: 8 * DEG,
  topKnee: 6 * DEG,
  topAnkle: 30 * DEG,
  lowHipPitch: -50 * DEG,
  lowHipOut: 12 * DEG,
  lowKnee: 100 * DEG,
  lowAnkle: 14 * DEG,
  spine: 10 * DEG,
  chest: 8 * DEG,
  chestRoll: 10 * DEG,
  neck: 26 * DEG,
  head: 10 * DEG,
  topArmPitch: 22 * DEG,
  topArmOut: 58 * DEG,
  topElbow: 28 * DEG,
  lowArmPitch: 55 * DEG,
  lowArmOut: 22 * DEG,
  lowElbow: 70 * DEG,
} as const;

/** The fall's pose. */
const FALL = {
  /** Pitched forward (head ahead, face to the grass), a little rolled. */
  pitch: 80 * DEG,
  roll: 18 * DEG,
  height: 0.22,
  bentHip: -36 * DEG,
  bentOut: 14 * DEG,
  bentKnee: 78 * DEG,
  flatHip: 4 * DEG,
  flatOut: 6 * DEG,
  flatKnee: 4 * DEG,
  ankle: 28 * DEG,
  spine: -6 * DEG,
  chest: -8 * DEG,
  neck: -22 * DEG,
  head: -14 * DEG,
  /** Arms stretched out ahead (up the body, past the head) and a little apart. */
  armPitch: -168 * DEG,
  armOut: 24 * DEG,
  elbow: 16 * DEG,
} as const;

