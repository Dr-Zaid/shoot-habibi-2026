/**
 * What a squad wears, as pictures the shaders read: one row of colours a player, the shirts' patterns (the same pattern code the
 * first bodies and the menus use, src/render/kits.ts), and every number and name in one picture.
 */
import * as THREE from 'three';
import { contrastRatio, patternAmount, PATTERN_COVERAGE, type MatchLook } from '../kits';
import type { HeadsMeta } from './cast';
import type { Person } from './people';

/** Columns of the row of colours: red, green, blue in linear light, and one number beside each. */
export const ROW = { skin: 0, hair: 1, iris: 2, shirt: 3, trim: 4, shorts: 5, socks: 6, boots: 7, number: 8, edge: 9, stripe: 10, hoop: 11, glove: 12, backing: 13 } as const;
export const ROW_LENGTH = 14;

/** The numbers' picture: five across, five down; each cell is this many metres of shirt, wide and high, and its middle is this far above the spot. */
export const CELLS = 5;
export const CELL_METRES = 0.42;
export const CELL_PX = 320;

/** The shirt's pattern stack: for each side its body and its sleeves. */
const PATTERN_W = 512;
const PATTERN_H = 256;

const channels = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];

/** The colour round a number: none when the number stands out from all of the shirt by itself, else the one that frames it best. */
export function numberEdge(look: Pick<MatchLook, 'kit' | 'shirtPattern'>): string | null {
  const number = look.kit.number;
  const under = look.shirtPattern ? [look.shirtPattern.main, look.shirtPattern.second] : [look.kit.shirt];
  const weakest = Math.min(...under.map((c) => contrastRatio(number, c)));
  const busy = !!look.shirtPattern && PATTERN_COVERAGE[look.shirtPattern.pattern] > 0.2;
  if (weakest >= 4.5 && !busy) return null;
  return ['#ffffff', '#101318'].reduce((a, b) => (contrastRatio(number, b) > contrastRatio(number, a) ? b : a));
}

/** Patterns that run through a number: on these it sits on a plain patch of the shirt's own colour, a little wider than its rim. */
const BUSY = new Set(['stripes', 'hoops', 'sash', 'halves', 'chevrons', 'pinstripes']);

/** The plain colour a number sits on where the pattern behind it is busy (the one of the shirt's two it stands out from best), or null. */
export function numberBacking(look: Pick<MatchLook, 'kit' | 'shirtPattern'>): string | null {
  const s = look.shirtPattern;
  if (!s || !BUSY.has(s.pattern)) return null;
  const number = look.kit.number;
  return contrastRatio(number, s.main) >= contrastRatio(number, s.second) ? s.main : s.second;
}

export function rows(looks: readonly MatchLook[], people: readonly Person[], heads: HeadsMeta): THREE.DataTexture {
  const data = new Float32Array(ROW_LENGTH * looks.length * 4);
  const c = new THREE.Color();
  looks.forEach((look, i) => {
    const me = people[i]!;
    const head = heads.heads[me.head]!;
    const put = (col: number, hex: string, beside: number) => { c.set(hex); data.set([c.r, c.g, c.b, beside], (i * ROW_LENGTH + col) * 4); };
    const layer = (name: string) => heads.masks.names.indexOf(name);
    const { kit } = look;
    const trim = kit.trim ?? kit.shirt;
    const edge = numberEdge(look);
    const differs = (a: string, b: string, other: string) => (contrastRatio(a, b) < 1.25 ? other : b);
    put(ROW.skin, me.skin, heads.skins.indexOf(head.skin));
    put(ROW.hair, me.hair, layer(`cut-${me.cut}`));
    put(ROW.iris, me.iris, me.beard === 'none' ? -1 : layer(`beard-${me.beard}`));
    put(ROW.shirt, kit.shirt, look.shirtPattern ? (look.side ?? 0) * 2 : -1);
    put(ROW.trim, trim, heads.masks.names.findIndex((n) => n.startsWith('brow-')) + head.brow);
    put(ROW.shorts, kit.shorts, head.browStrength);
    put(ROW.socks, kit.socks, i);
    put(ROW.boots, kit.boots, edge ? 1 : 0);
    const backing = numberBacking(look);
    put(ROW.number, kit.number, backing ? 1 : 0);
    put(ROW.backing, backing ?? kit.shirt, 0);
    put(ROW.edge, edge ?? kit.number, 0);
    put(ROW.stripe, differs(kit.shorts, kit.shirt, trim), 0);
    put(ROW.hoop, differs(kit.socks, trim, kit.shorts), heads.cuts[me.cut].curly ? 0.45 : 0.7); // curls hold shadow: darker from a distance
    put(ROW.glove, contrastRatio(kit.shirt, '#eef0f2') > 1.6 ? '#eef0f2' : '#23272e', look.keeper ? 1 : 0);
  });
  const t = new THREE.DataTexture(data, ROW_LENGTH, looks.length, THREE.RGBAFormat, THREE.FloatType);
  t.needsUpdate = true;
  return t;
}

export function patterns(looks: readonly MatchLook[]): THREE.DataArrayTexture {
  const data = new Uint8Array(PATTERN_W * PATTERN_H * 4 * 4).fill(255);
  for (const side of [0, 1]) {
    const shirt = looks.find((l) => (l.side ?? 0) === side && l.shirtPattern)?.shirtPattern;
    if (!shirt) continue;
    const a = channels(shirt.main);
    const b = channels(shirt.second);
    for (const sleeve of [0, 1]) {
      const at = (side * 2 + sleeve) * PATTERN_W * PATTERN_H * 4;
      for (let y = 0; y < PATTERN_H; y++) for (let x = 0; x < PATTERN_W; x++) {
        const du = (x + 0.5) / PATTERN_W;
        const up = ((y + 0.5) / PATTERN_H) * 0.5;
        let t: number;
        if (!sleeve) t = patternAmount(shirt.pattern, du > 0.5 ? du - 1 : du, up, 1 / PATTERN_W, 0.5 / PATTERN_H);
        // hoops go on round the arms; a shirt in halves has a sleeve of each colour (the shader takes the left one from here)
        else t = shirt.pattern === 'hoops' ? patternAmount('hoops', 0, up + 0.1, 1 / PATTERN_W, 0.5 / PATTERN_H) : shirt.pattern === 'halves' ? (du > 0.5 ? 1 : 0) : 0;
        const o = at + (y * PATTERN_W + x) * 4;
        for (let c = 0; c < 3; c++) data[o + c] = a[c]! * (1 - t) + b[c]! * t;
      }
    }
  }
  const t = new THREE.DataArrayTexture(data, PATTERN_W, PATTERN_H, 4);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

const FONT = '"Helvetica Neue", "Arial Black", Arial, sans-serif';

/**
 * Every number (with the name over it) in one picture: red where the figure is, green a little wider all round (the rim), blue wider still
 * round the number only (the plain patch on a busy shirt). Each cell keeps a clear border, so the far, blurred versions of the picture
 * do not carry one cell into the next.
 */
export function numbers(looks: readonly MatchLook[]): THREE.Texture {
  const S = CELLS * CELL_PX;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, S, S);
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.lineJoin = 'round';
  g.globalCompositeOperation = 'lighter';
  const write = (text: string, x: number, y: number, size: number, most: number, stretch: number, rim: number, patch: number) => {
    g.save();
    g.font = `900 ${size}px ${FONT}`;
    const w = g.measureText(text).width;
    g.translate(x, y);
    g.scale(Math.min(1, most / w), stretch);
    g.fillStyle = '#f00';
    g.fillText(text, 0, 0);
    g.strokeStyle = g.fillStyle = '#0f0';
    g.lineWidth = rim * 2;
    g.strokeText(text, 0, 0);
    if (patch > 0) {
      g.strokeStyle = g.fillStyle = '#00f';
      g.lineWidth = patch * 2;
      g.fillText(text, 0, 0);
      g.strokeText(text, 0, 0);
    }
    g.restore();
  };
  looks.forEach((look, i) => {
    const [x, y] = [(i % CELLS) * CELL_PX, Math.floor(i / CELLS) * CELL_PX];
    g.save();
    g.beginPath();
    g.rect(x + 2, y + 2, CELL_PX - 4, CELL_PX - 4);
    g.clip();
    if (look.name) write(look.name.toUpperCase(), x + CELL_PX / 2, y + 52, 46, CELL_PX * 0.6, 1, 3, 0); // across the shoulder blades, not round the sides
    write(String(look.number), x + CELL_PX / 2, y + CELL_PX - 38, 256, CELL_PX * 0.74, 1.06, 12, 20); // the patch stays clear of the name and of the cell's border
    g.restore();
  });
  const px = g.getImageData(0, 0, S, S).data;
  const rgba = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    const r = px[i * 4]!, gg = Math.max(r, px[i * 4 + 1]!);
    rgba.set([r, gg, Math.max(gg, px[i * 4 + 2]!), 255], i * 4);
  }
  const t = new THREE.DataTexture(rgba, S, S, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}
