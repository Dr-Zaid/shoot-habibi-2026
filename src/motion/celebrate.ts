/**
 * Celebrations and life between actions (Milestone 2, step 6): the tuning and the key poses. Plain TypeScript: no
 * three.js, no browser APIs, no allocation per step. The solver (src/motion/locomotion.ts) steps them.
 *
 * Two celebrations, both generic football gestures made from a few key poses blended smoothly:
 * - arms wide: he runs on with both arms spread out to the sides like wings, chest up, head up. The legs keep the
 *   normal gait, so the feet stay planted and the stride adds up to the speed; only the upper body is blended over it.
 * - the jump and fist pump: he slows to a stop, crouches, jumps (both feet leave the ground, the pelvis follows gravity
 *   in the air), one fist punches up at the top, he lands with bent knees and settles into the stand.
 * Between actions: the head (and a little of the chest) turns towards a look target, and a standing player who calls for
 * the ball raises one arm and points, then lowers it.
 */
import { DEG } from './math';

/** Which celebration (0: none). */
export const CELEB = { none: 0, armsWide: 1, jump: 2 } as const;
export type CelebrationKind = (typeof CELEB)[keyof typeof CELEB];

/** The jump's phases (0: not jumping). `wait` is the stop before the crouch: the gait runs as usual. */
export const JUMP_PHASE = { none: 0, wait: 1, crouch: 2, extend: 3, flight: 4, land: 5, rise: 6 } as const;

export const CELEBRATE = {
  // ---- arms wide
  /** Default time the arms stay out, after the ramp in (s). */
  armsSeconds: 3.5,
  armsIn: 0.3,
  armsOut: 0.45,
  /** Arm raised from hanging (rad, 90 degrees is level), swept back, elbow bend, and a small flap with the stride. */
  armsRoll: 88 * DEG,
  armsBack: 10 * DEG,
  armsElbow: 12 * DEG,
  armsFlap: 5 * DEG,
  /** Chest up and head up: extra pitch (rad, negative is back / up). */
  armsChest: -9 * DEG,
  armsSpine: -4 * DEG,
  armsHead: -9 * DEG,

  // ---- the jump (steps at 60 Hz; distances for a 1.80 m player where marked, scaled by height)
  crouchSteps: 20,
  extendSteps: 12,
  landSteps: 10,
  riseSteps: 28,
  /** How far the pelvis drops in the crouch (m, scaled) and how far the hips sit back at the bottom (m, scaled). */
  crouchDepth: 0.2,
  hipBack: 0.07,
  /** How high the pelvis rises in the air from the take-off (m): its apex above the take-off height. */
  rise: 0.31,
  /** Foot pitch at take-off (heel up, round the ball of the foot) and at landing (rad, positive is toe down). */
  takeoffPitch: 26 * DEG,
  landPitch: 12 * DEG,
  /** Leg reach as a share of thigh + shin at take-off and landing (the knee a little bent), and tucked at the top. */
  reachTakeoff: 0.97,
  reachLand: 0.975,
  /** The ankles trail behind the hips by this much at the top of the jump (m, scaled). */
  tuckBack: 0.1,
  /** Most steps he waits for the settle before the crouch. */
  settleWait: 0.15,
  /** A jump aborts (while still on the ground) when the simulation moves him faster than this (m/s). */
  abortSpeed: 1,
  /** After a jump is given up in the air or on landing, the pelvis comes down no faster than this (m/s, scaled) for this many steps. */
  catchDrop: 1,
  catchSteps: 14,

  // ---- calling for the ball
  /** He must have stood still this long (s) with the flag set before he points. */
  pointAfter: 1.5,
  pointRaise: 0.45,
  pointHold: 1.3,
  pointLower: 0.45,
  /** Pause between two points while he keeps calling (s). */
  pointGap: 2,
  /** The arm points this far above level (rad) and its elbow bend while it points. */
  pointElevation: 28 * DEG,
  pointElbow: 10 * DEG,
  pointElbowRaise: 50 * DEG,
  /** The most the arm swings to the side of straight ahead (rad), and how fast it follows the ball (rad/s). */
  pointBearingMax: 70 * DEG,
  pointFollow: 4,
  /** The chest turns this share of the bearing towards the one he points at. */
  pointChest: 0.25,
};

/**
 * The jump's key poses as curves over one timeline `tau`: crouch 0..1, extend 1..2, flight 2..4 (apex at 3), land 4..5,
 * rise 5..6. Values are degrees. Arm pitch is positive going back, negative forward and up (-180 is straight up).
 */
export const JT = [0, 1, 2, 2.7, 3, 3.5, 4, 5, 6] as const;
/** The fist arm (the right): back in the crouch, swung up past the head, punching up at the top, then down. */
export const JT_FIST_PITCH = [0, 45, -70, -166, -172, -160, -85, -25, 0] as const;
export const JT_FIST_ELBOW = [8, 25, 100, 8, 6, 14, 55, 45, 8] as const;
export const JT_FIST_ROLL = [9, 12, 14, 12, 12, 14, 16, 12, 9] as const;
/** The other arm: swung back, forward for the lift, then out to the side for balance. */
export const JT_FREE_PITCH = [0, 45, -40, -20, -15, -8, 0, 0, 0] as const;
export const JT_FREE_ELBOW = [8, 25, 75, 70, 65, 50, 35, 25, 8] as const;
export const JT_FREE_ROLL = [9, 12, 45, 62, 62, 50, 25, 12, 9] as const;
/** Pelvis pitch (forward is positive), then extra pitch of the spine, the chest and the head. */
export const JT_PELVIS = [0, 12, -2, -4, -4, -2, 5, 13, 0] as const;
export const JT_SPINE = [0, 10, -3, -6, -6, -4, 4, 10, 0] as const;
export const JT_CHEST = [0, 8, -3, -8, -8, -5, 3, 8, 0] as const;
export const JT_HEAD = [0, 4, -6, -12, -14, -10, -3, 3, 0] as const;
/** Foot pitch in the air by share of the flight (0..1): from take-off, toes pointed at the top, to landing. */
export const FLIGHT_S = [0, 0.45, 1] as const;
export const FLIGHT_PITCH = [26, 50, 12] as const;
/** Leg reach in the air by share of the flight: from the take-off's, tucked, to the landing's. */
export const FLIGHT_REACH_S = [0, 0.2, 0.5, 0.8, 1] as const;
export const FLIGHT_REACH = [0.97, 0.9, 0.8, 0.9, 0.975] as const;

/** Cubic Hermite through p0 (slope m0 per unit s) and p1 (slope m1), at s in 0..1; slopes are for the whole span. */
export function hermite(p0: number, m0: number, p1: number, m1: number, s: number): number {
  const s2 = s * s;
  const s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * p0 + (s3 - 2 * s2 + s) * m0 + (-2 * s3 + 3 * s2) * p1 + (s3 - s2) * m1;
}
