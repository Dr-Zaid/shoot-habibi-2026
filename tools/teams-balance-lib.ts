/** One whole computer-against-computer match between two of the eight teams, for tools/teams-balance.mjs. Score only; no browser. */
import { TEAMS, teamById } from '../src/data/teams';
import { Match } from '../src/sim/match';

export const TEAM_IDS = TEAMS.map((t) => t.id);

export interface PairResult {
  home: string;
  away: string;
  seed: number;
  score: [number, number];
  finished: boolean;
  crash: string;
}

/** `home` is team 0 (it kicks off on odd seeds, the other side on even seeds, so neither side always starts). */
export function playPair(home: string, away: string, seed: number): PairResult {
  const h = teamById(home);
  const a = teamById(away);
  if (!h || !a) throw new Error(`unknown team ${home} or ${away}`);
  const r: PairResult = { home, away, seed, score: [0, 0], finished: false, crash: '' };
  try {
    const m = new Match(h, a, { seed, addedTime: true, computerSubs: true, kickoffTeam: seed % 2 === 1 ? 0 : 1 });
    while (!m.finished) m.step();
    r.finished = m.finished;
    r.score = [m.score[0], m.score[1]];
  } catch (e) {
    r.crash = e instanceof Error ? e.message : String(e);
  }
  return r;
}
