/**
 * Small vector and quaternion helpers for the movement solver. No three.js, no browser APIs.
 * Axes are the simulation's: x along the pitch, y across it, z up.
 *
 * Everything works on flat Float64Arrays with an offset, so a whole skeleton lives in two arrays and nothing is
 * allocated while stepping. A vec3 is [x, y, z]; a quaternion is [x, y, z, w] (unit length).
 */

export type Vec3 = Float64Array;
export type Quat = Float64Array;

export const DEG = Math.PI / 180;

export function vec3(x = 0, y = 0, z = 0): Vec3 {
  const v = new Float64Array(3);
  v[0] = x;
  v[1] = y;
  v[2] = z;
  return v;
}

/** The identity quaternion as a fresh array. */
export function quat(): Quat {
  const q = new Float64Array(4);
  q[3] = 1;
  return q;
}

export function quatSetIdentity(q: Quat, o = 0): void {
  q[o] = 0;
  q[o + 1] = 0;
  q[o + 2] = 0;
  q[o + 3] = 1;
}

export function quatCopy(out: Quat, oo: number, a: Quat, ao: number): void {
  out[oo] = a[ao]!;
  out[oo + 1] = a[ao + 1]!;
  out[oo + 2] = a[ao + 2]!;
  out[oo + 3] = a[ao + 3]!;
}

/** Rotation of `angle` radians about the unit axis (ax, ay, az), written into out at oo. */
export function quatFromAxisAngle(out: Quat, oo: number, ax: number, ay: number, az: number, angle: number): void {
  const h = angle / 2;
  const s = Math.sin(h);
  out[oo] = ax * s;
  out[oo + 1] = ay * s;
  out[oo + 2] = az * s;
  out[oo + 3] = Math.cos(h);
}

/** out = a * b (apply b first, then a). `out` may be the same array as `a` or `b` at the same offset. */
export function quatMul(out: Quat, oo: number, a: Quat, ao: number, b: Quat, bo: number): void {
  const ax = a[ao]!, ay = a[ao + 1]!, az = a[ao + 2]!, aw = a[ao + 3]!;
  const bx = b[bo]!, by = b[bo + 1]!, bz = b[bo + 2]!, bw = b[bo + 3]!;
  out[oo] = aw * bx + ax * bw + ay * bz - az * by;
  out[oo + 1] = aw * by - ax * bz + ay * bw + az * bx;
  out[oo + 2] = aw * bz + ax * by - ay * bx + az * bw;
  out[oo + 3] = aw * bw - ax * bx - ay * by - az * bz;
}

export function quatNormalize(q: Quat, o = 0): void {
  const x = q[o]!, y = q[o + 1]!, z = q[o + 2]!, w = q[o + 3]!;
  const n = Math.hypot(x, y, z, w);
  if (n < 1e-12) {
    quatSetIdentity(q, o);
    return;
  }
  const k = 1 / n;
  q[o] = x * k;
  q[o + 1] = y * k;
  q[o + 2] = z * k;
  q[o + 3] = w * k;
}

/** Inverse of a unit quaternion (its conjugate). */
export function quatConjugate(out: Quat, oo: number, a: Quat, ao: number): void {
  out[oo] = -a[ao]!;
  out[oo + 1] = -a[ao + 1]!;
  out[oo + 2] = -a[ao + 2]!;
  out[oo + 3] = a[ao + 3]!;
}

/** The angle, in radians, of the rotation that takes quaternion a to quaternion b (0 to PI). */
export function quatAngleBetween(a: Quat, ao: number, b: Quat, bo: number): number {
  const d = Math.abs(a[ao]! * b[bo]! + a[ao + 1]! * b[bo + 1]! + a[ao + 2]! * b[bo + 2]! + a[ao + 3]! * b[bo + 3]!);
  return 2 * Math.acos(Math.min(1, d));
}

/**
 * Rotate the vector (vx, vy, vz) by the quaternion q (at qo) and write the result into out at oo.
 * Uses t = 2 q.xyz x v;  v' = v + w t + q.xyz x t.
 */
export function rotateVec(out: Vec3, oo: number, q: Quat, qo: number, vx: number, vy: number, vz: number): void {
  const qx = q[qo]!, qy = q[qo + 1]!, qz = q[qo + 2]!, qw = q[qo + 3]!;
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  out[oo] = vx + qw * tx + (qy * tz - qz * ty);
  out[oo + 1] = vy + qw * ty + (qz * tx - qx * tz);
  out[oo + 2] = vz + qw * tz + (qx * ty - qy * tx);
}

export function vecDistance(a: Vec3, ao: number, b: Vec3, bo: number): number {
  return Math.hypot(a[ao]! - b[bo]!, a[ao + 1]! - b[bo + 1]!, a[ao + 2]! - b[bo + 2]!);
}

/**
 * Rotation whose matrix has the columns x' = (xx, xy, xz), y' = (yx, yy, yz), z' = (zx, zy, zz).
 * The three columns must be orthonormal and right-handed.
 */
export function quatFromBasis(
  out: Quat, oo: number,
  xx: number, xy: number, xz: number,
  yx: number, yy: number, yz: number,
  zx: number, zy: number, zz: number,
): void {
  // matrix m[row][col]: column 0 = x', column 1 = y', column 2 = z'
  const m00 = xx, m10 = xy, m20 = xz;
  const m01 = yx, m11 = yy, m21 = yz;
  const m02 = zx, m12 = zy, m22 = zz;
  const tr = m00 + m11 + m22;
  let x: number, y: number, z: number, w: number;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    w = 0.25 / s;
    x = (m21 - m12) * s;
    y = (m02 - m20) * s;
    z = (m10 - m01) * s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    w = (m21 - m12) / s;
    x = 0.25 * s;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = 0.25 * s;
    z = (m12 + m21) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = 0.25 * s;
  }
  out[oo] = x;
  out[oo + 1] = y;
  out[oo + 2] = z;
  out[oo + 3] = w;
  quatNormalize(out, oo);
}

/** Yaw about z, then pitch about y, then roll about x, applied in the order roll, pitch, yaw: q = Rz(yaw) * Ry(pitch) * Rx(roll). */
export function quatFromYawPitchRoll(out: Quat, oo: number, yaw: number, pitch: number, roll: number): void {
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2);
  const cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2);
  const cr = Math.cos(roll / 2), sr = Math.sin(roll / 2);
  out[oo] = cy * cp * sr - sy * sp * cr;
  out[oo + 1] = cy * sp * cr + sy * cp * sr;
  out[oo + 2] = sy * cp * cr - cy * sp * sr;
  out[oo + 3] = cy * cp * cr + sy * sp * sr;
}

/** Half of the rotation q: the rotation h with h * h = q (the shorter way round). `out` may be `q`. */
export function quatSqrt(out: Quat, oo: number, q: Quat, qo: number): void {
  let x = q[qo]!, y = q[qo + 1]!, z = q[qo + 2]!, w = q[qo + 3]!;
  if (w < 0) {
    x = -x;
    y = -y;
    z = -z;
    w = -w;
  }
  out[oo] = x;
  out[oo + 1] = y;
  out[oo + 2] = z;
  out[oo + 3] = w + 1;
  quatNormalize(out, oo);
}
