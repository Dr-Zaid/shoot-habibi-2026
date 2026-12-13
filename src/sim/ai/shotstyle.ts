/**
 * The computer's finesse and chip (Round 7, section F): when each is the shot to take, and the keeper's coming out in a one-on-one that
 * gives the chip its purpose. The shots themselves are the world's (src/sim/strike.ts); the computer only chooses one and sends it
 * through its `SimInput`, as a person's phone does. Difficulty changes what he sees (how far off his line a keeper must be before the
 * chip occurs to him), never the shot.
 */
import { SIM } from '../config';
import type { Difficulty } from './tuning';

export const SHOT_STYLE = {
  finesse: {
    /** He thinks of a finesse from this far out to this far (m from the goal line), at an angle: at least `minWide` m off the middle. */
    minDist: 12,
    maxDist: 25,
    minWide: 4,
    /** It is aimed this far inside the far post (m), the power shot's own margin: the bend brings it there. (0.6 put 29 % wide.) */
    postMargin: 0.9,
    /**
     * Slower than a power shot (80 %: a quarter longer in the air), so the keeper gets to more of them: added to the stand-in save chance of
     * `evalShot` (ball.ts). Measured over 16 matches with 0.06: the computer took 80 finesse shots and scored 5 (6 %), against 24 of 143
     * power shots: his judgement thought them far better than they were, so he chose too many.
     */
    saveExtra: 0.15,
  },
  chip: {
    /** How far off his line (m) the keeper must be before a chip occurs to the shooter, by difficulty: Legend reads it soonest. */
    sense: { easy: 7, normal: 5.5, hard: 4.5, legend: 4 } as Record<Difficulty, number>,
    /** He chips from this far out to this far (m from the goal line), with the keeper at least `ahead` m nearer the goal than himself. */
    minDist: 9,
    maxDist: 26,
    ahead: 3,
    /** The ball must be this high (m) where it passes the keeper: above a diving keeper's highest reach (2.6 m) with room. */
    overZ: 2.9,
    /** And this high at most at the goal line: under the bar (2.44 m, less the ball's radius) with room. */
    underZ: SIM.goal.height - SIM.ball.radius - 0.3,
    /** The stand-in save chance of a chip over a keeper who is off his line: he can only back-pedal. */
    save: 0.25,
    /**
     * No chip when an outfield defender is within this distance (m) of the ball's way from the keeper to the goal: he heads it or clears
     * it off the line (measured with no such check: half of 24 chips were taken by a defender).
     */
    cover: 4,
  },
  /**
   * The keeper in a one-on-one (keeper.ts): an opponent with the ball within `range` m of the goal's middle, inside the width of the area,
   * not moving away from goal, and no outfield teammate of the keeper goal side of him (within `cover` m of the line from him to the goal,
   * or within `cover` m of him). The keeper comes out along the line from the middle of his goal to the ball, further as the runner comes:
   * `minOut` m off his line when the runner is (`lead` s from now) `range` m out, rising to `maxOut` when he is `near` m out, and held there until the
   * close-down of `smotherRange` takes over. Measured (`npm run balance`, seeds 1 to 80; conversion bar 12 to 22 %): with no one-on-one at
   * all 15.6 %; out at 0.42 of the distance up to 10 m, 11.6 %; rising to 6 m by 18 m out, 12.4 %; to 5.5 m by 17 m out (these values),
   * 12.6 % (all 200 seeds, with the chip judged where the keeper will be: 2.40 goals, 12.9 %). Coming off his line saves goals, as it should: these values keep scoring inside the PRD and the chip still has a keeper to beat.
   */
  oneOnOne: {
    range: 24,
    near: 17,
    wide: SIM.keeper.areaHalfWidth,
    cover: 2.5,
    minOut: 3,
    maxOut: 5.5,
    /** He judges where the runner will be this many seconds ahead (he is coming fast; a keeper who goes to where he is now is always late). */
    lead: 0.5,
    /** The runner is not moving away from goal: his speed towards it at least this (m/s). A carrier slowing to shoot still counts. */
    closing: -0.5,
  },
} as const;
