# Graphics work log

## 1. Graphics settings · 2026-12-13

- Added a persisted Auto, Low, Medium and High choice in both lobbies. Auto samples each resolution after warm-up and selects the highest near 60 fps. Backtick shows the active level and measured ms/frame. Files are `index.html`, `src/ui/graphics.ts`, `src/render/stage.ts` and the graphics capture in `tools/shots.mjs`.
- Reviewed `making-of/stages/06-graphics/shots/00-before/` and `01-settings-final/` under the same shots directory. The lobby fits at 1440 × 810. The capture checked backtick, Medium after reload and all three canvas widths at 2× pixel density.
- Auto measured Low 83.34, Medium 102.06 and High 170.00 ms/frame at kickoff and selected Low. Headless Chromium used SwiftShader. These are software timings. The integrated GPU target remains unverified.
- `npm run verify:fast` passed (511 tests plus 2 timing tests). Vite production build passed using a fresh output directory, with the existing large chunk warning. Budget check passed at 89,335 bytes for movement and 20,584 for the body. The whole build was under 1.1 MB. No new chunk. Full `npm run verify` reserved for the orchestrator because of the two fixed-port tests.
