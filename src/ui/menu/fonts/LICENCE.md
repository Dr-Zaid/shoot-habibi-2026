# Fonts used by the menus

Both are under the SIL Open Font License 1.1 (free to use, change and share, public and monetised games included; the files themselves may not be sold on their own). The full texts are beside this note.

| File | Font | Source | What was changed |
| --- | --- | --- | --- |
| `lalezar-latin.woff2` | Lalezar Regular, Copyright 2015 The Lalezar Project Authors | github.com/google/fonts, `ofl/lalezar` | Cut down to the Latin letters the game uses, saved as WOFF2 |
| `rubik-latin.woff2` | Rubik (weights 400 to 800), Copyright 2015 The Rubik Project Authors | github.com/google/fonts, `ofl/rubik` | The same, and the lightest and heaviest weights removed |
| `lalezar-arabic.woff2` | Lalezar Regular (same font as above) | `ofl/lalezar/Lalezar-Regular.ttf` in github.com/google/fonts, fetched 2026-12-13 | Cut down to the Arabic block (U+0600 to 06FF, U+0750 to 077F, the two presentation-form blocks, the zero-width joiners and marks), every layout feature kept (`--layout-features='*'`, so the letters join), saved as WOFF2 |
| `rubik-arabic.woff2` | Rubik (same font as above, weights 300 to 900 kept) | `ofl/rubik/Rubik[wght].ttf` in github.com/google/fonts, fetched 2026-12-13 | The same Arabic cut, every layout feature kept |

Both families' Arabic letters are in the same upstream files and under the same licence (the `OFL.txt` upstream is identical to the two texts beside this note; `METADATA.pb` says `license: "OFL"`). They were cut with fontTools `pyftsubset` (`--unicodes=U+0600-06FF,U+0750-077F,U+FB50-FDFF,U+FE70-FEFF,U+200C-200F,U+25CC,U+00A0,U+060C,U+061B,U+061F --layout-features='*' --flavor=woff2`). The style sheets load them with `unicode-range`, so a player who never sees an Arabic letter never downloads them. The phone page (`src/pad/pad.css`) uses the same two files.

`../logo.svg` was drawn for this game from Lalezar's letter shapes (the licence allows that) with our own dots, ball and ribbon.
