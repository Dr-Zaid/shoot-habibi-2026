# Milestone 3: the core match, as a simulation first

Queue item Q4. Written 2026-12-12.

Eleven against eleven in `src/sim/`: formations, the team brain, the player brain, passing, shooting, a simple goalkeeper, goals, the clock. It is proved by tests first (200 computer-against-computer matches), then drawn with the Milestone 2 bodies so Zaid can play it. The rules of Milestone 4 (throw-ins, corners, fouls, offside, cards, substitutions) are not built here; a stand-in restart puts the ball back when it goes out.

Numbers come from [../research.md](../research.md) section 10 (match speeds, ball physics, match statistics) and PRD section 7. Only rows marked "Checked" there may set a test bar; the rest are starting values to tune.

## The shape of it

| Part | Where | Rule |
| --- | --- | --- |
| Physics | `src/sim/world.ts` | Stays the layer that moves players and the ball from `SimInput`. It learns to hold N players in two teams. Built with 2 players by default, so every existing test keeps passing unchanged. |
| The match | `src/sim/match.ts` (new) | Owns a `World` of 22, the teams, the clock, the score, kick-offs, the stand-in restart, the seeded random numbers, and which player each human controls. |
| Computer players | `src/sim/ai/` (new) | Team brain and player brain. **They act only by producing a `SimInput`** for their player each step: stick, buttons held and let go, exactly like a human. So the kick delay, the hold for power and every physics rule apply to them too, and the balance is measured on the same game humans play. |
| Teams | `src/data/teams/` (new) | One JSON file per team (CLAUDE.md: teams are data). Two neutral test teams for now, plainly labelled placeholders ("Home test XI", "Away test XI", numbered players, no joke names: every real name waits for Zaid's approval in Milestone 7). Ratings 1 to 99 as PRD section 13. |
| Drawing | `src/render/`, `src/host/main.ts` | 22 Milestone 2 bodies, the match camera, a small score and clock. Nothing new on the look. |

**Determinism is the tightest rule.** One seeded random number generator, owned by the match and passed down. No `Math.random`, no `Date`, no `performance.now` anywhere in `src/sim/`; a test reads the source files and fails if any appears. The same seed and the same inputs give the same match, step for step.

**The computer may think less often than it moves.** Decisions can run at a lower rate (for example 10 a second, staggered across players) to stay inside the time budget, as long as it is deterministic.

## Steps

Each step is built by a subagent with this file as its brief (sonnet by default, opus only for subtle work), verified by the orchestrator, then logged in the queue. Before each builder runs, the orchestrator saves a copy of the working tree in the scratchpad.

### Step 1. Twenty-two players, two teams, a clock and a score

- `World` holds N players with a team index each; possession, tackles and collisions work between all of them. Default stays 2 players.
- `Match`: two teams from `src/data/teams/`, a 4-4-2 kick-off shape, kick-off, goals and score, halves and half-time, full time, the clock (90 match minutes in the chosen real time; default 5-minute halves, so 9 times faster than real time), the stand-in restart when the ball goes out (the side that did not touch it last gets it back, on the spot it went out; real throw-ins and corners are Milestone 4).
- Seeded random numbers; the source test for `Math.random`, `Date` and `performance.now`.
- No computer brains yet: players stand in shape.
- **Bars:** all existing tests pass unchanged; a full match of standing players runs, kicks off again after a scripted goal, changes ends at half-time and ends at full time at the right match minute; the same seed twice gives identical snapshots every step.

### Step 2. The team brain and players off the ball

- The formation slides and squeezes with the ball: pushes up in attack, drops in defence, shifts to the ball's side. Team length and width within the ranges in research section 10.
- Player states (hold position, support the ball, make a run, mark, press, cover), one at a time per player, through `SimInput` only.
- **Bars:** over 20 simulated minutes, team length and width stay inside the researched ranges; nobody leaves the pitch by more than the allowed margin; the nearest defender presses the ball carrier within a set time; the same seed gives the same match.

### Step 3. On the ball: passing, dribbling, shooting, tackling

- The carrier scores each option (pass to each teammate, dribble, shoot, clear) and takes the best; difficulty changes how many options he sees and how fast he decides, never speed or stamina.
- Passing: aim at a teammate (leading a moving one), power from distance; error from the passer's rating, body angle, power and pressure (PRD section 7). Shooting: aim at a corner; error from power, angle, weaker foot, sprinting and a close defender.
- Defending: close in and contain first; tackle only when the chance is good.
- Kicks go through the existing hold, release and contact delay.
- **Bars:** in a scripted test the carrier passes to the open teammate rather than the marked one; a pass to a standing teammate at 20 m arrives within reach at least 90 % of the time for a top-rated passer with no pressure, and less often under pressure; a shot from 11 m into an empty goal scores most of the time and a shot from 35 m rarely.

### Step 4. The goalkeeper

- Positions on the line between ball and goal centre, comes out for through balls, dives with a reaction time and reach from his ratings (research section 10), catches or parries, stays down about 1.5 s after a dive (PRD), then throws or kicks the ball out.
- **Bars:** in scripted shots, a central shot at moderate speed is saved most of the time, a hard shot into the corner is usually not; after a dive he is on the ground for 1.3 to 1.7 s; he never leaves his area to handle the ball.

### Step 5. Balance over 200 matches

- `npm run balance` (not part of `verify`, it takes minutes): 200 computer-against-computer matches at Normal difficulty with different seeds, default half length, and a table of goals, shots, shots on target, shots that score, passes and pass completion per match.
- Bars from PRD section 7 (balance targets): goals 2 to 4 per match, shots 14 to 22, on target 35 to 50 %, conversion 12 to 22 %. If the research shows a target is wrong, the orchestrator writes that in the queue with the source and asks before moving a bar; the bar is never moved silently.
- Tuning changes are recorded one by one in the queue: what changed, from what to what, and the effect.
- `verify` gets a fast version: 5 short matches, no crash, deterministic.
- **Bars:** 200 matches with no crash and no stuck state (the ball keeps moving or a restart happens within 10 s of play); the same seed gives the same match twice; the four balance numbers inside their targets.

### Step 6. A person plays one side

- Each human controls one player of his team. Control moves to a teammate when the ball is passed to him; when defending, to the player best placed to win the ball (the genre's normal switch). Pass assist: a human pass goes to the teammate best lined up with the stick, using the same pass maths as the computer.
- Keyboard and phone both work. One human against the computer; two humans either on opposite teams (two phones) or, later, together.
- **Bars:** a simulation test with scripted human input (as the keyboard would send it), against the computer at Easy, passes to a teammate, shoots and scores (fixed seed); control switches to the receiver of a pass and, when defending, to the best-placed player; the same seed and inputs give the same match. (The browser keyboard test is in step 7, where the match is drawn.)

### Step 7. Drawn and playable

- The host page offers "Match" (default) and "Practice". 22 bodies with two kits; the ball; a small score and clock in a corner (PRD: the match display is small and never covers the near side of the pitch); the camera follows the ball and keeps every human-controlled player on screen, not all 22.
- Movement guard: a test runs the Milestone 2 movement solver for all 22 players through one full computer match and asserts finite poses and the joint and slip bars (those inputs are outside the eight movement traces, and the joint margin is 24.9 of 25 degrees).
- The two-phone pairing walk-through runs in practice mode (`?mode=practice`, the current empty pitch); that one-line change to the test is logged in the queue.
- **Bars:** a headless browser test with the keyboard, against the computer at Easy, passes to a teammate, shoots and scores (fixed seed, scripted keys); `npm run verify` passes; screenshots of a match in progress from the match camera, opened and described by the orchestrator; the motion time for 22 players shown in the overlay; budgets still hold.

## What goes to Zaid

Park in `making-of/FOR-ZAID.md`: "Play a match and say how it feels", with what to try (pass, shoot, defend, switch player) and the balance numbers from step 5. Feel values (pass speed, shot power, how good the keeper is, how hard the computer presses) are listed as things he can ask to change.

## Not in this milestone

Throw-ins, goal kicks, corners, fouls, free kicks, penalties, offside, cards, substitutions, injury time (Milestone 4). Real team names and players (Milestone 7). Menus beyond Match and Practice.
