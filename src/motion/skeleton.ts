/**
 * The footballer's skeleton: joints, parents, rest offsets, and the pose type.
 * Plain TypeScript, no three.js, no browser APIs. Axes are the simulation's: x forward (the way he faces at heading 0),
 * y to his left, z up. In the rest pose he stands upright with arms hanging, feet flat, and his toes on z = 0.
 */
import { quatSetIdentity, type Quat, type Vec3 } from './math';

/** Joint indices. A parent always has a lower index than its children, so forward kinematics is one pass. */
export const J = {
  pelvis: 0,
  spine: 1,
  chest: 2,
  neck: 3,
  head: 4,
  hipL: 5,
  kneeL: 6,
  ankleL: 7,
  toeL: 8,
  shoulderL: 9,
  elbowL: 10,
  wristL: 11,
  hipR: 12,
  kneeR: 13,
  ankleR: 14,
  toeR: 15,
  shoulderR: 16,
  elbowR: 17,
  wristR: 18,
} as const;

export const JOINT_COUNT = 19;

export const JOINT_NAMES: readonly string[] = [
  'pelvis', 'spine', 'chest', 'neck', 'head',
  'hipL', 'kneeL', 'ankleL', 'toeL', 'shoulderL', 'elbowL', 'wristL',
  'hipR', 'kneeR', 'ankleR', 'toeR', 'shoulderR', 'elbowR', 'wristR',
];

/** Parent of each joint. The pelvis is the root and has none (-1). The right side mirrors the left, seven joints on. */
export const PARENT: readonly number[] = [
  -1, J.pelvis, J.spine, J.chest, J.neck,
  J.pelvis, J.hipL, J.kneeL, J.ankleL, J.chest, J.shoulderL, J.elbowL,
  J.pelvis, J.hipR, J.kneeR, J.ankleR, J.chest, J.shoulderR, J.elbowR,
];

/** +1 for the left side, -1 for the right, 0 for the centre line. */
export const SIDE: readonly number[] = [
  0, 0, 0, 0, 0,
  1, 1, 1, 1, 1, 1, 1,
  -1, -1, -1, -1, -1, -1, -1,
];

export interface Skeleton {
  readonly height: number;
  readonly build: number;
  readonly count: number;
  readonly parent: Int16Array;
  /** Rest offset of each joint from its parent, in the parent's frame: 3 numbers per joint. The pelvis row is zero. */
  readonly offset: Float64Array;
  /** Height of the pelvis above the ground when he stands in the rest pose. */
  readonly restRootHeight: number;
}

/**
 * Bone lengths as shares of height, from the Drillis and Contini (1966) body-proportion figure, read in the copy printed
 * in Almeida et al. 2025 (docs/research.md, 9.9; Winter's own page was not opened). "Printed" = the figure shows that
 * number; "Calculated" = a difference of printed heights; "placeholder" = the figure does not give it, so it stays a
 * value tuned by eye. Printed heights above the ground (shares of H): chin 0.870, shoulder 0.818, hip joint 0.530, knee
 * 0.285, ankle 0.039; printed widths: shoulders 0.259 (half 0.129), hips 0.191; head 0.130 tall, foot 0.152 long,
 * upper arm 0.186, forearm 0.146.
 */
const SHARE = {
  thigh: 0.245, // Calculated: 0.530 - 0.285 (also printed as 0.245 for men in Table 4 of PMC9602786)
  shank: 0.246, // Calculated: 0.285 - 0.039
  ankleHeight: 0.039, // Printed
  footForward: 0.12, // placeholder: the figure gives the foot 0.152 long but not where the ankle sits along it
  // hipHalfWidth: not a share; see hipJointHalf() (Hara et al. 2016). The figure's 0.191 is the outer hip breadth.
  spineLen: 0.1, // placeholder split of the trunk; spine + chest + shoulderUp = 0.288, Calculated (shoulder 0.818 - hip 0.530)
  chestLen: 0.148, // placeholder split, see spineLen
  shoulderUp: 0.04, // placeholder split, see spineLen
  shoulderHalfWidth: 0.1183, // Calculated: half the biacromial breadth, 16.34 / 69.09 in (ANSUR II medians, men); research 9.9
  neckLen: 0.07, // placeholder split of shoulder to head centre
  headLen: 0.087, // Calculated: the head joint is the head's centre, 1 - 0.130 / 2 = 0.935; hip 0.530 + spine 0.1 + chest 0.148 + neck 0.07 + 0.087 = 0.935
  upperArm: 0.186, // Printed
  forearm: 0.146, // Printed
} as const;

/**
 * Each hip joint's distance from the middle of the pelvis, as a share of height: Hara et al. 2016 (Sci Rep 6:37707,
 * proposed equations), HJC_Y = 8 + 0.086 LL in mm, LL the clinical leg length (ASIS to the medial malleolus). LL is not
 * in our figure, so it is Calculated: hip joint to ankle (0.491 H) plus the hip joint's depth below the ASIS from the
 * same paper (HJC_Z = -9 - 0.078 LL mm), LL = (0.491 H + 0.009) / 0.922. At 1.80 m that is 0.0913 m, 0.0507 of height;
 * the share is used at every height so positions scale with height (at 1.65 and 1.95 m it differs from the equation by
 * under 1 mm). Before: 0.0955, the figure's outer hip breadth halved. Research 9.9.
 */
const HIP_JOINT_HALF = (0.008 + (0.086 * ((SHARE.thigh + SHARE.shank) * 1.8 + 0.009)) / 0.922) / 1.8;

/**
 * Build a skeleton for a player of `height` metres. `build` scales the widths only (hips and shoulders): 1 is average,
 * above 1 is broader. Bone lengths come from the height.
 */
export function makeSkeleton(height = 1.8, build = 1): Skeleton {
  const H = height;
  const off = new Float64Array(JOINT_COUNT * 3);
  const set = (j: number, x: number, y: number, z: number) => {
    off[j * 3] = x;
    off[j * 3 + 1] = y;
    off[j * 3 + 2] = z;
  };
  set(J.spine, 0, 0, SHARE.spineLen * H);
  set(J.chest, 0, 0, SHARE.chestLen * H);
  set(J.neck, 0, 0, SHARE.neckLen * H);
  set(J.head, 0, 0, SHARE.headLen * H);
  for (const [s, base] of [[1, J.hipL], [-1, J.hipR]] as const) {
    set(base, 0, s * HIP_JOINT_HALF * H * build, 0);
    set(base + 1, 0, 0, -SHARE.thigh * H); // knee
    set(base + 2, 0, 0, -SHARE.shank * H); // ankle
    set(base + 3, SHARE.footForward * H, 0, -SHARE.ankleHeight * H); // toe
    set(base + 4, 0, s * SHARE.shoulderHalfWidth * H * build, SHARE.shoulderUp * H); // shoulder, from the chest
    set(base + 5, 0, 0, -SHARE.upperArm * H); // elbow
    set(base + 6, 0, 0, -SHARE.forearm * H); // wrist
  }
  const parent = new Int16Array(PARENT);
  return {
    height: H,
    build,
    count: JOINT_COUNT,
    parent,
    offset: off,
    restRootHeight: (SHARE.thigh + SHARE.shank + SHARE.ankleHeight) * H,
  };
}

/**
 * A pose: where the pelvis is, how the whole body is turned, and one local rotation per joint (relative to its parent).
 * `local` holds 4 numbers per joint; the pelvis slot is unused (the root's turn is `rootRot`) and stays the identity.
 */
export interface Pose {
  /** Pelvis position in world space (x, y, z). */
  readonly rootPos: Vec3;
  /** The root's rotation (x, y, z, w): yaw for heading, plus any lean or tilt. */
  readonly rootRot: Quat;
  readonly local: Float64Array;
}

export function makePose(count = JOINT_COUNT): Pose {
  const local = new Float64Array(count * 4);
  for (let j = 0; j < count; j++) quatSetIdentity(local, j * 4);
  const rootRot = new Float64Array(4);
  rootRot[3] = 1;
  return { rootPos: new Float64Array(3), rootRot, local };
}

/** Write the rest pose into `out` (or a new pose): upright, arms hanging, standing at (x, y) facing x. */
export function restPose(skel: Skeleton, out: Pose = makePose(skel.count)): Pose {
  out.rootPos[0] = 0;
  out.rootPos[1] = 0;
  out.rootPos[2] = skel.restRootHeight;
  quatSetIdentity(out.rootRot, 0);
  for (let j = 0; j < skel.count; j++) quatSetIdentity(out.local, j * 4);
  return out;
}
