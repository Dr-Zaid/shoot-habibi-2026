# Fonts of the phone page

- `lalezar.woff2`: [Lalezar](https://github.com/BornaIz/Lalezar) by the Lalezar Project Authors. Latin letters only.
- `rubik.woff2`: [Rubik](https://github.com/googlefonts/rubik) by the Rubik Project Authors. Latin letters only, weights 400 to 800 in one file.

Both are under the SIL Open Font License 1.1 (`lalezar-OFL.txt`, `rubik-OFL.txt`), which allows use, embedding and redistribution, also in a paid or public product, as long as the licence travels with the files and the fonts are not sold by themselves. The files are Google Fonts' own Latin subsets (2026-12-13), unchanged.

The Arabic letters for the same two families are not copied here: the phone page loads `src/ui/menu/fonts/lalezar-arabic.woff2` and `rubik-arabic.woff2` (their sources and licence are in that folder's `LICENCE.md`), and only when an Arabic letter is drawn.
