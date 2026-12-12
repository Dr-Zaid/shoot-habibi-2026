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
import { airDragFactor, groundDecel, rollLaunchSpeed, rollSpeedAfter, rollTime } from '../ballphysics';
import type { Rng } from '../rng';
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

/** Horizontal and vertical launch speed (m/s) of a kick at this power: exactly what `World.launch` does. `shotMax` is the kicker's own fastest shot (`body.ts`, from his shot power): a weak shooter's full hold is slower than a strong one's. */
export function launchSpeeds(kind: KickKind, power: number, shotMax: number = K.shootMax): { h: number; vz: number } {
  const pw = clamp(power, 0, 1);
  switch (kind) {
    case 'pass':
      return { h: lerp(K.passMin, K.passMax, pw), vz: 0 };
    case 'through':
      return { h: lerp(K.passMin, K.passMax, pw) * K.throughFactor, vz: 0 };
    case 'shoot': {
      const v = lerp(K.shootMin, shotMax, pw);
      return { h: v, vz: v * lerp(K.shootLiftMin, K.shootLiftMax, pw) };
    }
    case 'long': {
      const v = lerp(K.longMin, K.longMax, pw);
      return { h: v * Math.cos(K.longAngle), vz: v * Math.sin(K.longAngle) };
    }
  }
}

// ------------------------------------------------------------------ the ball on the ground

// The ground roll (rolling resistance plus air drag) is in src/sim/ballphysics.ts, shared with the world and the keeper.
export { rollSpeedAfter, rollTime, rollDistance, rollLaunchSpeed, rollStopTime } from '../ballphysics';

/**
 * The ball in the air or on the ground, the world's own rules (gravity, air drag only off the ground, rolling slowdown,
 * the bounce), along one fixed direction. Calls `visit(t, d, z, h, bounced)` once per simulation step with the time, the
 * distance along the direction, the height, the horizontal speed and whether the ball hit the ground during the step;
 * stops when it returns true or at `maxSeconds`.
 */
export function flight(h0: number, vz0: number, maxSeconds: number, visit: (t: number, d: number, z: number, h: number, bounced: boolean) => boolean | void): void {
  const sub = B.substeps;
  const dt = DT / sub;
  const r = B.radius;
  let h = h0;
  let vz = vz0;
  let z = r;
  let d = 0;
  const e = Math.sqrt(B.bounceHeightKeep);
  const n = Math.round(maxSeconds / DT);
  for (let step = 1; step <= n; step++) {
    let bounced = false;
    for (let i = 0; i < sub; i++) {
      const onGround = z <= r + 1e-6 && vz <= 0;
      if (!onGround) {
        vz -= B.gravity * dt;
        const sp = Math.sqrt(h * h + vz * vz);
        if (sp > 0) {
          const f = airDragFactor(sp, dt);
          h *= f;
          vz *= f;
        }
      } else if (h > 0) {
        h = Math.max(0, h - groundDecel(h) * dt);
      }
      d += h * dt;
      z += vz * dt;
      if (z < r) {
        z = r;
        if (vz < 0) {
          bounced = true;
          vz = -vz * e;
          h *= B.bounceGrip;
          if (vz < B.restSpeed) vz = 0;
        }
      }
    }
    if (visit(step * DT, d, z, h, bounced) === true) return;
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
    const wanted = rollLaunchSpeed(arriveSpeed, d);
    steps = stepsForPower('pass', (wanted - K.passMin) / (K.passMax - K.passMin));
    v0 = launchSpeeds('pass', powerOfSteps('pass', steps)).h;
    const t = rollTime(v0, d);
    if (!Number.isFinite(t)) break;
    ax = clamp(tx + tvx * t, -LIM_X, LIM_X);
    ay = clamp(ty + tvy * t, -LIM_Y, LIM_Y);
    a = aimFrom(p, 'pass', ax, ay);
  }
  const d = Math.hypot(ax - a.ox, ay - a.oy);
  const t = rollTime(v0, d);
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
  plan.arriveSpeed = rollSpeedAfter(v0, d);
  plan.feasible = Number.isFinite(t) && d <= 60;
  return plan;
}

/** The ball's flight for a kick of this kind held this long, step by step: distance along the kick and height at each simulation step. Computed once and kept (it never depends on where the kick is made). */
interface Track {
  d: Float64Array;
  z: Float64Array;
  /** The step in which the ball first hits the ground after leaving it (0: never within the track). */
  land: number;
}
const tracks = new Map<string, Track>();
function trackOf(kind: 'shoot' | 'long', steps: number, shotMax: number = K.shootMax): Track {
  const key = kind === 'shoot' ? `${kind}${steps}@${shotMax}` : `${kind}${steps}`;
  let tr = tracks.get(key);
  if (!tr) {
    const { h, vz } = launchSpeeds(kind, powerOfSteps(kind, steps), shotMax);
    const seconds = kind === 'shoot' ? 3 : 5;
    const n = Math.round(seconds / DT);
    const d = new Float64Array(n + 1);
    const z = new Float64Array(n + 1);
    z[0] = B.radius;
    let land = 0;
    let up = false;
    flight(h, vz, seconds, (t, dd, zz, _h, bounced) => {
      const i = Math.round(t / DT);
      d[i] = dd;
      z[i] = zz;
      if (zz > B.radius + 0.05) up = true;
      if (bounced && up && land === 0) land = i;
    });
    tr = { d, z, land };
    tracks.set(key, tr);
  }
  return tr;
}

/** Height (m) and time (s) at which a ball of this hold has gone `dist` metres, or null if it never gets that far. */
function trackAt(tr: Track, dist: number): { z: number; t: number } | null {
  const n = tr.d.length;
  for (let i = 1; i < n; i++) {
    const d1 = tr.d[i] as number;
    if (d1 >= dist) {
      const d0 = tr.d[i - 1] as number;
      const f = d1 > d0 ? (dist - d0) / (d1 - d0) : 0;
      return { z: (tr.z[i - 1] as number) + f * ((tr.z[i] as number) - (tr.z[i - 1] as number)), t: (i - 1 + f) * DT };
    }
  }
  return null;
}

// ------------------------------------------------------------------ the throw-in's throw (Milestone 4, step 2)

/** Where a throw held `steps` steps (the pass button's hold) first comes down (m along the throw), and when (s after the release): the world's own air rules from head height. */
const throwLandings = new Map<number, { d: number; t: number }>();
export function throwLanding(steps: number): { d: number; t: number } {
  const key = Math.max(1, Math.round(steps));
  let l = throwLandings.get(key);
  if (!l) {
    let h = lerp(K.throwMin, K.throwMax, powerOfSteps('pass', key));
    let vz = K.throwUp;
    let z = K.throwReleaseZ;
    let d = 0;
    let t = 0;
    const dt = DT / B.substeps;
    for (let i = 0; i < 20 * 60 * B.substeps; i++) {
      vz -= B.gravity * dt;
      const sp = Math.sqrt(h * h + vz * vz);
      const f = airDragFactor(sp, dt);
      h *= f;
      vz *= f;
      d += h * dt;
      z += vz * dt;
      t += dt;
      if (z < B.radius) break;
    }
    l = { d, t };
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
