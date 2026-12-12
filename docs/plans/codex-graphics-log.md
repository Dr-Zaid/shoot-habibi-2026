# Graphics work log

## 1. Graphics settings · 2026-12-13

- Added a persisted Auto, Low, Medium and High choice in both lobbies. Auto samples each resolution after warm-up and selects the highest near 60 fps. Backtick shows the active level and measured ms/frame. Files are `index.html`, `src/ui/graphics.ts`, `src/render/stage.ts` and the graphics capture in `tools/shots.mjs`.
- Reviewed `making-of/stages/06-graphics/shots/00-before/` and `01-settings-final/` under the same shots directory. The lobby fits at 1440 × 810. The capture checked backtick, Medium after reload and all three canvas widths at 2× pixel density.
- Auto measured Low 83.34, Medium 102.06 and High 170.00 ms/frame at kickoff and selected Low. Headless Chromium used SwiftShader. These are software timings. The integrated GPU target remains unverified.
- `npm run verify:fast` passed (511 tests plus 2 timing tests). Vite production build passed using a fresh output directory, with the existing large chunk warning. Budget check passed at 89,335 bytes for movement and 20,584 for the body. The whole build was under 1.1 MB. No new chunk. Full `npm run verify` reserved for the orchestrator because of the two fixed-port tests.

## 2. Floodlights and shadows · 2026-12-13

- Replaced the camera-following shadow map with four corner towers and point lights. One instanced draw projects soft silhouettes from the animated joints. Low uses one lamp for shadows, Medium an opposing pair and High all four. Files are `src/render/stadium/{floodlights,shadows}.ts`, `src/render/{stage,players}.ts` and `tools/shots.mjs`. No changes needed in simulation, motion, skinning or the game camera.
- Reviewed `making-of/stages/06-graphics/shots/02-lights-final/`. Images 03–05 show 1, 2 and 4 shadows per player at the match camera. Images 06–07 show them changing with the stride. Image 08 shows all four towers. The headless check counted 22, 44 and 88 projections for 22 players, four lights at each level and no shader or page errors.
- At 1440 × 810 and 2× pixel density, Auto picked Low. Low, Medium and High took 69.45, 85.01 and 141.67 ms/frame in SwiftShader. CPU projection alone averaged 0.0059, 0.0044 and 0.0075 ms over 1,000 iterations. The integrated GPU target of 60 fps at Medium is unverified.
- `npm run verify:fast` passed (511 tests plus 2 timing tests). Vite production build passed with the existing large chunk warning. Size checks passed at 89,335 bytes for movement and 20,587 for the body. All built files total 1,019,747 bytes. No new chunk. The fresh production output was copied to `dist/` and compared byte for byte. Full `npm run verify` stays with the orchestrator per the fixed-port rule.

## Broadcast graphics pass · 2026-12-13

Each task uses a new Vite output folder because the local sandbox blocks clearing the default output directory. Command sequence for a capture named D:

```sh
npx vite build --outDir making-of/build-D
node tools/check-budgets.mjs making-of/build-D
SHOTS_PORT=5293 SHOTS_DIST=making-of/build-D node tools/shots.mjs making-of/stages/06-graphics/shots/D graphics
npm run verify:fast
```

All frame times below are Auto samples at kickoff in a 1120 × 630 viewport at DPR 2, using headless Chromium with CPU rasterization. They include browser scheduling and machine load. The integrated GPU target requires a separate hardware run. The captures check all four resolutions and the number of lights and shadows. No fixed-port end-to-end tests, downloaded assets or new output chunks.

### 03-grade · Add Ultra, HDR filmic lighting, bloom and contact occlusion

High and Ultra use a floating-point target, depth occlusion, bloom and a cool night grade. Low and Medium use the direct ACES path. Checked front and back lamp spill and foot and ball contact.

Reviewed `making-of/stages/06-graphics/shots/03-grade/` (match 03–06, wide 07–10, pitch level 11). SwiftShader ms/frame — Low 254.17   Medium 287.47   High 327.77   Ultra 583.25. `verify:fast` passed (511 + 2), Vite build passed (large chunk warning), size checks passed. Movement 89335 B, body 20588 B, all files 1,030,692 B.

### 04-stadium · Build a two-tier night stadium with a folded roof and light shafts

Two decks wrap around all four sides. The camera shows the lower terrace above the far touchline. Fixed a perimeter seam visible in the initial screenshots. Low omits shafts, Medium draws four and High and Ultra eight.

Reviewed `making-of/stages/06-graphics/shots/04-stadium/` (match 03–06, wide 07–10, pitch level 11). SwiftShader ms/frame — Low 1016.60   Medium 966.60   High 411.10   Ultra 558.25. `verify:fast` passed (511 + 2), Vite build passed (large chunk warning), size checks passed. Movement 89335 B, body 20588 B, all files 1,035,015 B.

### 05-grass · Shade cut turf, wet highlights, worn goalmouths and close grass blades

Generated a multi-scale fibre texture and painted lines from field dimensions. High and Ultra add 65,536 and 147,456 blade triangles. Reviewed goalmouth 12 and softened the visible grid in the first close-up. Overlapping early checks hit a keeper timeout and a 19.27 ms GC pause. The isolated retry with five workers passed unchanged limits. Subsequent runs use five workers.

Reviewed `making-of/stages/06-graphics/shots/05-grass/` (match 03–06, wide 07–10, pitch level 11). SwiftShader ms/frame — Low 1533.30   Medium 1133.30   High 833.30   Ultra 2216.60. `verify:fast` passed (511 + 2), Vite build passed (large chunk warning), size checks passed. Movement 89335 B, body 20588 B, all files 1,038,625 B.

### 06-crowd · Fill both decks with instanced animated supporters in team colours

Low draws 10,395, Medium 15,593 and High and Ultra 20,791 supporters. The camera-facing figures use a generated atlas. Checked images 13–15 as a simulated shot raised the home reaction from 0.08 through 0.69 to 1.00.

Reviewed `making-of/stages/06-graphics/shots/06-crowd/` (match 03–06, wide 07–10, pitch level 11). SwiftShader ms/frame — Low 300.00   Medium 349.97   High 405.57   Ultra 949.95. `verify:fast` passed (511 + 2), Vite build passed (large chunk warning), size checks passed. Movement 89335 B, body 20588 B, all files 1,042,945 B.

### 07-boards · Wrap the pitch in animated placeholder LED panels

Generated 32 alternating panels with a moving light sweep, a diagonal colour change and filtered LED dots. Only YOUR AD HERE is displayed. Checked readability at midfield and animation across captures 13 and 14.

Reviewed `making-of/stages/06-graphics/shots/07-boards/` (match 03–06, wide 07–10, pitch level 11). SwiftShader ms/frame — Low 433.30   Medium 574.95   High 833.20   Ultra 1149.90. `verify:fast` passed (511 + 2), Vite build passed (large chunk warning), size checks passed. Movement 89335 B, body 20588 B, all files 1,045,160 B.

### 08-net · Simulate net impacts across a pinned spring lattice

Both goals now have shared knots at the seams, supporting rails and a sagging roof. Reviewed 13–18 on a 26 m/s strike. Maximum sampled displacement was 0.677 m, falling to 0.006 m by step 105. The ball and scoring remain authoritative in the simulation.

Reviewed `making-of/stages/06-graphics/shots/08-net/` (match 03–06, wide 07–10, pitch level 11). SwiftShader ms/frame — Low 541.65   Medium 799.95   High 883.30   Ultra 1549.90. `verify:fast` passed (511 + 2), Vite build passed (large chunk warning), size checks passed. Movement 89335 B, body 20588 B, all files 1,046,092 B.

### 09-players · Shade skin, hair, kit fabric and boots under the floodlights

Checked six front and back looks and faces in sheets 13 and 14, plus the match and running pose. All detail follows undeformed local coordinates. No changes to geometry, bones or weights.

Reviewed `making-of/stages/06-graphics/shots/09-players/` (match 03–06, wide 07–10, pitch level 11). SwiftShader ms/frame — Low 272.23   Medium 305.53   High 416.65   Ultra 583.30. `verify:fast` passed (511 + 2), Vite build passed (large chunk warning), size checks passed. Movement 89335 B, body 22950 B, all files 1,048,454 B.
