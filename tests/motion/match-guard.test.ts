/**
 * Milestone 3, step 7, widened in Milestone 4: the movement guard. Whole computer-against-computer matches (3-minute halves,
 * 21,600 steps each, ten seeds, several with goals) are run, and after every simulation step the same code the game page uses
 * (src/render/feed.ts: SolverFeed) feeds all 22 movement solvers. For every player and every step:
 *  - the pose the body is drawn from is finite, and it is the solver's own pose (the feed adds no limiter of its own);
 *  - no joint turns more than 25 degrees between two steps: every joint's local rotation and the root's rotation, planted legs
 *    included (the plan's definition, docs/plans/m2-player-movement.md);
 *  - no planted foot slips 3 cm or more: the ankle from heel strike to heel-off, the ball of the foot from heel strike to
 *    toe-off (the definitions of tests/motion/measure.ts), from forward kinematics of the drawn pose, measured as the match runs;
 *  - (Milestone 4) the drawn pelvis stays within 1 m of where the simulation has the player.
 * The measuring is in tests/motion/guard-lib.ts, shared with the stress guard (tests/motion/stress-guard.test.ts), which feeds
 * the solvers inputs no computer player may happen to produce. The ten seeds are split over three files (this one,
 * match-guard-b and match-guard-c) so they run side by side.
 *
 * What is outside the bars (counted and printed, never silently skipped): the step on which a solver is restarted, which is a
 * cut, not motion. The feed restarts a solver only when the player has just become active, when the simulation has placed him
 * (`World.placePlayer`: kick-offs and restarts, and the players they move aside), or when a goalkeeper gets up after a dive.
 * The guard checks that every restart is one of these and that every placement restarted its solver. On a restart step the
 * pose is not compared with the one before, and a foot planted before it ends its contact there (its slip is measured up to
 * the restart).
 *
 * Also not measured: a goalkeeper's dive and his time on the ground are drawn by the body's holder (src/render/players.ts:
 * the tip-over, the drop, the shift to where the simulation has him) on top of a solver that stands where the dive began.
 * His steps diving or down are inside the bars like everybody's, measured on that standing solver pose; the holder's own
 * movement, and the step when he is stood up again (a restart), are not. They are counted and printed.
 *
 * How the bars hold: by construction, for any input (the argument is at the top of src/motion/locomotion.ts). Milestone 3
 * found the causes in real matches and fixed them in the solver, with a rate limit for legs (`LOCO.freeLegStep`, 24.95
 * degrees); in Milestone 4 two settings of the computer players broke this guard on one seed each, so the solver gained a
 * last stage that bounds every joint's turn and lifts any planted foot that has drifted, and the causes behind those events
 * were fixed too (a reset that let a stale kick start, which at the half-time placement sent a pelvis across the pitch; a
 * planted foot locked in the air; the head's turn split past 180 degrees; a collision pushing a standing player's gait
 * clock a quarter stride; feet not left behind in slides and feints; the kick's pelvis flying off). Every placement is seen
 * by the feed from the gait clock's reset count, wherever in a step it happens, and the guard checks it independently by
 * watching `World.placePlayer`. The guard prints how often each limit acted; the last stage acting more than a few dozen
 * times in a match fails it.
 */
import { defineMatchGuard } from './guard-lib';

/** One match each; seed 2 has four goals (the scorers' celebrations and the kick-off placements after them). */
defineMatchGuard([11, 2, 3, 12]);
