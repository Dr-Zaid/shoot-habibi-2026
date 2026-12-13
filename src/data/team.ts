/**
 * A team file: its type, and the loader that checks one. Teams are data (one JSON file per team in src/data/teams/);
 * nothing about a team lives in code. `parseTeam` takes the parsed JSON as `unknown` and throws a TeamDataError that
 * names the file and the field when anything is wrong, so a bad file stops at the door, not in the middle of a match.
 */

export const RATING_KEYS = [
  'pace',
  'acceleration',
  'stamina',
  'passing',
  'shooting',
  'shotPower',
  'dribbling',
  'tackling',
  'heading',
  'strength',
  'goalkeeping',
] as const;
export type RatingKey = (typeof RATING_KEYS)[number];
export type Ratings = Record<RatingKey, number>;

export const POSITIONS = ['GK', 'LB', 'CB', 'RB', 'LM', 'CM', 'RM', 'ST'] as const;
export type Position = (typeof POSITIONS)[number];

/** The position of each of the 11 starters, in order, for each formation the game knows. */
export const FORMATION_SLOTS = {
  '4-4-2': ['GK', 'LB', 'CB', 'CB', 'RB', 'LM', 'CM', 'CM', 'RM', 'ST', 'ST'],
} as const satisfies Record<string, readonly Position[]>;
export type FormationName = keyof typeof FORMATION_SLOTS;

export const TEAM_SIZE = 18;
export const STARTERS = 11;
export const HEIGHT_RANGE = [1.65, 1.95] as const;

/** How a shirt is drawn from its two colours (drawn in code by src/render/kits.ts, never a picture). */
export const KIT_PATTERNS = ['plain', 'stripes', 'hoops', 'sash', 'halves', 'gradient', 'chevrons', 'pinstripes'] as const;
export type KitPattern = (typeof KIT_PATTERNS)[number];

export interface Kit {
  /** Colours as '#rrggbb'. */
  main: string;
  second: string;
  numberColour: string;
  pattern: KitPattern;
  /** Shorts and socks. Left out: the shorts are the second colour and the socks the main colour. */
  shorts?: string;
  socks?: string;
}

/**
 * How a computer team likes to play, each 0 to 1. Another builder's computer players read it; this file only holds and checks it.
 * `pressing`: how high up the pitch the team starts to win the ball back. `tempo`: how fast it moves the ball and itself.
 * `width`: how wide it plays. `directness`: 0 short passes, 1 long balls forward. `lineHeight`: how high the defensive line stands.
 * The neutral value (all 0.5) is a team with no leaning, and is what a team file without a `style` gets.
 */
export interface TeamStyle {
  pressing: number;
  tempo: number;
  width: number;
  directness: number;
  lineHeight: number;
}
export const STYLE_KEYS = ['pressing', 'tempo', 'width', 'directness', 'lineHeight'] as const satisfies readonly (keyof TeamStyle)[];
export const NEUTRAL_STYLE: Readonly<TeamStyle> = Object.freeze({ pressing: 0.5, tempo: 0.5, width: 0.5, directness: 0.5, lineHeight: 0.5 });

/**
 * A player's look, for the body drawn on the pitch. The words are the same as src/render/character.ts uses (a test keeps the two lists equal);
 * they are repeated here because the simulation imports this file and must not import anything that draws.
 */
export const LOOK_SKINS = ['fair', 'light', 'tan', 'olive', 'brown', 'deep'] as const;
export const LOOK_HAIR = ['bald', 'buzz', 'short', 'curlyTop'] as const;
export const LOOK_BEARDS = ['none', 'stubble', 'goatee', 'full'] as const;
export const LOOK_BUILD_RANGE = [0.9, 1.1] as const;
export interface PlayerLook {
  skin: (typeof LOOK_SKINS)[number];
  hair: (typeof LOOK_HAIR)[number];
  /** Hair colour as '#rrggbb'. */
  hairColour: string;
  beard: (typeof LOOK_BEARDS)[number];
  /** 0.9 to 1.1; 1 is average. */
  build: number;
}

export interface TeamPlayer {
  name: string;
  /** Shirt number, 1 to 99, unique in the team. */
  number: number;
  position: Position;
  strongFoot: 'left' | 'right';
  /** Metres, 1.65 to 1.95. */
  height: number;
  ratings: Ratings;
  /** Skin, hair, beard and build. Left out (the test teams): the drawing code picks a fixed mix from the shirt number. */
  look?: PlayerLook;
  /** One line about the player, for the menus (what he is like, not who he is). */
  character?: string;
}

export interface Team {
  id: string;
  name: string;
  shortName: string;
  type: 'club' | 'national';
  /** True while the names are stand-ins. Real names wait for Zaid's approval. */
  placeholder: boolean;
  /** True while the names are drafts that Zaid has not approved yet (the eight real teams). False when left out. */
  draftNames: boolean;
  /** How the team plays, for the computer players. All 0.5 when the file has no `style`. */
  style: TeamStyle;
  /** One line about how the team plays, for the menus. Empty when left out. */
  character: string;
  /** The crest: a path under the site's root, such as "assets/crests/brazil.svg". Empty when left out (the test teams). */
  crest: string;
  kits: { home: Kit; away: Kit };
  formation: FormationName;
  /** 18 players. The first 11 start, in the order of the formation's slots; the last 7 are the bench. */
  players: TeamPlayer[];
  /** Up to three special traits (words), later read by the computer players. */
  traits: string[];
}

export class TeamDataError extends Error {
  constructor(source: string, path: string, problem: string) {
    super(`${source}: ${path}: ${problem}`);
    this.name = 'TeamDataError';
  }
}

type Obj = Record<string, unknown>;

const show = (v: unknown): string => (typeof v === 'string' ? JSON.stringify(v) : v === undefined ? 'missing' : JSON.stringify(v));

function obj(v: unknown, source: string, path: string): Obj {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new TeamDataError(source, path, `must be an object, got ${show(v)}`);
  return v as Obj;
}
function str(v: unknown, source: string, path: string): string {
  if (typeof v !== 'string' || v.trim() === '') throw new TeamDataError(source, path, `must be a non-empty text, got ${show(v)}`);
  return v;
}
function oneOf<T extends string>(v: unknown, allowed: readonly T[], source: string, path: string): T {
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) {
    throw new TeamDataError(source, path, `must be one of ${allowed.join(', ')}, got ${show(v)}`);
  }
  return v as T;
}
function int(v: unknown, lo: number, hi: number, source: string, path: string): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < lo || v > hi) {
    throw new TeamDataError(source, path, `must be a whole number from ${lo} to ${hi}, got ${show(v)}`);
  }
  return v;
}
function colour(v: unknown, source: string, path: string): string {
  if (typeof v !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(v)) throw new TeamDataError(source, path, `must be a colour like "#3b82f6", got ${show(v)}`);
  return v;
}

function parseKit(v: unknown, source: string, path: string): Kit {
  const o = obj(v, source, path);
  const kit: Kit = {
    main: colour(o.main, source, `${path}.main`),
    second: colour(o.second, source, `${path}.second`),
    numberColour: colour(o.numberColour, source, `${path}.numberColour`),
    pattern: oneOf(o.pattern, KIT_PATTERNS, source, `${path}.pattern`),
  };
  if (o.shorts !== undefined) kit.shorts = colour(o.shorts, source, `${path}.shorts`);
  if (o.socks !== undefined) kit.socks = colour(o.socks, source, `${path}.socks`);
  return kit;
}

function unit(v: unknown, source: string, path: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) throw new TeamDataError(source, path, `must be a number from 0 to 1, got ${show(v)}`);
  return v;
}

function parseStyle(v: unknown, source: string): TeamStyle {
  if (v === undefined) return { ...NEUTRAL_STYLE };
  const o = obj(v, source, 'style');
  for (const k of Object.keys(o)) {
    if (!(STYLE_KEYS as readonly string[]).includes(k)) throw new TeamDataError(source, `style.${k}`, `is not a known style value (${STYLE_KEYS.join(', ')})`);
  }
  const out = { ...NEUTRAL_STYLE };
  for (const k of STYLE_KEYS) if (o[k] !== undefined) out[k] = unit(o[k], source, `style.${k}`);
  return out;
}

function parseLook(v: unknown, source: string, path: string): PlayerLook {
  const o = obj(v, source, path);
  const b = o.build;
  if (typeof b !== 'number' || !Number.isFinite(b) || b < LOOK_BUILD_RANGE[0] || b > LOOK_BUILD_RANGE[1]) {
    throw new TeamDataError(source, `${path}.build`, `must be a number from ${LOOK_BUILD_RANGE[0]} to ${LOOK_BUILD_RANGE[1]}, got ${show(b)}`);
  }
  return {
    skin: oneOf(o.skin, LOOK_SKINS, source, `${path}.skin`),
    hair: oneOf(o.hair, LOOK_HAIR, source, `${path}.hair`),
    hairColour: colour(o.hairColour, source, `${path}.hairColour`),
    beard: oneOf(o.beard, LOOK_BEARDS, source, `${path}.beard`),
    build: b,
  };
}

function parsePlayer(v: unknown, source: string, path: string): TeamPlayer {
  const o = obj(v, source, path);
  const h = o.height;
  if (typeof h !== 'number' || !Number.isFinite(h) || h < HEIGHT_RANGE[0] || h > HEIGHT_RANGE[1]) {
    throw new TeamDataError(source, `${path}.height`, `must be a number of metres from ${HEIGHT_RANGE[0]} to ${HEIGHT_RANGE[1]}, got ${show(h)}`);
  }
  const r = obj(o.ratings, source, `${path}.ratings`);
  const ratings = {} as Ratings;
  for (const key of RATING_KEYS) ratings[key] = int(r[key], 1, 99, source, `${path}.ratings.${key}`);
  const player: TeamPlayer = {
    name: str(o.name, source, `${path}.name`),
    number: int(o.number, 1, 99, source, `${path}.number`),
    position: oneOf(o.position, POSITIONS, source, `${path}.position`),
    strongFoot: oneOf(o.strongFoot, ['left', 'right'], source, `${path}.strongFoot`),
    height: h,
    ratings,
  };
  if (o.look !== undefined) player.look = parseLook(o.look, source, `${path}.look`);
  if (o.character !== undefined) player.character = str(o.character, source, `${path}.character`);
  return player;
}

/** Checks a parsed team file and returns it typed. `source` names the file in the error message. */
export function parseTeam(raw: unknown, source = 'team file'): Team {
  const o = obj(raw, source, 'team');
  const formation = oneOf(o.formation, Object.keys(FORMATION_SLOTS) as FormationName[], source, 'formation');
  const kits = obj(o.kits, source, 'kits');
  if (typeof o.placeholder !== 'boolean') throw new TeamDataError(source, 'placeholder', `must be true or false, got ${show(o.placeholder)}`);
  if (!Array.isArray(o.players) || o.players.length !== TEAM_SIZE) {
    throw new TeamDataError(source, 'players', `must be a list of ${TEAM_SIZE} players (11 starters then 7 on the bench), got ${Array.isArray(o.players) ? o.players.length : show(o.players)}`);
  }
  const players = o.players.map((p, i) => parsePlayer(p, source, `players[${i}]`));

  // the starters fill the formation's slots in order
  const slots = FORMATION_SLOTS[formation];
  for (let i = 0; i < STARTERS; i++) {
    const got = (players[i] as TeamPlayer).position;
    if (got !== slots[i]) throw new TeamDataError(source, `players[${i}].position`, `starter ${i + 1} of ${formation} must be ${slots[i]}, got ${got}`);
  }
  const seen = new Set<number>();
  players.forEach((p, i) => {
    if (seen.has(p.number)) throw new TeamDataError(source, `players[${i}].number`, `shirt number ${p.number} is used twice`);
    seen.add(p.number);
  });
  if (!players.slice(STARTERS).some((p) => p.position === 'GK')) throw new TeamDataError(source, 'players', 'the bench needs a goalkeeper');

  if (o.draftNames !== undefined && typeof o.draftNames !== 'boolean') throw new TeamDataError(source, 'draftNames', `must be true or false, got ${show(o.draftNames)}`);
  const draftNames = o.draftNames === true;
  const traits = o.traits === undefined ? [] : o.traits;
  if (!Array.isArray(traits) || traits.length > 3) throw new TeamDataError(source, 'traits', `must be a list of up to 3 words, got ${show(o.traits)}`);

  return {
    id: str(o.id, source, 'id'),
    name: str(o.name, source, 'name'),
    shortName: str(o.shortName, source, 'shortName'),
    type: oneOf(o.type, ['club', 'national'], source, 'type'),
    placeholder: o.placeholder,
    draftNames: draftNames,
    style: parseStyle(o.style, source),
    character: o.character === undefined ? '' : str(o.character, source, 'character'),
    crest: o.crest === undefined ? '' : str(o.crest, source, 'crest'),
    kits: { home: parseKit(kits.home, source, 'kits.home'), away: parseKit(kits.away, source, 'kits.away') },
    formation,
    players,
    traits: traits.map((t, i) => str(t, source, `traits[${i}]`)),
  };
}
