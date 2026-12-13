/**
 * The looks the game page draws. Practice mode has two, one per controller: Player 1 in blue, Player 2 in red (the colours
 * the game has always used for them, also the edge arrows), each with shorts that stand out from the shirt. A match has 22,
 * made from the two team files.
 *
 * What a match is drawn from (any two of the eight teams, or the two test teams):
 * - The kits: the home side always plays in its home kit. The away side plays in its own first kit unless that clashes with the
 *   home side's (`kitsClash`), then in its second. The two keepers each get a kit that is plain and far from both outfield kits
 *   and from each other (`resolveKits`).
 * - The faces: a player whose file has a `look` is drawn from it (skin, hair, beard, build); a player without one (the test teams)
 *   gets a fixed mix of the team, the slot and the shirt number, so it is the same every match. The height is always the file's.
 * - Patterns (stripes, hoops, sash, halves, gradient, chevrons, pinstripes) are drawn in code: the body paints its shirt in one flat
 *   colour, so `applyKitPattern(body)` paints the pattern over the torso picture of a built body. Nothing is downloaded.
 *   `drawShirt` draws the same shirt flat, for menus and sheets.
 * Invented colours and numbers; nobody here is a real player. All are inside the heights and builds the solver is tested for.
 */
import type { Kit, KitPattern, PlayerLook, Team } from '../data/team';
import { peopleOf, type Person } from './human/people';
import { BEARD_STYLES, BUILD_RANGE, HAIR_STYLES, HEIGHT_RANGE, SKIN_TONES, type Character, type CharacterLook, type KitColours } from './character';

export const PLAYER_LOOKS: readonly [CharacterLook, CharacterLook] = [
  {
    // the review page's reference body (1.80 m, build 1), in a blue shirt and white shorts
    skin: SKIN_TONES.tan,
    hair: 'short',
    hairColour: '#2b1b12',
    beard: 'stubble',
    build: 1,
    height: 1.8,
    kit: { shirt: '#3b82f6', trim: '#ffffff', shorts: '#f4f6fa', socks: '#3b82f6', boots: '#14161b', number: '#ffffff' },
    number: 8,
  },
  {
    // taller and broader, dark curls and a goatee, in a red shirt and black shorts
    skin: SKIN_TONES.brown,
    hair: 'curlyTop',
    hairColour: '#16100c',
    beard: 'goatee',
    build: 1.06,
    height: 1.86,
    kit: { shirt: '#ef4444', trim: '#ffffff', shorts: '#15171c', socks: '#ef4444', boots: '#f2f2f2', number: '#ffffff' },
    number: 10,
  },
];

// ------------------------------------------------------------------------------------------------ colour maths

type Lab = readonly [number, number, number];

const hexToRgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const toHex = (r: number, g: number, b: number): string =>
  `#${[r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
const lin = (c: number): number => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const unlin = (l: number): number => 255 * (l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055);

/** Mix two '#rrggbb' colours in linear light; `t` is the share of `b`. */
export function mixColours(a: string, b: string, t: number): string {
  const ra = hexToRgb(a);
  const rb = hexToRgb(b);
  const m = ra.map((v, i) => unlin(lin(v) * (1 - t) + lin(rb[i] as number) * t)) as [number, number, number];
  return toHex(m[0], m[1], m[2]);
}

/** CIE L*a*b* (D65) of a '#rrggbb' colour. */
export function toLab(hex: string): Lab {
  const [r, g, b] = hexToRgb(hex).map(lin) as [number, number, number];
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** How far apart two colours look (CIE76 delta E: about 2 is just noticeable, 25 is plainly a different colour). */
export function colourDistance(a: string, b: string): number {
  const p = toLab(a);
  const q = toLab(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/**
 * How far apart two colours look by CIEDE2000, which follows the eye better than `colourDistance` in the blues and purples (CIE76 calls
 * a purple and a blue far apart that a player at match distance cannot tell apart).
 */
export function deltaE2000(a: string, b: string): number {
  const [L1, a1, b1] = toLab(a);
  const [L2, a2, b2] = toLab(b);
  const rad = Math.PI / 180;
  const p7 = (c: number) => Math.sqrt(c ** 7 / (c ** 7 + 25 ** 7));
  const G = 0.5 * (1 - p7((Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2));
  const ap1 = (1 + G) * a1;
  const ap2 = (1 + G) * a2;
  const C1 = Math.hypot(ap1, b1);
  const C2 = Math.hypot(ap2, b2);
  const hue = (x: number, y: number) => (x === 0 && y === 0 ? 0 : (Math.atan2(y, x) / rad + 360) % 360);
  const h1 = hue(ap1, b1);
  const h2 = hue(ap2, b2);
  let dh = h2 - h1;
  if (C1 * C2 === 0) dh = 0;
  else if (dh > 180) dh -= 360;
  else if (dh < -180) dh += 360;
  const dH = 2 * Math.sqrt(C1 * C2) * Math.sin((dh / 2) * rad);
  const L = (L1 + L2) / 2;
  const C = (C1 + C2) / 2;
  let h = h1 + h2;
  if (C1 * C2 !== 0) h = (Math.abs(h1 - h2) > 180 ? h + (h < 360 ? 360 : -360) : h) / 2;
  const T = 1 - 0.17 * Math.cos((h - 30) * rad) + 0.24 * Math.cos(2 * h * rad) + 0.32 * Math.cos((3 * h + 6) * rad) - 0.2 * Math.cos((4 * h - 63) * rad);
  const sL = 1 + (0.015 * (L - 50) ** 2) / Math.sqrt(20 + (L - 50) ** 2);
  const sC = 1 + 0.045 * C;
  const sH = 1 + 0.015 * C * T;
  const rT = -2 * p7(C) * Math.sin(60 * Math.exp(-(((h - 275) / 25) ** 2)) * rad);
  const [x, y, z] = [(L2 - L1) / sL, (C2 - C1) / sC, dH / sH];
  return Math.sqrt(x * x + y * y + z * z + rT * y * z);
}

/** WCAG contrast ratio of two colours (1 to 21). Used to check that a shirt number can be read. */
export function contrastRatio(a: string, b: string): number {
  const L = (hex: string) => {
    const [r, g, b2] = hexToRgb(hex).map(lin) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b2;
  };
  const la = L(a);
  const lb = L(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// ------------------------------------------------------------------------------------------------ the patterns

/** The share of the shirt the second colour covers, for judging how a kit looks from afar. */
export const PATTERN_COVERAGE: Record<KitPattern, number> = {
  plain: 0,
  stripes: 0.5,
  hoops: 0.5,
  sash: 0.3,
  halves: 0.5,
  gradient: 0.5,
  chevrons: 0.5,
  pinstripes: 0.15,
};

const CIRCUMFERENCE = 1; // of the chest, as 1: positions round the shirt are a share of it
const SHIRT_HEIGHT = 0.48; // m, hem to collar
const M = 0.95; // metres of chest per 1 of circumference, for shapes that run at an angle

/** 0..1 coverage of a repeating band: inside [0, width) of every `period`; `aa` is the size of one pixel in the same unit (soft edge). */
function band(x: number, period: number, width: number, aa: number): number {
  const p = ((x % period) + period) % period;
  const d = p < width ? Math.min(p, width - p) : -Math.min(p - width, period - p);
  return Math.min(1, Math.max(0, 0.5 + d / aa));
}
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * How much of the second colour a pattern shows at a point of the shirt (0 main, 1 second).
 * `du`: round the chest, from the middle of the front, -0.5 to 0.5 (the middle of the back is at 0.5). `y`: metres above the hem, 0 to 0.48.
 * `pxU`, `pxY`: the size of one pixel in those two units, for soft edges.
 */
export function patternAmount(pattern: KitPattern, du: number, y: number, pxU: number, pxY: number): number {
  switch (pattern) {
    case 'plain':
      return 0;
    case 'stripes':
      // twelve wide stripes round the chest, the middle of the front inside a main-colour stripe
      return band(du - 1 / 24, 1 / 6, 1 / 12, pxU);
    case 'pinstripes':
      return band(du - 1 / 56, 1 / 28, 1 / 28 * 0.2, Math.max(pxU, 1 / 28 * 0.1));
    case 'hoops':
      return band(y - 0.08, 0.16, 0.08, pxY);
    case 'halves': {
      // left half (viewer's right as he faces us) in the second colour: the seam runs down the middle of the front and the back
      const a = du >= 0 ? 1 : 0;
      const edge = Math.min(Math.abs(du), Math.abs(Math.abs(du) - 0.5));
      return edge < pxU ? 0.5 + (a - 0.5) * (0.5 + edge / pxU / 2) : a;
    }
    case 'gradient':
      return smoothstep(0.1, 0.95, 1 - y / SHIRT_HEIGHT);
    case 'sash': {
      // a band from the right shoulder to the left hip across the front, fading out round the sides
      const x = du * M;
      const ym = y - SHIRT_HEIGHT / 2;
      const s = 1.05;
      const dist = Math.abs(ym + x * s) / Math.hypot(1, s);
      const inside = Math.min(1, Math.max(0, 0.5 + (0.085 - dist) / Math.max(pxY, pxU * M)));
      return inside * smoothstep(0.34, 0.27, Math.abs(du));
    }
    case 'chevrons': {
      const x = Math.abs(du) * M;
      return band(y + x * 0.85 - 0.04, 0.22, 0.11, pxY);
    }
  }
}

// ------------------------------------------------------------------------------------------------ kits and clashes

/** What a kit looks like from afar: its main colour mixed with the second by how much of the shirt the pattern gives it. */
export function kitLookColour(kit: Kit): string {
  return mixColours(kit.main, kit.second, PATTERN_COVERAGE[kit.pattern]);
}

/** The colours a shirt shows: its main one, and its pattern's second one where the pattern gives it a real share (pinstripes too). */
function kitParts(kit: Kit): string[] {
  return kit.pattern === 'plain' || PATTERN_COVERAGE[kit.pattern] < 0.15 ? [kit.main] : [kit.main, kit.second];
}

/**
 * How far apart two kits look, in the units of `colourDistance` (CLASH_DISTANCE is the line). The smallest of:
 * - their main colours, and their colours as a whole from afar (the main mixed with the pattern's second), by CIE76 as before;
 * - their colours from afar by CIEDE2000, scaled so that 21 there is the line, unless one is in halves or a sash (two big blocks of colour,
 *   which do not melt together) or both have patterns of different shapes: a purple shirt with teal chevrons reads as the blue of a plain one;
 * - for a plain kit (every goalkeeper's), the nearest colour the other shirt shows at all, pattern included, by CIEDE2000 with 14 as the line:
 *   a yellow keeper is lost among the yellow hoops of a red and yellow shirt even though the mixed colour of that shirt is orange.
 */
export function kitDistance(a: Kit, b: Kit): number {
  let d = Math.min(colourDistance(a.main, b.main), colourDistance(kitLookColour(a), kitLookColour(b)));
  // (halves and a sash stay two big blocks of colour from afar, and two different patterns still tell the sides apart by their shape;
  // a finer pattern against a plain shirt, or against the same pattern, has only its mixed colour to go by)
  const blocks = (k: Kit) => k.pattern === 'halves' || k.pattern === 'sash';
  const shapeTells = a.pattern !== 'plain' && b.pattern !== 'plain' && a.pattern !== b.pattern;
  if (!blocks(a) && !blocks(b) && !shapeTells) d = Math.min(d, deltaE2000(kitLookColour(a), kitLookColour(b)) * (CLASH_DISTANCE / 21));
  for (const [plain, other] of [[a, b], [b, a]] as const) {
    if (plain.pattern !== 'plain') continue;
    for (const c of kitParts(other)) d = Math.min(d, deltaE2000(plain.main, c) * (CLASH_DISTANCE / 14));
  }
  return d;
}

/** Two kits closer than this (see `kitDistance`) are too alike to play against each other. */
export const CLASH_DISTANCE = 24;
export const kitsClash = (a: Kit, b: Kit): boolean => kitDistance(a, b) < CLASH_DISTANCE;

/** A goalkeeper's kit: one plain colour. */
export interface KeeperKit {
  shirt: string;
  trim: string;
  shorts: string;
  socks: string;
  number: string;
}

/** The keeper kits a match can pick from, in the order they are tried (the first two are the ones the game has always used). */
export const KEEPER_KITS: readonly KeeperKit[] = [
  { shirt: '#d9b82c', trim: '#1b2a41', shorts: '#1b2a41', socks: '#d9b82c', number: '#101418' },
  { shirt: '#2fb36d', trim: '#12331f', shorts: '#12331f', socks: '#2fb36d', number: '#101418' },
  { shirt: '#e0489a', trim: '#4a1230', shorts: '#4a1230', socks: '#e0489a', number: '#ffffff' },
  { shirt: '#18c3d8', trim: '#0a3a44', shorts: '#0a3a44', socks: '#18c3d8', number: '#0a2a30' },
  { shirt: '#9be022', trim: '#26370a', shorts: '#26370a', socks: '#9be022', number: '#14200a' },
  { shirt: '#8d95a3', trim: '#23272f', shorts: '#23272f', socks: '#8d95a3', number: '#ffffff' },
  { shirt: '#ff8a2a', trim: '#3a1d08', shorts: '#3a1d08', socks: '#ff8a2a', number: '#1d0e04' },
  { shirt: '#b48cff', trim: '#2a1850', shorts: '#2a1850', socks: '#b48cff', number: '#150c28' },
];

const keeperAsKit = (k: KeeperKit): Kit => ({ main: k.shirt, second: k.shorts, numberColour: k.number, pattern: 'plain' });

export interface MatchKits {
  /** The kit each side plays in (the away side may be on its second one). */
  home: Kit;
  away: Kit;
  /** True when the away side had to change to its second kit. */
  awayChanged: boolean;
  /** The two goalkeepers' kits. */
  homeKeeper: KeeperKit;
  awayKeeper: KeeperKit;
}

/**
 * Picks the kits of a match. The home side plays in its home kit. The away side plays in its first kit, or its second when the first
 * clashes with the home kit (or, when both clash, the one that is further away). Each keeper takes the first kit of KEEPER_KITS that is
 * clear of both outfield kits (and of the other keeper), or the one that is clearest when none is clear enough.
 */
export function resolveKits(home: Team, away: Team): MatchKits {
  const homeKit = home.kits.home;
  const first = away.kits.home;
  const second = away.kits.away;
  let awayKit = first;
  if (kitsClash(homeKit, first)) awayKit = kitDistance(homeKit, second) >= kitDistance(homeKit, first) ? second : first;
  const clearance = (k: KeeperKit, others: readonly Kit[]) => Math.min(...others.map((o) => kitDistance(keeperAsKit(k), o)));
  const pickKeeper = (others: readonly Kit[]): KeeperKit => {
    const clear = KEEPER_KITS.find((k) => clearance(k, others) >= CLASH_DISTANCE);
    if (clear) return clear;
    return KEEPER_KITS.reduce((best, k) => (clearance(k, others) > clearance(best, others) ? k : best));
  };
  const homeKeeper = pickKeeper([homeKit, awayKit]);
  const awayKeeper = pickKeeper([homeKit, awayKit, keeperAsKit(homeKeeper)]);
  return { home: homeKit, away: awayKit, awayChanged: awayKit !== first, homeKeeper, awayKeeper };
}

/** A kit as the body's colours. The shirt's pattern is drawn afterwards by `applyKitPattern` (the body paints its shirt in one colour). */
export function kitColours(kit: Kit, boots: string): KitColours {
  return { shirt: kit.main, trim: kit.second, shorts: kit.shorts ?? kit.second, socks: kit.socks ?? kit.main, boots, number: kit.numberColour };
}

// ------------------------------------------------------------------------------------------------ the 22 looks

/** The pattern a look's shirt is drawn with; carried on the look (an extra field the body ignores) and read by `applyKitPattern`. */
export interface ShirtPattern {
  pattern: KitPattern;
  main: string;
  second: string;
}
export type MatchLook = CharacterLook & {
  shirtPattern?: ShirtPattern;
  /** For the realistic bodies: who he is, his name on the shirt, his side (0 home, 1 away) and whether he is a goalkeeper. */
  person?: Person;
  name?: string;
  side?: 0 | 1;
  keeper?: boolean;
};

const SKINS = Object.values(SKIN_TONES);
const HAIR_COLOURS = ['#16100c', '#2b1b12', '#4a3020', '#6b4a2a', '#b08a52', '#1c1c1c', '#3a3a3a'];
/** A beard is more often none than not. */
const BEARDS: readonly (typeof BEARD_STYLES)[number][] = ['none', 'none', 'none', 'stubble', 'stubble', 'goatee', 'full'];
const BOOTS = ['#14161b', '#14161b', '#f2f2f2', '#d6fb00', '#ff7a1a'];

/** A fixed scramble of a whole number into 32 bits, so the same player always gets the same face. */
function mix(n: number): number {
  let h = (n + 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
const pick = <T>(list: readonly T[], h: number): T => list[h % list.length] as T;

/** The face of a player: from his file when it has one, else a fixed mix of the team, the slot and the shirt number. */
function faceOf(look: PlayerLook | undefined, h: number): Pick<CharacterLook, 'skin' | 'hair' | 'hairColour' | 'beard' | 'build'> {
  if (look) return { skin: SKIN_TONES[look.skin], hair: look.hair, hairColour: look.hairColour, beard: look.beard, build: Math.min(BUILD_RANGE[1], Math.max(BUILD_RANGE[0], look.build)) };
  return {
    skin: pick(SKINS, h),
    hair: pick(HAIR_STYLES, h >>> 5),
    hairColour: pick(HAIR_COLOURS, h >>> 9),
    beard: pick(BEARDS, h >>> 13),
    build: BUILD_RANGE[0] + 0.04 + (((h >>> 17) % 100) / 100) * (BUILD_RANGE[1] - BUILD_RANGE[0] - 0.08),
  };
}

/**
 * The 22 looks of a match: index = team * 11 + slot, the order the simulation uses (slot 0 is the goalkeeper).
 * `kits` is what `resolveKits(home, away)` gives, unless the caller wants other kits.
 */
export function matchLooks(home: Team, away: Team, kits: MatchKits = resolveKits(home, away)): MatchLook[] {
  const out: MatchLook[] = [];
  [home, away].forEach((team, t) => {
    const kit = t === 0 ? kits.home : kits.away;
    const keeper = t === 0 ? kits.homeKeeper : kits.awayKeeper;
    const people = peopleOf(team);
    for (let slot = 0; slot < 11; slot++) {
      const tp = team.players[slot];
      if (!tp) throw new Error(`team ${team.id} has no player in slot ${slot}`);
      const h = mix(t * 1000 + slot * 17 + tp.number);
      const base = {
        ...faceOf(tp.look, h),
        height: Math.min(HEIGHT_RANGE[1], Math.max(HEIGHT_RANGE[0], tp.height)),
        number: tp.number,
        person: people[slot]!,
        name: tp.name,
        side: t as 0 | 1,
      };
      if (slot === 0) {
        out.push({ ...base, keeper: true, kit: { shirt: keeper.shirt, trim: keeper.trim, shorts: keeper.shorts, socks: keeper.socks, boots: '#14161b', number: keeper.number } });
      } else {
        const look: MatchLook = { ...base, kit: kitColours(kit, pick(BOOTS, h >>> 21)) };
        if (kit.pattern !== 'plain') look.shirtPattern = { pattern: kit.pattern, main: kit.main, second: kit.second };
        out.push(look);
      }
    }
  });
  return out;
}

// ------------------------------------------------------------------------------------------------ painting the pattern

const ATLAS_W = 1024; // the body's torso picture: the head in the left half, the torso in the right half (512 square)
const SHIRT_Z0 = 0.83; // heights (sim z, for a 1.8 m body) the torso picture spans, and where the hem and the collar are
const SHIRT_Z1 = 1.53;
const HEM_Z = 1.035;
const COLLAR_Z = 1.5;
const REF_HEIGHT = 1.8;

interface Painted {
  width: number;
  height: number;
  getContext(kind: '2d'): CanvasRenderingContext2D | null;
}
interface TextureLike {
  image?: unknown;
  needsUpdate: boolean;
}

/**
 * Paints a look's shirt pattern over the torso half of a body's picture (`texture.image`, the 1024 x 512 canvas the body painted its flat
 * shirt on). Only pixels that are the plain shirt colour change: the number, the collar V and the shorts stay as they are, and the soft
 * edge of the number is mixed back in over the pattern. Does nothing in a place without canvases (a test in Node).
 */
export function paintShirtPattern(canvas: Painted, shirt: ShirtPattern, numberColour: string, height: number): void {
  const g = canvas.getContext('2d');
  if (!g) return;
  const S = canvas.height;
  const x0 = canvas.width - S;
  const k = height / REF_HEIGHT;
  const span = (SHIRT_Z1 - SHIRT_Z0) * k;
  const rowOf = (z: number) => (1 - (z - SHIRT_Z0 * k) / span) * S; // texture row of a height
  const top = Math.max(0, Math.floor(rowOf(COLLAR_Z * k)));
  const bottom = Math.min(S, Math.floor(rowOf(HEM_Z * k)) - 1);
  if (bottom <= top) return;
  const img = g.getImageData(x0, top, S, bottom - top);
  const d = img.data;
  const sh = hexToRgb(shirt.main);
  const nu = hexToRgb(numberColour);
  const a = hexToRgb(shirt.main);
  const b = hexToRgb(shirt.second);
  const nx = nu[0] - sh[0];
  const ny = nu[1] - sh[1];
  const nz = nu[2] - sh[2];
  const nn = nx * nx + ny * ny + nz * nz;
  const pxU = CIRCUMFERENCE / S;
  const pxY = span / S;
  for (let row = 0; row < bottom - top; row++) {
    const z = SHIRT_Z0 * k + (1 - (top + row + 0.5) / S) * span;
    const y = (z - HEM_Z * k) / k; // metres above the hem on a 1.8 m body
    for (let col = 0; col < S; col++) {
      const i = (row * S + col) * 4;
      const dr = (d[i] as number) - sh[0];
      const dg = (d[i + 1] as number) - sh[1];
      const db = (d[i + 2] as number) - sh[2];
      // the share of the number's colour in this pixel (0 for plain shirt), when the pixel lies on the line from shirt colour to number colour
      let share = 0;
      if (dr * dr + dg * dg + db * db > 6) {
        if (nn < 900) continue;
        share = Math.min(1, Math.max(0, (dr * nx + dg * ny + db * nz) / nn));
        const er = dr - share * nx;
        const eg = dg - share * ny;
        const eb = db - share * nz;
        if (er * er + eg * eg + eb * eb > 150) continue; // something else (the collar's V): leave it
      }
      // round the chest: u = 0.75 is the middle of the front in the torso picture, 0.25 the middle of the back
      const u = col / S;
      let du = u - 0.75;
      if (du < -0.5) du += 1;
      const t = patternAmount(shirt.pattern, du, y, pxU, pxY);
      const colour = [0, 1, 2].map((c) => (a[c] as number) * (1 - t) + (b[c] as number) * t);
      for (let c = 0; c < 3; c++) d[i + c] = colour[c]! * (1 - share) + (nu[c] as number) * share;
    }
  }
  g.putImageData(img, x0, top);
}

/** Paints the pattern of a body's look onto its shirt, if the look has one. Call once after `buildCharacter`, before the body is drawn. */
export function applyKitPattern(body: Character): void {
  const look = body.look as MatchLook;
  if (!look.shirtPattern) return;
  const material = (Array.isArray(body.mesh.material) ? body.mesh.material[0] : body.mesh.material) as { map?: TextureLike | null } | undefined;
  const texture = material?.map;
  const canvas = texture?.image as Painted | undefined;
  if (!texture || !canvas || typeof canvas.getContext !== 'function') return;
  paintShirtPattern(canvas, look.shirtPattern, look.kit.number, body.skeleton.height);
  texture.needsUpdate = true;
}

/**
 * Draws a flat shirt with its pattern (front view) into a 2D canvas, for menus and sheets: `x`, `y` the top left, `w` the width
 * (the shirt is a little taller than wide). Sleeves are the second colour for the patterns that have one flat colour on them, else the main.
 */
export function drawShirt(g: CanvasRenderingContext2D, kit: Kit, x: number, y: number, w: number): number {
  const h = w * 1.08;
  const body = { x: x + w * 0.2, w: w * 0.6 };
  const px = (fx: number) => x + fx * w;
  const py = (fy: number) => y + fy * h;
  const outline = (): void => {
    g.beginPath();
    g.moveTo(px(0.32), py(0.04));
    g.quadraticCurveTo(px(0.5), py(0.17), px(0.68), py(0.04)); // the neck
    g.lineTo(px(0.92), py(0.16));
    g.lineTo(px(1.0), py(0.42));
    g.lineTo(px(0.82), py(0.5));
    g.lineTo(px(0.8), py(1.0));
    g.lineTo(px(0.2), py(1.0));
    g.lineTo(px(0.18), py(0.5));
    g.lineTo(px(0), py(0.42));
    g.lineTo(px(0.08), py(0.16));
    g.closePath();
  };
  g.save();
  outline();
  g.clip();
  // the shirt, pixel by pixel from the same pattern function the body uses (the front of a chest is a little over half of it)
  const cols = Math.max(2, Math.ceil(w));
  const rows = Math.max(2, Math.ceil(h));
  const img = g.createImageData(cols, rows);
  const a = hexToRgb(kit.main);
  const b = hexToRgb(kit.second);
  const pxU = 0.9 / cols;
  const pxY = SHIRT_HEIGHT / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const fx = (c + 0.5) / cols;
      const fy = (r + 0.5) / rows;
      // the sleeves keep the main colour; the body of the shirt (fx 0.2 to 0.8) takes the pattern
      const onBody = fx >= 0.18 && fx <= 0.82;
      const du = (fx - 0.5) * 0.9; // the body of the shirt (0.6 wide) shows about 0.54 of the way round the chest
      const yy = (1 - Math.min(1, Math.max(0, (fy - 0.05) / 0.95))) * SHIRT_HEIGHT;
      const t = onBody ? patternAmount(kit.pattern, du, yy, pxU, pxY) : kit.pattern === 'halves' && fx > 0.5 ? 1 : 0;
      const i = (r * cols + c) * 4;
      for (let k = 0; k < 3; k++) img.data[i + k] = (a[k] as number) * (1 - t) + (b[k] as number) * t;
      img.data[i + 3] = 255;
    }
  }
  const tmp = g.canvas.ownerDocument.createElement('canvas');
  tmp.width = cols;
  tmp.height = rows;
  tmp.getContext('2d')?.putImageData(img, 0, 0);
  g.drawImage(tmp, x, y, w, h);
  g.restore();
  // collar, outline, number
  g.save();
  g.lineWidth = Math.max(1, w * 0.02);
  g.strokeStyle = 'rgba(0,0,0,0.45)';
  outline();
  g.stroke();
  g.strokeStyle = kit.second === kit.main ? 'rgba(255,255,255,0.7)' : kit.second;
  g.lineWidth = Math.max(1.5, w * 0.045);
  g.beginPath();
  g.moveTo(px(0.32), py(0.04));
  g.quadraticCurveTo(px(0.5), py(0.17), px(0.68), py(0.04));
  g.stroke();
  g.fillStyle = kit.numberColour;
  g.font = `900 ${Math.round(w * 0.3)}px "Arial Black", Helvetica, Arial, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('8', body.x + body.w / 2, py(0.52));
  g.restore();
  return h;
}
