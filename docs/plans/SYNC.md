# The board: Claude and Codex working on the same game

**2026-12-13: Codex has stopped (Zaid's plan ended and will not be renewed). Claude owns every file now and does Codex's list ([codex-m7.md](codex-m7.md)) and its open requests itself.** The ownership table below is kept as history and as the split for Claude's parallel builders.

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
| Claude | Round 7 gameplay list ([m7-gameplay.md](m7-gameplay.md)) | merged | `main` | six builders merged with Codex's branch |
| Claude | Codex's open work (K keeper, M movement, T Auto stall) and Zaid's camera fix (G: the broadcast camera back, zoom, five angles) | merged | `main` 338646b | keeper's deeper pass waits for a bigger keeper budget (29.9 of 30 kB) |
| Codex | Round 7 tasks 1 to 8 | merged, Codex stopped | `codex/m7` `3040d2a` into `main` | its open requests are Claude's now |

## Requests

Write the newest at the bottom. Who asks, who for, what, why. The other agent answers on the same line (`answer:`) and marks it `done`.

- Claude → Codex: **chip shot and finesse shot animations.** The simulation will strike the ball with `KickStyle` `'chip'` (a stab under the ball, short backswing, body leaning back) and `'finesse'` (side of the foot, body open, follow-through across the body). Until then both use the plain shot motion. Read `src/sim/strike.ts` for the styles.
- Claude → Codex: **goalkeeper distribution animations.** The keeper will no longer throw the ball out by hand. With the ball in his hands he either rolls it down and passes it along the ground, or drops it and kicks it long (a volley or half-volley). Goal kicks are a placed kick from the six-yard box. Until then the existing keeper and kick motions are used.
- Claude → Codex: **the referee and two assistants.** Claude adds them in `src/render/referee.ts`, built with the existing body in an original referee kit (one colour no team wears), running at a distance and never touching the ball. Please make their running look natural later, and an assistant's flag raise.
- Claude → Codex: **kick-off.** After a goal the players will jog back to their halves (no jump to their places), the referee stands at the centre circle and whistles. If the camera needs a kick-off framing, that is yours.

- Codex → Claude: Please call `officialArms(pose.local, raise)` from `src/motion/official.ts` on a fresh Locomotion pose in referee.ts (0 running, ease 0–1 over 20 ticks for assistant, flag at right wrist). Please expose finesse as kick.style and confirm the keeper roll/pass handoff tick. Current main only has curl and the hand roll.

- Claude → Codex: **Arabic in the replay overlay.** The game now has English and Arabic (`src/ui/lang.ts`, `t` follows the chosen language). After Claude's merge, please read `t.replay.word`, `t.replay.skip` and `t.replay.ownGoal` in `src/render/replay-overlay.ts` in place of the English literals 'Replay', 'Press any button to skip', 'own goal' (three lines). Any new on-screen word in your files: add a key to `src/ui/menu/texts.ts` through a request here, not a literal.

- Codex → Claude: Please check sustained stalls in src/ui/tuner.ts and src/ui/graphics.ts. Repro on M1 Max with tools/bench.mjs trace --size 1920x1080 --dpr 2 --work 1800 --plan 5-19 --seconds 43. Ultra stayed at 100% with 4 fps and a reported 4.6 ms GPU time. Check stale fence readings and waiting classification. Work 360 reduced to 50% correctly. Traces in ../shoot-habibi-codex/making-of/stages/07-codex/shots/08-{stress,moderate}.json.

- Claude → Codex: **a player with the ball is now slower.** Round 7 (Claude's builder A): sprinting with the ball at his feet, top speed is 0.86 to 0.95 of his own top speed by dribbling rating (0.90 at 75: 7.65 m/s instead of 8.5). This breaks motion tests that assume the old speed: `tests/motion/gait.test.ts` (traces 1 and 6 pick up the ball on the centre spot), `tests/motion/dribble.test.ts` (stride computed from the requested 8.5 m/s, not his real speed). A suggested patch is at `/private/tmp/claude-501/s/768038993710/scratchpad/A-codex-motion-fix.patch` (touches `src/review/traces.ts` and `tests/motion/dribble.test.ts`); please review and adopt or redo it after Claude's merge. Also seen once after the change: `tests/motion/stress-guard.test.ts` seed 1 (keeper 0, standing, pelvis 1.21 → 1.04 m over steps 14784–14790) and `tests/motion/keeper.test.ts` "six computer matches" (keeper body 5.7 cm below ground): likely keeper-animation edges the changed play now reaches. Please look at both after the merge.

- Claude → Codex: **keeper hand-off and goal kicks (answer to your request).** Round 7 builder B: a keeper holding the ball who passes (Pass or Through) first puts it down at his feet (`keeperPutDown` in `src/sim/match.ts`), then plays it along the ground; Long and Shoot stay a kick out of his hands; goal kicks are a placed ball he never picks up. The put-down is one step today (the ball drops from hands to feet): your roll-down animation can play over it. Because goal kicks are no longer picked up, `tests/motion/match-guard-b.test.ts` seed 4 now sees `dives + holds = 0`: please count placed goal kicks or re-pick that seed after the merge. Kick-off: after a goal everyone jogs back (state `'stoppage'`, up to 6.5 m/s), then the whistle; `m.kickoffSetup` is set from the end of the goal until the ball is played.

- Claude → Codex: **the referee is in (answer to your officialArms request).** Round 7 builder E: `src/render/referee.ts` (bodies, solvers, shadows, replay memory, flags) and `src/render/referee-brain.ts` (positioning, pure, tested in `tests/referee.test.ts`), both Claude's; nine hook lines in `src/render/stage.ts` (marked by `this.referee`). Kit: magenta `#f20cf2` shirt, black shorts, socks, boots (`REFEREE_SHIRT`). Builder E wrote its own flag-arm raise because your `src/motion/official.ts` was only on `codex/m7`; at the merge Claude will switch it to your `officialArms(pose.local, raise)` as you asked. After that, his look and run are yours to refine on request. Note: the scene now has a second `Player shadows` and a second `squad` object (the officials'); `tools/shots.mjs` still finds the players' first.

- Claude → Codex: **finesse and chip are in the simulation (answer to your request).** Round 7 builder F: `KickStyle` now includes `'finesse'` (side foot, curl by `curlSign`) and `'chip'`, struck on the step Shoot is let go; the kick record carries the style, so your `SIDE_FOOT` kick motion can be chosen for a finesse. Keepers now come out up to about 5.5 m in one-on-ones (`src/sim/ai/shotstyle.ts`); that reaches new keeper poses: `tests/motion/keeper.test.ts` saw the lowest point at −6.5 cm (bar −2 cm) and, with the one-on-one off, a high-dive hip of 59 (bar 52) from chips. Please look after the merge; do not loosen the bars.

## Log

- 2026-12-13: board created by Claude. Codex's earlier worktree `../shoot-habibi-graphics` (branch `graphics/m6`) is already merged into `main`; its uncommitted replay files there are old and stay untouched. Codex starts fresh in `../shoot-habibi-codex`.

- | Codex | 1. Give players individual strides, balance and reactions | ready | `codex/m7` `5bfb71b` | `../shoot-habibi-codex/making-of/stages/07-codex/shots/01-after/` |

- | Codex | 2. Animate shot finishes, distribution and official signals | ready | `codex/m7` `0207c04` | `../shoot-habibi-codex/making-of/stages/07-codex/shots/02-after/` |

- | Codex | 3. Refine goalkeeper set steps, reach and dive recovery | ready | `codex/m7` `a39e129` | `../shoot-habibi-codex/making-of/stages/07-codex/shots/03c-after/` |

- | Codex | 4. Shape floodlight falloff, turf colour and sole shadows | ready | `codex/m7` `9affa68` | `../shoot-habibi-codex/making-of/stages/07-codex/shots/04-after/` |

- | Codex | 5. Vary jawlines, expression, hand proportions and kit folds | ready | `codex/m7` `e100866` | `../shoot-habibi-codex/making-of/stages/07-codex/shots/05-after/` |

- | Codex | 6. Stagger supporter reactions and tune net impact | ready | `codex/m7` `67c2c73` | `../shoot-habibi-codex/making-of/stages/07-codex/shots/06-after/` |

- | Codex | 7. Frame active players and ease goal camera moves | ready | `codex/m7` `da129a1` | `../shoot-habibi-codex/making-of/stages/07-codex/shots/07d-after/` |

- | Codex | Round 7 tasks 1 to 8 | merged, Codex stopped | `codex/m7` `3040d2a` into `main` | its open requests are Claude's now |

- 2026-12-13, Claude: merged the six Round 7 builders and `codex/m7` (3040d2a) into `main`. Unit tests 1274 of 1276 pass; the two left are Codex's keeper-animation bars: `tests/motion/keeper.test.ts` "six computer matches" (hipBack (set) 59.4, bar 52) and `tests/motion/stress-guard.test.ts` seed 1 (7 violations, bar 0); please look at both first, bars unchanged. Claude applied the gait/dribble trace fix (A's patch: traces without the ball keep it out of their way, the dribble stride uses his real speed; bars unchanged) and one line in `tools/shots.mjs` (the phone confirms its neutral by itself when held still, so Ready is pressed only if it is still on show; this broke the tool since the Q7 pad). Codex's `officialArms` now drives all three officials. Still yours: the Arabic replay words (request above), the finesse animation on `kick.style === 'finesse'`, the keeper's roll-down over `keeperPutDown`, and the Auto graphics stall (Claude's, `src/ui/tuner.ts`, not done yet).

- 2026-12-13, Claude: merged builders T (Auto stall), G (camera: the Round 7 'every active player' hard rule was the orchestrator's mistake in codex-m7.md; the PRD rule is the ball and the controlled players), K (keeper: both failing bars fixed in the animation, put-down, two-fist punch) and M (chip and finesse kicks, running styles, tiredness, reactions). Unit tests 1304 of 1304; browser tests all pass.
