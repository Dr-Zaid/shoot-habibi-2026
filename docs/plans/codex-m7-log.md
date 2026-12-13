
## 1. Give players individual strides, balance and reactions · 2026-12-13

Adjusted foot placement on starts, stops, turns and strikes. Added pace and height variation, fatigue, incoming pass checks, off-ball scans, possession loss and a braced recovery. Compared 13 sheets with `01-before/`. All 1,145 tests passed.

Reviewed headless captures in `making-of/stages/07-codex/shots/01-after/`. Frame ms on M1 Max at 1440×810, DPR 1, uncapped, Minimum through Ultra in order — 3.61 / 2.95 / 3.73 / 4.13 / 4.46. Fast verification including timing, production build and chunk budgets passed.

## 2. Animate shot finishes, distribution and official signals · 2026-12-13

Chip and open side-foot finishes, lower keeper release, drop to long kick, official arm motion and a full flag arc. Finesse preview uses curl. Official integration and the change from a hand roll to a foot pass depend on Claude’s hooks requested on the board. Use `framed-flag` for the full view.

Reviewed headless captures in `making-of/stages/07-codex/shots/02-after/`. Frame ms on M1 Max at 1440×810, DPR 1, uncapped, Minimum through Ultra in order — 3.48 / 2.91 / 3.64 / 4.24 / 4.17. Fast verification including timing, production build and chunk budgets passed.

## 3. Refine goalkeeper set steps, reach and dive recovery · 2026-12-13

Alternating set steps, toe roll, limited lateral hip reach, paired punch support, grip and side landing. Reviewed 13 sequences in both views. A 5.58 ms timing spike failed one run. Full fast suite passed on rerun.

Reviewed headless captures in `making-of/stages/07-codex/shots/03c-after/`. Frame ms on M1 Max at 1440×810, DPR 1, uncapped, Minimum through Ultra in order — 3.61 / 3.21 / 3.91 / 4.29 / 4.31. Fast verification including timing, production build and chunk budgets passed.

## 4. Shape floodlight falloff, turf colour and sole shadows · 2026-12-13

Matched turf and player light decay at midfield, varied the cut and sheen, rotated boot shadows along the sole and adjusted haze, leather and skin. Reviewed four angles at Minimum, Medium and Ultra.

Reviewed headless captures in `making-of/stages/07-codex/shots/04-after/`. Frame ms on M1 Max at 1440×810, DPR 1, uncapped, Minimum through Ultra in order — 3.50 / 2.99 / 3.78 / 4.09 / 4.56. Fast verification including timing, production build and chunk budgets passed.

## 5. Vary jawlines, expression, hand proportions and kit folds · 2026-12-13

Local jaw shaping, exertion and focus, keeper expression, hair highlights, skin shading, wrist shape, glove padding, sock ribbing and boot finish. Close shirts follow shoulder rotation. Checked face, lineup, sprint, keeper and match views.

Reviewed headless captures in `making-of/stages/07-codex/shots/05-after/`. Frame ms on M1 Max at 1440×810, DPR 1, uncapped, Minimum through Ultra in order — 3.44 / 2.95 / 3.57 / 4.19 / 4.23. Fast verification including timing, production build and chunk budgets passed.

## 6. Stagger supporter reactions and tune net impact · 2026-12-13

Varied silhouettes, one-arm cheers, section jumps and central attack response. Added concourse and aisle detail. Shot speed changes net impulse spread and displacement controls damping. Checked 12 stadium views and six net frames at 26 m/s, peak sampled stretch 0.762 m, final 0.011 m.

Reviewed headless captures in `making-of/stages/07-codex/shots/06-after/`. Frame ms on M1 Max at 1440×810, DPR 1, uncapped, Minimum through Ultra in order — 3.52 / 3.04 / 3.60 / 4.31 / 4.23. Fast verification including timing, production build and chunk budgets passed.

## 7. Frame active players and ease goal camera moves · 2026-12-13

Live play fits all active players, with a slower pan and goal-line framing. Dedicated set pieces and replay cuts retain their subject views. Wrapped scorer turns and eased the push-in and goalmouth tracking. Both goal directions reviewed. `07c-after` has the same source at three aspect ratios, 2,970 player and 135 ball samples with zero misses.

Reviewed headless captures in `making-of/stages/07-codex/shots/07d-after/`. Frame ms on M1 Max at 1440×810, DPR 1, uncapped, Minimum through Ultra in order — 4.18 / 3.52 / 3.93 / 4.35 / 4.50. Fast verification including timing, production build and chunk budgets passed.

## 8. Fit the camera in one pass and measure graphics scaling · 2026-12-13

Reused framing vectors, solved screen bounds directly and paired timing samples with live draws. Reviewed all levels and settled resize captures, with no misses in 2,970 player and 135 ball projections. At 1080p DPR 2, Auto dropped to 50% under work 360 and recovered to 100%. Work 1800 stalled at 4 fps with no reduction, reported to Claude in SYNC. These synthetic tests do not establish performance on a weak laptop. Build 6.9 MiB.

Reviewed headless captures in `making-of/stages/07-codex/shots/08-after/`. Frame ms on M1 Max at 1440×810, DPR 1, uncapped, Minimum through Ultra in order — 4.02 / 3.59 / 3.92 / 4.37 / 4.35. Fast verification including timing, production build and chunk budgets passed.
