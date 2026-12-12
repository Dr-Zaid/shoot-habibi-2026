# Shoot Habibi 2026

An original 3D football game for the browser. The match runs on a computer screen and the player's phone is the controller: touch for moving and kicking, tilt for sprint and close control. A second phone lets a friend join on the same screen. Hosted on Netlify. Zaid tests and decides, Claude builds.

It is also the subject of a YouTube long-form video and an Instagram short. The video's story: Zaid built a whole football game using only Claude Code.

Open source: [github.com/Dr-Zaid/shoot-habibi-2026](https://github.com/Dr-Zaid/shoot-habibi-2026), MIT licence. Everything in this folder is public, including this file and `docs/`. The local folder still has its old name; Zaid may rename it.

## Read first

- [docs/PRD.md](docs/PRD.md): what is being built, the milestones, Zaid's decisions and the calls made for him (section 16).
- [docs/research.md](docs/research.md): checked facts about iPhone Safari, the phone-to-computer link, browser 3D, and names in football games.
- `docs/gameplay-analysis.md` (local only, kept out of the repository): what a gameplay video of the reference game showed about rhythm, camera, ball, players and look, and our list of what to beat. It is a guide to the feeling. It is not a parts list to copy.
- `docs/plans/`: one plan file per milestone, created when that milestone starts.

## Status

2026-12-12: Milestone 1 (the controller spike) is being built from [docs/plans/m1-controller-spike.md](docs/plans/m1-controller-spike.md). Zaid said go. PRD is at version 0.4. It is not done until Zaid has tested it on his iPhone 11 and said how tilt feels.

Next after his test: Milestone 2, the player movement spike. Movement is built from scratch in code: Zaid wants no time or money spent on licences (PRD section 14, top risk).

How the build runs from Milestone 2: Zaid opens a new session for the heavy work, or has Claude lead and hand work to subagents. Each milestone starts from its plan file in `docs/plans/`.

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
- **No spending.** Nothing is bought: no licences, no asset packs. Built from scratch.
- Licence and repository are Claude's to handle. Commit and push still happen only when he says so in the conversation.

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
- `npm run preview`: serve `dist/` over HTTPS on port 4173.

Debug overlay on the host page: press the backtick key. (The plan said D, but D is "move right" on the keyboard controller.)
