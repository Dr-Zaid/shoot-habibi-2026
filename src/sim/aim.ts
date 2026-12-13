/**
 * Aiming a penalty or a free kick (Milestone 4, step 3; PRD section 6, "Tilt to aim"). Pure and deterministic: no drawing, no clock,
 * no unseeded random numbers. One machine serves the person with a phone, the person with a keyboard or a stick, and the computer's
 * taker: all of them move an aim mark on the goal mouth, hold Shoot for the power and let go to strike at the mark; the computer
 * only chooses where the mark goes.
 *
 * The mark is `lateral` (-1 the left end of the mouth, 1 the right end, as the kicker sees it from behind the ball; the mouth is the
 * goal's width plus `AIM.overhang` each side, so a miss is possible) and `z` (metres up the goal: the bar is 2.44 m, the mark can
 * go `AIM.aboveBar` over it).
 *
 * The phone (`SimInput.aim`): tilting it to the right moves the mark right, tilting it forward (flatter, top edge away) moves it up,
 * back moves it down. The reading is dead inside `AIM.deadZone` degrees (the hand is never still) and then counts only what is
 * beyond it, so the mark does not jump when it leaves the dead zone; `AIM.fullLateral` degrees sends it to the end of the mouth,
 * `AIM.fullUp` and `AIM.fullDown` to the bar and the grass. The mark follows the tilt through an exponential smoothing of
 * `AIM.smoothSeconds`. Without a phone's tilt, the stick moves the mark (right and up in the kicker's own view, not the pitch's:
 * the camera sits behind the kicker), at `AIM.stickLateral` and `AIM.stickHeight` metres a second.
 *
 * At release the shot leaves along the line to the mark with a vertical speed that puts the ball through the mark's height at the
 * goal line at the speed the hold gave (`loftFor`), plus an aim error from the shared model (`errorSigma`: the shooting rating, the
 * power and the range; `AIM.stillFactor` of it, because he stands still at the ball and nobody is on him). A quick twist in the
 * `AIM.twist.window` seconds before the release adds curl: sidespin, which bends the ball to the side of the twist by the ball's own
 * physics (src/sim/ballphysics.ts). The loft is solved with the spin the ball will have; the bend is the person's own, so it carries the
 * ball off the mark to that side. A keeper sees the curl: his look ahead is the ball's own motion.
 */
import { SIM } from './config';
import { aimFrom, errorSigma, flight, launchSpeeds, rotate, sampleError, type Body } from './ai/kickmath';
import type { Rng } from './rng';
import { shotBackspin } from './strike';
import type { SimInput } from './world';

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export const AIM = {
  /** Tilt the hand does not mean (degrees, either way); beyond it only the excess counts. */
  deadZone: 2,
  /** Degrees of tilt that send the mark to the end of the mouth (right and left), to the bar (forward) and to the grass (back). */
  fullLateral: 20,
  fullUp: 14,
  fullDown: 14,
  /** The mark follows the tilt with this smoothing time (s). */
  smoothSeconds: 0.12,
  /** The mouth the mark can reach: past each post by this much (m), and over the bar by this much (m); the lowest it goes (m) and where it starts (m). */
  overhang: 0.8,
  aboveBar: 0.5,
  zMin: 0.15,
  zStart: 0.9,
  /** The stick moves the mark this fast (m/s) across and up. */
  stickLateral: 4,
  stickHeight: 1.8,
  /** A twist: the turning speed (deg/s) that counts, the speed that gives full curl, and how long before the release it is looked for (s). */
  twist: { threshold: 150, full: 520, window: 0.25 },
  /** The sidespin of full curl (rad/s: 64 is about 610 turns a minute, a good free kick) and the least a twist that counts gives (share of full: 25.6 rad/s, the least measured in curved kicks). */
  curlSpin: SIM.kick.spin.curl,
  curlLeast: 0.4,
  /** A still man at the ball with nobody near him: his aim error is this share of the shared model's. */
  stillFactor: 0.6,
  /** A free kick is aimed (a human's) from this far from the middle of the goal (m) and nearer. */
  freeKickRange: 30,
  /** The highest loft (m/s up) that is tried when a shot's height is solved, and the step it is tried in. */
  maxLoft: 16,
  loftStep: 0.25,
} as const;

/** Where the mark can go: across (m, half of the mouth) and up (m). */
export const AIM_HALF_WIDTH = SIM.goal.width / 2 + AIM.overhang;
export const AIM_Z_MAX = SIM.goal.height + AIM.aboveBar;

/** The tilt beyond the dead zone: nothing inside it, and the excess outside (continuous at the edge). */
export function deadZone(v: number, zone: number = AIM.deadZone): number {
  const a = Math.abs(v);
  return a <= zone ? 0 : Math.sign(v) * (a - zone);
}

/** The mark that a steady tilt (degrees right, degrees forward) settles at: `lateral` (-1..1) and `z` (m). */
export function markForTilt(x: number, y: number): { lateral: number; z: number } {
  const lateral = clamp(deadZone(x) / AIM.fullLateral, -1, 1);
  const up = deadZone(y);
  const z = up >= 0 ? AIM.zStart + (AIM_Z_MAX - AIM.zStart) * clamp(up / AIM.fullUp, 0, 1) : AIM.zStart - (AIM.zStart - AIM.zMin) * clamp(-up / AIM.fullDown, 0, 1);
  return { lateral, z };
}

/** The curl (sidespin, rad/s, positive: it bends to the left of the ball's way) a twist of this peak turning speed (deg/s, positive to the right) gives. */
export function curlForTwist(peak: number): number {
  const a = Math.abs(peak);
  if (a < AIM.twist.threshold) return 0;
  const k = AIM.curlLeast + (1 - AIM.curlLeast) * clamp((a - AIM.twist.threshold) / (AIM.twist.full - AIM.twist.threshold), 0, 1);
  return -Math.sign(peak) * k * AIM.curlSpin;
}

/** Where a shot struck at horizontal speed `h` and vertical speed `vz`, with a shot's backspin and this curl, is (its height) when it has gone `dist` metres along the ground, or NaN if it does not get there within 4 s. */
function heightAt(h: number, vz: number, dist: number, curl: number): number {
  let zAt = Number.NaN;
  flight(h, vz, 4, (_t, d, zz) => {
    if (d >= dist) {
      zAt = zz;
      return true;
    }
    return false;
  }, { back: shotBackspin(h), side: curl });
  return zAt;
}

/**
 * The vertical launch speed (m/s) that carries a ball leaving at horizontal speed `h` through height `z` at horizontal distance `dist`,
 * by the ball's own physics (drag, gravity, the shot's backspin and the curl given, the bounce). The lowest loft that gets nearest the height is taken (a flatter shot looks
 * better and is the same ball); a height the shot cannot reach gives the nearest it can.
 */
export function loftFor(h: number, dist: number, z: number, curl = 0): number {
  let best = 0;
  let bestErr = Infinity;
  const consider = (vz: number) => {
    const zz = heightAt(h, vz, dist, curl);
    if (Number.isNaN(zz)) return;
    const e = Math.abs(zz - z);
    if (e < bestErr - 1e-9) {
      bestErr = e;
      best = vz;
    }
  };
  for (let vz = 0; vz <= AIM.maxLoft + 1e-9; vz += AIM.loftStep) consider(vz);
  // refine in the cell around the best
  const from = Math.max(0, best - AIM.loftStep);
  const to = best + AIM.loftStep;
  const fine = AIM.loftStep / 5;
  for (let vz = from; vz <= to + 1e-9; vz += fine) consider(vz);
  return best;
}

/** The shot a mark and a power make. */
export interface AimedShot {
  /** The unit direction the ball leaves along (the aim error already in it). */
  dx: number;
  dy: number;
  /** The vertical launch speed (m/s) and the curl (sidespin, rad/s). */
  vz: number;
  curl: number;
  /** Where he aimed (the mark, in the world) and the error that was added: sideways (rad) and in height (m). */
  targetY: number;
  targetZ: number;
  errYaw: number;
  errZ: number;
}

/** The spread (radians) of the aim error of a standing, unpressed shooter at this power and range: the shared model times `AIM.stillFactor`. */
export function aimSigma(rating: number, power: number, range: number, stamina = 1): number {
  return AIM.stillFactor * errorSigma({ kind: 'shoot', rating, bodyAngle: 0, power, pressure: 99, weak: 0, sprint: 0, stamina, range });
}

/**
 * The shot from `body` at the goal on the line x = `goalX`, aimed at (`targetY`, `targetZ`) with `power` (0..1), the error drawn from
 * `rng` (two draws for the side, two for the height) with spread `sigma` (radians; 0 for none, which draws nothing). `curl` is passed through.
 */
export function planAimedShot(body: Body, goalX: number, targetY: number, targetZ: number, power: number, sigma: number, rng: Rng | null, curl: number): AimedShot {
  const a = aimFrom(body, 'shoot', goalX, targetY);
  let errYaw = 0;
  let errZ = 0;
  if (sigma > 0 && rng) {
    errYaw = sampleError(rng, sigma);
    // the height error: the same spread over the distance, a little tighter (the foot is more exact up and down)
    errZ = sampleError(rng, sigma) * Math.abs(goalX - a.ox) * 0.7;
  }
  const d = rotate(a.dx, a.dy, errYaw);
  const h = launchSpeeds('shoot', power, body.shotMax).h;
  const dist = Math.abs(goalX - a.ox) / Math.max(1e-6, Math.abs(d.x));
  const vz = loftFor(h, dist, clamp(targetZ + errZ, SIM.ball.radius, AIM_Z_MAX + 1), curl);
  return { dx: d.x, dy: d.y, vz, curl, targetY, targetZ, errYaw, errZ };
}

/** What a drawing needs to show the aim: where the mark is (the world's y across the goal line, and the height), and whether it is being moved by a phone's tilt. */
export interface AimSnapshot {
  kind: 'penalty' | 'freeKick';
  taker: number;
  /** The goal being attacked: the sign of x. */
  goalSide: -1 | 1;
  /** -1 (his left) to 1 (his right) and the world y of it at the goal line. */
  lateral: number;
  y: number;
  z: number;
  /** The phone's tilt is moving it (false: the stick or a computer taker). */
  tilt: boolean;
  /** The curl a release now would give (rad/s, as `curlForTwist`), and the power the held Shoot has so far (0..1). */
  curl: number;
  power: number;
}

/** The aim mark of one penalty or free kick. */
export class AimState {
  /** -1..1 (his right is positive) and the height (m). */
  lateral = 0;
  z: number = AIM.zStart;
  /** The phone's tilt moved it on the last update. */
  usingTilt = false;
  /** The twist speeds of the last `AIM.twist.window` seconds (deg/s), newest last. */
  private readonly twists: number[] = [];
  private readonly twistSteps = Math.max(1, Math.round(AIM.twist.window / SIM.dt));

  constructor(
    readonly kind: 'penalty' | 'freeKick',
    readonly taker: number,
    /** The goal he attacks: the sign of x. */
    readonly goalSide: -1 | 1,
  ) {}

  /** The world's y of the mark at the goal line: his right is -y when he faces +x. */
  get y(): number {
    return -this.goalSide * this.lateral * AIM_HALF_WIDTH;
  }

  /** Puts the mark where a computer taker wants it (no smoothing). */
  set(lateral: number, z: number): void {
    this.lateral = clamp(lateral, -1, 1);
    this.z = clamp(z, AIM.zMin, AIM_Z_MAX);
  }

  /** The mark for a world y across the goal line. */
  lateralOfY(y: number): number {
    return clamp((-this.goalSide * y) / AIM_HALF_WIDTH, -1, 1);
  }

  /** One step. `input` is the person's controller (stick, and the phone's tilt when it has one); `dt` the step in seconds. */
  update(input: SimInput, dt: number): void {
    const t = input.aim;
    this.twists.push(t ? t.twist : 0);
    if (this.twists.length > this.twistSteps) this.twists.shift();
    if (t) {
      this.usingTilt = true;
      const target = markForTilt(t.x, t.y);
      const a = 1 - Math.exp(-dt / AIM.smoothSeconds);
      this.lateral += (target.lateral - this.lateral) * a;
      this.z += (target.z - this.z) * a;
    } else {
      this.usingTilt = false;
      this.lateral = clamp(this.lateral + ((input.x * AIM.stickLateral) / AIM_HALF_WIDTH) * dt, -1, 1);
      this.z = clamp(this.z + input.y * AIM.stickHeight * dt, AIM.zMin, AIM_Z_MAX);
    }
  }

  /** The twist (deg/s, positive to the right) of the last `AIM.twist.window` seconds that turned fastest, signed; 0 when there was none. */
  peakTwist(): number {
    let best = 0;
    for (const v of this.twists) if (Math.abs(v) > Math.abs(best)) best = v;
    return best;
  }

  /** The curl a release now would add (rad/s). */
  curl(): number {
    return curlForTwist(this.peakTwist());
  }

  snapshot(power: number): AimSnapshot {
    return { kind: this.kind, taker: this.taker, goalSide: this.goalSide, lateral: this.lateral, y: this.y, z: this.z, tilt: this.usingTilt, curl: this.curl(), power };
  }
}
