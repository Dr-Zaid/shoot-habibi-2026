# Round 7, Claude's list: play, controls, connection, language, sound

Zaid's notes of 2026-12-13 after playing the Q7 build against the computer and against his brother. Codex works on movement and the look at the same time ([codex-m7.md](codex-m7.md)); who owns which files is in [SYNC.md](SYNC.md). Read [../../CLAUDE.md](../../CLAUDE.md) in full before changing anything.

Six builders, A to F, run in parallel, each in its own worktree. Each touches only the files its section names (plus new files and tests of its own). Where two sections must touch the same file, keep the change narrow so the merge is easy.

## Rules for every builder

- Simulation rules hold: `src/sim/` has no three.js, no browser APIs, no `Math.random`, `Date` or `performance.now`. Computer players act only through `SimInput`.
- Feel is judged by Zaid's hand on his iPhone; tests prove the mechanics, not the feel. **Never loosen a test or tune a number just to make a check pass: fix the cause or test more cases.**
- Do not trim realism to make the work easier. Ask first (write it in your report).
- New tests in `tests/`. `npm run verify:fast` must pass. After any change in `src/sim/`, run `npm run balance` and report the table against the PRD targets.
- Visible changes: headless screenshots with your own port (`SHOTS_PORT=<yours> node tools/shots.mjs <folder under the scratchpad>`), looked at. Never a visible browser window. Do not run the browser pairing tests (`npm run test:e2e`, `tests/e2e/*`): the orchestrator runs them after merging.
- Ports: A 5203, B 5213, C 5223, D 5233, E 5243, F 5253.
- Commit on your branch with clear messages (local commits are allowed). Never push, never merge into `main`.
- Report: what changed (files), the evidence for each bar (test names, numbers, screenshot paths), what you could not do and why.

## A. The computer defends and helps (`src/sim/ai/**`, `src/sim/body.ts`, the speed lines of `src/sim/world.ts`, `tools/defend-lib.ts`)

Measured on 2026-12-13 (20 sprints from halfway straight at goal, middle and wing, Normal and Hard): against the computer alone the sprinter is stopped about 9 times in 10, but **when a person is also on the defending side (two people, one each side), the sprinter reaches the box 20 times out of 20**, whether that person chases or stands still. The computer teammates of a defending person stop going for the ball (look at `personPresses` in `defend.ts`, `personOn` and `eligible` in `team.ts`, and the auto-switch in `src/sim/human.ts`).

1. **Fix the two-person hole.** A person's computer teammates press, cover and tackle as they do with no person, unless the person's own man is really engaging (near and closing). A person who is idle or beaten never stops the team defending.
2. **The ball costs speed.** Today a man with the ball sprints exactly as fast as one without it (8.5 m/s at pace 75), so a beaten defender can never catch up. Running with the ball, top speed is a share of his own top speed set by his dribbling rating (about 0.86 at a low rating to 0.95 at a high one, 0.90 in the middle; put the numbers in `body.ts` with the source of the idea in a comment: dribbling sprints are measurably slower than free sprints). Close control and jog unchanged.
3. **Recovery and stepping out.** A beaten defender turns and chases back goal side; the back line drops when a runner comes at it with space behind; the nearest centre-back or full-back steps out to meet a runner in his zone while a teammate covers behind him. Difficulty changes timing and decisions only, never speed or reach.
4. **Teammates help in attack.** When a person (or the computer) runs with the ball, teammates make runs: one into space ahead and beyond the last defender (onside), a wide man overlapping, one showing for a short pass. Measure it: the number of teammates offering a clear pass lane during a sprint.
5. **Bars** (new permanent tests, using `tools/defend-lib.ts` with the two-person case added):
   - A sprint from halfway, middle and wing, a person defending (idle and chasing) or not: on Normal the sprinter reaches the box with the ball in fewer than 1 in 4 trials; fewer on Hard and Legend; more on Easy. Report the full table for every level.
   - The existing defending tests still pass unchanged (`defend.test.ts`, `still-carrier.test.ts`).
   - During a person's sprint through midfield, at least two teammates offer a clear pass lane on average.
   - `npm run balance`: goals, shots and fouls per match inside the PRD targets.

## B. Switching, the keeper's distribution and a real kick-off (`src/sim/human.ts`, `src/sim/match.ts`, `src/sim/rules/**`, the keeper's ball-holding part of `src/sim/ai/ball.ts` and `src/sim/ai/keeper.ts`)

Zaid: "when the opponent has the ball I have to switch every time, and I can't switch in the right direction: the switch always goes to the nearest player to the ball. On a long ball too, it switches to the nearest player." And: "the goalkeeper should not throw it from his arm, but pass it or kick it." And: "the kick-off is very bad: the game is starting from the middle. I need the real kick-off."

1. **Switch by direction.** Switch pressed with the stick held: control goes to the teammate in that direction (a cone around the stick, the nearest in it). Stick at rest: today's best-placed man. Pressed again quickly: the next man in that direction.
2. **Switch to the receiver.** When the person's team passes (any kind: pass, through, long, cross, the keeper's distribution), control goes to the **intended receiver** as the ball is struck, not to whoever is nearest the ball on its way. A long ball: the man it was aimed at. The automatic receive switch must not take him away again before the ball arrives, unless the pass is clearly intercepted.
3. **The keeper never throws by hand.** With the ball in his hands (a catch) he either rolls it down to his feet and passes it along the ground, or drops it and kicks it long. A person's keeper: Pass = the ground pass to the teammate the stick points at, Long = the long kick, Through = a driven low kick. The computer's keeper chooses the same way (short when a defender is free, long under pressure). Goal kicks: a placed kick by the keeper, short or long. Control switches to the receiver (bar 2). Ask Codex for the animations through SYNC.md (already requested); use the existing kick motion meanwhile.
4. **A real kick-off.** Look first at how a kick-off plays now (screenshots at the start, after a goal and at half time) and write what is wrong. The real one: after a goal the players walk or jog back to their own halves (no jump to their places), the scorers' celebration ends first; every player in his own half, the opponents outside the centre circle; two of the kicking team at the ball; the referee's whistle; the taker plays the ball (it may go backwards); nobody else may enter the circle until it is touched. A person kicks off when he presses (as now); the computer passes to a teammate, not straight forward into nobody. Match start and the second half: the teams already in position, the whistle, the kick.
5. **Bars**: tests for each of the above (a directional switch picks the man in the cone; control is on the receiver within one step of a long pass; a keeper in a whole match never releases the ball by hand except when a person throws in from the touchline; after a goal no player moves faster than a sprint on his way back and all are in their halves before the whistle). `npm run balance` inside the PRD targets.

## C. Phone, connection, controllers, full screen (`src/pad/**` except the Shoot button gesture, `src/net/**`, `src/input/**` except the keyboard shot keys, `src/host/main.ts`, `src/host/keep.ts`, `pad/index.html`, `index.html`, new files under `public/`)

Zaid: full screen for the game and for the pad; "each time, should I scan and open a new tab? I want something much easier"; "if I select another network, a lot of times there is an error until I select the same network"; "any controller: PS5, PS4, Xbox, Bluetooth or USB. I would like to use it and play directly."

1. **Full screen on the computer.** A full screen button on the main menu and the pause menu, and the F key (free: the keyboard uses WASD, arrows, J K U I C and Shift). The Fullscreen API on the host page; Esc leaves (the browser's own). Remembered within the session.
2. **The pad as a Home Screen app.** iPhone Safari has no fullscreen API for pages (`docs/research.md`): the only full screen is "Add to Home Screen". Make that work well: a web manifest (`display: standalone`, name "Shoot Habibi Pad", start at `pad/`), icons made in code, `apple-touch-icon`, the status bar hidden, landscape. On Android Chrome: a real full screen button on the pad (Fullscreen API). In Safari (not standalone) a small, dismissable tip: "For full screen: Share > Add to Home Screen".
3. **No scanning every time.** The phone remembers the last room code (localStorage). Opened from the Home Screen or the bookmark, it joins that room straight away; if the room is gone it asks for the code (typing it, a short code) or a scan. The computer keeps the same room code on the same browser across reloads and new games (look at `keepRoom` and `src/host/keep.ts`: extend it), so the phone app reconnects with one tap and no new tab.
4. **Different networks.** Find out exactly why pairing fails when the phone and the computer are on different networks (the link is WebRTC through PeerJS with only public STUN, no TURN relay: likely the carrier's NAT blocks the direct path). Write the finding in `docs/research.md`. Do **not** add a relay that needs an account or a key: only Zaid creates accounts. Make the phone's error say it in plain words with the fix ("Put the phone on the same Wi-Fi as the computer, then try again") and keep it retrying.
5. **Game controllers.** The Gamepad API on the host page: any controller with the standard mapping (PS4, PS5, Xbox, most others), USB or Bluetooth, plugged in at any time. A controller is a player like a phone: up to two players in total, phones and controllers mixed. It drives the menus (stick or d-pad to move, Cross/A = OK, Circle/B = Back, Options/Menu = pause) and the match: left stick = move, Cross/A = pass, Square/X = shoot, Triangle/Y = through and switch, Circle/B = long, R2/RT = sprint (analogue), L2/LT = close control, R1/RB + shoot = finesse, L1/LB + shoot = chip (bits from section F), right stick = aim at penalties and free kicks (in place of the phone's tilt). Shown in Help. A controller joining or leaving is shown on screen.
6. **Bars**: unit tests for the gamepad mapping (a fake `Gamepad` object), the remembered code, the manifest file; headless screenshots of the full screen button, the pad tip and Help's controller page.

## D. Arabic, menu sounds, the ball's volume (`src/ui/**`, `src/audio/**`, the pad's texts, `src/ui/menu/fonts/`)

1. **Arabic.** Every word of the menus, the match display, Help and the pad in Arabic, with a language choice in Options (English, العربية), remembered; first visit follows the browser's language. Arabic is right to left (`dir="rtl"`, the styles already use logical sides: check every screen). The two fonts need their Arabic letters (`src/ui/menu/fonts/LICENCE.md` says how: same sources). The phone pad shows the host's language (send it over the existing host-to-phone messages, or follow the phone's own language if that is much simpler: say which). Team and player names stay as they are. Simple Iraqi-friendly Arabic, short labels, no em dashes.
2. **Menu sounds.** A soft move sound on every focus change (arrows, d-pad, keyboard), an OK sound on select, a Back sound on back, from the menu's own synthesised sounds in `src/audio/` (no downloaded files unless licensed as CLAUDE.md requires). Respect the volume settings.
3. **The ball is too loud.** Zaid: "decrease the volume a little bit, not the sound". Lower every ball contact (kicks, passes, touches, bounces) by about 6 dB, the sound itself unchanged.
4. **Bars**: a test that every English text key has an Arabic one; headless screenshots of every menu screen and the match display in Arabic, looked at for broken right-to-left layout and missing letters; a test that the ball's gains fell by the stated amount.

## E. The referee and his assistants (`src/render/referee.ts`, new; the smallest possible hook in the scene, agreed in SYNC.md)

Zaid: "I can't see the referee. It should exist, like any real game, with a different colour. That is the most important thing, and he will not interrupt the game."

1. A referee on the pitch, drawn with the existing body (`src/render/human/`, `character.ts`) in an original kit in a colour no team wears (check every team's kits in `src/data/teams/`), and two assistant referees, one on each touchline, each in the half on their right, each with a flag.
2. **He never touches play.** He is drawing only: the simulation does not know him, the ball and the players pass through him. He keeps out of the way: about 12 to 25 m from the ball, on the diagonal, out of the line between the ball and the nearest attackers, moving with the play at a realistic jog or sprint, facing the ball. Assistants run along their touchline level with the second-last defender of their half (or the ball, if nearer the goal line).
3. At a foul he runs towards the spot; at a goal he walks to the middle; at the kick-off he stands near the centre circle (section B).
4. Shown in replays too, and at every graphics level (cheapest body at Minimum).
5. **Bars**: unit tests for his positioning (never within 2 m of the ball or a player in the frames of a recorded match, always within 30 m of the ball, the assistants on their lines); headless screenshots at the match camera, a wide view and a replay.

## F. The finesse shot and the chip (`src/sim/strike.ts`, `src/sim/input.ts`, the shot path of `src/sim/world.ts`, `src/sim/ai/kickmath.ts` and the shooting part of `src/sim/ai/ball.ts`, the keeper's coming-out in `src/sim/ai/keeper.ts`, `src/net/protocol.ts` bits, the Shoot button gesture in `src/pad/main.ts`, the shot keys in `src/input/keyboard.ts`)

The ball physics already has `'chip'` and `'dip'` strike styles with no control (`World.strikeStyle`, practice page only).

1. **Two new shots.**
   - **Finesse:** side of the foot, placed. Slower than a power shot at the same charge (about 75 to 85 percent), strong sidespin curling it back towards the far post, low lift, more accurate than a power shot. Rewards placement over power.
   - **Chip:** under the ball, high and soft, dropping under the bar; the charge sets its length. Over a keeper who is off his line it is the right shot.
2. **Input on the phone.** Press and hold Shoot to charge, as now. Where the finger is when it lets go decides the shot: on the button, the power shot; slid up, a chip; slid left or right, a finesse shot curling that way. While sliding, the button shows which shot will go ("Chip", "Finesse"). Sent as new bits of the buttons byte (bits 5 to 7 are free; keep the 8-byte packet), through `SimInput`, so the computer uses the same path. Keyboard: L = finesse, O = chip (held with K, or alone as the shot). Section C maps the controller to the same bits.
3. **The computer uses them**: a chip when the keeper is well off his line and the shooter is in range; a finesse from the edge of the box at an angle. Difficulty changes the judgement, not the shot.
4. **Keepers come out in one-on-ones** far enough that a chip has a purpose (narrow the angle, spread, smother). Watch the balance: scoring stays inside the PRD targets.
5. **Bars**: tests that a finesse shot from the edge of the box curls at least 1.5 m and goes in the far corner more often than a power shot from the same spot against an empty net's target; that a chip from 16 m over a keeper 6 m off his line drops under the bar; that the pad's packet carries the new bits; `npm run balance` inside the targets. Ask Codex for the animations (already requested in SYNC.md); use the plain shot motion meanwhile.

## After the builders: the orchestrator

Merge each branch into `main`, resolve conflicts, run `npm run verify` (all of it, browser tests included), look at the screenshots, publish the test link, update SYNC.md, `making-of/` and CLAUDE.md's Status, and give Zaid a short list of what to try on his phone.
