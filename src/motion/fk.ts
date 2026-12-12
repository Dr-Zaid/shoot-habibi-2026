/** Forward kinematics: a pose to the world position and world rotation of every joint. Writes into a preallocated output. */
import { quatMul, rotateVec, quatNormalize } from './math';
import type { Pose, Skeleton } from './skeleton';

export interface FkOutput {
  /** World position of each joint: 3 numbers per joint. */
  readonly pos: Float64Array;
  /** World rotation of each joint: 4 numbers (x, y, z, w) per joint. */
  readonly rot: Float64Array;
}

export function makeFkOutput(count: number): FkOutput {
  const rot = new Float64Array(count * 4);
  for (let j = 0; j < count; j++) rot[j * 4 + 3] = 1;
  return { pos: new Float64Array(count * 3), rot };
}

/** Parents come before children in the joint list, so one pass in order is enough. Allocates nothing. */
export function forwardKinematics(skel: Skeleton, pose: Pose, out: FkOutput): void {
  const { pos, rot } = out;
  const { parent, offset } = skel;
  pos[0] = pose.rootPos[0]!;
  pos[1] = pose.rootPos[1]!;
  pos[2] = pose.rootPos[2]!;
  rot[0] = pose.rootRot[0]!;
  rot[1] = pose.rootRot[1]!;
  rot[2] = pose.rootRot[2]!;
  rot[3] = pose.rootRot[3]!;
  quatNormalize(rot, 0);
  for (let j = 1; j < skel.count; j++) {
    const p = parent[j]! * 4;
    const j3 = j * 3;
    // position = parent position + parent rotation applied to the rest offset
    rotateVec(pos, j3, rot, p, offset[j3]!, offset[j3 + 1]!, offset[j3 + 2]!);
    pos[j3] = pos[j3]! + pos[parent[j]! * 3]!;
    pos[j3 + 1] = pos[j3 + 1]! + pos[parent[j]! * 3 + 1]!;
    pos[j3 + 2] = pos[j3 + 2]! + pos[parent[j]! * 3 + 2]!;
    // rotation = parent rotation * local rotation
    quatMul(rot, j * 4, rot, p, pose.local, j * 4);
  }
}
