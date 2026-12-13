/**
 * The drawing skeleton of the realistic player: the 19 motion joints, plus 14 helper bones that only the skin uses.
 * A helper turns half as far as its joint (shoulder, elbow, hip, knee), or turns without the twist (upper arm), or takes
 * half the twist (forearm), so flesh bends round a joint instead of folding flat. One more a side carries the leg of the
 * shorts: it goes with the thigh but hangs, so loose cloth lies on top of a raised leg and sags below it. The movement code
 * knows nothing of them.
 * No three.js here: the build tool (tools/humans/) uses the same functions, so the mesh and the game always agree.
 */
import { J, JOINT_COUNT, PARENT, quatMul, quatNormalize, quatSqrt, rotateVec, type Pose, type Skeleton } from '../../motion';

/** Helper bones, numbered after the motion joints: seven a side, left then right. */
export const H = { shoulderHalf: 0, armSwing: 1, elbowHalf: 2, foreTwist: 3, hipHalf: 4, kneeHalf: 5, shortsLeg: 6 } as const;
export const HELPERS_A_SIDE = 7;
/** How far the cloth of a shorts leg can drop before it rests on the thigh, in metres. */
export const SHORTS_SLACK = 0.016;
export const BONE_COUNT = JOINT_COUNT + HELPERS_A_SIDE * 2;
export const helper = (h: number, left: boolean): number => JOINT_COUNT + h + (left ? 0 : HELPERS_A_SIDE);

/** Parent of every bone. */
export const BONE_PARENT: readonly number[] = [
  ...PARENT,
  ...[0, J.hipR - J.hipL].flatMap((s) => [J.chest, J.chest, J.shoulderL + s, J.elbowL + s, J.pelvis, J.hipL + s, J.hipL + s]),
];

/** Rest offset of every bone from its parent, 3 numbers a bone. */
export function boneOffsets(skel: Skeleton): Float64Array {
  const out = new Float64Array(BONE_COUNT * 3);
  out.set(skel.offset);
  for (const left of [true, false]) {
    const s = left ? 0 : J.hipR - J.hipL;
    const at = (h: number, joint: number, share: number) => {
      for (let a = 0; a < 3; a++) out[helper(h, left) * 3 + a] = skel.offset[(joint + s) * 3 + a]! * share;
    };
    at(H.shoulderHalf, J.shoulderL, 1);
    at(H.armSwing, J.shoulderL, 1);
    at(H.elbowHalf, J.elbowL, 1);
    at(H.foreTwist, J.wristL, 0.6);
    at(H.hipHalf, J.hipL, 1);
    at(H.kneeHalf, J.kneeL, 1);
    at(H.shortsLeg, J.kneeL, 0.4);
  }
  return out;
}

const turn = new Float64Array(4);
const inv = new Float64Array(4);
const axis = new Float64Array(3);

/**
 * The local turn of every helper bone for a pose. `bind` is the pose the mesh was modelled in (4 numbers a joint): the
 * shoulder helpers are measured from it, because an arm held out to the side is the middle of what an arm does.
 * Writes 4 numbers a helper into `out`. Allocates nothing.
 */
export function helperTurns(local: Float64Array, bind: Float64Array, out: Float64Array): void {
  for (let side = 0; side < 2; side++) {
    const s = side * (J.hipR - J.hipL);
    const o = side * HELPERS_A_SIDE * 4;
    const sh = (J.shoulderL + s) * 4;
    // the shoulder's turn since the modelled pose, in the chest's frame
    inv[0] = -bind[sh]!;
    inv[1] = -bind[sh + 1]!;
    inv[2] = -bind[sh + 2]!;
    inv[3] = bind[sh + 3]!;
    quatMul(turn, 0, local, sh, inv, 0);
    quatSqrt(out, o, turn, 0);
    quatMul(out, o, out, o, bind, sh);
    // the same without the twist about the arm's own (modelled) direction
    rotateVec(axis, 0, bind, sh, 0, 0, -1);
    const d = turn[0]! * axis[0]! + turn[1]! * axis[1]! + turn[2]! * axis[2]!;
    inv[0] = -axis[0]! * d;
    inv[1] = -axis[1]! * d;
    inv[2] = -axis[2]! * d;
    inv[3] = turn[3]!;
    quatNormalize(inv, 0);
    quatMul(turn, 0, turn, 0, inv, 0);
    quatMul(out, o + 4, turn, 0, bind, sh);
    quatSqrt(out, o + 8, local, (J.elbowL + s) * 4);
    // half of the hand's twist about the forearm
    const w = (J.wristL + s) * 4;
    inv[0] = 0;
    inv[1] = 0;
    inv[2] = local[w + 2]!;
    inv[3] = local[w + 3]!;
    quatNormalize(inv, 0);
    quatSqrt(out, o + 12, inv, 0);
    quatSqrt(out, o + 16, local, (J.hipL + s) * 4);
    quatSqrt(out, o + 20, local, (J.kneeL + s) * 4);
    out[o + 24] = out[o + 25] = out[o + 26] = 0;
    out[o + 27] = 1;
  }
}

/**
 * How the two shorts-leg bones hang: for each side, 3 numbers to add to the bone's rest offset, in the thigh's frame (down
 * the world's slope, square to the thigh). `rootRot` is the pelvis's turn. Allocates nothing.
 */
export function shortsHang(rootRot: Float64Array, local: Float64Array, out: Float64Array): void {
  for (let side = 0; side < 2; side++) {
    quatMul(turn, 0, rootRot, 0, local, (J.hipL + side * (J.hipR - J.hipL)) * 4);
    quatNormalize(turn, 0);
    turn[0] = -turn[0]!;
    turn[1] = -turn[1]!;
    turn[2] = -turn[2]!;
    rotateVec(axis, 0, turn, 0, 0, 0, -1);
    out[side * 3] = axis[0]! * SHORTS_SLACK;
    out[side * 3 + 1] = axis[1]! * SHORTS_SLACK;
    out[side * 3 + 2] = 0;
  }
}

/** World place (3 numbers) and turn (4 numbers) of every bone for a pose: for the build tool and the tests. */
export function boneWorld(skel: Skeleton, pose: Pose, bind: Float64Array): { pos: Float64Array; rot: Float64Array } {
  const off = boneOffsets(skel);
  const hang = new Float64Array(6);
  shortsHang(pose.rootRot, pose.local, hang);
  for (let side = 0; side < 2; side++) for (let a = 0; a < 3; a++) off[helper(H.shortsLeg, side === 0) * 3 + a]! += hang[side * 3 + a]!;
  const local = new Float64Array(BONE_COUNT * 4);
  local.set(pose.local);
  const extra = new Float64Array(HELPERS_A_SIDE * 8);
  helperTurns(pose.local, bind, extra);
  local.set(extra, JOINT_COUNT * 4);
  const pos = new Float64Array(BONE_COUNT * 3);
  const rot = new Float64Array(BONE_COUNT * 4);
  pos.set(pose.rootPos);
  rot.set(pose.rootRot);
  for (let j = 1; j < BONE_COUNT; j++) {
    const p = BONE_PARENT[j]!;
    rotateVec(pos, j * 3, rot, p * 4, off[j * 3]!, off[j * 3 + 1]!, off[j * 3 + 2]!);
    for (let a = 0; a < 3; a++) pos[j * 3 + a] = pos[j * 3 + a]! + pos[p * 3 + a]!;
    quatMul(rot, j * 4, rot, p * 4, local, j * 4);
  }
  return { pos, rot };
}

/**
 * One body fits everybody: how each bone's flesh is sized for a player of another height and build. Lengths follow his height
 * (as his bones do), thickness follows his build, and a tall man's head is a little smaller for his size than a short man's.
 * Returns 12 numbers a bone (three rows of four): from the modelled mesh, in metres, to the bone's own frame. Multiplied by the
 * bone's place in the world this is all the graphics card needs. `bind` is the pose the mesh was modelled in.
 */
export function fleshRows(ref: Skeleton, bind: Float64Array, skel: Skeleton): Float32Array {
  const rest: Pose = { rootPos: Float64Array.of(0, 0, ref.restRootHeight), rootRot: Float64Array.of(0, 0, 0, 1), local: bind };
  const at = boneWorld(ref, rest, bind);
  const k = skel.height / ref.height;
  const b = skel.build / ref.build;
  const round = k * (1 + (b - 1) * 1.25);
  const head = k * k ** -0.4 * (1 + (b - 1) * 0.15);
  const out = new Float32Array(BONE_COUNT * 12);
  const inv2 = new Float64Array(4);
  const v = new Float64Array(3);
  for (let j = 0; j < BONE_COUNT; j++) {
    const main = j < JOINT_COUNT ? j : BONE_PARENT[j]!;
    const helperOf = j >= JOINT_COUNT ? (j - JOINT_COUNT) % HELPERS_A_SIDE : -1;
    let s: [number, number, number] = [round, round, k];
    if (main === J.head && helperOf < 0) s = [head, head, head];
    else if (main === J.pelvis && helperOf < 0) s = [k * (1 + (b - 1) * 1.3), k * b, k];
    else if (main === J.spine || (main === J.chest && helperOf < 0)) s = [k * (1 + (b - 1) * 1.3), k * b, k];
    else if (main === J.neck) s = [k * (1 + (b - 1) * 0.9), k * (1 + (b - 1) * 0.9), k];
    else if (j === J.ankleL || j === J.ankleR || j === J.toeL || j === J.toeR) s = [k, k, k];
    else if (j === J.wristL || j === J.wristR) s = [k * (0.97 + (b - 1) * 0.6), k * (1.035 + (b - 1) * 0.75), k];
    for (let a = 0; a < 3; a++) inv2[a] = -at.rot[j * 4 + a]!;
    inv2[3] = at.rot[j * 4 + 3]!;
    for (let c = 0; c < 4; c++) {
      if (c < 3) rotateVec(v, 0, inv2, 0, c === 0 ? 1 : 0, c === 1 ? 1 : 0, c === 2 ? 1 : 0);
      else rotateVec(v, 0, inv2, 0, -at.pos[j * 3]!, -at.pos[j * 3 + 1]!, -at.pos[j * 3 + 2]!);
      for (let r = 0; r < 3; r++) out[j * 12 + r * 4 + c] = v[r]! * s[r]!;
    }
  }
  return out;
}
