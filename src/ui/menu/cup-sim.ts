/**
 * The cup's other matches, decided by the real simulation with nobody watching: the same match as the one a person plays (computer players,
 * the laws, added time, the computer's substitutions, extra time and the shoot-out), nothing drawn. Each tie from its own seed, so a
 * result is the same wherever it is worked out: in a worker (src/ui/menu/cup.worker.ts) while the player is in the menus or playing,
 * or a slice at a time on the page when there is no worker. 3-minute halves, the shortest a match has: the clock runs the same ninety
 * minutes either way, and it costs about 22,000 steps (a few seconds of one core).
 */
import { teamById } from '../../data/teams';
import { Match } from '../../sim/match';
import type { TieResult } from './cup-model';

export interface SimJob {
  home: string;
  away: string;
  seed: number;
}

/** One tie being worked out. `run(ms)` steps it for about that long and returns the result once the match is over. */
export class QuickSim {
  private readonly m: Match;

  constructor(job: SimJob) {
    const h = teamById(job.home);
    const a = teamById(job.away);
    if (!h || !a) throw new Error(`unknown team ${job.home} or ${job.away}`);
    this.m = new Match(h, a, { seed: job.seed, halfMinutes: 3, difficulty: 'normal', addedTime: true, computerSubs: true, knockout: true, kickoffTeam: (job.seed & 1) as 0 | 1 });
  }

  /** Steps for about `ms` milliseconds (`now` is the caller's clock; the simulation reads none). Infinity: to the end. */
  run(ms = Infinity, now: () => number = () => 0): TieResult | null {
    const m = this.m;
    const until = now() + ms;
    let n = 0;
    while (!m.finished) {
      m.step();
      if (++n % 25 === 0 && ms !== Infinity && now() >= until) return null;
    }
    const k = m.knockout!;
    const pens = k.penalties;
    return { score: [m.score[0], m.score[1]], pens: pens ? [pens[0], pens[1]] : null, extra: k.period > 0, winner: k.winner(m) === 1 ? 1 : 0 };
  }
}

/** A whole tie at once. */
export function simulateTie(job: SimJob): TieResult {
  return new QuickSim(job).run() as TieResult;
}
