# Milestone 2: the player movement spike

Queue items Q2 (this plan) and Q3 (building it). Written 2026-12-12.

One footballer at final quality on an empty pitch: walk, jog, sprint, turn, stop, pass, shoot, celebrate, with the ball leaving the foot. Movement and body are built from scratch in code (PRD section 9). Nothing is downloaded. The numbers come from [../research.md](../research.md) section 9. Only rows marked "Checked" there are used for a test bar; everything else is a starting value tuned by eye.

## The shape of it

| Part | Where | Rule |
| --- | --- | --- |
| Movement solver | `src/motion/` (new) | Plain TypeScript. **No three.js, no browser APIs**, like `src/sim/`. Stepped at the fixed 60 Hz, deterministic: the same trace gives the same poses. This is what lets every bar below be measured in Vitest without a browser. |
| What drives it | the real `World` from `src/sim/` | The solver reads each player's position, heading and speed from the simulation every step and derives acceleration and turn rate from their history. It never changes the simulation. |
| The body | `src/render/character.ts` (new) | Builds the footballer mesh in code and copies the solver's pose onto a three.js skeleton. Nothing else. |
| Review page | `review.html` + `src/review/main.ts` (new, a third Vite page) | One player on an empty pitch, each action on a loop, buttons for action and speed, side and match camera. Must work under `BASE_PATH`, so it also works on the public test link. |
| Frame sheets | `tools/motion-sheets.mjs` (new) | Headless. Asks the review page for exact frames (see "Sheets" below) and saves one image per action and camera. |

The solver's output each step is a **pose**: the root (pelvis) position and rotation, and one local rotation per joint. Joints: pelvis, spine, chest, neck, head; per side: hip, knee, ankle, toe, shoulder, elbow, wrist. Bone lengths come from the player's height and build (step 7).

## Definitions the tests use

- **Planted foot:** a foot the solver marks as in contact. Its **slip** is how far the point that carries the weight moves along the ground (x and y only): the ankle (heel) from heel strike to heel-off, and the ball of the foot from heel strike to toe-off. Once the heel lifts, the ankle must rise and move round the ball of the foot, as a real foot does, so it is not measured then. (Changed 2026-12-12 in step 3: the first version measured the ankle until lift-off, which forced a flat-footed push-off and a crouched sprint.)
- **Moonwalking:** over each full stride (left touch-down to the next left touch-down), compare the distance between the two footprints with the distance the pelvis travelled. They must match within 5 percent. Measured at steady speed, after the first two strides. On a curve, compare the angle each sweeps around the turn centre instead of the distance: leaning into a turn puts the feet on a wider circle than the pelvis, which is correct, not sliding. (Added 2026-12-12 in step 3.)
- **Joint turn:** for every joint, the angle of the change in its *local* rotation between two consecutive 60 Hz steps. The root's yaw counts as a joint too. Bar: at most 25 degrees.
  - Note on the kick: 25 degrees a step is 1500 degrees per second per joint. The research gives peak knee extension of 860 to 1720 degrees per second, so a knee near the top of that range is just inside the bar. Hip and knee together, each under the bar, still put the foot at about 20 m/s, close to the measured 18.6 to 23 m/s (research 9.5). So the bar does not force a slow kick.
- **Kick contact point:** the centre of the striking surface. Instep shot: the top of the foot, half-way between ankle and toe. Side-foot pass: the inside of the foot, below the ankle. Bar: within 10 cm of the ball's centre at the step the simulation releases the ball.
- **Lean:** the angle between the line from the mid-ankles to the chest and the vertical.

## How the tests drive it

Steady straight runs pass too easily. The test traces come from the real simulation, driven by scripted stick input (`tests/motion/traces.ts`):

1. Stand, then walk, jog and sprint in a straight line (each held for 6 s).
2. Start from standing to full sprint.
3. Stop from full sprint.
4. Tight jog circles, both ways.
5. Stick reversal at full sprint (the 180 turn).
6. Walk to sprint to walk, smoothly and in jumps.
7. Pass and shot from standing, from a jog and from a sprint, both power extremes.
8. Pass and shot started at an awkward moment: mid-turn, and on the "wrong" foot.

Every bar is checked on every trace where it applies, not only the trace it was written for.

**The simulation's numbers are not changed to make the movement easier.** Its braking (`decel: 9` m/s²) is harder than the research says people can brake (5.7 to 6.3 m/s²), and its jog turn rate (14 rad/s) is very quick. The movement must survive them. Lean is capped so it never looks silly. The gap is written down for Zaid: if a stop looks too sudden, the fix is in the simulation, and that is his feel call.

## The kick timing (the one change to the simulation)

The foot cannot reach the ball if the ball leaves on the same step the button is let go. So:

- **The simulation owns the contact time.** New config values: `SIM.kick.contact.pass` and `SIM.kick.contact.shoot` (also `through`, `long`): the delay in seconds between letting go of the button and the ball leaving. Starting values 0.10 s for passes and 0.13 s for shots (6 and 8 steps). The movement conforms to these numbers; the simulation never waits for the drawing. This keeps it deterministic for the match work in Q4.
- **The backswing starts on press.** Holding a button already charges power, so the leg goes back while it charges. Only the down-swing is added after release. A short tap still gets a full down-swing inside the contact delay.
- **During the delay** the player keeps the ball in his carry. The carry eases it to the kick spot (in front of the kicking foot, beside the plant foot). Speed and turning are limited the way they already are at a kick.
- **If he loses the ball during the delay** (tackled, or the ball knocked loose), the kick is cancelled. The leg finishes its swing at the empty air.
- **Tests that change, and why:** in `tests/sim.test.ts`, "a pass and a shot take the ball away...", the three tests under `describe('kicks')` and the "stuck-ball kick" test step once after release and then read the ball's speed. They will step through the contact delay first. What they assert (speeds, directions, lockout) stays the same. A new test proves the delay, and the cancel on a tackle. The headless pairing test's walk-through should pass unchanged, because it waits for results rather than counting steps. If it does not, the change is logged in the queue.
- **For Zaid:** the delay is a feel change. It is in his list with the numbers, so he can ask for it shorter.

## Steps

Each step is built by a subagent with this file as its brief, then verified by the orchestrator (AUTOPILOT.md, "What counts as done"). Screenshots go in `making-of/stages/07-player-movement/shots/`, numbered, never overwritten. Step order puts something on screen early, because the look is the risk and there are only three critique rounds.

### Step 1. The skeleton on screen

- `src/motion/`: small vector and quaternion maths, the skeleton (joints, bone lengths from a height), forward kinematics (local rotations to world positions).
- Review page with a stick figure (lines and joint dots), the side camera and the match camera (the game's own: 22 m high, 36 m back, 35 degree field of view), and a hook for exact frames: `window.__review.set({ action, speed, frame })` draws exactly that step of the solver's output, independent of the real frame rate.
- `tools/motion-sheets.mjs`: renders a grid of frames for one action and camera into one image.
- **Bar:** tests: bone lengths hold under any rotation; forward kinematics of known poses gives known positions. Sheet: the stick figure in its rest pose, side and match camera, looked at by the orchestrator.

### Step 2. Walk, jog, sprint in a straight line

- Gait clock driven by distance: phase advances by distance moved / (2 × step length). Step rate = 0.31 v + 1.58 from 3.1 m/s up (research 9.1, Checked); step length = v / step rate, so the feet always add up to the speed. Walking about 1.94 steps a second at 1.31 m/s, about 60 percent ground time and no flight. A designed blend between 1.3 and 3.1 m/s (no source gives one).
- Contact time per foot = 0.78 v^-0.89 from 3.1 m/s up (Checked); flight is the rest of the step.
- Feet: each landing spot is predicted from the pelvis's position and velocity, then the foot is locked to the ground until lift-off. Swing foot on a smooth arc.
- Legs by two-bone IK (law of cosines), with a knee pole vector for a stable bend and a soft clamp so a leg never snaps straight (research 9.4, Checked).
- Pelvis: bob about 5 cm at a walk (tuned by eye when running), rotation about 20 degrees range, side tilt about 8 to 10 degrees range (Jung and Kang, Checked, rough).
- Arms swing against the legs: shoulder range about 30 degrees walking to about 45 at a jog, more at a sprint; elbow mostly straight walking, bent running (Checked and From search summary). Chest counter-rotates against the pelvis.
- **Bars (tests on traces 1 and 6):** planted-foot slip under 3 cm at walk, jog and sprint; moonwalking under 5 percent; no joint turn over 25 degrees; step rate within 5 percent of the fit at 4, 6 and 8 m/s. **Sheets:** walk, jog and sprint, 12 frames over one stride, side and match camera.

### Step 3. Starting, stopping, turning, standing

- Start: the first steps short and quick, the body leaning forward, rising upright at speed (research 9.1, 9.6).
- Stop: braking steps with the feet landing ahead of the body, the body lowering each step, up to about six steps from a full sprint; then a settle into the stand.
- Turn: lean into the turn by tan(angle) = sideways acceleration / 9.81, capped: at most 25 degrees averaged over a stride and 30 degrees at any step; the outside foot plants on a sharp turn; the 180 turn uses a braking step and a plant where the simulation's path allows one (its stick reversal at a sprint is an arc, not a stop).
- Lean into acceleration and braking the same way, capped.
- Stand: weight shifts slowly between the feet, small breathing, head follows the ball.
- **Bars (tests on traces 2 to 6):** slip, moonwalk and joint bars still hold, including across every change; the lean is towards the turn centre in a turn and forward when speeding up; within 1 s of standing still the lean is under 1 degree. **Sheets:** start, stop from sprint, jog circle, the 180 turn.

### Step 4. Pass and shot

- The simulation change in "The kick timing" above, with its tests.
- In the last steps before contact the stride is adjusted so the plant foot lands about 33 cm beside the ball and about 10 cm behind it (Scurr and Hall, Checked; the spread there is about 7 to 8 cm).
- The swing goes thigh, then shank, then foot (Kellis and Katis, Checked). Kicking knee about 24 degrees short of straight at impact, supporting knee bent (Checked). Pelvis turns into the kick. Arms out for balance, the arm opposite the kicking leg forward.
- Side-foot pass: hip turned out, the inside of the foot meets the ball, shorter swing. Instep shot: full backswing, toe pointed, follow-through high, a small hop for a hard shot.
- Strong foot: right by default; a player's data can say left (team files later).
- **Bars (tests on traces 7 and 8):** the contact point within 10 cm of the ball's centre at the release step, every case; the ball leaves from that spot; no joint over 25 degrees; plant foot slip under 3 cm. **Sheets:** pass and shot from a jog, 16 frames from backswing to follow-through, side and match camera.

### Step 5. The dribble touch meets the foot

- The simulation already pushes the held ball on a rhythm (`carryPhase` in `World.carry`). Today that rhythm runs on its own clock. It is moved onto the same gait clock as the feet (a shared pure function, so `src/sim/` still has no drawing code), so each push lands on a step of the strong foot.
- Zaid's rule from his first test stays fixed: the ball stays with the player. The carry distances (`gapWalk` and the rest) do not change.
- **Bars:** at the moment of each push, the pushing foot is within 15 cm of the ball's centre; every possession test in `tests/sim.test.ts` still passes unchanged. **Sheet:** a jog dribble, 12 frames.

### Step 6. Celebrate, and life between actions

- Two celebrations: the arms-wide run, and a jump with a fist pump. Made from a few key poses blended with the same joint bar.
- Between actions: the head turns to the ball; a short point to ask for the ball when standing.
- **Bars:** joint bar on both; the celebration run keeps the slip and moonwalk bars. **Sheets:** each celebration, side and match camera.

### Step 7. The body

- First, look up body segment lengths as shares of height at the source (Drillis and Contini 1966, via Winter or Plagenhoef; so far only the thigh, 0.245 of height, has been confirmed). Add the table to `docs/research.md` with its sources. Do not fill it from memory.
- One smooth skinned mesh generated in code, weighted to the skeleton, so no gaps show at the joints. Realistic proportions, clean cartoon face (eyes, brows, nose, mouth, hair, optional beard), kit in clean colour blocks: shirt, shorts, socks, boots, a number on the back. Colours and look come from data, as team files will later.
- Variety: height and build from data change bone lengths and the mesh, so 22 players never look or move as one.
- **Bars:** the mesh never pokes through itself in the sheets of steps 2 to 6 (checked by eye); it adds nothing downloaded. **Sheets:** every action again with the body, side and match camera, plus a close turnaround of the body at rest. Three rounds of critique and fixes by the orchestrator, each round's sheet kept.

### Step 8. Into the game, and the budgets

- The host page draws the new player instead of the cylinder figure. The power and stamina rings at the feet stay. The phone controller works exactly as before.
- **Speed bar:** a test updates the solver for 22 players for 600 steps after a warm-up and takes the median time per step: under 2 ms on the Mac.
- **Size bar:** the build puts `src/motion/` and `src/render/character.ts` in their own chunk, so their size can be read directly. Under 100 kB, minified. For reference, today's build (before this milestone): host 591,400 bytes, transport 95,210, pad 13,492.
- **Bars:** `npm run verify` passes, including the unchanged pairing walk-through; the review page works on the public test link (`node tools/check-test-link.mjs` plus a headless load of `review.html` there). **Screenshots:** the game page with the new player in play.

## Sheets

`tools/motion-sheets.mjs <folder>` starts its own server (port 5193, like `tools/shots.mjs`), opens the review page headless, and for each action and camera asks for exact frames with `window.__review.set(...)`, drawing them into one grid image. Headless rendering is slow, so frames are never taken by waiting on the clock. The orchestrator opens every sheet and writes what it sees in the stage notes.

## What goes to Zaid

When steps 1 to 8 pass, park in `making-of/FOR-ZAID.md`:

1. **Does the player look right?** Open the review page on the public test link. Try each action, at each speed, in both cameras. He is the only judge.
2. **Kick delay:** the ball leaves 0.10 s (pass) and 0.13 s (shot) after letting go. Does it feel late?
3. **Stopping:** the simulation brakes harder than a real player can. If the stop looks sudden, softening it is his call.

If the movement does not reach his bar, PRD section 14 applies: he is told plainly what the gap is and what would close it before anything else is built on it.

## After this milestone

- Add `src/motion/` to the structure in PRD section 11 and to the working rules in `CLAUDE.md` (no three.js inside it).
- Story folder: stage `07-player-movement`, with every sheet kept.
