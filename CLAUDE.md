# Shoot Habibi 2026

An original 3D football game for the browser. The match runs on a computer screen and the player's phone is the controller: touch for moving and kicking, tilt for sprint and close control. A second phone lets a friend join on the same screen. Hosted on Netlify. Zaid tests and decides, Claude builds.

It is also the subject of a YouTube long-form video and an Instagram short. The video's story: Zaid built a whole football game using only Claude Code.

Open source: [github.com/Dr-Zaid/shoot-habibi-2026](https://github.com/Dr-Zaid/shoot-habibi-2026), MIT licence. Everything git tracks here is public, including this file and `docs/`. Two things are ignored by git and stay private on Zaid's Mac: `making-of/` and `docs/gameplay-analysis.md`. The local folder still has its old name; Zaid may rename it.

## Read first

**Continuing the build without Zaid watching? Start with [docs/AUTOPILOT.md](docs/AUTOPILOT.md) and [docs/plans/QUEUE.md](docs/plans/QUEUE.md).** They say what is next, what proves each item done, and what to park for him in `making-of/FOR-ZAID.md`.

- [docs/PRD.md](docs/PRD.md): what is being built, the milestones, Zaid's decisions and the calls made for him (section 16).
- [docs/research.md](docs/research.md): checked facts about iPhone Safari, the phone-to-computer link, browser 3D, and names in football games.
- `docs/gameplay-analysis.md` (local only, kept out of the repository): what a gameplay video of the reference game showed about rhythm, camera, ball, players and look, and our list of what to beat. It is a guide to the feeling. It is not a parts list to copy.
- `docs/plans/`: one plan file per milestone, created when that milestone starts.

## Status

2026-12-12: Milestone 1 (the controller spike) is built and was tested by Zaid on his iPhone 11. The fixes from that test pass every automated check; his second phone test is still owed.

2026-12-12: Milestone 2 (the player movement spike) is built from [docs/plans/m2-player-movement.md](docs/plans/m2-player-movement.md), overnight and unattended, following [docs/AUTOPILOT.md](docs/AUTOPILOT.md). One footballer, built entirely in code: walk, jog, sprint, start, stop, turn, pass, shot, dribble touches, two celebrations, a skinned body with kit, number and cartoon face, six looks. Every bar in [docs/plans/QUEUE.md](docs/plans/QUEUE.md) Q3 is a passing test (195 tests). The review page is `review.html` on the test link. **Milestone 2 is done when Zaid says the player looks right.** It also changed the feel: the ball leaves 0.10 s (pass) or 0.13 s (shot) after the button is let go, and dribble touches follow the footsteps.

Public test link (real certificate, no warning): https://dr-zaid.github.io/shoot-habibi-2026/ . Update it with `bash tools/publish-test-link.sh` after a finished queue item.

2026-12-12: Milestone 3 (the core match) is built from [docs/plans/m3-core-match.md](docs/plans/m3-core-match.md): 11 against 11 with computer brains acting only through the same inputs as a human, a goalkeeper, a clock and a score, balanced over 200 computer matches inside the PRD targets ([docs/plans/balance-m3.md](docs/plans/balance-m3.md), `npm run balance`). Match is the default mode on the host page, Practice keeps the empty pitch. **Milestone 3 is done when Zaid has played a match and said how it feels.**

2026-12-13: Zaid played it against the computer and against his brother with two phones ("very cool"). His findings are fixed. Milestone 4 (the rules) is built: tackles, fouls, throw-ins, corners, free kicks, penalties with tilt aiming, offside, cards, added time, substitutions ([docs/plans/balance-m4.md](docs/plans/balance-m4.md)). Codex built the first stadium, crowd, lighting and turf from [docs/plans/codex-graphics.md](docs/plans/codex-graphics.md). The aim mark is not drawn yet.

2026-12-13, the night build of Q7 (the wow round): a front end, the 8 teams, real ball physics with headers and volleys, defending that rises with difficulty, realistic invented players in the match, goal replays, goalkeepers that really save, aim marks for set pieces, Cup mode, sound, a rebuilt phone pad, a self-tuning resolution, and two rounds of fixes from fresh judges. Everything is in [docs/plans/QUEUE.md](docs/plans/QUEUE.md) Q7's log. `npm run verify` now also boots the built game and plays the menus, a whole cup and the judges' cases. **Q7 is done when Zaid has played it and judged the human, the feel and the sound.**

2026-12-13, Round 7: Claude and Codex build together, coordinated on one board, [docs/plans/SYNC.md](docs/plans/SYNC.md) (who owns which files, requests between them). Claude's list [docs/plans/m7-gameplay.md](docs/plans/m7-gameplay.md) is merged: the computer defends when a person defends too, the ball costs a sprinter speed, a real kick-off, the keeper passes or kicks, switching by stick and to the receiver, finesse and chip shots, a referee and assistants, Arabic, menu sounds, game controllers, full screen, the pad as a Home Screen app that rejoins its room. Codex's first list [docs/plans/codex-m7.md](docs/plans/codex-m7.md) is merged too. Open: goals 1.97 a match (floor 2; better attacking play is next), two keeper-animation bars for Codex, a relay for play across networks (needs an account of Zaid's). **Round 7 is done when Zaid has played it and judged it.**

2026-12-13 to 14: Codex stopped (Zaid's plan ended); Claude owns every file. The broadcast match camera is back with five angles (TV, TV Close, Wide, High, End to End; V or a controller's View button). The keeper puts the ball down before passing; chip and finesse kicks, running styles, tired and reacting players. Round 8 ([docs/plans/m8-runs-headers.md](docs/plans/m8-runs-headers.md)): teammates sprint to where a high ball lands and fight for headers; goals 2.03 a match. 1,311 unit tests, all browser tests pass. **2026-12-14: Zaid paused development for about a week to publish this version and gather players' views.** Launch material (story, cost, time, honest claim: about 98 % of the code by Claude Code) is in the private `making-of/LAUNCH-PACK.md`. Next when he returns: a higher defensive line and strikers on it (runs in behind, long balls up the middle), then the keeper's deeper movement (needs his yes to raise the keeper chunk budget from 30 kB).

**What comes next: [docs/plans/m6-wow.md](docs/plans/m6-wow.md)** (queue item Q7). **The main goal is high realism in the whole game: graphics, mechanics and physics, not only the people**, and fast on any computer. It is the handover for the next session and holds the to-do list.

Update this section at the end of each milestone.

## What Zaid decided (2026-12-12)

- The game runs on a computer. The phone is only the controller. No phone-screen mode.
- Two players on one screen with two phones: yes, "the best part".
- Cup mode with the 8 teams: yes.
- Tilt-to-aim penalties: yes, tested with him until it feels right.
- Arabic commentary: not for now. Clean capture mode: not needed.
- National teams: Brazil, Italy, Spain, plus Argentina as Claude's pick for the fourth.
- The stadium boards advertise his course (Zaid AI Class) and his B2B company (Evoslash).
- **First priority: how the players look and move, and real physics for every action.** As high a quality as can be made, and still light enough for any laptop. He approves it on screen (Milestone 2).
- Teams have 11 starters and a bench, with substitutions, as in real football.
- The code is open source on his GitHub, and the game is also on Netlify for people who just want to play. Give players a lot of options.
- The name is Shoot Habibi 2026.
- Teams and players are invented for this game, and their names are the joke (Falafelinho for Brazil, Prompt United as a club). He approves every name.
- **No spending.** Nothing is bought.
- 2026-12-13: **existing libraries and free assets are allowed** ("use any library that exists and can help us. We don't need to build every single thing from scratch"). This replaces "built from scratch". The licence rule below still applies to every file.
- 2026-12-13: what he wants most now: it runs well for as many people as possible and tunes itself to the device; it stops looking cheap; people have real, human faces (invented ones). He wants quick visible results and parallel work.
- He left the choice of licence and the first publish to Claude. That is done: MIT, public. Do not change either.
- 2026-12-12: he approved local commits during the unattended build, and a public test link on GitHub Pages with the pushes that keep it current. His words are quoted in the header of [docs/plans/QUEUE.md](docs/plans/QUEUE.md). Any other push or publish still needs him in the conversation.
- What he cares about, in his words: "the output and the result is a playable game."

## The line this project does not cross

This is a new game in the genre of mid-2000s football simulations. It is not a recreation of any existing game.

- Never use or imitate an existing game's name, logo, menus, match display, camera presets, music, commentary, animations, ratings, squad data or team data.
- Never use official club or federation crests, league logos, kit-maker marks or shirt sponsors. Crests are original drawings.
- Never put a real player or a real club in the game, under any name. A real person or club with the name changed is still a copy. Every player and club is invented for this game, with names that are jokes in their own right, kind and silly, never insulting.
- Players are cartoon-style characters designed for this game. Ratings are our own. Nothing comes from a game's data.
- Never run the reference game from emulator or ROM sites. Study the genre from public reviews and videos only, and store no frames from them in this project.
- Never name the game, a club or a player as a small change from a real one.
- Every asset is made for this project or has a licence that allows a public, monetised game **and allows the file itself to sit in a public repository**. Read the actual licence terms before downloading. Save a licence note beside each asset.

## Working rules for this project

- **Simulation stays separate from drawing.** `src/sim/` has no three.js and no browser APIs, so it runs in tests without a browser.
- **Computer players act only through `SimInput`**, the same stick and buttons a human sends. No shortcuts, so the balance is measured on the game humans play. `src/sim/` never uses `Math.random`, `Date` or `performance.now` (a test checks); one seeded generator owned by the match.
- **Movement stays separate from drawing too.** `src/motion/` (how the players move) has no three.js and no browser APIs, so every movement bar is a Vitest test. `src/render/character.ts` only copies its poses onto the body. Players are 1.65 to 1.95 m tall: outside that range the movement bars are not proven.
- **Teams are data.** One JSON file per team in `src/data/teams/`. No team facts in code.
- **All phone-link code sits behind the `transport` interface** in `src/net/`. A room holds up to two controllers.
- **Phone testing needs HTTPS.** Safari gives no motion data on plain `http://`. Use a Netlify preview or a local HTTPS dev server.
- **The motion permission request is called directly inside the tap handler,** before anything asynchronous. Safari only grants it from a user action.
- **Feel is tested on Zaid's real iPhone 11.** A simulator cannot judge tilt. Give him a link and a short list of what to try. Tilt sprint and tilt aiming are tuned with him until he says they feel right.
- **Check the budgets** in PRD section 11 at the end of every milestone.
- **His brand files are used for the stadium boards only,** and only with wording and logos he has approved. The rest of the game has its own look.
- **No secrets in browser code.** Anything that needs a key goes through a Netlify function, and Zaid sets the key himself.
- **Keep the making-of folder up to date.** `making-of/` is private (ignored by git) and holds the story for Zaid's video. At the end of every milestone, and after any change he can see on screen: add an entry to `making-of/story.md`, save numbered headless screenshots in that stage's `shots/` folder without overwriting earlier states, add his new messages to `making-of/prompts.md` word for word, and add measured figures to `making-of/numbers.md`. Its README has the full rules. He called this the most important part.
- **Ask before spending money** (music or asset generation) and before creating any account. Only Zaid creates accounts.

## Commands

Run from the project folder (quote the path: it has spaces). All were run in Milestone 1.

- `npm install`: install (already done).
- `npm run dev`: HTTPS dev server on all interfaces, port 5173. Prints a `Local` and a `Network` address. Open `https://localhost:5173` on the Mac and accept the certificate warning; the QR code on that page points the phone at the Mac's LAN address.
- `npm run typecheck`: `tsc --noEmit`, strict.
- `npm test`: vitest, offline and fast (protocol, tilt, simulation, room). Only `tests/**/*.test.ts`.
- `npm run test:e2e`: headless pairing test. Starts its own dev server on port 5183, drives headless Chromium from `~/Library/Caches/ms-playwright/`, and needs internet for the public PeerJS broker. Exit code 2 means the broker was unreachable. Set `E2E_SHOTS=<folder>` to save two screenshots.
- `npm run build`: typecheck, then `vite build` into `dist/` (two pages: host and pad).
- `npm run verify:fast`: type check and unit tests. Seconds, offline.
- `npm run verify`: type check, unit tests (the movement budget timing test in its own pass), build, size budgets, then the headless browser tests: pairing, match with the keyboard, menus with simulated phones, a whole Cup, and the judge's fixes (reconnects, unready phones, host reload, kick-off wait, half time). Minutes, needs internet. Browsers start through `tests/e2e/launch.mjs` (headless shell, on the graphics chip on a Mac). This is the check that closes a queue item.
- `node tools/shots.mjs <folder>`: headless screenshots of every screen into a folder (uses port 5193).
- `node tools/motion-sheets.mjs <folder> [prefix] [actions] [cameras]`: headless frame sheets of the player's movements from the review page (uses port 5193; never run it at the same time as shots.mjs).
- `npm run balance`: 200 computer-against-computer matches (about 20 s), writes `docs/plans/balance-m4.md`. Not part of `verify`. Run it after any change to `src/sim/`.
- `node tools/check-budgets.mjs`: after a build, fails if the movement code is over 100 kB or the body code over 60 kB. Part of `npm run verify`.
- `node tools/check-preview.mjs`: confirms the preview server is up and the QR code points at this Mac.
- `node tools/check-test-link.mjs`: pairs a simulated phone through the public test link with certificate checking on.
- `bash tools/publish-test-link.sh`: builds for the public test link and pushes the build to the `gh-pages` branch, then rebuilds the local version. Zaid approved this link and its updates on 2026-12-12.
- `npm run preview`: serve `dist/` over HTTPS on port 4173. **For a phone test, always run `npm run build` first and then `npm run preview`:** the Mac's network address is written into the build, so an old build can put a dead address in the QR code. Open `https://localhost:4173` on the Mac. This is the setup used for Zaid's phone tests (no live-reload socket).

Debug overlay on the host page: press the backtick key. (The plan said D, but D is "move right" on the keyboard controller.)
