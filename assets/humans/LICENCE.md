# Where these files come from

Every file here is built by `tools/humans/build-body.mjs` and `tools/humans/build-heads.mjs`. Inputs and checksums: `tools/humans/sources.json`. Licences read at the source on 2026-12-13 (each MakeHuman file used states CC0 in its own header).

| File | Made from | Author | Licence |
| --- | --- | --- | --- |
| `body.bin` (arms, hands, knees), `heads.bin` (the 14 heads and necks, their weights) | MakeHuman base mesh, shape targets (face families, expression units, details) and bone weights, [makehuman/data](https://github.com/makehumancommunity/makehuman/tree/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data) | MakeHuman team: Data Collection AB, Joel Palmius, Jonas Hauquier | [CC0 1.0](https://github.com/makehumancommunity/makehuman/blob/master/LICENSE.md) |
| `body.bin` (shirt) | Shape and unwrapping of `male_casualsuit04`, recut and draped here. None of its pictures are used | MakeHuman team, as above | CC0 1.0, [system assets pack](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html) |
| `body.bin` (boots) | Shape and unwrapping of `shoes02`, reshaped here. None of its pictures are used | MakeHuman team, as above | CC0 1.0, same pack |
| `kit-form.webp` (part of the folds) | The relief picture of `male_casualsuit06`, read onto our own shirt and shorts. Its colour picture is not used | MakeHuman team, as above | CC0 1.0, same pack |
| `heads.bin` (brow and lash strips), `strands.webp` (right quarter), `masks.webp` (brow layers) | `eyebrow001`, `eyebrow004`, `eyebrow008`, `eyebrow009`, `eyebrow012`, `eyelashes01` | MakeHuman team, as above | CC0 1.0, same pack |
| `skin-youngA.webp`, `skin-youngB.webp`, `skin-oldA.webp`, `skin-darkA.webp`, `skin-darkB.webp` | The skins `young_caucasian_male`, `young_caucasian_male2`, `middleage_caucasian_male` with `old_caucasian_male`, `young_african_male`, `middleage_african_male`: cut down to the parts that show, the painted hair taken off, recoloured into shares of the player's own tone and repainted here | MakeHuman team, as above | CC0 1.0, same pack |
| `body.bin` (shorts, socks, studs, the goalkeeper's sleeves and gloves), `heads.bin` (eyes, hair strips, haircut and beard depths), `strands.webp` (strands), `eye.webp`, `hairtile.webp`, `masks.webp` (hairlines, beards, lips), the rest of `kit-form.webp`, `kit-zones.webp`, `pores.webp`, `knit.webp` | Drawn by this project's own code | Shoot Habibi 2026 | MIT, like the rest of the repository |

CC0 asks for no credit; this note is here so anyone can check. Every person is invented: no real person was used as a model for any head. The shirt carries no real club's design, crest, maker's mark or sponsor.
