/**
 * The maths of a kick, shared by the computer players now and by the human's pass assist (step 6). Pure: no state of its
 * own, the match's generator is passed in where one is needed.
 *
 *  - Power and hold time: the world turns "button held for h seconds" into a kick of a speed (`launch` in world.ts); here
 *    that is run backwards (`stepsForPower`, `planPass`, `planShot`) to find the hold time that gives the needed speed.
 *  - Aim: where the ball must be sent so that it meets a teammate who is moving (`planPass`: the ball's real ground
 *    physics from `SIM.ball`, the receiver led by the time the ball takes) and where the ball will really leave from
 *    (`kickOrigin`: the kicker moves and turns during the contact delay, and the ball sits beside his plant foot).
 *  - The error model (`errorSigma`, `sampleError`): the direction the stick gets at release is turned by a random angle,
 *    so the world's kick code never changes.
 */
import { SIM } from '../config';
import { passLaunchSpeed, passSpeedAfter, passTime, stepMotion, type BallMotion } from '../ballphysics';
import type { Rng } from '../rng';
import { strike, type KickStyle, type Strike } from '../strike';
import { contactSteps, turnLoss, turnRate, wrapPi, type KickKind } from '../world';
import { AI } from './tuning';

const DT = SIM.dt;
const K = SIM.kick;
const B = SIM.ball;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// ------------------------------------------------------------------ power and hold time

/** The longest hold of each button, in steps (the world caps the hold there). */
export const HOLD_STEPS: Readonly<Record<KickKind, number>> = {
  pass: Math.round(K.passHold / DT),
  shoot: Math.round(K.shootHold / DT),
  through: Math.round(K.passHold / DT),
  long: Math.round(K.longHold / DT),
};

/** The power (0..1) a button held for `steps` steps gives: the world's `hold / HOLD_MAX`. */
export function powerOfSteps(kind: KickKind, steps: number): number {
  return Math.min(1, (steps * DT) / holdSeconds(kind));
}
function holdSeconds(kind: KickKind): number {
  return kind === 'shoot' ? K.shootHold : kind === 'long' ? K.longHold : K.passHold;
}

/** The whole number of steps to hold a button for the power asked (at least one: a kick needs the button down once). */
export function stepsForPower(kind: KickKind, power: number): number {
  return clamp(Math.round(clamp(power, 0, 1) * HOLD_STEPS[kind]), 1, HOLD_STEPS[kind]);
}

/** Launch speed (horizontal `h` and vertical `vz`, m/s) and spin of a kick at this power: the very function `World.launch` strikes the ball with (src/sim/strike.ts). `shotMax` is the kicker's own fastest shot (`body.ts`, from his shot power): a weak shooter's full hold is slower than a strong one's. */
export function launchSpeeds(kind: KickKind, power: number, shotMax: number = K.shootMax, style: KickStyle = 'plain', curlSign = 1): Strike {
  return strike(kind, power, shotMax, style, curlSign);
}

// ------------------------------------------------------------------ the ball on the ground

// The skid and roll of a ground pass, and the roll of a ball that already rolls, are in src/sim/ballphysics.ts with everything else the ball does.
export { passLaunchSpeed, passSpeedAfter, passStopTime, passTime, rollSpeedAfter, rollTime, rollDistance, rollLaunchSpeed, rollStopTime } from '../ballphysics';

/** What a kick gives the ball besides its speed: backspin (rad/s, negative: topspin) and sidespin (rad/s, positive: it curls to the left of its way), and the height it leaves from (m, the ground when left out). */
export interface FlightStart {
  back?: number;
  side?: number;
  z0?: number;
}

/**
 * A ball sent along +x by the world's own step function (`stepMotion` in src/sim/ballphysics.ts), in the world's own sub-steps. Calls
 * `visit(t, d, z, h, bounced, left)` once per simulation step with the time, the distance along the kick, the height, the speed along the
 * kick, whether the ball hit the ground during the step, and how far to the left of the kick's line it is (0 without sidespin);
 * stops when it returns true or at `maxSeconds`.
 */
export function flight(
  h0: number,
  vz0: number,
  maxSeconds: number,
  visit: (t: number, d: number, z: number, h: number, bounced: boolean, left: number) => boolean | void,
  start: FlightStart = {},
): void {
  const m: BallMotion = { x: 0, y: 0, z: start.z0 ?? B.radius, vx: h0, vy: 0, vz: vz0, wx: 0, wy: -(start.back ?? 0), wz: start.side ?? 0 };
  const dt = DT / B.substeps;
  const n = Math.round(maxSeconds / DT);
  for (let step = 1; step <= n; step++) {
    let bounced = false;
    for (let i = 0; i < B.substeps; i++) bounced = stepMotion(m, dt) || bounced;
    if (visit(step * DT, m.x, m.z, m.vx, bounced, m.y) === true) return;
  }
}

// ------------------------------------------------------------------ where the ball leaves from

export interface Body {
  x: number;
  y: number;
  heading: number;
  speed: number;
  strongFoot: 'left' | 'right';
  /** His own fastest shot (m/s), from his ratings (`body.ts`); the world launches with it, so the shot maths must too (absent: the 75 value). */
  shotMax?: number;
}

/**
 * Where the ball will be at contact if this player releases the button now and sends the ball along (dx, dy) (a unit
 * vector), the stick nearly at rest on the release step and untouched during the contact delay (the brains do exactly
 * this). He moves on and turns towards the kick by the world's rules for the steps until contact, and the ball sits
 * `spotAhead` in front along the kick, `spotSide` to the kicking foot's side. A copy of the world's `predictSpot`.
 */
export function kickOrigin(p: Body, kind: KickKind, dx: number, dy: number): { x: number; y: number } {
  const desired = Math.atan2(dy, dx);
  let h = p.heading;
  let s = p.speed;
  let x = p.x;
  let y = p.y;
  const n = 1 + contactSteps(kind);
  for (let i = 0; i < n; i++) {
    const rate = turnRate(s);
    const turn = clamp(wrapPi(desired - h), -rate * DT, rate * DT);
    h = wrapPi(h + turn);
    s *= Math.exp(-turnLoss(s) * Math.abs(turn));
    s = Math.max(0, s - SIM.player.decel * DT);
    x += Math.cos(h) * s * DT;
    y += Math.sin(h) * s * DT;
  }
  const side = (p.strongFoot === 'right' ? 1 : -1) * K.spotSide;
  return { x: x + dx * K.spotAhead + dy * side, y: y + dy * K.spotAhead - dx * side };
}

/** Fixed point: the direction from where the ball leaves to the target, where it leaves from depending on that direction. */
export function aimFrom(p: Body, kind: KickKind, tx: number, ty: number): { dx: number; dy: number; ox: number; oy: number } {
  let dx = tx - p.x;
  let dy = ty - p.y;
  let l = Math.hypot(dx, dy) || 1;
  dx /= l;
  dy /= l;
  let o = kickOrigin(p, kind, dx, dy);
  for (let i = 0; i < 3; i++) {
    dx = tx - o.x;
    dy = ty - o.y;
    l = Math.hypot(dx, dy) || 1;
    dx /= l;
    dy /= l;
    o = kickOrigin(p, kind, dx, dy);
  }
  return { dx, dy, ox: o.x, oy: o.y };
}

// ------------------------------------------------------------------ planning a kick

export interface KickPlan {
  kind: KickKind;
  /** False when no hold time can do it (too far, too short for a flight, no height that clears the bar...). */
  feasible: boolean;
  /** The hold in steps, the power it gives, and the launch speed (m/s). */
  steps: number;
  power: number;
  speed: number;
  /** Where the ball leaves from (m), the unit direction to send it, and the distance (m) to where it should arrive. */
  ox: number;
  oy: number;
  dx: number;
  dy: number;
  distance: number;
  /** Where it arrives (the target led by the time the ball takes), and when (s after contact). */
  ax: number;
  ay: number;
  eta: number;
  /** Speed (m/s) when it arrives, for a ground pass. */
  arriveSpeed: number;
  /** A shot's style (Round 7, section F; absent: the plain power shot) and a finesse's way (+1 it bends left, -1 right). */
  style?: KickStyle;
  curl?: number;
}

const blank = (kind: KickKind): KickPlan => ({ kind, feasible: false, steps: 1, power: 0, speed: 0, ox: 0, oy: 0, dx: 1, dy: 0, distance: 0, ax: 0, ay: 0, eta: 0, arriveSpeed: 0 });

const LIM_X = SIM.pitch.length / 2 + 1;
const LIM_Y = SIM.pitch.width / 2 + 1;

/**
 * A ground pass from a player to a point (tx, ty) where a teammate is, moving at (tvx, tvy) (the point is led by the time
 * the ball takes). The power gives the ball `arriveSpeed` on arrival; it is never slower than the weakest pass.
 */
export function planPass(p: Body, tx: number, ty: number, tvx: number, tvy: number, arriveSpeed: number = AI.ball.arriveSpeed): KickPlan {
  const plan = blank('pass');
  let ax = tx;
  let ay = ty;
  let a = aimFrom(p, 'pass', ax, ay);
  let steps = 1;
  let v0: number = K.passMin;
  for (let i = 0; i < 4; i++) {
    const d = Math.hypot(ax - a.ox, ay - a.oy);
    const wanted = passLaunchSpeed(arriveSpeed, d);
    steps = stepsForPower('pass', (wanted - K.passMin) / (K.passMax - K.passMin));
    v0 = launchSpeeds('pass', powerOfSteps('pass', steps)).h;
    const t = passTime(v0, d);
    if (!Number.isFinite(t)) break;
    ax = clamp(tx + tvx * t, -LIM_X, LIM_X);
    ay = clamp(ty + tvy * t, -LIM_Y, LIM_Y);
    a = aimFrom(p, 'pass', ax, ay);
  }
  const d = Math.hypot(ax - a.ox, ay - a.oy);
  const t = passTime(v0, d);
  plan.distance = d;
  plan.steps = steps;
  plan.power = powerOfSteps('pass', steps);
  plan.speed = v0;
  plan.ox = a.ox;
  plan.oy = a.oy;
  plan.dx = a.dx;
  plan.dy = a.dy;
  plan.ax = ax;
  plan.ay = ay;
  plan.eta = t;
  plan.arriveSpeed = passSpeedAfter(v0, d);
  plan.feasible = Number.isFinite(t) && d <= 60;
  return plan;
}

/** The ball's flight for a kick of this kind held this long, step by step: distance along the kick and height at each simulation step. Computed once and kept (it never depends on where the kick is made). */
interface Track {
  d: Float64Array;
  z: Float64Array;
  /** How far to the left of the kick's line it is (m; 0 without sidespin). */
  l: Float64Array;
  /** The step in which the ball first hits the ground after leaving it (0: never within the track). */
  land: number;
}
const tracks = new Map<string, Track>();
function trackOf(kind: 'shoot' | 'long', steps: number, shotMax: number = K.shootMax, style: KickStyle = 'plain', curlSign = 1): Track {
  const st = kind === 'shoot' ? style : 'plain';
  const sign = st === 'finesse' ? (curlSign < 0 ? -1 : 1) : 1;
  const key = kind === 'shoot' ? `${kind}${steps}@${shotMax}/${st}${sign}` : `${kind}${steps}`;
  let tr = tracks.get(key);
  if (!tr) {
    const { h, vz, back, side } = launchSpeeds(kind, powerOfSteps(kind, steps), shotMax, st, sign);
    const seconds = kind === 'shoot' ? (st === 'chip' ? 4 : 3) : 5;
    const n = Math.round(seconds / DT);
    const d = new Float64Array(n + 1);
    const z = new Float64Array(n + 1);
    const l = new Float64Array(n + 1);
    z[0] = B.radius;
    let land = 0;
    let up = false;
    flight(h, vz, seconds, (t, dd, zz, _h, bounced, left) => {
      const i = Math.round(t / DT);
      d[i] = dd;
      z[i] = zz;
      l[i] = left;
      if (zz > B.radius + 0.05) up = true;
      if (bounced && up && land === 0) land = i;
    }, { back, side });
    tr = { d, z, l, land };
    tracks.set(key, tr);
  }
  return tr;
}

/** Height (m), time (s) and how far left of its line (m) a ball of this hold is when it has gone `dist` metres along the kick, or null if it never gets that far. */
function trackAt(tr: Track, dist: number): { z: number; t: number; left: number } | null {
  const n = tr.d.length;
  for (let i = 1; i < n; i++) {
    const d1 = tr.d[i] as number;
    if (d1 >= dist) {
      const d0 = tr.d[i - 1] as number;
      const f = d1 > d0 ? (dist - d0) / (d1 - d0) : 0;
      const at = (a: Float64Array) => (a[i - 1] as number) + f * ((a[i] as number) - (a[i - 1] as number));
      return { z: at(tr.z), t: (i - 1 + f) * DT, left: at(tr.l) };
    }
  }
  return null;
}

/** Where a shot of this style, held `steps` steps, is when it has gone `dist` metres along its launch line: height, time, and how far left of the line (Round 7, section F). */
export function shotAt(steps: number, dist: number, shotMax: number = K.shootMax, style: KickStyle = 'plain', curlSign = 1): { z: number; t: number; left: number } | null {
  return trackAt(trackOf('shoot', steps, shotMax, style, curlSign), dist);
}

/** How far along its line (m) a shot of this style, held `steps` steps, first comes down after it has been up (Infinity: not within its track). */
export function shotLanding(steps: number, shotMax: number = K.shootMax, style: KickStyle = 'plain', curlSign = 1): number {
  const tr = trackOf('shoot', steps, shotMax, style, curlSign);
  return tr.land > 0 ? (tr.d[tr.land] as number) : Infinity;
}

/**
 * How far (radians, positive: to the left) to turn a finesse's launch line off the line to its target `dist` metres away, so that its
 * bend brings it back onto the target: a ball bending left is sent to the right of it. Null when the ball never gets that far.
 */
export function finesseTurn(steps: number, dist: number, shotMax: number = K.shootMax, curlSign = 1): number | null {
  let turn = 0;
  for (let i = 0; i < 3; i++) {
    const at = shotAt(steps, dist * Math.cos(turn), shotMax, 'finesse', curlSign);
    if (!at) return null;
    turn = -Math.asin(clamp(at.left / dist, -0.9, 0.9));
  }
  return turn;
}

/** Where a shot or a lofted ball of this hold is when it has gone `dist` metres along the kick: its height (m) and the time since the kick (s); null if it never gets there. */
export function kickAt(kind: 'shoot' | 'long', steps: number, dist: number, shotMax?: number): { z: number; t: number } | null {
  return trackAt(trackOf(kind, steps, shotMax), dist);
}

// ------------------------------------------------------------------ the throw-in's throw (Milestone 4, step 2)

/** Where a throw held `steps` steps (the pass button's hold) first comes down (m along the throw), and when (s after the release): the world's own air rules from head height. */
const throwLandings = new Map<number, { d: number; t: number }>();
export function throwLanding(steps: number): { d: number; t: number } {
  const key = Math.max(1, Math.round(steps));
  let l = throwLandings.get(key);
  if (!l) {
    const first = { d: 0, t: 0 };
    flight(
      lerp(K.throwMin, K.throwMax, powerOfSteps('pass', key)),
      K.throwUp,
      20,
      (t, d, _z, _h, bounced) => {
        first.d = d;
        first.t = t;
        return bounced;
      },
      { z0: K.throwReleaseZ },
    );
    l = first;
    throwLandings.set(key, l);
  }
  return l;
}

/**
 * A throw (the pass button, in a throw-in) to a teammate at (tx, ty) moving at (tvx, tvy): the hold whose throw first comes down
 * nearest to him, he led by the time it takes. The plan's kind is the button ('pass'); `speed` is the throw's horizontal speed.
 */
export function planThrow(p: Body, tx: number, ty: number, tvx: number, tvy: number): KickPlan {
  const plan = blank('pass');
  let ax = tx;
  let ay = ty;
  let a = aimFrom(p, 'pass', ax, ay);
  let best = { steps: 2, d: 0, t: 0 };
  for (let i = 0; i < 3; i++) {
    const want = Math.hypot(ax - a.ox, ay - a.oy);
    let bestErr = Infinity;
    for (let n = 2; n <= HOLD_STEPS.pass; n++) {
      const l = throwLanding(n);
      const err = Math.abs(l.d - want);
      if (err < bestErr) {
        bestErr = err;
        best = { steps: n, d: l.d, t: l.t };
      }
    }
    ax = clamp(tx + tvx * best.t, -LIM_X, LIM_X);
    ay = clamp(ty + tvy * best.t, -LIM_Y, LIM_Y);
    a = aimFrom(p, 'pass', ax, ay);
  }
  const want = Math.hypot(ax - a.ox, ay - a.oy);
  plan.steps = best.steps;
  plan.power = powerOfSteps('pass', best.steps);
  plan.speed = lerp(K.throwMin, K.throwMax, plan.power);
  plan.ox = a.ox;
  plan.oy = a.oy;
  plan.dx = a.dx;
  plan.dy = a.dy;
  plan.distance = want;
  plan.ax = ax;
  plan.ay = ay;
  plan.eta = best.t;
  plan.feasible = Math.abs(best.d - want) < 1.5 && want >= 3;
  return plan;
}

/** Where a lofted ball launched at this hold lands first (m along the kick), and when (s). */
export function longLanding(steps: number): { d: number; t: number } {
  const tr = trackOf('long', steps);
  if (tr.land === 0) return { d: 0, t: 0 };
  return { d: tr.d[tr.land] as number, t: tr.land * DT };
}

/** A lofted pass (the long button) to a point where a teammate is going to be when it lands, the hold chosen so it lands there. */
export function planLong(p: Body, tx: number, ty: number, tvx: number, tvy: number): KickPlan {
  const plan = blank('long');
  let ax = tx;
  let ay = ty;
  let a = aimFrom(p, 'long', ax, ay);
  let best = { steps: 1, d: 0, t: 0 };
  for (let i = 0; i < 3; i++) {
    const want = Math.hypot(ax - a.ox, ay - a.oy);
    let bestErr = Infinity;
    for (let n = 6; n <= HOLD_STEPS.long; n += 2) {
      const l = longLanding(n);
      const err = Math.abs(l.d - want);
      if (err < bestErr) {
        bestErr = err;
        best = { steps: n, d: l.d, t: l.t };
      }
    }
    ax = clamp(tx + tvx * best.t, -LIM_X, LIM_X);
    ay = clamp(ty + tvy * best.t, -LIM_Y, LIM_Y);
    a = aimFrom(p, 'long', ax, ay);
  }
  const want = Math.hypot(ax - a.ox, ay - a.oy);
  plan.steps = best.steps;
  plan.power = powerOfSteps('long', best.steps);
  plan.speed = launchSpeeds('long', plan.power).h;
  plan.ox = a.ox;
  plan.oy = a.oy;
  plan.dx = a.dx;
  plan.dy = a.dy;
  plan.distance = want;
  plan.ax = ax;
  plan.ay = ay;
  plan.eta = best.t;
  plan.feasible = Math.abs(best.d - want) < 4 && want >= 12;
  return plan;
}

/**
 * A shot at a point on the goal line, (goalX, aimY): the strongest hold (up to `maxSteps`) whose ball reaches the goal
 * line between `zMin` and `zMax` metres high, so it is neither a daisy-cutter nor over the bar. If no hold manages it,
 * the one nearest `zMax / 2` and `feasible` is false.
 */
export function planShot(p: Body, goalX: number, aimY: number, maxSteps: number = HOLD_STEPS.shoot, zMin = 0.12, zMax = 1.7): KickPlan {
  const plan = blank('shoot');
  const a = aimFrom(p, 'shoot', goalX, aimY);
  const dLine = Math.abs(goalX - a.ox) / Math.max(1e-6, Math.abs(a.dx));
  let chosen = -1;
  let fallback = 1;
  let fallbackErr = Infinity;
  let zAt = 0;
  let tAt = 0;
  for (let n = maxSteps; n >= 6; n -= 2) {
    const at = trackAt(trackOf('shoot', n, p.shotMax ?? K.shootMax), dLine);
    if (!at) continue; // never got there
    const { z, t } = at;
    if (z >= zMin && z <= zMax) {
      chosen = n;
      zAt = z;
      tAt = t;
      break;
    }
    const err = Math.abs(z - zMax / 2);
    if (err < fallbackErr) {
      fallbackErr = err;
      fallback = n;
    }
  }
  const steps = chosen >= 0 ? chosen : fallback;
  plan.feasible = chosen >= 0;
  plan.steps = steps;
  plan.power = powerOfSteps('shoot', steps);
  plan.speed = launchSpeeds('shoot', plan.power, p.shotMax ?? K.shootMax).h;
  plan.ox = a.ox;
  plan.oy = a.oy;
  plan.dx = a.dx;
  plan.dy = a.dy;
  plan.distance = dLine;
  plan.ax = goalX;
  plan.ay = aimY;
  plan.eta = tAt;
  void zAt;
  return plan;
}

/**
 * A finesse at a point of the goal line (Round 7, section F): the strongest hold (up to `maxSteps`) whose ball, sent off the line to
 * the target by its bend (`finesseTurn`), crosses the goal line at the target between `zMin` and `zMax` metres high. `curlSign` is its
 * way (+1 left, -1 right). Not feasible when no hold manages it.
 */
export function planFinesse(p: Body, goalX: number, aimY: number, curlSign: number, maxSteps: number = HOLD_STEPS.shoot, zMin = 0.12, zMax = 1.9): KickPlan {
  const plan = blank('shoot');
  plan.style = 'finesse';
  plan.curl = curlSign < 0 ? -1 : 1;
  const a = aimFrom(p, 'shoot', goalX, aimY);
  const dist = Math.hypot(goalX - a.ox, aimY - a.oy);
  const shotMax = p.shotMax ?? K.shootMax;
  for (let n = maxSteps; n >= 6; n -= 2) {
    const turn = finesseTurn(n, dist, shotMax, plan.curl);
    if (turn === null) continue;
    const at = shotAt(n, dist * Math.cos(turn), shotMax, 'finesse', plan.curl);
    if (!at || at.z < zMin || at.z > zMax) continue;
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    plan.feasible = true;
    plan.steps = n;
    plan.power = powerOfSteps('shoot', n);
    plan.speed = launchSpeeds('shoot', plan.power, shotMax, 'finesse', plan.curl).h;
    plan.dx = a.dx * c - a.dy * s;
    plan.dy = a.dx * s + a.dy * c;
    plan.eta = at.t;
    break;
  }
  plan.ox = a.ox;
  plan.oy = a.oy;
  if (!plan.feasible) {
    plan.dx = a.dx;
    plan.dy = a.dy;
  }
  plan.distance = dist;
  plan.ax = goalX;
  plan.ay = aimY;
  return plan;
}

/**
 * A chip at a point of the goal line (Round 7, section F): the hold whose ball is at least `overZ` metres up when it passes a keeper
 * `keeperDist` metres out along its line (0: no keeper to clear) and comes down under the bar (`underZ`) at the goal line, landing no
 * more than `CHIP_LAND_SHORT` metres short of the line (a chip that bounces far out is the back-pedalling keeper's); of those, the one
 * with the most room both ways. Not feasible when no hold does both.
 */
export const CHIP_LAND_SHORT = 4;
export function planChip(p: Body, goalX: number, aimY: number, keeperDist: number, overZ: number, underZ: number, maxSteps: number = HOLD_STEPS.shoot): KickPlan {
  const plan = blank('shoot');
  plan.style = 'chip';
  const a = aimFrom(p, 'shoot', goalX, aimY);
  const dist = Math.hypot(goalX - a.ox, aimY - a.oy);
  const shotMax = p.shotMax ?? K.shootMax;
  let best = -1;
  let bestRoom = 0;
  let bestT = 0;
  for (let n = 2; n <= maxSteps; n++) {
    const line = shotAt(n, dist, shotMax, 'chip');
    if (!line || line.z > underZ || shotLanding(n, shotMax, 'chip') < Math.max(keeperDist + 1, dist - CHIP_LAND_SHORT)) continue;
    let room = underZ - line.z;
    if (keeperDist > 0) {
      const k = shotAt(n, keeperDist, shotMax, 'chip');
      if (!k) continue;
      room = Math.min(room, k.z - overZ);
    }
    if (room > bestRoom) {
      bestRoom = room;
      best = n;
      bestT = line.t;
    }
  }
  plan.feasible = best >= 0;
  plan.steps = best >= 0 ? best : 1;
  plan.power = powerOfSteps('shoot', plan.steps);
  plan.speed = launchSpeeds('shoot', plan.power, shotMax, 'chip').h;
  plan.ox = a.ox;
  plan.oy = a.oy;
  plan.dx = a.dx;
  plan.dy = a.dy;
  plan.distance = dist;
  plan.ax = goalX;
  plan.ay = aimY;
  plan.eta = bestT;
  return plan;
}

// ------------------------------------------------------------------ the error model

export interface ErrorInput {
  kind: KickKind;
  /** The passing rating for a pass, the shooting rating for a shot, 1 to 99. */
  rating: number;
  /** Angle (rad, 0 to pi) between the way he faces and the kick direction. */
  bodyAngle: number;
  /** Power 0..1 of the kick. */
  power: number;
  /** Distance (m) to the nearest opponent. */
  pressure: number;
  /** 0 when the kick is on the side of his stronger foot (or straight ahead), up to 1 for a kick straight out to the weaker side. */
  weak: number;
  /** His share of sprint speed, 0..1. */
  sprint: number;
  /** His stamina, 0..1. */
  stamina: number;
  /** Distance (m) to where the kick is meant to arrive. */
  range: number;
  /** How a shot is struck (Round 7, section F): a finesse is placed, so its spread is `SIM.kick.finesse.error` of the power shot's. Absent: plain. */
  style?: KickStyle;
}

/**
 * The spread (standard deviation, radians) of the aim error:
 *   sigma = base(rating) x (1 + bodyAt90 x angle / 90 deg) x (1 + power factor x power) x (1 + pressure x (1 - d / range))
 *           x (1 + weakFoot x weak) x (1 + sprint x share) x (1 + tired x tiredness)   [x (1 + ((range - shootFree) / shootRange) ^ shootRangePower) for a shot]
 * with base(rating) = best + spread x (99 - rating) / 98. See `AI.error`.
 */
export function errorSigma(i: ErrorInput): number {
  const E = AI.error;
  const shot = i.kind === 'shoot';
  const grade = shot ? E.shoot : E.pass;
  const rating = clamp(i.rating, 1, 99);
  let deg = grade.best + (grade.spread * (99 - rating)) / 98;
  if (i.kind === 'long') deg *= E.longFactor;
  deg *= 1 + (E.bodyAt90 * clamp(i.bodyAngle, 0, Math.PI)) / (Math.PI / 2);
  deg *= 1 + (shot ? E.shootPower : E.passPower) * clamp(i.power, 0, 1);
  deg *= 1 + E.pressure * clamp(1 - i.pressure / E.pressureRange, 0, 1);
  deg *= 1 + E.weakFoot * clamp(i.weak, 0, 1);
  deg *= 1 + E.sprint * clamp(i.sprint, 0, 1);
  deg *= 1 + E.tired * clamp((0.5 - i.stamina) / 0.5, 0, 1);
  if (shot) deg *= 1 + Math.pow(Math.max(0, i.range - E.shootFree) / E.shootRange, E.shootRangePower);
  if (shot && i.style === 'finesse') deg *= K.finesse.error;
  return (deg * Math.PI) / 180;
}

/** A random aim error (radians): a bell curve of spread `sigma` (two draws from the match's generator), cut at `AI.error.cut` spreads. */
export function sampleError(rng: Rng, sigma: number): number {
  const u1 = 1 - rng.next();
  const u2 = rng.next();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return clamp(z, -AI.error.cut, AI.error.cut) * sigma;
}

/** Turns the unit vector (dx, dy) by `angle` radians. */
export function rotate(dx: number, dy: number, angle: number): { x: number; y: number } {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: dx * c - dy * s, y: dx * s + dy * c };
}

/** How far a kick direction is on the side of his weaker foot (0 on the strong side or straight, 1 for 90 degrees or more out to the weak side). */
/**
 * How much wilder a COMPUTER player's shot is than the plain error model says (a person's shot keeps the plain one): 1 up to `shootFree`
 * metres, rising to `computerShoot` over the next `computerRamp` metres, so a tap-in stays a tap-in and the speculative long ones are the
 * ones that miss.
 */
export function computerShootScale(range: number): number {
  const E = AI.error;
  return 1 + (E.computerShoot - 1) * clamp((range - E.shootFree) / E.computerRamp, 0, 1);
}

export function weakShare(p: { heading: number; strongFoot: 'left' | 'right' }, dx: number, dy: number): number {
  const rel = wrapPi(Math.atan2(dy, dx) - p.heading); // + is to his left
  const toWeak = p.strongFoot === 'right' ? rel : -rel;
  return clamp(Math.sin(clamp(toWeak, 0, Math.PI / 2)), 0, 1);
}

/** The chance that a normal error of spread `sigma` (radians) lands within `half` radians of the aim: erf(half / (sigma sqrt 2)), with the cut. */
export function chanceWithin(half: number, sigma: number): number {
  if (sigma <= 1e-9) return 1;
  const z = half / sigma;
  if (z >= AI.error.cut) return 1;
  return erf(z / Math.SQRT2);
}

/** The error function (Abramowitz and Stegun 7.1.26, error under 1.5e-7). */
export function erf(x: number): number {
  const s = x < 0 ? -1 : 1;
  const a = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * a);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
  return s * y;
}

/** The normal curve's cumulative distribution at z. */
export function phi(z: number): number {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}
