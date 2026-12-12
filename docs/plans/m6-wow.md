# The wow round: high realism in everything, fast on any computer

Queue item Q7. Written 2026-12-13 as the handover to a new session. Zaid starts that session with "let's start" or "let's continue". **This file is the to-do list. Start at "The first hour".**

## The main goal (Zaid, 2026-12-13)

**High realism in the whole game, not only the people: the graphics, the mechanics and the physics.** In his words: "not only the people, but overall the holographics, the mechanism, the physics: this is what I need right now... the main goal." Every track below is judged against this. A beautiful player who moves or kicks like a toy fails it, and so does perfect physics that looks cheap.

It has to stay playable: 60 frames a second, and controls that answer at once. Where realism and fun pull apart, build it, let him feel it, and let him choose.

## What Zaid asked for (2026-12-13)

1. **Fast for as many people as possible.** A game that tunes itself to the device it runs on.
2. **It still feels like a cheap game.** He wants the quality of a big commercial football game, and **people with a real, human face**. He asked for this as a test first.
3. **Quick, visible results.** Show him something early, then keep going. He does not want a long silent night.
4. **Use libraries and free assets that already exist.** Not everything has to be built from scratch any more. Still no spending.
5. The unfinished items (the aim mark, Cup mode) matter less to him than these.

The reason: a video that may reach a million people, with perhaps 1,000 to 100,000 of them opening the game in Chrome with a phone as the controller and nothing to install. He also wants Claude to show it can match or beat the graphics Codex made.

"Like a big commercial game" is a quality bar, not a thing to copy. The line in [../../CLAUDE.md](../../CLAUDE.md) still holds: no existing game's look, menus, display or camera, and no real player's face, even by accident. Every face is invented.

## Where things stand

- Main is `0aa9a4b`, published on the test link. `npm run verify` passed twice in a row on that code: 631 unit tests, 2 timing tests, size budgets, 96 pairing checks, 39 match checks.
- The match has all its rules: tackles, fouls, advantage, throw-ins, corners, goal kicks, free kicks with a wall, penalties, offside, cards, added time, substitutions, ratings, stamina.
- Codex built the stadium, crowd, boards, floodlights, turf, net and player materials (merged). Its log is [codex-graphics-log.md](codex-graphics-log.md).
- **Codex's replay work is unfinished and uncommitted** in `../shoot-habibi-graphics` (7 changed files and a new `src/render/replay.ts`). That folder is based on older code. Do not delete it. **Decided by Zaid on 2026-12-13: the replays are built here, written fresh.**
- **Nobody has measured the real frame rate.** Every number so far came from a browser without a graphics card. That includes Zaid's own Mac (M1 Max, 64 GB), which is far faster than his viewers' laptops.
- The phone and the computer find each other through PeerJS's free public broker. It has no uptime promise and failed on and off in our own tests.

## What makes it look cheap, in order

From the match camera a player's head is only about ten pixels tall, so a better face alone will not change how a match looks. Two different jobs:

- **In play:** body shape, hands (they are mittens), cloth folds, boots, lighting and how people move.
- **In close-up:** the face. The game has almost no close-ups today, so faces need moments to be seen: the line-up before kick-off, the scorer after a goal, a card, a substitution, the replay.

## What is still unrealistic in the mechanics and physics

Found in the code on 2026-12-13:

- **A high ball passes straight through outfield players,** the free-kick wall included: above 0.6 m nothing in `World` stops it but the keeper, the goal and the ground (`tryGain`, `gainMaxHeight`). Above 0.8 m nobody can kick it. So: no headers, no chest control, no volleys, no blocked shots. The heading rating is stored and used for nothing. **Fix this first.**
- **The ball has no spin.** A curled shot is a sideways push that fades. No dip, no swerve, no backspin, no skid off the grass.
- **Contact between players is two circles pushing apart.** Nobody stumbles, leans in, shields the ball with the body or falls differently from one tackle to the next.
- **The keeper's dive is one leaning fall,** not a set of real saves (low, high, fingertips, catching, punching).
- **Players stop and turn too sharply:** braking 9 m/s2 against the 5.7 to 6.3 found for real footballers, and a jogging turn of 14 radians a second.
- **The kicking leg** is bent 44 to 56 degrees at contact; real players about 24. Every pass and every shot also uses the same swing.
- **After a slide** the tackler is up in 0.2 s.

## The first hour

Run tracks A, B and P at the same time, each in its own worktree, and show Zaid a result from each as soon as it exists.

### Track P, step 1: the ball feels real

- Real spin in `src/sim/ballphysics.ts`: curl, dip and backspin in the air, skid and grip when it lands (numbers in [../research.md](../research.md) section 10). Kicks give the spin their contact would give. The computer and the keeper read the same flight, so the game stays fair.
- The ball meets the whole body: it bounces off chests, backs and the wall instead of only feet.
- **Bar:** tests for each kind of spin against the research numbers, the same match still replays identically, `npm run balance` inside its bars, and a short practice page where Zaid can hit a curled shot, a dipping shot and a chipped pass.

### Track B, step 1: the human test (the thing he most wants to see)

One realistic footballer beside the current one, on the review page, on the test link.

- **Source: MakeHuman's own data files**, no Blender needed (it is not installed here): `base.obj`, the `.target` shape files (faces, build, age, proportions) and `rigs/default_weights.mhw`, from github.com/makehumancommunity/makehuman. Use the data files only. The program code is AGPL and must not enter this MIT repository.
- Write `tools/humans/` (Node): read the mesh, apply targets for an invented face and an athletic build, drop the hidden helper geometry, fold its bone weights onto **our** skeleton (`src/motion/skeleton.ts`), and write a compressed `.glb`.
- The movement code does not change: `src/motion/` drives the new body exactly as it drives the old one, and all its tests stay as they are.
- Skin, eyes, eyebrows, hair, kit with folds, boots, real hands. Skins and hair are not in that repository. Look in the official asset packs, check each file's own licence, otherwise make them here.
- **Bar:** close-ups of the face from the front, three-quarter and side; running, shooting and celebrating with no broken skin at the joints; side by side with the old body; cost in triangles, megabytes and milliseconds. The orchestrator looks at it first, three rounds at most, then Zaid decides.

### Track A, step 1: measure, then make it adapt

- Get real numbers: run headless Chromium on this Mac's graphics chip (try new headless with `--use-angle=metal`; check the renderer name it reports). An earlier attempt to measure on hardware was blocked, so if it fails, say so and use the next point.
- A benchmark link, `?bench=1`: plays 20 seconds of a fixed match, then shows the frame rate, the slowest frames, the graphics chip and the chosen level, with a Copy button. Zaid runs it on his Mac and sends it to friends with ordinary laptops. Nothing is collected or sent anywhere.
- **Bar:** a table of frame times by level and machine, and the three most expensive things on screen named with numbers.

## Then, in this order

**A. Speed (a game that tunes itself)**
1. Pick the starting level from the graphics chip (`@pmndrs/detect-gpu`, with its data file hosted in our build, not fetched from a third party). Then correct it live from real frame times.
2. Dynamic resolution: when frames get slow, lower the drawing resolution smoothly before removing anything. Raise it again when there is room.
3. Cut the cost of what the table shows: distance versions of the players and the crowd, fewer draw calls, cheaper shadows far away.
4. Loading: the pitch appears first, the rest streams in. Budget: 15 MB before the first match (PRD section 11).
5. **Bar:** 60 frames a second at the chosen level on every machine tested, at least 30 on the weakest; no visible jumps when the level changes.

**B. People**
1. After Zaid says yes to the test body: a set of invented faces and builds mixed from shape files, so 36 players in a match all differ. Four distance versions each.
2. Kits from the team files on the new body, with cloth folds and the number.
3. Faces that live: blinking, eyes that follow the ball, effort, joy, anger.
4. Better motion where it shows: try free recorded running and turning as a reference or a blend, judged against our own movement bars. Keep ours wherever it is better.

**P. Mechanics and physics** (after the ball)
1. Headers, chest control and volleys, with jumps and timing. Corners and crosses only make sense with these.
2. Bodies with weight: shoulder to shoulder, shielding, stumbling, falls that depend on the hit. Try a physics library for falls (`@dimforge/rapier3d-compat`, Apache-2.0), but only for the drawing: the match itself must replay identically.
3. Momentum: braking and turning closer to real numbers. This changes how the game feels in the hand, so Zaid compares old and new before it stays.
4. Different kicks for different situations: inside, laces, outside, chip, first-time, weak foot, and a straighter leg at contact.
5. Goalkeeper saves as real movements.
6. **Bar:** each one has a test, a frame sheet the orchestrator looked at, and passes the movement bars; the balance holds; then his hands decide.

**C. Moments that sell it**
1. Close-ups: line-up, goal scorer, cards, substitutions.
2. Goal replays in slow motion with a blurred background (see Codex's unfinished work).
3. The whole picture, not only the players: grass that looks like grass up close, cloth that moves, a crowd that reads as people, real materials in the stands, soft four-way shadows (Ultra's are too hard), real environment light, a colour grade.
4. The aim mark and the low camera for free kicks and penalties. Until this exists a phone player aims them blind.

**D. Ready for a crowd of players** (before the video goes out, with Zaid)
1. A pairing broker he controls, and a relay for phones on networks that block direct links. Cost and accounts are his decision.
2. The frame rate and pairing checked on Windows Chrome, Edge, Safari and Firefox, and an Android phone.

Cup mode (Q6), team names (Milestone 7) and sound (Milestone 8) come after. **Suggestion for Zaid:** the game is completely silent, and crowd noise would change how it feels as much as any graphics work.

## Free things we may use (terms read at the source on 2026-12-13)

| What | For | Licence | Note |
| --- | --- | --- | --- |
| MakeHuman base mesh, shape targets, weights | Realistic bodies and invented faces | CC0 | [Licence](https://static.makehumancommunity.org/about/license.html). Data files only, never the AGPL code |
| Poly Haven textures and light maps | Grass, concrete, cloth, night light | CC0 | [Licence](https://polyhaven.com/license). Redistribution allowed |
| 100STYLE motion set | Walking, running, turning | CC BY 4.0 | [Record](https://zenodo.org/records/8127870). Needs a credit in the game and the repository |
| Quaternius Universal Animation Library | Gestures, idles, celebrations | CC0 | [Page](https://quaternius.com/packs/universalanimationlibrary.html). Use only the free files |
| CMU motion capture | Includes football kicks | Free for all uses, but the data may not be resold, even converted | [Terms](http://mocap.cs.cmu.edu/). Not a clean fit for an MIT repository: ask Zaid first |
| `three` 0.187 | 3D (already used) | MIT | Its WebGPU renderer falls back to WebGL 2, but reports on speed are mixed. Measure before switching |
| `postprocessing`, `n8ao` | Glow, depth blur, contact shade | Zlib, ISC | Package registry |
| `@pmndrs/detect-gpu`, `three-mesh-bvh` | Device detection, fast queries | MIT | Package registry |
| `@dimforge/rapier3d-compat` | Falls and loose limbs, drawing only | Apache-2.0 | Package registry. Large download: measure it |
| `@gltf-transform/cli`, `meshoptimizer` | Shrinking models | MIT | Package registry |

Save a licence note beside every asset. Mixamo stays out: its files may not be shared in a public repository (research section 6, not read at the source).

## How to run it

- Parallel builders in their own worktrees, split by files. Track A: `src/ui/graphics.ts`, `src/host/main.ts`, `src/render/film.ts`, `src/render/stadium/`. Track B: `tools/humans/`, `src/render/human/` (new), `review.html`, `public/assets/humans/`. New worktrees have started on an old commit before: make each builder check `git log -1` and fast-forward to main first.
- Only one builder runs the browser tests at a time (fixed ports). The orchestrator verifies every result itself, looks at the pictures, and publishes after each visible step.
- Track P owns `src/sim/` and `src/motion/`; no other track edits them. After every change `npm run balance` stays inside its bars and the movement tests pass.
- Zaid wants to hear about results, not steps: one message and one notification per thing he can open.
