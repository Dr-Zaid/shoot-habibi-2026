/**
 * The dribble touch (Milestone 2, step 5): what the movement solver reads about a held ball, and its tuning.
 * Plain TypeScript: no three.js, no browser APIs, no allocation per step. The touch itself is stepped inside the
 * Locomotion solver (src/motion/locomotion.ts), which owns the feet.
 *
 * The simulation (src/sim/world.ts) owns the clock and the push: while he holds the ball, the touch rhythm runs on his
 * gait clock (src/motion/gait.ts, `GaitClock`) and the ball is pushed once per stride, on a step of his strong foot.
 * The solver follows that clock while he dribbles, and on a push stride its strong foot swings through the ball.
 */

/**
 * What the solver reads about the dribble each step (read-only copies of the simulation's state).
 * Feet are 0 = left, 1 = right.
 */
export interface DribbleView {
  /** He holds the ball with no kick button held and no kick waiting: the solver follows the simulation's gait clock. */
  lock: boolean;
  /** ... and is moving fast enough to touch it along: the strong foot meets the ball on each push stride. */
  touch: boolean;
  /** The simulation's gait clock, 0..1 over one stride; the left foot lands at 0, the right at 0.5. */
  phase: number;
  strongFoot: number;
  /** The strong foot's own phase at the push (the simulation's `pushPhase`). */
  pushPhase: number;
  /** The ball was pushed on this step. */
  pushed: boolean;
  /** The ball now. */
  ballX: number;
  ballY: number;
  ballZ: number;
}

export function makeDribbleView(): DribbleView {
  return { lock: false, touch: false, phase: 0, strongFoot: 1, pushPhase: 0.88, pushed: false, ballX: 0, ballY: 0, ballZ: 0.11 };
}

/** Tuning. Distances are for a 1.80 m player and scale with height. Tuned by eye. */
export const DRIBBLE = {
  /** The touch fades in and out over this many steps, so a held button or a lost ball never makes the foot jump. */
  fadeSteps: 6,
  /** The strong foot reaches for the ball over this share of a stride before the push (but never before it lifts). */
  windowBefore: 0.22,
  /** ... and never sooner than this share of a stride after the foot lifts (the lift-off itself is left to the gait). */
  liftMargin: 0.1,
  /** The solver's clock catches up with the simulation's by at most this share of a step's gain, extra, each step. */
  catchUp: 0.5,
  /** The touch reaches for the ball as far as this share of the leg (thigh + shin) from the hip. */
  reach: 0.985,
};
