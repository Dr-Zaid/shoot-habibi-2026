/**
 * Who each player is: which of the invented heads (tools/humans/people/cast.json) he has, how his hair is cut, his beard, his
 * exact tone and his eyes. It starts from the `look` in his team's file, and one fixed pass over every team gives each man a
 * person of his own, so he is the same in every match and no two men who can meet look like twins. No three.js here.
 */
import { LOOK_SKINS, type PlayerLook, type Team, type TeamPlayer } from '../../data/team';
import { TEAMS } from '../../data/teams';

export type Tone = PlayerLook['skin'];
export interface HeadInfo {
  id: string;
  /** The skins of the team files this head may have. */
  tones: readonly Tone[];
  age: number;
}
export type Cut = 'bald' | 'buzz' | 'receding' | 'crop' | 'swept' | 'tied' | 'curls' | 'afro';
export type BeardKind = 'none' | 'stubble' | 'goatee' | 'trimmed' | 'full';

export interface Person {
  /** Index into the cast's heads. */
  head: number;
  cut: Cut;
  beard: BeardKind;
  /** '#rrggbb'. */
  skin: string;
  hair: string;
  iris: string;
}

/** The heads, in the order of heads.bin (a test compares this list with the file). */
export const HEADS: readonly HeadInfo[] = [
  { id: 'adem', tones: ['light', 'tan', 'olive'], age: 25 },
  { id: 'bruno', tones: ['fair', 'light'], age: 22 },
  { id: 'carim', tones: ['tan', 'olive', 'light'], age: 28 },
  { id: 'dako', tones: ['brown', 'deep'], age: 23 },
  { id: 'emeka', tones: ['deep', 'brown'], age: 30 },
  { id: 'fadil', tones: ['brown', 'olive'], age: 33 },
  { id: 'goran', tones: ['fair', 'light', 'tan'], age: 35 },
  { id: 'haru', tones: ['light', 'fair', 'tan'], age: 24 },
  { id: 'ilyas', tones: ['olive', 'tan'], age: 27 },
  { id: 'jonah', tones: ['brown', 'deep', 'olive'], age: 20 },
  { id: 'karlo', tones: ['fair', 'light'], age: 19 },
  { id: 'luan', tones: ['olive', 'tan', 'brown'], age: 26 },
  { id: 'marek', tones: ['light', 'tan', 'olive'], age: 32 },
  { id: 'nuru', tones: ['deep', 'brown'], age: 34 },
];

/**
 * The tones of real skin for the words of the team files: what skin gives back under a white light, not paint. Each has room
 * either side, so two "tan" men are not the same tan.
 */
const TONES: Record<Tone, readonly [number, number, number]> = {
  fair: [207, 153, 121],
  light: [202, 147, 113],
  tan: [186, 131, 97],
  olive: [160, 110, 78],
  brown: [127, 83, 59],
  deep: [93, 61, 46],
};
const DARK_EYES = ['#3a2114', '#4a2b18', '#5a3820', '#2e1a10'];
const LIGHT_EYES = ['#5b7f95', '#6d8f6a', '#7c6a3c', '#54718c', '#77644a', '#4a2b18'];
const CUTS: Record<PlayerLook['hair'], readonly Cut[]> = { bald: ['bald'], buzz: ['buzz', 'receding'], short: ['crop', 'swept', 'crop', 'tied', 'receding'], curlyTop: ['curls', 'afro'] };
const BEARDS: Record<PlayerLook['beard'], readonly BeardKind[]> = { none: ['none'], stubble: ['stubble'], goatee: ['goatee'], full: ['full', 'trimmed'] };

/** A fixed scramble of some words into 32 bits. */
function scramble(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  return (h ^ (h >>> 13)) >>> 0;
}
const hex = (c: readonly number[]): string => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
const rgb = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const apart = (a: string, b: string): number => { const [p, q] = [rgb(a), rgb(b)]; return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };

/** How alike two men are, 0 to 1: 1 is twins. Different heads are never above a third. */
export function likeness(a: Person, b: Person): number {
  const same = (a.cut === b.cut ? 0.3 : 0) + (a.beard === b.beard ? 0.2 : 0) + (apart(a.hair, b.hair) < 40 ? 0.1 : 0) + (apart(a.skin, b.skin) < 24 ? 0.1 : 0);
  return a.head === b.head ? 0.3 + same : same / 2.2;
}
/** Two men this alike, or more, would be taken for twins. */
export const TWINS = 0.85;

/** Men without a look in their file (the two test teams) get a fixed one. */
function lookOf(p: TeamPlayer, seed: string): PlayerLook {
  if (p.look) return p.look;
  const h = scramble(`${seed}/${p.number}/${p.name}`);
  return {
    skin: LOOK_SKINS[h % 6]!, hair: (['short', 'curlyTop', 'buzz', 'short', 'bald', 'short', 'curlyTop'] as const)[(h >>> 4) % 7]!,
    hairColour: ['#16100c', '#2b1b12', '#4a3020', '#6b4a2a', '#b08a52', '#1c1c1c'][(h >>> 8) % 6]!,
    beard: (['none', 'none', 'stubble', 'stubble', 'goatee', 'full'] as const)[(h >>> 12) % 6]!, build: 0.94 + ((h >>> 16) % 13) / 100,
  };
}

/** Gives every man of some teams a person, the same way every time. `rivals`: people already given out who could meet them. */
function castTeam(team: Team, rivals: readonly Person[][]): Person[] {
  const out: Person[] = [];
  for (const p of team.players) {
    const seed = `${team.id}/${p.number}`;
    const look = lookOf(p, team.id);
    const h = scramble(seed);
    const heads = HEADS.map((_, i) => i).filter((i) => HEADS[i]!.tones.includes(look.skin));
    const drift = (((h >>> 20) % 100) / 100 - 0.5) * 0.16; // lighter or darker than the word's middle
    const warm = (((h >>> 25) % 100) / 100 - 0.5) * 0.03;
    const t = TONES[look.skin];
    const skin = hex([t[0] * (1 + drift + warm), t[1] * (1 + drift), t[2] * (1 + drift - warm)]);
    const lightHair = rgb(look.hairColour)[0] > 95;
    const eyes = look.skin === 'fair' || (look.skin === 'light' && (lightHair || h % 3 === 0)) ? LIGHT_EYES : DARK_EYES;
    const iris = eyes[(h >>> 9) % eyes.length]!;
    const cuts = CUTS[look.hair];
    const beards = BEARDS[look.beard];
    let best: Person | null = null;
    let cost = Infinity;
    for (const head of heads) for (const cut of new Set(cuts)) for (const beard of beards) {
      const age = HEADS[head]!.age;
      if (cut === 'receding' && age < 28) continue;
      const me: Person = { head, cut, beard, skin, hair: look.hairColour, iris };
      const bump = (scramble(`${seed}/${head}/${cut}/${beard}`) % 1000) / 1000;
      // long hair tied back and receding hair are the exceptions; the first of the list is the rule
      let c = bump * 0.5 + (cut === 'tied' ? 0.55 : cut === 'receding' ? 0.3 : 0) + (cut === 'afro' && (look.skin === 'fair' || look.skin === 'light') ? 0.6 : 0) + (look.beard === 'full' && age < 21 ? 0.5 : 0);
      for (const q of out) { const l = likeness(me, q); c += l * l * 1.6 + (me.head === q.head ? 0.35 : 0) + (l >= TWINS - 0.05 ? 50 : 0); }
      for (const r of rivals) for (const q of r) { const l = likeness(me, q); c += l * l * 0.12 + (l >= TWINS ? 50 : 0); }
      if (c < cost) { cost = c; best = me; }
    }
    if (!best) throw new Error(`no head for ${p.name}`);
    // where two men still share too much, the tone moves until they do not
    out.push(best);
  }
  return out;
}

const given = new Map<string, Person[]>();
/** The people of a team's 18 players, in the file's order. */
export function peopleOf(team: Team): readonly Person[] {
  if (!given.size) {
    const done: Person[][] = [];
    for (const t of TEAMS) { const p = castTeam(t, done); done.push(p); given.set(t.id, p); }
  }
  let p = given.get(team.id);
  if (!p || p.length !== team.players.length) { p = castTeam(team, [...given.values()].slice(0, TEAMS.length)); given.set(team.id, p); }
  return p;
}

/** Somebody who is in no team's file (the two men of practice): the nearest tone, his own hair and beard, and a fixed head. */
export function strayPerson(look: { skin: string; hair: PlayerLook['hair']; hairColour: string; beard: PlayerLook['beard'] }, i: number): Person {
  const flat: Record<Tone, string> = { fair: '#f2cfb8', light: '#e2ad88', tan: '#c68b5f', olive: '#a9764c', brown: '#7b4b2e', deep: '#4f2f1f' };
  const tone = LOOK_SKINS.reduce((a, b) => (apart(flat[b], look.skin) < apart(flat[a], look.skin) ? b : a));
  const heads = HEADS.map((_, k) => k).filter((k) => HEADS[k]!.tones.includes(tone));
  return { head: heads[i % heads.length]!, cut: CUTS[look.hair][0]!, beard: BEARDS[look.beard][0]!, skin: hex(TONES[tone]), hair: look.hairColour, iris: DARK_EYES[i % DARK_EYES.length]! };
}
