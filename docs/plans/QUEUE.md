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

- Status: `todo`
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

## Q4. Milestone 3: the core match, as a simulation first

- Status: `todo`
- Needs: Q1. (It does **not** wait for Zaid's verdict on Q3. See "Calls made for Zaid" below.)
- What: 11 against 11 in `src/sim/`: formations, the team brain, the player brain, passing, shooting, a simple goalkeeper, goals, the clock. Drawn with the simple figures that exist now.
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
