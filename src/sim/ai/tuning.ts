/**
 * Starting values for the computer players (Milestone 3, step 2). Team length and width come from research section 10.6
 * (in possession about 37 to 39 m long and 44 to 52 m wide; out of possession about 35 to 39 m long and 39 to 43 m wide).
 * Everything else is our own choice, tuned by test and then by Zaid's hands. No team facts live here: only how a
 * computer team behaves.
 */
export const AI = {
  /** A player decides every this many steps (6 = 10 a second), staggered by his index; between decisions he steers to his target. */
  decisionSteps: 6,

  /** The team shape. Lengths and widths in metres; a team attacking towards +x, `u` is the distance along the pitch in its attacking direction. */
  shape: {
    lengthIn: 38.5,
    lengthOut: 39,
    widthIn: 48,
    widthOut: 40,
    /** With the ball the block sits so the ball is this share of the team's length above its deepest line. */
    attackBallShare: 0.72,
    /** Without it the block follows the ball's depth, with its front line this far ahead of the ball. */
    defendFollow: 1,
    defendFrontAhead: 2,
    /** The deepest line never goes further back than this, the front line never further forward (u, from the middle of the pitch). */
    backLimit: -44,
    frontLimit: 46,
    /** The block shifts sideways by this share of the ball's lateral distance, up to this many metres. */
    sideShift: 0.3,
    sideShiftMax: 6,
    /** How fast the block's targets move to a new value each team update (0.3 = a third of the way, about 0.3 s). */
    smoothing: 0.3,
    /** Each player's own fixed offset from the shape (m, up to this much each way), so a line is not ruled with a straight edge. */
    jitter: 0.7,
    /** Nobody is placed closer than this to a touchline (m). */
    sideInset: 1.5,
  },

  support: {
    /** How many teammates offer themselves to the ball carrier. */
    count: 3,
    /** Support stands at least this far from the carrier (m): any closer is pushed out to it. */
    minDistance: 11,
    /** The carrier's spot is taken this many seconds ahead of him while he runs (but no more than `lookMax` m). */
    lookAhead: 0.7,
    lookMax: 5,
    /** A supporter may stand this far outside the team's block (m) along and across, and never nearer than `sideInset` to a touchline. */
    blockSlack: 3,
    sideInset: 2,
    /**
     * The three roles: the angles (degrees from the attacking direction, to either side) and the distances (m) tried for each, and the
     * distance liked best. Ahead is a forward diagonal, square is across the carrier, back is the safe ball behind him.
     */
    roles: {
      ahead: { angles: [-50, -30, -12, 12, 30, 50], ranges: [13, 17, 21], ideal: 16 },
      square: { angles: [-110, -90, -70, 70, 90, 110], ranges: [11, 13, 16], ideal: 13 },
      back: { angles: [-155, -135, 135, 155], ranges: [11, 13, 16], ideal: 12.5 },
    },
    /** A spot is scored: the lane to it (no opponent within `laneBad` m of the line is 0, `laneGood` or more is 1), his freedom (nearest opponent `markBad` m: 0, `markGood` m: 1), a liking for the ideal distance, and for the forward spot the worth of the place. */
    laneBad: 1.5,
    laneGood: 5,
    markBad: 2,
    markGood: 8,
    laneWeight: 2,
    freeWeight: 1,
    rangeWeight: 0.05,
    progressWeight: 0.6,
    /** A liking for the flanks (a spot at the touchline scores this much more than one in the middle): the team stays wide with the ball. */
    wideWeight: 0.5,
    /** Two spots nearer than `apart` m lose `apartPenalty`; a spot within `stickRadius` m of where the role stood a moment ago gains `stickBonus`. */
    apart: 7,
    apartPenalty: 1.5,
    stickRadius: 3,
    stickBonus: 0.3,
    /** A role leaves the place it stood in a moment ago (if that place is still at least `minDistance` from the carrier) only for one that scores this much more: no turning round half way. */
    holdMargin: 0.3,
    /** A supporter whose run to his spot would pass within this many m of the carrier goes round him instead (a point on a circle 15 % wider). */
    avoid: 9,
    /** The cost of taking a spot is the distance he runs, plus this share of the distance from his own place in the shape; the player who had the role last time gets `roleBonus` m off. */
    shapeShare: 0.7,
    /** The ten outfield players stay at least the team's width less `widthSlack` m wide: each metre short adds `widthCost` m to the cost of an assignment. */
    widthSlack: 3,
    widthCost: 1.5,
    /** The players who hold the three roles keep them unless another way of giving them out is cheaper by more than this (m of running). */
    switchMargin: 10,
    roleBonus: 3,
    /** A supporter with an opponent within `markedWithin` m, already within `checkNear` m of his spot, checks `checkStep` m towards the ball and `checkAside` m away from the marker. */
    markedWithin: 2.5,
    checkNear: 6,
    checkStep: 4,
    checkAside: 1.5,
    /**
     * A run in behind the defence. When the carrier is past `carrierFrom` (u) and the last outfield defender is no deeper than
     * `spaceLimit` (u), the striker nearest the place (within `maxRun` m) runs to `past` m beyond that defender (never past `limit`),
     * in the widest gap of the line (at least `minGap` m wide, the defenders counted within `lineDepth` m of the last), for `seconds`,
     * if the carrier is within `maxPass` m, `minAhead` m or more behind the place, and the lane is clear by `laneNeed` m. He rests
     * `restSeconds` before the next run. Round 8: the run is timed for the passer, it starts only while the carrier can play it (facing
     * their goal within `readyAngle` rad, no opponent within `readyFree` m of him), and a man whose stamina is below `fresh` does not make
     * one (he would make it at a jog).
     */
    behind: { carrierFrom: -12, spaceLimit: 40, past: 4, limit: 46, minAhead: 12, lineDepth: 8, minGap: 8, maxRun: 28, maxPass: 38, laneNeed: 2.5, seconds: 3.5, arrived: 2, restSeconds: 5, readyAngle: 1.2, readyFree: 3, fresh: 0.45 },
    /**
     * Round 7: while the carrier runs at goal (`AI.press.runnerSpeed`, `runnerAngle`) the team's block goes forward with him: its depth
     * follows where the ball will be `pushLook` s on, so the men ahead of him stay ahead (and a striker gets within reach of a run in behind).
     */
    pushLook: 1.2,
  },

  run: {
    /** A striker not needed as support starts a run with this chance at each of his decisions, when the ball is past this depth (u). */
    chance: 0.015,
    ballDepth: -20,
    /** He runs for this many seconds, on to this far past his shape (as a share of the team's length), towards the middle by this share of his width. */
    minSeconds: 2,
    maxSeconds: 3.5,
    advance: 0.07,
    centring: 0.7,
  },

  press: {
    /** A new nearest defender replaces the one pressing only when he is this much nearer (m). */
    switchMargin: 3,
    /** Where the carrier will be is looked ahead by this long for each metre to him (s), between these; `lookBeaten` at least when the presser has been passed. */
    lookPerMetre: 0.07,
    lookMin: 0.16,
    lookBeaten: 0.45,
    lookMax: 0.85,
    /** He stands this far round (rad) to the middle's side of the line to goal, fully from `showFull` m off the middle: the carrier is shown the touchline. */
    showAngle: 0.42,
    showFull: 14,
    /** Going for the ball: looked ahead by at most this long (s), arriving with this much speed (m/s) more than the carrier's. */
    huntLook: 0.3,
    huntSpeed: 2,
    /** Round a carrier who shields the ball: this far round him at a time (rad), at this distance from his middle (m). */
    roundAngle: 1.15,
    roundRadius: 1.05,
    /** The second man comes in this far round from the line to goal, on the side the first is not (rad). */
    secondAngle: 1.5,
    /** While the ball is behind the front line, a striker counts as this much further from it (m) when choosing who presses and who covers (none for a side that presses high). */
    strikerPenalty: 10,
    /** How long one tap of Call help lasts (s); held, it lasts as long as it is held. */
    helpSeconds: 1.5,
    /**
     * A person's man counts as the presser (`personPresses`) while he is no more than this much further from the carrier than the nearest
     * teammate (m), within this range (m), not beaten (no more than `personBeaten` m on the wrong side of the carrier), and really engaging:
     * running at him (`personRun` m/s of his own speed at him, the gap shrinking by `personClosing` m/s), or within `personOnHim` m and
     * keeping up with him (the gap growing by no more than `personKeepUp` m/s) while moving or holding Press.
     */
    personMargin: 2.5,
    personRange: 9,
    personBeaten: 0.3,
    personRun: 1.5,
    personClosing: 1,
    personOnHim: 3,
    personKeepUp: 1,
    /**
     * A runner (Round 7): a carrier faster than `runnerSpeed` (m/s) heading within `runnerAngle` (rad) of the goal his opponents defend.
     * The man who presses him is the one best placed to meet him where he is going (`runnerLead` s ahead at most, a second for each 8 m to
     * him). A man who is not at least `goalSideNeed` m on the goal side of him cannot meet him: he counts as `beatenBase` m further off,
     * and `beatenCost` m more for each metre short, up to `beatenMax`. So a goal-side centre-back or full-back steps out to meet him, and
     * the next best covers behind. The block drops ahead of him: its depth follows where the ball will be `lineLook` s on.
     */
    runnerSpeed: 5.5,
    runnerAngle: 1.0,
    runnerLead: 0.8,
    beatenBase: 8,
    beatenCost: 1,
    beatenMax: 16,
    goalSideNeed: 1,
    /** ... and when the level sends a second man (`DefenceValues.double`), it is the one still within this many m of the runner, level with him or gone past. */
    alongside: 3.5,
    lineLook: 1,
  },

  cover: {
    /** The covering defender stands this far behind the pressing one, goal side (m), and this far to the side. */
    behind: 5.5,
    aside: 3,
  },

  mark: {
    /** A defender marks an opponent only if the opponent is within this of the defender's own place (m). */
    reach: 12,
    /** He stands this far goal side of him (m), but only goes this share of the way from his place (the shape stays compact). */
    goalSide: 2,
    blend: 0.55,
    /** ... while the team hunts the ball it has just lost. */
    hunt: 0.75,
  },

  /** step 5: a scrum (two players tackling the ball back and forth in one small place; found by the balance run, 11 s in one match of 600). */
  scrum: {
    /** The ball counts as staying in one place while it is within this many metres of where the timer started. */
    radius: 3,
  },

  keeper: {
    /** The step-2 stand-in keeper (used without `ballPlay`) stands this far (m) from his goal's centre, on the line to the ball. */
    depth: 1.5,

    // ---- positioning (step 4): on the line from the middle of his goal to the ball, narrowing the angle
    /** Distance out along that line (m): `lineMin` when the ball is wide of the goal, up to `lineMax` when it is close (within `nearBall` m of the goal's middle) and central. */
    lineMin: 1.5,
    lineMax: 5,
    /** A ball further than `farBall` m away from the goal's middle (central) gets him out `lineFar` m on top of `lineMin`. */
    lineFar: 2,
    nearBall: 8,
    farBall: 30,

    // ---- the save
    /**
     * Reaction time (s) from the ball being seen heading for the frame to the dive starting, by goalkeeping rating 1 to 99. Research
     * 10.5 found no pure reaction time, only that the decision window of a penalty is about 0.5 s after the kick and that keepers start
     * to move 50 to 350 ms before contact; the dive then takes 0.6 s to the side and 1 s to the top corner, and a penalty (0.5 to 0.6 s
     * to the line) is saved 16.8 % of the time. So the dive start has to be well inside 0.5 s: 0.30 s for the worst keeper down to 0.11 s
     * for the best (a 74-rated keeper: 0.17 s), which with the dive times above lets a keeper cover the near post on a 25 m/s shot
     * from 18 m (0.7 s) but not a 30 m/s shot from 16 m (0.4 s).
     */
    reactSlow: 0.3,
    reactFast: 0.11,
    /** Difficulty scales the reaction time (it never changes speed or reach). */
    reactBy: { easy: 1.3, normal: 1, hard: 0.85, legend: 0.7 },
    /** A loose ball is a shot when it moves at least this fast (m/s) towards his goal and will cross the line within `frame` m of the posts and `bar` m over the bar. */
    shotMinSpeed: 8,
    frame: 0.6,
    bar: 0.4,
    /** What he reads of where the ball will pass: an error of up to this many metres, for rating 1 down to rating 99. */
    noiseWorst: 0.45,
    noiseBest: 0.08,
    /** A ball passing within this sideways distance (m), and no higher than `standHeight`, is met standing (a shuffle). */
    standReach: 0.9,
    standHeight: 2,
    /** Without a dive he can sidestep this far in the time left: `stepSpeed` m/s after `stepStart` s to turn and start, less `stepReach` m for his hands. */
    stepReach: 0.6,
    stepSpeed: 4,
    stepStart: 0.4,
    /** A dive starts so that the ball gets to him when he is this far through it (0 to 1): at full stretch about as it arrives, not before. */
    arriveShare: 0.85,
    /** He stays on the ground this long after a dive (s), a different time each dive: PRD section 7 says about 1.5. */
    downMin: 1.3,
    downMax: 1.7,

    // ---- coming out and holding
    /** He claims a loose ball in his area when he gets to the place he meets it this much (s) before any opponent. */
    claimMargin: 0.15,
    /** The speed and reaction assumed for opponents and for a teammate when judging who gets there first (m/s, s). */
    oppSpeed: 7,
    oppReact: 0.2,
    mateGrace: 0.25,
    /** He only claims at a place at least this far (m) inside the lines of his area. */
    areaInset: 0.6,
    /** An opponent with the ball inside his area, this close (m), is closed down; within `smotherReach` the tackle is tried (chance by rating: lo to hi). */
    smotherRange: 10,
    smotherReach: 1.15,
    smotherChanceLo: 0.3,
    smotherChanceHi: 0.85,
    smotherCooldownSteps: 24,
    /** Called out by a human's Call help (held): he comes out towards the ball, stopping this far (m) short of it, and never further than `outMax` (m) from his goal line. */
    outStopShort: 4,
    outMax: 18,
    /** After a catch he holds the ball this long (s), a different time each time, before he throws or kicks it. */
    holdMin: 1,
    holdMax: 2,
  },

  /** The stand-in dribble of the ball carrier (step 2; still used when the match is built without `ballPlay`). */
  carry: {
    speed: 3.2,
    /** He heads for a point in the attacking part of the pitch, takes a new one when he gets there or after this long (s). */
    maxSeconds: 6,
    reached: 2,
    /** The furthest forward he dribbles (u) before turning back. */
    frontLimit: 36,
    backLimit: -36,
    sideLimit: 24,
  },

  steer: {
    /** A player at rest sets off when his target is further than `start` (m), and stops when closer than `stop`. */
    start: 0.7,
    stop: 0.25,
    /** The deceleration (m/s^2) he plans his arrival with: he slows so he can stop on the spot. */
    arriveDecel: 5,
    /** A player chasing or receiving a ball plans his arrival with this many times the deceleration: he runs through the place, not to a stop on it. */
    chaseDecelFactor: 2,
    /** Far from his place a player sprints; nearer he runs fast or jogs (distances in m, speeds in m/s). */
    sprintFrom: 14,
    fastFrom: 5,
    fastSpeed: 6.2,
    /** Below this stamina he stops sprinting until it is back above `rested`. */
    tired: 0.15,
    rested: 0.5,
  },

  /**
   * The error model of a kick (kickmath.ts): the aim gets a random angular error whose spread (a standard deviation, in
   * degrees) is  base(rating) x body x power x pressure x foot x sprint x tired  (x range for shots).
   * base(rating) = best + spread x (99 - rating) / 98, so a rating of 99 gives `best` and a rating of 1 gives best + spread.
   */
  error: {
    pass: { best: 0.5, spread: 4 },
    shoot: { best: 0.6, spread: 3 },
    /** The computer's shots only (a person's shot keeps the plain error): their spread is multiplied by up to this (see `computerShootScale`), in what he expects of a shot and in the shot itself. Merge reconciliation (2026-12-12): 1 before (shots on target 48.3 % with the merged support play and ratings; 3.5 over 5 m gives 42.4 %); see docs/plans/balance-m4.md tuning log. */
    computerShoot: 3.5,
    /** ... rising from 1 at `shootFree` m to the full factor this many metres further out (a shot from 11 m is as accurate as ever: 90 % into an empty goal). */
    computerRamp: 5,
    /** A lofted ball is harder to place. */
    longFactor: 1.25, // merge reconciliation (2026-12-12): was 1.5 (with longControl 1.0 the lofted balls to a teammate go from 0.5 to 1.6 a match)
    /** Kick direction against where he faces: 0 degrees adds nothing, 90 degrees adds this much, 180 degrees twice as much. */
    bodyAt90: 0.6,
    /** Power 0 to 1: a full-power pass adds `passPower`, a full-power shot adds `shootPower` (too much power spoils the aim). */
    passPower: 0.6,
    shootPower: 0.9,
    /** An opponent this close adds `pressure` (linearly less as he is further); from `pressureRange` away he adds nothing. */
    pressure: 1.0,
    pressureRange: 4,
    /** The kick goes to the side of his weaker foot (his stronger foot is the one the world kicks with): a sideways kick on that side adds this much. */
    weakFoot: 0.35,
    /** Sprinting adds up to this much (at full sprint). */
    sprint: 0.35,
    /** An empty stamina bar adds this much, rising as the bar falls below one half. */
    tired: 0.3,
    /** A shot's error grows with its range beyond `shootFree` metres: x (1 + ((range - shootFree) / shootRange) ^ shootRangePower). Long shots are wild. */
    shootFree: 10,
    shootRange: 8,
    shootRangePower: 1.7,
    /** The error is cut at this many standard deviations (no wild kicks from a bell curve's far tail). */
    cut: 2.5,
    /** A rating a player's file does not give counts as this. */
    defaultRating: 60,
  },

  /** What a computer carrier does with the ball. */
  /**
   * The ball in the air (src/sim/ai/air.ts): when a computer player goes for it and what he does with it, and the cross. Our choice,
   * tuned with the balance run.
   */
  air: {
    /** He heads (volleys) at goal from within this many metres of the middle of it, within `shootWidth` of the middle line. */
    headShootRange: 15,
    volleyShootRange: 20,
    shootWidth: 13,
    /** Within this many metres of his own goal he clears. */
    clearRange: 30,
    /** A headed pass goes to a teammate within this many metres. */
    passReach: 22,
    /** A man who is neither the chaser nor the receiver goes for a ball in the air only when it is within this many metres of him. */
    anyoneNear: 3.5,
    /** A receiver who could cushion a ball goes up for it instead when a man of theirs is within this many metres of where it comes. */
    challenged: 2.5,
    /**
     * The second ball (Round 8): a man of the side that played the ball waits this many metres short of where it comes down (along its
     * way), where a header or a knock-down drops. Nobody further than `secondReach` m from it is sent. A header that is a pass goes to him
     * (a knock-down) when no man of theirs is within `secondFree` m of him.
     */
    secondBack: 7,
    secondReach: 30,
    secondFree: 3,
    /** The cross: the ball is meant to pass the target this far above the middle of his head (m), within `crossBand`. */
    crossAbove: 0.2,
    /** The receiver meets a cross that comes within this many metres of the planned spot (he moves, jumps and leans for it). */
    crossReach: 2.5,
    crossBand: 0.6,
    /** Who crosses: a carrier in the last `crossDepth` m of the pitch, at least `crossWide` m off the middle line; to a teammate in the last `boxDepth` m, within `boxWide` of the middle. */
    crossDepth: 34,
    crossWide: 11,
    boxDepth: 21,
    boxWide: 13,
    /** What a cross is worth: the chance a header from a man who wins it scores, at 6 m from goal and the fall per metre further, and the most it is. */
    headGoal: 0.42,
    headGoalFall: 0.018,
    /** A corner's delivery is weighed this much better than a short pass (the set play is rehearsed). */
    cornerBonus: 0.06,
  },
  ball: {
    /** The pass and shot options he weighs at a decision, and how many pass options he sees (nearest first), by difficulty (see `DIFFICULTY`). */
    /** The speed (m/s) a pass should still have when it reaches its receiver: slow enough to control, quick enough to be hard to cut out. */
    arriveSpeed: 8,
    /** A pass is not considered shorter than this, nor longer than this (m). */
    passMin: 5,
    passMax: 42,
    /** A ground pass this long or longer, with a defender in its lane, may be a lofted ball instead. */
    longFrom: 16,
    /** step 5: lofted balls to far team-mates (beyond the nearest few he looks at for ground passes) are weighed too. 1 on, 0 off. */
    longScan: 1,
    longMax: 55,
    /** A computer carrier keeps dribbling while nobody is this close (m) unless a shot or a clearance is clearly better: he passes when pressed. */
    passRadius: 8,
    /** ... or a pass beats the dribble by at least this much (a clear chance). */
    passMargin: 0.1,
    /** step 5: a carrier whose dribble has nowhere to go (its best end is this close, m) or who has held the ball this long (s) may pass whatever the gate says. */
    corneredWithin: 3,
    holdSeconds: 8,
    /** step 5: the dribble loses this much value for every second he has held the ball (the pass options keep theirs): the rhythm of the build-up. */
    impatience: 0.8,
    /** step 5: the impatience only counts while a ground pass this likely to arrive (the AI's own estimate, 0 to 1) is on. */
    safePass: 0.25,
    /** step 5: ... and a team-mate within this many metres (a short pass: a team-mate offering himself, not one at the far end of the pitch). */
    safeRange: 24,
    impatienceNear: 32,
    impatienceFar: 52,
    /** step 5: a keeper with an opponent this close (m) clears the ball instead of passing it. */
    keeperClearNear: 6,
    /** Milestone 4, step 2: the taker of a throw-in or a corner looks up for this long at most (s) before he plays (the restart is a set piece he has had time to read). */
    restartThink: 0.2,
    /** step 5: after the ball has stayed in one small place this long (s), the carrier clears it (see `AI.scrum`). */
    scrumSeconds: 4,
    /** ... and the defenders hold their tackles for this long after that (s) so he can: a man who still stands on it then (a person who does nothing) is closed down again. */
    scrumHold: 3,
    /** Value of a goal and of a missed shot, in the same units as the value of a place on the pitch (0 own goal line, about 0.9 the edge of their box). */
    goalValue: 8, // ball physics round (2026-12-13): was 16. 16 was set while the shooter's judge of a blocked lane saw far more blocks than there were, so a goal had to weigh more for anybody to shoot. Now he judges the lane by the ball's flight against real bodies (`bodyRisk` in ball.ts) and at 16 he shot from anywhere (28.7 % on target): back to the 8 of Milestone 4, step 2 (docs/plans/balance-m4.md, tuning log)
    missValue: -0.5, // merge reconciliation: was -0.1 (a bad shot costs more, so fewer are taken: 21.1 to 19.2 a match)
    /** Shots are only considered from within this range (m) of the goal line. */
    shootRange: 30,
    /** A shot aims this far inside the post (m). */
    postMargin: 0.9,
    /** A pass forward is worth this much more for each 10 m (from 10 m back to 20 m forward): against a side that presses, the safe ball is always the one back. */
    forward: 0.12,
    /** He keeps dribbling this far (m) ahead of him when choosing a direction, and tries these angles (degrees) away from straight at goal. */
    dribbleLength: 8,
    dribbleAngles: [-80, -45, -20, 0, 20, 45, 80],
    /** The speed (m/s) of a dribble in the open, and under pressure; sprinting with the ball is a little slower than without it. */
    dribbleOpen: 6.8,
    dribbleTight: 5.8, // was 4.5: a presser who arrives in time catches a jog, so the man on the ball runs
    /** A dribble stays on its direction unless another is better by this much. */
    stickiness: 0.04,
    /** An opponent on the dribble's path is a threat that fades out over this distance (m). */
    threatRange: 3,
    /** Reaction time and running speed assumed for an opponent when judging whether he reaches a pass lane (s, m/s), and the reach of his foot (m). */
    oppReact: 0.2,
    oppSpeed: 6.5,
    oppReach: 1.2,
    /** How sharply a lane's interception risk rises when the opponent is quicker than the ball (s). */
    riskScale: 0.25,
    /** step 5: an opponent this close (m) to a lofted ball's starting place takes it as it is struck, before it has risen (the lofted ball's chance of arriving is multiplied by `snatchKeep`). */
    snatchReach: 1.2,
    /** step 5: see `snatchReach`. */
    snatchKeep: 0.3,
    /** The receiver is hard pressed by an opponent this close (m): up to `openPenalty` is taken off the value of the pass. */
    openRange: 8,
    openPenalty: 0.25,
    /** A lofted ball is taken cleanly this often (it bounces), and a clearance reaches a teammate or safe space this often. */
    longControl: 1.0, // merge reconciliation: was 0.95
    clearKeep: 0.4,
    /** A clearance is only considered with an opponent this close (m), and only in his own part of the pitch: further back than this share of the half-length from the middle. */
    clearRadius: 2.2,
    /** step 5: a clearance looks at the first this many metres (m) of each of its two lines for an opponent, and takes the freer one. */
    clearLane: 6,
    clearThird: 0.33,
  },

  defend: {
    /** The ball is off the carrier's feet when it is this far (m) from his middle (a jog's touch swings to 0.83, a sprint's to 1.27). */
    exposedFrom: 0.92,
    /** A turn counts for this long (s) after he turned more than `turnAngle` (rad) within a quarter of a second. */
    turnSeconds: 0.3,
    turnAngle: 0.8,
    /** A carrier slower than this (m/s) is there to be challenged. */
    slowSpeed: 2.7,
    /** He runs straight at the defender: within this angle of his front (rad). */
    frontAngle: 0.6,
    /** The defender is "on him" (his patience starts) within this distance (m). */
    engage: 3,
    /** He goes for the ball itself only from within this distance (m), and not while it cannot be won (a ball just won is protected: s still to go). */
    huntFrom: 4.5,
    huntProtect: 0.35,
    /** Nobody looks for a tackle further than this from the ball (m). */
    look: 3.2,
    diveRange: 2.6,
    throughRange: 1.6,
    judgeSeconds: 1.2,
    /** This near his own goal (m) nobody stands further off than `dangerStandOff` (m). */
    dangerDistance: 27,
    dangerStandOff: 1.2,
    /** How much further off he stands (m) where his side does not press (see `TeamBrain.engageU`), and from a keeper with the ball in his hands (m). */
    shadowStandOff: 2,
    /** "Near a penalty area" for a dawdling carrier (`DefenceValues.dawdleBox`): within this many metres of it. */
    boxNear: 6,
    /** A presser within `stuckNear` m of a man who has stood on the ball `stuckAfter` s past his level's `dawdle` point goes in whatever the angle (see `standTackle`). */
    stuckAfter: 2,
    stuckNear: 1.5,
    keeperStandOff: 8,
    /** A defender near the ball sees the chance at each decision with this probability (rises with his tackling rating, 1 to 99): lo + (hi - lo) x rating / 99. */
    tackleChanceLo: 0.25,
    tackleChanceHi: 0.8,
    /** A ball won back and forth this many times without leaving one small place is a scrum: the defenders let the carrier play it away. */
    scrumSwaps: 3,
  },

  /**
   * The computer's slide tackle (Milestone 4, step 1). He slides only when the chance is good (the tackle gate of his rating has
   * opened, the ball has been taken away from the carrier's feet, he is in front of or beside the carrier and not the last man unless
   * the carrier is close to his goal), the ball is further than a standing tackle reaches but within what the slide covers, and he
   * is running at it. A rash defender (a chance per decision by difficulty, drawn with the tackle gate) goes in anyway whatever
   * the angle: that is where most fouls come from. Difficulty changes how well he judges, never his speed or stamina.
   */
  slide: {
    /** The ball must be at least this far (m) from him (a standing tackle is nearer) and within what the slide would cover less this margin (m). */
    minDistance: 1.4,
    reachMargin: 0.5,
    /** Good chance: the ball is this far (m) beyond the carrier's usual gap, and at least `exposedMin` from him (tighter than the standing tackle's: a slide is committed). */
    exposedExtra: 0.4,
    exposedMin: 1.1,
    /** He is in front of or beside the carrier: no more than this angle (degrees) round the carrier's front. */
    maxAngle: 100,
    /** He is the last man (no other outfield teammate goal-side of the carrier): he slides only if the carrier is within this many metres (m) of his own goal. */
    desperateDistance: 22,
    /** He must be running at the ball: the ball within this angle (degrees) of where he faces. */
    facing: 50,
    /** A rash defender slides in a chance per decision (while the carrier is within slide range), by difficulty. */
    rash: { easy: 0.024, normal: 0.012, hard: 0.02, legend: 0.02 },
    /** A rash defender still does not go in from further round the carrier's back than this angle (degrees from the carrier's front; 180 is any angle). Most rash fouls came from behind at the slide's own speed, which is a yellow every time (Milestone 4, step 5). */
    rashAngle: 125,
    /** ... and only at a carrier who is moving at least this fast (m/s): a rash defender slides at a runner, not at a man standing with the ball. */
    rashCarrierSpeed: 2,
    /** After a slide he waits this many steps before trying another (the world keeps him down for a second anyway). */
    cooldownSteps: 90,
  },
} as const;

export type Difficulty = 'easy' | 'normal' | 'hard' | 'legend';
export const DIFFICULTIES: readonly Difficulty[] = ['easy', 'normal', 'hard', 'legend'];

/**
 * What difficulty changes for the computer players: how many pass options a carrier considers (nearest first), how long
 * he thinks after getting the ball, how much his judgement wobbles (noise added to each option's score), and how long a
 * defender waits after the chance to tackle appears. It never changes a player's speed, stamina, accuracy or reach.
 */
export interface DifficultyValues {
  passOptions: number;
  thinkSeconds: number;
  noise: number;
  reactSeconds: number;
}
export const DIFFICULTY: Readonly<Record<Difficulty, DifficultyValues>> = {
  easy: { passOptions: 3, thinkSeconds: 0.9, noise: 0.14, reactSeconds: 0.7 },
  normal: { passOptions: 5, thinkSeconds: 0.5, noise: 0.07, reactSeconds: 0.4 },
  hard: { passOptions: 8, thinkSeconds: 0.3, noise: 0.035, reactSeconds: 0.2 },
  legend: { passOptions: 10, thinkSeconds: 0.12, noise: 0.01, reactSeconds: 0.1 },
};

/**
 * How the computer defends, by difficulty. Only when and how well he decides; what his legs and his foot can do is the world's. Easy gives
 * time, stands off and dives in; Normal closes down and challenges; Hard hunts in pairs and shuts the lanes; Legend reads the pass.
 */
export interface DefenceValues {
  /** Seconds after a new man has the ball before the presser sets off at him, and the speed (m/s) he chooses to close down at. */
  setOff: number;
  closeSpeed: number;
  /** How far off the carrier he stands (m), how long he stays there before he goes for the ball (s), and how long when the carrier is slow (s). */
  standOff: number;
  patience: number;
  wait: number;
  /** Reaction to a chance (s), how wrong he times his foot (up to, s), how long before he tries again (s). */
  react: number;
  timing: number;
  again: number;
  /** The chance at each decision that he dives in from too far, and that he goes through a carrier whose body is in the way (a foul if he does it at speed). */
  dive: number;
  through: number;
  /** He waits for a tackle that will come off at least this well (`World.standScore`), for up to `judgeSeconds` more than his patience. */
  judge: number;
  /** The second man goes in once the first has been on the carrier this long (s). */
  double: number;
  /** A marker stands this far towards the passing lane (m), and goes this share of the way to his man. */
  lane: number;
  markBlend: number;
  /** Seconds after a pass is struck before the man who can cut it out is the one who goes. */
  read: number;
  /** Added to the team's own pressing and line height (0 to 1). */
  boost: number;
  /** 1: the man in front gets on the line of a shot he sees coming. */
  block: number;
  /**
   * No man stands still with the ball unchallenged (the judge's "score once, then stand still" cheat): a carrier slower than
   * `AI.defend.slowSpeed` for this long (s) is closed down and challenged whatever the side's pressing style, and near either penalty area
   * after `dawdleBox` (s). Softer on Easy.
   */
  dawdle: number;
  dawdleBox: number;
}
export const DEFENCE: Readonly<Record<Difficulty, DefenceValues>> = {
  easy: { setOff: 0.9, closeSpeed: 6, standOff: 2.1, patience: 2.6, wait: 1.5, react: 0.5, timing: 0.16, again: 1.3, dive: 0.03, through: 0.012, judge: -1, double: 8, lane: 0, markBlend: 0.45, read: 0.7, boost: -0.15, block: 0, dawdle: 5, dawdleBox: 3 },
  normal: { setOff: 0.4, closeSpeed: 8.5, standOff: 1.5, patience: 1.2, wait: 0.3, react: 0.24, timing: 0.085, again: 0.8, dive: 0.006, through: 0.025, judge: 0, double: 2.2, lane: 0.6, markBlend: 0.55, read: 0.5, boost: 0, block: 1, dawdle: 1.6, dawdleBox: 0.8 },
  hard: { setOff: 0.12, closeSpeed: 8.5, standOff: 1.3, patience: 0.6, wait: 0.12, react: 0.1, timing: 0.035, again: 0.6, dive: 0.006, through: 0.025, judge: 0.15, double: 1, lane: 1.2, markBlend: 0.62, read: 0.2, boost: 0.1, block: 1, dawdle: 1, dawdleBox: 0.5 },
  legend: { setOff: 0, closeSpeed: 8.5, standOff: 1.2, patience: 0.3, wait: 0.05, react: 0.04, timing: 0.01, again: 0.5, dive: 0.008, through: 0.04, judge: 0.25, double: 0.4, lane: 1.8, markBlend: 0.68, read: 0.08, boost: 0.2, block: 1, dawdle: 0.6, dawdleBox: 0.3 },
};

/** How a team's `style` (src/data/team.ts, each 0 to 1, 0.5 neutral) becomes behaviour: the change from neutral to either end. */
export const STYLE = {
  /** The block: how much higher it stands (m, neutral to 1) for the line height and for pressing, and how much wider (m, whole width) with and without the ball. */
  line: 8,
  /** ... this share of it while it has the ball itself (where the ball is then decides where the team is). */
  lineIn: 0.25,
  /** A side that sits deep is tighter on its men by up to this much (added to `DefenceValues.markBlend` from neutral to 0). */
  deepMark: 0.3,
  pressUp: 2,
  widthIn: 7,
  widthOut: 2,
  /** Below this pressing a side leaves the carrier alone in the far part of the pitch: from `engageLow` (u, pressing 0) up to the whole pitch. */
  /** A side that presses high (pressing above 0.5, fully at 1): its strikers press too (this share of their usual holding back is dropped), and in the other half its second man goes in this share sooner. */
  strikersPress: 1,
  pairEarly: 0.5,
  engageFull: 0.45,
  engageLow: -5,
  engageHigh: 45,
  /** The counter-press after losing the ball: this many seconds for each point of pressing above `counterFrom`, at most `counterMax`. */
  counterFrom: 0.4,
  counterSeconds: 10,
  counterMax: 5,
  /** Tempo: thinking time and impatience change by this share; the distance (m) of an opponent at which he looks to pass. */
  think: 0.6,
  impatience: 1.2,
  passRadius: 6,
  /** Directness: the value added to a pass for each 10 m forward, and to a lofted ball. */
  forward: 0.16,
  long: 2,
  /** Late in the match (from `lateFrom` minutes, fully at `lateFull`) a side that is behind leans this much forward (pressing, line, tempo, directness), one ahead this much back. */
  lateFrom: 65,
  lateFull: 85,
  chase: 0.3,
  protect: 0.22,
} as const;
