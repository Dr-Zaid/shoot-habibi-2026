/**
 * The kick (Milestone 2, step 4): what the movement solver reads about a kick, where on the foot it meets the ball, its
 * tuning, and the small curve helpers the swing uses. Plain TypeScript: no three.js, no browser APIs, no allocation per
 * step. The swing itself is stepped inside the Locomotion solver (src/motion/locomotion.ts), which owns the feet.
 *
 * Timing comes from the simulation (src/sim/world.ts, "The kick timing" in the plan): the backswing starts when the
 * button is pressed (if he is standing with the ball), the ball leaves a fixed number of steps after it is let go, and
 * the swing is timed so the striking surface is on the ball's centre at exactly that step.
 */
import { DEG, rotateVec } from './math';
import { J, type Skeleton } from './skeleton';
import type { FkOutput } from './fk';

/** 0: side-foot (pass, through ball). 1: instep (shot, long ball). */
export type KickStyle = 0 | 1;
export const SIDE_FOOT: KickStyle = 0;
export const INSTEP: KickStyle = 1;

/**
 * What the solver reads about the ball and the kick each step (read-only copies of the simulation's state).
 * Feet are 0 = left, 1 = right.
 */
export interface KickView {
  /**
   * How a shot is finished (Round 7): 'chip' (a stab under the ball, the body leaning back), 'finesse' (curled, the body open,
   * the leg wrapping round the ball) or 'plain'. Set with `setFinish`; left out it is 'plain'.
   */
  finish?: 'chip' | 'finesse' | 'plain';
  /** A finesse's curl: +1 the ball bends to his left, -1 to his right. Its foot's inside sends it its own way, the outside the other. */
  curl?: number;
  /** The ball is his (or loose within his kicking reach): a held kick button shows the backswing. */
  canKick: boolean;
  /** His strong foot. */
  strongFoot: number;
  /** A kick button held: its style and its charge (0..1, held time over the time to full power). 0 when none. */
  chargeStyle: KickStyle;
  charge: number;
  /** Seconds that button has been held. */
  chargeTime: number;
  /** A kick waiting for contact (the button has been let go). */
  pending: boolean;
  style: KickStyle;
  foot: number;
  /** Steps until the ball leaves (it leaves on the step this would reach 0), and the whole delay in steps. */
  stepsLeft: number;
  steps: number;
  dirX: number;
  dirY: number;
  power: number;
  /** Seconds the button was held. */
  hold: number;
  /** The ball's centre at contact, as the simulation predicts it (exact on the last step). */
  spotX: number;
  spotY: number;
  /** Where the kick spot sits from the kicker (m): ahead along the kick, and to the kicking foot's side. */
  spotAhead: number;
  spotSide: number;
  /** The ball left his foot on this step, from this spot. */
  released: boolean;
  releaseX: number;
  releaseY: number;
  releaseZ: number;
  /** The ball now. */
  ballX: number;
  ballY: number;
  ballZ: number;
  ballRadius: number;
}

export function makeKickView(): KickView {
  return {
    canKick: false,
    strongFoot: 1,
    chargeStyle: INSTEP,
    charge: 0,
    chargeTime: 0,
    pending: false,
    style: INSTEP,
    foot: 1,
    stepsLeft: 0,
    steps: 0,
    dirX: 1,
    dirY: 0,
    power: 0,
    hold: 0,
    spotX: 0,
    spotY: 0,
    spotAhead: 0.45,
    spotSide: 0.16,
    released: false,
    releaseX: 0,
    releaseY: 0,
    releaseZ: 0,
    ballX: 0,
    ballY: 0,
    ballZ: 0.11,
    ballRadius: 0.11,
  };
}

/**
 * The finish of a kick from the simulation's shot style ('chip', 'finesse', the practice page's 'curl' drawn as a finesse) and
 * curl sign (0: the natural way of the kicking foot), and the striking surface that goes with it: a finesse curled the way the
 * inside of the foot sends it (a right foot: to the left) is struck with the side of the foot, one curled the other way with the
 * outside of the instep (`foot`: the kicking foot, or while the button is held his strong foot; `style` and `chargeStyle` are set
 * first from the kind of kick). Shared by the game's feed and the review traces, so both draw the same kick.
 */
export function setFinish(v: KickView, shot: boolean, style: string, curl: number, foot: number): void {
  v.finish = !shot ? 'plain' : style === 'chip' ? 'chip' : style === 'finesse' || style === 'curl' ? 'finesse' : 'plain';
  const inside = foot === 1 ? 1 : -1;
  v.curl = curl > 0 ? 1 : curl < 0 ? -1 : inside;
  if (v.finish === 'finesse' && v.curl === inside) v.style = v.chargeStyle = SIDE_FOOT;
}

/**
 * The kick contact point (plan, "Definitions the tests use"): the centre of the striking surface, in the foot's own
 * frame (x towards the toe, y to his left, z up), from the ankle joint.
 * - Instep (shot): the top of the foot half-way between ankle and toe: the mid-point of the ankle and toe joints.
 * - Side-foot (pass): the inside of the foot below the ankle: straight below the ankle by half the ankle height,
 *   and in towards the other foot by 2 percent of his height (the side of the foot).
 */
export function contactOffset(skel: Skeleton, style: KickStyle, foot: number, out: Float64Array): void {
  const o = skel.offset;
  const toeX = o[J.toeL * 3]!;
  const toeZ = o[J.toeL * 3 + 2]!;
  if (style === INSTEP) {
    out[0] = toeX / 2;
    out[1] = 0;
    out[2] = toeZ / 2;
  } else {
    // the inside of the left foot is its right (-y), of the right foot its left (+y)
    out[0] = 0;
    out[1] = (foot === 0 ? -1 : 1) * 0.02 * skel.height;
    out[2] = toeZ / 2;
  }
}

const OFF = new Float64Array(3);
/** World position of the contact point of `foot` (0 left, 1 right) for this style, from a solved pose. */
export function kickContactPoint(skel: Skeleton, fk: FkOutput, foot: number, style: KickStyle, out: Float64Array, oo = 0): void {
  contactOffset(skel, style, foot, OFF);
  const a = foot === 0 ? J.ankleL : J.ankleR;
  rotateVec(out, oo, fk.rot, a * 4, OFF[0]!, OFF[1]!, OFF[2]!);
  out[oo] = out[oo]! + fk.pos[a * 3]!;
  out[oo + 1] = out[oo + 1]! + fk.pos[a * 3 + 1]!;
  out[oo + 2] = out[oo + 2]! + fk.pos[a * 3 + 2]!;
}

/**
 * Tuning. Distances are for a 1.80 m player and scale with height. Rows marked Checked come from docs/research.md 9.5;
 * the rest are starting values tuned by eye.
 */
export const KICK = {
  /** The plant foot lands this far beside the ball and this far behind it (m). Checked (Scurr and Hall: 32.7, 9.7). */
  plantBeside: 0.33,
  plantBehind: 0.1,
  /** At contact the pelvis is this far behind the ball along the kick, and this far towards the plant foot (m). */
  pelvisBehind: 0.45,
  pelvisSide: 0.17,
  /** Pelvis height at contact, as a share of standing: the supporting knee bent (Checked: 135 degrees included). */
  pelvisContact: [0.9, 1.0] as readonly number[],
  /** Kicking knee bend at impact (Checked for the instep: 156 degrees included, 24 short of straight); the side-foot
   * pass, a shorter swing, a little more bent. The pelvis is placed for it, moving at most `pelvisShiftMax` (m). */
  kneeContact: [46 * DEG, 24 * DEG] as readonly number[],
  pelvisShiftMax: 0.25,
  /** ... but never so far back that the plant leg crouches him below this share of his standing pelvis height. */
  pelvisMin: [0.86, 0.88] as readonly number[],
  /** Pelvis turned into the kick at contact (kicking hip forward) and away from it at the top of a full backswing. */
  hipForward: [14 * DEG, 24 * DEG] as readonly number[],
  hipBack: 10 * DEG,
  /** The pelvis turns towards the kick by at most this much from his run (a wide kick is reached by the leg). */
  pelvisTurnMax: 65 * DEG,
  /** Pelvic forward tilt at contact (Checked: about 7 degrees), and the kicking hip raised by a side tilt. */
  pelvisTilt: 7 * DEG,
  pelvisRoll: [18 * DEG, 22 * DEG] as readonly number[],
  /** Foot speed at contact relative to his body (m/s, along the kick) and its upward part (m/s). */
  footSpeed: [5, 7] as readonly number[],
  footUp: [0.2, 1.0] as readonly number[],
  /** Ankle at contact (local, from the shin): pointed for the instep, held firm for the side-foot. */
  plantarContact: [-4 * DEG, 52 * DEG] as readonly number[],
  /** Side-foot: the foot turned out so the inside faces the kick, and the knee turned out with it (rad). */
  twistSide: 60 * DEG,
  poleOut: [40 * DEG, 6 * DEG] as readonly number[],
  /**
   * The shot's down-swing in two parts (Checked order: thigh, then shank, then foot): the striking point first comes
   * forward to this far behind the kicking hip and this high (m), moving on at `viaSpeed` (m/s along the kick) and
   * dropping at `viaDrop` (m/s), `whipSteps` before contact; then the shank whips it to the ball. Used when the foot
   * starts more than `viaFrom` (m) behind him.
   */
  whipSteps: 3,
  viaBack: 0.14,
  viaUp: 0.34,
  viaSpeed: 4,
  viaDrop: 1,
  viaFrom: 0.05,
  /** How high the foot lifts on the way to the ball when the swing starts low (m). */
  swingLift: [0.07, 0.11] as readonly number[],
  /**
   * Follow-through: at its top the striking point is this far ahead of him along the kick and this high (m), reached
   * this many steps after contact. Inside the leg's reach: the instep swings up nearly straight, the side-foot low.
   */
  followAhead: [0.45, 0.66] as readonly number[],
  followUp: [0.24, 0.4] as readonly number[],
  followSteps: [6, 7] as readonly number[],
  /** Shot: the striking point's height at the top of the follow-through, as a share of his standing hip height, at
   * the least and at full power; and how far the leg stretches to put it there (share of thigh + shin). */
  followHighLow: 0.5,
  followHigh: 0.97,
  followReach: 0.93,
  /** Standing, the follow-through carries his pelvis this share of the way over the plant foot. */
  followOver: 0.6,
  followOverSteps: 10,
  /** At contact the pelvis is at most this far behind the plant foot along the kick (m), so the trunk's lean puts his
   * chest over it (the side-foot: no limit). */
  overBack: [1, 0.16] as readonly number[],
  /** The top of the follow-through comes at most this share of the way from contact to landing. */
  topShare: 0.45,
  /** The ankle on the way up after the strike (local plantar flexion), and how many steps before the top the foot
   * starts to turn towards its landing. */
  plantarFollow: 12 * DEG,
  landBlendEarly: 2,
  /** Steps from the top of the follow-through to landing: standing, and at full running speed; at least `landMin`. */
  landStand: 16,
  landRun: 6,
  landMin: 4,
  /** The kicking foot comes down moving on at this share of his speed (the gait's running feet land the same way). */
  landCarry: 0.85,
  /** After contact at a jog, the gait clock runs this much quicker until the kicking foot lands (less as he runs faster,
   * not at all at a full sprint, whose stride is short in time already); a shot less, its leg has a high
   * follow-through to come down from. */
  afterClock: [1.6, 1.3] as readonly number[],
  /** How far the legs may stretch in the plan (share of thigh + shin): the plant leg, and the kicking leg at contact. */
  plantReach: 0.93,
  kickReach: 0.97,
  /** ... and the kicking leg as it lands after the follow-through. */
  landReach: 0.95,
  /** Backswing while the button is held (standing): how far back and how high the striking point goes at full charge. */
  backReach: [0.24, 0.38] as readonly number[],
  backLift: [0.2, 0.34] as readonly number[],
  /** Ankle in the backswing (local): the foot relaxes towards pointed for the instep, turns out for the side-foot. */
  plantarBack: [0, 30 * DEG] as readonly number[],
  /** Natural frequency (rad/s) of the springs that follow the backswing while the button is held. */
  chargeFreq: 11,
  /** A standing kick steps the plant foot to its spot first: this many steps, this high (m). */
  plantStepSteps: 14,
  plantStepLift: 0.06,
  /** Standing: a plant foot further than this from its spot (m) steps there first. */
  replantTol: 0.12,
  /** Released while running: a planted plant foot further than this from its spot (m) skips there, if there is time. */
  plantKeep: 0.2,
  /** Fastest a stepping foot moves against his body (m per 60 Hz step): what limits how far a late plant can go. */
  footRelSpeed: 0.12,
  /** Fewest steps a foot needs to step from one spot to another. */
  minStepSteps: 4,
  /** The pole (knee direction) of the kicking leg turns from the gait's to the kick's over this many steps. */
  poleSteps: 5,
  /** Steps over which the upper body moves into the kick pose, and back out after it. */
  overlayIn: 10,
  overlayOut: 14,
  /** Steps over which the pelvis's turn and tilt hand back to the gait after the kick. */
  exitBlend: 10,
  /** Trunk at contact (rad): leaning back for the instep, over the ball for the side-foot. */
  trunkPitch: [5 * DEG, 38 * DEG] as readonly number[],
  /** A shot's trunk lean at the top of the follow-through (it comes up from its lean over the ball). */
  trunkFollow: 6 * DEG,
  /** Share of that lean taken low in the back (the spine joint), the rest at the chest. */
  trunkLow: [0.5, 0.75] as readonly number[],
  /** Arms out for balance (rad): out to the side, the arm opposite the kicking leg forward, the other back; elbows bent. */
  armOut: 48 * DEG,
  armForward: 38 * DEG,
  armBack: 22 * DEG,
  armElbow: 32 * DEG,
  /** A planted foot peels (heel up round the ball of the foot) over this many steps before it lifts, to this pitch. */
  peelSteps: 4,
  peelPitch: 38 * DEG,
  /** A hard shot (power above `hopPower`) from slow play ends in a small hop on the plant foot: forward (m), lift (m). */
  hopPower: 0.6,
  hopForward: 0.12,
  hopLift: 0.05,
  hopFrom: 3,
  hopSteps: 9,
  /**
   * The running wind-up: while a shot is held at a run, the kicking foot's swing is pushed back (m) and up (m) at its
   * height, so the thigh stays back and the heel high (fully after `cockTime` s of holding).
   */
  cockBack: 0.16,
  cockUp: 0.2,
  cockTime: 0.25,
  /** Kick mode starts on the press only when he is this slow (m/s); faster, on the release. */
  chargeMaxSpeed: 0.6,
};

/**
 * One step along the cubic that runs from (p, v) now to (p1, v1) in `k` more steps (k >= 1), for 3 numbers at `o`.
 * Re-run every step with the same target it traces the same cubic, and on the last step it lands exactly on (p1, v1).
 */
export function hermiteStep3(
  p: Float64Array, v: Float64Array, o: number,
  p1x: number, p1y: number, p1z: number,
  v1x: number, v1y: number, v1z: number,
  k: number, dt: number,
): void {
  if (k <= 1) {
    p[o] = p1x;
    p[o + 1] = p1y;
    p[o + 2] = p1z;
    v[o] = v1x;
    v[o + 1] = v1y;
    v[o + 2] = v1z;
    return;
  }
  const T = k * dt;
  const s = 1 / k;
  const s2 = s * s;
  const s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1;
  const h10 = s3 - 2 * s2 + s;
  const h01 = -2 * s3 + 3 * s2;
  const h11 = s3 - s2;
  const d00 = (6 * s2 - 6 * s) / T;
  const d10 = 3 * s2 - 4 * s + 1;
  const d01 = (-6 * s2 + 6 * s) / T;
  const d11 = 3 * s2 - 2 * s;
  const px = p[o]!, py = p[o + 1]!, pz = p[o + 2]!;
  const vx = v[o]!, vy = v[o + 1]!, vz = v[o + 2]!;
  p[o] = h00 * px + h10 * T * vx + h01 * p1x + h11 * T * v1x;
  p[o + 1] = h00 * py + h10 * T * vy + h01 * p1y + h11 * T * v1y;
  p[o + 2] = h00 * pz + h10 * T * vz + h01 * p1z + h11 * T * v1z;
  v[o] = d00 * px + d10 * vx + d01 * p1x + d11 * v1x;
  v[o + 1] = d00 * py + d10 * vy + d01 * p1y + d11 * v1y;
  v[o + 2] = d00 * pz + d10 * vz + d01 * p1z + d11 * v1z;
}

/** The same for one number: returns the new value and writes the new rate into vel[vo]. */
export function hermiteStep1(p: number, vel: Float64Array, vo: number, p1: number, v1: number, k: number, dt: number): number {
  if (k <= 1) {
    vel[vo] = v1;
    return p1;
  }
  const T = k * dt;
  const s = 1 / k;
  const s2 = s * s;
  const s3 = s2 * s;
  const v = vel[vo]!;
  vel[vo] = ((6 * s2 - 6 * s) / T) * p + (3 * s2 - 4 * s + 1) * v + ((-6 * s2 + 6 * s) / T) * p1 + (3 * s2 - 2 * s) * v1;
  return (2 * s3 - 3 * s2 + 1) * p + (s3 - 2 * s2 + s) * T * v + (-2 * s3 + 3 * s2) * p1 + (s3 - s2) * T * v1;
}

/** A critically damped spring step towards `target` at natural frequency w: returns the new value, updates vel[vo]. */
export function springStep(p: number, vel: Float64Array, vo: number, target: number, w: number, dt: number): number {
  const v = vel[vo]! + (w * w * (target - p) - 2 * w * vel[vo]!) * dt;
  vel[vo] = v;
  return p + v * dt;
}
