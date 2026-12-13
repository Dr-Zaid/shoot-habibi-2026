/**
 * Hearing the goal: did the ball strike a post or the bar on this step, and has it reached the net? The simulation has no event for either,
 * so both are worked out here by comparing the ball before and after a step. Pure, and it never changes the world.
 *
 * A frame hit must not be mistaken for a bounce off a keeper or a player who stands beside the post. So it is not enough that the ball
 * changed direction near the goal. The step is flown again from where the ball was, against the frame's own shape (Law 1: posts and bar
 * 12 cm thick), and it only counts as a hit when that flight touches the frame AND ends where the real ball ended, moving the way it moves.
 * A ball that a body turned away never got to the frame, so it ends somewhere else. The comparison has room for spin and other small
 * forces the simulation may add.
 */
import { SIM } from '../sim/config';
import { pathOf, type BallMotion } from '../sim/ballphysics';

export interface BallState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

export type FramePart = 'post' | 'bar';

export interface FrameHit {
  part: FramePart;
  /** Which of the six pieces of the two goals: the goal's end (-1 or 1), then 'near', 'far' or 'bar'. */
  id: string;
  /** How hard the ball met it (m/s, straight into the metal: a graze is slow however fast the ball goes by). */
  speed: number;
  x: number;
  y: number;
}

interface Piece {
  part: FramePart;
  id: string;
  x: number;
  /** The middle line of the tube: a post stands at `y` from the ground to `z`, the bar lies at `z` from -`y` to `y`. */
  y: number;
  z: number;
}

const G = SIM.goal;
const R = SIM.ball.radius;
const HALF = SIM.pitch.length / 2;
const TOUCH = G.post + R;
const AXIS_Y = G.width / 2 + G.post;
const AXIS_Z = G.height + G.post;

const PIECES: readonly Piece[] = ([-1, 1] as const).flatMap((side): Piece[] => [
  { part: 'post', id: `${side}:near`, x: side * HALF, y: -AXIS_Y, z: AXIS_Z },
  { part: 'post', id: `${side}:far`, x: side * HALF, y: AXIS_Y, z: AXIS_Z },
  { part: 'bar', id: `${side}:bar`, x: side * HALF, y: AXIS_Y, z: AXIS_Z },
]);

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** Slower than this into the metal (m/s) is a ball leaning on the post, not a hit. */
export const QUIET_HIT = 0.6;

interface Flight {
  end: BallState;
  hits: Array<FrameHit & { nx: number; ny: number; nz: number }>;
}

/** Flies one step from `from` the way the world does (small sub-steps, gravity, the ground), bouncing off the frame when `solid`. */
function fly(from: BallState, solid: boolean): Flight {
  const b = { ...from };
  const hits: Flight['hits'] = [];
  const sub = SIM.ball.substeps;
  const h = SIM.dt / sub;
  let inside = false;
  for (let i = 0; i < sub; i++) {
    const grounded = b.z <= R + 1e-6 && b.vz <= 0;
    if (!grounded) b.vz -= SIM.ball.gravity * h;
    const px = b.x;
    b.x += b.vx * h;
    b.y += b.vy * h;
    b.z += b.vz * h;
    if (b.z < R) {
      b.z = R;
      if (b.vz < 0) b.vz = -b.vz * Math.sqrt(SIM.ball.bounceHeightKeep);
    }
    if (!solid || inside) continue;
    for (const p of PIECES) {
      if (Math.abs(b.x - p.x) > TOUCH) continue;
      const cy = p.part === 'post' ? p.y : clamp(b.y, -p.y, p.y);
      const cz = p.part === 'post' ? clamp(b.z, 0, p.z) : p.z;
      const dx = b.x - p.x;
      const dy = b.y - cy;
      const dz = b.z - cz;
      const d = Math.hypot(dx, dy, dz);
      if (d >= TOUCH || d < 1e-6) continue;
      const nx = dx / d;
      const ny = dy / d;
      const nz = dz / d;
      b.x = p.x + nx * TOUCH;
      b.y = cy + ny * TOUCH;
      b.z = cz + nz * TOUCH;
      const into = -(b.vx * nx + b.vy * ny + b.vz * nz);
      if (into <= 0) continue;
      const k = (1 + SIM.ball.postRestitution) * into;
      b.vx += k * nx;
      b.vy += k * ny;
      b.vz += k * nz;
      hits.push({ part: p.part, id: p.id, speed: into, x: b.x, y: b.y, nx, ny, nz });
    }
    // once it is in, the world no longer lets it touch the frame
    if (Math.abs(b.x) >= HALF && Math.abs(px) < HALF && Math.abs(b.y) < G.width / 2 && b.z < G.height) inside = true;
  }
  return { end: b, hits };
}

/**
 * The frame hits on the step that took the ball from `before` to `after` (none, one, or two when it goes from the post to the bar).
 * `wasIn`: the ball was already over the line; it then only meets the net, never the frame.
 */
export function frameHits(before: BallState, after: BallState, wasIn = 0): FrameHit[] {
  if (wasIn !== 0) return [];
  const speed = Math.hypot(before.vx, before.vy, before.vz);
  if (speed < QUIET_HIT) return [];
  if (Math.abs(Math.abs(before.x) - HALF) > speed * SIM.dt + 1) return [];
  const real = fly(before, true);
  const struck = real.hits.filter((h) => h.speed >= QUIET_HIT);
  if (struck.length === 0) return [];
  const gap = Math.hypot(real.end.x - after.x, real.end.y - after.y, real.end.z - after.z);
  if (gap > 0.05 + 0.3 * speed * SIM.dt) return [];
  const turn = Math.hypot(real.end.vx - after.vx, real.end.vy - after.vy, real.end.vz - after.vz);
  if (turn > 0.5 + 0.35 * speed) return [];
  // and the ball really is leaving the metal it last struck
  const last = struck[struck.length - 1]!;
  if (after.vx * last.nx + after.vy * last.ny + after.vz * last.nz <= 0) return [];
  return struck.map(({ part, id, speed: s, x, y }) => ({ part, id, speed: s, x, y }));
}

// ------------------------------------------------------------------ the net

const BACK = HALF + G.depth - R;
const SIDE = G.width / 2 - R;
const ROOF = G.height - R;

/** Seconds a ball that crossed the line needs to reach the back, a side or the roof of the net at its present speed (Infinity: never). */
export function secondsToNet(b: BallState): number {
  const way = (room: number, v: number) => (v > 0.01 ? Math.max(0, room) / v : Infinity);
  return Math.min(way(BACK - Math.abs(b.x), b.vx * Math.sign(b.x)), way(SIDE - Math.abs(b.y), b.vy * Math.sign(b.y)), way(ROOF - b.z, b.vz));
}

/**
 * Seconds until a ball that crossed the line reaches the back, a side or the roof of the net, along its own flight (gravity, the bounce, the
 * grass: `pathOf`), at most a second (Infinity: not in that time). A header or a lob that drops into the goal and bounces there takes
 * longer than its present speed says (Round 8: a headed goal heard 0.55 s after the line, the stands told 0.32).
 */
export function secondsToNetAlong(b: BallMotion): number {
  const path = pathOf(b);
  const n = Math.round(1 / SIM.dt);
  for (let i = 1; i <= n; i++) {
    path.upTo(i);
    if (Math.abs(path.x[i] as number) >= BACK || Math.abs(path.y[i] as number) >= SIDE || (path.z[i] as number) >= ROOF) return i * SIM.dt;
  }
  return Infinity;
}

/**
 * The net, once for each goal: the moment a ball that is over the line is caught by the cords (the back, a side or the roof, and
 * turned there). While it then lies in the net nothing more is heard. The simulation lets a ball outside the goal pass through the side
 * and the roof of the net, so there is no outside hit to hear.
 */
export class NetWatch {
  private waiting = false;

  /** Returns how fast the ball came into the net (m/s) on the step it did, else 0. `inNet` is the world's own flag before and after the step. */
  observe(before: BallState, after: BallState, wasIn: number, isIn: number): number {
    if (isIn === 0) {
      this.waiting = false;
      return 0;
    }
    if (wasIn === 0) {
      // the step it crosses the line: a turn here is the post's doing (it goes in off it), and the cords are still some way off
      this.waiting = true;
      return 0;
    }
    if (!this.waiting) return 0;
    // The net is all that can turn the ball round in there. A fast ball is met and thrown back within one step, so the turn is what
    // counts, not the place it is found in afterwards; a slow one just comes to lie against the cords.
    const back = Math.abs(after.x) >= BACK - 0.03 || (before.vx * Math.sign(isIn) > 0 && after.vx * Math.sign(isIn) <= 0 && before.vx !== 0);
    const side = before.vy * after.vy < 0 && Math.abs(after.vy - before.vy) > 1;
    const roof = before.vz > 1 && after.vz < before.vz - 1;
    if (!back && !side && !roof) return 0;
    this.waiting = false;
    return Math.max(0.5, Math.hypot(before.vx, before.vy, before.vz));
  }
}
