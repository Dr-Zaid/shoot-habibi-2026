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
     * `restSeconds` before the next run.
     */
    behind: { carrierFrom: -12, spaceLimit: 40, past: 4, limit: 46, minAhead: 12, lineDepth: 8, minGap: 8, maxRun: 28, maxPass: 38, laneNeed: 2.5, seconds: 3.5, arrived: 2, restSeconds: 5 },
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
    /** The pressing defender stands this far from the carrier (m), goal side. */
    standOff: 1.5,
    /** A new nearest defender replaces the one pressing only when he is this much nearer (m). */
    switchMargin: 3,
    /** The carrier's speed is looked ahead by this long (s). */
    lookAhead: 0.25,
    /** While the ball is behind the front line, a striker counts as this much further from it (m) when choosing who presses and who covers. */
    strikerPenalty: 10,
    /** A helper called by a human (Call help) stands this far (m) off to the side of the carrier's line to goal, so he comes in from the flank. */
    helpAside: 1.8,
    /** How long a Call help lasts (s). */
    helpSeconds: 3,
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
    /** Value of a goal and of a missed shot, in the same units as the value of a place on the pitch (0 own goal line, about 0.9 the edge of their box). */
    goalValue: 8, // ball physics round (2026-12-13): was 16. 16 was set while the shooter's judge of a blocked lane saw far more blocks than there were, so a goal had to weigh more for anybody to shoot. Now he judges the lane by the ball's flight against real bodies (`bodyRisk` in ball.ts) and at 16 he shot from anywhere (28.7 % on target): back to the 8 of Milestone 4, step 2 (docs/plans/balance-m4.md, tuning log)
    missValue: -0.5, // merge reconciliation: was -0.1 (a bad shot costs more, so fewer are taken: 21.1 to 19.2 a match)
    /** Shots are only considered from within this range (m) of the goal line. */
    shootRange: 30,
    /** A shot aims this far inside the post (m). */
    postMargin: 0.9,
    /** He keeps dribbling this far (m) ahead of him when choosing a direction, and tries these angles (degrees) away from straight at goal. */
    dribbleLength: 8,
    dribbleAngles: [-80, -45, -20, 0, 20, 45, 80],
    /** The speed (m/s) of a dribble in the open, and under pressure; sprinting with the ball is a little slower than without it. */
    dribbleOpen: 6.8,
    dribbleTight: 4.5,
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
    /** The carrier's ball is "away from his body" when it is this far (m) beyond his usual gap, and at least `exposedMin` from him. */
    exposedExtra: 0.25,
    exposedMin: 0.9,
    /** The ball is "reached" when it is this close (m) to the defender's feet. */
    reached: 0.7,
    /** The carrier is "facing away" when the defender is more than this angle (degrees) off his front. */
    awayAngle: 80,
    /** A defender in reach tries the tackle with this chance at each decision once the chance is good (rises with his tackling rating, 1 to 99): lo + (hi - lo) x rating / 99. */
    tackleChanceLo: 0.25,
    tackleChanceHi: 0.8,
    /** A carrier who has stood still this long (s) is challenged anyway. */
    stillSeconds: 15,
    /** The tackle button is pressed only within this of the ball (m), a little inside the world's reach, so it works. */
    reach: 1.2,
    /** After a try, he waits this many steps before trying again. */
    cooldownSteps: 24,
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
    rash: { easy: 0.024, normal: 0.012, hard: 0.006, legend: 0.003 },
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
