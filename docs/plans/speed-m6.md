# Speed, measured on a real graphics chip (Track A, step 1)

Written 2026-12-13. This is the first time the game's speed was measured on a real graphics chip. Every earlier number came from a software renderer (SwiftShader). Nothing here says anything about any other machine: an M1 Max is far faster than an ordinary laptop. The only statement made about other machines is the share of the 16.7 ms budget that was left on this one.

## What was built

- **`?bench=1` on the host page** (`src/host/bench.ts`, loaded only when the parameter is present, its own 21 kB file in the build). Plays a fixed match, computer against computer, seed 7 (seed 3 since the ball physics of the same night; the tables below are from seed 7), no phone and no pairing. The first 25 seconds of play are run without drawing, so the measured part starts in open play and the ball is moving for the whole run (a test checks both, `tests/bench-match.test.ts`). It lets the game's own Auto probe settle first, then holds that level for 20 seconds. Shader compilation and the Auto probe are left out of the numbers. Then a result card: average frames a second, slowest 1% of frames, longest frame, graphics chip, browser, screen, pixel ratio, level used, the real work per frame, and a Copy button. The card says that nothing is collected or sent. If the tab is hidden during the run, the card says so and offers Run again. `?bench=all` runs every level, 6 s each, one table. `?gfx=ultra` holds a level, `?seconds=`, `?warm=`, `?seed=` and `?off=crowd,ao` exist for experiments.
- **`Graphics` (src/ui/graphics.ts)** got a small handle, no second system: `Graphics.current`, `benchAuto()`, `benchHold(level)`, `probingNow`, `probeTimes()`. They store nothing in `localStorage`. Auto's levels and thresholds are unchanged.
- **`src/host/main.ts`**: two lines at the bottom (the dynamic import).
- **`src/host/benchstats.ts`**: the pure part (statistics, software-renderer check, browser name, text report). 19 tests (`tests/bench-stats.test.ts`, `tests/bench-match.test.ts`).
- **`tools/bench.mjs`**: runs the page in headless Chromium on the real chip. It prints the renderer string the page itself reports, and refuses to report numbers when that names a software renderer.
- The simulation is never changed by the test: the same code runs the same match through `Match.step`.

## How it was measured

- **Machine:** Apple M1 Max (10 cores), macOS (Darwin 27.2.0). Date 2026-12-13.
- **Browser:** the full Chromium in `~/Library/Caches/ms-playwright/chromium-1248` (Chrome for Testing 156.0.8078.4), new headless mode, `--use-angle=metal --ignore-gpu-blocklist`. No window opens, the owner's own Chrome is not touched.
- **Renderer string the page reported:** `ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Max, Unspecified Version)`. `EXT_disjoint_timer_query_webgl2` was available. The launch was not refused and worked on the first try.
- **Production build** (`npx vite build`) served by `vite preview` on port 5203.
- **Per run:** 1.5 s warm-up left out, then 5 s (4 s for the switch experiments) measured. Every cell is the **median of 3 runs**, interleaved (A B C, A B C), never one level three times in a row.
- **Two kinds of run.**
  1. *60 Hz run:* the display's frame limit on, what a person sees. Every level held 60 frames a second at every size on this chip, so frame rate says nothing there; the table uses the cost columns.
  2. *Uncapped run* (`--disable-gpu-vsync --disable-frame-rate-limit`) **that waits for the chip after each frame** (reads one pixel back). Uncapped on its own is useless here: headless Chromium then runs the page at 500+ frames a second while the chip needs 3 to 5 ms a frame, so the page never waits for the chip and its frame interval is not the cost. `gl.finish()` is ignored by the browser, so the wait is made by a one-pixel `readPixels`.
- **Cost columns.** *Page thread* = match logic per step + movement solvers per step + the CPU side of drawing per frame (each simulation step is one 60 Hz frame). *Chip ms* = GPU time from timer queries around each drawing pass, summed. *Frame ms (uncapped)* = wall time per frame when the page waits for the chip.
- **Load on the machine was high the whole time** (two other builders and their browsers): load average 8.0 to 20.5, median 11.7 during the matrix, up to 52 afterwards. Differences below about 0.25 ms in the switch table are noise (several switches show small negative savings). Repeats of one cell differed by up to about 0.9 ms (Ultra 1440x810 ratio 1: 3.65, 4.53, 4.15 ms in three runs).
- **Two ways of measuring the chip disagree, and both are given.** The timer-query figure ("chip ms") is larger than the frame time of the uncapped run at the heavy levels (Ultra at 2880x1620: 12.05 ms by timer, 8.58 ms frame wall time, which includes a read-back round trip of about 2 ms that is also present at Minimum). The timers are probably inflated by the GPU clock state and by other processes using the same chip. Treat the timer as an upper estimate and the uncapped frame time as the plain throughput the page really reached; the truth for the chip alone is below both. Rankings agree between the two; absolute values do not.
- Other numbers are exact: draw calls, triangles, programs and texture counts come from `renderer.info` summed over all passes of one frame (`autoReset` off, because the film makes three render calls). Texture and target megabytes are estimates computed from sizes, not from the driver.

## Tables

Pixels drawn is the real drawing surface: the game limits the pixel ratio per level (0.7, 0.9 Low, 1.125 Medium, 1.5 High, 2 Ultra, never above the screen's own). "Budget left" is `1 − (the larger of page thread and chip timer) / 16.7 ms`, clamped at 0: it is the conservative one. The uncapped frame time column suggests more room at the heavy levels (see above).

### Page 1440x810, device pixel ratio 1 (a standard laptop window)

| Level | Pixels drawn | Chip ms (60 Hz run) | Chip ms (uncapped) | Frame ms (uncapped, incl. ~2 ms read-back floor) | Page thread ms | Budget left |
|---|---|---|---|---|---|---|
| Minimum | 1007x567 | 1.00 | 1.01 | 3.07 | 0.96 | 94% |
| Low | 1152x648 | 1.23 | 1.23 | 3.45 | 0.97 | 93% |
| Medium | 1440x810 | 1.62 | 1.64 | 4.04 | 1.02 | 90% |
| High | 1440x810 | 4.28 | 4.30 | 4.79 | 1.04 | 74% |
| Ultra | 1440x810 | 4.15 | 4.49 | 4.94 | 0.99 | 75% |

### Page 1440x810, device pixel ratio 2

| Level | Pixels drawn | Chip ms (60 Hz run) | Chip ms (uncapped) | Frame ms (uncapped) | Page thread ms | Budget left |
|---|---|---|---|---|---|---|
| Minimum | 1007x567 | 1.01 | 0.99 | 2.85 | 0.95 | 94% |
| Low | 1296x729 | 1.33 | 1.37 | 3.39 | 0.99 | 92% |
| Medium | 1620x911 | 2.11 | 1.89 | 4.11 | 1.00 | 87% |
| High | 2160x1215 | 7.50 | 7.74 | 6.26 | 1.07 | 55% |
| Ultra | 2880x1620 | 10.38 | 12.05 | 8.58 | 1.02 | 38% |

### Page 1920x1080, device pixel ratio 1

| Level | Pixels drawn | Chip ms (60 Hz run) | Chip ms (uncapped) | Frame ms (uncapped) | Page thread ms | Budget left |
|---|---|---|---|---|---|---|
| Minimum | 1344x756 | 1.14 | 1.32 | 3.34 | 1.05 | 93% |
| Low | 1536x864 | 1.53 | 1.63 | 3.75 | 1.01 | 91% |
| Medium | 1920x1080 | 2.31 | 2.38 | 4.85 | 0.92 | 86% |
| High | 1920x1080 | 5.55 | 6.49 | 5.56 | 0.99 | 67% |
| Ultra | 1920x1080 | 5.91 | 6.70 | 5.79 | 0.99 | 65% |

### Page 1920x1080, device pixel ratio 2

| Level | Pixels drawn | Chip ms (60 Hz run) | Chip ms (uncapped) | Frame ms (uncapped) | Page thread ms | Budget left |
|---|---|---|---|---|---|---|
| Minimum | 1344x756 | 1.19 | 1.32 | 3.45 | 0.98 | 93% |
| Low | 1728x972 | 1.81 | 1.92 | 4.41 | 1.01 | 89% |
| Medium | 2160x1215 | 2.23 | 2.77 | 5.41 | 0.98 | 87% |
| High | 2880x1620 | 10.15 | 10.91 | 7.98 | 1.07 | 39% |
| Ultra | 3840x2160 | 17.11 | 13.15 | 9.28 | 1.05 | 0% (timer) |

In the 60 Hz runs every cell held 60.0 frames a second with the slowest 1% at 16.8 ms and the longest frame 16.8 ms. The 4K Ultra cell shows the disagreement: the timer says 17.1 ms (over budget) while the page held 60 a second and ran at 107 a second uncapped.

### What is drawn, by level (same at every size)

| Level | Draw calls | Triangles | Programs (fresh page) | Textures | Geometry MB |
|---|---|---|---|---|---|
| Minimum | 57 | 161k | 12 | 50 | 8.7 |
| Low | 59 | 182k | 14 | 51 | 8.7 |
| Medium | 63 | 192k | 15 | 51 | 8.7 |
| High | 70 | 268k | 18 | 54 | 8.7 |
| Ultra | 70 | 350k | 18 | 54 | 8.7 |

Programs are counted on a fresh page per level; they only grow while one page walks the levels (33 after Auto's probe). The page thread cost does not change with level (about 1.0 ms per 60 Hz frame: match 0.09, movement 0.18, drawing 0.7 to 0.8). On this chip the **graphics chip is the limit, not the page thread**.

Memory (estimates): textures about **91.6 MB** at every level, of which the pitch (a 2808x1920 canvas, 27.4 MB with mip levels), the crowd (1024x768, 4 MB) and about 22 player kit textures of 1024x512 (2.7 MB each, about 59 MB; the sum fits). Drawing surface and film targets: 20 MB (Minimum) to 217 MB (Ultra at 2880x1620) to 385 MB (Ultra at 4K). Geometry 8.7 MB.

One card run with the passes timed separately (Ultra, 2880x1620, one run, timer): scene 3.29 ms, glow 2.97 ms, final composite 3.82 ms. High at 2160x1215: 2.22 / 1.81 / 2.30.

## What each part costs (one switched off at a time)

Page 1440x810, ratio 1, uncapped runs that wait for the chip, medians of 3 runs of 4 s. "Saves" = all-on minus switched-off. A switch removes the **drawing** of the part; its update still runs, so these are drawing costs. Hidden through camera layers (`?off=...`), so no source file changed. `ao` and `haze` edit the finishing shader's text; `bloom` skips the glow pass. Noise is about 0.25 ms.

| Switched off | Medium: frame ms saved | Medium: chip ms saved | High: frame | High: chip | Ultra: frame | Ultra: chip |
|---|---|---|---|---|---|---|
| (all on, ms) | 4.07 | 1.68 | 4.86 | 4.43 | 5.03 | 4.45 |
| players (22 bodies) | 1.23 | 0.45 | 1.10 | 0.27 | 1.15 | 0.21 |
| pitch (the lit turf plane) | 0.79 | 0.71 | 0.73 | 1.98 | 1.04 | 1.94 |
| lamps (4 point lights) | 0.66 | 0.50 | 0.47 | 1.19 | 0.70 | 1.33 |
| bloom (glow pass) | n/a | n/a | 0.15 | 1.25 | 0.37 | 1.14 |
| haze (in final shader) | n/a | n/a | 0.30 | 0.01 | 0.57 | 0.08 |
| ao (in final shader) | n/a | n/a | 0.20 | 0.12 | 0.47 | 0.12 |
| shafts (light cones) | 0.25 | 0.12 | 0.16 | 0.14 | 0.28 | 0.19 |
| crowd | 0.14 | 0.11 | -0.08 | -0.13 | 0.13 | -0.04 |
| shadows (blob and projected) | 0.14 | 0.05 | 0.19 | 0.12 | 0.20 | 0.15 |
| grass blades | n/a | n/a | -0.08 | -0.19 | 0.29 | 0.17 |
| floodlight masts and halos | 0.00 | -0.04 | 0.08 | 0.06 | 0.29 | 0.02 |
| bowl (terraces) | 0.19 | 0.11 | 0.07 | -0.01 | 0.27 | 0.03 |
| sky | 0.01 | 0.01 | -0.14 | -0.14 | 0.30 | 0.00 |
| goals | 0.11 | 0.01 | 0.11 | 0.07 | 0.30 | -0.03 |
| net | 0.10 | 0.01 | 0.00 | -0.07 | 0.17 | -0.12 |
| boards | 0.09 | 0.00 | 0.09 | -0.09 | 0.19 | -0.05 |
| **everything in the scene** (film still runs, empty) | 2.66 | 1.45 | 2.26 | 2.62 | 2.89 | 3.38 |

Draw calls with a part off: without players 70 becomes 26 (at High and Ultra), Medium 64 becomes 20. The "everything" row shows the fixed floor: a read-back round trip of about 2 ms (also in every Minimum cell) plus the empty film passes (about 1 ms or more at High/Ultra).

More facts from the level tables: film levels at the same pixel count (Medium → High, both 1440x810): chip 1.62 → 4.28 ms by the timer, 4.04 → 4.79 ms by the uncapped frame. Pixel count is the largest single factor: Ultra goes from 4.1 ms at 1440x810 to 10.4 ms at 2880x1620 (4 times the pixels, 2.5 times the cost) and to 17 ms at 3840x2160.

## The three most expensive things on screen

By both measures the same parts lead, in different order, and the two measures differ by about a factor of two (see "How it was measured"):

1. **The pitch, a full-screen lit `MeshStandardMaterial`**: 0.73 to 1.04 ms of frame time and 1.94 to 1.98 ms by the chip timer at High and Ultra (0.7 to 0.8 ms at Medium). It covers most of the screen and is shaded per pixel by the four floodlight point lights.
2. **The four floodlight point lights** that light the pitch, the players and the goals: 0.47 to 0.70 ms of frame time and 1.19 to 1.33 ms by the timer at High and Ultra (0.5 to 0.66 ms at Medium). It overlaps with item 1, so the two do not add up; the joint cost was not measured.
3. **The 22 players**: the largest saving in frame time (1.10 to 1.23 ms at every level) although the chip timer shows only 0.2 to 0.45 ms. They are 44 of the 70 draw calls, 0.3 ms of page thread, and about 59 MB of texture memory. Close behind by the chip timer: **the glow (bloom) pass**, 1.14 to 1.25 ms (0.15 to 0.37 ms by frame time), and the film's fixed floor of about 1 ms or more (HDR target, glow mips, composite).

Everything else is at or under noise (0.3 ms): crowd, shadows, grass, net, boards, sky, goals, terraces, masts, light shafts, AO and haze. Above all of them stands the **pixel count**: one step of pixel ratio costs more than every part above together.

## Recommendation: what to cut or make cheaper first

Savings are for this machine, at 1440x810, and were not tested as changes; they are the measured cost of the part, an upper bound for what removing it could give. Other machines may differ in order and size.

1. **Dynamic resolution** (already the plan, A2). The biggest lever by far: High at 2160x1215 cost 7.5 ms and Ultra at 2880x1620 cost 10.4 ms (timer), against 4.2 to 4.3 ms at 1440x810 for the same film. Dropping the drawing resolution by a step saves several milliseconds, more than any part below.
2. **Light the pitch cheaply.** Bake the floodlights' light into the pitch texture, or give the pitch an unlit material with the baked light, instead of four per-pixel point lights on a full-screen surface. Upper bound: the pitch's 0.7 to 1.0 ms (1.9 to 2.0 by timer) plus part of the lamps' 0.5 to 0.7 ms (1.2 to 1.3 by timer). The players and goals can keep one or two real lights (or a hemisphere light plus one directional light).
3. **Make the glow pass cheaper.** Quarter-size extract with a full mip chain costs 1.1 to 1.25 ms by timer (1.8 to 3.0 ms per pass at ratio 1.5 to 2 in the card runs). An eighth-size glow with fewer mip levels, or one that is folded into the final pass, should save about half; the final look needs a check.
4. **Merge each player into fewer draw calls** (44 of 70 calls), and share one kit texture per team rather than one per player (about 59 MB to a few MB; this saves memory, not frame time, on this chip). The CPU side of drawing is only 0.7 ms here, so this matters for weaker processors, which this report cannot speak for.
5. **Memory:** the pitch canvas at 24 pixels a metre is 27 MB; 12 pixels a metre would be about 7 MB (check the line quality). Tell the owner: at High and Ultra the scene is drawn into a half-float target that has no multisampling, while the canvas still allocates 4x multisampled buffers (about 36 bytes a pixel, 150+ MB at 2880x1620). Either the edge smoothing is lost on those levels or the memory is wasted; look at a close picture before deciding.

Not worth touching first (all under noise): crowd, shadows, grass, net, boards, sky, terraces, masts, light shafts, AO, haze.

## What could not be measured

- Any other machine, any integrated or older graphics chip, Windows (Direct3D), Safari, Firefox, a phone. `EXT_disjoint_timer_query_webgl2` does not exist in Safari, so the card prints "not measurable in this browser" there and relies on frame rate.
- A real visible window with the real display refresh (headless composites differently), and thermal throttling over a long match.
- The cost of the work that updates each part (the switches remove only the drawing). The match logic and the movement are small here (0.09 and 0.18 ms a step).
- Exact chip time. The timer and the uncapped frame time differ by about 2x at heavy levels; absolute chip numbers should be read as a range.
- Everything was run while the machine was heavily loaded by other builders; the orchestrator should repeat it on a quiet machine.

## How to repeat

```
npx vite build
node tools/bench.mjs card --bench 1 --vsync on --dpr 2 --shot /tmp/card.png     # the page as a friend sees it
node tools/bench.mjs card --bench all --vsync on --shot /tmp/all.png             # every level
node tools/bench.mjs matrix --sizes 1440x810,1920x1080 --dprs 1,2 --repeats 3 --seconds 5 --vsync both --out docs/plans/speed-m6-data/matrix.json
node tools/bench.mjs switches --size 1440x810 --dpr 1 --levels Medium,High,Ultra --repeats 3 --seconds 4 --vsync off --out docs/plans/speed-m6-data/switches.json
```

The port is 5203 (`--port` or `SHOTS_PORT`). The run logs of this report are in `docs/plans/speed-m6-data/` (`matrix.txt`, `switches.txt`); the commands above write the full json again. To get the match for a friend: open `?bench=1` on the test link.
