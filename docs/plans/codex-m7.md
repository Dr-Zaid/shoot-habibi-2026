# Round 7, Codex's list: players that feel alive, and the look

For Codex, working alongside Claude. Written 2026-12-13 from Codex's own review of the game (Zaid approved the direction: "keep the current engine and build on top"). Zaid approves the look on screen.

## Read first, in this order

1. [../../CLAUDE.md](../../CLAUDE.md) in full. "The line this project does not cross" is binding: an original game; nothing imitates an existing football game's look, menus, camera presets, animations, kits, stadiums or players.
2. [SYNC.md](SYNC.md) **in the main folder** (`/Users/zaid/Code/for playing/Pes 2006/docs/plans/SYNC.md`): who owns which files, the requests Claude has for you, the ports. Read it at the start of every task and keep your line in "Now" up to date.
3. [../PRD.md](../PRD.md) section 9 (Look) and section 11 (Performance budgets).
4. [codex-graphics.md](codex-graphics.md) and [codex-graphics-log.md](codex-graphics-log.md): your previous round, already merged.

## Setting up

```
cd "/Users/zaid/Code/for playing/Pes 2006"
git worktree add ../shoot-habibi-codex -b codex/m7 main
cd ../shoot-habibi-codex
ln -s "/Users/zaid/Code/for playing/Pes 2006/node_modules" node_modules
```

Work only in `../shoot-habibi-codex`. Leave `../shoot-habibi-graphics` alone (old, merged).

## Your area (from SYNC.md)

Yours: `src/motion/**` and `tests/motion/**`, `src/render/**` except `src/render/referee.ts`, `src/render/human/**`, `src/review/**`, `public/assets/**`, `review.html`, `tools/shots.mjs`, `tools/motion-sheets.mjs`.

Not yours (Claude is changing them this round): `src/sim/**` (gameplay, the keeper's decisions, collisions, the ball), `src/pad/**`, `src/net/**`, `src/input/**`, `src/host/**`, `src/ui/**`, `src/audio/**`, `src/data/**`. If your work needs something there (a new event from the simulation, a value the renderer must read), write a request in SYNC.md and keep going with something else.

**Movement stays separate from drawing.** `src/motion/` has no three.js and no browser APIs; every movement bar is a Vitest test in `tests/motion/`. `src/render/character.ts` only copies poses onto the body. Players are 1.65 to 1.95 m tall.

## The list, in order

Every task keeps the budgets: 60 frames per second on a laptop with built-in graphics at Medium, the Minimum and Auto levels still working, under 15 MB before the first match, `node tools/check-budgets.mjs` passing. Say in your log what each task costs per graphics level.

1. **Players that move like people** (your priority 1). Weight shift and lean when changing direction, natural acceleration and braking steps, a few running styles across players (from their data: height, pace), a head check before receiving a pass, real foot planting for passes and shots, a reaction after losing the ball, more natural falls and getting up, tired players looking tired late in the match. Players far from the ball still look alive. Done: frame sheets (`SHOTS_PORT=5293 node tools/motion-sheets.mjs …`) before and after for each, and every test in `tests/motion/` passing **without loosening any bar**.
2. **Claude's animation requests in SYNC.md**: chip shot, finesse shot, the keeper's roll-out pass and long kick, the referee's run and the assistant's flag. Read `src/sim/strike.ts` and the request lines for what the simulation does. Done: frame sheets of each.
3. **The goalkeeper's body** (your priority 2, the body only). Ready stance with small set steps before a shot, a real push off the planted foot into the dive, the right hand reaching, fingertip saves, two-handed catches, punches, landing and getting up, smothering the ball. The keeper's **decisions** (where he stands, when he dives, when he comes out) are in `src/sim/ai/keeper.ts`, which is Claude's: if a decision looks wrong on screen, write it in SYNC.md with the frames that show it. Done: frame sheets of each save type at the match camera and close up.
4. **Lighting, shadows and the pitch** (your priority 4): grass colour variation, less uniform mowing, contact shadows under feet, floodlight falloff, depth haze, material response on boots, skin and grass.
5. **Faces, bodies and kits** (your priority 5): face structure and expressions, skin and hair, hands and keeper gloves, shirt movement, boots and socks, more distinct players. Invented people only; no real person's likeness.
6. **Stadium and crowd** (your priority 6): stands detail, crowd variety and reactions to attacks and goals, the net's reaction.
7. **Camera and replays** (your priority 7): smoother tracking, framing around the box, goal celebrations, replay direction. The camera's hard rule stays: the ball and every active player inside the screen.
8. **Performance on weaker computers** (your priority 8): measure every level, keep Auto honest.

Collisions, shoulder challenges and first touches are physics, in `src/sim/`: Claude does them in a later round. If you want them for an animation, describe what you need in SYNC.md.

## After each task

- `npm run verify:fast`, `npx vite build`, `node tools/check-budgets.mjs` pass. Do not run `npm run test:e2e` or `tests/e2e/*` (fixed ports, public broker).
- Headless screenshots or frame sheets taken and looked at; never a visible browser window.
- A short entry in `docs/plans/codex-m7-log.md` on your branch: what changed, the screenshot folder, frame times per level, the check results.
- Commit on `codex/m7` with a clear message. Never push, never merge into `main`.
- In SYNC.md (main folder copy): set your line to `ready` with the commit id, so Claude can merge it. Before the next task, `git merge main` to pick up Claude's work.

## Never

Never imitate an existing football game. No real players, clubs, brands or crests. Every downloaded asset needs a licence that allows a public, monetised game and the file in a public repository, with a licence note beside it. Nothing bought, no accounts, no secrets, no `.env` files.
