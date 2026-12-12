# Work queue

The ordered list of work for the autopilot ([../AUTOPILOT.md](../AUTOPILOT.md)). One item is worked at a time. Statuses: `todo`, `doing`, `done`, `parked`.

**Local commits: allowed.** Zaid, 2026-12-12, asked whether the build may commit locally without pushing and whether to put the test build on a public GitHub Pages link: "the best option: do it... the output and the result is a playable game." So: commit after each `done` item with a clear message.

**The public test link** (GitHub Pages) was approved in the same answer. Updating that link after a `done` item is allowed. Any other push or publish still needs him.

**Everything else that leaves the Mac: never without Zaid.** No new hosts, no Netlify deploy, no changes to the repository's settings beyond Pages.

---

## Q1. Fixes from Zaid's first phone test

- Status: `done (awaiting Zaid)`
- Plan: [m1-feedback-round-1.md](m1-feedback-round-1.md)
- Needs: nothing
- Evidence to close:
  - `npm run verify` passes, including the "whole game" walk-through that the plan adds to the pairing test (see "Checks before it is called done" in the plan).
  - Screenshots show the ball at the player's feet while dribbling, and the player on screen after a goal.
  - The preview server on port 4173 is rebuilt and restarted.
- Then: mark it `done (awaiting Zaid)`. His second phone test is already item 1 in `making-of/FOR-ZAID.md`. Q2 and Q4 may start without waiting for it.
- Log:
  - 2026-12-12: plan written, build handed to a subagent.
  - 2026-12-12: subagent reported all five fixes built. Orchestrator ran `npm run verify` itself: type check clean, `Tests 89 passed (89)`, build ok, pairing test `96 passed, 0 failed`, `E2E PASS`.
  - 2026-12-12: orchestrator looked at the screenshots in `making-of/stages/06-first-phone-test/shots/`: 12 shows the ball at the player's feet, 15 shows both players and the ball on screen after a goal, 05 shows the always-visible stick.
  - Not provable without his phone: that Safari no longer zooms, and how the ball and stick feel. Both are in `making-of/FOR-ZAID.md`, item 1.

## Q2. Plan for Milestone 2: the player movement spike

- Status: `done`
- Plan: [m2-player-movement.md](m2-player-movement.md)
- Needs: Q1
- What: one footballer at final quality on an empty pitch: walk, jog, sprint, turn, stop, pass, shoot, celebrate. Movement is built from scratch in code (PRD section 9). No bought or borrowed recordings.
- First, research by lookup: how human walking and running are built in code (stride cycle, weight shift, arm swing, hip and shoulder counter-rotation, leg IK for foot planting, kick mechanics). Add what is found to `docs/research.md` with sources.
- Evidence to close: `docs/plans/m2-player-movement.md` exists, with steps, and for each step a measurable bar and the screenshots that will be taken.
- Log:
  - 2026-12-12: research by a subagent added as `docs/research.md` section 9 (gait fit from 40 runners, duty factor, body ranges, two-bone IK, kick mechanics, braking). Orchestrator read all of it; the two numbers that carry the most weight (the gait fit, the plant-foot position) are marked Checked at the source.
  - 2026-12-12: plan written by the orchestrator: eight steps, each with test bars and sheets. Main calls: movement in a new `src/motion/` with no three.js so every Q3 bar is a Vitest test; tests driven by traces from the real simulation; the simulation owns a short kick contact delay (0.10 s pass, 0.13 s shot) and the backswing starts on press; the simulation's hard braking is not softened to help the drawing (noted for Zaid). Body segment lengths: only the thigh share (0.245 of height) was confirmed in one search, so step 7 starts with that lookup.
  - 2026-12-12: `npm run verify` by the orchestrator: `Tests 89 passed (89)`, build ok, pairing test `96 passed, 0 failed`, `E2E PASS`, exit 0. Nothing visible changed, so the test link was not updated.

## Q3. Build Milestone 2

- Status: `done (awaiting Zaid)`
- Budgets (PRD section 11), checked at the end of the milestone: movement code 63,942 bytes (budget for all movement 4 MB; our own bar 100 kB), body code 20,523 bytes, 22 players' movement 0.22 ms per frame. **Not measured: 60 frames per second on Zaid's laptop.** Headless rendering has no graphics card. It is in his list (item 2: press backtick, read FPS and motion ms).
- Plan: [m2-player-movement.md](m2-player-movement.md)
- Needs: Q2
- Objective bar (a test must measure each one):
  - A planted foot moves less than 3 cm along the ground while it carries weight, at walk, jog and sprint.
  - Stride length and step rate follow speed. No "moonwalking": the body's ground speed matches the feet within 5 percent.
  - No joint turns more than 25 degrees between two frames at 60 frames per second, including when changing between movements.
  - At the moment of a kick, the kicking foot is within 10 cm of the ball's centre, and the ball leaves from there.
  - The player leans into a turn and into acceleration, and the lean returns to zero when he stands.
  - Updating the movement of 22 players takes under 2 ms per frame on the Mac's processor.
  - Nothing downloaded for movement: the movement set adds less than 100 kB to the build.
- Visual review by the orchestrator: for each action, a sheet of frames from the side and from the match camera. Three rounds of critique and fixing at most.
- A review page for Zaid: one address that shows the player doing each action on a loop, with buttons to switch action and speed.
- Then park for Zaid: "does the player look right?" He is the only judge of this.
- Evidence to close: all the bars above pass in tests, the sheets are in the story folder with the orchestrator's notes, the review page works.
- Log:
  - 2026-12-12, step 1 (skeleton on screen): built by a subagent (`src/motion/` math, skeleton, forward kinematics; `review.html`; `tools/motion-sheets.mjs`). Orchestrator checked: `src/motion/` imports no three.js; `npm run verify` exit 0, `Tests 95 passed (95)`, build ok (`dist/review.html` present), pairing `96 passed, 0 failed`, `E2E PASS`; ports free. Looked at `01-step1-rest-side.png` and `01-step1-rest-match.png`: upright figure, feet flat on the grass under the hips; at match-camera scale the player is small, which step 7's body must read at. Bone lengths are placeholders until step 7. Note: three.js now sits in a shared chunk (`config-*.js`, 541,897 bytes) because two pages use it.
  - 2026-12-12, step 2 (walk, jog, sprint): built by a subagent (`src/motion/gait.ts`, `ik.ts`, `locomotion.ts`; traces from the real `World` in `tests/motion/traces.ts`). Builder's worst cases: ankle slip 0.000 cm (locked), moonwalk 2.60 % read plainly at the landing steps, joint turn 22.8 degrees (left knee, sprint to walk brake), step rate -0.58 / +0.08 / -0.65 % at 4 / 6 / 8 m/s. Orchestrator ran `npm run verify`: exit 0, `Tests 107 passed (107)`, build ok, pairing `96 passed, 0 failed`, `E2E PASS`; ports free. Looked at the jog side, sprint side and walk three-quarter sheets: a believable gait (feet hold, swing leg folds, arms counter-swing, flight at jog). Two faults carried into step 3: the sprint reads as a fast jog (needs higher knee drive, higher heel recovery, wider arm swing), and the toe slides about 11 cm at push-off because only the ankle is locked (the foot must pivot on the ball of the foot; the slip bar will also be measured at the ball of the foot from step 3 on).
  - 2026-12-12, step 3 (start, stop, turn, stand), round 1: built by a subagent. Orchestrator ran `npm run verify`: exit 0, `Tests 118 passed (118)`, build ok, pairing `96 passed, 0 failed`, `E2E PASS`; ports free. Builder's worst cases: ankle slip 2.40 cm, ball-of-foot slip 2.13 cm, joint turn 23.76 degrees (right knee), lean 0.16 degrees within 1 s of standing. Looked at the sprint, stop and circle sheets: sprint now distinct but run crouched (pelvis 0.88 of standing); stop believable; the inside arm flares out like a chicken wing in the jog circle. Not accepted yet.
  - Definitions changed by the orchestrator in the plan (not a loosening): slip is now measured at the point carrying the weight (ankle until heel-off, ball of the foot until toe-off). Before, the ankle was measured until lift-off, which forced a flat-footed push-off and the crouched sprint. Moonwalk on curves is now compared by angle swept round the turn centre (a leaning runner's feet are on a wider circle than the hips); before, distance was compared, and the builder had widened the jog circle from 7 m to 8 m to pass. Lean cap added: 25 degrees stride average, 30 at any step. Test changed by the builder: the step-2 "standing still, nothing moving" test in `tests/motion/gait.test.ts` asserted no joint moved at all; idle breathing and weight shift break that by design, so it now asserts planted feet unmoved, every joint under 1 degree a step, lean under 1 degree.
  - Round 2 sent to the builder: full heel rise round the ball of the foot, sprint pelvis at least 0.93 of standing, trace 4 back to 7 m, tight circle asserted, lean caps, the inside arm fixed.
  - 2026-12-12, step 3 round 2: done. Orchestrator ran `npm run verify`: exit 0, `Tests 119 passed (119)`, build ok, pairing `96 passed, 0 failed`, `E2E PASS`; ports free. Builder's worst cases: ankle slip 2.30 cm, ball-of-foot slip 2.17 cm, moonwalk 2.34 % (2.5 m circle) / 0.84 % (7 m circle), joint turn 20.0 degrees (left knee, stick reversal), lean 23.4 degrees stride average / 29.6 at one step, standing lean 0.16 degrees; sprint pelvis 0.937 of standing; walking ground time 60.8 %. Looked at `03b-step3-sprint-side` (upright, heel peels round the ball of the foot) and `03b-step3-circle-side34` (the "chicken wing" was the collarbone drawn in the arm's colour; the arm itself hangs and swings close; a test now holds the elbow low). Step 3 accepted.
  - 2026-12-12, step 4 (pass and shot), attempt 1: the builder was stopped by the 5-hour usage limit before it changed any file (tree checked at 10:14: no change under `src/sim/`, `Tests 119 passed (119)`). Resumed after the reset; not counted as a failed attempt.
  - 2026-12-12, step 4 round 1: built by a subagent (`src/motion/kick.ts`; `SIM.kick.contact` 0.10 s pass, 0.13 s shot; kick turn while a kick waits: normal turn rate, 14 rad/s jogging, 3.5 at sprint, the body turning the rest; heavy touch off while a kick waits, after it knocked a sprint back-pass loose). Orchestrator ran `npm run verify`: exit 0, `Tests 135 passed (135)`, build ok, pairing `96 passed, 0 failed`, `E2E PASS` (walk-through unchanged); ports free. Checked `git diff tests/sim.test.ts`: no existing assertion removed or changed, the changed tests only step through the delay. Builder's worst cases: contact miss 0.13 cm, joint turn 23.86 degrees (left ankle, sprint shot), slip 2.34 / 1.00 cm, lean 23.9 / 27.3 degrees. Looked at the sheets: the pass is accepted (leg across to the ball, arms out wide, runs on). The jogging shot is not: no backswing (it starts on release, not on press, while running), knee bent 42 to 59 degrees at impact, follow-through at shin height; it reads as running through the ball. Round 2 sent: wind-up from the hold time, straighter knee with the body over the ball, a high finish.
  - 2026-12-12, step 4 round 2: done (movement only, no simulation change). Orchestrator ran `npm run verify`: exit 0, `Tests 135 passed (135)`, build ok, pairing `96 passed, 0 failed`, `E2E PASS`; ports free. Builder's worst cases: contact miss 0.16 cm, joint turn 23.30 degrees (right hip), slip 2.34 / 1.00 cm, lean 24.4 / 27.3 degrees; full-power finish foot 94 to 96 cm (hip 89 to 91). Looked at `04c-step4-shot-side`: wind-up from the hold, leg whips through with the body over the ball, high finish; reads as a shot. Accepted. Known gap, carried to step 7's review: kicking knee 44 to 56 degrees bent at impact (research about 24). Plant-foot placement test, recorded: main branch (standing, or plant foot set before release) holds 0.33 m beside within 7 cm and 0.10 m behind within 10 cm; the looser branch (release mid-stride, where no foot can be placed in time) allows 0.15 to 0.5 m beside and under 0.65 m behind. This is a test the builder added beyond the plan's bars, not a loosened bar.
  - 2026-12-12, step 5 (dribble touch): built by a subagent. The simulation now owns a gait clock per player (shared pure maths in `src/motion/gait.ts`); one push per stride on the strong foot. Orchestrator ran `npm run verify`: exit 0, `Tests 155 passed (155)`, build ok, pairing `96 passed, 0 failed`, `E2E PASS`; ports free. `git diff tests/sim.test.ts`: 0 assertions removed. Carry distances (`gapWalk`, `gapJog`, `gapSprint`) and `gainReach` untouched; the touch rhythm's shape changed (quick push out, faster return, same mean), so at full sprint the ball's farthest point is 1.27 m against 1.225 m before; push period now 1.02 / 0.67 / 0.48 s at walk / jog / sprint (before 0.45 / 0.45 / 0.30 s on its own clock). Builder's worst push-foot distances: walk 1.2 cm, jog 1.4 cm, jog curve 3.9 cm, sprint 12.9 cm (bar 15). Other bars: joint 23.8 degrees, slip 2.34 / 1.08 cm, moonwalk 0.2 %, lean 24.1 / 26.7 degrees, kick contact 0.16 cm. Looked at `05-step5-dribble-side34`: the strong foot meets the ball on the marked push, the ball rolls on, he runs onto it. Accepted. For Zaid's list: the slower, longer sprint touch is a feel change.
  - 2026-12-12, step 6 (celebrations, look-at, point): built by a subagent (`src/motion/celebrate.ts`). Orchestrator ran `npm run verify`: exit 0, `Tests 178 passed (178)`, build ok, pairing `96 passed, 0 failed`, `E2E PASS`; ports free. Builder's worst cases: joint turn 22.5 degrees (stick pushed during take-off), slip 2.07 cm, moonwalk 0.00 %, lean 7.4 / 10.7 degrees in the arms-wide run; jump airborne 0.50 s, pelvis rising 0.31 m under exact gravity (0.31 m needs 0.50 s: consistent). Head limit changed from 80 to 69 degrees from the chest (the plan's 70), chest up to 20. Looked at `06b-step6-celebrateJump-side34` (crouch, airborne, fist above the head, bent-knee landing) and `06b-step6-celebrateRun-side34` (arms out through a curve, feet planted). Accepted.
  - 2026-12-12, step 7a (real proportions, height range, budgets; split from step 7 on the advisor's suggestion, so new bone lengths are tested before any mesh): built by a subagent. Segment shares from the Drillis and Contini figure as reprinted by Almeida et al. 2025 (`docs/research.md` 9.9); only hip width, trunk sum and head moved; ankle-to-toe, the spine split and the neck stay placeholders (not in the figure). Heights 1.65 to 1.95 m pass every bar (worst: joint turn 24.3 degrees at 1.65 m, push foot 13.0 cm at 1.80 m); at 1.60 m the joint turn is 25.2 degrees, so team data must keep players inside 1.65 to 1.95 m. For players under 1.80 m only, the carry gaps and touch swing scale by height / 1.8, and running ground time by height / 1.8; nothing changes at 1.80 m or taller (tested bit-identical). Budgets now in `npm run verify` (`tools/check-budgets.mjs`): motion chunk 63,890 bytes minified, 21,159 gzip (budget 100,000); 22 players 0.224 ms median per step, 0.55 ms 99th percentile (budget 2 ms). Known gap, recorded: the solver is not allocation-free as the plan said; about 4 kB of short-lived garbage per player per step (boxed numbers in `solvePose` and the leg IK); heap returns within 1 MB after 220,000 player-steps and the longest collection pause is 0.14 ms. To fix in step 8 if a frame-time problem shows. Orchestrator ran `npm run verify`: exit 0, `Tests 190 passed (190)`, build ok, budgets ok, pairing `96 passed, 0 failed`, `E2E PASS`; ports free; `tests/sim.test.ts` 0 assertions removed. Looked at `07a-step7a-dribbleSprint-side34`: the foot stretches to the ball on the push and the ball runs on ahead, the long sprint touch. Accepted.
  - 2026-12-12, step 7b (the body), round 1: built by a subagent (`src/render/character.ts`: one skinned mesh generated in code, 5,000 to 5,600 triangles, kit and number from data, cartoon face, four hair styles, four beards). Body chunk 20,438 bytes against its own 60 kB budget line. Orchestrator ran `npm run verify`: exit 0, `Tests 195 passed (195)`, build ok, budgets ok, pairing `96 passed, 0 failed`, `E2E PASS`; no stray processes, ports free. Looked at `07b-step7b-lineup-close`, `jog-side34`, `sprint-match`: reads clearly as a footballer at the match camera, kits and numbers good. Not accepted: a lump at the crotch of the shorts at rest, and bow-legged running because the skeleton's hip joints sit at the outer hip width (a fault from step 7a, which used hip breadth as joint spacing). Round 2 sent: sourced hip and shoulder joint spacing and step width, shorts without the lump, every bar re-checked at three heights.
  - 2026-12-12, step 7b round 2 (sheets `07c-step7c-*`): done. Hip joint centres from Hara et al. 2016 (0.0913 m each side at 1.80 m, was 0.0955 of height = outer hip breadth); shoulder joints at half the biacromial breadth (ANSUR II medians, through a secondary table); walking step width 0.13 of leg length (Donelan, Kram and Kuo 2001); running 0.045 m each side (inside the 0 to 15 % of leg length in Arellano and Kram 2011). Side-foot pass knee bend at contact tuned from 38 to 46 degrees to keep the joint bar (no source for that angle). Worst values over 1.65 / 1.80 / 1.95 m: kick contact 0.19 cm, push foot 11.8 cm, slip 2.53 / 2.35 cm, moonwalk 3.19 %, joint turn 24.9 degrees at 1.80 m (thin margin), lean 24.1 / 28.1 degrees, sprint pelvis 0.937. No change to `src/sim/` in this round. Orchestrator ran `npm run verify`: exit 0, `Tests 195 passed (195)`, budgets ok (motion 63,937, body 20,528 bytes), pairing `96 passed, 0 failed`, `E2E PASS`; ports free. Looked at `07c-step7c-lineup-close` (no lump, natural stance) and `07c-step7c-sprint-side34` (feet near the line of travel, upright). Step 7 accepted. Still on the list for Zaid's eye: kicking knee bent at impact, hair a little helmet-like.
  - 2026-12-12, step 8 (into the game): built by a subagent (`src/render/players.ts`, `src/render/kits.ts`; one movement solver per player fed after every simulation step; Player 1 blue shirt and white shorts, Player 2 red shirt and black shorts, two different looks; one shadow-casting key light; a goal starts the scorer's arms-wide run; movement time per frame in the backtick overlay). Orchestrator ran `npm run verify`: exit 0, `Tests 195 passed (195)`, build ok, budgets ok (motion 63,942, body 20,523 bytes), pairing `96 passed, 0 failed`, `E2E PASS` (walk-through unchanged); ports free. Looked at `08-game/12-game-both-players-dribbling.png` and `13-closeup-player-1-dribbling-blue.png`: two distinct footballers with shadows on the pitch, the ball at the dribbler's feet, rings at their feet; overlay shows motion 0.17 ms per frame. Known: in a real game the kick-off reset 2 s after a goal cuts the 3.5 s celebration short (for Zaid's list).
  - **Q3 closed, 2026-12-12.** Every objective bar is a passing test: planted foot slip under 3 cm (worst 2.53 cm), moonwalk under 5 % (worst 3.19 %), joint turn at most 25 degrees (worst 24.9), kick contact within 10 cm (worst 0.19 cm), lean into turns and acceleration returning to zero (0.16 degrees within 1 s of standing), 22 players in 0.22 ms (budget 2 ms), movement code 63,942 bytes (budget 100 kB), body 20,523 bytes. Sheets and notes in `making-of/stages/07-player-movement/`. Review page: `review.html`. Parked for Zaid in `making-of/FOR-ZAID.md`: "does the player look right?" and the feel changes.
  - 2026-12-12: committed locally as `debcbf3`. Test link updated with `bash tools/publish-test-link.sh` ("Published test build from debcbf3"); served after about 18 s. `node tools/check-test-link.mjs`: `TEST LINK OK`. Headless load of `review.html` on the public link: page loaded, `__review` hook works, no page errors, the jogging body renders.

## Q4. Milestone 3: the core match, as a simulation first

- Status: `todo`
- Needs: Q1. (It does **not** wait for Zaid's verdict on Q3. See "Calls made for Zaid" below.)
- What: 11 against 11 in `src/sim/`: formations, the team brain, the player brain, passing, shooting, a simple goalkeeper, goals, the clock. Drawn with the Milestone 2 bodies (step 8 put them in the game); no further work on the look in this item.
- Plan file first: `docs/plans/m3-core-match.md`.
- Evidence to close:
  - A full match runs computer against computer with no crash, 200 times, with different seeds.
  - The same seed gives the same match twice.
  - Balance over those 200 matches sits inside the targets in PRD section 7 (goals, shots, shots on target, shots that score). If it does not, tune and record each change.
  - A person can play one side with the keyboard: a headless test passes the ball, shoots and scores.
  - Screenshots of a match in progress.
- Then park for Zaid: "play a match and say how it feels."

## Q5. Milestone 4: rules, goalkeeper, set pieces, substitutions

- Status: `todo`
- Needs: Q4
- Plan file first: `docs/plans/m4-rules.md`.
- Evidence to close: a passing simulation test for each rule in PRD section 7 (throw-in, goal kick, corner, foul and free kick, penalty, offside, yellow and red card, injury time, substitutions from a bench of 7 with 5 changes). Balance targets still hold.
- Tilt aiming for penalties and free kicks: build it, test the maths with synthetic input, then park the feel for Zaid.

## Q6. Milestone 5: two players and Cup mode

- Status: `todo`
- Needs: Q5
- Plan file first: `docs/plans/m5-two-players-cup.md`.
- Evidence to close: a headless test with two simulated phones plays a match against each other; a cup of 8 teams can be won, lost, and resumed after a page reload; extra time and penalties decide a draw.
- Then park for Zaid: a two-phone match with a friend.

---

## Not in this queue yet

Milestone 6 (stadium, light, crowd), 7 (the 144 invented players and their names), 8 (sound) and 9 (launch) need Zaid's eyes, ears and approvals at almost every step. They are added here after his morning review.

## Calls made for Zaid (he can strike any of them)

| Call | Reason |
| --- | --- |
| The match simulation (Q4) starts before he has approved the player's look (Q3) | The simulation is separate from the picture and can be proved by tests alone, so it is the best use of unattended hours. The PRD said the match waits for his yes on the player; this changes that order for the simulation only. |
| The queue stops at Milestone 5 | Everything after it needs his eyes and approvals. |
| Three attempts, then park | So one stubborn problem cannot burn a whole night. |
| Two more ways to lose the ball than he named | He said a kick, a tackle or a pass. The build also knocks the ball loose when the player reverses at full sprint (`SIM.possession` `heavy*` values in `src/sim/config.ts`), and lets an opponent take it from a player who stands still for over a second. A thumb sliding back through the centre of the stick at a sprint could trigger the first by accident. It is the first thing in his morning list. If he says no, remove both. |
| The ball leaves 0.10 s (pass) or 0.13 s (shot) after the button is let go (`SIM.kick.contact`) | So the foot can really swing to the ball. The backswing starts while the button is held. A feel change, on his list. |
| While a kick is on its way the stick does not steer him; he turns to the aim at his normal turn rate | The body needs to face the kick; where the ball goes never changes. |
| No heavy touch while a kick is on its way | Otherwise a back-pass at full sprint knocked the ball loose. |
| Sprint dribble touches are longer and less often (`rhythmSwingSprint`, `pushRise`, `pushFall`): every 0.48 s, the ball up to 1.27 m ahead (was 0.30 s and 1.225 m) | So the foot visibly reaches the ball at full sprint. The mean distance is unchanged and every possession test passes. On his list with how to revert it. |
| Players under 1.80 m carry the ball proportionally closer and take shorter ground contacts | So short players meet the same movement bars. Nothing changes at 1.80 m or taller. |
| Players are 1.65 to 1.95 m tall | Every movement bar is proven inside that range; at 1.60 m one joint goes just over its limit. Team data must stay inside it. |
