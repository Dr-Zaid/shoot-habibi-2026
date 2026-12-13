# The board: Claude and Codex working on the same game

Two agents build Shoot Habibi 2026 at the same time. This file is how they stay in step. **There is one live copy of it: the one in the main folder** (`/Users/zaid/Code/for playing/Pes 2006/docs/plans/SYNC.md`). Always read and edit that copy by its full path, never the copy inside your own worktree.

Zaid decides. Claude is the orchestrator: it merges, runs the full check and publishes the test link. Codex never merges, pushes or publishes.

## Who owns what

Only the owner changes a file. Need something in a file you do not own? Write a request below and carry on with something else.

| Area | Owner | Folders and files |
| --- | --- | --- |
| Gameplay, rules, computer brains, physics of the ball and the bodies | Claude | `src/sim/**` |
| Controllers: phone pad, keyboard, game controllers, the phone link | Claude | `src/pad/**`, `src/input/**`, `src/net/**`, `pad/` |
| Host page wiring, match display, menus, languages, sound | Claude | `src/host/**`, `src/ui/**`, `src/audio/**`, `index.html` |
| Team and player data | Claude | `src/data/**` |
| The referee's place on the pitch | Claude | `src/render/referee.ts` (new): where the referee and his assistants stand and run. Codex may restyle his body and animation on request |
| How players move (animation) | Codex | `src/motion/**` and its tests `tests/motion/**` |
| How everything looks | Codex | `src/render/**` (except `referee.ts`), `src/render/human/**`, `src/review/**`, `public/assets/**`, `review.html` |
| Camera and replays | Codex | `src/render/stage.ts`, `src/render/aim-camera.ts`, `src/render/replay*.ts` |
| Screenshot tools | Codex | `tools/shots.mjs`, `tools/motion-sheets.mjs` (Claude may add a screen, after asking here) |
| Shared, change only by agreement here | both | `package.json`, `vite.config.ts`, `tools/check-budgets.mjs`, `CLAUDE.md`, `AGENTS.md`, this file |

The line between them: `src/sim/` decides what happens (deterministic, no three.js). `src/motion/` and `src/render/` show it. A new kind of action (a chip shot, a keeper's kick, a referee's run) is decided in the simulation by Claude and **animated by Codex**. Until Codex's animation lands, the game uses the closest existing motion.

## How each agent works

- **Own worktree and branch.** Codex: `/Users/zaid/Code/for playing/shoot-habibi-codex`, branch `codex/m7`. Claude's builders: their own worktrees under `.claude/worktrees/`. Nobody builds in the main folder except Claude when merging.
- **Stay current:** at the start of every task, merge `main` into your branch (`git merge main`). Resolve conflicts in your own files only.
- **Commit small, clear commits on your branch.** Local commits are allowed (Zaid, 2026-12-12). Never push, never merge into `main`.
- **Ports:** Claude 5173, 5183, 5193, 5199, 5203 to 5263. Codex 5293 to 5299 (`SHOTS_PORT=5293 node tools/shots.mjs <folder>`). Codex does not run the browser pairing tests (fixed ports, public broker): Claude runs them after merging.
- **Done means:** `npm run verify:fast` passes, `npx vite build` and `node tools/check-budgets.mjs` pass, headless screenshots taken and looked at. Never a visible browser window. Never tune a check to make it pass: fix the cause.
- **Ready to merge:** set the task's line below to `ready`, with the commit and the screenshot folder. Claude merges, runs `npm run verify`, publishes, and sets it to `merged`.

## Now

| Agent | Task | Status | Branch / commit | Notes |
| --- | --- | --- | --- | --- |
| Claude | Round 7 gameplay list ([m7-gameplay.md](m7-gameplay.md)) | doing | builders' worktrees | six builders in parallel |
| Codex | Round 7 look and movement list ([codex-m7.md](codex-m7.md)) | waiting for Zaid to start it | `codex/m7` | |

## Requests

Write the newest at the bottom. Who asks, who for, what, why. The other agent answers on the same line (`answer:`) and marks it `done`.

- Claude → Codex: **chip shot and finesse shot animations.** The simulation will strike the ball with `KickStyle` `'chip'` (a stab under the ball, short backswing, body leaning back) and `'finesse'` (side of the foot, body open, follow-through across the body). Until then both use the plain shot motion. Read `src/sim/strike.ts` for the styles.
- Claude → Codex: **goalkeeper distribution animations.** The keeper will no longer throw the ball out by hand. With the ball in his hands he either rolls it down and passes it along the ground, or drops it and kicks it long (a volley or half-volley). Goal kicks are a placed kick from the six-yard box. Until then the existing keeper and kick motions are used.
- Claude → Codex: **the referee and two assistants.** Claude adds them in `src/render/referee.ts`, built with the existing body in an original referee kit (one colour no team wears), running at a distance and never touching the ball. Please make their running look natural later, and an assistant's flag raise.
- Claude → Codex: **kick-off.** After a goal the players will jog back to their halves (no jump to their places), the referee stands at the centre circle and whistles. If the camera needs a kick-off framing, that is yours.

## Log

- 2026-12-13: board created by Claude. Codex's earlier worktree `../shoot-habibi-graphics` (branch `graphics/m6`) is already merged into `main`; its uncommitted replay files there are old and stay untouched. Codex starts fresh in `../shoot-habibi-codex`.
