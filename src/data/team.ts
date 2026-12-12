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

export interface Kit {
  /** Colours as '#rrggbb'. */
  main: string;
  second: string;
  numberColour: string;
  pattern: 'plain';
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
}

export interface Team {
  id: string;
  name: string;
  shortName: string;
  type: 'club' | 'national';
  /** True while the names are stand-ins. Real names wait for Zaid's approval. */
  placeholder: boolean;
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
  return {
    main: colour(o.main, source, `${path}.main`),
    second: colour(o.second, source, `${path}.second`),
    numberColour: colour(o.numberColour, source, `${path}.numberColour`),
    pattern: oneOf(o.pattern, ['plain'], source, `${path}.pattern`),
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
  return {
    name: str(o.name, source, `${path}.name`),
    number: int(o.number, 1, 99, source, `${path}.number`),
    position: oneOf(o.position, POSITIONS, source, `${path}.position`),
    strongFoot: oneOf(o.strongFoot, ['left', 'right'], source, `${path}.strongFoot`),
    height: h,
    ratings,
  };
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

  const traits = o.traits === undefined ? [] : o.traits;
  if (!Array.isArray(traits) || traits.length > 3) throw new TeamDataError(source, 'traits', `must be a list of up to 3 words, got ${show(o.traits)}`);

  return {
    id: str(o.id, source, 'id'),
    name: str(o.name, source, 'name'),
    shortName: str(o.shortName, source, 'shortName'),
    type: oneOf(o.type, ['club', 'national'], source, 'type'),
    placeholder: o.placeholder,
    kits: { home: parseKit(kits.home, source, 'kits.home'), away: parseKit(kits.away, source, 'kits.away') },
    formation,
    players,
    traits: traits.map((t, i) => str(t, source, `traits[${i}]`)),
  };
}
