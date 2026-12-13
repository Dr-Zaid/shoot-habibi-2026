/**
 * The cup as data: the draw, the bracket and the results, and how they are kept in the browser. Pure: no page, no simulation, no clock.
 * The draw is a seeded shuffle of the eight teams into four quarter-finals; the winners of quarter-finals 1 and 2 meet in the first
 * semi-final, 3 and 4 in the second, and the two winners in the final. Every tie has its own seed, made from the cup's seed, its round and
 * its place, so the quick simulation of a tie gives the same result wherever and whenever it is run.
 *
 * The save is small: the version, the seed, the player's team, the draw, the results, whether a match was left unfinished, and the player's
 * scorers. A save of another version, or a damaged one, or one that names a team that no longer exists, is ignored (a new cup starts), so an
 * old save never breaks the page.
 */
import { Rng } from '../../sim/rng';

export const CUP_KEY = 'shoot-habibi.cup';
export const CUP_VERSION = 1;
/** Ties in each round: quarter-finals, semi-finals, the final. */
export const ROUND_TIES = [4, 2, 1] as const;
export const ROUNDS = 3;

/** The result of a tie as the draw has it: `score` is home - away after extra time, `pens` the shoot-out (or null), `winner` 0 home, 1 away. */
export interface TieResult {
  score: [number, number];
  pens: [number, number] | null;
  extra: boolean;
  winner: 0 | 1;
}

export interface CupSave {
  v: typeof CUP_VERSION;
  seed: number;
  /** The player's team (an id). */
  you: string;
  /** The draw: the eight team ids, in pairs, quarter-final 1 first. */
  order: string[];
  /** The results, round by round (4, 2, 1 places); null while not played. */
  results: (TieResult | null)[][];
  /** The player kicked off his match of this round and did not finish it (he left it, or closed the tab): it is played again from 0-0. */
  left: boolean;
  /** Goals by the player's team over the cup, by the scorer's name (own goals not counted). */
  scorers: Record<string, number>;
}

export interface TiePlace {
  round: number;
  index: number;
}

/** A tie's own seed, from the cup's seed and its place (a 31-bit number, never 0). */
export function tieSeed(seed: number, round: number, index: number): number {
  const r = new Rng(((seed ^ Math.imul(round + 1, 0x9e3779b1) ^ Math.imul(index + 1, 0x85ebca6b)) >>> 0) || 1);
  return 1 + r.int(0x7ffffffe);
}

/** A new cup: the eight teams drawn into four quarter-finals by the seed. */
export function newCup(teams: readonly string[], you: string, seed: number): CupSave {
  if (teams.length !== 8) throw new Error(`a cup needs 8 teams, got ${teams.length}`);
  if (!teams.includes(you)) throw new Error(`unknown team ${you}`);
  const order = teams.slice();
  const rng = new Rng((seed >>> 0) || 1);
  for (let i = order.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return { v: CUP_VERSION, seed: seed >>> 0 || 1, you, order, results: ROUND_TIES.map((n) => new Array<TieResult | null>(n).fill(null)), left: false, scorers: {} };
}

/** The two teams of a tie (home first), or null for a team still to be decided. */
export function teamsOf(c: CupSave, round: number, index: number): [string | null, string | null] {
  if (round === 0) return [c.order[2 * index] ?? null, c.order[2 * index + 1] ?? null];
  return [winnerOf(c, round - 1, 2 * index), winnerOf(c, round - 1, 2 * index + 1)];
}

export function resultOf(c: CupSave, round: number, index: number): TieResult | null {
  return c.results[round]?.[index] ?? null;
}

/** The team that won a tie, or null while it is not played. */
export function winnerOf(c: CupSave, round: number, index: number): string | null {
  const r = resultOf(c, round, index);
  if (!r) return null;
  return teamsOf(c, round, index)[r.winner];
}

/** The tie the player plays next, or null when he is out or has won the cup. */
export function yourTie(c: CupSave): TiePlace | null {
  for (let round = 0; round < ROUNDS; round++) {
    for (let index = 0; index < ROUND_TIES[round]!; index++) {
      const teams = teamsOf(c, round, index);
      if (!teams.includes(c.you)) continue;
      if (!resultOf(c, round, index)) return { round, index };
      if (winnerOf(c, round, index) !== c.you) return null; // he lost here
    }
  }
  return null;
}

/** The round the player has reached: the round of his next tie, or of the tie he lost or won last. */
export function yourRound(c: CupSave): number {
  let last = 0;
  for (let round = 0; round < ROUNDS; round++) {
    for (let index = 0; index < ROUND_TIES[round]!; index++) if (teamsOf(c, round, index).includes(c.you)) last = round;
  }
  return last;
}

/** The player lost a tie. */
export function isOut(c: CupSave): boolean {
  for (let round = 0; round < ROUNDS; round++) {
    for (let index = 0; index < ROUND_TIES[round]!; index++) {
      if (teamsOf(c, round, index).includes(c.you) && resultOf(c, round, index) && winnerOf(c, round, index) !== c.you) return true;
    }
  }
  return false;
}

export function isChampion(c: CupSave): boolean {
  return winnerOf(c, ROUNDS - 1, 0) === c.you;
}

/** The cup is over for the player (out, or won). */
export const isOver = (c: CupSave): boolean => isOut(c) || isChampion(c);

/**
 * The ties the computer decides now: both teams known, not played, not the player's, and in a round the player has reached (so results
 * are not shown before their round). Once the player is out or has won, every tie left is decided, so the cup has a winner.
 */
export function tiesToSimulate(c: CupSave): TiePlace[] {
  const upTo = isOver(c) ? ROUNDS - 1 : yourRound(c);
  const out: TiePlace[] = [];
  for (let round = 0; round <= upTo; round++) {
    for (let index = 0; index < ROUND_TIES[round]!; index++) {
      const [h, a] = teamsOf(c, round, index);
      if (!h || !a || resultOf(c, round, index) || h === c.you || a === c.you) continue;
      out.push({ round, index });
    }
  }
  return out;
}

/** The player's next match can start: its opponent is known. */
export function canPlay(c: CupSave): boolean {
  const t = yourTie(c);
  if (!t) return false;
  const [h, a] = teamsOf(c, t.round, t.index);
  return h !== null && a !== null;
}

/** A copy with a result put in its place. */
export function withResult(c: CupSave, round: number, index: number, r: TieResult): CupSave {
  const results = c.results.map((row) => row.slice());
  results[round]![index] = r;
  return { ...c, results };
}

/**
 * The player's match is over: `score` and `pens` are from his side (he is the first team of the match), `winner` true when he won it. The
 * result goes into the draw the way round the draw has it, his scorers are added and the "left unfinished" mark goes.
 */
export function withYourResult(c: CupSave, score: readonly [number, number], pens: readonly [number, number] | null, extra: boolean, won: boolean, scorers: readonly string[]): CupSave {
  const t = yourTie(c);
  if (!t) return c;
  const home = teamsOf(c, t.round, t.index)[0] === c.you;
  const flip = <T,>(p: readonly [T, T]): [T, T] => (home ? [p[0], p[1]] : [p[1], p[0]]);
  const r: TieResult = { score: flip(score), pens: pens ? flip(pens) : null, extra, winner: (home ? (won ? 0 : 1) : won ? 1 : 0) as 0 | 1 };
  const next = withResult(c, t.round, t.index, r);
  const tally = { ...c.scorers };
  for (const name of scorers) tally[name] = (tally[name] ?? 0) + 1;
  return { ...next, left: false, scorers: tally };
}

/** The player's top scorer over the cup: the name and his goals, or null when nobody scored. Ties go to the name first in the alphabet. */
export function topScorer(c: CupSave): { name: string; goals: number } | null {
  let best: { name: string; goals: number } | null = null;
  for (const [name, goals] of Object.entries(c.scorers)) {
    if (!best || goals > best.goals || (goals === best.goals && name < best.name)) best = { name, goals };
  }
  return best;
}

/** "2-1", "1-1 (a.e.t.)" style is for the screens; this is the plain score with the shoot-out: "1-1, 4-3 pens" parts. */
export function scoreText(r: TieResult): { score: string; pens: string | null } {
  return { score: `${r.score[0]}-${r.score[1]}`, pens: r.pens ? `${r.pens[0]}-${r.pens[1]} pens` : null };
}

// ------------------------------------------------------------------ keeping it

const isTieResult = (x: unknown): x is TieResult => {
  if (typeof x !== 'object' || x === null) return false;
  const r = x as Record<string, unknown>;
  const pair = (p: unknown): boolean => Array.isArray(p) && p.length === 2 && p.every((n) => Number.isInteger(n) && (n as number) >= 0 && (n as number) < 100);
  return pair(r.score) && (r.pens === null || pair(r.pens)) && typeof r.extra === 'boolean' && (r.winner === 0 || r.winner === 1);
};

/** Reads a stored cup. Null for nothing, another version, a damaged text, or a cup with teams that are not in `teams`. */
export function parseCup(raw: string | null, teams: readonly string[]): CupSave | null {
  if (!raw) return null;
  let d: unknown;
  try {
    d = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof d !== 'object' || d === null) return null;
  const c = d as Record<string, unknown>;
  if (c.v !== CUP_VERSION) return null;
  if (!Number.isInteger(c.seed) || typeof c.you !== 'string' || typeof c.left !== 'boolean') return null;
  const order = c.order;
  if (!Array.isArray(order) || order.length !== 8 || new Set(order).size !== 8 || !order.every((id) => typeof id === 'string' && teams.includes(id))) return null;
  if (!order.includes(c.you)) return null;
  const results = c.results;
  if (!Array.isArray(results) || results.length !== ROUNDS) return null;
  for (let r = 0; r < ROUNDS; r++) {
    const row = results[r];
    if (!Array.isArray(row) || row.length !== ROUND_TIES[r]) return null;
    if (!row.every((x) => x === null || isTieResult(x))) return null;
  }
  const scorers: Record<string, number> = {};
  if (typeof c.scorers === 'object' && c.scorers !== null) {
    for (const [k, n] of Object.entries(c.scorers as Record<string, unknown>)) if (Number.isInteger(n) && (n as number) > 0) scorers[k] = n as number;
  }
  const save: CupSave = { v: CUP_VERSION, seed: c.seed as number, you: c.you, order: order as string[], results: results as (TieResult | null)[][], left: c.left, scorers };
  // a later round's result needs both its teams: a save that says otherwise is damaged
  for (let r = 1; r < ROUNDS; r++) for (let i = 0; i < ROUND_TIES[r]!; i++) if (resultOf(save, r, i) && teamsOf(save, r, i).includes(null)) return null;
  return save;
}

export class CupStore {
  constructor(
    private readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
    private readonly teams: readonly string[],
  ) {}

  load(): CupSave | null {
    try {
      return parseCup(this.storage?.getItem(CUP_KEY) ?? null, this.teams);
    } catch {
      return null;
    }
  }

  save(c: CupSave | null): void {
    try {
      if (c) this.storage?.setItem(CUP_KEY, JSON.stringify(c));
      else this.storage?.removeItem(CUP_KEY);
    } catch {
      // private browsing: the cup lasts for this visit
    }
  }
}
