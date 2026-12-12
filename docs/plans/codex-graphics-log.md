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
