/**
 * Starting values from PRD section 7. Zaid's hands decide the final numbers.
 * Axes: x runs along the pitch (right on screen), y runs across it (UP on screen is +y), z is height.
 */
export const SIM = {
  dt: 1 / 60,

  pitch: { length: 105, width: 68 },
  /** Law 1: `width` is between the INSIDES of the posts, `height` to the LOWER edge of the bar; `post` is the radius of a post and the bar (12 cm across). */
  goal: { width: 7.32, height: 2.44, depth: 2.0, post: 0.06 },
  /** How far outside the lines a player may run. */
  playerMargin: 6,

  ball: {
    /** The Laws: circumference 68 to 70 cm, which is a diameter of 21.6 to 22.3 cm; mass 410 to 450 g. */
    radius: 0.11,
    mass: 0.43,
    /** Physics sub-steps per simulation step (collision accuracy for fast shots). */
    substeps: 6,
    gravity: 9.81,
    /**
     * Air drag is quadratic: deceleration = k(speed) * speed^2, with k = 0.5 * airDensity * (pi r^2) * Cd / mass (src/sim/ballphysics.ts).
     * Cd has the drag crisis (research 10.2 and 10.7): 0.5 below `dragCrisisLow`, 0.23 above `dragCrisisHigh`, a straight line between.
     * It acts on a ball rolling along the ground too, because it is moving through the same air.
     */
    airDensity: 1.2,
    dragCdLow: 0.5,
    dragCdHigh: 0.23,
    dragCrisisLow: 8,
    dragCrisisHigh: 12,
    /**
     * Rolling resistance on grass, m/s^2, on top of the air drag. The turf test limits are 0.9 to 1.6 (research 10.2); natural grass at
     * match length is slower than the artificial turf those limits are for, and no measured value was found, so this is our choice: the top of the range.
     * (It was 3.75, a constant that also stood in for the air drag, which made loose balls die too quickly at low speed.)
     */
    rollDecel: 1.8,
    /** A bounce keeps 60 percent of the height, so 0.6 = e^2: a speed ratio of 0.77 (research 10.2: 0.56 to 0.76 on grass, the top edge; kept, PRD section 7 says about 60 percent). */
    bounceHeightKeep: 0.6,
    /** Horizontal speed kept on each bounce. */
    /**
     * Spin (research 10.2). A football is a thin shell: its moment of inertia is `inertia` x mass x radius^2. In the air the spin pushes the
     * ball sideways to its way with the lift coefficient CL(S) = liftMax x s / sqrt(liftHalf^2 + s^2), s = S - liftFrom (0 below it), S =
     * radius x spin / speed. The three numbers put the curve through what was measured: 0 at S = 0.05, 0.32 at 0.43, about 0.35 at 0.5,
     * levelling off. The spin itself dies away by a factor e in `spinDecayDistance` metres of flight (from golf data: about 3 % over 20 m).
     */
    inertia: 2 / 3,
    liftMax: 0.385,
    liftHalf: 0.25,
    liftFrom: 0.05,
    spinDecayDistance: 700,
    /**
     * Sliding friction between ball and grass, at a bounce and while it skids. Not found for a football on grass: our choice, inside the 0.25
     * to 0.61 reported for tennis balls on courts. The contact slides until the ball rolls, then it grips (no sideways spring back).
     */
    friction: 0.5,
    /** The patch of ball on the grass (m), which slows sidespin while it rolls. Our choice. */
    patchRadius: 0.03,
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
    /** Body collision (a match turns it on): a player is a circle of this radius (m); two bodies touch at 0.7 m. */
    bodyRadius: 0.35,
    /** Held up by other bodies for this long (s) while trying to move, he slips to his right at `jamSidestep` (m/s) until he is free. */
    jamSeconds: 2,
    jamSidestep: 1.2,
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
    /** A ball moving faster than this (m/s) relative to the player is not controlled: it passes him, or bounces off his body if it hits him. */
    gainMaxRelSpeed: 22,
    /** How long a player hit by such a ball cannot take it afterwards (s). */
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
    /**
     * No ping-pong (2026-12-12, the "buttons flicker near the opponent" bug). After a tackle or a bump the ball cannot be tackled or
     * bumped off its new owner for this long (s): nobody, his team-mates included, takes it straight back. The old owner is out for
     * `lostLockout` as before. Longer than `protectTime` (which still protects a restart's taker), because a duel that swaps the
     * ball every half second is not a duel. The same protection goes to a loose ball that changes teams (an interception, a ball
     * knocked free and won by the other side).
     */
    regainCooldown: 1.5,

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
    /**
     * The throw-in (Milestone 4, step 2): a hand-thrown pass. The ball leaves from head height (`throwReleaseZ`) a little upwards
     * (`throwUp`, m/s) at a speed from `throwMin` to `throwMax` by power (the hold time, as for a pass), so it comes down 4 to 13 m
     * away and bounces on. The same contact delay as a pass.
     */
    throwReleaseZ: 1.9,
    throwUp: 1.0,
    throwMin: 5,
    throwMax: 17,
    /** The spin each contact gives (rad/s; 2 pi is one turn a second). See src/sim/strike.ts. */
    spin: {
      /**
       * Backspin of a plain shot: `shotSlow` up to `shotSlowSpeed` m/s, falling to `shotFast` at `shotFastSpeed` and above. Measured (research
       * 10.2): 22.6 rad/s at 22 m/s with the axis tilted 30 degrees, so about 20 of it backspin, and 12 rad/s at 26 m/s.
       */
      shotSlow: 20,
      shotSlowSpeed: 22,
      shotFast: 10,
      shotFastSpeed: 27,
      /** Sidespin of a full curl: 64 rad/s is the 10.2 turns a second of the measured curling kick. */
      curl: 64,
      /** Backspin of a lofted ball (a long pass, a clearance, a goal kick, the keeper's kick from his hands). The backspin part of the measured kick for distance (22.6 rad/s, axis 30 degrees off level). */
      long: 20,
      /** A ground pass leaves with this share of the topspin of a rolling ball: it skids for a moment, then rolls. Our choice. */
      passRoll: 0.8,
    },
    /** The dipping shot: hit up the back of the ball, so it climbs, then topspin pulls it down. Speed by power, launch angle, topspin. Our choice (no measurement found). */
    dip: { min: 21, max: 27, angle: (21 * Math.PI) / 180, top: 50 },
    /** The chip: the foot stabs under the ball. Speed by power, launch angle, backspin. Our choice (no measurement found). */
    chip: { min: 11, max: 18, angle: (48 * Math.PI) / 180, back: 45 },
    /**
     * The finesse shot (Round 7, section F): the side of the foot. `speed`: its speed is this share of the power shot's at the same charge
     * (the plan asks 75 to 85 %; a side-foot strike is measurably slower than an instep drive). Lift a share of speed, lower than the
     * power shot's 0.05 to 0.25. `back`: the share of the power shot's backspin it keeps (the foot wraps round the side of the ball, so most
     * of the spin is sidespin). `side`: sidespin (rad/s), 0.8 of the measured curling kick's 64. `error`: the share of the power shot's aim
     * spread it has (the error model, src/sim/ai/kickmath.ts): placed with the inside of the foot, it is the more accurate shot. Our choice.
     */
    finesse: { speed: 0.8, liftMin: 0.07, liftMax: 0.17, back: 0.4, side: 52, error: 0.65 },
  },

  feint: { distance: 1.0, steps: 9 },

  /**
   * A player's body as the ball meets it (src/sim/contact.ts): the legs, a torso with the arms against it, a head. Heights are shares of
   * his own height (research 9.9: hip 0.530, shoulder 0.818, middle of the head 0.935), widths are metres at 1.80 m: across the
   * shoulders and arms 0.52 m (0.290 of height, measured), the rest our choice.
   */
  body: {
    hip: 0.53,
    shoulder: 0.818,
    head: 0.935,
    legRadius: 0.075,
    /** Between the middles of the two legs (m). Together they leave no gap a ball fits through. */
    legApart: 0.18,
    torsoRadius: 0.13,
    torsoApart: 0.26,
    headRadius: 0.11,
    /** A player lying on the grass is this thick (m, half). */
    lyingRadius: 0.15,
    /**
     * The share of the speed into the body that comes back. Not found for legs or a trunk (our choice; the legs' value is the one the old
     * bounce off a player had). A head going to meet a slow ball gives back 0.7 (measured at 4 m/s); hit unawares by a fast one, less.
     */
    keepLegs: 0.4,
    keepTorso: 0.3,
    keepHead: 0.5,
    /** Sliding friction of shirt, skin and boot on the ball. Our choice. */
    friction: 0.4,
    /** Whoever sent the ball off does not block it until it is this far from him (m). */
    leaveDistance: 0.8,
  },

  /**
   * The slide tackle (Milestone 4, step 1). A committed move: a burst along the chosen direction (his own speed plus `boost`,
   * between `minSpeed` and `maxSpeed`), then friction (`decel`) until he stops: from a sprint (8.5 m/s) 10.5 m/s and 4.6 m, from a
   * jog or standing 7 m/s and 2 m, so a slide covers about 2 to 5 m. He is on the ground, unable to do anything, for `groundSeconds` (PRD
   * section 7: about 1 s), or the slide plus `riseSeconds` of getting up if that is longer. His feet are a point `footAhead` metres
   * in front of his body: the ball is reached when it is within `footBallRadius` of it, a man when he is within `footManRadius`
   * (a body of 0.35 m plus a leg). Whichever the feet reach first decides the challenge: the ball (it is pushed away along the
   * slide at `ballPush` m/s, loose) or the man (he is knocked down for `knockSeconds`, losing the ball, which rolls on at
   * `knockBallPush`). Nobody slides while holding the ball.
   */
  slide: {
    boost: 2,
    minSpeed: 7,
    maxSpeed: 10.5,
    decel: 12,
    groundSeconds: 1.0,
    riseSeconds: 0.2,
    /** After he is up he cannot slide or tackle again for this long (s). */
    cooldown: 0.5,
    /** He cannot slide backwards at speed: above this speed (m/s) the direction is kept within `maxTurn` of where he faces. */
    freeTurnSpeed: 3,
    maxTurn: (75 * Math.PI) / 180,
    /** His body turns to the slide direction at this rate (rad/s). */
    turnRate: 14,
    /** A slide that has slowed below this speed (m/s) does no more harm: he is lying on the ground. */
    minContactSpeed: 1,
    footAhead: 0.7,
    footBallRadius: 0.45,
    footManRadius: 0.55,
    ballPush: 7,
    knockBallPush: 3.5,
    knockSeconds: 0.7,
  },

  /**
   * The standing tackle: a step and a poke with the foot nearest the ball. He stays on his feet. From the press of the button the foot is
   * out from step `reachFrom` to step `reachUntil`; the first of those steps on which the ball is within reach decides it. The same for
   * everybody: the computer, a person, any difficulty. What decides it is measured, never drawn (see `World.resolveStands`).
   */
  stand: {
    reachFrom: 7,
    reachUntil: 12,
    /** How far from the middle of his body his foot gets to the ball (m), before his ratings and the two men's strength (`tackleReachOf`). */
    reach: 1.15,
    /** The ball may be this far round from where he faces (rad). */
    arc: (115 * Math.PI) / 180,
    /** He steps at the ball with the stick this far over (0 to 1: a jog), and after the foot has come back at `missStick`. */
    stepStick: 1,
    missStick: 0.25,
    /** Steps from the ball won to free play, and from the last step of the foot to free play after a miss (0.45 s: the price of a miss). */
    wonSteps: 5,
    missSteps: 27,
    /** He cannot tackle again for this long after one that did not win the ball (s). */
    cooldown: 0.25,
    /**
     * The carrier's body is in the way when his middle is within `bodyHalf` m of the line from the tackler to the ball, between the two. A
     * tackler who comes through him at `foulClosing` m/s or more (his own speed towards the man, less the man's away from him), within `manReach` m, has
     * kicked the man (a challenge for the referee); slower than that the leg is only blocked by a back, and nothing happens. From `tripClosing` the man goes down.
     */
    bodyHalf: 0.28,
    manReach: 0.95,
    foulClosing: 2,
    tripClosing: 4.2,
    tripSeconds: 0.6,
    /** A tackle that does not get enough of the ball (the carrier would keep it), from further round than `tripAngle` (rad) from his front at a man passing at `tripRush` m/s or more, takes his legs instead: a challenge on the man. */
    tripAngle: (100 * Math.PI) / 180,
    tripRush: 1.5,
    /**
     * How cleanly he gets it: a score from how near the ball is to him (`near`), how far it is from the carrier's feet beyond `tucked` m
     * (`loose` a metre), his tackling against the carrier's dribbling (`skill`) and his strength against the carrier's (`power`), both for 99
     * points of difference, less `behind` for coming from straight behind and `rush` for each m/s the two pass each other at.
     * From `clean` up he has the ball at his feet; from `poke` up it is knocked loose; below, the carrier rides it and keeps the ball.
     */
    base: 0.36,
    near: 0.45,
    tucked: 0.45,
    loose: 0.5,
    skill: 0.6,
    power: 0.45,
    behind: 0.4,
    rush: 0.03,
    clean: 0.35,
    poke: 0.12,
    /** A ball knocked loose leaves at this speed (m/s), away from the carrier and the way the foot went. */
    pokeSpeed: 3.2,
  },

  /**
   * The ball in the air (Track P, step 1 of the mechanics): headers, chest and thigh control, volleys. A kick button let go while the ball
   * is loose and up (not at his feet) plans a touch: the world plays the ball's own flight ahead (`pathOf`) and takes the first moment in
   * `windowSeconds` at which a part of him can meet it there in time: the head (standing, stooping, or after a jump), or the foot (a volley,
   * below `volleyTop`). He then goes to that spot, crouches and jumps when he must, and the touch happens when the ball is really there.
   * Chest and thigh control need no button: a dropping ball that is coming at him at chest or thigh height is cushioned by itself.
   * Numbers: research 10.9 (jump height, header ball speed); the rest is our choice and says so.
   */
  air: {
    /** How far ahead a press looks for the ball (s), and the fewest steps to a touch it plans. */
    windowSeconds: 0.9,
    minLeadSteps: 2,
    /** A volley is a swing of the leg: it needs at least this many steps (the kick's own contact delay for a shot, 0.13 s). */
    volleyLeadSteps: 8,
    /** A press for a ball not yet in reach is kept this long (s) and taken up as soon as the ball can be met. */
    waitSeconds: 0.5,
    /** His jump (m the feet leave the ground by, at the top), by heading rating 1, 75, 99. Research 10.9: countermovement jumps of 36 to 42 cm, more with a run and an arm swing. */
    jump: { lo: 0.3, mid: 0.45, hi: 0.58 },
    /** The countermovement before he leaves the ground (s), and how long he needs on landing before he moves freely again (s). */
    crouchSeconds: 0.15,
    landSeconds: 0.2,
    /** The ball may be met this far below the middle of his head by bending at the waist (m, a stooping header). */
    stoop: 0.5,
    /** How far his head or his foot reaches out sideways from where his body gets to (m): a lean, a stretch. */
    lean: 0.35,
    /** The touch happens when the ball is within the part's radius + the ball's + this (m) of where the part is. */
    slack: 0.1,
    /** A foot reaches a volley from `volleyLow` (a half-volley just off the ground) up to `volleyTop` (the ball's centre, m). */
    volleyLow: 0.18,
    volleyTop: 1.0,
    /** Where the volleying foot meets the ball from his body (m): ahead and to the side, as for a kick. */
    volleyAhead: 0.55,
    /** Chest and thigh: the bands of the ball's centre, as shares of his height (thigh 0.30 to 0.55, chest 0.62 to 0.82). */
    thighLow: 0.3,
    thighTop: 0.55,
    chestLow: 0.62,
    chestTop: 0.82,
    /** Chest and thigh control: the ball must come at him from his front half, slower than `controlMax` m/s (relative: a harder ball is a block, not a touch); it is planned this far ahead (s). */
    controlMax: 17,
    controlLook: 0.35,
    /** A cushion needs the ball seen coming: at least this many steps before it arrives (0.15 s; our choice, a reaction). Later, it hits him. */
    controlLeadSteps: 9,
    /** A cushion sends the ball off at `cushion` m/s along the stick (up `cushionUp` m/s), more for a poor touch (`cushionBad`, rising with the ball's speed). Our choice. */
    cushion: 0.55,
    cushionUp: 0.3,
    cushionThigh: 0.35,
    /** A chest or a thigh reaches out from his body only this far (m) to meet the ball; he has to be there (a head or a foot stretches `lean`). */
    controlLean: 0.12,
    cushionBad: 6.5,
    /** Below this quality (0 to 1) the touch is a bad one: it bounces off him. */
    badBelow: 0.32,
    /** How the ball leaves a header (m/s and degrees above level), by what he meant: at goal, a pass, a clearance, a flick-on. Research 10.9: 13 m/s balls headed for power left faster than they came; 18 m/s is cited for match headers. */
    headShot: { min: 12, max: 20, pitch: -7 },
    headPass: { min: 6, max: 12, pitch: 16 },
    headClear: { min: 13, max: 19, pitch: 38 },
    headFlick: { keep: 0.65, pitch: 8 },
    /** Of the ball's own speed into him, this share comes back on top (a header redirects a fast ball, it does not stop it). */
    headCarry: 0.3,
    /** The spread of a header's aim (rad, one standard deviation) at heading 1 and 99, and how much worse the worst timing makes it. Our choice. */
    headSpreadLo: (14 * Math.PI) / 180,
    headSpreadHi: (3.5 * Math.PI) / 180,
    timingSpread: 1.2,
    /** A volley: the shot's own speed times `volleyKeep` (worse timed, slower), the spread and the extra lift for a ball met high. Our choice. */
    volleyKeep: 0.9,
    volleySpread: (7 * Math.PI) / 180,
    volleyLift: 0.35,
    /** The best time between letting go of the button and the touch (s) beyond what the jump needs; pressed earlier than `earlyFree` past it costs accuracy. */
    earlyFree: 0.25,
    /** In the air he cannot steer: he keeps at most this much of his speed along the ground (m/s). */
    flightSpeed: 2.5,
    /** Two men rising for the same ball: who wins (heading, strength, timing, how much higher he gets). A foul in the air is rare: a push or a high foot from a loser who came in late and fast. */
    duelRange: 1.4,
    duelSteps: 6,
    foulShare: 0.08,
    foulLate: 0.35,
  },

  /**
   * The goalkeeper's body and hands (Milestone 3, step 4). Only a player marked as a keeper (`World.setKeeper`) has hands,
   * and only inside his own penalty area. The hands are an ellipsoid round his body centre: a ball inside it is his.
   * Numbers: the dive is sized to research section 10.5 (a side dive about 0.6 s over about 3 m, a stretch to the top
   * corner about 1 s, dive range 2.8 to 3.1 m with the arms); everything else is a starting value for Zaid's hands.
   */
  keeper: {
    /** The penalty area: 16.5 m deep from the goal line, 40.32 m wide, centred on the goal. */
    areaDepth: 16.5,
    areaHalfWidth: 20.16,
    /**
     * The reach of his hands is a capsule: every point within `radius` of a short vertical line through the middle of his body
     * (the line runs `half` above and below the middle's height). Standing, the middle is 0.9 m up: hands reach 0.9 m to either side
     * from the ground up to the arms' length overhead (2.2 m), tapering at the top and the bottom. Diving, the middle goes where the
     * dive takes it and the reach is a little longer.
     */
    standZ: 0.9,
    standHalf: 0.35,
    standRadius: 0.9,
    diveHalf: 0.25,
    diveRadius: 0.95,
    /** How far the body travels in a dive (m): with the hands that is about 3 m from where he stood. */
    diveRange: 2.3,
    /** Dive time = base + sideways distance / sideways speed + (height above `diveFlatZ`) / up speed. A 2.3 m dive to a low ball: 0.55 s; up to the top corner: about 0.95 s. */
    diveBase: 0.2,
    diveSideSpeed: 6.5,
    diveUpSpeed: 3.5,
    diveFlatZ: 0.8,
    /** The body centre's height at the end of a dive is the target height minus 0.5 m, between these. */
    diveMinCz: 0.45,
    diveMaxCz: 1.4,
    /** Where a caught ball is held (height, m). */
    holdZ: 1.15,
    /** The fastest ball he holds on to, by goalkeeping rating 1 to 99 (m/s); a diving catch is this much less. A faster ball is parried. */
    catchSpeedLo: 12,
    catchSpeedHi: 24,
    diveCatchPenalty: 3,
    /** How far from the middle of the reach (0 centre, 1 the edge) a ball can still be caught: standing, and diving (at full stretch it is parried). */
    catchStretch: 0.8,
    diveCatchStretch: 0.6,
    /**
     * A parry beats the hands (the ball goes on, slowed) with this chance: beatSpeed x (how far over the catch speed, in
     * units of beatSpan) + beatStretch x (how far past beatStretchFrom of the reach), times 1.25 for a rating of 1 down to
     * 0.75 for a rating of 99, never above beatMax.
     */
    beatSpan: 14,
    beatSpeed: 0.45,
    beatStretch: 0.6,
    beatStretchFrom: 0.5,
    beatMax: 0.9,
    /** A parried ball leaves away from his goal, turned by up to this much either way (rad), at this share of its speed (between these limits, m/s), with this much lift (m/s). */
    parrySpread: (65 * Math.PI) / 180,
    parrySpeedKeep: 0.4,
    parrySpeedMin: 5,
    parrySpeedMax: 13,
    parryLiftMin: 1,
    parryLiftMax: 4,
    /** A ball that beat his hands keeps this share of its speed and is turned by up to this much (rad). */
    beatenSpeedKeep: 0.6,
    beatenSpread: (12 * Math.PI) / 180,
    /** After touching the ball his hands cannot take it again for this long (s). */
    handLock: 0.35,
    /** After he kicks or throws the ball himself, his hands cannot take it for this long (s). */
    kickHandLock: 0.6,
    /** A rating a player's file does not give counts as this. */
    defaultRating: 60,
  },
} as const;
