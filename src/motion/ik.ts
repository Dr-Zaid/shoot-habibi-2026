/**
 * Two-bone analytic IK (law of cosines) with a pole vector, for legs. No three.js, no browser APIs, allocates nothing.
 *
 * Bones rest along -z (the skeleton's convention). The result is the world rotation of the upper bone and of the lower
 * bone. In both, local +x points to the side the joint bends towards (the knee's front) and local +y is the bend axis,
 * so the lower bone relative to the upper is a pure turn about y: positive means bent (the shin goes back).
 *
 * Research 9.4 (Checked): the knee angle comes from the law of cosines; a pole vector keeps the bend axis stable; the
 * reach is clamped softly so the leg never snaps straight.
 */
import { quatFromBasis, type Quat } from './math';

/** Output of the last solve: joint positions, and the distance the chain actually reached. */
export interface IkResult {
  /** Middle joint (knee) world position. */
  readonly mid: Float64Array;
  /** End (ankle) world position: the target, or as close as the soft clamp allows. */
  readonly end: Float64Array;
  /** Distance from root to the end after the clamp. */
  reach: number;
}

export function makeIkResult(): IkResult {
  return { mid: new Float64Array(3), end: new Float64Array(3), reach: 0 };
}

/**
 * Soft reach clamp. Up to `soft * (l1 + l2)` the distance is kept; beyond it the distance eases towards
 * `max * (l1 + l2)` and never reaches it.
 */
export function softReach(d: number, l1: number, l2: number, soft: number, max: number): number {
  const full = l1 + l2;
  const s0 = soft * full;
  const s1 = max * full;
  let r = d;
  if (r > s0) r = s0 + (s1 - s0) * (1 - Math.exp(-(r - s0) / (s1 - s0)));
  const lo = Math.abs(l1 - l2) + 1e-4;
  return r < lo ? lo : r;
}

/**
 * Solve a two-bone chain from the root at (rx, ry, rz) to the target (tx, ty, tz).
 * (px, py, pz) is the pole: the direction the middle joint should point (for a knee: forward).
 * Writes the upper bone's world rotation into upper at uo, the lower bone's into lower at lo.
 */
export function solveTwoBone(
  rx: number, ry: number, rz: number,
  tx: number, ty: number, tz: number,
  px: number, py: number, pz: number,
  l1: number, l2: number,
  soft: number, max: number,
  upper: Quat, uo: number,
  lower: Quat, lo: number,
  res: IkResult,
): void {
  let dx = tx - rx, dy = ty - ry, dz = tz - rz;
  let d = Math.hypot(dx, dy, dz);
  if (d < 1e-9) {
    dx = 0;
    dy = 0;
    dz = -1;
    d = 1;
  }
  // unit direction root to target
  const ux = dx / d, uy = dy / d, uz = dz / d;
  const r = softReach(d, l1, l2, soft, max);
  res.reach = r;

  // the pole, made perpendicular to u
  let kx = px, ky = py, kz = pz;
  let pu = kx * ux + ky * uy + kz * uz;
  kx -= pu * ux;
  ky -= pu * uy;
  kz -= pu * uz;
  let kn = Math.hypot(kx, ky, kz);
  if (kn < 1e-6) {
    // the pole lies along the leg: fall back to any direction perpendicular to u (world x, else world y)
    kx = 1; ky = 0; kz = 0;
    pu = ux;
    if (Math.abs(ux) > 0.9) {
      kx = 0; ky = 1; pu = uy;
    }
    kx -= pu * ux;
    ky -= pu * uy;
    kz -= pu * uz;
    kn = Math.hypot(kx, ky, kz);
  }
  kx /= kn;
  ky /= kn;
  kz /= kn;

  // law of cosines: distance along u to the foot of the middle joint, and its height off the line
  const a = (l1 * l1 - l2 * l2 + r * r) / (2 * r);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const mx = rx + ux * a + kx * h;
  const my = ry + uy * a + ky * h;
  const mz = rz + uz * a + kz * h;
  const ex = rx + ux * r, ey = ry + uy * r, ez = rz + uz * r;
  res.mid[0] = mx; res.mid[1] = my; res.mid[2] = mz;
  res.end[0] = ex; res.end[1] = ey; res.end[2] = ez;

  // bend axis y' = normal of the plane through u and k (same for both bones): y' = k x u
  let bx = ky * uz - kz * uy;
  let by = kz * ux - kx * uz;
  let bz = kx * uy - ky * ux;
  const bn = Math.hypot(bx, by, bz) || 1;
  bx /= bn;
  by /= bn;
  bz /= bn;

  // upper bone: z' = -(mid - root) / l1, x' = y' x z'
  let zx = -(mx - rx) / l1, zy = -(my - ry) / l1, zz = -(mz - rz) / l1;
  let n = Math.hypot(zx, zy, zz) || 1;
  zx /= n; zy /= n; zz /= n;
  let xx = by * zz - bz * zy;
  let xy = bz * zx - bx * zz;
  let xz = bx * zy - by * zx;
  quatFromBasis(upper, uo, xx, xy, xz, bx, by, bz, zx, zy, zz);

  // lower bone: z' = -(end - mid) / l2
  zx = -(ex - mx); zy = -(ey - my); zz = -(ez - mz);
  n = Math.hypot(zx, zy, zz) || 1;
  zx /= n; zy /= n; zz /= n;
  xx = by * zz - bz * zy;
  xy = bz * zx - bx * zz;
  xz = bx * zy - by * zx;
  quatFromBasis(lower, lo, xx, xy, xz, bx, by, bz, zx, zy, zz);
}
