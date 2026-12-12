/**
 * The looks the game page draws. Practice mode has two, one per controller: Player 1 in blue, Player 2 in red (the colours
 * the game has always used for them, also the edge arrows), each with shorts that stand out from the shirt. A match has 22,
 * made from the two team files: each side in its home kit, the keepers in a kit of their own, and every player a different
 * face, hair, beard, build and height (the height is in the team file; the rest comes from a fixed mix of the team, the
 * slot and the shirt number, so it is the same every match). Invented colours and numbers; nobody here is a real player.
 * All are inside the heights and builds the solver is tested for.
 */
import type { Team } from '../data/team';
import { BEARD_STYLES, BUILD_RANGE, HAIR_STYLES, HEIGHT_RANGE, SKIN_TONES, type CharacterLook } from './character';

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

const SKINS = Object.values(SKIN_TONES);
const HAIR_COLOURS = ['#16100c', '#2b1b12', '#4a3020', '#6b4a2a', '#b08a52', '#1c1c1c', '#3a3a3a'];
/** A beard is more often none than not. */
const BEARDS: readonly (typeof BEARD_STYLES)[number][] = ['none', 'none', 'none', 'stubble', 'stubble', 'goatee', 'full'];
const BOOTS = ['#14161b', '#14161b', '#f2f2f2', '#d6fb00', '#ff7a1a'];
/** The two keepers' own kits (the team files carry no keeper kit yet): mustard with navy, and green with dark green. */
const KEEPER_KITS = [
  { shirt: '#d9b82c', trim: '#1b2a41', shorts: '#1b2a41', socks: '#d9b82c', number: '#101418' },
  { shirt: '#2fb36d', trim: '#12331f', shorts: '#12331f', socks: '#2fb36d', number: '#101418' },
] as const;

/** A fixed scramble of a whole number into 32 bits, so the same player always gets the same face. */
function mix(n: number): number {
  let h = (n + 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
const pick = <T>(list: readonly T[], h: number): T => list[h % list.length] as T;

/** The 22 looks of a match: index = team * 11 + slot, the order the simulation uses (slot 0 is the goalkeeper). */
export function matchLooks(home: Team, away: Team): CharacterLook[] {
  const out: CharacterLook[] = [];
  [home, away].forEach((team, t) => {
    const kit = team.kits.home;
    for (let slot = 0; slot < 11; slot++) {
      const tp = team.players[slot];
      if (!tp) throw new Error(`team ${team.id} has no player in slot ${slot}`);
      const h = mix(t * 1000 + slot * 17 + tp.number);
      const k = KEEPER_KITS[t] as (typeof KEEPER_KITS)[number];
      out.push({
        skin: pick(SKINS, h),
        hair: pick(HAIR_STYLES, h >>> 5),
        hairColour: pick(HAIR_COLOURS, h >>> 9),
        beard: pick(BEARDS, h >>> 13),
        build: BUILD_RANGE[0] + 0.04 + (((h >>> 17) % 100) / 100) * (BUILD_RANGE[1] - BUILD_RANGE[0] - 0.08),
        height: Math.min(HEIGHT_RANGE[1], Math.max(HEIGHT_RANGE[0], tp.height)),
        kit:
          slot === 0
            ? { shirt: k.shirt, trim: k.trim, shorts: k.shorts, socks: k.socks, boots: '#14161b', number: k.number }
            : { shirt: kit.main, trim: kit.second, shorts: kit.second, socks: kit.main, boots: pick(BOOTS, h >>> 21), number: kit.numberColour },
        number: tp.number,
      });
    }
  });
  return out;
}
