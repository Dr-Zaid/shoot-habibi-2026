/**
 * The ball's physics, in one place: the air (drag and the Magnus push of its spin), the bounce, the skid and the roll. `stepMotion` is the
 * one function that moves a free ball. The world moves the real ball with it, and everything that looks ahead (the keeper, the receivers,
 * the computer's and the assist's kick maths, the aim solver) plays the same function forward (`pathOf`, `flight` in kickmath.ts) or reads a
 * table made with it, so a change of `SIM.ball` moves all of them together.
 * Pure: nothing here has a clock, a random number or a browser.
 *
 * A rolling ball still moves through air: it slows by the rolling resistance `rollDecel` (a constant) plus the air drag. A force on the
 * middle of a rolling ball moves it only 1 / (1 + inertia) as much as in the air, because the ball has to be turned as well as moved. The
 * roll is tabulated once: T(v) is the time and D(v) the distance a rolling ball needs to stop from speed v. Everything else is a lookup.
 * A ground pass does not roll yet when it leaves the foot (it skids first): `passTime`, `passSpeedAfter` and `passLaunchSpeed` are for it.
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

/** How fast a ball rolling along the ground at this horizontal speed is slowing (m/s^2): rolling resistance plus what the air drag does to a rolling ball. */
export function groundDecel(speed: number): number {
  return B.rollDecel + (dragK(speed) * speed * speed) / (1 + B.inertia);
}

/** The lift coefficient of a ball whose skin turns at `spinShare` times its speed (radius x spin / speed): how hard its spin pushes it sideways to its way. */
export function liftCoefficient(spinShare: number): number {
  const s = spinShare - B.liftFrom;
  return s <= 0 ? 0 : (B.liftMax * s) / Math.sqrt(B.liftHalf * B.liftHalf + s * s);
}

/** Lift acceleration = this x CL x speed^2 (per metre). */
const LIFT_K = (0.5 * B.airDensity * AREA) / B.mass;
/** The share of a sliding contact's speed that friction takes off the ball by the time it grips (the rest goes into spin): 2/5 for a thin shell. */
const GRIP = B.inertia / (1 + B.inertia);
/** How fast the grass slows sidespin (rad/s^2). */
const PIVOT_DECEL = (B.friction * B.gravity * B.patchRadius) / (B.radius * B.radius);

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

// ------------------------------------------------------------------ the ball's motion: ONE function

/** Everything the free ball's motion depends on: where it is (m), its velocity (m/s) and its spin (rad/s, a vector along the axis, right-handed). */
export interface BallMotion {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  wx: number;
  wy: number;
  wz: number;
}

/** The spin of a ball rolling along the ground at its velocity; any sidespin is left as it is. */
export function setRolling(b: BallMotion): void {
  b.wx = -b.vy / B.radius;
  b.wy = b.vx / B.radius;
}

/** The skin of the ball where it touches the ground slides at this speed (m/s): 0 when it rolls. */
export function slipSpeed(b: BallMotion): number {
  return Math.hypot(b.vx - b.wy * B.radius, b.vy + b.wx * B.radius);
}

/**
 * The grass rubs the ball for one contact: friction acts against the way the skin slides, takes speed off the ball (at most `most` m/s)
 * and turns it, until the skin no longer slides (the ball rolls). Topspin faster than rolling pushes the ball on; backspin checks it.
 */
function rub(b: BallMotion, most: number): void {
  const ux = b.vx - b.wy * B.radius;
  const uy = b.vy + b.wx * B.radius;
  const u = Math.sqrt(ux * ux + uy * uy);
  if (u < 1e-9) return;
  const grips = u * GRIP <= most;
  const j = (grips ? u * GRIP : most) / u;
  b.vx -= ux * j;
  b.vy -= uy * j;
  if (grips) setRolling(b);
  else {
    b.wx -= (uy * j) / (B.inertia * B.radius);
    b.wy += (ux * j) / (B.inertia * B.radius);
  }
}

/** Below this sliding speed (m/s) the ball counts as rolling. */
const ROLL_SLIP = 1e-3;

/** Moves a free ball on by `dt` seconds (one sub-step). Returns true when it hit the ground on the way. `inNet`: it is lying in a goal's net, which stops it quickly. */
export function stepMotion(b: BallMotion, dt: number, inNet = false): boolean {
  const r = B.radius;
  const onGround = b.z <= r + 1e-6 && b.vz <= 0;
  if (!onGround) {
    b.vz -= B.gravity * dt;
    const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
    if (sp > 0) {
      // spin x velocity: the way the spin pushes the ball (topspin down, backspin up, sidespin across)
      const cx = b.wy * b.vz - b.wz * b.vy;
      const cy = b.wz * b.vx - b.wx * b.vz;
      const cz = b.wx * b.vy - b.wy * b.vx;
      const f = airDragFactor(sp, dt);
      b.vx *= f;
      b.vy *= f;
      b.vz *= f;
      const c = Math.sqrt(cx * cx + cy * cy + cz * cz);
      if (c > 0) {
        const push = (LIFT_K * liftCoefficient((r * c) / (sp * sp)) * sp * sp * dt) / c;
        b.vx += cx * push;
        b.vy += cy * push;
        b.vz += cz * push;
        const keep = 1 - (sp * dt) / B.spinDecayDistance;
        b.wx *= keep;
        b.wy *= keep;
        b.wz *= keep;
      }
    }
  } else {
    const sp = Math.hypot(b.vx, b.vy);
    if (inNet) {
      const ns = sp > 0 ? Math.max(0, sp - B.netRollDecel * dt) / sp : 0;
      b.vx *= ns;
      b.vy *= ns;
      setRolling(b);
      b.wz = 0;
    } else {
      // sidespin bends a ball along the ground too, and the grass wears it off
      let side = 0;
      if (b.wz !== 0) {
        if (sp > 0) side = Math.sign(b.wz) * LIFT_K * liftCoefficient((r * Math.abs(b.wz)) / sp) * sp * dt;
        b.wz = Math.sign(b.wz) * Math.max(0, Math.abs(b.wz) - PIVOT_DECEL * dt);
      }
      if (slipSpeed(b) <= ROLL_SLIP) {
        if (sp > 0) {
          const ns = Math.max(0, sp - groundDecel(sp) * dt) / sp;
          const s = side / (1 + B.inertia);
          const vx = b.vx;
          b.vx = vx * ns - b.vy * s;
          b.vy = b.vy * ns + vx * s;
        }
        setRolling(b);
      } else {
        // a skid: the air acts on it as in flight, and the grass rubs it until it rolls
        const f = airDragFactor(sp, dt);
        const vx = b.vx;
        b.vx = vx * f - b.vy * side;
        b.vy = b.vy * f + vx * side;
        rub(b, B.friction * B.gravity * dt);
      }
    }
  }
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  b.z += b.vz * dt;
  if (b.z < r) {
    b.z = r;
    if (b.vz < 0) {
      const e = Math.sqrt(B.bounceHeightKeep);
      // the harder it comes down, the more the grass can rub it while it is there
      rub(b, B.friction * (1 + e) * -b.vz);
      b.vz = -b.vz * e;
      if (b.vz < B.restSpeed) b.vz = 0;
      return true;
    }
  }
  return false;
}

// ------------------------------------------------------------------ a ground pass: the skid, then the roll

const PASS_STEP = 0.25;
const PASS_MAX = 40;
const PN = Math.round(PASS_MAX / PASS_STEP);
/** For a pass that leaves at i * PASS_STEP: how far it skids (m) and its speed when it starts to roll. */
const skidD = new Float64Array(PN + 1);
const skidV = new Float64Array(PN + 1);
for (let i = 1; i <= PN; i++) {
  const v0 = i * PASS_STEP;
  const m: BallMotion = { x: 0, y: 0, z: B.radius, vx: v0, vy: 0, vz: 0, wx: 0, wy: (SIM.kick.spin.passRoll * v0) / B.radius, wz: 0 };
  for (let n = 0; n < 5000 && slipSpeed(m) > ROLL_SLIP; n++) stepMotion(m, 5e-4);
  skidD[i] = m.x;
  skidV[i] = m.vx;
}

/** The skid of a pass from `v0`: its length and the speed after it, between the table's entries. */
function skidOf(v0: number): { d: number; v: number } {
  const x = Math.min(Math.max(v0, 0), PASS_MAX) / PASS_STEP;
  const i = Math.min(PN - 1, Math.floor(x));
  const f = x - i;
  return {
    d: (skidD[i] as number) + ((skidD[i + 1] as number) - (skidD[i] as number)) * f,
    v: (skidV[i] as number) + ((skidV[i + 1] as number) - (skidV[i] as number)) * f,
  };
}

/** Speed (m/s) a ground pass struck at `v0` has left after `d` metres (0 once it has stopped before then). */
export function passSpeedAfter(v0: number, d: number): number {
  const s = skidOf(v0);
  if (d >= s.d) return rollSpeedAfter(s.v, d - s.d);
  return Math.sqrt(v0 * v0 - ((v0 * v0 - s.v * s.v) * Math.max(0, d)) / s.d);
}

/** Seconds a ground pass struck at `v0` takes over `d` metres; Infinity if it stops first. */
export function passTime(v0: number, d: number): number {
  const s = skidOf(v0);
  if (d >= s.d) return (2 * s.d) / Math.max(1e-9, v0 + s.v) + rollTime(s.v, d - s.d);
  return (2 * Math.max(0, d)) / Math.max(1e-9, v0 + passSpeedAfter(v0, d));
}

/** Seconds a ground pass struck at `v0` takes to stop. */
export function passStopTime(v0: number): number {
  const s = skidOf(v0);
  return (2 * s.d) / Math.max(1e-9, v0 + s.v) + rollStopTime(s.v);
}

/** The speed a ground pass must be struck at to still have `arrive` m/s after `d` metres. */
export function passLaunchSpeed(arrive: number, d: number): number {
  let lo = Math.max(0, arrive);
  let hi = PASS_MAX;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (passSpeedAfter(mid, d) < arrive || (arrive <= 0 && passTime(mid, d) === Infinity)) lo = mid;
    else hi = mid;
  }
  return hi;
}

/**
 * Where a free ball is going: the world's own sub-steps played ahead, one sample per simulation step, worked out only as far as somebody
 * looks. The world moves the ball with the same function in the same sub-steps, so sample `i` is exactly where the ball will be `i` steps
 * from now unless something touches it.
 */
export class BallPath {
  private readonly m: BallMotion;
  readonly x: number[] = [];
  readonly y: number[] = [];
  readonly z: number[] = [];
  /** The ball hit the ground during the step that ends at this sample. */
  readonly bounced: boolean[] = [];

  constructor(start: BallMotion) {
    this.m = { x: start.x, y: start.y, z: start.z, vx: start.vx, vy: start.vy, vz: start.vz, wx: start.wx, wy: start.wy, wz: start.wz };
    this.push(false);
  }

  private push(bounced: boolean): void {
    this.x.push(this.m.x);
    this.y.push(this.m.y);
    this.z.push(this.m.z);
    this.bounced.push(bounced);
  }

  /** Makes sure sample `i` (that many steps from now) is there. */
  upTo(i: number): void {
    const dt = SIM.dt / B.substeps;
    while (this.x.length <= i) {
      let hit = false;
      for (let k = 0; k < B.substeps; k++) hit = stepMotion(this.m, dt) || hit;
      this.push(hit);
    }
  }
}

let cached: BallPath | null = null;
const key: BallMotion = { x: NaN, y: 0, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0 };

/** The path of this ball from where it is now. Everybody who asks on the same step shares one path (it is kept until the ball is somewhere else). */
export function pathOf(b: BallMotion): BallPath {
  if (cached && key.x === b.x && key.y === b.y && key.z === b.z && key.vx === b.vx && key.vy === b.vy && key.vz === b.vz && key.wx === b.wx && key.wy === b.wy && key.wz === b.wz) return cached;
  key.x = b.x;
  key.y = b.y;
  key.z = b.z;
  key.vx = b.vx;
  key.vy = b.vy;
  key.vz = b.vz;
  key.wx = b.wx;
  key.wy = b.wy;
  key.wz = b.wz;
  cached = new BallPath(b);
  return cached;
}
