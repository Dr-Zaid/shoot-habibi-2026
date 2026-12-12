/**
 * The ball's air drag and its slowdown on the ground, in one place. The world (`ballSubstep`), the keeper's prediction, the computer's
 * pass maths (`kickmath`) and the human's pass assist all read this file, so a change of `SIM.ball` moves all of them together.
 * Pure: nothing here has a clock, a random number or a browser.
 *
 * The ball moves through air whether it flies or rolls, so on the ground it slows by the rolling resistance `rollDecel` (a constant)
 * plus the air drag k(v) v^2. The closed forms for a constant slowdown (v^2 = v0^2 - 2 a d) no longer hold, so the roll is
 * tabulated once: T(v) is the time and D(v) the distance a ball needs to stop from speed v. Everything else is a lookup.
 */
import { SIM } from './config';

const B = SIM.ball;
const AREA = Math.PI * B.radius * B.radius;

/** The drag coefficient at this speed: the drag crisis, a straight line from `dragCdLow` to `dragCdHigh` between the two crisis speeds. */
export function dragCoefficient(speed: number): number {
  const t = (speed - B.dragCrisisLow) / (B.dragCrisisHigh - B.dragCrisisLow);
  return t <= 0 ? B.dragCdLow : t >= 1 ? B.dragCdHigh : B.dragCdLow + (B.dragCdHigh - B.dragCdLow) * t;
}

/** k in "air deceleration = k * speed^2" (per metre), at this speed. */
export function dragK(speed: number): number {
  return (0.5 * B.airDensity * AREA * dragCoefficient(speed)) / B.mass;
}

/** The factor the velocity is multiplied by over `dt` seconds of flight at this speed (the world's one-step drag). */
export function airDragFactor(speed: number, dt: number): number {
  return Math.max(0, 1 - dragK(speed) * speed * dt);
}

/** How fast a ball rolling along the ground at this horizontal speed is slowing (m/s^2): rolling resistance plus air drag. */
export function groundDecel(speed: number): number {
  return B.rollDecel + dragK(speed) * speed * speed;
}

// ------------------------------------------------------------------ the roll, tabulated

const V_STEP = 0.02;
const V_MAX = 60;
const N = Math.round(V_MAX / V_STEP);
/** Time to stop from i * V_STEP, and the distance. */
const T = new Float64Array(N + 1);
const D = new Float64Array(N + 1);
{
  // dT = dv / a(v), dD = v dv / a(v); trapezoids on a 2 cm/s grid are far finer than the 60 Hz sim itself
  let prevT = 1 / groundDecel(0);
  let prevD = 0;
  for (let i = 1; i <= N; i++) {
    const v = i * V_STEP;
    const a = groundDecel(v);
    const ft = 1 / a;
    const fd = v / a;
    T[i] = (T[i - 1] as number) + 0.5 * (prevT + ft) * V_STEP;
    D[i] = (D[i - 1] as number) + 0.5 * prevD * V_STEP + 0.5 * fd * V_STEP;
    prevT = ft;
    prevD = fd;
  }
}

/** Value of a monotone table at speed v (linear between entries). */
function at(table: Float64Array, v: number): number {
  if (v <= 0) return 0;
  const x = Math.min(v, V_MAX) / V_STEP;
  const i = Math.min(N - 1, Math.floor(x));
  const f = x - i;
  return (table[i] as number) + ((table[i + 1] as number) - (table[i] as number)) * f;
}

/** The speed whose table value is `value` (the table rises with speed). */
function speedOf(table: Float64Array, value: number): number {
  if (value <= 0) return 0;
  if (value >= (table[N] as number)) return V_MAX;
  let lo = 0;
  let hi = N;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((table[mid] as number) <= value) lo = mid;
    else hi = mid;
  }
  const a = table[lo] as number;
  const b = table[hi] as number;
  return (lo + (b > a ? (value - a) / (b - a) : 0)) * V_STEP;
}

/** Seconds a ground ball takes to stop from `v0`. */
export function rollStopTime(v0: number): number {
  return at(T, v0);
}

/** Metres a ground ball rolls before it stops, from `v0`. */
export function rollStopDistance(v0: number): number {
  return at(D, v0);
}

/** Speed (m/s) a ground ball has left after rolling `d` metres from `v0` (0 once it has stopped before then). */
export function rollSpeedAfter(v0: number, d: number): number {
  return speedOf(D, at(D, v0) - d);
}

/** Seconds a ground ball takes to roll `d` metres from `v0`; Infinity if it stops first. */
export function rollTime(v0: number, d: number): number {
  const rest = at(D, v0) - d;
  if (rest < 0) return Infinity;
  return at(T, v0) - at(T, speedOf(D, rest));
}

/** How far a ground ball rolls (m) in `t` seconds from `v0`. */
export function rollDistance(v0: number, t: number): number {
  const rest = at(T, v0) - t;
  if (rest <= 0) return at(D, v0);
  return at(D, v0) - at(D, speedOf(T, rest));
}

/** The speed a ground ball must start with to still have `arrive` m/s after `d` metres. */
export function rollLaunchSpeed(arrive: number, d: number): number {
  return speedOf(D, at(D, arrive) + Math.max(0, d));
}
