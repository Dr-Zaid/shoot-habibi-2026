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
    /** Seconds the goal is shown (ball in the net) before the ball goes back to the centre spot and everyone to his start. */
    goalResetSeconds: 2,
  },

  player: {
    /**
     * Standing height (m) of a player whose data gives none, and the height the kick spot and the touch rhythm are sized
     * for. Players are 1.65 to 1.95 m; `Player.height` holds each one's own. Only the touch rhythm (`gapWalk`, `gapJog`,
     * `gapSprint`, `rhythmSwing`, `rhythmSwingSprint`) scales, and only for players shorter than this, by height / this
     * (`heightScale` in world.ts). The kick spot is not scaled: every contact stays within 1 cm of the ball at 1.65 to 1.95 m.
     */
    height: 1.8,
    jogSpeed: 4.5,
    sprintSpeed: 8.5,
    closeSpeed: 2.5,
    /** Top speed once stamina is empty. */
    exhaustedSprintSpeed: 6,
    /** m/s^2. 8.5 m/s is reached in about 2 seconds, a jog in about 1. */
    accel: 4.3,
    decel: 9,
    /** The stick: nothing below 12 percent, a smooth rise to 92 percent, full above that. */
    stickDeadzone: 0.12,
    stickFull: 0.92,
    /** Up to this share of the shaped stick value is a walk (top speed `closeSpeed`); above it the speed rises to `jogSpeed`. */
    walkBand: 0.45,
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

  /**
   * Held possession (feedback round 1, Fix 1). The ball is not a free body while a player has it:
   * each step it is placed in front of his feet. Every number here can be tuned without touching the code.
   */
  possession: {
    /** A loose ball within this distance (m) of a player's feet, lower than `gainMaxHeight`, is his. */
    gainReach: 0.9,
    gainMaxHeight: 0.6,
    /** A ball moving faster than this (m/s) relative to the player bounces off instead of being controlled. */
    gainMaxRelSpeed: 22,
    /** How much of the closing speed a bounce keeps, and how long that player cannot take the ball afterwards (s). */
    deflectRestitution: 0.4,
    deflectLockout: 0.3,
    /** Nobody can take control during this many seconds after their own kick. */
    kickLockout: 0.25,

    /** Distance of the held ball from the player's feet: walk, jog, full sprint, blended by his real speed. */
    gapWalk: 0.45,
    gapJog: 0.7,
    gapSprint: 1.1,
    /**
     * The touch rhythm (M2 step 5): the distance swings by this much (peak to peak, m), once per stride, on the gait
     * clock (before, it ran on its own clock of 0.45 s at a jog and 0.3 s at a sprint, as a sine of 0.25 m at every
     * speed). The ball is nearest at the push, which is on a step of his strong foot: when that foot's own phase is
     * `pushPhase` (0 = it lands; the foot swings from about 0.3 to 0.6 up to 1). `rhythmSwing` is the swing at a jog,
     * `rhythmSwingSprint` at full sprint (between them by speed). The mean distance stays the gap; the shape is a quick
     * push out over `pushRise` of the stride, then a return with exponent `pushFall`, so at a sprint the ball is nearest
     * (0.68 m) when the foot is there to touch it, and never further than 1.27 m.
     */
    rhythmSwing: 0.25,
    rhythmSwingSprint: 0.59,
    pushRise: 0.15,
    pushFall: 3,
    pushPhase: 0.88,
    /** He pushes only while moving at least this fast (m/s), after this many steps of holding the ball with no kick button held. */
    pushMinSpeed: 1,
    pushReadySteps: 8,
    /** The ball swings round to his new front with this time constant (s); about 0.15 s to arrive. */
    swingTime: 0.05,
    /** The base distance eases to its new value with this time constant (s), so nothing teleports. */
    gapEaseTime: 0.08,

    /** Tackle: the Tackle button (the Shoot bit) held within this distance (m) of the ball. */
    tackleReach: 1.3,
    /** The tackler must be within this angle (rad) of the owner's front: not behind him. */
    tackleArc: (120 * Math.PI) / 180,
    /** After a tackle or a bump the old owner cannot take the ball or tackle for this long (s). */
    lostLockout: 0.5,
    /** After a change of owner the new owner cannot be tackled or bumped for this long (s). */
    protectTime: 0.5,

    /** Walking into the ball: the owner must have stood still this long (s) ... */
    bumpStillTime: 1,
    /** ... speed under this counts as standing still (m/s) ... */
    stillSpeed: 0.3,
    /** ... the other player must come from within this angle (rad) of the owner's front and move at least this fast (m/s). */
    bumpArc: Math.PI / 2,
    bumpMinSpeed: 0.5,

    /** Heavy touch: sprinting at this share of full speed and reversing the stick by more than `heavyAngle` within `heavyWindow` s. */
    heavyMinSpeedShare: 0.9,
    heavyAngle: (135 * Math.PI) / 180,
    heavyWindow: 0.3,
    /** The ball then runs on this far (m) and is loose; that player cannot take it back for `heavyLockout` s. */
    heavyRunOn: 1.5,
    heavyLockout: 0.6,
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
    /** A loose ball within this distance can be kicked even if the player does not hold it. A held ball can only be kicked by its holder. */
    kickReach: 1.0,
    /**
     * Seconds from letting go of the button to the ball leaving the foot (Milestone 2, "The kick timing"), counted in
     * whole 60 Hz steps (rounded): 6 steps for a pass, 8 for a shot. Power and direction are fixed when the button is
     * let go; the foot swings down in this time. A feel change for Zaid: he can ask for it shorter.
     */
    contact: { pass: 0.1, through: 0.1, shoot: 0.13, long: 0.13 },
    /**
     * Where the held ball is at contact, from the kicker's position, in the frame of the kick direction (m): this far
     * ahead, and this far to the side of the kicking foot. During the delay the carry brings it there, so the swing can
     * meet it beside the plant foot. Sized to the leg's reach (a 1.80 m player).
     */
    spotAhead: 0.45,
    spotSide: 0.16,
  },

  feint: { distance: 1.0, steps: 9 },
} as const;
