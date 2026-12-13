/**
 * Locomotion: walk, jog, sprint, start, stop, turn and stand for one player, driven by the simulation.
 * Plain TypeScript: no three.js, no browser APIs, no clock, no randomness. Stepped at the fixed 60 Hz; the same input
 * gives the same poses. Nothing is allocated per step.
 *
 * Each step it reads the sim player's position, heading and speed, and writes a Pose plus a contact flag per foot.
 * - A gait clock driven by distance: phase += distance / (2 x step length), so the feet always add up to the speed.
 * - Each foot is either planted or swinging towards a landing spot that is re-predicted every step from where the
 *   pelvis will be when the foot lands. A planted foot is locked at the ankle from heel strike to heel-off, and at the
 *   ball of the foot from heel-off to toe-off (running lands on the forefoot, so the ball is locked from landing).
 *   From heel-off the heel rises fully round the locked ball, the ankle rising and moving forward as a real foot's does
 *   (`heelUp` says when; the slip bar measures the ankle before it and the ball of the foot throughout).
 * - Legs by two-bone IK with a knee pole and a soft clamp; the pelvis height is lowered when a planted foot would
 *   otherwise be out of reach, so a planted foot never slides.
 * - Pelvis bob, turn and side tilt, the chest turning against the pelvis, arms swinging against the legs. At a sprint
 *   the swing leg follows thigh and knee curves (high knee in front, heel high behind) and the arms swing wider.
 * - Lean (step 3): the whole body tilts about the feet by tan(angle) = acceleration / 9.81, forward when speeding up,
 *   back when braking, towards the centre of a turn; capped (25 degrees over a stride, 30 at any step, as shown), eased
 *   by a spring. The tilt is made by
 *   placing the feet: they land behind the pelvis when speeding up, ahead of it when braking, outside it in a turn.
 * - Starting: quick short first steps and a forward lean that fades towards upright at speed. Stopping: braking steps
 *   that land ahead, the body lowering; when the simulation says he has stopped, any foot in the air finishes its step
 *   to a standing spot (time-driven), and a foot left far from its spot takes one settling step.
 * - Standing: the weight over the feet, a slow shift from foot to foot, small breathing, the head turned towards a
 *   point the caller sets (the ball, later).
 * - The kick (step 4, tuning in kick.ts): from the press (standing: a set-up step and a backswing scaled by the hold)
 *   or the release (running), the kick owns the feet and the pelvis. The plant foot goes beside the ball, the kicking
 *   foot's striking point is driven along a curve that meets the ball's centre on the simulation's contact step, the
 *   pelvis turns into the kick and the arms go out. After contact at a run the gait takes the plant foot back and the
 *   kicking foot lands when the gait clock says; standing, both feet settle. A cancelled kick swings on in the air.
 * - In a match (Milestone 3; the movement guard, tests/motion/match-guard.test.ts, runs whole matches): the simulation moves
 *   players in jolts the scripted traces never had (a collision cuts the speed in one step, a computer player turns 13
 *   degrees in a step and back on the next, a kick starts mid-turn and the simulation turns him away straight after it).
 *   So the gait's shape is built from eased numbers (its clock stays the simulation's), the pelvis turns at most `rootStep` a
 *   step, a foot in the air is carried round with a quick turn, turns at most `footYawStep` a step and stays within reach,
 *   the kick's knee, landing and exit are continuous, and a planted foot that cannot be reached lifts. Last, a leg off the
 *   ground (and the pelvis over a planted leg) turns no faster than `freeLegStep`; the feet are then where they are drawn.
 *   None of this changes the Milestone 2 traces beyond small amounts inside their bars.
 *
 * Why the two bars hold for any input (Milestone 4). The bars: no joint (every local rotation, and the root's) turns more
 * than 25 degrees between two steps, and no planted foot's weight-carrying point (the ankle while the heel is down, the ball
 * of the foot throughout) moves 3 cm or more while it is planted. Whatever (x, y, heading, speed), kick, dribble, look and
 * celebration calls the caller makes, and whatever the stages before do with them, every step ends with the last stage:
 *  1. Turns (`boundTurns`, before the pose is finished): the root's rotation and every joint's local rotation are turned
 *     back, the short way round, to at most `freeLegStep` (24.95 degrees) from the same rotation as drawn on the step before;
 *     one that is not finite keeps the one before. Each drawn rotation is therefore within 24.95 degrees of the last, for
 *     every joint, on every step but the first after a `reset` (a cut: there is no step before it to compare with).
 *  2. Slips (`boundSlips`, after the pose is finished): for each planted foot the box round every drawn position of its
 *     ball of the foot, and of its ankle on the steps its heel is down, since it came down, is kept; the step the box would
 *     reach `slipLift` (2.95 cm) across, the foot stops being planted (it is lifted where it is drawn). Any two positions of a
 *     planted foot's weight-carrying point are inside one box, so no measure of its slip, from whatever step it starts, can
 *     reach 2.95 cm. This stage changes only the feet's flags and state, never the pose, so it cannot undo the first.
 * Neither stage depends on what the input was, so the bound holds for any input. (So does a third: after the planted legs'
 * limits, the pelvis is pulled back to `pelvisLeash` from the player if it is further, before the legs are solved; what that
 * does to the legs is then inside the two stages above.) The stages before the last are there so that
 * it almost never has to act (`boundTurned`, `boundLifted` count it): in ten whole matches it acted once, and it never acts
 * on the Milestone 2 traces (their pose is bit-identical with or without it). What keeps it idle, each found by the movement
 * guards (tests/motion/match-guard*.test.ts, stress-guard.test.ts):
 *  - the Milestone 3 limits above, and `holdPlanted`: where a planted foot's own target jumps (a foot the kick held in the
 *    air put on the grass by the gait), the pelvis and the planted legs go together from the legs as last drawn, the share
 *    that keeps every planted joint within `freeLegStep`; the pelvis's drop for a planted foot's reach is judged with it;
 *  - `reset` is a clean cut: the caller's kick and dribble are not read while he is stood there, nothing of a kick carries
 *    over, and the history is the standing pose twice (a kick used to start inside the reset from the stale history and fly
 *    the pelvis across the pitch: the half-time placement);
 *  - the head's turn from the chest is capped at `headMax` before it is split between neck and head (a half-turn taken of a
 *    turn passing 180 degrees flips round);
 *  - the gait clock moves at most `clockStep` of a stride a step (a collision pushing a standing player a quarter stride
 *    lifted and landed a foot in one step);
 *  - a foot is left behind the way he goes when that is well off where he faces (slides, feints), so it lifts;
 *  - the kick's pelvis stays within `kickPelvisMax` of the player (a second kick in the follow-through of the first, or a
 *    wind-up started as he was pushed, flew it a metre off).
 */
import {
  DEG,
  quatCopy,
  quatConjugate,
  quatFromAxisAngle,
  quatFromYawPitchRoll,
  quatAngleBetween,
  quatMul,
  quatSetIdentity,
  quatSqrt,
  rotateVec,
} from './math';
import { J, makePose, type Pose, type Skeleton } from './skeleton';
import { forwardKinematics, makeFkOutput, type FkOutput } from './fk';
import { makeIkResult, solveTwoBone } from './ik';
import { CLOCK, GAIT, dutyFactor, dutyScale, gaitBlend, startDutyFactor, startStepRate, stepRate } from './gait';
import { DRIBBLE, type DribbleView } from './dribble';
import { ActionBody, type ActionView } from './action';
import { AirBody, type AirView } from './air';
import { INSTEP, KICK, SIDE_FOOT, contactOffset, hermiteStep1, hermiteStep3, springStep, type KickStyle, type KickView } from './kick';
import {
  CELEB,
  CELEBRATE,
  FLIGHT_PITCH,
  FLIGHT_REACH,
  FLIGHT_REACH_S,
  FLIGHT_S,
  JT,
  JT_CHEST,
  JT_FIST_ELBOW,
  JT_FIST_PITCH,
  JT_FIST_ROLL,
  JT_FREE_ELBOW,
  JT_FREE_PITCH,
  JT_FREE_ROLL,
  JT_HEAD,
  JT_PELVIS,
  JT_SPINE,
  JUMP_PHASE,
  hermite,
  type CelebrationKind,
} from './celebrate';

/** Fastest the pelvis comes down while he kicks (m/s at 1.80 m), step 7a. */
const FALL_MAX = 0.9;

/** Tuning. Distances are for a 1.80 m player and scale with height. Everything here is tuned by eye unless noted. */
export const LOCO = {
  dt: CLOCK.dt,
  /**
   * Feet land this far either side of the line of travel (m, foot midline): research 9.9. Walking: half of the preferred
   * step width 0.13 L (Donelan, Kram and Kuo 2001, Checked), with L taken as the hip joint height 0.53 H: 0.062 at
   * 1.80 m. Running is narrower (Arellano and Kram 2011: preferred width between 0 and 15 % of leg length, Checked in
   * the abstract; "near zero" from search summaries); 0.045 (a step width of 0.09 m, 0.094 L) is our pick inside that
   * range, wide enough that the swinging boot passes the standing calf.
   */
  footHalfWidthWalk: 0.062,
  footHalfWidthRun: 0.045,
  /** Toes turned out a little (rad), left foot +, right foot -. */
  toeOut: 6 * DEG,
  /** Share of the stance distance that lies ahead of the pelvis when the foot lands. */
  landAheadWalk: 0.42,
  landAheadRun: 0.48,
  /** Foot pitch (positive = toe down): landing, flat, push-off. Walking lands on the heel, running on the forefoot. */
  pitchLandWalk: -14 * DEG,
  pitchLandRun: 14 * DEG,
  pitchMidRun: 2 * DEG,
  pitchOffWalk: 35 * DEG,
  pitchOffRun: 45 * DEG,
  /** Running: share of the stance at which the heel starts to rise (walking: half-way). */
  heelOffRun: 0.45,
  /** Heel point behind the ankle (m), for the heel strike. */
  heelBack: 0.05,
  /** How high the swinging ankle lifts above the straight line between lift-off and landing (m). */
  liftWalk: 0.07,
  liftJog: 0.21,
  liftSprint: 0.42,
  /** Swing speed profile: share of the swing spent speeding up (and slowing down) the foot, walking. */
  swingRampWalk: 0.5,
  /** Running: how far the foot sweeps back (relative to the body) as it lands, as a share of the body's travel in the swing. */
  pawBack: 0.15,
  /** Sprint swing (fix A2): blended in from `sprintFrom` to `sprintTo` m/s. */
  sprintFrom: 5,
  sprintTo: 8.5,
  /** Pelvis height as a share of the standing height: walking, jogging, sprinting. */
  pelvisWalk: 0.985,
  pelvisJog: 0.95,
  pelvisSprint: 0.96,
  /** Up and down (m, amplitude): walking is highest mid-stance, running lowest mid-stance. */
  bobWalk: 0.012,
  bobJog: 0.03,
  bobSprint: 0.022,
  /** Side to side over the standing foot (m, amplitude). */
  swayWalk: 0.025,
  swayRun: 0.008,
  /** Pelvis turn and side tilt (amplitudes, rad). Research 9.2: about 20 degrees and 8 to 10 degrees of range. */
  pelvisTurnWalk: 9 * DEG,
  pelvisTurnRun: 10 * DEG,
  pelvisTiltWalk: 4 * DEG,
  pelvisTiltRun: 5 * DEG,
  /** How much the chest turns against the pelvis: 1 means as far the other way. */
  counterWalk: 0.7,
  counterRun: 1.0,
  /** Forward lean of the trunk (rad), shared between pelvis, spine and chest. */
  leanWalk: 2 * DEG,
  leanRun: 5 * DEG,
  leanSprintExtra: 3 * DEG,
  /** Arm swing at the shoulder (amplitude, rad). Research 9.2: about 30 degrees range walking, about 45 at a jog. */
  armWalk: 15 * DEG,
  armJog: 23 * DEG,
  /** Full sprint: a wider swing, centred a little forward, so the hands travel high in front. */
  armSprint: 50 * DEG,
  armSprintForward: 10 * DEG,
  armOut: 9 * DEG,
  /** Time constant (s) of the elbows following a change between walking and running. */
  armBlendTime: 0.18,
  /** Elbow bend (rad): base and the extra bend as the arm comes forward. Mostly straight walking, bent running. */
  elbowStand: 8 * DEG,
  elbowWalk: 12 * DEG,
  elbowWalkSwing: 14 * DEG,
  elbowRun: 82 * DEG,
  elbowRunSwing: 22 * DEG,
  /** Full sprint: elbow bend with the arm in front and behind. */
  elbowSprintFront: 108 * DEG,
  elbowSprintBack: 58 * DEG,
  /** Leg reach as a share of thigh + shin: a planted leg never goes past `reachStance`; the soft clamp starts there. */
  reachStance: 0.993,
  reachMax: 0.9995,
  /** Running: the leg's reach as the foot lands (the knee already a little bent, so it can give). */
  reachLandRun: 0.965,
  /** Running: the planted leg's reach at lift-off (knee about 20 degrees bent). */
  reachLiftRun: 0.96,
  /** A planted foot left this far behind lifts early rather than drag the pelvis down further (m). */
  maxDrop: 0.04,
  /** Fastest the pelvis rises (m/s). */
  pelvisRiseSpeed: 0.6,
  /** How far (m) a swinging foot's reach limit on the pelvis relaxes mid-swing. */
  swingReachRelax: 0.5,
  /** Smoothing of the pelvis height where a planted leg limits it (m). */
  reachSmooth: 0.03,
  /** Below this speed the gait's swings and turns fade out to the neutral stance (m/s). */
  fadeSpeed: 0.8,
  /** Time constant of the acceleration and turn-rate estimates (s). */
  historyTime: CLOCK.historyTime,
  /** Time constant (s) of the speed and quick-step shares the gait's shape (not its clock) is built from. Milestone 3. */
  shapeTime: 0.08,

  // ---- step 3: lean, start, stop, turn
  gravity: 9.81,
  /**
   * The lean target never goes past this (rad), however hard the simulation turns or brakes. The plan caps the lean at
   * 25 degrees as the body shows it (mid-ankles to chest); the feet and the gait add a little on top of the target
   * (the outside foot planting wide, the lean easing out after a turn, the trunk's own forward lean), so the target
   * stops at 21. (Step 4: 22 put a jog round a 4 m circle at 25.1 degrees over a stride.)
   */
  leanMax: 21 * DEG,
  /** Natural frequency (rad/s) of the critically damped spring the lean follows. */
  leanFreq: 14,
  /** Speeding up: the share of the lean that is gone by full sprint speed, so he rises upright as he gets going. */
  leanRiseFade: 0.8,
  /** Speeding up counts from this acceleration (m/s^2) and fully from `accelFull`: quick short steps, run style. */
  accelFrom: CLOCK.accelFrom,
  accelFull: CLOCK.accelFull,
  /** Braking lowers the pelvis by up to this much (m), fully at `brakeFull` m/s^2. */
  brakeDrop: 0.06,
  brakeFull: 6,
  /** Braking: the gait clock runs at least this many steps a second, however slow he is going. */
  brakeStepRate: CLOCK.brakeStepRate,
  /** A braking step lands at most this far past where he will come to a stop (m). */
  stopMargin: 0.1,
  /** Sharp turns: the outside foot plants this much wider (m), from `plantFrom` to `plantTo` rad/s of turning. */
  plantWide: 0.12,
  plantFrom: CLOCK.plantFrom,
  plantTo: CLOCK.plantTo,
  /** A landing foot is turned ahead into a turn by this share of the turn it will make while down. */
  footTurnLead: 0.5,
  /** A planted foot twisted this far from where he faces lifts early. */
  maxTwist: 50 * DEG,
  /** Milestone 3: the pelvis turns at most this much a step (rad); the bar for every joint is 25 degrees. */
  rootStep: 20 * DEG,
  /** Milestone 3: a knee's pointing direction, where it is not simply its foot's, turns at most this much a step (rad). */
  poleStep: 16 * DEG,
  /** Milestone 3: the kicking knee points at most this far from where the pelvis faces (rad). */
  poleMaxOff: 80 * DEG,
  /** Milestone 3: a kicking foot due to land further than this from its landing spot (m) is put down where it is. */
  landSnap: 0.08,
  /** Milestone 3: the follow-through goes at most this far from where he runs (rad). */
  followMaxOff: 100 * DEG,
  /** Milestone 3: a foot in the air is carried round with his turn when he turns more than `carryFrom` a step, fully from `carryFull`. */
  carryFrom: 4 * DEG,
  carryFull: 12 * DEG,
  /**
   * Milestone 3: a leg whose foot is off the ground turns (hip, knee or ankle) at most this much a step (rad), the bar's
   * 25 degrees less a hair: above every turn the Milestone 2 traces make (24.9 at most), so it never acts on them.
   */
  freeLegStep: 24.95 * DEG,
  /** Milestone 3: a foot in the air lowers the pelvis at most this much a step (m at 1.80 m; a planted leg's limit is not bound). */
  swingFall: 0.03,
  /** Milestone 3: the neck and the head each turn at most this much a step (rad). */
  headStep: 20 * DEG,
  /**
   * Milestone 4: the gait clock moves at most this share of a stride a step. Every Milestone 2 trace stays under it (the
   * most is 0.044, the quick clock after a kick at a run), and a foot's swing is never shorter than a fifth of a stride
   * (the first step from standing), so no foot lifts and lands on one step.
   */
  clockStep: 0.05,
  /**
   * Milestone 4: the pelvis is never further than this from the player (m at 1.80 m; 0.92 at 1.95 m, inside the movement
   * guard's 1 m). The Milestone 2 traces reach 0.29, whole matches 0.3.
   */
  pelvisLeash: 0.85,
  /** Milestone 4: during a kick the pelvis is never further than this from the player (m at 1.80 m; the Milestone 2 kicks reach 0.29). */
  kickPelvisMax: 0.6,
  /** Milestone 4: the head (neck and head together) is never turned more than this from the chest (rad). */
  headMax: 120 * DEG,
  /**
   * Milestone 4, the last stage: a planted foot whose weight-carrying point has moved this far (m, any two of its drawn
   * positions since it came down) is lifted. Above the Milestone 2 traces' worst slip (2.53 cm), below the 3 cm bar, for
   * every height (it is not scaled: the bar is not).
   */
  slipLift: 0.0295,
  /** Milestone 3: the chest's turn towards the look changes at most this much a step (rad). */
  chestStep: 4 * DEG,
  /** Milestone 3: a foot in the air turns at most this much a step (rad). */
  footYawStep: 16 * DEG,
  /**
   * Milestone 3: a foot in the air is kept inside this share of the leg's length from its hip (the free leg never locks
   * straight with the knee snapping back as the foot comes in reach): eased from `swingReachSoft`, never past
   * `swingReachMax` mid-swing.
   */
  swingReachSoft: 0.92,
  swingReachMax: 0.985,
  /** ... eased in over this share of the swing after lift-off, and out over this share before the landing. */
  swingReachIn: 0.25,
  swingReachOut: 0.2,

  // ---- standing
  /** A standing foot further than this from its spot (m) takes a settling step. */
  settleTol: 0.06,
  settleLift: 0.05,
  /** A settling step takes this long (s), more for a longer step. */
  settleMin: 0.2,
  settleMax: 0.34,
  /** Pause between two settling steps (s). */
  settleGap: 0.04,
  /** Time constant (s) of the pelvis moving over the feet when he stands, and back onto his position when he moves. */
  standShiftTime: 0.12,
  /** Standing life: starts after `idleDelay` s, fully there after `idleRamp` more. */
  idleDelay: 0.5,
  idleRamp: 1.5,
  /** Weight shift from foot to foot: sideways (m, amplitude), period (s), hip tilt (rad). */
  idleShift: 0.012,
  idleShiftPeriod: 5.2,
  idleHip: 1.5 * DEG,
  /** Breathing: period (s), chest and shoulder movement (rad, amplitude). */
  breathPeriod: 3.8,
  breathChest: 0.8 * DEG,
  breathShoulder: 1.2 * DEG,
  /** The head turns towards the look target: at most this far from the chest, at most this fast, eased. */
  lookMax: 69 * DEG,
  lookPitchMax: 30 * DEG,
  lookRate: 6,
  lookTime: 0.15,
  /** Step 6: with a look target set by the caller the chest turns a share of the look (the rest is the head), at most this far. */
  lookChestShare: 0.3,
  lookChestMax: 20 * DEG,
};

/** Sprint swing curves (fix A2): thigh angle from the vertical (forward +) and knee bend, in degrees, over the swing. */
const SPRINT_S = [0, 0.34, 0.6, 0.85, 1] as const;
/** Full sprint speed (m/s), for shares of it. */
const SPRINT_V = 8.5;
const SPRINT_THIGH = [-22, 18, 78, 58, 28] as const;
const SPRINT_KNEE = [28, 112, 100, 42, 15] as const;

const TAU = Math.PI * 2;
const IDENTITY = new Float64Array([0, 0, 0, 1]);
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};
const frac = (x: number) => x - Math.floor(x);
const wrapPi = (a: number) => {
  let x = a;
  while (x > Math.PI) x -= TAU;
  while (x < -Math.PI) x += TAU;
  return x;
};
/** Integral of smoothstep from 0 to t. */
const smoothIntegral = (t: number) => t * t * t - (t * t * t * t) / 2;

/**
 * Swing progress: how far the foot has gone from lift-off to landing at swing time s (0..1). Its speed rises from 0 over
 * the first share `r` of the swing, holds, and falls back to 0 over the last share `r`, each ramp a smoothstep. With
 * r = 0.5 it is a plain ease in and out (walking).
 */
export function swingEase(s: number, r: number): number {
  const x = clamp(s, 0, 1);
  const vmax = 1 / (1 - r);
  if (x < r) return vmax * r * smoothIntegral(x / r);
  if (x > 1 - r) return vmax * (1 - r - r * smoothIntegral((1 - x) / r));
  return vmax * (r / 2 + (x - r));
}

/** A smooth curve through keys (cubic Hermite, Catmull-Rom slopes), flat outside them. */
function keyCurve(ks: readonly number[], vs: readonly number[], s: number): number {
  const n = ks.length;
  if (s <= ks[0]!) return vs[0]!;
  if (s >= ks[n - 1]!) return vs[n - 1]!;
  let i = 0;
  while (s > ks[i + 1]!) i++;
  const s0 = ks[i]!, s1 = ks[i + 1]!, v0 = vs[i]!, v1 = vs[i + 1]!;
  const h = s1 - s0;
  const m0 = i > 0 ? (v1 - vs[i - 1]!) / (s1 - ks[i - 1]!) : (v1 - v0) / h;
  const m1 = i + 2 < n ? (vs[i + 2]! - v0) / (ks[i + 2]! - s0) : (v1 - v0) / h;
  const t = (s - s0) / h;
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * v0 + (t3 - 2 * t2 + t) * h * m0 + (-2 * t3 + 3 * t2) * v1 + (t3 - t2) * h * m1;
}

/** Smooth minimum, never above min(a, b). */
const smin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

/** Running lift shape s^a (1 - s)^b, scaled to peak at 1: the heel comes up early (peak at a / (a + b)). */
const RUN_LIFT_A = 1.8;
const RUN_LIFT_B = 3.0;
const RUN_LIFT_NORM = 1 / (Math.pow(RUN_LIFT_A / (RUN_LIFT_A + RUN_LIFT_B), RUN_LIFT_A) * Math.pow(RUN_LIFT_B / (RUN_LIFT_A + RUN_LIFT_B), RUN_LIFT_B));

/**
 * The dribble touch's weight over the strong foot's swing (0..1): rises from 0 to 1 over `DRIBBLE.windowBefore` of a
 * stride (not before `DRIBBLE.liftMargin` after the foot lifts, at phase `lift`) up to the push phase, and falls back to 0 at the landing (phase 1).
 */
function touchBump(ph: number, lift: number, push: number): number {
  const a = Math.max(lift + DRIBBLE.liftMargin, push - DRIBBLE.windowBefore);
  if (ph <= a || ph >= 1) return 0;
  if (ph < push) return smooth((ph - a) / Math.max(push - a, 1e-6));
  return 1 - smooth((ph - push) / Math.max(1 - push, 1e-6));
}

/** Normalised blend of two rotations (the shorter way round): out = a towards b by t. `out` may be a or b. */
function nlerpQuat(out: Float64Array, oo: number, a: Float64Array, ao: number, b: Float64Array, bo: number, t: number): void {
  const ax = a[ao]!, ay = a[ao + 1]!, az = a[ao + 2]!, aw = a[ao + 3]!;
  let bx = b[bo]!, by = b[bo + 1]!, bz = b[bo + 2]!, bw = b[bo + 3]!;
  if (ax * bx + ay * by + az * bz + aw * bw < 0) {
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  out[oo] = ax + (bx - ax) * t;
  out[oo + 1] = ay + (by - ay) * t;
  out[oo + 2] = az + (bz - az) * t;
  out[oo + 3] = aw + (bw - aw) * t;
  const n = Math.hypot(out[oo]!, out[oo + 1]!, out[oo + 2]!, out[oo + 3]!) || 1;
  out[oo] = out[oo]! / n;
  out[oo + 1] = out[oo + 1]! / n;
  out[oo + 2] = out[oo + 2]! / n;
  out[oo + 3] = out[oo + 3]! / n;
}

/** out = the rotation a turned towards b by the share t of the angle between them (spherical, the shorter way). out may be a or b. */
function nlerpTurn(out: Float64Array, oo: number, a: Float64Array, ao: number, b: Float64Array, bo: number, t: number): void {
  let dot = a[ao]! * b[bo]! + a[ao + 1]! * b[bo + 1]! + a[ao + 2]! * b[bo + 2]! + a[ao + 3]! * b[bo + 3]!;
  const sign = dot < 0 ? -1 : 1;
  dot = Math.min(1, Math.abs(dot));
  const half = Math.acos(dot);
  const sinHalf = Math.sin(half);
  let ka = 1 - t;
  let kb = t * sign;
  if (sinHalf > 1e-9) {
    ka = Math.sin((1 - t) * half) / sinHalf;
    kb = (Math.sin(t * half) / sinHalf) * sign;
  }
  const x = ka * a[ao]! + kb * b[bo]!;
  const y = ka * a[ao + 1]! + kb * b[bo + 1]!;
  const z = ka * a[ao + 2]! + kb * b[bo + 2]!;
  const w = ka * a[ao + 3]! + kb * b[bo + 3]!;
  const n = Math.hypot(x, y, z, w) || 1;
  out[oo] = x / n;
  out[oo + 1] = y / n;
  out[oo + 2] = z / n;
  out[oo + 3] = w / n;
}

/** Grows the box (min x, min y, max x, max y at o) round the point (x, y); returns the box's diagonal. */
function growBox(box: Float64Array, o: number, x: number, y: number): number {
  if (x < box[o]!) box[o] = x;
  if (y < box[o + 1]!) box[o + 1] = y;
  if (x > box[o + 2]!) box[o + 2] = x;
  if (y > box[o + 3]!) box[o + 3] = y;
  return Math.hypot(box[o + 2]! - box[o]!, box[o + 3]! - box[o + 1]!);
}

/** Turns q (in place) towards it from `from`, so it is at most `max` (rad) from `from`: the shorter way, at an even rate. */
function turnAtMost(q: Float64Array, from: Float64Array, max: number): void {
  const angle = quatAngleBetween(from, 0, q, 0);
  if (angle > max) nlerpTurn(q, 0, from, 0, q, 0, max / angle);
}

/** Yaw, pitch and roll of q = Rz(yaw) Ry(pitch) Rx(roll) (the order quatFromYawPitchRoll builds), into out[oo..oo+2]. */
function yprFromQuat(q: Float64Array, qo: number, out: Float64Array, oo: number): void {
  const x = q[qo]!, y = q[qo + 1]!, z = q[qo + 2]!, w = q[qo + 3]!;
  out[oo] = Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
  out[oo + 1] = Math.asin(clamp(2 * (w * y - z * x), -1, 1));
  out[oo + 2] = Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y));
}

/** A foot's state during a kick: planted, flying on its own path, or the kicking foot driven by its striking point. */
const K_DOWN = 0;
const K_FLY = 1;
const K_STRIKE = 2;
/** What a flying foot is doing during a kick. */
const FLY_PLANT = 0;
const FLY_HOP = 1;
const FLY_RECOVER = 2;

/** Per-foot arrays use index 0 for the left foot and 1 for the right. */
const FOOT_HIP = [J.hipL, J.hipR] as const;
const FOOT_KNEE = [J.kneeL, J.kneeR] as const;
const FOOT_ANKLE = [J.ankleL, J.ankleR] as const;
const FOOT_TOE = [J.toeL, J.toeR] as const;
const sideOf = (f: number) => (f === 0 ? 1 : -1);

export class Locomotion {
  readonly skel: Skeleton;
  readonly pose: Pose;
  /** World positions and rotations of every joint after the last step. */
  readonly fk: FkOutput;
  /** 1 while that foot is planted: [left, right]. */
  readonly contact = new Uint8Array(2);
  /** 1 while that planted foot's heel is up (heel-off to toe-off): the ball of the foot carries the weight. */
  readonly heelUp = new Uint8Array(2);
  /** Gait clock, 0..1 over one stride. The left foot lands at 0, the right at 0.5. */
  phase = 0;
  /** Each foot's own phase (left = phase, right = phase + 0.5). */
  readonly footPhase = new Float64Array(2);
  /** Estimated from history: forward acceleration (m/s^2) and turn rate (rad/s). */
  accel = 0;
  turnRate = 0;
  /** The gait numbers used on the last step. */
  speed = 0;
  stepLen = 0;
  duty = 0;
  blend = 0;
  /** The body's lean (rad): forward (+) or back (-), and to his left (+) or right (-). */
  leanForward = 0;
  leanLeft = 0;
  /** True while he stands (the simulation has him still). */
  standing = true;
  /** Seconds he has stood still. */
  standTime = 0;

  // foot state
  /** Planted foot: the ankle spot (x, y, z). Swinging foot: where it is now. 3 numbers per foot. */
  private readonly ankle = new Float64Array(6);
  private readonly footPitch = new Float64Array(2);
  private readonly footYaw = new Float64Array(2);
  private readonly liftPhase = new Float64Array(2);
  private readonly liftPos = new Float64Array(6);
  /** Swing progress of each foot, 0..1 (meaningful while it swings). */
  private readonly swingS = new Float64Array(2);
  /** Lift-off spot relative to the sim player's position at lift-off (x, y). */
  private readonly liftRel = new Float64Array(4);
  private readonly liftPitch = new Float64Array(2);
  private readonly liftYaw = new Float64Array(2);
  /** A swinging foot's target yaw, followed without wrapping. */
  private readonly swingYawT = new Float64Array(2);
  /** Planted foot: 1 once the ball of the foot is the locked point; the ball's spot (x, y). */
  private readonly ballLocked = new Uint8Array(2);
  private readonly ballSpot = new Float64Array(4);
  /** Planted foot: 1 if it landed heel first (walking): the ankle is locked until heel-off. */
  private readonly heelFirst = new Uint8Array(2);
  /** The push-off pitch the foot aims for, saved at lift-off (the swing finishes it). */
  private readonly offPitch = new Float64Array(2);
  /** The pelvis height when the foot lifted: a lifted foot never pulls the pelvis lower than that. */
  private readonly liftPelvis = new Float64Array(2);
  /** Standing: 1 while that foot takes a settling step; its time and length (s). */
  private readonly settling = new Uint8Array(2);
  private readonly settleT = new Float64Array(2);
  private readonly settleDur = new Float64Array(2);
  private settleWait = 0;

  // history
  private px = 0;
  private py = 0;
  private pHeading = 0;
  private pSpeed = 0;
  private heading = 0;
  private started = false;
  private pelvisZ = 0;
  private havePelvis = false;
  private armBlend = 0;
  private haveArm = false;
  private leanFv = 0;
  private leanLv = 0;
  /** The eased speed and quick-step shares the gait's shape is built from (see `shapeTime`). */
  private shapeV = 0;
  private shapeAccel = 0;
  private shapeBrake = 0;
  private shapeTurn = 0;
  private shapeAccelV = 0;
  private haveShape = false;
  /** The pelvis's turn as last drawn (for the turn limit `rootStep`). */
  private readonly prevRootRot = new Float64Array(4);
  private havePrevRoot = false;
  /** How far the heading turned on this step (rad). */
  private dHeading = 0;
  /** The way he went on this step (unit) when it was more than 60 degrees off his heading; 0, 0 otherwise. */
  private backX = 0;
  private backY = 0;
  /** The head's turn from the chest (neck and head together), as last drawn. */
  private readonly headRel = new Float64Array(4);
  private haveHead = false;
  /** The chest's turn towards the look, as last drawn (rad). */
  private chestYawNow = 0;
  private haveChest = false;
  /** Scratch for a leg's hip, knee and ankle locals; the pelvis's turn as last drawn; scratch angles. */
  private readonly legQ = new Float64Array(12);
  private readonly lastRootRot = new Float64Array(4);
  private readonly lfQ0 = new Float64Array(4);
  private readonly lfQ1 = new Float64Array(4);
  private readonly lfP = new Float64Array(3);
  /** Where each knee points (yaw, rad), and whether it is held away from its foot's direction after a limited step. */
  private readonly poleYaw = new Float64Array(2);
  private readonly poleHeld = new Uint8Array(2);
  private readonly lpPos = new Float64Array(3);
  private readonly lpRot = new Float64Array(4);
  /** `holdPlanted`: which feet it holds, where they go (ankle, turn), the knee direction as last drawn, and this step's share. */
  private readonly held = new Uint8Array(2);
  private readonly hTo = new Float64Array(6);
  private readonly hToQ = new Float64Array(8);
  private readonly hPole = new Float64Array(6);
  private readonly heldQ = new Float64Array(8);
  private readonly heldPole = new Float64Array(6);
  /** `holdPlanted` set the planted legs on this step: the leg loop solves them as it left them. */
  private heldNow = false;
  /** The walk-to-run blend when each planted foot came down. */
  private readonly plantW = new Float64Array(2);
  /** Each foot's pitch as last drawn. */
  private readonly lastPitch = new Float64Array(2);
  /** How many times the pelvis was held back for its planted legs (see `limitPelvis`): reported by the movement guard. */
  pelvisLimited = 0;
  /** How many times the pelvis came down for a planted leg to reach its foot after the limits above (`reachPlanted`). */
  reachDrops = 0;
  /** A pose has been drawn since the reset (the free-leg limit compares against it). */
  private legReady = false;
  /** The foot came down on this step. */
  private readonly landedNow = new Uint8Array(2);
  /** The kicking leg was turned only part of the way on this step (`freeLegStep`). */
  private readonly kickLimited = new Uint8Array(2);
  /** How many times a free leg's turn was limited (`freeLegStep`) since the solver was made: reported by the movement guard. */
  freeLegLimited = 0;
  /**
   * The last stage (see the top of this file): how many joint turns it bounded (`boundTurns`), and how many planted feet it
   * lifted because they had drifted (`boundSlips`), since the solver was made. Reported by the movement guard.
   */
  boundTurned = 0;
  boundLifted = 0;
  /** How many times the pelvis was pulled back to `pelvisLeash` from the player. Reported by the movement guard. */
  leashed = 0;
  /** The pose as last drawn (every joint's local rotation and the root's), for the last stage's turn bound; false after a reset. */
  private readonly outLocal: Float64Array;
  private readonly outRoot = new Float64Array(4);
  private haveOut = false;
  /**
   * The last stage's slip bound: per foot, while it is planted, the box (min x, min y, max x, max y) round every drawn
   * position of the ball of the foot and, on the steps its heel is down, of the ankle, since it came down.
   */
  private readonly slipOn = new Uint8Array(2);
  private readonly slipAnkleOn = new Uint8Array(2);
  private readonly slipAnkle = new Float64Array(8);
  private readonly slipBall = new Float64Array(8);
  /** Offset of the pelvis from the sim position (x, y): over the feet while standing, 0 while moving. */
  private offX = 0;
  private offY = 0;
  // look target
  private hasLook = false;
  private drive = 0;
  private fatigue = 0;
  private scan = 0;
  private recoil = 0;
  // ---- Round 7: his own way of running (`runStyle`), neutral until it is called (the keepers and the scripted traces never call it)
  /** Arm swing (share), elbow bend (rad), arms carried out (rad), trunk lean (rad), knee lift (share), bob (share), head (rad),
   * shoulder turn (share), and how far his arms come up as he brakes (0 or 1). */
  private sArm = 1;
  private sElbow = 0;
  private sOut = 0;
  private sLean = 0;
  private sKnee = 1;
  private sBob = 1;
  private sHead = 0;
  private sTurn = 1;
  private sBrake = 0;
  /** He puts his hands on his hips when he stands a while far from play (some players do). */
  private sHips = false;
  /** Far from the ball (the caller's `distant`). */
  private far = false;
  /** The gesture after the ball is taken off him: steps since it began (-1 none), and which (0 hands to the head, 1 arms out). */
  private gestT = -1;
  private gestKind = 0;
  private gestW = 0;
  /** The kick's finish as the upper body shows it: how far (0..1) and which (1 chip, 2 finesse, 3 with the outside of the foot). */
  private finW = 0;
  private finKind = 0;
  /** Standing at rest: how far his hands are on his hips or knees (0..1), and which (0 hips, 1 knees: bent over, tired). */
  private restW = 0;
  private restKind = 0;
  private readonly rq = new Float64Array(20);

  /**
   * His running style from his data (Round 7): pace, strength and dribbling (1..99), his height and build (from the skeleton) and
   * a number of his own (`id`) for what the data does not say. A fast man drives his knees and arms and leans into the run, a
   * strong or broad one carries his arms wide and rolls his shoulders, a tall one runs upright with a long loose arm swing and
   * a bigger bounce, a dribbler runs low and compact, elbows bent. The gait's clock and stride are the simulation's and stay so:
   * only the shape of the run changes. Call once (or whenever the player in this slot changes); never called, he runs neutral.
   * (`height` and `build`: his, when they are not the skeleton's: the review page shows every style on one body.)
   */
  runStyle(pace: number, strength: number, dribbling: number, id: number, height = this.skel.height, build = this.skel.build): void {
    const sp = clamp((pace - 75) / 22, -1, 1);
    const st = clamp((strength - 70) / 22, -1, 1);
    const dr = clamp((dribbling - 70) / 22, -1, 1);
    const ht = clamp((height - 1.8) / 0.15, -1, 1);
    const bd = clamp((build - 1) / 0.08, -1, 1);
    const r1 = (((id * 2654435761) >>> 0) % 1000) / 500 - 1;
    const r2 = (((id * 40503 + 7) >>> 0) % 1000) / 500 - 1;
    this.sArm = clamp(1 + 0.16 * sp + 0.1 * st - 0.08 * dr + 0.12 * r1, 0.72, 1.36);
    this.sElbow = clamp(10 * dr - 9 * ht + 4 * sp + 9 * r2, -20, 22) * DEG;
    this.sOut = clamp(5 * st + 5 * bd + 4 * r1 + 3, 0, 14) * DEG;
    this.sLean = clamp(3 * sp - 2.5 * ht + 1.5 * dr + 2 * r2 + 1, -3, 7) * DEG;
    this.sKnee = clamp(1 + 0.1 * sp - 0.05 * st + 0.05 * r2, 0.86, 1.16);
    this.sBob = clamp(1 + 0.2 * st + 0.18 * ht - 0.12 * dr + 0.12 * r1, 0.7, 1.45);
    this.sHead = clamp(-2 * ht + 3 * r2 - 2 * sp, -6, 6) * DEG;
    this.sTurn = clamp(1 + 0.18 * st + 0.12 * bd + 0.1 * r1, 0.8, 1.35);
    this.sBrake = 1;
    this.sHips = id % 3 === 0;
  }

  /** Seconds to closest approach for an incoming pass, negative otherwise. */
  situation(pace: number, stamina: number, arrival: number, lost: boolean, tick: number, id: number, distant: boolean): void {
    this.drive = clamp((pace - 75) / 26 - (this.k - 1) * 5, -1, 1);
    this.fatigue = smooth((0.46 - stamina) / 0.4);
    const phase = ((tick + id * 73) % 263) / 60;
    const check = arrival >= 0 ? smooth((arrival - 0.16) / 0.25) * smooth((0.87 - arrival) / 0.23) : 0;
    this.scan = (id % 2 ? -1 : 1) * DEG * (check * 62 + (distant ? 31 * smooth(1 - Math.abs(phase - 1.5) / 0.65) : 0));
    this.recoil = lost ? 1 : Math.max(0, this.recoil - 1 / 38);
    this.far = distant;
    if (lost) {
      this.gestT = 0;
      this.gestKind = (id + (tick >> 9)) % 2;
    }
  }

  private lookX = 0;
  private lookY = 0;
  private lookYaw = 0;
  private lookPitch = 0;

  // ---- celebrations and life between actions (step 6)
  /** The celebration asked for or running (0: none), and its overlay weight 0..1 (how far the upper body is in it). */
  celebration: CelebrationKind = CELEB.none;
  celebWeight = 0;
  /** The jump's phase (JUMP_PHASE) and the step within it (1 on its first step). */
  jumpPhase = 0;
  jumpN = 0;
  /** Calling for the ball: while he stands this long with the flag set he raises an arm and points (0..1: how far it is up). */
  pointWeight = 0;
  private celebStarted = false;
  private celebSteps = 0;
  private celebHold = 0;
  private celebFading = false;
  private celebCancel = false;
  /** Steps left in which the pelvis may only come down at `CELEBRATE.catchDrop` (after a jump is given up in the air or on landing). */
  private catchSteps = 0;
  private jumpLen = 0;
  private jumpTau = 0;
  private jz0 = 0;
  private jzBottom = 0;
  private jzTakeoff = 0;
  private jzLand = 0;
  private jv0 = 0;
  private jvLand = 0;
  private jzLast = 0;
  private jx0 = 0;
  private jy0 = 0;
  private jOffX = 0;
  private jOffY = 0;
  /** Take-off and landing ankle spots (x, y), 2 per foot. */
  private readonly jAnkle0 = new Float64Array(4);
  private readonly jAnkle1 = new Float64Array(4);
  private callBall = false;
  private pointT = -1;
  private pointArm = 1;
  private pointYaw = 0;
  private pointRaw = 0;
  private pointChestYaw = 0;

  // geometry
  private readonly k: number;
  /** Factor on a running foot's ground time for his height (`dutyScale`): 1 at 1.80 m. */
  private readonly dutyK: number;
  private readonly thigh: number;
  private readonly shank: number;
  private readonly toeFwd: number;
  private readonly ankleH: number;
  private readonly hipHalf: number;
  private readonly rest: number;

  // scratch
  private readonly ik = makeIkResult();
  private readonly qa = new Float64Array(4);
  private readonly qb = new Float64Array(4);
  private readonly qc = new Float64Array(4);
  private readonly qThigh = new Float64Array(4);
  private readonly qShank = new Float64Array(4);
  private readonly qFoot = new Float64Array(4);
  private readonly v3 = new Float64Array(3);
  /** Per-foot landing spot relative to the body this step: ahead (along heading) and to his left (m). */
  private readonly landAhead = new Float64Array(2);
  private readonly landLeft = new Float64Array(2);
  /** How far each swinging foot is pulled to the ball this step (the dribble touch), 0..1. */
  private readonly touchBw = new Float64Array(2);

  // ---- the kick (step 4)
  /** 0 none, 1 the backswing while the button is held (standing), 2 the swing to contact, 3 follow-through and landing. */
  kickMode = 0;
  /** The kicking foot (0 left, 1 right) and the style of the current or last kick. */
  kickFoot = 1;
  private finish: KickView['finish'];
  kickStyle: KickStyle = INSTEP;
  /** Steps since the kick began, and the step of contact (-1 until the button is let go). */
  kickStep = 0;
  kickContactStep = -1;
  /** 0..1: how far the upper body is in the kick pose. */
  kickWeight = 0;
  private kView: KickView | null = null;

  // ---- the slide, the knock-down and the throw-in (Milestone 4 drawing; src/motion/action.ts)
  private aView: ActionView | null = null;
  // ---- the header, the chest and thigh control, the volley and the standing tackle's poke (Track P; src/motion/air.ts)
  private airView: AirView | null = null;
  readonly air: AirBody;
  /** The slide and the knock-down own the body, the throw-in blends its arms over it. */
  readonly body: ActionBody;
  private readonly aDrawn: Pose;
  private readonly aStand: Pose;
  private readonly aOut: Pose;
  private readonly aLocal: Float64Array;
  private readonly aRoot = new Float64Array(4);

  // ---- the dribble touch (step 5)
  private dView: DribbleView | null = null;
  /** 0..1: how far the strong foot reaches for the ball on its push stride (fades in and out over a few steps). */
  touchW = 0;
  /** While he dribbles: how far this clock was from the simulation's (phase, -0.5..0.5) before it caught up, last step. */
  phaseError = 0;
  /** After contact at a run: the gait has the plant foot again (stance, toe-off, swing); the kick keeps the kicking foot. */
  private kGaitP = false;
  /** The gait clock wrapped this foot's phase on this step (it would land now). */
  private readonly kWrapped = new Uint8Array(2);
  private kPLandAt = -1;
  private gaitYaw = 0;
  private readonly kState = new Uint8Array(2);
  /** Flying feet: the ankle's base path (position, rate), its target, and when it left and lands (kick steps). */
  private readonly kFp = new Float64Array(6);
  private readonly kFv = new Float64Array(6);
  private readonly kFt = new Float64Array(6);
  private readonly kFfrom = new Int32Array(2);
  private readonly kFland = new Int32Array(2);
  private readonly kFlift = new Float64Array(2);
  private readonly kFkind = new Uint8Array(2);
  private readonly kFyaw0 = new Float64Array(2);
  private readonly kFpitch0 = new Float64Array(2);
  /** A planted foot peeling (heel up round the ball of the foot) before it lifts: the step it began, -1 none. */
  private readonly kPeel = new Int32Array(2);
  private kPStepped = false;
  private kHopDone = false;
  /** The kicking foot: its striking point's base path, the point this step, and its offset from the ankle (foot frame). */
  private readonly kC = new Float64Array(3);
  private readonly kCv = new Float64Array(3);
  private readonly kCOut = new Float64Array(3);
  private readonly kOff = new Float64Array(3);
  private kSwingFrom = 0;
  /** The shot's down-swing goes through the via point (thigh first) before the whip. */
  private kVia = false;
  private kSwingLift = 0;
  /** Its ankle (local, from the shin): where it was when the kick took the foot, and the designed turn-out and point. */
  private readonly kLocal0 = new Float64Array(4);
  private kLocalFrom = 0;
  private kPlantar = 0;
  private kTwist = 0;
  private kPlantar0 = 0;
  private kTwist0 = 0;
  private kPole0 = 0;
  private kPoleFrom = 0;
  /** The kicking knee's direction as last drawn, from where the pelvis faces (rad). */
  private kPoleRel = 0;
  /** The side of the pelvis the kicking knee points to (+1 his left, -1 his right). */
  private kPoleSide = 1;
  /** Follow-through: the step at its top, the step the foot lands, and where and how it lands. */
  private kTop = -1;
  private kLand = -1;
  private kLandedAt = -1;
  private kLandYaw = 0;
  private kLandPitch = 0;
  private readonly kLandQ = new Float64Array(4);
  /** The pelvis during a kick: position and rate, yaw / pitch / roll and their rates. */
  private readonly kP = new Float64Array(3);
  private readonly kPv = new Float64Array(3);
  private readonly kA = new Float64Array(3);
  private readonly kAv = new Float64Array(3);
  private kDirX = 1;
  private kDirY = 0;
  private kSpotX = 0;
  private kSpotY = 0;
  private kPower = 0;
  /** Steps left of the hand-back of the pelvis's turn to the gait, and the turn it hands back from. */
  private kExit = 0;
  private readonly kExitRot = new Float64Array(4);
  /** The last two drawn steps (slot 0 the last): ankles, feet, pelvis and its yaw / pitch / roll. */
  private readonly hAnkle = new Float64Array(12);
  private readonly hFootQ = new Float64Array(16);
  private readonly hRoot = new Float64Array(6);
  private readonly hYpr = new Float64Array(6);
  private readonly kq1 = new Float64Array(4);
  private readonly kq2 = new Float64Array(4);
  private readonly kq3 = new Float64Array(4);
  private readonly kq4 = new Float64Array(4);
  private readonly kv = new Float64Array(3);

  constructor(skel: Skeleton) {
    this.skel = skel;
    this.pose = makePose(skel.count);
    this.fk = makeFkOutput(skel.count);
    this.outLocal = new Float64Array(skel.count * 4);
    const o = skel.offset;
    this.k = skel.height / 1.8;
    this.dutyK = dutyScale(skel.height);
    this.thigh = Math.abs(o[J.kneeL * 3 + 2]!);
    this.shank = Math.abs(o[J.ankleL * 3 + 2]!);
    this.toeFwd = o[J.toeL * 3]!;
    this.ankleH = Math.abs(o[J.toeL * 3 + 2]!);
    this.hipHalf = Math.abs(o[J.hipL * 3 + 1]!);
    this.rest = skel.restRootHeight;
    this.body = new ActionBody(skel);
    this.air = new AirBody(skel);
    this.aDrawn = makePose(skel.count);
    this.aStand = makePose(skel.count);
    this.aOut = makePose(skel.count);
    this.aLocal = new Float64Array(skel.count * 4);
  }

  /**
   * What he knows about the dribble (step 5), read on every following step (null: nothing, the solver runs its own clock
   * and never touches the ball). The caller fills it from the simulation after each simulation step.
   */
  setDribble(view: DribbleView | null): void {
    this.dView = view;
  }

  /** The head turns towards this ground point (the ball, later). */
  setLookTarget(x: number, y: number): void {
    this.hasLook = true;
    this.lookX = x;
    this.lookY = y;
  }

  /** The head looks where he faces. */
  clearLookTarget(): void {
    this.hasLook = false;
  }

  /**
   * Calling for the ball (step 6): while the flag is set and he has stood still for `CELEBRATE.pointAfter` seconds he raises
   * one arm towards the look target (straight ahead if there is none), holds it, lowers it, and points again after a pause.
   */
  setCallForBall(on: boolean): void {
    this.callBall = on;
  }

  /**
   * Start a celebration (step 6); it runs, then he is back in normal movement, with no further call needed.
   * - CELEB.armsWide: the arms spread out like wings, chest and head up, for `seconds` (default CELEBRATE.armsSeconds) after the
   *   ramp in. The legs keep the gait, whatever speed he runs at. Ends by itself.
   * - CELEB.jump: the jump and fist pump. If he is moving he first stops (the simulation brakes him; the gait does the
   *   braking steps), then crouches, jumps, lands and settles: about 1.7 s with the simulation holding him still. If the
   *   simulation moves him again while he is still on the ground in the crouch, the landing or the rise, the jump is
   *   given up and the upper body eases back. Once the feet have left the crouch he finishes the jump.
   * If a kick is under way (the kick owns the body) the celebration starts the step the kick ends. A second call while
   * one is running is ignored; `cancelCelebration()` ends one early (the upper body eases back over 0.25 s; a jump in the air
   * lands first). Calling it again later starts afresh.
   */
  celebrate(kind: CelebrationKind, seconds: number = CELEBRATE.armsSeconds): void {
    if (kind === CELEB.none || this.celebration !== CELEB.none) return;
    this.celebration = kind;
    this.celebStarted = false;
    this.celebFading = false;
    this.celebSteps = 0;
    this.celebHold = seconds;
    this.celebWeight = 0;
    if (kind === CELEB.jump) {
      this.jumpPhase = JUMP_PHASE.wait;
      this.jumpN = 0;
    }
  }

  /** End the celebration now: eases the upper body back; a jump that has left the ground finishes (lands) first. */
  cancelCelebration(): void {
    if (this.celebration === CELEB.none) return;
    if (this.jumpPhase >= JUMP_PHASE.extend && this.jumpPhase <= JUMP_PHASE.flight) {
      this.celebCancel = true;
      return;
    }
    this.endJump();
    this.celebFading = true;
  }

  /** True while both feet are off the ground in a jump. */
  get airborne(): boolean {
    return this.jumpPhase === JUMP_PHASE.flight && this.jumpN < this.jumpLen;
  }

  /**
   * What he knows about the ball and the kick, read on every following step (null: nothing). The caller fills it from
   * the simulation after each simulation step (src/review/traces.ts fillKickView); the solver only reads it.
   */
  setKick(view: KickView | null): void {
    this.kView = view;
  }

  /**
   * What he knows about the slide tackle, the knock-down and the throw-in (src/motion/action.ts), read on every following
   * step (null: nothing, and the solver runs exactly as it did before they existed). The caller fills it from the simulation.
   */
  setAction(view: ActionView | null): void {
    this.aView = view;
  }

  /**
   * What he knows about a touch in the air or a standing tackle (src/motion/air.ts), read on every following step (null: nothing, and the
   * solver runs exactly as it did before they existed). The caller fills it from the simulation.
   */
  setAir(view: AirView | null): void {
    this.airView = view;
  }
  /** The slide or the knock-down owns the body now (the gait is not running; neither foot is planted). */
  get ownsBody(): boolean {
    return this.body.active;
  }


  /** Where the ball sits when he holds it in both hands for a throw-in (world space), after the last step. */
  handsMid(out: Float64Array): void {
    this.body.handsMid(this.fk.pos, out);
  }

  /** Stand still at (x, y) facing `heading`: both feet planted in a neutral stance. */
  reset(x: number, y: number, heading: number): void {
    this.px = x;
    this.py = y;
    this.pHeading = heading;
    this.heading = heading;
    this.pSpeed = 0;
    this.accel = 0;
    this.turnRate = 0;
    this.speed = 0;
    this.leanForward = 0;
    this.leanLeft = 0;
    this.leanFv = 0;
    this.leanLv = 0;
    this.haveShape = false;
    this.havePrevRoot = false;
    this.dHeading = 0;
    this.backX = 0;
    this.backY = 0;
    this.legReady = false;
    this.haveChest = false;
    this.haveHead = false;
    this.poleHeld[0] = 0;
    this.poleHeld[1] = 0;
    this.offX = 0;
    this.offY = 0;
    this.drive = this.fatigue = this.scan = this.recoil = 0;
    this.gestT = -1;
    this.gestW = 0;
    this.restW = 0;
    this.finW = 0;
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.standing = true;
    this.standTime = 0;
    this.settleWait = 0;
    this.phase = 0.5 + dutyFactor(0) / 2;
    const c = Math.cos(heading);
    const s = Math.sin(heading);
    const half = LOCO.footHalfWidthWalk * this.k;
    for (let f = 0; f < 2; f++) {
      this.footPhase[f] = frac(this.phase + 0.5 * f);
      this.contact[f] = 1;
      this.settling[f] = 0;
      const lat = sideOf(f) * half;
      this.ankle[f * 3] = x - s * lat;
      this.ankle[f * 3 + 1] = y + c * lat;
      this.ankle[f * 3 + 2] = this.ankleH;
      this.footPitch[f] = 0;
      this.footYaw[f] = heading + sideOf(f) * LOCO.toeOut;
      this.plantAnkleLock(f);
    }
    this.started = true;
    this.havePelvis = false;
    this.haveArm = false;
    this.kickMode = 0;
    this.kickWeight = 0;
    this.kExit = 0;
    this.celebration = CELEB.none;
    this.celebWeight = 0;
    this.celebStarted = false;
    this.celebFading = false;
    this.celebCancel = false;
    this.catchSteps = 0;
    this.celebSteps = 0;
    this.jumpPhase = JUMP_PHASE.none;
    this.jumpN = 0;
    this.jumpTau = 0;
    this.pointWeight = 0;
    this.pointT = -1;
    this.pointYaw = 0;
    this.pointRaw = 0;
    this.pointChestYaw = 0;
    // (a reset is a cut: nothing from before it carries over. The kick and the dribble the caller set are not read while
    // he is stood here, so a kick cannot start inside the reset from the last step's view and the history before it.)
    this.kGaitP = false;
    this.kState[0] = K_DOWN;
    this.kState[1] = K_DOWN;
    this.kickLimited[0] = 0;
    this.kickLimited[1] = 0;
    this.touchW = 0;
    this.haveOut = false;
    this.slipOn[0] = 0;
    this.slipOn[1] = 0;
    this.body.clear();
    this.air.clear();
    const kv = this.kView;
    const dv = this.dView;
    this.kView = null;
    this.dView = null;
    this.solvePose(x, y, heading, 0, 0);
    this.kView = kv;
    this.dView = dv;
    // the history starts as this standing pose, twice
    this.saveHistory();
    this.saveHistory();
  }

  /** Advance one 60 Hz step with the sim player's state. The first call stands him there. */
  step(x: number, y: number, heading: number, speed: number): void {
    if (!this.started) {
      this.reset(x, y, heading);
      return;
    }
    const dt = LOCO.dt;
    const dist = Math.hypot(x - this.px, y - this.py);
    const ease = 1 - Math.exp(-dt / LOCO.historyTime);
    this.accel += ((speed - this.pSpeed) / dt - this.accel) * ease;
    this.turnRate += (wrapPi(heading - this.pHeading) / dt - this.turnRate) * ease;
    this.dHeading = wrapPi(heading - this.pHeading);
    // (Milestone 4: which way he went this step, when it is well off where he faces, as in a slide tackle the simulation
    // turns him into or a feint's sidestep: a foot is left behind the way he goes, not the way he faces)
    const mx = dist > 1e-9 ? (x - this.px) / dist : 0;
    const my = dist > 1e-9 ? (y - this.py) / dist : 0;
    const back = dist > 1e-9 && mx * Math.cos(heading) + my * Math.sin(heading) < 0.5;
    this.backX = back ? mx : 0;
    this.backY = back ? my : 0;
    this.px = x;
    this.py = y;
    this.pHeading = heading;
    this.pSpeed = speed;
    this.heading = heading;
    if (this.aView !== null) {
      this.body.throwStep(this.aView);
      if (this.stepAction(this.aView, x, y, heading, speed)) return;
    }
    if (this.airView !== null && !this.body.active && this.stepAir(this.airView, x, y, heading, speed)) return;
    this.solvePose(x, y, heading, speed, dist);
  }

  /**
   * The touch in the air and the standing tackle's poke (src/motion/air.ts), as `stepAction` for the slide: the body is drawn by `AirBody`
   * from the step it takes it until it is back in the standing pose; then the solver is restarted at the player. Its feet are planted
   * where `AirBody` says. Returns true when the body was drawn here.
   */
  private stepAir(v: AirView, x: number, y: number, heading: number, speed: number): boolean {
    const b = this.air;
    if (!b.active) {
      if (!b.wantsStart(v)) return false;
      const c0 = this.contact[0]!;
      const c1 = this.contact[1]!;
      this.standHere(x, y, heading);
      forwardKinematics(this.skel, this.aDrawn, this.fk);
      this.contact[0] = c0;
      this.contact[1] = c1;
      b.begin(v, this.aDrawn, this.fk, this.contact, this.aStand, heading);
    }
    const done = b.step(v, x, y, heading, this.aOut);
    this.ownTail(done, b.contact[0]!, b.contact[1]!, x, y, heading, speed);
    return true;
  }


  /**
   * The slide and the knock-down (src/motion/action.ts): while one lasts the body is drawn by `ActionBody`, blended from the
   * pose last drawn into the action and, at the end, into the standing pose; neither foot is planted. When the body is back on
   * its feet the solver is restarted at the player's place, standing, which is the pose the blend ended in. Returns true when
   * the body was drawn here.
   */
  private stepAction(v: ActionView, x: number, y: number, heading: number, speed: number): boolean {
    const b = this.body;
    if (!b.active) {
      if (!b.wantsStart(v)) return false;
      this.standHere(x, y, heading);
      b.begin(v, this.aDrawn, this.aStand, heading, heading);
    }
    this.ownTail(b.step(v, x, y, heading, this.pose, this.aOut), 0, 0, x, y, heading, speed);
    return true;
  }

  /**
   * The standing pose at this place into `aStand`: the solver's own, made by a restart that is then taken back (the pose last drawn, into
   * `aDrawn` as well, and the history of the last stage are put back). For an action that takes the body over and ends in this stand.
   */
  private standHere(x: number, y: number, heading: number): void {
    this.aDrawn.rootPos.set(this.pose.rootPos);
    this.aDrawn.rootRot.set(this.pose.rootRot);
    this.aDrawn.local.set(this.pose.local);
    this.aLocal.set(this.outLocal);
    quatCopy(this.aRoot, 0, this.outRoot, 0);
    const had = this.haveOut;
    this.reset(x, y, heading);
    this.aStand.rootPos.set(this.pose.rootPos);
    this.aStand.rootRot.set(this.pose.rootRot);
    this.aStand.local.set(this.pose.local);
    this.pose.rootPos.set(this.aDrawn.rootPos);
    this.pose.rootRot.set(this.aDrawn.rootRot);
    this.pose.local.set(this.aDrawn.local);
    this.outLocal.set(this.aLocal);
    quatCopy(this.outRoot, 0, this.aRoot, 0);
    this.haveOut = had;
  }

  /**
   * The step of an action that owns the body: its pose (in `aOut`) is drawn, the feet are planted as it says (`c0`, `c1`), the last stage
   * bounds the turns. When it is `done`, back on his feet: the solver stands at the player's place (the pose is the one just drawn, to
   * within rounding), and does not take the speed he still has for an acceleration from rest.
   */
  private ownTail(done: boolean, c0: number, c1: number, x: number, y: number, heading: number, speed: number): void {
    this.pose.rootPos.set(this.aOut.rootPos);
    this.pose.rootRot.set(this.aOut.rootRot);
    this.pose.local.set(this.aOut.local);
    this.contact[0] = c0;
    this.contact[1] = c1;
    this.heelUp[0] = 0;
    this.heelUp[1] = 0;
    this.slipOn[0] = 0;
    this.slipOn[1] = 0;
    this.boundTurns();
    forwardKinematics(this.skel, this.pose, this.fk);
    this.saveHistory();
    if (done) {
      this.reset(x, y, heading);
      this.pSpeed = speed;
      this.speed = speed;
    }
  }

  /** Ankle world position of foot f (0 left, 1 right) after the last step. */
  ankleX(f: number): number {
    return this.fk.pos[FOOT_ANKLE[f]! * 3]!;
  }
  ankleY(f: number): number {
    return this.fk.pos[FOOT_ANKLE[f]! * 3 + 1]!;
  }
  ankleZ(f: number): number {
    return this.fk.pos[FOOT_ANKLE[f]! * 3 + 2]!;
  }

  // ------------------------------------------------------------------ internals

  /** Ankle height that keeps the foot on the ground at this pitch: on the heel when the toe is up, on the toe when it is down. */
  private groundAnkleZ(pitch: number): number {
    if (pitch < 0) return this.ankleH * Math.cos(pitch) - LOCO.heelBack * this.k * Math.sin(pitch);
    return this.toeFwd * Math.sin(pitch) + this.ankleH * Math.cos(pitch);
  }

  /** Ground distance from the ankle to the ball of the foot at this pitch. */
  private ballReach(pitch: number): number {
    return this.toeFwd * Math.cos(pitch) - this.ankleH * Math.sin(pitch);
  }

  /** A foot is put down with its ankle as the locked point (heel first, or a standing foot). */
  private plantAnkleLock(f: number): void {
    this.heelFirst[f] = 1;
    this.ballLocked[f] = 0;
    this.heelUp[f] = 0;
  }

  /** The ball of foot f becomes the locked point, where it is now. */
  private lockBall(f: number): void {
    const yaw = this.footYaw[f]!;
    const r = this.ballReach(this.footPitch[f]!);
    this.ballLocked[f] = 1;
    this.ballSpot[f * 2] = this.ankle[f * 3]! + Math.cos(yaw) * r;
    this.ballSpot[f * 2 + 1] = this.ankle[f * 3 + 1]! + Math.sin(yaw) * r;
  }

  /** Put the planted foot's ankle where its locked point and pitch say. */
  private placePlanted(f: number, pitch: number): void {
    this.footPitch[f] = pitch;
    if (this.ballLocked[f]) {
      const yaw = this.footYaw[f]!;
      const r = this.ballReach(pitch);
      this.ankle[f * 3] = this.ballSpot[f * 2]! - Math.cos(yaw) * r;
      this.ankle[f * 3 + 1] = this.ballSpot[f * 2 + 1]! - Math.sin(yaw) * r;
    }
    this.ankle[f * 3 + 2] = this.groundAnkleZ(pitch);
  }

  /** Planted foot pitch at stance progress u (0 = landing, 1 = lift-off). */
  private stancePitch(u: number, w: number, fade: number): number {
    const L = LOCO;
    let walk: number;
    if (u < 0.15) walk = lerp(L.pitchLandWalk, 0, smooth(u / 0.15));
    else if (u < 0.5) walk = 0;
    else {
      const t = (u - 0.5) / 0.5;
      walk = L.pitchOffWalk * t * t;
    }
    let run: number;
    const h = L.heelOffRun;
    if (u < h) run = lerp(L.pitchLandRun, L.pitchMidRun, smooth(u / h));
    else {
      const t = (u - h) / (1 - h);
      run = lerp(L.pitchMidRun, L.pitchOffRun, t * (0.6 + 0.4 * t));
    }
    return lerp(walk, run, w) * fade;
  }

  private landPitch(w: number, fade: number): number {
    return lerp(LOCO.pitchLandWalk, LOCO.pitchLandRun, w) * fade;
  }

  private liftHeight(v: number, w: number, fade: number): number {
    const L = LOCO;
    const sprint = clamp((v - 4.5) / 4, 0, 1);
    const run = v < 4.5 ? lerp(L.liftWalk, L.liftJog, clamp((v - 1.8) / 2.7, 0, 1)) : lerp(L.liftJog, L.liftSprint, sprint);
    return lerp(L.liftWalk, run, w) * fade * this.k;
  }

  /**
   * Foot f leaves the ground. `at` is the phase of the exact lift-off moment (at most the current phase); the sim
   * position is backed up to that moment along the line of travel, so the swing starts where the stance ended.
   */
  private liftOff(f: number, ph: number, at: number, x: number, y: number, ch: number, sh: number, stride: number, offPitch: number): void {
    const lp = Math.min(at, ph, 0.9);
    const back = Math.max(0, ph - lp) * stride;
    this.contact[f] = 0;
    this.heelUp[f] = 0;
    this.settling[f] = 0;
    this.liftPhase[f] = lp;
    this.liftPos[f * 3] = this.ankle[f * 3]!;
    this.liftPos[f * 3 + 1] = this.ankle[f * 3 + 1]!;
    this.liftPos[f * 3 + 2] = this.ankle[f * 3 + 2]!;
    this.liftRel[f * 2] = this.ankle[f * 3]! - (x - ch * back);
    this.liftRel[f * 2 + 1] = this.ankle[f * 3 + 1]! - (y - sh * back);
    this.liftPitch[f] = this.footPitch[f]!;
    this.liftYaw[f] = this.footYaw[f]!;
    this.swingYawT[f] = this.footYaw[f]!;
    this.offPitch[f] = Math.max(this.footPitch[f]!, offPitch);
    this.liftPelvis[f] = this.havePelvis ? this.pelvisZ : this.rest;
  }

  /** Standing: foot f's spot beside the pelvis (x, y), into v3. */
  private standSpot(f: number, x: number, y: number, ch: number, sh: number): void {
    const lat = sideOf(f) * LOCO.footHalfWidthWalk * this.k;
    this.v3[0] = x - sh * lat;
    this.v3[1] = y + ch * lat;
  }

  private startSettle(f: number, x: number, y: number, ch: number, sh: number): void {
    this.standSpot(f, x, y, ch, sh);
    const d = Math.hypot(this.v3[0]! - this.ankle[f * 3]!, this.v3[1]! - this.ankle[f * 3 + 1]!);
    this.contact[f] = 0;
    this.heelUp[f] = 0;
    this.settling[f] = 1;
    this.settleT[f] = 0;
    this.settleDur[f] = clamp(LOCO.settleMin + d * 0.4, LOCO.settleMin, LOCO.settleMax);
    this.liftPos[f * 3] = this.ankle[f * 3]!;
    this.liftPos[f * 3 + 1] = this.ankle[f * 3 + 1]!;
    this.liftPos[f * 3 + 2] = this.ankle[f * 3 + 2]!;
    this.liftPitch[f] = this.footPitch[f]!;
    this.liftYaw[f] = this.footYaw[f]!;
  }

  /** Feet while he stands: finish any step in the air, settle a foot left far from its spot, flatten planted feet. */
  private standFeet(x: number, y: number, heading: number): void {
    const L = LOCO;
    const dt = L.dt;
    const ch = Math.cos(heading);
    const sh = Math.sin(heading);
    // a foot in the air (the stop caught it mid-swing) finishes its step to its standing spot
    for (let f = 0; f < 2; f++) if (!this.contact[f] && !this.settling[f]) this.startSettle(f, x, y, ch, sh);
    this.settleWait = Math.max(0, this.settleWait - dt);
    if (!this.settling[0] && !this.settling[1] && this.settleWait <= 0) {
      // both down: the foot furthest from its spot steps, if it is too far (or turned too far)
      let worst = -1;
      let worstD = 0;
      for (let f = 0; f < 2; f++) {
        this.standSpot(f, x, y, ch, sh);
        const d = Math.hypot(this.v3[0]! - this.ankle[f * 3]!, this.v3[1]! - this.ankle[f * 3 + 1]!);
        const twist = Math.abs(wrapPi(this.footYaw[f]! - (heading + sideOf(f) * L.toeOut)));
        const need = d > L.settleTol * this.k || twist > 25 * DEG ? d + twist : 0;
        if (need > worstD) {
          worstD = need;
          worst = f;
        }
      }
      if (worst >= 0) this.startSettle(worst, x, y, ch, sh);
    }
    for (let f = 0; f < 2; f++) {
      const o = f * 3;
      if (this.settling[f]) {
        this.settleT[f] = this.settleT[f]! + dt;
        const s = clamp(this.settleT[f]! / this.settleDur[f]!, 0, 1);
        const e = smooth(s);
        this.standSpot(f, x, y, ch, sh);
        const targetYaw = heading + sideOf(f) * L.toeOut;
        this.footYaw[f] = this.liftYaw[f]! + wrapPi(targetYaw - this.liftYaw[f]!) * e;
        const pitch = this.liftPitch[f]! * (1 - e);
        this.footPitch[f] = pitch;
        this.ankle[o] = lerp(this.liftPos[o]!, this.v3[0]!, e);
        this.ankle[o + 1] = lerp(this.liftPos[o + 1]!, this.v3[1]!, e);
        let z = lerp(this.liftPos[o + 2]!, this.groundAnkleZ(0), e) + L.settleLift * this.k * Math.sin(Math.PI * s);
        const toeZ = z - this.toeFwd * Math.sin(pitch) - this.ankleH * Math.cos(pitch);
        const heelZ = z + L.heelBack * this.k * Math.sin(pitch) - this.ankleH * Math.cos(pitch);
        const low = Math.min(toeZ, heelZ);
        if (low < 0) z -= low;
        this.ankle[o + 2] = z;
        if (s >= 1) {
          this.settling[f] = 0;
          this.contact[f] = 1;
          this.landedNow[f] = 1;
          this.ankle[o] = this.v3[0]!;
          this.ankle[o + 1] = this.v3[1]!;
          this.footYaw[f] = targetYaw;
          this.footPitch[f] = 0;
          this.ankle[o + 2] = this.groundAnkleZ(0);
          this.plantAnkleLock(f);
          this.settleWait = L.settleGap;
        }
      } else {
        // a planted foot lowers its heel (around the ball, if the ball is the locked point)
        const p = this.footPitch[f]!;
        this.placePlanted(f, p - p * (1 - Math.exp(-dt / 0.08)));
      }
    }
  }

  /** He starts to move after standing: pick the phase so the right foot lifts first and the other carries him. */
  private resumeGait(x: number, y: number, ch: number, sh: number, duty: number, stride: number): void {
    let air = -1;
    for (let f = 0; f < 2; f++) if (!this.contact[f]) air = f;
    // (Milestone 3: both in the air, the higher one goes on and the lower one is put down)
    if (!this.contact[0] && !this.contact[1]) air = this.ankle[2]! > this.ankle[5]! ? 0 : 1;
    let lift: number;
    if (air >= 0) lift = air;
    else {
      // the foot further behind along the new heading lifts first (left if level)
      const a0 = (this.ankle[0]! - x) * ch + (this.ankle[1]! - y) * sh;
      const a1 = (this.ankle[3]! - x) * ch + (this.ankle[4]! - y) * sh;
      lift = a1 < a0 - 0.02 * this.k ? 1 : 0;
    }
    // dribbling: the simulation's clock starts with the foot that is not his strong foot lifting first (unless a foot is
    // still in the air from a stop: that one goes on, as putting it down where it is in the air would drop it to the
    // grass in one step; the clock then catches the simulation's up over the next steps)
    const dv = this.dView;
    if (dv && dv.lock && this.kickMode === 0 && air < 0) lift = 1 - dv.strongFoot;
    const liftPh = 0.5 + duty / 2;
    this.phase = frac(liftPh - 0.5 * lift);
    for (let f = 0; f < 2; f++) {
      this.footPhase[f] = frac(this.phase + 0.5 * f);
      if (f === lift) this.liftOff(f, liftPh, liftPh, x, y, ch, sh, stride, this.footPitch[f]!);
      else if (!this.contact[f]) {
        // (both were in the air: put this one down where it is)
        this.contact[f] = 1;
        this.landedNow[f] = 1;
        this.settling[f] = 0;
        this.plantAnkleLock(f);
      }
    }
  }

  private solvePose(x: number, y: number, heading: number, v: number, dist: number): void {
    const L = LOCO;
    const k = this.k;
    const dt = L.dt;
    const moving = dist > 1e-9;
    const standingNow = !moving && v < 1e-6;
    this.landedNow[0] = 0;
    this.landedNow[1] = 0;
    // speeding up hard: quick short steps, the run style from the first step (exactly 0 at a steady speed)
    const accelShare = standingNow ? 0 : smooth((this.accel - L.accelFrom) / (L.accelFull - L.accelFrom));
    // braking hard or turning sharply: the same quick, short steps (players chop their steps to stop and to turn)
    const brakeShare = standingNow ? 0 : smooth((-this.accel - L.accelFrom) / (L.accelFull - L.accelFrom));
    const turnShare = standingNow ? 0 : smooth((Math.abs(this.turnRate) - L.plantFrom) / (L.plantTo - L.plantFrom));
    const quick = Math.max(accelShare, brakeShare, turnShare);
    // The clock's stride: exactly the simulation's (src/motion/gait.ts quickStepLength), so the two clocks agree.
    const rateClock = lerp(stepRate(v), startStepRate(v), quick);
    const strideClock = 2 * (rateClock > 1e-9 ? Math.max(GAIT.minStepLength, v / rateClock) : GAIT.minStepLength);
    // The shape of the gait (stride, ground time, walk-to-run blend, lift, lean of the swing) follows the same numbers,
    // eased (`shapeTime`): in a match the speed and the turn come in jolts (a collision cuts the speed in one step, a
    // computer player re-aims every few steps), and a shape rebuilt from scratch each step would throw a foot in the
    // air back and forth. At a steady speed the eased numbers are the plain ones.
    if (!this.haveShape) {
      this.shapeV = v;
      this.shapeAccel = accelShare;
      this.shapeBrake = brakeShare;
      this.shapeTurn = turnShare;
      this.shapeAccelV = this.accel;
      this.haveShape = true;
    } else {
      const se = 1 - Math.exp(-dt / L.shapeTime);
      this.shapeV += (v - this.shapeV) * se;
      this.shapeAccel += (accelShare - this.shapeAccel) * se;
      this.shapeBrake += (brakeShare - this.shapeBrake) * se;
      this.shapeTurn += (turnShare - this.shapeTurn) * se;
      this.shapeAccelV += ((standingNow ? 0 : this.accel) - this.shapeAccelV) * se;
    }
    const vs = this.shapeV;
    const quickS = Math.max(this.shapeAccel, this.shapeBrake, this.shapeTurn);
    const rate = lerp(stepRate(vs), startStepRate(vs), quickS);
    const len = rate > 1e-9 ? Math.max(GAIT.minStepLength, vs / rate) : GAIT.minStepLength;
    const duty = lerp(dutyFactor(vs), startDutyFactor(vs), this.shapeAccel) * (1 + (this.dutyK - 1) * gaitBlend(vs));
    const w = Math.max(gaitBlend(vs), this.shapeAccel, this.shapeTurn);
    const fade = clamp(vs / L.fadeSpeed, 0, 1);
    const sprint = clamp((vs - 4.5) / 4, 0, 1);
    const sprintW = smooth((vs - L.sprintFrom) / (L.sprintTo - L.sprintFrom));
    this.speed = v;
    this.stepLen = len;
    this.duty = duty;
    this.blend = w;

    const ch = Math.cos(heading);
    const sh = Math.sin(heading);
    const stride = 2 * len;
    const land = lerp(L.landAheadWalk, L.landAheadRun, w) * duty * stride;
    const halfWidth = lerp(L.footHalfWidthWalk, L.footHalfWidthRun, w) * k;

    // ---- lean: tan(angle) = acceleration / g, towards where the body is pushed; capped, eased by a spring
    let tF = 0;
    let tL = 0;
    if (!standingNow) {
      const aF = this.accel;
      tF = Math.atan(aF / L.gravity);
      if (aF > 0) tF *= 1 - L.leanRiseFade * Math.min(1, (v / L.sprintTo) ** 2);
      tL = Math.atan((v * this.turnRate) / L.gravity);
      const m = Math.hypot(tF, tL);
      if (m > L.leanMax) {
        tF *= L.leanMax / m;
        tL *= L.leanMax / m;
      }
    }
    const wn = L.leanFreq;
    this.leanFv += (wn * wn * (tF - this.leanForward) - 2 * wn * this.leanFv) * dt;
    this.leanForward += this.leanFv * dt;
    this.leanLv += (wn * wn * (tL - this.leanLeft) - 2 * wn * this.leanLv) * dt;
    this.leanLeft += this.leanLv * dt;
    // the feet go where the tilt puts them: behind when leaning forward, outside a turn
    const hipH =
      this.rest * (lerp(L.pelvisWalk, L.pelvisJog, w) - (L.pelvisJog - L.pelvisSprint) * sprint) * Math.cos(Math.hypot(this.leanForward, this.leanLeft));
    let offAhead = -hipH * Math.tan(this.leanForward);
    if (offAhead > 0 && this.shapeAccelV < -1) {
      // braking: never land further past the point where he will stop than a little
      const stopDist = (vs * vs) / (2 * -this.shapeAccelV);
      offAhead = Math.min(offAhead, Math.max(0, stopDist + L.stopMargin * k - land));
    }
    // running: the lean moves the stance, but the stance must stay within the leg's reach at both ends (the pelvis's
    // planned height, the foot on its toe at lift-off), or the pelvis would have to drop suddenly as a foot lifts
    if (w > 0 && !standingNow) {
      const legLen = this.thigh + this.shank;
      const sprint0 = clamp((vs - 4.5) / 4, 0, 1);
      const hip = this.rest * (lerp(L.pelvisWalk, L.pelvisJog, w) - (L.pelvisJog - L.pelvisSprint) * sprint0);
      const rl = lerp(L.reachStance, L.reachLandRun, w) * legLen;
      const rb = lerp(L.reachStance, L.reachLiftRun, w) * legLen;
      const dl = hip - this.groundAnkleZ(this.landPitch(w, fade));
      // at lift-off the heel is up: the ankle has risen and moved forward round the ball of the foot
      const liftPitch = lerp(L.pitchOffWalk, L.pitchOffRun, w) * fade;
      const db = hip - this.groundAnkleZ(liftPitch);
      const gain = Math.max(0, this.ballReach(this.landPitch(w, fade)) - this.ballReach(liftPitch));
      const maxAhead = 0.97 * Math.sqrt(Math.max(0, rl * rl - dl * dl));
      const maxBehind = 0.97 * Math.sqrt(Math.max(0, rb * rb - db * db));
      const lo = duty * stride - gain - maxBehind;
      const ahead = land + offAhead;
      const fit = lo <= maxAhead ? clamp(ahead, lo, maxAhead) : (lo + maxAhead) / 2;
      offAhead += (fit - ahead) * w;
    }
    const offLeft = -hipH * Math.tan(this.leanLeft) * 1.04;
    const plant = smooth((Math.abs(this.turnRate) - L.plantFrom) / (L.plantTo - L.plantFrom)) * fade;
    const outside = this.turnRate > 0 ? 1 : 0; // turning left: the right foot is outside
    for (let f = 0; f < 2; f++) {
      this.landAhead[f] = land + offAhead + 0.018 * k * fade * (brakeShare - accelShare);
      this.landLeft[f] = sideOf(f) * halfWidth + offLeft;
      if (f === outside) this.landLeft[f] = this.landLeft[f]! - Math.sign(this.turnRate) * L.plantWide * k * plant;
    }
    // a landing foot is turned into the turn it will make while down
    const stanceTime = vs > 0.1 ? (duty * stride) / vs : 0;
    const yawLead = clamp(this.turnRate * stanceTime * L.footTurnLead, -25 * DEG, 25 * DEG);

    const pose = this.pose;
    // ---- a foot in the air turns with him (Milestone 3): when he turns, the free leg is carried round with his body,
    // from where it left the ground, instead of staying behind in the world and twisting the hip by the whole turn. In a
    // match the simulation turns him up to 13 degrees a step. Only quick turns (`carryFrom` to `carryFull` a step): a
    // gentle curve keeps the swing as it was.
    const carry = smooth((Math.abs(this.dHeading) - L.carryFrom) / (L.carryFull - L.carryFrom)) * this.dHeading;
    if (carry !== 0 && this.kickMode === 0) {
      const cd = Math.cos(carry);
      const sd = Math.sin(carry);
      for (let f = 0; f < 2; f++) {
        if (this.contact[f]) continue;
        const o = f * 3;
        const rx = this.liftPos[o]! - x;
        const ry = this.liftPos[o + 1]! - y;
        this.liftPos[o] = x + cd * rx - sd * ry;
        this.liftPos[o + 1] = y + sd * rx + cd * ry;
        const lx = this.liftRel[f * 2]!;
        const ly = this.liftRel[f * 2 + 1]!;
        this.liftRel[f * 2] = cd * lx - sd * ly;
        this.liftRel[f * 2 + 1] = sd * lx + cd * ly;
        this.liftYaw[f] = this.liftYaw[f]! + carry;
      }
    }
    // ---- the kick (step 4): it takes over the feet and the pelvis from the press (standing) or the release
    this.updateKickMode(v, standingNow);
    // ---- celebrations (step 6): start a waiting one, step the jump's phases, ease an overlay out
    this.updateCelebration(x, y, v, standingNow);
    const jumping = this.jumpPhase >= JUMP_PHASE.crouch;
    // ---- feet
    // which feet the gait moves: both, or during a kick none (the kick owns them) or, after contact at a run, only the
    // plant foot (it runs on in the gait's own stance and swing while the kicking foot finishes its follow-through)
    const gaitMask = this.kickMode === 0 ? 3 : this.kGaitP ? 1 << (1 - this.kickFoot) : 0;
    if (jumping) {
      // the jump owns the feet and the pelvis (jumpBody, below); the gait clock keeps running for the arms' sake
      this.standing = true;
      this.standTime += dt;
      if (moving) this.phase = frac(this.phase + dist / strideClock);
    } else if (this.kickMode !== 0 && gaitMask === 0) {
      // the gait clock keeps running under the kick (the arms' swing reads it); the kick owns the feet
      if (moving) this.phase = frac(this.phase + dist / strideClock);
    } else if (standingNow && this.kickMode === 0) {
      this.standing = true;
      this.standTime += dt;
      this.standFeet(x, y, heading);
    } else {
      if (this.standing && this.kickMode === 0) {
        this.standing = false;
        this.standTime = 0;
        this.resumeGait(x, y, ch, sh, duty, stride);
      }
      // the gait clock and each foot's contact
      // (braking, the clock never runs slower than quick steps in time, so no foot hangs in the air as he slows)
      // (after a kick at a run the clock runs quicker until the kicking foot is down, so it lands within a normal step
      // instead of hanging out in front of him)
      const quickClock = this.kGaitP ? this.afterClock(v) : 1;
      if (moving) {
        const adv = quickClock * Math.max(dist / strideClock, (brakeShare * L.brakeStepRate * dt) / 2);
        // dribbling: this clock follows the simulation's, by at most half a step's gain extra a step, never backwards
        let catchUp = 0;
        const dv = this.dView;
        if (dv && dv.lock && this.kickMode === 0) {
          let err = dv.phase - frac(this.phase + adv);
          err -= Math.round(err);
          this.phaseError = err;
          catchUp = clamp(err, -DRIBBLE.catchUp * adv, DRIBBLE.catchUp * adv);
        }
        // (Milestone 4: never more than `clockStep` of a stride a step. The clock runs on distance, and a collision can push a
        // player who stands, whose stride is the shortest there is, a quarter of a stride in one step: a foot would lift
        // and land again in that step, and the arms swing a quarter of their swing.)
        this.phase = frac(this.phase + Math.min(adv + catchUp, L.clockStep));
      }
      const phase = this.phase;
      const offDesign = lerp(L.pitchOffWalk, L.pitchOffRun, w) * fade;
      for (let f = 0; f < 2; f++) {
        const prev = this.footPhase[f]!;
        const ph = frac(phase + 0.5 * f);
        this.footPhase[f] = ph;
        const wrapped = moving && ph < prev;
        this.kWrapped[f] = wrapped ? 1 : 0;
        if (!(gaitMask & (1 << f))) continue;
        if (this.contact[f]) {
          if (moving && !wrapped && ph >= duty) {
            // toe-off: the foot leaves from its full push-off (heel up round the ball), not from the last step's pose
            this.placePlanted(f, this.stancePitch(1, this.heelFirst[f] ? w : Math.max(w, this.plantW[f]!), fade));
            this.liftOff(f, ph, duty, x, y, ch, sh, strideClock, offDesign);
          }
        } else if (wrapped) {
          // touch-down: lock where the pelvis was at the exact moment of landing (ph past it), plus the landing offset
          const ahead = this.landAhead[f]! - ph * strideClock;
          const lat = this.landLeft[f]!;
          this.contact[f] = 1;
          this.landedNow[f] = 1;
          this.ankle[f * 3] = x + ch * ahead - sh * lat;
          this.ankle[f * 3 + 1] = y + sh * ahead + ch * lat;
          const yawWas = this.footYaw[f]! + this.dHeading;
          this.footYaw[f] = yawWas + clamp(wrapPi(heading + sideOf(f) * L.toeOut + yawLead - yawWas), -L.footYawStep, L.footYawStep);
          // the pitch it has on this first planted step (the landing was a moment ago), so the locked point and the
          // heel-rise cap are measured from where the foot is first seen down
          this.footPitch[f] = this.stancePitch(clamp(ph / Math.max(duty, 1e-6), 0, 1), w, fade);
          if (w < 0.5) this.plantAnkleLock(f);
          else {
            this.heelFirst[f] = 0;
            this.heelUp[f] = 0;
            this.lockBall(f);
          }
          this.plantW[f] = w;
        }
      }
      // planted feet: pitch, and the ankle placed from the locked point
      for (let f = 0; f < 2; f++) {
        if (!this.contact[f] || !(gaitMask & (1 << f))) continue;
        const u = clamp(this.footPhase[f]! / Math.max(duty, 1e-6), 0, 1);
        if (!this.ballLocked[f] && this.heelFirst[f] && u >= 0.5) this.lockBall(f);
        if (u >= (this.heelFirst[f] ? 0.5 : L.heelOffRun)) this.heelUp[f] = 1;
        // (Milestone 3: a foot that came down on the ball of the foot keeps a running foot's roll through its stance even if
        // he slows to a walk meanwhile, as when the simulation stops him dead: rolling it back towards a walking heel strike
        // round the locked ball would slide the ankle)
        this.placePlanted(f, this.stancePitch(u, this.heelFirst[f] ? w : Math.max(w, this.plantW[f]!), fade));
      }
      // a planted foot twisted too far from where he now faces lifts early
      for (let f = 0; f < 2; f++) {
        if (!this.contact[f] || !moving || !(gaitMask & (1 << f))) continue;
        const twist = Math.abs(wrapPi(this.footYaw[f]! - sideOf(f) * L.toeOut - heading));
        if (twist > L.maxTwist) this.liftOff(f, this.footPhase[f]!, this.footPhase[f]!, x, y, ch, sh, stride, this.footPitch[f]!);
      }
    }

    // ---- pelvis rotation
    const phase = this.phase;
    const duty2 = this.standing ? dutyFactor(0) : duty;
    const midPhase = phase - duty2 / 2; // left foot mid-stance
    const turnOsc = -fade * lerp(L.pelvisTurnWalk, L.pelvisTurnRun, w) * Math.cos(TAU * (phase + 0.25 - duty2 / 2));
    let roll = fade * lerp(L.pelvisTiltWalk, L.pelvisTiltRun, w) * Math.cos(TAU * midPhase);
    const lean = fade * (lerp(L.leanWalk, L.leanRun, w) + L.leanSprintExtra * sprint);
    // standing life: a slow weight shift (the hip of the weighted leg rises) and breathing
    const idle = this.standing ? smooth((this.standTime - L.idleDelay) / L.idleRamp) : 0;
    const shiftWave = Math.sin((TAU * this.standTime) / L.idleShiftPeriod);
    const breath = Math.sin((TAU * this.standTime) / L.breathPeriod);
    roll += idle * L.idleHip * shiftWave;
    // (Round 7: stood a while, a tired man bends over, hands on his knees, or puts them on his hips; so do some far from play)
    const wantRest = this.standing && !jumping && this.kickMode === 0 && this.celebWeight === 0 && this.pointWeight === 0 && this.body.throwWeight === 0 &&
      this.standTime > 0.7 && !this.kView?.canKick && !this.dView?.lock && (this.fatigue > 0.3 || (this.sHips && this.far && this.standTime > 2.5));
    if (this.restW === 0 && wantRest) this.restKind = this.fatigue > 0.7 ? 1 : 0;
    this.restW = clamp(this.restW + (wantRest ? 1 / 36 : -1 / 14), 0, 1);
    const knees = this.restKind === 1 ? smooth(this.restW) : 0;
    quatFromYawPitchRoll(pose.rootRot, 0, heading + turnOsc, 0.3 * lean + this.leanForward + 0.38 * knees, roll - this.leanLeft);

    this.gaitYaw = heading + turnOsc;
    const kicking = this.kickMode !== 0;
    if (kicking) this.kickBody(x, y, heading, v, dist, w, fade, duty, strideClock, standingNow);
    if (jumping) this.jumpBody(x, y, heading);
    // the gait's swinging feet (after a kick's exit this step, the kick has already placed everything)
    const swingMask = kicking ? gaitMask : 3;
    // the strong foot reaches for the ball on its push stride while he dribbles (fades with a held button or a lost ball)
    const dv = this.dView;
    const wantTouch = dv !== null && dv.lock && dv.touch && this.kickMode === 0 && !this.standing;
    this.touchW = clamp(this.touchW + (wantTouch ? 1 : -1) / DRIBBLE.fadeSteps, 0, 1);
    if (swingMask !== 0) {
    // ---- swinging feet: from the lift-off spot towards the predicted landing spot, on an arc
    if (!this.standing) {
      const lift = this.liftHeight(vs, w, fade) * (1 + (this.sKnee - 1 - 0.22 * this.fatigue) * w);
      const landPitch = this.landPitch(w, fade);
      const landZ = this.groundAnkleZ(landPitch);
      const hipZ = this.havePelvis ? this.pelvisZ : this.rest * L.pelvisSprint;
      for (let f = 0; f < 2; f++) {
        if (this.contact[f] || !(swingMask & (1 << f))) continue;
        const ph = this.footPhase[f]!;
        const lp = this.liftPhase[f]!;
        const s = clamp((ph - lp) / (1 - lp), 0, 1);
        this.swingS[f] = s;
        const lat = this.landLeft[f]!;
        const la = this.landAhead[f]!;
        const o = f * 3;
        // walking: anchored to the ground, eased out of and into the footprints
        const eWalk = swingEase(s, L.swingRampWalk);
        const ahead = (1 - ph) * stride + la;
        const walkX = lerp(this.liftPos[o]!, x + ch * ahead - sh * lat, eWalk);
        const walkY = lerp(this.liftPos[o + 1]!, y + sh * ahead + ch * lat, eWalk);
        // running: planned relative to the body; the foot leaves with the body and sweeps back a little before landing
        const eRun = s * s * (3 - 2 * s);
        const paw = -L.pawBack * (1 - lp) * stride * (s * s * s - s * s);
        const relX = ch * la - sh * lat;
        const relY = sh * la + ch * lat;
        let ax = lerp(walkX, x + lerp(this.liftRel[f * 2]!, relX, eRun) + ch * paw, w);
        let ay = lerp(walkY, y + lerp(this.liftRel[f * 2 + 1]!, relY, eRun) + sh * paw, w);
        const e = lerp(eWalk, eRun, w);
        // walking: a low, even arc; running: the heel rises early behind, then the knee drives forward
        const shapeWalk = Math.sin(Math.PI * s);
        const shapeRun = RUN_LIFT_NORM * Math.pow(s, RUN_LIFT_A) * Math.pow(1 - s, RUN_LIFT_B);
        let z = lerp(this.liftPos[o + 2]!, landZ, e) + lift * lerp(shapeWalk, shapeRun, w);
        // sprinting: mid-swing the leg follows thigh and knee curves (heel high behind, then the knee up in front)
        const ms = sprintW * w * smooth(s / 0.3) * smooth((1 - s) / 0.3);
        if (ms > 0) {
          const th = keyCurve(SPRINT_S, SPRINT_THIGH, s) * DEG;
          const kn = keyCurve(SPRINT_S, SPRINT_KNEE, s) * DEG;
          const fwd = this.thigh * Math.sin(th) + this.shank * Math.sin(th - kn);
          const down = this.thigh * Math.cos(th) + this.shank * Math.cos(th - kn);
          const hx = x - sh * sideOf(f) * this.hipHalf;
          const hy = y + ch * sideOf(f) * this.hipHalf;
          const cur = (ax - hx) * ch + (ay - hy) * sh;
          const d = (fwd - cur) * ms;
          ax += ch * d;
          ay += sh * d;
          z = lerp(z, hipZ - down, ms);
        }
        // the wind-up (step 4): while a shot is held at a run, the kicking leg's swing is cocked, the thigh kept back
        // and the heel high, through the first part of the swing; let go then, the down-swing starts from there
        const cock = this.cockAmount(f, v) * smooth(s / 0.25) * (1 - smooth((s - 0.5) / 0.35));
        if (cock > 0) {
          ax -= ch * KICK.cockBack * k * cock;
          ay -= sh * KICK.cockBack * k * cock;
          z += KICK.cockUp * k * cock;
        }
        // the toe keeps pointing down just after lift-off (the rest of the push-off), then comes up for landing
        const flick = Math.max(0, this.offPitch[f]! - this.liftPitch[f]!) * smooth(s / 0.15) * (1 - smooth((s - 0.15) / 0.4));
        const pitch = lerp(this.liftPitch[f]!, landPitch, lerp(smooth(s / 0.65), e, w)) + flick;
        // (the target followed without wrapping, so a turn of more than half a circle while the foot is up cannot
        // flip it to the other side)
        const targetYaw = this.swingYawT[f]! + wrapPi(heading + sideOf(f) * L.toeOut + yawLead - this.swingYawT[f]!);
        this.swingYawT[f] = targetYaw;
        // (a foot in the air turns with him, and on top of that at most `footYawStep` a step: the simulation can turn him 13
        // degrees in one step, back the other way on the next, and the lead into the turn comes on top)
        const yawNow = this.footYaw[f]! + this.dHeading;
        this.footYaw[f] = yawNow + clamp(wrapPi(this.liftYaw[f]! + (targetYaw - this.liftYaw[f]!) * e - yawNow), -L.footYawStep, L.footYawStep);
        this.footPitch[f] = pitch;
        // the dribble touch (step 5): on the push stride the strong foot's swing passes through the ball
        this.touchBw[f] = 0;
        if (this.touchW > 0 && dv !== null && f === dv.strongFoot) {
          const bw = this.touchW * touchBump(this.footPhase[f]!, lp, dv.pushPhase);
          this.touchBw[f] = bw;
          if (bw > 0) {
            this.touchTarget(f, x, y, ch, sh, dv, this.footYaw[f]!, pitch);
            ax += (this.v3[0]! - ax) * bw;
            ay += (this.v3[1]! - ay) * bw;
            z += (this.v3[2]! - z) * bw;
          }
        }
        this.ankle[o] = ax;
        this.ankle[o + 1] = ay;
        // never through the grass: neither toe nor heel below the ground
        const toeZ = z - this.toeFwd * Math.sin(pitch) - this.ankleH * Math.cos(pitch);
        const heelZ = z + LOCO.heelBack * k * Math.sin(pitch) - this.ankleH * Math.cos(pitch);
        const low = Math.min(toeZ, heelZ);
        if (low < 0) z -= low;
        this.ankle[o + 2] = z;
      }
    }

    }
    if (!kicking && !jumping) {
    // ---- pelvis position: sway over the standing foot, bob, over the feet when standing, never higher than a planted
    // leg can reach
    const sway = fade * lerp(L.swayWalk, L.swayRun, w) * k * Math.cos(TAU * midPhase);
    let wantX = 0;
    let wantY = 0;
    if (this.standing) {
      // the weight over the feet (a settling foot counts where it will land), shifting slowly from foot to foot
      let mx = 0;
      let my = 0;
      for (let f = 0; f < 2; f++) {
        if (this.settling[f]) {
          this.standSpot(f, x, y, ch, sh);
          mx += this.v3[0]! / 2;
          my += this.v3[1]! / 2;
        } else {
          mx += this.ankle[f * 3]! / 2;
          my += this.ankle[f * 3 + 1]! / 2;
        }
      }
      const shift = idle * L.idleShift * k * shiftWave;
      wantX = mx - x - sh * shift - ch * 0.09 * k * knees;
      wantY = my - y + ch * shift - sh * 0.09 * k * knees;
    }
    const sEase = 1 - Math.exp(-dt / L.standShiftTime);
    this.offX += (wantX - this.offX) * sEase;
    this.offY += (wantY - this.offY) * sEase;
    const rx = x - sh * sway + this.offX;
    const ry = y + ch * sway + this.offY;
    const bobWave = Math.cos(2 * TAU * midPhase);
    const runBob = lerp(L.bobJog, L.bobSprint, sprint);
    const bob = fade * k * ((1 - w) * L.bobWalk - w * runBob * this.sBob) * bobWave;
    const leanTilt = Math.hypot(this.leanForward, this.leanLeft);
    const brake = smooth(-this.accel / L.brakeFull) * (this.standing ? 0 : 1);
    const base = this.rest * (lerp(L.pelvisWalk, L.pelvisJog, w) - (L.pelvisJog - L.pelvisSprint) * sprint) * Math.cos(leanTilt);
    const designed = base + bob - L.brakeDrop * k * brake - (0.025 * this.fatigue * w * fade + 0.11 * knees) * k;
    const legLen = this.thigh + this.shank;
    const liftReach = lerp(L.reachStance, L.reachLiftRun, w);
    const landReachShare = lerp(L.reachStance, L.reachLandRun, w);
    let rz = designed;
    let capZ = Infinity;
    // (Milestone 3: what the feet in the air ask of the pelvis is gathered apart: it is a forecast of the landing, and it
    // lowers the pelvis at most `swingFall` a step. A planted leg's limit still applies at once, so a planted foot holds.)
    let swingCap = Infinity;
    for (let f = 0; f < 2; f++) {
      const planted = this.contact[f] === 1;
      const u = planted && !this.standing ? clamp(this.footPhase[f]! / Math.max(duty, 1e-6), 0, 1) : planted ? 0.5 : 1;
      const reach =
        (planted ? (u < 0.5 ? lerp(landReachShare, L.reachStance, smooth(u / 0.5)) : lerp(L.reachStance, liftReach, smooth((u - 0.5) / 0.5))) : liftReach) * legLen;
      rotateVec(this.v3, 0, pose.rootRot, 0, 0, sideOf(f) * this.hipHalf, 0);
      const hx = rx + this.v3[0]! - this.ankle[f * 3]!;
      const hy = ry + this.v3[1]! - this.ankle[f * 3 + 1]!;
      const hd = Math.hypot(hx, hy);
      const zMax = hd < reach ? this.ankle[f * 3 + 2]! + Math.sqrt(reach * reach - hd * hd) - this.v3[2]! : -Infinity;
      if (planted) capZ = Math.min(capZ, zMax);
      const goX = this.backX !== 0 || this.backY !== 0 ? this.backX : ch;
      const goY = this.backX !== 0 || this.backY !== 0 ? this.backY : sh;
      const behind = (this.ankle[f * 3]! - x) * goX + (this.ankle[f * 3 + 1]! - y) * goY < 0;
      if (!planted) {
        if (this.standing) {
          // a settling step: the hip must still reach the foot where it is (relaxed mid-step)
          rz = smin(rz, Math.max(zMax, designed - 0.25 * k) + L.swingReachRelax * k * Math.sin(Math.PI * clamp(this.settleT[f]! / this.settleDur[f]!, 0, 1)), L.reachSmooth * k);
          continue;
        }
        // A swinging foot still limits the pelvis, so its height never jumps when a foot lifts or lands:
        // just after lift-off from where the foot is (fading out), and towards landing from where it will land and
        // where the hip will be then (fading in), exact at the moment of landing.
        const sw = this.swingS[f]!;
        const relaxLift = L.swingReachRelax * k * smooth(sw / 0.3);
        // (a foot just lifted pulls the pelvis down at most `maxDrop`: past that the leg reaches for it, straight)
        const zLift = Math.max(zMax, Math.min(designed - L.maxDrop * k, this.liftPelvis[f]!)) + relaxLift;
        // both relative to the body: the hip keeps its place on him, the foot lands ahead of him
        const lx = rx - x + this.v3[0]! - (ch * this.landAhead[f]! - sh * this.landLeft[f]!);
        const ly = ry - y + this.v3[1]! - (sh * this.landAhead[f]! + ch * this.landLeft[f]!);
        const landReach = landReachShare * legLen;
        const ld = Math.hypot(lx, ly);
        const landZ = this.groundAnkleZ(this.landPitch(w, fade));
        const zLand = ld < landReach ? landZ + Math.sqrt(landReach * landReach - ld * ld) - this.v3[2]! : designed - 0.25 * k;
        const relaxLand = L.swingReachRelax * k * (1 - smooth((sw - 0.3) / 0.55));
        swingCap = smin(swingCap, Math.min(zLift, Math.max(zLand, designed - 0.25 * k) + relaxLand), L.reachSmooth * k);
        continue;
      }
      const otherDown = this.contact[1 - f] === 1 || duty < 0.5;
      // (Milestone 3: a foot so far behind that even the lowest pelvis cannot reach it lifts anyway, the other foot in the
      // air or not: a moment with both feet off the ground is better than a planted foot dragged along the grass)
      const unreachable = zMax < designed - 0.25 * k;
      if (moving && behind && (otherDown || unreachable) && zMax < designed - L.maxDrop * k) {
        // left too far behind: lift it now instead of dragging the body down (never leaving him with no foot down
        // where the gait has no flight)
        this.liftOff(f, this.footPhase[f]!, this.footPhase[f]!, x, y, ch, sh, stride, this.footPitch[f]!);
        this.swingS[f] = 0;
        rz = smin(rz, Math.max(zMax, designed - 0.25 * k), L.reachSmooth * k);
        this.liftPelvis[f] = rz;
        continue;
      }
      rz = smin(rz, Math.max(zMax, designed - 0.25 * k), L.reachSmooth * k);
    }
    if (swingCap < Infinity) {
      if (this.havePelvis && !this.standing) swingCap = Math.max(swingCap, this.pelvisZ - L.swingFall * k);
      rz = smin(rz, swingCap, L.reachSmooth * k);
    }
    // the pelvis may drop at once (a planted leg needs it) but rises no faster than a body can be lifted
    if (this.havePelvis) rz = Math.min(rz, this.pelvisZ + L.pelvisRiseSpeed * k * dt);
    // a jump given up on landing, or cancelled: the pelvis comes down from the jump's height no faster than a body can drop
    if (this.catchSteps > 0) {
      this.catchSteps--;
      rz = Math.max(rz, Math.min(this.pelvisZ - CELEBRATE.catchDrop * k * dt, capZ));
    }
    this.pelvisZ = rz;
    this.havePelvis = true;
    pose.rootPos[0] = rx;
    pose.rootPos[1] = ry;
    pose.rootPos[2] = rz;
    }
    // after a kick the pelvis's turn and tilt hand back to the gait's over a few steps
    if (this.kickMode === 0 && this.kExit > 0) {
      const t = smooth(1 - this.kExit / KICK.exitBlend);
      nlerpQuat(pose.rootRot, 0, this.kExitRot, 0, pose.rootRot, 0, t);
      this.kExit--;
    }
    // ---- the pelvis turns at most `rootStep` a step, however the heading, the kick's turn or its hand-back move: in a
    // match the simulation can turn him 13 degrees in a step on top of the gait's own turn. The legs (solved next, from
    // the pelvis as it is) catch up.
    if (this.havePrevRoot) turnAtMost(pose.rootRot, this.prevRootRot, L.rootStep);
    // the way each knee points: where its foot points, unless the free-leg limit left it pointing elsewhere (it then turns
    // back at most `poleStep` a step)
    for (let f = 0; f < 2; f++) {
      if (this.poleHeld[f]) {
        const d = wrapPi(this.footYaw[f]! - this.poleYaw[f]!);
        if (Math.abs(d) <= L.poleStep) this.poleHeld[f] = 0;
        else this.poleYaw[f] = this.poleYaw[f]! + Math.sign(d) * L.poleStep;
      }
      if (!this.poleHeld[f]) this.poleYaw[f] = this.footYaw[f]!;
    }
    // (Milestone 3: the pelvis is never so high that a planted leg cannot reach its foot: the soft limit of the leg would pull
    // the foot off its spot. With the pelvis as it now is, turned and placed, it comes down as far as needed. Milestone 4:
    // this comes first and the planted legs' turn limit judges the pelvis as lowered, so a drop cannot turn a planted knee
    // past the limit after it.)
    if (this.reachPlanted(true) > 0) this.reachDrops++;
    this.heldNow = false;
    if (this.legReady) this.limitPelvis();
    // (Milestone 4: and the pelvis is never further than `pelvisLeash` from the player, whatever held it back: the legs are
    // solved from where it then is, and the last stage keeps their turns and the planted feet inside the bars)
    {
      const ox = pose.rootPos[0]! - x;
      const oy = pose.rootPos[1]! - y;
      const od = Math.hypot(ox, oy);
      const omax = L.pelvisLeash * k;
      if (od > omax) {
        pose.rootPos[0] = x + (ox * omax) / od;
        pose.rootPos[1] = y + (oy * omax) / od;
        this.leashed++;
      }
    }
    quatCopy(this.prevRootRot, 0, pose.rootRot, 0);
    this.havePrevRoot = true;

    // ---- legs: two-bone IK to each ankle, the knee pointing where the foot points
    const local = pose.local;
    quatConjugate(this.qc, 0, pose.rootRot, 0); // inverse of the pelvis
    for (let f = 0; f < 2; f++) {
      if (this.kickMode !== 0 && f === this.kickFoot && this.kState[f] === K_STRIKE) {
        // (the kicking leg: as fast as `freeLegStep` allows, like any leg off the ground; where the kick asks for more, the
        // leg goes that share of the way, the foot is where that puts it, and the kick may then miss the ball's centre)
        const j = FOOT_HIP[f]! * 4;
        for (let c = 0; c < 12; c++) this.legQ[c] = local[j + c]!;
        this.kickLegIK(f);
        this.kickLimited[f] = 0;
        if (this.legReady) {
          const turn = Math.max(quatAngleBetween(this.legQ, 0, local, j), quatAngleBetween(this.legQ, 4, local, j + 4), quatAngleBetween(this.legQ, 8, local, j + 8));
          if (turn > L.freeLegStep) {
            const t = L.freeLegStep / turn;
            for (let c = 0; c < 12; c += 4) nlerpTurn(local, j + c, this.legQ, c, local, j + c, t);
            this.kickLimited[f] = 1;
            this.freeLegLimited++;
          }
        }
        continue;
      }
      if (this.heldNow && this.held[f]) {
        // (a planted leg `holdPlanted` set: as it left it)
        this.solveHeld(f);
        for (let c = 0; c < 12; c++) local[FOOT_HIP[f]! * 4 + c] = this.legQ[c]!;
        quatSetIdentity(local, FOOT_TOE[f]! * 4);
        continue;
      }
      rotateVec(this.v3, 0, pose.rootRot, 0, 0, sideOf(f) * this.hipHalf, 0);
      const hx = pose.rootPos[0]! + this.v3[0]!;
      const hy = pose.rootPos[1]! + this.v3[1]!;
      const hz = pose.rootPos[2]! + this.v3[2]!;
      if (!this.contact[f] && !this.standing && (this.kickMode === 0 || (this.kGaitP && f !== this.kickFoot))) this.swingReach(f, hx, hy, hz);
      const o = f * 3;
      if (!this.poleHeld[f]) this.poleYaw[f] = this.footYaw[f]!;
      this.solveLegPole(f, hx, hy, hz, this.ankle[o]!, this.ankle[o + 1]!, this.ankle[o + 2]!, this.footYaw[f]!, this.footPitch[f]!);
      // a leg whose foot is off the ground (or has just come down) turns no faster than a leg can: see `freeLegStep`
      if (this.legReady && (!this.contact[f] || this.landedNow[f]) && this.legTurn(f) > L.freeLegStep) this.limitFreeLeg(f, hx, hy, hz);
      for (let c = 0; c < 12; c++) local[FOOT_HIP[f]! * 4 + c] = this.legQ[c]!;
      quatSetIdentity(local, FOOT_TOE[f]! * 4);
    }
    this.legReady = true;

    // ---- trunk: lean forward, the chest turning against the pelvis and staying level, breathing when standing
    const counter = lerp(L.counterWalk, L.counterRun, w);
    // (the gesture after losing the ball: in over 14 steps, held, out by 60; never over a kick, a celebration or a throw-in)
    // (eased both ways: a kick or anything else that takes the arms only makes it fade)
    const gestOn = this.gestT >= 0 && this.gestT < 44 && this.kickMode === 0 && this.celebWeight === 0 && this.body.throwWeight === 0 && this.restW === 0;
    if (this.gestT >= 0 && ++this.gestT > 70) this.gestT = -1;
    this.gestW = clamp(this.gestW + (gestOn ? 1 / 14 : -1 / 18), 0, 1);
    // (and only up to a jog: chasing back at a sprint, his arms run)
    const gest = smooth(this.gestW) * (1 - smooth((vs - 4) / 2.5));
    const trunkYaw = -0.5 * (1 + counter) * turnOsc * this.sTurn;
    const reaction = Math.sin(Math.PI * this.recoil);
    const exertion = this.fatigue * (1 - 0.4 * fade);
    const balance = clamp(this.leanLeft, -0.35, 0.35);
    const load = clamp(this.leanForward, -0.35, 0.35);
    // Leave room for the pelvis lean during rapid changes of velocity.
    const room = 1 - smooth(Math.hypot(load, balance) / 0.28);
    const slump = room * (DEG * (17 * exertion + 5 * reaction + 3 * this.drive * w) + this.sLean * w * fade) - 0.04 * load;
    const breathe = (idle + 2 * exertion) * L.breathChest * breath;
    quatFromYawPitchRoll(local, J.spine * 4, trunkYaw, 0.35 * lean + slump * 0.55 + 0.4 * knees, -0.6 * roll - balance * 0.065);
    quatFromYawPitchRoll(local, J.chest * 4, trunkYaw, 0.35 * lean + slump * 0.45 - breathe + 0.28 * knees, -0.3 * roll - balance * 0.035);
    // the head looks ahead, or at the look target: neck and head share the turn, half each
    let wantYaw = 0;
    let wantPitch = 3 * DEG * fade;
    const lookBall = this.kickMode !== 0 && this.kView !== null;
    // (with a look target set by the caller the chest turns a share of the look, so the head's own turn is at most lookMax)
    const chestLook = this.hasLook && !lookBall;
    let aim = 0;
    let aimed = false;
    if (this.hasLook || lookBall) {
      const lx = lookBall ? this.kView!.ballX : this.lookX;
      const ly = lookBall ? this.kView!.ballY : this.lookY;
      const hx = this.fk.pos[J.head * 3]!;
      const hy = this.fk.pos[J.head * 3 + 1]!;
      const hz = this.fk.pos[J.head * 3 + 2]!;
      const dx = lx - hx;
      const dy = ly - hy;
      const dd = Math.hypot(dx, dy);
      if (dd > 0.2) {
        aim = wrapPi(Math.atan2(dy, dx) - heading);
        aimed = true;
        const reach = L.lookMax + (chestLook ? L.lookChestMax : 0);
        wantYaw = clamp(aim, -reach, reach);
        // (Round 7: after a chip or a finesse the eyes follow the ball up)
        const lifted = lookBall && this.finish !== undefined && this.finish !== 'plain';
        wantPitch = clamp(Math.atan2(hz - (lifted ? this.kView!.ballZ : 0.11), dd), lifted ? -0.45 : 0, L.lookPitchMax);
      }
    }
    if (!lookBall) {
      if (this.scan) wantYaw = lerp(wantYaw, Math.sign(this.scan) * L.lookMax, Math.min(1, Math.abs(this.scan)));
      wantPitch = Math.min(L.lookPitchMax, wantPitch + this.sHead * fade + DEG * (15 * exertion + 13 * reaction - (this.gestKind === 0 ? 22 : 0) * gest));
    }
    const lEase = 1 - Math.exp(-dt / L.lookTime);
    const maxStep = L.lookRate * dt;
    this.lookYaw += clamp((wantYaw - this.lookYaw) * lEase, -maxStep, maxStep);
    this.lookPitch += clamp((wantPitch - this.lookPitch) * lEase, -maxStep, maxStep);
    // step 6: the chest turns a share of the look (and of the point), the celebration tilts the trunk; before the head is solved
    this.updatePoint(standingNow, aim, aimed);
    // (Milestone 3: the chest's share of the look moves at most `chestStep` a step: at a kick's start the look hands over to
    // the ball and the chest's share drops out, which would otherwise turn the chest, and the neck and head with it, at once)
    const chestWant = clamp((chestLook ? L.lookChestShare * this.lookYaw : 0) + this.pointChestYaw, -L.lookChestMax, L.lookChestMax);
    const chestYaw = this.haveChest ? this.chestYawNow + clamp(chestWant - this.chestYawNow, -L.chestStep, L.chestStep) : chestWant;
    this.chestYawNow = chestYaw;
    this.haveChest = true;
    this.trunkExtras(chestYaw);
    quatMul(this.qa, 0, pose.rootRot, 0, local, J.spine * 4);
    quatMul(this.qb, 0, this.qa, 0, local, J.chest * 4);
    quatConjugate(this.qa, 0, this.qb, 0);
    quatFromYawPitchRoll(this.qb, 0, heading + this.lookYaw, this.lookPitch, 0);
    quatMul(this.qa, 0, this.qa, 0, this.qb, 0);
    // (Milestone 3: the head's turn from the chest changes at most `headStep` a step, shared by the neck and the head: in a
    // kick the chest turns and tips under the head while the simulation turns him, and the head would whip round)
    // (and it is never more than `headMax` from the chest's own direction: the neck and the head each take half of it, and
    // a half-turn taken of a turn near 180 degrees flips to the other way round from one step to the next)
    turnAtMost(this.qa, IDENTITY, L.headMax);
    if (this.haveHead) {
      turnAtMost(this.qa, this.headRel, 2 * L.headStep);
      // (again after the rate limit: when the look swings round behind him the limited turn goes the short way, through
      // 180 degrees, and is held at `headMax` instead)
      turnAtMost(this.qa, IDENTITY, L.headMax);
    }
    quatCopy(this.headRel, 0, this.qa, 0);
    this.haveHead = true;
    quatSqrt(local, J.neck * 4, this.qa, 0);
    quatSqrt(local, J.head * 4, this.qa, 0);
    this.headExtras();

    // ---- arms: swing against the legs (left arm forward when the right leg is), elbows bend more as speed rises
    // (Round 7: by his own style, lower and looser when tired; up and out to brake; after the ball is taken off him, the gesture)
    const armAmp = fade * (vs < 4.5 ? lerp(L.armWalk, L.armJog, clamp((vs - 1.3) / 3.2, 0, 1)) : lerp(L.armJog, L.armSprint, sprintW));
    // the elbows follow the gait with a lag, so a hard brake does not snap the arms straight
    if (this.haveArm) this.armBlend += (w - this.armBlend) * (1 - Math.exp(-dt / L.armBlendTime));
    else this.armBlend = w;
    this.haveArm = true;
    const wa = this.armBlend;
    const elbowBase = lerp(lerp(L.elbowStand, L.elbowWalk, fade), L.elbowRun, wa);
    const elbowSwing = fade * lerp(L.elbowWalkSwing, L.elbowRunSwing, wa);
    const wave = Math.cos(TAU * phase);
    const armFwd = fade * L.armSprintForward * sprintW;
    const sprintArm = sprintW * wa * fade;
    for (let f = 0; f < 2; f++) {
      const side = sideOf(f);
      const brakeArm = this.sBrake * this.shapeBrake * fade;
      let swing = side * armAmp * this.sArm * wave * (1 + 0.18 * this.drive - 0.42 * exertion + 0.32 * load) - armFwd - 0.26 * reaction + idle * L.breathShoulder * breath * 0.5 - 0.5 * brakeArm; // positive = back
      const forwardness = (1 - side * wave) / 2;
      const shoulder = f === 0 ? J.shoulderL : J.shoulderR;
      const elbow = f === 0 ? J.elbowL : J.elbowR;
      const wrist = f === 0 ? J.wristL : J.wristR;
      let bend = lerp(elbowBase + elbowSwing * forwardness, lerp(L.elbowSprintBack, L.elbowSprintFront, forwardness), sprintArm) + 0.14 * this.drive * wa - 0.3 * exertion * wa + this.sElbow * wa;
      let out = L.armOut + this.sOut * fade + reaction * 0.51 + Math.max(0, -side * balance) * 0.8 + Math.abs(load) * 0.29 + idle * L.breathShoulder * breath * 0.3 + 0.32 * brakeArm;
      if (gest > 0) {
        // hands to his head, or arms out, palms up
        const hands = this.gestKind === 0;
        // (the arms go up by the side, not over the front: a shoulder pitched past 90 degrees cannot be blended back as pitch and roll)
        swing = lerp(swing, hands ? -38 * DEG : -42 * DEG, gest);
        out = lerp(out, hands ? 142 * DEG : 62 * DEG, gest);
        bend = lerp(bend, hands ? 125 * DEG : 28 * DEG, gest);
      }
      quatFromYawPitchRoll(local, shoulder * 4, 0, swing, side * out);
      quatFromAxisAngle(local, elbow * 4, 0, 1, 0, -bend);
      quatSetIdentity(local, wrist * 4);
    }

    if (this.restW > 0) this.restArms(smooth(this.restW), knees > 0);
    // ---- the kick's upper body (arms out, trunk into the kick), blended over the gait's
    if (this.kickMode !== 0) this.kickWeight = Math.min(1, this.kickWeight + 1 / KICK.overlayIn);
    else this.kickWeight = Math.max(0, this.kickWeight - 1 / KICK.overlayOut);
    if (this.kickWeight > 0) this.kickUpperBody(smooth(this.kickWeight));
    // ---- celebration and pointing (step 6): blended over the gait's arms
    if (this.celebWeight > 0) this.celebArms(smooth(this.celebWeight), phase);
    if (this.pointWeight > 0) this.pointArms(smooth(this.pointWeight));
    // ---- the throw-in's arms (Milestone 4 drawing): over everything above, with the feet and the pelvis as they are
    if (this.body.throwWeight > 0) this.body.throwApply(local, this.kq1);

    // ---- the last stage, the bars by construction (see the top of this file): no joint turns more than `freeLegStep`
    this.boundTurns();
    forwardKinematics(this.skel, pose, this.fk);
    for (let f = 0; f < 2; f++) {
      if (!this.kickLimited[f]) continue;
      // the limited kicking foot is where it is drawn
      this.footFromDrawn(f);
      this.kickLimited[f] = 0;
    }
    // ... and no foot stays planted once it has drifted `slipLift`
    this.boundSlips(x, y, heading, stride);
    this.saveHistory();
  }

  /** Foot f's ankle, yaw and pitch are set to where the pose last drawn (fk) has them. */
  private footFromDrawn(f: number): void {
    const a = FOOT_ANKLE[f]! * 3;
    for (let c = 0; c < 3; c++) this.ankle[f * 3 + c] = this.fk.pos[a + c]!;
    yprFromQuat(this.fk.rot, FOOT_ANKLE[f]! * 4, this.kv, 0);
    this.footYaw[f] = this.footYaw[f]! + wrapPi(this.kv[0]! - this.footYaw[f]!);
    this.footPitch[f] = this.kv[1]!;
  }

  /**
   * The last stage, turns: the root and every joint turn at most `freeLegStep` from the pose last drawn, whatever the
   * stages before asked for (a rotation that is not finite keeps the last one). Never acts on the Milestone 2 traces; in a
   * match the stages before keep every turn inside it almost always (`boundTurned` counts the rest).
   */
  private boundTurns(): void {
    if (!this.haveOut) return;
    const max = LOCO.freeLegStep;
    const pose = this.pose;
    this.boundJoint(pose.rootRot, 0, this.outRoot, 0, max);
    const n = this.skel.count;
    for (let j = 1; j < n; j++) this.boundJoint(pose.local, j * 4, this.outLocal, j * 4, max);
  }

  private boundJoint(q: Float64Array, o: number, from: Float64Array, fo: number, max: number): void {
    if (!(Number.isFinite(q[o]!) && Number.isFinite(q[o + 1]!) && Number.isFinite(q[o + 2]!) && Number.isFinite(q[o + 3]!))) {
      for (let c = 0; c < 4; c++) q[o + c] = from[fo + c]!;
      this.boundTurned++;
      return;
    }
    const angle = quatAngleBetween(from, fo, q, o);
    if (angle > max + 1e-9) {
      nlerpTurn(q, o, from, fo, q, o, max / angle);
      this.boundTurned++;
    }
  }

  /**
   * The last stage, slips: a planted foot's weight-carrying points as drawn (the ball of the foot on every step, the ankle on
   * the steps its heel is down) are kept in a box since it came down; a foot whose box has grown to `slipLift` across is
   * no longer planted from this step (it is lifted where it is drawn). No two drawn positions of a planted foot's
   * weight-carrying point are therefore ever `slipLift` apart, wherever the measure starts. Only the flags and the feet's
   * own state change here, never the pose.
   */
  private boundSlips(x: number, y: number, heading: number, stride: number): void {
    const pos = this.fk.pos;
    for (let f = 0; f < 2; f++) {
      if (!this.contact[f]) {
        this.slipOn[f] = 0;
        continue;
      }
      const a = FOOT_ANKLE[f]! * 3;
      const b = FOOT_TOE[f]! * 3;
      const o = f * 4;
      if (!this.slipOn[f]) {
        this.slipOn[f] = 1;
        this.slipAnkleOn[f] = 0;
        this.slipBall[o] = this.slipBall[o + 2] = pos[b]!;
        this.slipBall[o + 1] = this.slipBall[o + 3] = pos[b + 1]!;
      }
      let span = growBox(this.slipBall, o, pos[b]!, pos[b + 1]!);
      if (!this.heelUp[f]) {
        if (!this.slipAnkleOn[f]) {
          this.slipAnkleOn[f] = 1;
          this.slipAnkle[o] = this.slipAnkle[o + 2] = pos[a]!;
          this.slipAnkle[o + 1] = this.slipAnkle[o + 3] = pos[a + 1]!;
        }
        span = Math.max(span, growBox(this.slipAnkle, o, pos[a]!, pos[a + 1]!));
      }
      if (span < LOCO.slipLift) continue;
      this.liftDrifted(f, x, y, heading, stride);
      this.slipOn[f] = 0;
      this.boundLifted++;
    }
  }

  /** A planted foot that has drifted (`boundSlips`) leaves the ground where it is drawn: into the gait's swing, a settling step, or the kick's own short step. */
  private liftDrifted(f: number, x: number, y: number, heading: number, stride: number): void {
    this.footFromDrawn(f);
    this.heelUp[f] = 0;
    const gaitFoot = this.kickMode === 0 || (this.kGaitP && f !== this.kickFoot);
    if (this.jumpPhase >= JUMP_PHASE.crouch) {
      this.contact[f] = 0;
    } else if (gaitFoot && !this.standing) {
      const ph = this.footPhase[f]!;
      this.liftOff(f, ph, ph, x, y, Math.cos(heading), Math.sin(heading), stride, this.footPitch[f]!);
    } else if (gaitFoot) {
      // standing: it takes a settling step to its spot (standFeet)
      this.contact[f] = 0;
      this.settling[f] = 0;
    } else {
      // in the kick: a short step, put down where it is
      this.startFly(f, this.kickStep + KICK.minStepSteps, 0.02 * this.k, FLY_RECOVER);
      this.kFt[f * 3] = this.ankle[f * 3]!;
      this.kFt[f * 3 + 1] = this.ankle[f * 3 + 1]!;
      this.kFyaw0[f] = this.footYaw[f]!;
    }
  }

  /**
   * A foot in the air (the gait's swing) is drawn in towards its hip when it would be further than the leg reaches well
   * (`swingReachSoft` .. `swingReachMax` of the leg; not just after lift-off and before the landing), so the free knee never locks
   * straight and snaps back. The foot is where it is drawn.
   */
  private swingReach(f: number, hx: number, hy: number, hz: number): void {
    const L = LOCO;
    const o = f * 3;
    const dx = this.ankle[o]! - hx;
    const dy = this.ankle[o + 1]! - hy;
    const dz = this.ankle[o + 2]! - hz;
    const d = Math.hypot(dx, dy, dz);
    const legLen = this.thigh + this.shank;
    const top = L.swingReachMax * legLen;
    const soft = L.swingReachSoft * legLen;
    if (d <= soft) return;
    // (eased in after the lift-off and out before the landing, where the foot is where the stance has it; not while the
    // foot reaches for the ball)
    const sw = this.swingS[f]!;
    const wcap = smooth(sw / L.swingReachIn) * (1 - smooth((sw - (1 - L.swingReachOut)) / L.swingReachOut)) * (1 - this.touchBw[f]!);
    if (wcap <= 0) return;
    const r = lerp(d, soft + (top - soft) * (1 - Math.exp(-(d - soft) / (top - soft))), wcap);
    const q = r / d;
    this.ankle[o] = hx + dx * q;
    this.ankle[o + 1] = hy + dy * q;
    this.ankle[o + 2] = hz + dz * q;
  }

  /** Two-bone IK for leg f to an ankle at (ax, ay, az) turned by (yaw, pitch): the hip, knee and ankle locals into legQ. */
  private solveLeg(f: number, hx: number, hy: number, hz: number, ax: number, ay: number, az: number, yaw: number, pitch: number): void {
    quatFromYawPitchRoll(this.qFoot, 0, yaw, pitch, 0);
    this.solveLegQ(hx, hy, hz, ax, ay, az, Math.cos(yaw), Math.sin(yaw), 0);
  }

  /** solveLeg with the knee pointing where `poleYaw` says. */
  private solveLegPole(f: number, hx: number, hy: number, hz: number, ax: number, ay: number, az: number, yaw: number, pitch: number): void {
    quatFromYawPitchRoll(this.qFoot, 0, yaw, pitch, 0);
    const p = this.poleYaw[f]!;
    this.solveLegQ(hx, hy, hz, ax, ay, az, Math.cos(p), Math.sin(p), 0);
  }

  /** The same, with the knee pointing towards (px, py, pz) and the foot turned as qFoot (world). */
  private solveLegQ(hx: number, hy: number, hz: number, ax: number, ay: number, az: number, px: number, py: number, pz: number): void {
    const L = LOCO;
    solveTwoBone(hx, hy, hz, ax, ay, az, px, py, pz, this.thigh, this.shank, L.reachStance, L.reachMax, this.qThigh, 0, this.qShank, 0, this.ik);
    const q = this.legQ;
    quatMul(q, 0, this.qc, 0, this.qThigh, 0);
    quatConjugate(this.qa, 0, this.qThigh, 0);
    quatMul(q, 4, this.qa, 0, this.qShank, 0);
    quatConjugate(this.qa, 0, this.qShank, 0);
    quatMul(q, 8, this.qa, 0, this.qFoot, 0);
  }

  /** The largest turn (rad) of leg f's hip, knee or ankle in legQ against the pose last drawn (still in pose.local). */
  private legTurn(f: number): number {
    const local = this.pose.local;
    const j = FOOT_HIP[f]! * 4;
    return Math.max(quatAngleBetween(local, j, this.legQ, 0), quatAngleBetween(local, j + 4, this.legQ, 4), quatAngleBetween(local, j + 8, this.legQ, 8));
  }

  /**
   * Milestone 3. A foot off the ground is free: where the simulation jolts its target (a collision, a turn reversed in one
   * step, a kick's foot set down early), the leg still turns no faster than `freeLegStep` a step. The foot goes as far from
   * where it was (carried with the pelvis) towards its target as that allows, and it is there: the solver keeps it as the
   * foot's place (a foot coming down is locked where it is). Never needed on the Milestone 2 traces.
   */
  private limitFreeLeg(f: number, hx: number, hy: number, hz: number): void {
    const L = LOCO;
    const o = f * 3;
    // where the foot was, carried with the pelvis's move and turn since the last step
    quatConjugate(this.kq1, 0, this.lastRootRot, 0);
    quatMul(this.kq1, 0, this.pose.rootRot, 0, this.kq1, 0);
    rotateVec(this.kv, 0, this.kq1, 0, this.hAnkle[o]! - this.hRoot[0]!, this.hAnkle[o + 1]! - this.hRoot[1]!, this.hAnkle[o + 2]! - this.hRoot[2]!);
    const px = this.pose.rootPos[0]! + this.kv[0]!;
    const py = this.pose.rootPos[1]! + this.kv[1]!;
    const pz = this.pose.rootPos[2]! + this.kv[2]!;
    // ... with the knee pointing where it pointed (its side of the line from hip to ankle) and the foot turned as it was
    const kj = FOOT_KNEE[f]! * 3;
    const hj = FOOT_HIP[f]! * 3;
    let ux = this.hAnkle[o]! - this.fk.pos[hj]!;
    let uy = this.hAnkle[o + 1]! - this.fk.pos[hj + 1]!;
    let uz = this.hAnkle[o + 2]! - this.fk.pos[hj + 2]!;
    const un = Math.hypot(ux, uy, uz) || 1;
    ux /= un;
    uy /= un;
    uz /= un;
    let kx = this.fk.pos[kj]! - this.fk.pos[hj]!;
    let ky = this.fk.pos[kj + 1]! - this.fk.pos[hj + 1]!;
    let kz = this.fk.pos[kj + 2]! - this.fk.pos[hj + 2]!;
    const ku = kx * ux + ky * uy + kz * uz;
    rotateVec(this.lfP, 0, this.kq1, 0, kx - ku * ux, ky - ku * uy, kz - ku * uz);
    const yaw1 = this.footYaw[f]!;
    const p1x = Math.cos(this.poleYaw[f]!);
    const p1y = Math.sin(this.poleYaw[f]!);
    quatMul(this.lfQ0, 0, this.kq1, 0, this.hFootQ, f * 4);
    quatFromYawPitchRoll(this.lfQ1, 0, yaw1, this.footPitch[f]!, 0);
    const tx = this.ankle[o]!, ty = this.ankle[o + 1]!, tz = this.ankle[o + 2]!;
    let lo = 0;
    let hi = 1;
    for (let it = 0; it < 11; it++) {
      const t = it === 10 ? lo : (lo + hi) / 2;
      nlerpTurn(this.qFoot, 0, this.lfQ0, 0, this.lfQ1, 0, t);
      this.solveLegQ(hx, hy, hz, lerp(px, tx, t), lerp(py, ty, t), lerp(pz, tz, t), lerp(this.lfP[0]!, p1x, t), lerp(this.lfP[1]!, p1y, t), this.lfP[2]! * (1 - t));
      if (it === 10) break;
      if (this.legTurn(f) <= L.freeLegStep) lo = t;
      else hi = t;
    }
    this.ankle[o] = lerp(px, tx, lo);
    this.ankle[o + 1] = lerp(py, ty, lo);
    this.ankle[o + 2] = lerp(pz, tz, lo);
    // the knee keeps pointing where it now points, and turns back to its foot over the next steps
    const plx = lerp(this.lfP[0]!, p1x, lo);
    const ply = lerp(this.lfP[1]!, p1y, lo);
    if (Math.hypot(plx, ply) > 1e-6) {
      this.poleYaw[f] = Math.atan2(ply, plx);
      this.poleHeld[f] = 1;
    }
    yprFromQuat(this.qFoot, 0, this.v3, 0);
    this.footYaw[f] = this.footYaw[f]! + wrapPi(this.v3[0]! - this.footYaw[f]!);
    this.footPitch[f] = this.v3[1]!;
    // a foot coming down this step is locked where it is
    if (this.contact[f] && this.ballLocked[f]) this.lockBall(f);
    this.freeLegLimited++;
  }

  /**
   * Milestone 3. The legs whose feet are planted follow the pelvis: where the pelvis would move or turn so far in one step
   * that a planted leg's hip, knee or ankle turned more than `freeLegStep` (a collision stops him dead, a jolt to a
   * nearly straight leg), the pelvis goes only as far as they allow from where it was drawn, and catches up on the next
   * steps. The planted feet stay where they are. Never needed on the Milestone 2 traces.
   */
  private limitPelvis(): void {
    const L = LOCO;
    const pose = this.pose;
    if (!this.plantedOver()) return;
    for (let c = 0; c < 3; c++) this.lpPos[c] = pose.rootPos[c]!;
    quatCopy(this.lpRot, 0, pose.rootRot, 0);
    let lo = 0;
    let hi = 1;
    for (let it = 0; it < 11; it++) {
      const t = it === 10 ? lo : (lo + hi) / 2;
      for (let c = 0; c < 3; c++) pose.rootPos[c] = lerp(this.hRoot[c]!, this.lpPos[c]!, t);
      nlerpTurn(pose.rootRot, 0, this.lastRootRot, 0, this.lpRot, 0, t);
      this.reachPlanted(false);
      if (it === 10) break;
      if (this.plantedOver()) hi = t;
      else lo = t;
    }
    this.pelvisZ = pose.rootPos[2]!;
    this.pelvisLimited++;
    // where the planted foot itself turned too far (its pitch, rolling round the ball of the foot as the walk-to-run blend
    // changes at once), it rolls only as far as its leg allows
    quatConjugate(this.qc, 0, pose.rootRot, 0);
    for (let f = 0; f < 2; f++) {
      if (!this.contact[f] || this.landedNow[f]) continue;
      rotateVec(this.v3, 0, pose.rootRot, 0, 0, sideOf(f) * this.hipHalf, 0);
      const hx = pose.rootPos[0]! + this.v3[0]!;
      const hy = pose.rootPos[1]! + this.v3[1]!;
      const hz = pose.rootPos[2]! + this.v3[2]!;
      const o = f * 3;
      this.solveLegPole(f, hx, hy, hz, this.ankle[o]!, this.ankle[o + 1]!, this.ankle[o + 2]!, this.footYaw[f]!, this.footPitch[f]!);
      if (this.legTurn(f) <= L.freeLegStep) continue;
      const p0 = this.lastPitch[f]!;
      const p1 = this.footPitch[f]!;
      let a = 0;
      let b = 1;
      for (let it = 0; it < 10; it++) {
        const u = (a + b) / 2;
        this.placePlanted(f, lerp(p0, p1, u));
        this.solveLegPole(f, hx, hy, hz, this.ankle[o]!, this.ankle[o + 1]!, this.ankle[o + 2]!, this.footYaw[f]!, this.footPitch[f]!);
        if (this.legTurn(f) <= L.freeLegStep) a = u;
        else b = u;
      }
      this.placePlanted(f, lerp(p0, p1, a));
    }
    // (Milestone 4: and where a planted foot's own target jumped as well, as when a foot the kick held in the air is put on
    // the grass by the gait, the planted legs and the pelvis go together from the legs as last drawn: `holdPlanted`)
    if (this.plantedOver()) this.holdPlanted();
  }

  /**
   * Milestone 4. The planted legs as one: the pelvis and every planted foot (its ankle, its turn, the way its knee points) go
   * from where they were last drawn towards where this step asks, as far as keeps every planted leg's hip, knee and ankle
   * within `freeLegStep`, and the feet are then kept where they are drawn. From the last drawn pose (t = 0) the legs are the
   * last drawn legs, so such a share always exists.
   */
  private holdPlanted(): void {
    const L = LOCO;
    const pose = this.pose;
    for (let c = 0; c < 3; c++) this.lpPos[c] = pose.rootPos[c]!;
    quatCopy(this.lpRot, 0, pose.rootRot, 0);
    for (let f = 0; f < 2; f++) {
      this.held[f] = this.contact[f] && !this.landedNow[f] ? 1 : 0;
      if (!this.held[f]) continue;
      const o = f * 3;
      for (let c = 0; c < 3; c++) this.hTo[o + c] = this.ankle[o + c]!;
      quatFromYawPitchRoll(this.hToQ, f * 4, this.footYaw[f]!, this.footPitch[f]!, 0);
      // the knee's side of the line from hip to ankle, as last drawn
      const hj = FOOT_HIP[f]! * 3;
      const kj = FOOT_KNEE[f]! * 3;
      let ux = this.hAnkle[o]! - this.fk.pos[hj]!;
      let uy = this.hAnkle[o + 1]! - this.fk.pos[hj + 1]!;
      let uz = this.hAnkle[o + 2]! - this.fk.pos[hj + 2]!;
      const un = Math.hypot(ux, uy, uz) || 1;
      ux /= un;
      uy /= un;
      uz /= un;
      const kx = this.fk.pos[kj]! - this.fk.pos[hj]!;
      const ky = this.fk.pos[kj + 1]! - this.fk.pos[hj + 1]!;
      const kz = this.fk.pos[kj + 2]! - this.fk.pos[hj + 2]!;
      const ku = kx * ux + ky * uy + kz * uz;
      this.hPole[o] = kx - ku * ux;
      this.hPole[o + 1] = ky - ku * uy;
      this.hPole[o + 2] = kz - ku * uz;
    }
    let lo = 0;
    let hi = 1;
    for (let it = 0; it < 12; it++) {
      const t = it === 11 ? lo : (lo + hi) / 2;
      const over = this.heldTrial(t);
      if (it === 11) break;
      if (over) hi = t;
      else lo = t;
    }
    // the feet are where they are drawn now: their turn, and their locked point
    for (let f = 0; f < 2; f++) {
      if (!this.held[f]) continue;
      yprFromQuat(this.heldQ, f * 4, this.v3, 0);
      this.footYaw[f] = this.footYaw[f]! + wrapPi(this.v3[0]! - this.footYaw[f]!);
      this.footPitch[f] = this.v3[1]!;
      if (this.ballLocked[f]) this.lockBall(f);
      const o = f * 3;
      if (Math.hypot(this.heldPole[o]!, this.heldPole[o + 1]!) > 1e-6) {
        this.poleYaw[f] = Math.atan2(this.heldPole[o + 1]!, this.heldPole[o]!);
        this.poleHeld[f] = 1;
      }
    }
    this.pelvisZ = pose.rootPos[2]!;
    this.heldNow = true;
  }

  /** One try of `holdPlanted` at share t: sets the pelvis and the held feet; true if a held leg would still turn too far. */
  private heldTrial(t: number): boolean {
    const pose = this.pose;
    for (let c = 0; c < 3; c++) pose.rootPos[c] = lerp(this.hRoot[c]!, this.lpPos[c]!, t);
    nlerpTurn(pose.rootRot, 0, this.lastRootRot, 0, this.lpRot, 0, t);
    for (let f = 0; f < 2; f++) {
      if (!this.held[f]) continue;
      const o = f * 3;
      for (let c = 0; c < 3; c++) this.ankle[o + c] = lerp(this.hAnkle[o + c]!, this.hTo[o + c]!, t);
      nlerpTurn(this.heldQ, f * 4, this.hFootQ, f * 4, this.hToQ, f * 4, t);
      this.heldPole[o] = lerp(this.hPole[o]!, Math.cos(this.poleYaw[f]!), t);
      this.heldPole[o + 1] = lerp(this.hPole[o + 1]!, Math.sin(this.poleYaw[f]!), t);
      this.heldPole[o + 2] = this.hPole[o + 2]! * (1 - t);
    }
    this.reachPlanted(false);
    quatConjugate(this.qc, 0, pose.rootRot, 0);
    let over = false;
    for (let f = 0; f < 2; f++) {
      if (!this.held[f]) continue;
      this.solveHeld(f);
      if (this.legTurn(f) > LOCO.freeLegStep) over = true;
    }
    return over;
  }

  /** Leg f by two-bone IK to its held ankle, foot turn and knee direction (`holdPlanted`), into legQ (qc must be the pelvis's inverse). */
  private solveHeld(f: number): void {
    const pose = this.pose;
    rotateVec(this.v3, 0, pose.rootRot, 0, 0, sideOf(f) * this.hipHalf, 0);
    const o = f * 3;
    quatCopy(this.qFoot, 0, this.heldQ, f * 4);
    this.solveLegQ(
      pose.rootPos[0]! + this.v3[0]!,
      pose.rootPos[1]! + this.v3[1]!,
      pose.rootPos[2]! + this.v3[2]!,
      this.ankle[o]!,
      this.ankle[o + 1]!,
      this.ankle[o + 2]!,
      this.heldPole[o]!,
      this.heldPole[o + 1]!,
      this.heldPole[o + 2]!,
    );
  }

  /** Lowers the pelvis (pose and, if `keep`, `pelvisZ`) so every planted foot is within `reachStance` of its leg; returns the drop (m). */
  private reachPlanted(keep: boolean): number {
    const pose = this.pose;
    const r = LOCO.reachStance * (this.thigh + this.shank);
    let drop = 0;
    for (let f = 0; f < 2; f++) {
      if (!this.contact[f]) continue;
      rotateVec(this.v3, 0, pose.rootRot, 0, 0, sideOf(f) * this.hipHalf, 0);
      const o = f * 3;
      const dx = pose.rootPos[0]! + this.v3[0]! - this.ankle[o]!;
      const dy = pose.rootPos[1]! + this.v3[1]! - this.ankle[o + 1]!;
      const dz = pose.rootPos[2]! + this.v3[2]! - this.ankle[o + 2]!;
      const hd2 = dx * dx + dy * dy;
      if (hd2 + dz * dz <= r * r || hd2 >= r * r) continue;
      drop = Math.max(drop, dz - Math.sqrt(r * r - hd2));
    }
    if (drop > 0) {
      pose.rootPos[2] = pose.rootPos[2]! - drop;
      if (keep) this.pelvisZ = pose.rootPos[2]!;
    }
    return drop;
  }

  /** True if, with the pelvis as it is in the pose, a planted leg's hip, knee or ankle would turn more than `freeLegStep`. */
  private plantedOver(): boolean {
    const pose = this.pose;
    quatConjugate(this.qc, 0, pose.rootRot, 0);
    for (let f = 0; f < 2; f++) {
      if (!this.contact[f] || this.landedNow[f]) continue;
      rotateVec(this.v3, 0, pose.rootRot, 0, 0, sideOf(f) * this.hipHalf, 0);
      const o = f * 3;
      this.solveLegPole(f, pose.rootPos[0]! + this.v3[0]!, pose.rootPos[1]! + this.v3[1]!, pose.rootPos[2]! + this.v3[2]!, this.ankle[o]!, this.ankle[o + 1]!, this.ankle[o + 2]!, this.footYaw[f]!, this.footPitch[f]!);
      if (this.legTurn(f) > LOCO.freeLegStep) return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ celebrations and life between actions (step 6)

  private endJump(): void {
    this.jumpPhase = JUMP_PHASE.none;
    this.jumpN = 0;
  }

  /** Both feet down, flat and where a standing player has them (no settling step still to come): the jump can crouch. */
  private feetReady(x: number, y: number, heading: number): boolean {
    const ch = Math.cos(heading);
    const sh = Math.sin(heading);
    for (let f = 0; f < 2; f++) {
      if (!this.contact[f] || this.settling[f] || Math.abs(this.footPitch[f]!) > 1.5 * DEG) return false;
      this.standSpot(f, x, y, ch, sh);
      const d = Math.hypot(this.v3[0]! - this.ankle[f * 3]!, this.v3[1]! - this.ankle[f * 3 + 1]!);
      const twist = Math.abs(wrapPi(this.footYaw[f]! - (heading + sideOf(f) * LOCO.toeOut)));
      if (d > LOCO.settleTol * this.k || twist > 25 * DEG) return false;
    }
    return true;
  }

  /**
   * Start a waiting celebration, step the jump's phases and the overlay weight. Runs once a step before the feet.
   * The arms-wide overlay ramps in and out; the jump advances its step counter and moves to the next phase when a phase's
   * steps are used up (the pose of every step is written by jumpBody).
   */
  private updateCelebration(x: number, y: number, v: number, standingNow: boolean): void {
    const C = CELEBRATE;
    const dt = LOCO.dt;
    const kind = this.celebration;
    if (kind === CELEB.none) return;
    if (this.celebFading) {
      this.celebWeight = Math.max(0, this.celebWeight - dt / 0.25);
      if (this.celebWeight <= 0) {
        this.celebration = CELEB.none;
        this.celebFading = false;
        this.celebStarted = false;
        this.celebCancel = false;
      }
      return;
    }
    if (kind === CELEB.armsWide) {
      if (!this.celebStarted) {
        if (this.kickMode !== 0) return; // a kick under way: the celebration starts when it ends
        this.celebStarted = true;
        this.celebSteps = 0;
      } else if (this.kickMode !== 0) {
        this.celebFading = true;
        return;
      }
      this.celebSteps++;
      const t = this.celebSteps * dt;
      const wIn = clamp(t / C.armsIn, 0, 1);
      const wOut = 1 - clamp((t - this.celebHold - C.armsIn) / C.armsOut, 0, 1);
      this.celebWeight = Math.min(wIn, wOut);
      if (t >= C.armsIn + this.celebHold + C.armsOut) {
        this.celebration = CELEB.none;
        this.celebStarted = false;
        this.celebWeight = 0;
      }
      return;
    }
    // ---- the jump
    if (this.jumpPhase === JUMP_PHASE.wait) {
      if (this.kickMode !== 0) return;
      // he must stand (the simulation has him still), both feet down and flat
      if (standingNow && this.standing && this.standTime >= C.settleWait && this.feetReady(x, y, this.heading)) {
        this.jumpPhase = JUMP_PHASE.crouch;
        this.jumpN = 1;
        this.jumpLen = C.crouchSteps;
        this.jz0 = this.havePelvis ? this.pelvisZ : this.rest * LOCO.pelvisWalk;
        this.jOffX = this.offX;
        this.jOffY = this.offY;
        this.celebStarted = true;
        this.celebWeight = 0;
      }
      return;
    }
    if (this.jumpPhase < JUMP_PHASE.crouch) return;
    const ground = this.jumpPhase === JUMP_PHASE.crouch || this.jumpPhase === JUMP_PHASE.land || this.jumpPhase === JUMP_PHASE.rise;
    if (ground && v > C.abortSpeed) {
      // moved while still on the ground: the jump is given up, the upper body eases back to the gait's
      this.endJump();
      this.celebFading = true;
      this.catchSteps = CELEBRATE.catchSteps;
      return;
    }
    this.jumpN++;
    if (this.jumpN > this.jumpLen) this.nextJumpPhase(x, y);
  }

  /** Where foot f's ankle stands (x, y) when the ball of the foot is at its locked spot and the foot is pitched `pitch`, into v3. */
  private ankleAt(f: number, pitch: number): void {
    const yaw = this.footYaw[f]!;
    const r = this.ballReach(pitch);
    this.v3[0] = this.ballSpot[f * 2]! - Math.cos(yaw) * r;
    this.v3[1] = this.ballSpot[f * 2 + 1]! - Math.sin(yaw) * r;
  }

  /** Distance along the ground from foot f's hip (the pelvis at rest over the feet) to the point (ax, ay). */
  private hipDistance(f: number, ax: number, ay: number, x: number, y: number): number {
    const ch = Math.cos(this.heading);
    const sh = Math.sin(this.heading);
    const side = sideOf(f);
    const hx = x + this.jOffX - sh * side * this.hipHalf;
    const hy = y + this.jOffY + ch * side * this.hipHalf;
    return Math.hypot(ax - hx, ay - hy);
  }

  private nextJumpPhase(x: number, y: number): void {
    const C = CELEBRATE;
    const L = LOCO;
    const k = this.k;
    const legLen = this.thigh + this.shank;
    const ph = this.jumpPhase;
    if (ph === JUMP_PHASE.crouch) {
      // the extension: the pelvis rises to the take-off height while the heels come up round the balls of the feet
      this.jzBottom = this.jzLast;
      let dxy = 0;
      for (let f = 0; f < 2; f++) {
        this.lockBall(f);
        this.ankleAt(f, C.takeoffPitch);
        dxy = Math.max(dxy, this.hipDistance(f, this.v3[0]!, this.v3[1]!, x, y));
      }
      this.jzTakeoff =
        this.groundAnkleZ(C.takeoffPitch) + Math.sqrt(Math.max(0.01, (C.reachTakeoff * legLen) ** 2 - dxy * dxy));
      this.jv0 = Math.sqrt(2 * L.gravity * C.rise);
      this.jumpPhase = JUMP_PHASE.extend;
      this.jumpN = 1;
      this.jumpLen = C.extendSteps;
    } else if (ph === JUMP_PHASE.extend) {
      // the flight: a parabola from the take-off height to the height at which the extended feet meet the ground
      const z0 = this.jzLast;
      let dxy = 0;
      for (let f = 0; f < 2; f++) {
        this.ankleAt(f, C.landPitch);
        this.jAnkle1[f * 2] = this.v3[0]!;
        this.jAnkle1[f * 2 + 1] = this.v3[1]!;
        dxy = Math.max(dxy, this.hipDistance(f, this.v3[0]!, this.v3[1]!, x, y));
        this.jAnkle0[f * 2] = this.ankle[f * 3]!;
        this.jAnkle0[f * 2 + 1] = this.ankle[f * 3 + 1]!;
      }
      const zL = this.groundAnkleZ(C.landPitch) + Math.sqrt(Math.max(0.01, (C.reachLand * legLen) ** 2 - dxy * dxy));
      const g = L.gravity;
      const v0 = this.jv0;
      const tf = (v0 + Math.sqrt(Math.max(0, v0 * v0 - 2 * g * (zL - z0)))) / g;
      const n = Math.max(6, Math.round(tf / L.dt));
      const T = n * L.dt;
      this.jzTakeoff = z0;
      this.jzLand = zL;
      // the speed that makes the parabola, at exactly g, end at the landing height on the last step
      this.jv0 = (zL - z0 + 0.5 * g * T * T) / T;
      this.jvLand = this.jv0 - g * T;
      this.jx0 = x;
      this.jy0 = y;
      this.jumpPhase = JUMP_PHASE.flight;
      this.jumpN = 1;
      this.jumpLen = n;
    } else if (ph === JUMP_PHASE.flight) {
      this.jumpPhase = JUMP_PHASE.land;
      this.jumpN = 1;
      this.jumpLen = C.landSteps;
      this.jzBottom = this.rest * L.pelvisWalk - C.crouchDepth * 0.9 * k;
      if (this.celebCancel) {
        // cancelled in the air: he has landed; the upper body eases back
        this.celebCancel = false;
        this.endJump();
        this.celebFading = true;
        this.catchSteps = C.catchSteps;
      }
    } else if (ph === JUMP_PHASE.land) {
      this.jumpPhase = JUMP_PHASE.rise;
      this.jumpN = 1;
      this.jumpLen = C.riseSteps;
    } else {
      // done: standing, the feet where they were
      this.endJump();
      this.celebration = CELEB.none;
      this.celebStarted = false;
      this.celebWeight = 0;
      for (let f = 0; f < 2; f++) this.plantAnkleLock(f);
    }
  }

  /**
   * The jump's pose for this step of this phase: pelvis height and position, pelvis turn, both feet. Grounded feet stay on
   * the spots they had (the ball of the foot locked once the heel comes up); in the air the pelvis follows a parabola
   * and the legs follow the key curves. Joint rotations come out of the same leg solver as the gait's.
   */
  private jumpBody(x: number, y: number, heading: number): void {
    const C = CELEBRATE;
    const L = LOCO;
    const k = this.k;
    const dt = L.dt;
    const ch = Math.cos(heading);
    const sh = Math.sin(heading);
    const ph = this.jumpPhase;
    const n = this.jumpN;
    const len = this.jumpLen;
    const s = clamp(n / len, 0, 1);
    const legLen = this.thigh + this.shank;
    const standZ = this.rest * L.pelvisWalk;
    const pose = this.pose;
    let hb = 0; // how far the hips sit back (m)
    let fp = 0; // foot pitch
    let tau = 0;
    let wgt = 1;
    let pz = 0;
    let airborne = false;
    switch (ph) {
      case JUMP_PHASE.crouch:
        pz = this.jz0 - C.crouchDepth * k * smooth(s);
        hb = C.hipBack * k * smooth(s);
        tau = s;
        wgt = clamp(n / 8, 0, 1);
        break;
      case JUMP_PHASE.extend:
        pz = hermite(this.jzBottom, 0, this.jzTakeoff, this.jv0 * len * dt, s);
        fp = C.takeoffPitch * smooth((s - 0.35) / 0.65);
        hb = C.hipBack * k * (1 - smooth(s));
        tau = 1 + s;
        break;
      case JUMP_PHASE.flight: {
        const t = n * dt;
        pz = this.jzTakeoff + this.jv0 * t - 0.5 * L.gravity * t * t;
        airborne = n < len;
        tau = 2 + 2 * s;
        break;
      }
      case JUMP_PHASE.land:
        pz = hermite(this.jzLand, this.jvLand * len * dt, this.jzBottom, 0, s);
        fp = C.landPitch * (1 - smooth(n / 6));
        hb = C.hipBack * k * smooth(s);
        tau = 4 + s;
        break;
      default:
        pz = lerp(this.jzBottom, standZ, smooth(s));
        hb = C.hipBack * k * (1 - smooth(s));
        tau = 5 + s;
        wgt = 1 - clamp((s - 0.55) / 0.45, 0, 1);
        break;
    }
    const rx = x + this.jOffX - ch * hb;
    const ry = y + this.jOffY - sh * hb;
    // ---- the feet
    if (ph === JUMP_PHASE.flight) {
      const dx = x - this.jx0;
      const dy = y - this.jy0;
      const u = s;
      const se = smooth(u);
      const trail = C.tuckBack * k * Math.sin(Math.PI * u);
      const r = keyCurve(FLIGHT_REACH_S, FLIGHT_REACH, u) * legLen;
      const pitch = keyCurve(FLIGHT_S, FLIGHT_PITCH, u) * DEG;
      for (let f = 0; f < 2; f++) {
        const o = f * 3;
        this.footPitch[f] = pitch;
        if (airborne) {
          const ax = lerp(this.jAnkle0[f * 2]!, this.jAnkle1[f * 2]!, se) + dx - ch * trail;
          const ay = lerp(this.jAnkle0[f * 2 + 1]!, this.jAnkle1[f * 2 + 1]!, se) + dy - sh * trail;
          const side = sideOf(f);
          const hxx = rx - sh * side * this.hipHalf;
          const hyy = ry + ch * side * this.hipHalf;
          const dxy = Math.hypot(ax - hxx, ay - hyy);
          const down = Math.sqrt(Math.max(0.04, r * r - dxy * dxy));
          this.contact[f] = 0;
          this.heelUp[f] = 0;
          this.ankle[o] = ax;
          this.ankle[o + 1] = ay;
          this.ankle[o + 2] = Math.max(pz - down, this.groundAnkleZ(pitch) + 0.005 * k);
        } else {
          // the landing step: the ball of the foot goes down where it left, the foot toe-first
          this.footPitch[f] = C.landPitch;
          this.ankle[o] = this.jAnkle1[f * 2]! + dx;
          this.ankle[o + 1] = this.jAnkle1[f * 2 + 1]! + dy;
          this.contact[f] = 1;
          this.lockBall(f);
          this.heelUp[f] = 1;
          this.placePlanted(f, C.landPitch);
        }
      }
    } else {
      let zMax = Infinity;
      for (let f = 0; f < 2; f++) {
        this.placePlanted(f, fp);
        this.contact[f] = 1;
        this.heelUp[f] = fp > 0.02 ? 1 : 0;
        const side = sideOf(f);
        const hxx = rx - sh * side * this.hipHalf;
        const hyy = ry + ch * side * this.hipHalf;
        const dxy = Math.hypot(this.ankle[f * 3]! - hxx, this.ankle[f * 3 + 1]! - hyy);
        zMax = Math.min(zMax, this.ankle[f * 3 + 2]! + Math.sqrt(Math.max(0.01, (L.reachStance * legLen) ** 2 - dxy * dxy)));
      }
      // (never a pelvis the planted legs cannot reach)
      pz = Math.min(pz, zMax);
    }
    pose.rootPos[0] = rx;
    pose.rootPos[1] = ry;
    pose.rootPos[2] = pz;
    quatFromYawPitchRoll(pose.rootRot, 0, heading, keyCurve(JT, JT_PELVIS, tau) * DEG, 0);
    this.jumpTau = tau;
    this.celebWeight = wgt;
    this.jzLast = pz;
    this.pelvisZ = pz;
    this.havePelvis = true;
  }

  /** Extra turn and tilt of the trunk, before the head is solved: chest turned a little to the look, celebration tilts. */
  private trunkExtras(chestYaw: number): void {
    const C = CELEBRATE;
    const local = this.pose.local;
    let sp = 0;
    let cp = 0;
    if (this.celebration !== CELEB.none && this.celebWeight > 0) {
      const wg = smooth(this.celebWeight);
      if (this.celebration === CELEB.armsWide) {
        sp = C.armsSpine * wg;
        cp = C.armsChest * wg;
      } else {
        sp = keyCurve(JT, JT_SPINE, this.jumpTau) * DEG * wg;
        cp = keyCurve(JT, JT_CHEST, this.jumpTau) * DEG * wg;
      }
    }
    if (sp !== 0) {
      quatFromYawPitchRoll(this.kq1, 0, 0, sp, 0);
      quatMul(local, J.spine * 4, this.kq1, 0, local, J.spine * 4);
    }
    if (cp !== 0 || chestYaw !== 0) {
      quatFromYawPitchRoll(this.kq1, 0, chestYaw, cp, 0);
      quatMul(local, J.chest * 4, this.kq1, 0, local, J.chest * 4);
    }
  }

  /** The celebration lifts or drops the head a little on top of where it looks. */
  private headExtras(): void {
    if (this.celebration === CELEB.none || this.celebWeight <= 0) return;
    const local = this.pose.local;
    const wg = smooth(this.celebWeight);
    const hp = this.celebration === CELEB.armsWide ? CELEBRATE.armsHead * wg : keyCurve(JT, JT_HEAD, this.jumpTau) * DEG * wg;
    quatFromYawPitchRoll(this.kq1, 0, 0, hp / 2, 0);
    quatMul(local, J.neck * 4, this.kq1, 0, local, J.neck * 4);
    quatMul(local, J.head * 4, this.kq1, 0, local, J.head * 4);
  }

  /**
   * Round 7: his hands on his hips, or (bent over, tired) on his knees, blended over the gait's arms by `wgt`: each arm by two-bone
   * IK from the shoulder to the spot, the elbow pointing out and back, written as the shoulder's and the elbow's local turns.
   */
  private restArms(wgt: number, onKnees: boolean): void {
    const o = this.skel.offset;
    const pose = this.pose;
    const local = pose.local;
    const q = this.rq;
    const v = this.v3;
    const k = this.k;
    // the chest's world turn (q 0..3) and place (x, y, z)
    quatMul(q, 0, pose.rootRot, 0, local, J.spine * 4);
    rotateVec(v, 0, pose.rootRot, 0, o[J.spine * 3]!, o[J.spine * 3 + 1]!, o[J.spine * 3 + 2]!);
    let cx = pose.rootPos[0]! + v[0]!, cy = pose.rootPos[1]! + v[1]!, cz = pose.rootPos[2]! + v[2]!;
    rotateVec(v, 0, q, 0, o[J.chest * 3]!, o[J.chest * 3 + 1]!, o[J.chest * 3 + 2]!);
    cx += v[0]!;
    cy += v[1]!;
    cz += v[2]!;
    quatMul(q, 0, q, 0, local, J.chest * 4);
    for (let f = 0; f < 2; f++) {
      const side = sideOf(f);
      const sj = f === 0 ? J.shoulderL : J.shoulderR;
      const ej = f === 0 ? J.elbowL : J.elbowR;
      const wj = f === 0 ? J.wristL : J.wristR;
      rotateVec(v, 0, q, 0, o[sj * 3]!, o[sj * 3 + 1]!, o[sj * 3 + 2]!);
      const sx = cx + v[0]!, sy = cy + v[1]!, sz = cz + v[2]!;
      let tx: number, ty: number, tz: number;
      if (onKnees) {
        // just above the knee as last drawn, a little in front of it
        const kj = FOOT_KNEE[f]! * 3;
        rotateVec(v, 0, pose.rootRot, 0, 0.07 * k, side * 0.02 * k, 0.06 * k);
        tx = this.fk.pos[kj]! + v[0]!;
        ty = this.fk.pos[kj + 1]! + v[1]!;
        tz = this.fk.pos[kj + 2]! + v[2]!;
      } else {
        // on the hip bone, at the side of the waist
        rotateVec(v, 0, pose.rootRot, 0, -0.03 * k, side * 0.165 * k, 0.09 * k);
        tx = pose.rootPos[0]! + v[0]!;
        ty = pose.rootPos[1]! + v[1]!;
        tz = pose.rootPos[2]! + v[2]!;
      }
      // the elbow points out (and back, on the hips)
      rotateVec(v, 0, pose.rootRot, 0, onKnees ? -0.1 : -0.6, side, onKnees ? 0.2 : 0);
      const l1 = Math.hypot(o[ej * 3]!, o[ej * 3 + 1]!, o[ej * 3 + 2]!);
      const l2 = Math.hypot(o[wj * 3]!, o[wj * 3 + 1]!, o[wj * 3 + 2]!);
      solveTwoBone(sx, sy, sz, tx, ty, tz, v[0]!, v[1]!, v[2]!, l1, l2, 0.97, 0.995, q, 4, q, 8, this.ik);
      // (the IK's frame has +x towards the elbow; the arm's own has it the other way: a half turn about the bone)
      quatFromAxisAngle(q, 12, 0, 0, 1, Math.PI);
      quatMul(q, 4, q, 4, q, 12);
      quatMul(q, 8, q, 8, q, 12);
      // local turns: the shoulder from the chest, the elbow from the upper arm
      quatConjugate(q, 16, q, 0);
      quatMul(q, 16, q, 16, q, 4);
      nlerpQuat(local, sj * 4, local, sj * 4, q, 16, wgt);
      quatConjugate(q, 16, q, 4);
      quatMul(q, 16, q, 16, q, 8);
      nlerpQuat(local, ej * 4, local, ej * 4, q, 16, wgt);
    }
  }

  /** The celebration's arms blended over the gait's by `ws` (0..1). */
  private celebArms(ws: number, phase: number): void {
    const C = CELEBRATE;
    const local = this.pose.local;
    for (let f = 0; f < 2; f++) {
      const side = sideOf(f);
      const shoulder = f === 0 ? J.shoulderL : J.shoulderR;
      const elbow = f === 0 ? J.elbowL : J.elbowR;
      let bend: number;
      if (this.celebration === CELEB.armsWide) {
        const roll = C.armsRoll + C.armsFlap * Math.sin(TAU * phase);
        quatFromYawPitchRoll(this.kq1, 0, side * C.armsBack, 0, side * roll);
        bend = C.armsElbow;
      } else {
        const tau = this.jumpTau;
        // the right arm is the fist arm
        const fist = f === 1;
        const pitch = keyCurve(JT, fist ? JT_FIST_PITCH : JT_FREE_PITCH, tau) * DEG;
        const roll = keyCurve(JT, fist ? JT_FIST_ROLL : JT_FREE_ROLL, tau) * DEG;
        quatFromYawPitchRoll(this.kq1, 0, 0, pitch, side * roll);
        bend = keyCurve(JT, fist ? JT_FIST_ELBOW : JT_FREE_ELBOW, tau) * DEG;
      }
      nlerpQuat(local, shoulder * 4, local, shoulder * 4, this.kq1, 0, ws);
      quatFromAxisAngle(this.kq1, 0, 0, 1, 0, -bend);
      nlerpQuat(local, elbow * 4, local, elbow * 4, this.kq1, 0, ws);
    }
  }

  /**
   * Calling for the ball: while he stands (and has for `pointAfter` s) with the flag set, a point cycle runs: the arm
   * rises, holds, lowers, and after a pause rises again. `aim` is the angle (rad, from where he faces) to the look target.
   * Breaking the condition (he moves, the flag goes, a celebration starts) lowers the arm at once.
   */
  private updatePoint(standingNow: boolean, aim: number, aimed: boolean): void {
    const C = CELEBRATE;
    const dt = LOCO.dt;
    const can = this.callBall && standingNow && this.standing && this.kickMode === 0 && this.celebration === CELEB.none && this.standTime >= C.pointAfter;
    let want = 0;
    if (can) {
      if (this.pointT < 0) {
        this.pointT = 0;
        this.pointArm = aimed && aim > 0 ? 0 : 1; // the arm on the side the ball is
        this.pointYaw = this.pointBearing(aim, aimed);
      }
      this.pointT += dt;
      const t = this.pointT;
      if (t < C.pointRaise + C.pointHold) want = 1;
      if (t > C.pointRaise + C.pointHold + C.pointLower + C.pointGap) this.pointT = -1;
    } else {
      this.pointT = -1;
    }
    this.pointRaw = clamp(this.pointRaw + clamp(want - this.pointRaw, -dt / C.pointLower, dt / C.pointRaise), 0, 1);
    this.pointWeight = this.pointRaw;
    if (this.pointRaw > 0) {
      const target = this.pointBearing(aim, aimed);
      const step = C.pointFollow * dt;
      this.pointYaw += clamp(target - this.pointYaw, -step, step);
    }
    this.pointChestYaw = this.pointRaw > 0 ? C.pointChest * this.pointYaw * smooth(this.pointRaw) : 0;
  }

  /** Where the pointing arm aims (rad from where he faces): at the look target, kept on the arm's own side. */
  private pointBearing(aim: number, aimed: boolean): number {
    const C = CELEBRATE;
    const b = aimed ? clamp(aim, -C.pointBearingMax, C.pointBearingMax) : 0;
    return this.pointArm === 0 ? clamp(b, -20 * DEG, C.pointBearingMax) : clamp(b, -C.pointBearingMax, 20 * DEG);
  }

  /** The pointing arm: raised ahead and a little up towards the bearing, the elbow bending on the way. */
  private pointArms(ws: number): void {
    const C = CELEBRATE;
    const local = this.pose.local;
    const f = this.pointArm;
    const side = sideOf(f);
    const shoulder = f === 0 ? J.shoulderL : J.shoulderR;
    const elbow = f === 0 ? J.elbowL : J.elbowR;
    quatFromYawPitchRoll(this.kq1, 0, this.pointYaw, -(Math.PI / 2 + C.pointElevation), side * 6 * DEG);
    nlerpQuat(local, shoulder * 4, local, shoulder * 4, this.kq1, 0, ws);
    quatFromAxisAngle(this.kq1, 0, 0, 1, 0, -(C.pointElbow + C.pointElbowRaise * Math.sin(Math.PI * ws)));
    nlerpQuat(local, elbow * 4, local, elbow * 4, this.kq1, 0, Math.min(1, ws * 8));
  }

  // ------------------------------------------------------------------ the dribble touch (step 5)

  /**
   * Where foot f's ankle has to be for its laces (the instep contact point) to be on the ball's centre, with the foot
   * turned `yaw` and pitched `pitch`; nearer the hip if the leg cannot reach. Written to v3 (x, y, z).
   */
  private touchTarget(f: number, x: number, y: number, ch: number, sh: number, dv: DribbleView, yaw: number, pitch: number): void {
    const ox = this.toeFwd / 2;
    const oz = -this.ankleH / 2;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const horiz = ox * cp + oz * sp;
    let tx = dv.ballX - cy * horiz;
    let ty = dv.ballY - sy * horiz;
    let tz = dv.ballZ - (-ox * sp + oz * cp);
    // the leg's reach from the hip (the pelvis is where the simulation has him; its height as last drawn)
    const hx = x - sh * sideOf(f) * this.hipHalf;
    const hy = y + ch * sideOf(f) * this.hipHalf;
    const hz = this.havePelvis ? this.pelvisZ : this.rest * LOCO.pelvisSprint;
    const lim = DRIBBLE.reach * (this.thigh + this.shank);
    const dx = tx - hx;
    const dy = ty - hy;
    const dz = tz - hz;
    const d = Math.hypot(dx, dy, dz);
    if (d > lim) {
      const r = lim / d;
      tx = hx + dx * r;
      ty = hy + dy * r;
      tz = hz + dz * r;
    }
    this.v3[0] = tx;
    this.v3[1] = ty;
    this.v3[2] = tz;
  }

  // ------------------------------------------------------------------ the kick (step 4)

  /** Copy the pose just drawn into the history (slot 0), moving the last one to slot 1. */
  private saveHistory(): void {
    this.hAnkle.copyWithin(6, 0, 6);
    this.hFootQ.copyWithin(8, 0, 8);
    this.hRoot.copyWithin(3, 0, 3);
    this.hYpr.copyWithin(3, 0, 3);
    for (let f = 0; f < 2; f++) {
      const a = FOOT_ANKLE[f]!;
      for (let c = 0; c < 3; c++) this.hAnkle[f * 3 + c] = this.fk.pos[a * 3 + c]!;
      for (let c = 0; c < 4; c++) this.hFootQ[f * 4 + c] = this.fk.rot[a * 4 + c]!;
    }
    for (let c = 0; c < 3; c++) this.hRoot[c] = this.pose.rootPos[c]!;
    quatCopy(this.lastRootRot, 0, this.pose.rootRot, 0);
    this.lastPitch[0] = this.footPitch[0]!;
    this.lastPitch[1] = this.footPitch[1]!;
    yprFromQuat(this.pose.rootRot, 0, this.hYpr, 0);
    this.outLocal.set(this.pose.local);
    quatCopy(this.outRoot, 0, this.pose.rootRot, 0);
    this.haveOut = true;
  }

  /** Start, move on or end the kick from what the simulation says this step. Runs before the feet. */
  private updateKickMode(v: number, standingNow: boolean): void {
    const view = this.kView;
    const mode = this.kickMode;
    // a jump owns the body: no kick starts until it is over
    if (this.jumpPhase >= JUMP_PHASE.crouch) return;
    if (!view) {
      if (mode === 1) this.abortKick();
      return;
    }
    if (mode === 0) {
      if (view.pending) this.enterKick(2);
      else if (view.charge > 0 && view.canKick && v < KICK.chargeMaxSpeed && (standingNow || v < KICK.chargeMaxSpeed)) this.enterKick(1);
    } else if (mode === 1) {
      if (view.pending) this.startSwing();
      else if (view.charge === 0 || !view.canKick || v > 2 * KICK.chargeMaxSpeed) this.abortKick();
    } else if (mode === 3) {
      // the ball came back within reach and he kicks again: a new swing from where the foot is
      if (view.pending) this.startSwing();
    }
  }

  /** The kick takes the feet and the pelvis from the gait, starting from the pose last drawn. */
  private enterKick(mode: number): void {
    const view = this.kView!;
    const dt = LOCO.dt;
    this.kickMode = mode;
    this.kickStep = 0;
    this.kickContactStep = -1;
    this.kickFoot = mode === 1 ? view.strongFoot : view.foot;
    this.finish = view.finish;
    this.kickStyle = mode === 1 ? view.chargeStyle : view.style;
    this.kPStepped = false;
    this.kHopDone = false;
    this.kGaitP = false;
    this.kPLandAt = -1;
    this.kTop = -1;
    this.kLand = -1;
    this.kLandedAt = -1;
    this.kExit = 0;
    this.kPower = 0;
    this.standing = false;
    this.standTime = 0;
    this.kDirX = Math.cos(this.heading);
    this.kDirY = Math.sin(this.heading);
    contactOffset(this.skel, this.kickStyle, this.kickFoot, this.kOff);
    for (let f = 0; f < 2; f++) {
      this.kPeel[f] = -1;
      this.settling[f] = 0;
      if (this.contact[f]) this.kState[f] = K_DOWN;
      else {
        // in the air: it keeps flying from where it is, at the speed it had; its target is set by the kick each step
        this.kState[f] = K_FLY;
        this.kFkind[f] = FLY_PLANT;
        for (let c = 0; c < 3; c++) {
          this.kFp[f * 3 + c] = this.hAnkle[f * 3 + c]!;
          this.kFv[f * 3 + c] = (this.hAnkle[f * 3 + c]! - this.hAnkle[6 + f * 3 + c]!) / dt;
        }
        this.kFfrom[f] = 0;
        // (Milestone 3: in a wind-up, nothing else gives it a landing: it comes down within a short step, or it would hang
        // in the air, and the other foot stay planted, for as long as the button is held)
        this.kFland[f] = mode === 1 ? KICK.plantStepSteps : 1 << 20;
        this.kFlift[f] = 0;
        this.kFyaw0[f] = this.footYaw[f]!;
        this.kFpitch0[f] = this.footPitch[f]!;
      }
    }
    for (let c = 0; c < 3; c++) {
      this.kP[c] = this.hRoot[c]!;
      this.kPv[c] = (this.hRoot[c]! - this.hRoot[3 + c]!) / dt;
      this.kA[c] = this.hYpr[c]!;
      this.kAv[c] = wrapPi(this.hYpr[c]! - this.hYpr[3 + c]!) / dt;
    }
    if (mode === 2) this.startSwing();
  }

  /** The button is let go (or a new kick comes during the follow-through): the swing to contact starts now. */
  private startSwing(): void {
    const view = this.kView!;
    this.kickMode = 2;
    if (this.kGaitP) {
      // a new kick while running on: the plant foot is the kick's again, as the gait has it
      this.kGaitP = false;
      const pf = 1 - this.kickFoot;
      if (this.contact[pf]) this.kState[pf] = K_DOWN;
      else {
        this.kState[pf] = K_FLY;
        this.kFkind[pf] = FLY_PLANT;
        for (let c = 0; c < 3; c++) {
          this.kFp[pf * 3 + c] = this.ankle[pf * 3 + c]!;
          this.kFv[pf * 3 + c] = (this.hAnkle[pf * 3 + c]! - this.hAnkle[6 + pf * 3 + c]!) / LOCO.dt;
        }
        this.kFfrom[pf] = this.kickStep;
        this.kFland[pf] = 1 << 20;
        this.kFlift[pf] = 0;
        this.kFyaw0[pf] = this.footYaw[pf]!;
        this.kFpitch0[pf] = this.footPitch[pf]!;
      }
    }
    this.finish = view.finish;
    if (view.style !== this.kickStyle || view.foot !== this.kickFoot) {
      // (charged with another button): the striking point is redefined where the foot is now
      this.kickStyle = view.style;
      this.kickFoot = view.foot;
      contactOffset(this.skel, this.kickStyle, this.kickFoot, this.kOff);
      if (this.kState[this.kickFoot] === K_STRIKE) this.kState[this.kickFoot] = K_DOWN;
    }
    this.kPower = view.power;
    this.kTop = -1;
    this.kLand = -1;
    const f = this.kickFoot;
    if (this.kState[f] !== K_STRIKE) this.startStrike(f);
    this.kSwingFrom = this.kickStep;
    this.kPlantar0 = this.kPlantar;
    this.kTwist0 = this.kTwist;
    // a swing that starts low lifts the foot clear of the grass on its way
    this.kSwingLift = this.kC[2]! < 0.12 * this.k ? (KICK.swingLift[this.kickStyle] ?? 0.1) * this.k : 0;
    // a shot whose foot starts behind him comes through in two parts (thigh, then shank)
    const ch = Math.cos(this.heading);
    const sh = Math.sin(this.heading);
    const behind = (this.kC[0]! - this.pose.rootPos[0]!) * ch + (this.kC[1]! - this.pose.rootPos[1]!) * sh;
    this.kVia = this.kickStyle === INSTEP && view.stepsLeft > KICK.whipSteps + 2 && behind < -KICK.viaFrom * this.k;
    if (this.kVia) this.kSwingLift = 0;
  }

  /** The kicking foot leaves the gait: from now on it is driven by its striking point, from where that point was. */
  private startStrike(f: number): void {
    const dt = LOCO.dt;
    const was = this.kState[f];
    this.kState[f] = K_STRIKE;
    this.contact[f] = 0;
    this.heelUp[f] = 0;
    this.kLandedAt = -1;
    // the striking point in the last two drawn poses
    for (let slot = 1; slot >= 0; slot--) {
      rotateVec(this.kv, 0, this.hFootQ, slot * 8 + f * 4, this.kOff[0]!, this.kOff[1]!, this.kOff[2]!);
      for (let c = 0; c < 3; c++) {
        const p = this.hAnkle[slot * 6 + f * 3 + c]! + this.kv[c]!;
        if (slot === 1) this.kCv[c] = p;
        else {
          this.kCv[c] = (p - this.kCv[c]!) / dt;
          this.kC[c] = p;
        }
      }
    }
    // a foot leaving the ground while he runs leaves moving on with him (as the gait's running feet do)
    if (was === K_DOWN && this.speed > 0.3) {
      this.kCv[0] = this.kCv[0]! + Math.cos(this.heading) * this.speed;
      this.kCv[1] = this.kCv[1]! + Math.sin(this.heading) * this.speed;
    }
    quatCopy(this.kLocal0, 0, this.pose.local, FOOT_ANKLE[f]! * 4);
    this.kLocalFrom = this.kickStep;
    // the designed ankle starts where the gait had it
    yprFromQuat(this.kLocal0, 0, this.kv, 0);
    this.kPlantar = this.kv[1]!;
    this.kTwist = this.kv[0]!;
    this.kPole0 = this.footYaw[f]!;
    yprFromQuat(this.pose.rootRot, 0, this.kv, 0);
    this.kPoleRel = wrapPi(this.kPole0 - this.kv[0]!);
    this.kPoleSide = this.kPoleRel >= 0 ? 1 : -1;
    this.kPoleFrom = this.kickStep;
    this.kSwingFrom = this.kickStep;
    this.kSwingLift = 0;
  }

  /** A foot starts to fly (step to the plant spot, hop, or lift to run on). `land` is the kick step it lands on. */
  private startFly(f: number, land: number, lift: number, kind: number): void {
    const was = this.kState[f];
    this.kState[f] = K_FLY;
    this.contact[f] = 0;
    this.heelUp[f] = 0;
    this.kFkind[f] = kind;
    this.kPeel[f] = -1;
    for (let c = 0; c < 3; c++) {
      this.kFp[f * 3 + c] = this.ankle[f * 3 + c]!;
      if (was === K_DOWN) this.kFv[f * 3 + c] = 0;
    }
    if (was === K_DOWN && this.speed > 0.3) {
      this.kFv[f * 3] = Math.cos(this.heading) * this.speed;
      this.kFv[f * 3 + 1] = Math.sin(this.heading) * this.speed;
    }
    this.kFfrom[f] = this.kickStep;
    this.kFland[f] = Math.max(this.kickStep + 1, land);
    this.kFlift[f] = lift;
    this.kFyaw0[f] = this.footYaw[f]!;
    this.kFpitch0[f] = this.footPitch[f]!;
  }

  /** The button was let go with no kick, or he started to run: the foot comes down, no contact. */
  private abortKick(): void {
    this.kickMode = 3;
    this.kickContactStep = this.kickStep;
    this.kTop = this.kickStep;
    this.kLand = this.kickStep + 12;
    if (this.kState[this.kickFoot] !== K_STRIKE) this.kLandedAt = this.kickStep;
    // (Milestone 3: a foot in the air with no landing planned yet, as one caught in the air when the wind-up began, comes
    // down within a short step: otherwise it would hang in the air, and the other foot stay planted, while he runs on)
    for (let f = 0; f < 2; f++) if (this.kState[f] === K_FLY) this.kFland[f] = Math.min(this.kFland[f]!, this.kickStep + KICK.minStepSteps);
  }

  /**
   * One step of the kick: the plant foot, the kicking foot's striking point, the pelvis. Writes the feet (ankle, yaw,
   * pitch, contact) and the pelvis into the pose; the legs are solved after.
   */
  private kickBody(x: number, y: number, heading: number, v: number, dist: number, w: number, fade: number, duty: number, stride: number, standingNow: boolean): void {
    const L = LOCO;
    const K = KICK;
    const k = this.k;
    const dt = L.dt;
    const view = this.kView;
    const n = this.kickStep + 1;
    const kf = this.kickFoot;
    const pf = 1 - kf;
    const st = this.kickStyle;
    const ch = Math.cos(heading);
    const sh = Math.sin(heading);
    const vx = ch * v;
    const vy = sh * v;
    const moving = dist > 1e-9;
    const pose = this.pose;

    // ---- the kick's direction and the ball's spot at contact
    if (this.kickMode === 1 && view) {
      // backswing while the button is held: the kick will go where he faces, the ball to its spot beside the plant foot
      const side = kf === 1 ? 1 : -1;
      this.kDirX = ch;
      this.kDirY = sh;
      this.kSpotX = x + ch * view.spotAhead + sh * side * view.spotSide;
      this.kSpotY = y + sh * view.spotAhead - ch * side * view.spotSide;
    } else if (view && view.pending && this.kickMode === 2) {
      this.kDirX = view.dirX;
      this.kDirY = view.dirY;
      this.kSpotX = view.spotX;
      this.kSpotY = view.spotY;
      this.kickContactStep = n + view.stepsLeft;
    }
    if (view && view.released) {
      this.kSpotX = view.releaseX;
      this.kSpotY = view.releaseY;
    }
    const ux = this.kDirX;
    const uy = this.kDirY;
    const dirA = Math.atan2(uy, ux);
    const ks = sideOf(kf);
    // the plant foot's side of the kick line (left of it for a right-footed kick)
    const sPx = uy * ks;
    const sPy = -ux * ks;
    const spotZ = view ? view.ballRadius : 0.11;
    const plantX = this.kSpotX - ux * K.plantBehind * k + sPx * K.plantBeside * k;
    const plantY = this.kSpotY - uy * K.plantBehind * k + sPy * K.plantBeside * k;
    // the plant foot points along the kick, but never more than 40 degrees off his run
    const plantYaw = heading + clamp(wrapPi(dirA - heading), -40 * DEG, 40 * DEG) + sideOf(pf) * L.toeOut;
    const charge = this.kickMode === 1 && view ? smooth(view.charge) : 0;
    const contactAt = this.kickContactStep;

    // ---- the plant foot
    const gaitP = this.kGaitP;
    const pState = this.kState[pf];
    // where the pelvis will be at contact (the pelvis plan below aims there)
    const pcx = this.kSpotX - ux * K.pelvisBehind * k + sPx * K.pelvisSide * k;
    const pcy = this.kSpotY - uy * K.pelvisBehind * k + sPy * K.pelvisSide * k;
    if (gaitP) {
      // the gait has it (stance, toe-off, swing): nothing to do here
    } else if (this.kickMode === 1) {
      const pdx = this.ankle[pf * 3]! - plantX;
      const pdy = this.ankle[pf * 3 + 1]! - plantY;
      if (pState === K_DOWN && !this.kPStepped && Math.hypot(pdx, pdy) > K.replantTol * k) {
        this.startFly(pf, n - 1 + K.plantStepSteps, K.plantStepLift * k, FLY_PLANT);
        this.kPStepped = true;
      }
    } else if (this.kickMode === 2) {
      // planted near its spot (where it would still hold him at contact): it stays; otherwise a quick skip to the spot,
      // settle before impact when the approach leaves a spare step
      const settle = contactAt - (v < 5 && contactAt - n > K.minStepSteps ? 1 : 0);
      const far = Math.hypot(this.ankle[pf * 3]! - plantX, this.ankle[pf * 3 + 1]! - plantY) > K.plantKeep * k;
      if (pState === K_DOWN && far && contactAt - n >= K.minStepSteps) {
        this.startFly(pf, settle, K.plantStepLift * k, FLY_PLANT);
      } else if (pState === K_FLY) {
        this.kFkind[pf] = FLY_PLANT;
        this.kFland[pf] = Math.max(n, Math.min(this.kFland[pf]!, settle));
      }
    } else if (pState === K_DOWN && !moving && !this.kHopDone && st === INSTEP && this.kPower > K.hopPower && n >= contactAt + K.hopFrom && this.kTop >= 0) {
      // a small hop on the plant foot after a hard shot from standing
      this.kHopDone = true;
      this.startFly(pf, n - 1 + K.hopSteps, K.hopLift * k, FLY_HOP);
      this.kFt[pf * 3] = this.ankle[pf * 3]! + ux * K.hopForward * k;
      this.kFt[pf * 3 + 1] = this.ankle[pf * 3 + 1]! + uy * K.hopForward * k;
    }

    // ---- flying feet (the plant foot stepping to its spot, or hopping)
    for (let f = 0; f < 2; f++) {
      if (this.kState[f] !== K_FLY || (gaitP && f === pf)) continue;
      const o = f * 3;
      const kind = this.kFkind[f];
      let tx: number, ty: number, yaw1: number, pitch1: number;
      if (kind === FLY_PLANT) {
        // its spot beside the ball, as near as it can get in the steps it has (a foot moves at most so fast against him)
        const left = Math.max(0, this.kFland[f]! - n);
        const bx = x + vx * left * dt;
        const by = y + vy * left * dt;
        let rx = plantX - bx;
        let ry = plantY - by;
        const r0x = this.kFp[o]! - x;
        const r0y = this.kFp[o + 1]! - y;
        const need = Math.hypot(rx - r0x, ry - r0y);
        const can = K.footRelSpeed * k * (left + 1);
        if (need > can) {
          rx = r0x + ((rx - r0x) * can) / need;
          ry = r0y + ((ry - r0y) * can) / need;
        }
        tx = bx + rx;
        ty = by + ry;
        // it lands with the pitch the gait's stance gives a foot that far ahead of him (so the gait can take it on)
        pitch1 = this.kickMode === 1 || v < 0.3 ? 0 : this.stancePitch(this.stanceShare(pf, rx * ch + ry * sh, duty, stride), w, fade);
        yaw1 = plantYaw;
      } else {
        tx = this.kFt[o]!;
        ty = this.kFt[o + 1]!;
        pitch1 = 0;
        yaw1 = this.kFyaw0[f]!;
      }
      const tz = this.groundAnkleZ(pitch1);
      // running, it comes down still moving on with him (as the gait's feet do), so it never reaches out ahead first
      const carry = kind === FLY_PLANT ? K.landCarry : 0;
      hermiteStep3(this.kFp, this.kFv, o, tx, ty, tz, vx * carry, vy * carry, 0, this.kFland[f]! - n + 1, dt);
      const span = Math.max(1, this.kFland[f]! - this.kFfrom[f]!);
      const s = clamp((n - this.kFfrom[f]!) / span, 0, 1);
      const e = smooth(s);
      // (Milestone 3: turning at most `footYawStep` a step, as the gait's feet in the air)
      const yawNow = this.footYaw[f]!;
      const yaw = yawNow + clamp(wrapPi(this.kFyaw0[f]! + wrapPi(yaw1 - this.kFyaw0[f]!) * e - yawNow), -L.footYawStep, L.footYawStep);
      const pitch = lerp(this.kFpitch0[f]!, pitch1, e);
      this.footYaw[f] = yaw;
      this.footPitch[f] = pitch;
      if (n >= this.kFland[f]!) {
        // down: locked where it landed
        this.kState[f] = K_DOWN;
        this.contact[f] = 1;
        this.landedNow[f] = 1;
        this.heelUp[f] = 0;
        this.plantAnkleLock(f);
        this.ankle[o] = tx;
        this.ankle[o + 1] = ty;
        this.ankle[o + 2] = tz;
        this.footPitch[f] = pitch1;
        this.footYaw[f] = yaw;
        if (f === pf) this.kPLandAt = n;
        continue;
      }
      let z = this.kFp[o + 2]! + this.kFlift[f]! * Math.sin(Math.PI * s);
      const toeZ = z - this.toeFwd * Math.sin(pitch) - this.ankleH * Math.cos(pitch);
      const heelZ = z + L.heelBack * k * Math.sin(pitch) - this.ankleH * Math.cos(pitch);
      const low = Math.min(toeZ, heelZ);
      if (low < 0.005 * k) z += 0.005 * k - low;
      this.ankle[o] = this.kFp[o]!;
      this.ankle[o + 1] = this.kFp[o + 1]!;
      this.ankle[o + 2] = z;
    }

    // ---- the kicking foot
    if (this.kState[kf] === K_DOWN) {
      const pDown = this.kState[pf] === K_DOWN;
      if ((this.kickMode === 1 && pDown) || this.kickMode === 2) this.startStrike(kf);
    }
    if (this.kGaitP && this.kState[kf] === K_STRIKE && !this.kWrapped[kf]) {
      // running on: the kicking foot lands when the gait clock brings its phase round
      const left = ((1 - this.footPhase[kf]!) * stride) / Math.max(dist * this.afterClock(v), 1e-4);
      this.kLand = n + Math.max(1, Math.ceil(left - 1e-6));
      this.kTop = Math.min(this.kTop, Math.max(n, this.kLand - K.landMin), Math.max(n, contactAt + Math.round((this.kLand - contactAt) * K.topShare)));
    }
    const chip = this.finish === 'chip';
    const plantarC = chip ? 17 * DEG : K.plantarContact[st]!;
    // (Round 7: a finesse with the outside of the foot is struck with the toes turned in)
    const twistC = st === SIDE_FOOT ? ks * K.twistSide : this.finish === 'finesse' ? -ks * 30 * DEG : 0;
    if (this.kState[kf] === K_STRIKE) {
      // the kicking hip's spot on the ground
      const sKx = -sPx;
      const sKy = -sPy;
      if (this.kickMode === 1) {
        const back = (chip ? 0.42 : 1) * (K.backReach[st] ?? 0.3) * k * charge;
        const hx = this.kP[0]! + sKx * this.hipHalf;
        const hy = this.kP[1]! + sKy * this.hipHalf;
        const tz = 0.07 * k + (chip ? 0.55 : 1) * (K.backLift[st] ?? 0.3) * k * charge;
        // a shorter leg takes the wind-up a little more gently (step 7a: at 1.65 m the knee turned 25.3 degrees a step at its start)
        const wn = K.chargeFreq * Math.min(1, k);
        this.kC[0] = springStep(this.kC[0]!, this.kCv, 0, hx - ux * back, wn, dt);
        this.kC[1] = springStep(this.kC[1]!, this.kCv, 1, hy - uy * back, wn, dt);
        this.kC[2] = springStep(this.kC[2]!, this.kCv, 2, tz, wn, dt);
        this.kPlantar = (K.plantarBack[st] ?? 0) * charge;
        this.kTwist = st === SIDE_FOOT ? ks * K.twistSide * 0.6 * charge : 0;
        this.kCOut.set(this.kC);
      } else if (this.kickMode === 2) {
        const sp = K.footSpeed[st] ?? 6;
        const via = contactAt - K.whipSteps;
        if (this.kVia && n <= via) {
          // the shot's down-swing, first part: the thigh comes through with the knee still bent (the foot high, under
          // the kicking hip), then the shank whips to the ball (thigh, then shank)
          const t = (via - n) * dt;
          const hx = this.kP[0]! + sKx * this.hipHalf + vx * t;
          const hy = this.kP[1]! + sKy * this.hipHalf + vy * t;
          hermiteStep3(
            this.kC, this.kCv, 0,
            hx - ux * K.viaBack * k, hy - uy * K.viaBack * k, K.viaUp * k,
            vx + ux * K.viaSpeed, vy + uy * K.viaSpeed, -K.viaDrop,
            via - n + 1, dt,
          );
        } else {
          hermiteStep3(this.kC, this.kCv, 0, this.kSpotX, this.kSpotY, spotZ, vx + ux * sp, vy + uy * sp, K.footUp[st] ?? 0, contactAt - n + 1, dt);
        }
        const s = clamp((n - this.kSwingFrom) / Math.max(1, contactAt - this.kSwingFrom), 0, 1);
        // the ankle sets itself evenly over the down-swing (its turn spread over every step)
        const e = 0.5 * s + 0.5 * smooth(s);
        this.kPlantar = lerp(this.kPlantar0, plantarC, e);
        this.kTwist = lerp(this.kTwist0, twistC, e);
        this.kCOut[0] = this.kC[0]!;
        this.kCOut[1] = this.kC[1]!;
        const bump = Math.sin(Math.PI * s);
        this.kCOut[2] = this.kC[2]! + this.kSwingLift * bump * bump;
      } else if (this.kGaitP ? this.kWrapped[kf] === 1 : n >= this.kLand) {
        // the foot comes down where the gait (or the stance) wants it: running, when the gait clock says it lands
        this.kState[kf] = K_DOWN;
        this.contact[kf] = 1;
        this.landedNow[kf] = 1;
        this.heelUp[kf] = 0;
        this.plantAnkleLock(kf);
        this.landSpot(kf, x, y, heading, v, w, fade, 0);
        // (Milestone 3: a landing that comes before the foot has reached its spot, as the simulation stops him dead or
        // the clock runs early, puts the foot down where it is, turned as far towards the landing as a step allows,
        // instead of moving it across in one step)
        const o = kf * 3;
        if (Math.hypot(this.kv[0]! - this.ankle[o]!, this.kv[1]! - this.ankle[o + 1]!) > L.landSnap * k) {
          this.kv[0] = this.ankle[o]!;
          this.kv[1] = this.ankle[o + 1]!;
          this.kLandYaw = this.footYaw[kf]! + clamp(wrapPi(this.kLandYaw - this.footYaw[kf]!), -L.footYawStep, L.footYawStep);
        }
        this.ankle[o] = this.kv[0]!;
        this.ankle[o + 1] = this.kv[1]!;
        this.ankle[o + 2] = this.groundAnkleZ(this.kLandPitch);
        this.footYaw[kf] = this.kLandYaw;
        this.footPitch[kf] = this.kLandPitch;
        this.kLandedAt = n;
      } else if (n <= this.kTop) {
        // follow-through: on past the ball and up, in front of him as he moves on (within the leg's reach); running,
        // lower and shorter, as the foot must come down for the next stride
        const run = clamp(v / SPRINT_V, 0, 1);
        let ahead = (K.followAhead[st] ?? 0.5) * k * lerp(1, 0.8, run);
        let up = (K.followUp[st] ?? 0.3) * k * lerp(1, 0.6, run);
        if (st === INSTEP) {
          // a shot finishes high in front: at full power the foot comes up to his hip, at the least power about half
          // way; as far ahead of his kicking hip as the leg reaches (nearly straight)
          up = this.rest * lerp(K.followHighLow, K.followHigh, this.kPower);
          const dz = Math.max(0, this.pelvisZ - up - 0.05 * k);
          const r = K.followReach * (this.thigh + this.shank);
          ahead = Math.sqrt(Math.max(0, r * r - dz * dz));
        }
        // the ankle relaxes from its strike towards a loose point on the way up
        this.kPlantar = lerp(plantarC, K.plantarFollow, smooth((n - contactAt) / Math.max(1, this.kTop - contactAt)));
        this.kTwist = twistC * (1 - smooth((n - contactAt) / Math.max(1, this.kTop - contactAt)));
        const t = (this.kTop - n) * dt;
        // (Round 7: the chip's stab stops short and low under where the ball was; the finesse's leg wraps across in front of
        // him, up to the knee, the inside of the foot; struck with the outside it flicks out away from him)
        if (chip) { ahead *= 0.5; up *= 0.42; }
        let cross = 0;
        if (this.finish === 'finesse') {
          cross = (st === SIDE_FOOT ? 0.38 : -0.3) * k;
          if (st === SIDE_FOOT) up = 0.46 * k;
          else { ahead *= 0.7; up *= 0.55; }
        }
        const sKx = sPx * (cross - this.hipHalf);
        const sKy = sPy * (cross - this.hipHalf);
        // (Milestone 3: along the kick, but never further than `followMaxOff` from where he now runs: the simulation can
        // turn him away from the kick straight after it)
        const fa = heading + clamp(wrapPi(dirA - heading), -L.followMaxOff, L.followMaxOff);
        const fx = Math.cos(fa);
        const fy = Math.sin(fa);
        hermiteStep3(
          this.kC, this.kCv, 0,
          (st === INSTEP ? this.kP[0]! : x) + vx * t + fx * ahead + sKx, (st === INSTEP ? this.kP[1]! : y) + vy * t + fy * ahead + sKy, up,
          vx, vy, 0,
          this.kTop - n + 1, dt,
        );
        this.kCOut.set(this.kC);
      } else {
        // down to the landing: the striking point goes where it will be when the foot is down
        this.landSpot(kf, x, y, heading, v, w, fade, (this.kLand - n) * dt);
        quatFromYawPitchRoll(this.kLandQ, 0, this.kLandYaw, this.kLandPitch, 0);
        rotateVec(this.kv, 0, this.kLandQ, 0, this.kOff[0]!, this.kOff[1]!, this.kOff[2]!);
        // (landSpot wrote the ankle spot into kq4)
        // (as a running foot in the gait, it comes down still moving on with him, a little slower: it never reaches
        // out ahead of him to stop dead)
        hermiteStep3(
          this.kC, this.kCv, 0,
          this.kq4[0]! + this.kv[0]!, this.kq4[1]! + this.kv[1]!, this.groundAnkleZ(this.kLandPitch) + this.kv[2]!,
          vx * K.landCarry, vy * K.landCarry, 0,
          this.kLand - n + 1, dt,
        );
        this.kCOut.set(this.kC);
      }
    }

    // ---- the pelvis
    const kRot = kf === 1 ? 1 : -1; // + turns his kicking hip forward
    const rollUp = kf === 1 ? -1 : 1; // + raises his kicking hip
    let wantYaw: number;
    let wantPitch: number;
    let wantRoll: number;
    const base = this.rest * lerp(LOCO.pelvisWalk, LOCO.pelvisJog, w);
    // where the plant foot is, or will land
    const plantNowX = this.kState[pf] === K_FLY && !gaitP ? this.kFp[pf * 3]! : this.ankle[pf * 3]!;
    const plantNowY = this.kState[pf] === K_FLY && !gaitP ? this.kFp[pf * 3 + 1]! : this.ankle[pf * 3 + 1]!;
    if (this.kickMode === 1) {
      // standing backswing: the weight goes onto the plant foot, the kicking hip back
      const share = 0.3 + 0.25 * charge;
      const tx = lerp(x, plantNowX - sPx * this.hipHalf, share);
      const ty = lerp(y, plantNowY - sPy * this.hipHalf, share);
      wantYaw = dirA - kRot * K.hipBack * charge;
      wantPitch = K.pelvisTilt * 0.5 * charge;
      wantRoll = rollUp * K.pelvisRoll[st]! * 0.5 * charge;
      quatFromYawPitchRoll(this.kq1, 0, wantYaw, wantPitch, wantRoll);
      const tz = Math.min(this.rest * (0.975 - 0.05 * charge), this.reachZ(pf, plantNowX, plantNowY, this.groundAnkleZ(0), tx, ty, this.kq1, K.plantReach));
      const wn = K.chargeFreq * 0.8;
      this.kP[0] = springStep(this.kP[0]!, this.kPv, 0, tx, wn, dt);
      this.kP[1] = springStep(this.kP[1]!, this.kPv, 1, ty, wn, dt);
      this.kP[2] = springStep(this.kP[2]!, this.kPv, 2, tz, wn, dt);
      this.kA[0] = springStep(this.kA[0]!, this.kAv, 0, this.kA[0]! + wrapPi(wantYaw - this.kA[0]!), wn, dt);
      this.kA[1] = springStep(this.kA[1]!, this.kAv, 1, wantPitch, wn, dt);
      this.kA[2] = springStep(this.kA[2]!, this.kAv, 2, wantRoll, wn, dt);
    } else {
      let end: number;
      let tx: number, ty: number, tz: number;
      if (this.kickMode === 2) {
        end = contactAt;
        tx = pcx;
        ty = pcy;
        wantYaw = heading + clamp(wrapPi(dirA - heading), -K.pelvisTurnMax, K.pelvisTurnMax) + kRot * K.hipForward[st]!;
        // (Round 7: a chip is struck leaning back, the pelvis tipped back; a finesse with the kicking hip lifted high, the body open)
        wantPitch = this.finish === 'chip' ? -K.pelvisTilt : K.pelvisTilt;
        wantRoll = rollUp * (K.pelvisRoll[st]! + (this.finish === 'finesse' ? 8 * DEG : 0));
        quatFromYawPitchRoll(this.kq1, 0, wantYaw, wantPitch, wantRoll);
        // the pelvis at contact: low enough for the plant leg to hold him, bent; then along the kick line as far back
        // from the ball as gives the kicking knee its bend at impact (Checked: about 24 degrees short of straight)
        const ankleUp = st === INSTEP ? 0.1 * k : 0.04 * k;
        const ankX = this.kSpotX - ux * 0.05 * k;
        const ankY = this.kSpotY - uy * 0.05 * k;
        const plantLandX = this.kState[pf] === K_FLY ? plantX : plantNowX;
        const plantLandY = this.kState[pf] === K_FLY ? plantY : plantNowY;
        const plantZ = this.groundAnkleZ(this.landPitch(w, fade));
        const knee = K.kneeContact[st] ?? 30 * DEG;
        const want = Math.sqrt(this.thigh * this.thigh + this.shank * this.shank + 2 * this.thigh * this.shank * Math.cos(knee));
        // (never so far that the plant leg, reaching forward, would crouch him below `pelvisMin` of his height)
        const zAt = (sx: number, sy: number) =>
          Math.min(this.rest * K.pelvisContact[st]!, this.reachZ(pf, plantLandX, plantLandY, plantZ, sx, sy, this.kq1, K.plantReach));
        rotateVec(this.kv, 0, this.kq1, 0, 0, ks * this.hipHalf, 0);
        const hipOx = this.kv[0]!;
        const hipOy = this.kv[1]!;
        const hipOz = this.kv[2]!;
        let shift = 0;
        tz = zAt(tx, ty);
        for (let it = 0; it < 3; it++) {
          const dz = tz + hipOz - (spotZ + ankleUp);
          const h = Math.sqrt(Math.max(0, want * want - dz * dz));
          // the kicking hip h behind the ankle along the kick (its sideways place kept)
          const along = (pcx + hipOx - ankX) * ux + (pcy + hipOy - ankY) * uy;
          let next = clamp(-h - along, -K.pelvisShiftMax * k, K.pelvisShiftMax * k);
          // ... and never so far back that his chest cannot be over the plant foot (it is ahead of the pelvis by the
          // trunk's lean): the pelvis at most `overBack` behind the plant foot along the kick
          const behindPlant = (plantLandX - (pcx + ux * next)) * ux + (plantLandY - (pcy + uy * next)) * uy;
          const over = K.overBack[st] ?? 1;
          if (behindPlant > over * k) next += behindPlant - over * k;
          let z = zAt(pcx + ux * next, pcy + uy * next);
          for (let tries = 0; tries < 4 && z < this.rest * K.pelvisMin[st]!; tries++) {
            next *= 0.6;
            z = zAt(pcx + ux * next, pcy + uy * next);
          }
          shift = next;
          tz = z;
        }
        tx = pcx + ux * shift;
        ty = pcy + uy * shift;
        tz = Math.min(tz, this.reachZ(kf, ankX, ankY, spotZ + ankleUp, tx, ty, this.kq1, K.kickReach));
      } else {
        end = gaitP || this.kLandedAt < 0 ? Math.max(n, this.kLand) : n + 3;
        // running on after a shot: back over his run within a few steps (the plant leg must not be stretched behind)
        if (gaitP && st === INSTEP) end = Math.max(n, Math.min(end, contactAt + K.followOverSteps));
        const ahead = (end - n) * dt;
        tx = x + vx * ahead;
        ty = y + vy * ahead;
        tz = base;
        if (!gaitP && v < 0.3 && st === INSTEP) {
          // standing: the follow-through carries his weight over onto the plant foot (where it lands, if it hops)
          // (Milestone 3: only a hop has its landing in kFt; a plant foot still stepping to its spot, as when the kick is
          // given up during the wind-up, counts where it is)
          const hop = this.kState[pf] === K_FLY && this.kFkind[pf] === FLY_HOP;
          const fx = hop ? this.kFt[pf * 3]! : this.ankle[pf * 3]!;
          const fy = hop ? this.kFt[pf * 3 + 1]! : this.ankle[pf * 3 + 1]!;
          end = Math.max(n, Math.min(end, contactAt + K.followOverSteps));
          tx = lerp(tx, fx - sPx * this.hipHalf, K.followOver);
          ty = lerp(ty, fy - sPy * this.hipHalf, K.followOver);
        }
        if (!gaitP && this.kState[pf] === K_FLY) {
          // the hop: low enough for the plant leg to land bent (a plant foot still stepping counts where it is)
          const hop = this.kFkind[pf] === FLY_HOP;
          quatFromYawPitchRoll(this.kq1, 0, this.gaitYaw, 0.03, 0);
          tz = Math.min(tz, this.reachZ(pf, hop ? this.kFt[pf * 3]! : this.ankle[pf * 3]!, hop ? this.kFt[pf * 3 + 1]! : this.ankle[pf * 3 + 1]!, this.groundAnkleZ(0), tx, ty, this.kq1, K.landReach));
        }
        wantYaw = this.gaitYaw;
        wantPitch = 0.03;
        wantRoll = 0;
        if (this.kState[kf] === K_STRIKE || this.kLandedAt >= 0) {
          // low enough, when the kicking foot comes down, for that leg to reach the ground bent (as the gait's landing)
          quatFromYawPitchRoll(this.kq1, 0, wantYaw, wantPitch, wantRoll);
          if (this.kState[kf] === K_STRIKE) {
            this.landSpot(kf, x, y, heading, v, w, fade, ahead);
            tz = Math.min(tz, this.reachZ(kf, this.kq4[0]!, this.kq4[1]!, this.groundAnkleZ(this.kLandPitch), tx, ty, this.kq1, K.landReach));
          } else {
            tz = Math.min(tz, this.reachZ(kf, this.ankle[kf * 3]!, this.ankle[kf * 3 + 1]!, this.ankle[kf * 3 + 2]!, tx, ty, this.kq1, K.landReach));
          }
        }
      }
      const steps = Math.max(1, end - n + 1);
      hermiteStep3(this.kP, this.kPv, 0, tx, ty, tz, vx, vy, 0, steps, dt);
      this.kA[0] = hermiteStep1(this.kA[0]!, this.kAv, 0, this.kA[0]! + wrapPi(wantYaw - this.kA[0]!), 0, steps, dt);
      this.kA[1] = hermiteStep1(this.kA[1]!, this.kAv, 1, wantPitch, 0, steps, dt);
      this.kA[2] = hermiteStep1(this.kA[2]!, this.kAv, 2, wantRoll, 0, steps, dt);
    }
    // (Milestone 4: never further than `kickPelvisMax` from the player, in any part of the kick: a kick whose spot is far off,
    // as a second kick started in the follow-through of the first, would otherwise take the body off on its own)
    {
      const ox = this.kP[0]! - x;
      const oy = this.kP[1]! - y;
      const od = Math.hypot(ox, oy);
      const omax = L.kickPelvisMax * k;
      if (od > omax) {
        this.kP[0] = x + (ox * omax) / od;
        this.kP[1] = y + (oy * omax) / od;
        const out = (this.kPv[0]! * ox + this.kPv[1]! * oy) / od;
        if (out > 0) {
          this.kPv[0] = this.kPv[0]! - (out * ox) / od;
          this.kPv[1] = this.kPv[1]! - (out * oy) / od;
        }
      }
    }
    quatFromYawPitchRoll(pose.rootRot, 0, this.kA[0]!, this.kA[1]!, this.kA[2]!);
    // never higher than a planted leg reaches; a plant foot left too far behind at a run lifts (as in the gait)
    let rz = this.kP[2]!;
    const legLen = this.thigh + this.shank;
    for (let f = 0; f < 2; f++) {
      const planted = gaitP && f === pf ? this.contact[f] === 1 : this.kState[f] === K_DOWN;
      if (!planted) continue;
      rotateVec(this.v3, 0, pose.rootRot, 0, 0, sideOf(f) * this.hipHalf, 0);
      const hx = this.kP[0]! + this.v3[0]! - this.ankle[f * 3]!;
      const hy = this.kP[1]! + this.v3[1]! - this.ankle[f * 3 + 1]!;
      const reach = 0.985 * legLen;
      const hd0 = Math.hypot(hx, hy);
      const hd = Math.min(hd0, 0.97 * reach);
      const zMax = this.ankle[f * 3 + 2]! + Math.sqrt(reach * reach - hd * hd) - this.v3[2]!;
      if (gaitP && f === pf && moving && (hd0 > (st === INSTEP ? 0.5 : 0.9) * reach || zMax < base - L.maxDrop * k) && hx * ch + hy * sh > 0) {
        this.liftOff(f, this.footPhase[f]!, this.footPhase[f]!, x, y, ch, sh, stride, this.footPitch[f]!);
        continue;
      }
      rz = smin(rz, zMax, L.reachSmooth * k);
    }
    // (the plant foot landing puts its leg's reach on the pelvis all at once: the pelvis comes down at most this fast)
    if (this.havePelvis) rz = Math.max(rz, this.pelvisZ - FALL_MAX * k * dt);
    pose.rootPos[0] = this.kP[0]!;
    pose.rootPos[1] = this.kP[1]!;
    pose.rootPos[2] = rz;
    this.pelvisZ = rz;
    this.havePelvis = true;

    // ---- on to the next part of the kick
    this.kickStep = n;
    if (this.kickMode === 2 && n >= contactAt) {
      this.kickMode = 3;
      this.kTop = contactAt + (K.followSteps[st] ?? 7);
      this.kLand = this.kTop + Math.round(lerp(K.landStand, K.landRun, clamp(v / 6, 0, 1)));
      if (moving && v > 0.3 && this.kState[pf] === K_DOWN) this.enterGaitP(n, w, duty, stride, dist);
      // the top of the follow-through comes at most this share of the way to the landing
      this.kTop = Math.min(this.kTop, contactAt + Math.max(2, Math.round((this.kLand - contactAt) * K.topShare)));
    } else if (this.kickMode === 3) {
      if (!gaitP && moving && v > 0.3 && this.kState[pf] === K_DOWN) this.enterGaitP(n, w, duty, stride, dist);
      const kDown = this.kState[kf] === K_DOWN;
      const pDown = this.kState[pf] === K_DOWN;
      if (this.kGaitP ? kDown || standingNow : (standingNow && kDown && pDown) || n > Math.max(0, contactAt) + 150) {
        this.exitKick(x, y, heading, w, fade, duty, stride, standingNow);
      }
    }
  }

  /** 0..1: how far a running wind-up cocks foot f now (a shot or long ball held, the ball his, his kicking foot). */
  private cockAmount(f: number, v: number): number {
    const view = this.kView;
    // (Round 7: a finesse winds up too, the side of the foot; a chip only a little: it is a stab)
    if (!view || this.kickMode !== 0 || !view.canKick || view.charge <= 0 || (view.chargeStyle !== INSTEP && view.finish !== 'finesse')) return 0;
    if (f !== view.strongFoot || v < KICK.chargeMaxSpeed) return 0;
    // (less at a full sprint, whose own swing already carries the heel high)
    return smooth(view.chargeTime / KICK.cockTime) * (1 - 0.4 * smooth((v - 5) / 3.5)) * (view.finish === 'chip' ? 0.45 : 1);
  }

  /** How much quicker the gait clock runs after a kick at a run: fully at a jog, not at all at a full sprint. */
  private afterClock(v: number): number {
    return 1 + ((KICK.afterClock[this.kickStyle] ?? 1.6) - 1) * clamp((SPRINT_V - v) / (SPRINT_V - 4.5), 0, 1);
  }

  /** How far through its stance (0..1, capped) a planted foot is that sits `rel` metres ahead of him along his run. */
  private stanceShare(f: number, rel: number, duty: number, stride: number): number {
    return clamp((this.landAhead[f]! - rel) / Math.max(1e-3, duty * stride), 0, 0.85);
  }

  /**
   * The highest the pelvis (centred at px, py, turned by q) may be for hip f to reach an ankle at (ax, ay, az) with a
   * leg stretched to `share` of its length.
   */
  private reachZ(f: number, ax: number, ay: number, az: number, px: number, py: number, q: Float64Array, share: number): number {
    rotateVec(this.kv, 0, q, 0, 0, sideOf(f) * this.hipHalf, 0);
    const r = share * (this.thigh + this.shank);
    const hd = Math.min(Math.hypot(px + this.kv[0]! - ax, py + this.kv[1]! - ay), 0.95 * r);
    return az + Math.sqrt(r * r - hd * hd) - this.kv[2]!;
  }

  /**
   * After contact at a run the gait takes the plant foot back: its clock is set so the plant foot is early in its
   * stance (it landed for the kick), and the kicking foot is due to land half a stride later, as in any run.
   */
  private enterGaitP(n: number, w: number, duty: number, stride: number, dist: number): void {
    const kf = this.kickFoot;
    const pf = 1 - kf;
    this.kGaitP = true;
    // its place in the stance from where it is under him (a late plant is further through its stance)
    const ch = Math.cos(this.heading);
    const sh = Math.sin(this.heading);
    const rel = (this.ankle[pf * 3]! - this.px) * ch + (this.ankle[pf * 3 + 1]! - this.py) * sh;
    const u0 = this.stanceShare(pf, rel, duty, stride) * duty;
    this.phase = frac(u0 - 0.5 * pf);
    this.footPhase[pf] = u0;
    this.footPhase[kf] = frac(u0 + 0.5);
    this.contact[pf] = 1;
    if (w < 0.5) this.plantAnkleLock(pf);
    else {
      this.heelFirst[pf] = 0;
      this.heelUp[pf] = 0;
      this.lockBall(pf);
    }
    // the kicking foot lands when the clock says, with time for the follow-through before
    const left = ((1 - this.footPhase[kf]!) * stride) / Math.max(dist * this.afterClock(this.speed), 1e-4);
    this.kLand = n + Math.max(2, Math.ceil(left));
    this.kTop = Math.min(this.kTop, this.kLand - KICK.landMin);
  }

  /**
   * Where the kicking foot lands after the follow-through, `ahead` seconds from now: a running landing spot (moving)
   * or its standing spot. The ankle spot goes into kq4 (x, y); kLandYaw and kLandPitch are set.
   */
  private landSpot(f: number, x: number, y: number, heading: number, v: number, w: number, fade: number, ahead: number): void {
    const ch = Math.cos(heading);
    const sh = Math.sin(heading);
    this.kLandYaw = heading + sideOf(f) * LOCO.toeOut;
    if (v > 0.3) {
      const a = this.landAhead[f]!;
      const l = this.landLeft[f]!;
      this.kq4[0] = x + ch * v * ahead + ch * a - sh * l;
      this.kq4[1] = y + sh * v * ahead + sh * a + ch * l;
      this.kLandPitch = this.landPitch(w, fade);
    } else {
      const lat = sideOf(f) * LOCO.footHalfWidthWalk * this.k;
      this.kq4[0] = x - sh * lat;
      this.kq4[1] = y + ch * lat;
      this.kLandPitch = 0;
    }
    this.kv[0] = this.kq4[0]!;
    this.kv[1] = this.kq4[1]!;
  }

  /** The kick hands the feet and the pelvis back to the gait (or the stance), exactly where they are. */
  private exitKick(x: number, y: number, heading: number, w: number, fade: number, duty: number, stride: number, standingNow: boolean): void {
    const kf = this.kickFoot;
    const pf = 1 - kf;
    const ch = Math.cos(heading);
    const sh = Math.sin(heading);
    this.kickMode = 0;
    this.kExit = KICK.exitBlend;
    quatCopy(this.kExitRot, 0, this.pose.rootRot, 0);
    const gaitP = this.kGaitP;
    this.kGaitP = false;
    if (standingNow) {
      this.standing = true;
      this.standTime = 0;
      this.settleWait = 0;
      this.phase = 0.5 + dutyFactor(0) / 2;
      for (let f = 0; f < 2; f++) {
        const down = gaitP && f === pf ? this.contact[f] === 1 : this.kState[f] === K_DOWN;
        this.footPhase[f] = frac(this.phase + 0.5 * f);
        // a foot still in the air settles to its standing spot (standFeet)
        this.contact[f] = down ? 1 : 0;
        this.settling[f] = 0;
        if (down) this.plantAnkleLock(f);
      }
      this.offX = this.pose.rootPos[0]! - x;
      this.offY = this.pose.rootPos[1]! - y;
    } else if (gaitP) {
      // the kicking foot has just landed where the gait clock put it; the plant foot is the gait's already
      this.standing = false;
      this.standTime = 0;
      this.contact[kf] = 1;
      if (w < 0.5) this.plantAnkleLock(kf);
      else {
        this.heelFirst[kf] = 0;
        this.heelUp[kf] = 0;
        this.lockBall(kf);
      }
      const midPhase = this.phase - duty / 2;
      const sway = fade * lerp(LOCO.swayWalk, LOCO.swayRun, w) * this.k * Math.cos(TAU * midPhase);
      this.offX = this.pose.rootPos[0]! - (x - sh * sway);
      this.offY = this.pose.rootPos[1]! - (y + ch * sway);
    } else {
      this.standing = false;
      this.standTime = 0;
      // the kicking foot has just landed; the plant foot is in the air
      const eps = 0.002;
      this.phase = frac(eps - 0.5 * kf);
      this.footPhase[kf] = eps;
      this.footPhase[pf] = frac(eps + 0.5);
      this.contact[kf] = 1;
      if (w < 0.5) this.plantAnkleLock(kf);
      else {
        this.heelFirst[kf] = 0;
        this.heelUp[kf] = 0;
        this.lockBall(kf);
      }
      const ph = this.footPhase[pf]!;
      this.liftOff(pf, ph, ph, x, y, ch, sh, stride, lerp(LOCO.pitchOffWalk, LOCO.pitchOffRun, w) * fade);
      const midPhase = this.phase - duty / 2;
      const sway = fade * lerp(LOCO.swayWalk, LOCO.swayRun, w) * this.k * Math.cos(TAU * midPhase);
      this.offX = this.pose.rootPos[0]! - (x - sh * sway);
      this.offY = this.pose.rootPos[1]! - (y + ch * sway);
    }
    this.pelvisZ = this.pose.rootPos[2]!;
    this.havePelvis = true;
  }

  /** The kicking leg: its striking point placed by two-bone IK, the ankle held at its designed angle from the shin. */
  private kickLegIK(f: number): void {
    const L = LOCO;
    const pose = this.pose;
    const local = pose.local;
    const n = this.kickStep;
    rotateVec(this.v3, 0, pose.rootRot, 0, 0, sideOf(f) * this.hipHalf, 0);
    const hx = pose.rootPos[0]! + this.v3[0]!;
    const hy = pose.rootPos[1]! + this.v3[1]!;
    const hz = pose.rootPos[2]! + this.v3[2]!;
    // the ankle's local turn: from where it was to the designed one, then (landing) to the turn that lands it flat
    quatFromYawPitchRoll(this.kq2, 0, this.kTwist, this.kPlantar, 0);
    nlerpQuat(this.kq2, 0, this.kLocal0, 0, this.kq2, 0, smooth((n - this.kLocalFrom) / 6));
    const from = this.kTop - KICK.landBlendEarly;
    const wl = this.kickMode === 3 && this.kTop >= 0 && n > from ? smooth((n - from) / Math.max(1, this.kLand - from)) : 0;
    if (wl > 0) {
      this.landSpot(f, this.px, this.py, this.heading, this.speed, this.blend, clamp(this.speed / L.fadeSpeed, 0, 1), 0);
      quatFromYawPitchRoll(this.kLandQ, 0, this.kLandYaw, this.kLandPitch, 0);
    }
    // the knee points along the kick (out, for the side-foot), turned in from the gait's over a few steps
    const dirA = Math.atan2(this.kDirY, this.kDirX);
    let poleA = dirA + sideOf(f) * (KICK.poleOut[this.kickStyle] ?? 0);
    poleA = this.kPole0 + wrapPi(poleA - this.kPole0) * smooth((n - this.kPoleFrom) / KICK.poleSteps);
    if (wl > 0) poleA += wrapPi(this.kLandYaw - poleA) * wl;
    // (Milestone 3: measured from where the pelvis faces, the knee points at most `poleMaxOff` to either side, and turns at
    // most `poleStep` a step. In a match the kick can start with his foot turned far from the kick after a sharp turn, and
    // the simulation can turn him away from the kick in the follow-through: the knee then never points behind him, never
    // flips from one side to the other, and never twists the thigh faster than a step allows. A direction behind him
    // keeps the side it was on.)
    yprFromQuat(pose.rootRot, 0, this.kv, 0);
    let rel = wrapPi(poleA - this.kv[0]!);
    if (Math.abs(rel) > Math.PI / 2 && (rel >= 0 ? 1 : -1) !== this.kPoleSide) rel = this.kPoleSide * Math.PI;
    this.kPoleSide = rel >= 0 ? 1 : -1;
    rel = clamp(rel, -LOCO.poleMaxOff, LOCO.poleMaxOff);
    if (n > this.kPoleFrom) rel = this.kPoleRel + clamp(rel - this.kPoleRel, -LOCO.poleStep, LOCO.poleStep);
    this.kPoleRel = rel;
    poleA = this.kv[0]! + rel;
    const pcx = Math.cos(poleA);
    const pcy = Math.sin(poleA);
    const atContact = this.kickMode === 3 && n === this.kickContactStep;
    quatCopy(this.kq1, 0, this.fk.rot, FOOT_KNEE[f]! * 4); // the shin as last drawn: the first guess
    for (let it = 0; it < (atContact ? 5 : 3); it++) {
      this.kickAnkleTurn(wl);
      quatMul(this.qFoot, 0, this.kq1, 0, this.kq3, 0);
      rotateVec(this.kv, 0, this.qFoot, 0, this.kOff[0]!, this.kOff[1]!, this.kOff[2]!);
      const ax = this.kCOut[0]! - this.kv[0]!;
      const ay = this.kCOut[1]! - this.kv[1]!;
      let az = this.kCOut[2]! - this.kv[2]!;
      // never through the grass: toe and heel above it (at contact the striking point is on the ball: the toe points less instead)
      rotateVec(this.kv, 0, this.qFoot, 0, this.toeFwd, 0, -this.ankleH);
      let low = this.kv[2]!;
      rotateVec(this.kv, 0, this.qFoot, 0, -L.heelBack * this.k, 0, -this.ankleH);
      low = Math.min(low, this.kv[2]!);
      if (az + low < 0.005 * this.k) {
        if (!atContact) az = 0.005 * this.k - low;
        else if (it < 4) {
          this.kPlantar -= (0.008 * this.k - az - low) / (0.8 * this.toeFwd);
          quatFromYawPitchRoll(this.kq2, 0, this.kTwist, this.kPlantar, 0);
          nlerpQuat(this.kq2, 0, this.kLocal0, 0, this.kq2, 0, smooth((n - this.kLocalFrom) / 6));
        }
      }
      // the knee points along the kick, and up as the leg swings up in front (a leg raised level ahead bends upwards)
      const dl = Math.hypot(ax - hx, ay - hy, az - hz) || 1;
      const fwd = ((ax - hx) * pcx + (ay - hy) * pcy) / dl;
      let px = pcx;
      let py = pcy;
      let pz = this.kickStyle === INSTEP ? Math.max(0, fwd) * 1.5 : 0;
      // (Milestone 3: where the leg comes to point along that direction (a side-foot swung across him, a turn in the
      // follow-through) the knee's side is not defined by it and would flip over in one step: there the knee keeps the side
      // it had on the last step)
      {
        const ux = (ax - hx) / dl;
        const uy = (ay - hy) / dl;
        const uz = (az - hz) / dl;
        const pn = Math.hypot(px, py, pz) || 1;
        const pu = (px * ux + py * uy + pz * uz) / pn;
        const perp = Math.sqrt(Math.max(0, 1 - pu * pu));
        const keep = 1 - smooth((perp - 0.15) / 0.35);
        if (keep > 0) {
          const kj = FOOT_KNEE[f]! * 3;
          const hj = FOOT_HIP[f]! * 3;
          let kx = this.fk.pos[kj]! - this.fk.pos[hj]!;
          let ky = this.fk.pos[kj + 1]! - this.fk.pos[hj + 1]!;
          let kz = this.fk.pos[kj + 2]! - this.fk.pos[hj + 2]!;
          const ku = kx * ux + ky * uy + kz * uz;
          kx -= ku * ux;
          ky -= ku * uy;
          kz -= ku * uz;
          const kn = Math.hypot(kx, ky, kz);
          if (kn > 1e-6) {
            px = (px / pn) * (1 - keep) + (kx / kn) * keep;
            py = (py / pn) * (1 - keep) + (ky / kn) * keep;
            pz = (pz / pn) * (1 - keep) + (kz / kn) * keep;
          }
        }
      }
      solveTwoBone(hx, hy, hz, ax, ay, az, px, py, pz, this.thigh, this.shank, L.reachStance, L.reachMax, this.qThigh, 0, this.qShank, 0, this.ik);
      quatCopy(this.kq1, 0, this.qShank, 0);
    }
    this.kickAnkleTurn(wl);
    quatMul(this.qFoot, 0, this.qShank, 0, this.kq3, 0);
    quatMul(local, FOOT_HIP[f]! * 4, this.qc, 0, this.qThigh, 0);
    quatConjugate(this.qa, 0, this.qThigh, 0);
    quatMul(local, FOOT_KNEE[f]! * 4, this.qa, 0, this.qShank, 0);
    quatCopy(local, FOOT_ANKLE[f]! * 4, this.kq3, 0);
    quatSetIdentity(local, FOOT_TOE[f]! * 4);
    this.ankle[f * 3] = this.ik.end[0]!;
    this.ankle[f * 3 + 1] = this.ik.end[1]!;
    this.ankle[f * 3 + 2] = this.ik.end[2]!;
    yprFromQuat(this.qFoot, 0, this.kv, 0);
    this.footYaw[f] = this.kv[0]!;
    this.footPitch[f] = this.kv[1]!;
  }

  /** The kicking ankle's local turn into kq3: the designed turn (kq2), blended to the flat landing by wl (shin in kq1). */
  private kickAnkleTurn(wl: number): void {
    if (wl <= 0) {
      quatCopy(this.kq3, 0, this.kq2, 0);
      return;
    }
    quatConjugate(this.kq3, 0, this.kq1, 0);
    quatMul(this.kq3, 0, this.kq3, 0, this.kLandQ, 0);
    nlerpQuat(this.kq3, 0, this.kq2, 0, this.kq3, 0, wl);
  }

  /** The upper body in the kick: trunk turned into the kick and leaning (back for a shot, over the ball for a pass), arms out. */
  private kickUpperBody(wgt: number): void {
    const K = KICK;
    const local = this.pose.local;
    yprFromQuat(this.pose.rootRot, 0, this.kv, 0);
    const dirA = Math.atan2(this.kDirY, this.kDirX);
    // (Milestone 3: a kick behind him, as the simulation turns him away after it, fades the turn out rather than flipping it
    // from one side to the other)
    const off = wrapPi(dirA - this.kv[0]!);
    let turn = clamp(off, -40 * DEG, 40 * DEG) * 0.5 * (1 - smooth((Math.abs(off) - 90 * DEG) / (60 * DEG)));
    let pitch = K.trunkPitch[this.kickStyle] ?? 0;
    // a shot: over the ball at contact, then the trunk comes up as the leg swings up in front
    if (this.kickStyle === INSTEP && this.kickContactStep >= 0 && this.kickStep > this.kickContactStep) {
      const u = smooth((this.kickStep - this.kickContactStep) / Math.max(1, this.kTop - this.kickContactStep));
      pitch = lerp(pitch, K.trunkFollow, u);
    }
    // Round 7: the chip leans back, arms up and out; the finesse is struck open, the trunk leaning away over the plant foot,
    // the plant-side arm out wide and the other swinging across in front (with the outside of the foot, the other way round)
    // (eased in over 8 steps, out the same way before another finish is shown: the finish can change when the button is let go)
    const ks = sideOf(this.kickFoot);
    const want = this.kickMode === 0 ? 0 : this.finish === 'chip' ? 1 : this.finish === 'finesse' ? (this.kickStyle === SIDE_FOOT ? 2 : 3) : 0;
    if (this.finW === 0) this.finKind = want;
    this.finW = clamp(this.finW + (want !== 0 && want === this.finKind ? 1 : -1) / 8, 0, 1);
    const fw = smooth(this.finW);
    const fin = this.finKind;
    let roll = -this.kv[2]! * 0.5;
    if (fin === 1) pitch = lerp(pitch, -18 * DEG, fw);
    else if (fin > 1) {
      turn += (fin === 2 ? ks : -ks) * 12 * DEG * fw;
      roll += (fin === 2 ? ks : -0.6 * ks) * 16 * DEG * fw;
      pitch = lerp(pitch, Math.min(pitch, 22 * DEG), fw);
    }
    // (the lean bends from low in the back, so the chest goes forward over the plant foot)
    const low = K.trunkLow[this.kickStyle] ?? 0.5;
    quatFromYawPitchRoll(this.kq1, 0, turn, pitch * low, roll);
    nlerpQuat(local, J.spine * 4, local, J.spine * 4, this.kq1, 0, wgt);
    quatFromYawPitchRoll(this.kq1, 0, turn, pitch * (1 - low), roll);
    nlerpQuat(local, J.chest * 4, local, J.chest * 4, this.kq1, 0, wgt);
    for (let f = 0; f < 2; f++) {
      const side = sideOf(f);
      let swing = f === this.kickFoot ? K.armBack : -K.armForward;
      let out = K.armOut;
      if (fin === 1) {
        swing = lerp(swing, -34 * DEG, fw);
        out = lerp(out, 64 * DEG, fw);
      } else if (fin > 1) {
        // the arm on the side the leg wraps towards goes out wide and high; the other comes across in front of him
        const wide = (f === this.kickFoot) === (fin === 3);
        swing = lerp(swing, wide ? -12 * DEG : -50 * DEG, fw);
        out = lerp(out, wide ? 82 * DEG : 12 * DEG, fw);
      }
      const shoulder = f === 0 ? J.shoulderL : J.shoulderR;
      const elbow = f === 0 ? J.elbowL : J.elbowR;
      quatFromYawPitchRoll(this.kq1, 0, 0, swing, side * out);
      nlerpQuat(local, shoulder * 4, local, shoulder * 4, this.kq1, 0, wgt);
      quatFromAxisAngle(this.kq1, 0, 0, 1, 0, -K.armElbow);
      nlerpQuat(local, elbow * 4, local, elbow * 4, this.kq1, 0, wgt);
    }
  }
}
