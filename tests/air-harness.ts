/**
 * Scenes for the ball in the air (src/sim/air.ts): a ball sent through the air at a man, and helpers to find where it comes down.
 * Shared by tests/air.test.ts and the movement tests of the new actions (tests/motion/air-guard.test.ts).
 */
import { pathOf } from '../src/sim/ballphysics';
import { NO_INPUT, World, type SimInput } from '../src/sim/world';

export const input = (o: Partial<SimInput> = {}): SimInput => ({ ...NO_INPUT, slide: false, tackle: false, ...o });

/** A world of `n` players (team 0 then team 1 alternately unless given), all switched on, bodies colliding, the ball far away. */
export function airWorld(specs: { team: number; x: number; y: number; heading: number }[]): World {
  const w = new World(specs);
  w.collision = true;
  w.autoRestart = false;
  for (let i = 0; i < specs.length; i++) w.setActive(i, true);
  w.placeBall(0, 30);
  return w;
}

/** Sends the ball from (x, y, z) with velocity (vx, vy, vz), loose, no spin. */
export function launch(w: World, x: number, y: number, z: number, vx: number, vy: number, vz: number): void {
  w.placeBall(x, y);
  const b = w.ball;
  b.z = z;
  b.vx = vx;
  b.vy = vy;
  b.vz = vz;
}

/** The first step from now at which the ball's middle is between `zLo` and `zHi` on its way down, and where it is then. */
export function dropPoint(w: World, zLo: number, zHi: number, max = 400): { i: number; x: number; y: number; z: number } | null {
  const path = pathOf(w.ball);
  path.upTo(max);
  for (let i = 1; i < max; i++) {
    const z = path.z[i] as number;
    if (z >= zLo && z <= zHi && (path.z[i] as number) < (path.z[i - 1] as number)) return { i, x: path.x[i] as number, y: path.y[i] as number, z };
  }
  return null;
}

/** A cross: from the right wing (y = -26) of the goal at +x, curling in towards (targetX, 0) at about head height. */
export function cross(w: World, targetX = 42, targetY = 0, speed = 21, angleDeg = 24): void {
  const sx = targetX - 6;
  const sy = -26;
  const dx = targetX - sx;
  const dy = targetY - sy;
  const d = Math.hypot(dx, dy);
  const a = (angleDeg * Math.PI) / 180;
  launch(w, sx, sy, 0.11, (dx / d) * speed * Math.cos(a), (dy / d) * speed * Math.cos(a), speed * Math.sin(a));
}
