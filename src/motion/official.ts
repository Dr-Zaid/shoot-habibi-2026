import { slerpQuat } from './action';
import { quatFromYawPitchRoll } from './math';
import { J } from './skeleton';

const q = new Float64Array(4);
/** Apply once to a fresh locomotion pose. Raise goes from 0 to 1 over ~20 ticks. */
export function officialArms(local: Float64Array, raise: number): void {
  for (const side of [-1, 1]) {
    const shoulder = 4 * (side < 0 ? J.shoulderR : J.shoulderL);
    const elbow = 4 * (side < 0 ? J.elbowR : J.elbowL);
    quatFromYawPitchRoll(q, 0, 0, -0.16, side * 0.2);
    slerpQuat(local, shoulder, local, shoulder, q, 0, 0.23);
    if (side > 0) continue;
    quatFromYawPitchRoll(q, 0, 0, -0.18, -2.93);
    slerpQuat(local, shoulder, local, shoulder, q, 0, raise);
    quatFromYawPitchRoll(q, 0, 0, -0.1, 0);
    slerpQuat(local, elbow, local, elbow, q, 0, raise);
  }
}
