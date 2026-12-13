/**
 * The ball against a player's body: legs, torso (arms included) and head as rounded shapes sized from his height, and the bounce off them.
 * Pure geometry and one bounce: the world decides who can be hit and what a touch means (`World.ballMeetsBodies`).
 *
 * The test is swept: the ball's whole way during a sub-step is looked at, in the frame of the moving player, so the fastest shot cannot
 * jump over a leg between two positions. Nothing here knows about headers, chest control or volleys: those deliberate touches are the
 * world's (`World.airTouch`); a man who is about to make one is left out of this bounce until his touch is decided.
 */
import { SIM } from './config';
import type { BallMotion } from './ballphysics';

const C = SIM.body;

export type BodyPart = 'legs' | 'torso' | 'head';

/**
 * A capsule: every point within `radius` of the line from (ax, ay, az) to (bx, by, bz), in metres from the point on the ground under the
 * player. With a half width (wx, wy), level and square to the line, the line is a strip that wide: a chest or a back is flat, so a ball
 * comes straight back off it instead of rolling into a groove between two capsules.
 */
export interface Capsule {
  part: BodyPart;
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  radius: number;
  wx: number;
  wy: number;
}

const upright = (part: BodyPart, wx: number, wy: number, z0: number, z1: number, radius: number): Capsule => ({ part, ax: 0, ay: 0, az: z0, bx: 0, by: 0, bz: z1, radius, wx, wy });

/** The body of a player of this height (m) on his feet, facing `heading`: the legs side by side, a torso as wide as the arms, a head. `lift`: his feet are this far off the ground (a jump). */
export function standingBody(height: number, heading: number, lift = 0): Capsule[] {
  const lx = -Math.sin(heading); // to his left
  const ly = Math.cos(heading);
  const leg = C.legApart / 2;
  const tor = C.torsoApart / 2;
  const hip = C.hip * height;
  const top = C.shoulder * height - C.torsoRadius;
  return [
    upright('legs', lx * leg, ly * leg, lift, hip + lift, C.legRadius),
    upright('torso', lx * tor, ly * tor, hip + lift, top + lift, C.torsoRadius),
    upright('head', 0, 0, C.head * height + lift, C.head * height + lift, C.headRadius),
  ];
}

/** The body of a player on the ground, his feet towards (dirX, dirY). */
export function lyingBody(height: number, dirX: number, dirY: number): Capsule[] {
  const half = height / 2 - C.lyingRadius;
  const z = C.lyingRadius;
  return [
    { part: 'legs', ax: 0, ay: 0, az: z, bx: dirX * half, by: dirY * half, bz: z, radius: C.lyingRadius, wx: 0, wy: 0 },
    { part: 'torso', ax: 0, ay: 0, az: z, bx: -dirX * half, by: -dirY * half, bz: z, radius: C.lyingRadius, wx: 0, wy: 0 },
  ];
}

export interface BodyHit {
  part: BodyPart;
  /** How far along the way the ball first touches (0..1). */
  at: number;
  /** Where its middle is then, from the point under the player (m). */
  x: number;
  y: number;
  z: number;
  /** The way out of the body there (unit). */
  nx: number;
  ny: number;
  nz: number;
}

/** The nearest point of a capsule's line (or strip) to a point, as an offset from it to the point: its length is how deep or how far the point is. */
function away(c: Capsule, x: number, y: number, z: number, out: { x: number; y: number; z: number }): number {
  const dx = c.bx - c.ax;
  const dy = c.by - c.ay;
  const dz = c.bz - c.az;
  const l2 = dx * dx + dy * dy + dz * dz;
  let t = l2 > 0 ? ((x - c.ax) * dx + (y - c.ay) * dy + (z - c.az) * dz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  let cx = c.ax + dx * t;
  let cy = c.ay + dy * t;
  const w2 = c.wx * c.wx + c.wy * c.wy;
  if (w2 > 0) {
    let s = ((x - c.ax) * c.wx + (y - c.ay) * c.wy) / w2;
    s = s < -1 ? -1 : s > 1 ? 1 : s;
    cx += c.wx * s;
    cy += c.wy * s;
  }
  out.x = x - cx;
  out.y = y - cy;
  out.z = z - (c.az + dz * t);
  return Math.sqrt(out.x * out.x + out.y * out.y + out.z * out.z);
}

/** The step (m) in which the ball's way is searched: far smaller than any part of the body plus the ball, so nothing is jumped over. */
const SEARCH = 0.02;
const off = { x: 0, y: 0, z: 0 };

/**
 * Where a ball whose middle moves in a straight line from (x0, y0, z0) to (x1, y1, z1), both seen from the player, first touches his body,
 * or null. A ball that is inside already counts only when it is on its way further in.
 */
export function sweepBody(body: readonly Capsule[], x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): BodyHit | null {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dz = z1 - z0;
  const n = Math.max(1, Math.ceil(Math.sqrt(dx * dx + dy * dy + dz * dz) / SEARCH));
  const r = SIM.ball.radius;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    for (const c of body) {
      const reach = c.radius + r;
      let d = away(c, x0 + dx * t, y0 + dy * t, z0 + dz * t, off);
      if (d >= reach) continue;
      // touching: find the moment more exactly between the last free place and here
      let lo = i === 0 ? 0 : (i - 1) / n;
      let hi = t;
      for (let k = 0; k < 8 && i > 0; k++) {
        const mid = (lo + hi) / 2;
        if (away(c, x0 + dx * mid, y0 + dy * mid, z0 + dz * mid, off) < reach) hi = mid;
        else lo = mid;
      }
      d = away(c, x0 + dx * hi, y0 + dy * hi, z0 + dz * hi, off);
      let nx = 0;
      let ny = 0;
      let nz = 1;
      if (d > 1e-6) {
        nx = off.x / d;
        ny = off.y / d;
        nz = off.z / d;
      }
      if (dx * nx + dy * ny + dz * nz >= 0) continue; // on its way out (or not moving)
      const push = Math.max(0, reach - d) + 1e-4;
      return { part: c.part, at: hi, x: x0 + dx * hi + nx * push, y: y0 + dy * hi + ny * push, z: z0 + dz * hi + nz * push, nx, ny, nz };
    }
  }
  return null;
}

const KEEP: Readonly<Record<BodyPart, number>> = { legs: C.keepLegs, torso: C.keepTorso, head: C.keepHead };

/**
 * The bounce off a body that moves at (bodyVx, bodyVy): the speed into the body comes back with that part's share of it, and the rub of the
 * skin or the shirt takes some of the speed along it and turns the ball, until it no longer slides.
 */
export function bounceOffBody(b: BallMotion, hit: BodyHit, bodyVx: number, bodyVy: number): void {
  const { nx, ny, nz } = hit;
  const r = SIM.ball.radius;
  let vx = b.vx - bodyVx;
  let vy = b.vy - bodyVy;
  let vz = b.vz;
  const vn = vx * nx + vy * ny + vz * nz;
  if (vn >= 0) return;
  const e = KEEP[hit.part];
  // how the skin of the ball slides over the body: the speed along it plus the spin (the touching point is at -r n)
  const ux = vx - vn * nx - r * (b.wy * nz - b.wz * ny);
  const uy = vy - vn * ny - r * (b.wz * nx - b.wx * nz);
  const uz = vz - vn * nz - r * (b.wx * ny - b.wy * nx);
  const u = Math.sqrt(ux * ux + uy * uy + uz * uz);
  vx -= (1 + e) * vn * nx;
  vy -= (1 + e) * vn * ny;
  vz -= (1 + e) * vn * nz;
  if (u > 1e-9) {
    const I = SIM.ball.inertia;
    const j = Math.min(C.friction * (1 + e) * -vn, (u * I) / (1 + I)) / u;
    vx -= ux * j;
    vy -= uy * j;
    vz -= uz * j;
    // the rub acts at -r n with the push -u j: it turns the ball by (n x u) j / (I r)
    const k = j / (I * r);
    b.wx += (ny * uz - nz * uy) * k;
    b.wy += (nz * ux - nx * uz) * k;
    b.wz += (nx * uy - ny * ux) * k;
  }
  b.vx = vx + bodyVx;
  b.vy = vy + bodyVy;
  b.vz = vz;
}
