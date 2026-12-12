# Graphics work list for a second agent (Milestone 6: the look)

For an agent working alongside the main build (for example Codex). Written 2026-12-12. The owner of the project, Zaid, approves the look; the main build's orchestrator merges and checks every change.

Read [../../CLAUDE.md](../../CLAUDE.md) first, in full. Its section "The line this project does not cross" is binding: this is an original game. Nothing may imitate an existing football game's look, menus, match display, camera presets, crests, kits, stadiums or players. Then read [../PRD.md](../PRD.md) section 9 (Look) and section 11 (Technology, Performance budgets).

## How to work with the main build

- **Model (Zaid, 2026-12-12):** GPT-6.3 Astra at high reasoning effort, and no other model: `codex exec -m gpt-6.3-astra -c model_reasoning_effort="high" …`.

- **Work in your own git worktree and branch**, never in the main folder (another agent builds there):
  `git worktree add ../shoot-habibi-graphics -b graphics/m6 main` then work in `../shoot-habibi-graphics`. Link the dependencies: `ln -s "<main folder>/node_modules" node_modules`.
- **Your area:** `src/render/` (except the files below), new files under `src/render/stadium/`, `src/ui/` (new), `public/assets/` (each asset with a licence note beside it), `index.html` styling, `tools/shots.mjs`.
- **Not yours (read only):** `src/sim/` (the match simulation), `src/motion/` (how players move), `src/render/feed.ts` (feeds the movement solver), `src/render/character.ts` skeleton and skinning (you may improve its materials and shading, not its bones), `src/net/`, `src/pad/`. If you need something from them, write it in your report.
- **Commit small, clear commits on your branch.** Never push, never merge into `main` yourself, never publish the test link. The orchestrator merges, runs the full check and publishes.
- **Ports:** the main build's tools use ports 5173, 5183, 5193 and 5199. Take screenshots with `SHOTS_PORT=5293 node tools/shots.mjs <folder>` (and `SHOTS_PORT=5293 node tools/motion-sheets.mjs …`). Do not run the two headless browser tests (`npm run test:e2e`, `tests/e2e/*`): they use fixed ports and the public broker; the orchestrator runs them after merging. Run `npm run verify:fast`, `npx vite build` and `node tools/check-budgets.mjs` instead.
- **Progress log:** after each task, add a short entry to `docs/plans/codex-graphics-log.md` on your branch (what changed, screenshot paths, frame times per setting, check results) and commit it with the task.
- **Before you report a task done:** `npm run verify` passes (type check, unit tests, build, size budgets, the two headless browser tests), and you took headless screenshots (`node tools/shots.mjs <folder>`) and looked at them. Never open a visible browser window on Zaid's screen.
- **Assets:** made in code where possible. Anything downloaded must have a licence that allows a public, monetised game *and* allows the file itself to sit in a public repository; read the actual licence and save a note beside the file. Nothing bought. No real brands anywhere.
- **Budgets (PRD section 11):** 60 frames per second on a laptop with built-in graphics at Medium; under 15 MB downloaded before the first match. Every task below must keep them. Add each new chunk to `tools/check-budgets.mjs`.

## The list, in order

Each task names what "done" means. Zaid judges the look; you build to the bar, then the orchestrator puts it in front of him.

1. **Graphics settings first.** Low, Medium, High and Auto (Auto measures the frame rate in the first seconds and picks). Every later task says what it does at each level. Done: a setting in the lobby, stored in the browser, and a measured frame time per level in the debug overlay (backtick key).
2. **Floodlights and shadows.** Four floodlight towers at the corners; every player casts the soft four-way shadow of a night match, moving with the body. Done: screenshots at the match camera show four shadows per player at High, one at Low; frame budget kept.
3. **The grass.** Mowing stripes with depth, a slight wet sheen under the lights, worn patches in the goalmouths, crisp white lines (the field drawing is in `src/render/field.ts`, sizes are tested in `tests/render/sizes.test.ts`: keep them passing). Done: screenshots close and at the match camera.
4. **The goals and the net.** Proper goal frames and a net that bulges and ripples where the ball hits it (read the ball's position from the snapshot; the simulation already decides goals). Done: a sheet of frames of a shot hitting the net.
5. **The stadium.** Original stands on four sides, a roof edge, the dark area around the pitch replaced by a stadium that fits the night look. No real stadium's shape or name. Done: screenshots from the match camera and a wide establishing view.
6. **The advertising boards.** Animated boards around the pitch, as in a real stadium. **Use placeholder text only ("YOUR AD HERE" and similar).** Zaid supplies or approves the wording and logos for his course and his company later; no other real brands. Done: boards animate and are readable from the match camera.
7. **The crowd.** Thousands of small animated figures in the two teams' colours, drawn efficiently (instancing), rising on an attack and jumping on a goal (read goals and the ball's position from the snapshot). Done: frame budget kept at Medium; a sheet of the crowd reacting to a goal.
8. **Atmosphere.** Light haze, a subtle sky, the floodlight glow. Done: screenshots; budgets.
9. **The match display.** Polish the small score and clock (top left, `src/host/hud.ts`) and the referee's captions into a clean, original design. Nothing covers the near side of the pitch. Done: screenshots in play, at a goal, at half time and full time.
10. **Replays.** After a goal: a few seconds replayed from low angles in slow motion, then back to play; one tap skips; no black frames (PRD section 7, Camera). The simulation is deterministic, so a replay can re-draw recorded snapshots. Done: a sheet of replay frames; the skip works from the phone and the keyboard.
11. **Menus.** The lobby (Match, Practice, settings, the QR code) in the game's own original look. Done: screenshots of each screen.
12. **Player materials.** Better shading for skin, kits and boots under the floodlights, kit patterns from the team data (`kits` in `src/data/teams/*.json`), without changing the body's shape or bones. Done: the line-up sheet on the review page (`review.html`, action "lineup").

## Report back after each task

What changed (files), what "done" showed (screenshot paths, frame times per setting), the result of `npm run verify`, and anything you needed from the simulation or the movement code.
