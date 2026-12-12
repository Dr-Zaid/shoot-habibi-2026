# Balance over computer-against-computer matches (Milestone 3, step 5)

Run on 2026-12-12 with `npm run balance`: 200 full matches (seeds 1 to 200), Normal difficulty, 5-minute halves, the full game (brains, ball play, real keepers), in Node, 20 s on this machine.

"Mean" is the pooled figure for every match (for the percentages, all goals over all shots and so on); 10th and 90th are the percentiles of the 200 per-match values. Both teams are added together in each match. Passes leave out clearances (a clearance is a lofted kick the carrier chose as a clearance); "arrived" means a teammate owned the ball next. Shape: one sample a second with a carrier, the ten outfield players of each team, inside the researched range plus or minus 5 m (research 10.6).

| Measure | Mean | 10th | 90th | Target | Met |
| --- | ---: | ---: | ---: | --- | --- |
| goals per match (both teams) | 2.42 | 0.00 | 5.00 | 2 to 4 | yes |
| shots per match | 17.2 | 12.0 | 23.0 | 14 to 22 | yes |
| shots on target % | 40.6 | 25.0 | 57.2 | 35 to 50 | yes |
| shots that score % (conversion) | 14.0 | 0.0 | 25.1 | 12 to 22 | yes |
| passes per match (clearances left out) | 178.4 | 156.0 | 201.2 |  |  |
| passes completed % | 84.2 | 79.6 | 88.6 | 70 to 90 | yes |
| passes per real minute of live play | 18.6 | 16.4 | 20.9 | at least 15 | yes |
| lofted passes to a teammate per match | 2.0 | 0.0 | 4.0 | at least 1 | yes |
| lofted passes arriving % | 64.4 | 0.0 | 100.0 |  |  |
| clearances per match | 16.7 | 12.0 | 22.0 |  |  |
| average possession spell (s) | 6.1 | 5.4 | 7.2 |  |  |
| fouls per match (none called yet) | 0.0 | 0.0 | 0.0 |  |  |
| dead-ball time per match (s) | 24.4 | 18.1 | 29.9 |  |  |
| longest stuck state (s, per match; Met = the worst match) | 4.0 | 3.2 | 5.1 | 0 to 10 | yes |
| longest loose ball at rest (s, per match) | 0.1 | 0.0 | 0.4 |  |  |
| shape in possession: length ok % | 94.5 | 92.5 | 96.4 | 90 to 100 | yes |
| shape in possession: width ok % | 99.0 | 98.0 | 99.7 | 90 to 100 | yes |
| shape in possession: both ok % | 93.9 | 91.9 | 95.7 | 90 to 100 | yes |
| shape out of possession: length ok % | 97.0 | 95.5 | 98.4 | 90 to 100 | yes |
| shape out of possession: width ok % | 93.8 | 90.6 | 96.5 | 90 to 100 | yes |
| shape out of possession: both ok % | 91.5 | 87.9 | 94.5 | 90 to 100 | yes |

Crashes: 0. Matches that did not reach full time: 0. Longest stuck state in any match: 7.6 s, seed 8 (bar 10 s). Fouls: none are called yet (Milestone 4).
Goal count per match, all 200: 0: 22, 1: 47, 2: 41, 3: 38, 4: 29, 5: 17, 6: 3, 7+: 3.
Choices by the carriers over the 200 matches (decisions, both teams): {"pass":36238,"long":413,"shoot":4083,"clear":3561,"dribble":438112}.

## Tuning log

Every change, in the order it was made. The rows are a replay on the final code: each is a full 200-match run (seeds 1 to 200, Normal, 5-minute halves) with the changes switched on one by one (each new `ai/tuning.ts` value has an off position, shown in the change line), so the effect of a change is the difference to the row before. Differences of a few tenths of a goal, or of 1 point of a percentage, are inside the noise of 200 matches. All values are means over the 200 matches (both teams added together). `ai/tuning.ts` is `src/sim/ai/tuning.ts`; `ai/ball.ts` is `src/sim/ai/ball.ts`. Nothing in player speeds, ball physics, the kick contact timing, `world.ts` or `config.ts` was changed (those are Zaid's feel values). The first row is the baseline.

| Stage | Goals | Shots | On target % | Scores % | Passes | Arrive % | Per min | Lofted arriving % | Spell s | Stuck max s | Shape in % | Shape out % |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| N0 | 2.88 | 21.0 | 43.6 | 13.7 | 63.6 | 63.5 | 6.7 | 0.0 | 5.0 | 69.5 | 91.0 | 86.8 |
| T1 | 2.92 | 21.2 | 43.2 | 13.8 | 61.3 | 63.2 | 6.4 | 0.0 | 4.9 | 69.5 | 90.9 | 86.5 |
| T1b | 2.55 | 19.5 | 43.4 | 13.1 | 58.7 | 64.6 | 6.1 | 0.0 | 5.3 | 69.7 | 90.9 | 86.4 |
| T2 | 2.48 | 22.7 | 35.2 | 10.9 | 72.9 | 61.0 | 7.7 | 13.6 | 4.8 | 9.3 | 91.8 | 88.8 |
| T3 | 2.41 | 22.8 | 34.9 | 10.6 | 72.6 | 61.1 | 7.6 | 5.3 | 4.8 | 8.2 | 91.7 | 88.8 |
| T3b | 2.41 | 22.8 | 34.9 | 10.6 | 72.6 | 61.1 | 7.6 | 5.6 | 4.8 | 8.2 | 91.7 | 88.8 |
| T4 | 1.27 | 12.3 | 33.8 | 10.3 | 170.0 | 82.7 | 17.6 | 70.6 | 5.8 | 7.9 | 93.4 | 89.9 |
| T5 | 1.50 | 12.1 | 36.9 | 12.4 | 202.7 | 83.9 | 21.0 | 67.4 | 6.4 | 20.6 | 94.8 | 91.7 |
| T6 | 1.63 | 12.5 | 38.2 | 13.1 | 200.0 | 84.1 | 20.7 | 61.4 | 6.5 | 10.6 | 95.0 | 91.8 |
| T7 | 1.77 | 13.3 | 38.9 | 13.4 | 199.9 | 84.7 | 20.7 | 61.4 | 6.5 | 8.7 | 94.7 | 91.7 |
| T8 | 2.05 | 17.2 | 36.3 | 11.9 | 177.3 | 84.0 | 18.5 | 63.6 | 6.2 | 8.0 | 93.8 | 91.4 |
| T9 | 2.42 | 17.2 | 40.6 | 14.0 | 178.4 | 84.2 | 18.6 | 64.4 | 6.1 | 7.6 | 93.9 | 91.5 |

Targets: goals 2 to 4, shots 14 to 22, on target 35 to 50 %, scores 12 to 22 %, pass completion 70 to 90 %, at least 15 passes a real minute of live play, stuck state under 10 s, shape 90 % or more (both in and out of possession).

### N0: baseline

- Changed: (no change).
- Why and effect: `Match` plays the full game by default and every step-5 switch below is off. Three code changes that have no off position are already in this row: the receiver of a lofted ball runs to where it comes down, `evaluateOptions` is reordered, and `chooseAction` has a fallback. So it is close to, but not exactly, the state at the end of step 4. The true state before any change (the default flipped, nothing else; first run of the day, same seeds) was: goals 2.94, shots 20.9, on target 42.5 %, scores 14.1 %, passes 58.9, arriving 63.0 %, 6.2 a minute, longest stuck state 69.5 s, shape in 91.5 %, shape out 86.1 %.

### T1: keeperClearNear 0 -> 6

- Changed: `ai/tuning.ts` `ball.keeperClearNear` 0 -> 6 (new).
- Why and effect: A keeper with an opponent within 6 m clears the ball instead of rolling it out. Found by a 20 s stand-still: the keeper passed to the striker standing in front of him, who gave it straight back into his hands, again and again. Numbers hardly move: the stand-still it fixes is rare.

### T1b: clearLane 0 -> 6

- Changed: `ai/tuning.ts` `ball.clearLane` 0 -> 6 (new).
- Why and effect: A clearance looks at the first 6 m of its two lines (to either touchline) and takes the one with fewer opponents on it, instead of always the near touchline. The differences in the means are inside the noise of a 200-match run (about 0.3 goals); the point is that it makes the keeper loop above rarer.

### T2: corneredWithin 0 -> 3, holdSeconds 999 -> 8

- Changed: `ai/tuning.ts` `ball.corneredWithin` 0 -> 3 and `ball.holdSeconds` 999 -> 8 (both new).
- Why and effect: A carrier whose best dribble ends within 3 m of him (he is on the goal line, in a corner) or who has had the ball 8 s may pass whatever the gate says, and the dribble is no longer an option. Found by a 20 to 69 s stand-still on the opponent's goal line (the ball is worth most there, so the dribble scored best though it went nowhere). The longest stuck state falls from 69.5 s to 9.3 s. Passes go up from 59 to 73, completion down a little (more forced passes).

### T3: scrumSeconds 9999 (off) -> 4

- Changed: `ai/tuning.ts` `ball.scrumSeconds` 9999 -> 4 and `scrum.radius` 3 (new).
- Why and effect: When the ball has stayed within 3 m of one place for 4 s, the carrier clears it and the defenders hold their tackles. Found by two players taking the ball off each other every half second for 11 s. Longest stuck state 9.3 s -> 8.2 s; the means do not move.

### T3b: snatchReach 0 -> 1.2 (lofted balls only)

- Changed: `ai/tuning.ts` `ball.snatchReach` 0 -> 1.2 and `snatchKeep` 0.3 (new).
- Why and effect: A lofted ball struck with an opponent within 1.2 m of the foot counts as mostly lost (the world gives a loose ball to anybody within 0.9 m, before it has risen). Only applies to lofted balls; for ground passes the same rule lifted completion from 60 % to 79 % but conflicted with three existing tests (see below). No visible change to the means.

### T4: impatience 0 -> 0.8

- Changed: `ai/tuning.ts` `ball.impatience` 0 -> 0.8, with `safePass` 0.25 and `safeRange` 24 (new); `ai/ball.ts` `evaluateOptions` reorganised.
- Why and effect: The big one. While a safe pass is on (a ground pass of at most 24 m, scaled by difficulty, that the carrier thinks has at least a 25 % chance), the dribble loses 0.8 of value for every second he has had the ball, so he passes after about a second instead of running until a defender is on him. Passes 73 -> 170 a match, completion 61 % -> 83 % (passes before the defender is on top of him), 17.6 a minute, shape inside the ranges more often. Cost: fewer shots (23 -> 12) and goals (2.4 -> 1.3), because the ball is now passed around instead of dribbled into shooting range.

### T5: clearRadius 3.5 -> 2.2

- Changed: `ai/tuning.ts` `ball.clearRadius` 3.5 -> 2.2.
- Why and effect: A carrier in his own third clears only with an opponent within 2.2 m, not 3.5. Clearances fall from about 30 to 17 a match, passes 170 -> 203, 21 a minute, shape out of possession 91.7 %. (This row's longest stuck state, 20.6 s, was checked: seed 144, the keeper loop of T1, the keeper's clearance coming back off the striker next to him into his hands; T6's 10.6 s, seed 185, was the same loop. The later stages leave the final value at 7.6 s on these seeds, but the loop is still possible.)

### T6: longScan 0 -> 1, longFrom 24 -> 16, longControl 0.8 -> 0.95

- Changed: `ai/tuning.ts` `ball.longScan` 0 -> 1, `longFrom` 24 -> 16, `longControl` 0.8 -> 0.95; `ai/ball.ts` the receiver of a lofted ball runs to where it comes down (`interceptPoint`) and the far team-mates are weighed for a lofted ball.
- Why and effect: Lofted balls to team-mates were never chosen (0 a match). Two fixes first: the receiver used to run to a point under the ball's flight and stand there while it went over his head (the scripted lofted pass to a standing team-mate arrived 14 times in 60, now 49 in 60), and far team-mates beyond the nearest few are now looked at for a lofted ball. Then the values: lofted balls from 16 m, with more trust in the touch. About 2 lofted balls to a team-mate a match, 61 % of them arriving.

### T7: goalValue 4 -> 5

- Changed: `ai/tuning.ts` `ball.goalValue` 4 -> 5.
- Why and effect: A goal is worth a little more against a missed shot. Within noise (shots 12.5 -> 13.3).

### T8: impatienceNear 25 -> 32, impatienceFar 45 -> 52

- Changed: `ai/tuning.ts` `ball.impatienceNear` 25 -> 32, `impatienceFar` 45 -> 52.
- Why and effect: The impatience fades out within 32 m of the goal line (full beyond 52 m) instead of within 25 m (full beyond 45 m): the carrier decides sooner in the final third. Shots 13.3 -> 17.2, goals 1.8 -> 2.05, passes 200 -> 177 (21 -> 18.5 a minute).

### T9: shot error: best 0.8 -> 0.6, spread 5 -> 3

- Changed: `ai/tuning.ts` `error.shoot` best 0.8 -> 0.6, spread 5 -> 3.
- Why and effect: Shots are a little more accurate (error of the aim). On target 36 % -> 41 %, conversion 11.9 % -> 14.0 %, goals 2.05 -> 2.42. This is the final state: it is what `npm run balance` plays now.

### Also changed, not a tuning value (found by the same run)

- `src/sim/ai/ball.ts` `chooseAction`: if no option at all exists (a keeper in the clear-only branch when a clearance is not possible from where he stands), he now falls back to a clearance and then to standing still with the ball, instead of passing `undefined` on (this crashed 11 of 200 matches in a test configuration while the stage log was being run).
- `src/sim/match.ts`: `brains` and `ballPlay` default to true.
- `src/sim/ai/index.ts`, `team.ts`: the scrum timer.

### Tried and put back

Each of these was built, measured, and removed or changed because it broke an existing test (assertions are never weakened) or the balance:

- **Ground-pass lane block (`snatchReach`) for passes, not only lofted balls.** An opponent within 1.2 m of the first 1.5 m of a lane counts as certain to take the ball as it is struck. It lifted pass completion from 60 % to 79 % and cured 31 % of passes lost at the kicker's foot, but it makes every lane in a pressed position look equally bad, so it broke three tests in `tests/ai-ball.test.ts` (open against marked team-mate: the score ordering and the played-out first pass, and the Easy-against-Legend first kick). Completion reaches 84 % without it, through the impatience of T4 (passes before the defender is close).
- **`error.pass.spread` 4 -> 6.** Brought completion down from 91 % to 87 % but made a pass worse than a shot at the same conditions (breaks the error-model test: a shot must be less accurate than a pass) and flipped the open-against-marked played-out test. Not needed after T4.
- **`error.shootFree` 10 -> 13.** Raised shots on target but a shot from 35 m scored more than 20 % (the existing test says rarely).
- **Shape values** (`widthOut` 40 -> 38.5, `lengthOut` 39 -> 37, `sideShift`, `backLimit`, `lengthIn`). They raised the shape numbers to 94 to 95 % but moved the step-2 pressing test's counts below its bars (15 receipts in the 10 to 25 m class, bar 20). Not needed: the shape numbers reach 91.5 % out of possession and 93.9 % in possession from the passing changes alone.
- **Unconditional impatience** (the dribble loses value whatever the passes are). Passed every balance bar but broke the "defender never presses pass after winning the ball" test and the Easy-against-Legend test; hence the `safePass` and `safeRange` conditions (a safe, short pass must exist; the range grows with the difficulty, as the number of pass options does).
- **Keeper reaction values** (`keeper.reactSlow`, `reactFast`): looked at (a slower keeper raises conversion) but not changed; the step-4 keeper tests set those.

### Where it stands, and what is not covered

- The final run is in the table at the top of this file (written by `npm run balance`).
- The same final values were also played on 1,000 further seeds (201 to 1200, not part of the report): no crash, every match reaches full time, the longest stuck state was 8.4 s. Earlier states of the code, and intermediate stages of this log, had a rare keeper loop above 10 s (T5: 20.6 s on one seed): the keeper's clearance is kicked into an opponent who stands next to him and comes back into his hands. The final code makes it rare (clearance line choice and the scrum rule) but does not make it impossible; the proper cure belongs with the real rules of Milestone 4 (a keeper may not hold the ball for more than 6 s, and the attacker may not stand in the way of his kick).
- Other difficulties (100 seeds each, nothing else changed): Easy, Hard and Legend all finish, with no crash and a longest stuck state of 5.8 s, 6.9 s and 7.7 s. The balance bars are for Normal and were not tuned for the others: Easy goals 2.3, shots 18.7, completion 71.1 %; Hard goals 2.2, shots 16.0, completion 84.3 %; Legend goals 1.7 and shots 13.0, both under the targets (the best passing side shoots least).
- Difficulty now also scales how far a safe pass is looked for (`safeRange` x passOptions / 5) and how many far team-mates are weighed for a lofted ball (`passOptions - 3`). It does not touch speed or stamina. It was needed to keep the existing Easy-against-Legend test true.
- 22 of the 200 matches end 0-0 (the 10th percentile of goals is 0); shape out of possession has a 10th percentile of 87.9 %.
- Fouls: none are called yet (Milestone 4), so the fouls row is 0.
- Dead-ball time is 24 s a match (the stand-in restarts and goal pauses).
