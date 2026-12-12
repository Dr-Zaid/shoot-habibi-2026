/**
 * Starting values from PRD section 7. Zaid's hands decide the final numbers.
 * Axes: x runs along the pitch (right on screen), y runs across it (UP on screen is +y), z is height.
 */
export const SIM = {
  dt: 1 / 60,

  pitch: { length: 105, width: 68 },
  goal: { width: 7.32, height: 2.44, depth: 2.0, post: 0.06 },
  /** How far outside the lines a player may run. */
  playerMargin: 6,

  ball: {
    radius: 0.11,
    /** Physics sub-steps per simulation step (collision accuracy for fast shots). */
    substeps: 6,
    gravity: 9.81,
    /** Air drag: deceleration = k * speed^2. */
    airDrag: 0.01,
    /** Constant rolling deceleration. A 15 m/s pass stops in 15^2 / (2 * 3.75) = 30 m. */
    rollDecel: 3.75,
    /** A bounce keeps 60 percent of the height, so 0.6 = e^2. */
    bounceHeightKeep: 0.6,
    /** Horizontal speed kept on each bounce. */
    bounceGrip: 0.92,
    restSpeed: 0.6,
    postRestitution: 0.6,
    netRestitution: 0.2,
    netRollDecel: 9,
    /** Seconds outside the lines before the ball is put back. */
    outOfPlaySeconds: 1,
    /** Seconds in the net before the spike puts the ball back on the centre spot. */
    goalResetSeconds: 3,
  },

  player: {
    jogSpeed: 4.5,
    sprintSpeed: 8.5,
    closeSpeed: 2.5,
    /** Top speed once stamina is empty. */
    exhaustedSprintSpeed: 6,
    /** m/s^2. 8.5 m/s is reached in about 2 seconds, a jog in about 1. */
    accel: 4.3,
    decel: 9,
    stickDeadzone: 0.12,
    /** Turn rate in rad/s: tight at a jog, limited at full sprint. */
    turnRateJog: 14,
    turnRateSprint: 3.5,
    /** Speed lost per radian turned: a little at a jog, a third in a 90 degree turn at full sprint. */
    turnLossJog: 0.03,
    turnLossSprint: Math.log(1.5) / (Math.PI / 2),
    /** Full sprint empties stamina in 12 s; it refills in 20 s. */
    staminaDrain: 1 / 12,
    staminaRefill: 1 / 20,
    /** An exhausted player may sprint again once stamina is back above this. */
    staminaRecover: 0.15,
  },

  dribble: {
    /** Ball must be this close (m) to the player's feet to be played. */
    reach: 0.55,
    maxHeight: 0.5,
    touchClose: 0.6,
    touchJog: 1.2,
    touchSprint: 2.5,
    /** Seconds between touches. */
    touchCooldown: 0.12,
    /** Where the ball starts after a touch, metres in front of the player. */
    touchStartGap: 0.42,
    /** Ball further than this from its owner is free again. */
    releaseDistance: 3.6,
    /** Seconds the kicker cannot play the ball again. */
    kickLockout: 0.4,
    /** How far in front the ball is held when the player stands on it. */
    carryGap: 0.45,
  },

  kick: {
    passMin: 12,
    passMax: 22,
    passHold: 0.6,
    shootMin: 20,
    shootMax: 33,
    shootHold: 0.8,
    throughFactor: 2 / 3,
    longMin: 16,
    longMax: 26,
    longHold: 0.8,
    longAngle: (30 * Math.PI) / 180,
    /** Shot lift as a fraction of speed: grows with power. */
    shootLiftMin: 0.05,
    shootLiftMax: 0.25,
    /** Ball within this distance can be kicked even if the player does not own it. */
    kickReach: 1.0,
  },

  feint: { distance: 1.0, steps: 9 },
} as const;
