/**
 * A scripted match for the brain tests: computer against computer from `Match` (with brains), the ball carrier running
 * the stand-in dribble, and every so often a scripted change of possession (there is no tackling until step 3). The
 * script has its own seeded generator, so it never touches the match's.
 */
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { SIM } from '../src/sim/config';
import { Match } from '../src/sim/match';
import { Rng } from '../src/sim/rng';

export const STEPS_PER_SECOND = Math.round(1 / SIM.dt);

export interface Turnover {
  step: number;
  /** The new carrier (world index), and how far the nearest opponent was when he received it (m). */
  carrier: number;
  nearestAtReceive: number;
  /** Seconds until an opponent was within 2 m of him; Infinity if none within the watch window. */
  secondsToContact: number;
  /** 'tackle': the nearest opponent wins it. 'interception': the nearest opponent at least 10 m away gets it. 'far': the furthest opponent gets it. */
  kind: 'tackle' | 'interception' | 'far';
  /** One second after he received it: how many of the defending team's players are in the 'press' and in the 'cover' state. */
  pressers: number;
  covers: number;
}

export interface Sample {
  team: 0 | 1;
  attack: boolean;
  length: number;
  width: number;
  /** How far the team's deepest and most advanced outfield players are from the ball along the pitch, in the team's attacking direction (m). */
  deepestFromBall: number;
  frontFromBall: number;
  /** The match step the sample was taken at (Milestone 4, step 5: to tell what was measured before and after a sending-off). */
  step: number;
}

export interface RunResult {
  match: Match;
  samples: Sample[];
  turnovers: Turnover[];
  /** The largest overlap of two bodies seen after any step (m, 0 if none overlapped). */
  worstOverlap: number;
  /** The furthest any player was outside the touchlines or goal lines (m). */
  worstOutside: number;
}

export interface RunOptions {
  seed: number;
  /** Real minutes per half (the match is 2 halves); simulated minutes = 2 x this. */
  halfMinutes?: 3 | 5 | 8;
  /** Seconds between scripted changes of possession, from and to. */
  turnoverEvery?: [number, number];
  /** Called after every step. */
  each?: (m: Match, step: number) => void;
}

export function runScripted(o: RunOptions): RunResult {
  const m = new Match(HOME_TEST, AWAY_TEST, { seed: o.seed, halfMinutes: o.halfMinutes ?? 5, kickoffTeam: 0, brains: true, ballPlay: false }); // step 5: the full game became the default; this test needs the scripted carrier (no ball play)
  const script = new Rng(1000 + o.seed);
  const [lo, hi] = o.turnoverEvery ?? [10, 16];
  const samples: Sample[] = [];
  const turnovers: Turnover[] = [];
  let worstOverlap = 0;
  let worstOutside = 0;
  let nextTurnover = Math.round(script.range(lo, hi) * STEPS_PER_SECOND);
  let watching: { turnover: Turnover; carrier: number; until: number } | null = null;
  const w = m.world;
  let n = 0;
  let sinceKickoff = 0;

  while (!m.finished) {
    m.step();
    n++;
    sinceKickoff++;
    if (m.lastEvents.restart || m.lastEvents.goal >= 0) sinceKickoff = 0;

    // overlaps and the lines
    for (let i = 0; i < w.players.length; i++) {
      const a = w.players[i]!;
      worstOutside = Math.max(worstOutside, Math.abs(a.x) - SIM.pitch.length / 2, Math.abs(a.y) - SIM.pitch.width / 2);
      for (let j = i + 1; j < w.players.length; j++) {
        const b = w.players[j]!;
        const ov = 2 * SIM.player.bodyRadius - Math.hypot(a.x - b.x, a.y - b.y);
        if (ov > worstOverlap) worstOverlap = ov;
      }
    }

    // the pressing watch
    if (watching) {
      const c = w.players[watching.carrier]!;
      if (w.ball.owner !== watching.carrier) watching = null;
      else {
        let d = Infinity;
        for (let i = 0; i < w.players.length; i++) if (w.players[i]!.team !== c.team) d = Math.min(d, Math.hypot(w.players[i]!.x - c.x, w.players[i]!.y - c.y));
        if (d <= 2 && watching.turnover.secondsToContact === Infinity) watching.turnover.secondsToContact = (n - watching.turnover.step) / STEPS_PER_SECOND;
        if (n === watching.turnover.step + STEPS_PER_SECOND) {
          const def = c.team === 0 ? m.brains!.teams[1] : m.brains!.teams[0];
          watching.turnover.pressers = def.players.filter((p) => p.state === 'press').length;
          watching.turnover.covers = def.players.filter((p) => p.state === 'cover').length;
        }
        if (n >= watching.until) watching = null;
      }
    }

    // the scripted change of possession
    // not in the last 4 s of a half: the half-time and full-time kick-offs would cut the watch short
    if (n >= nextTurnover && w.ball.owner >= 0 && m.state === 'play' && sinceKickoff > 5 * STEPS_PER_SECOND && m.halfSteps - m.stepInHalf > 4 * STEPS_PER_SECOND) {
      nextTurnover = n + Math.round(script.range(lo, hi) * STEPS_PER_SECOND);
      const owner = w.players[w.ball.owner]!;
      const kind: Turnover['kind'] = (['tackle', 'interception', 'far'] as const)[turnovers.length % 3]!;
      let best = -1;
      let bestD = kind === 'far' ? -Infinity : Infinity;
      for (let i = 0; i < w.players.length; i++) {
        const p = w.players[i]!;
        if (p.team === owner.team || !p.active) continue; // (a man sent off is parked far off the pitch: he is nobody's opponent)
        if (i % 11 === 0) continue; // not the keeper
        const d = Math.hypot(p.x - owner.x, p.y - owner.y);
        if (kind === 'interception' && d < 10) continue;
        if (kind === 'far' ? d > bestD : d < bestD) {
          bestD = d;
          best = i;
        }
      }
      if (best >= 0) {
        const p = w.players[best]!;
        let near = Infinity;
        for (let i = 0; i < w.players.length; i++) {
          const q = w.players[i]!;
          if (q.team !== p.team && q.active) near = Math.min(near, Math.hypot(q.x - p.x, q.y - p.y));
        }
        const t: Turnover = { step: n, carrier: best, nearestAtReceive: near, secondsToContact: Infinity, kind, pressers: -1, covers: -1 };
        turnovers.push(t);
        w.placeBall(p.x, p.y);
        watching = { turnover: t, carrier: best, until: n + 3 * STEPS_PER_SECOND };
      }
    }

    // one sample a second: the length and width of each team's ten outfield players
    if (n % STEPS_PER_SECOND === 0 && m.state === 'play' && w.ball.owner >= 0) {
      const holder = w.players[w.ball.owner]!.team;
      for (const team of [0, 1] as const) {
        let umin = Infinity;
        let umax = -Infinity;
        let vmin = Infinity;
        let vmax = -Infinity;
        for (let s = 1; s < 11; s++) {
          const p = w.players[team * 11 + s]!;
          if (!p.active) continue; // a man sent off is not part of the shape (Milestone 4, step 5)
          const u = p.x * m.attackDir[team];
          umin = Math.min(umin, u);
          umax = Math.max(umax, u);
          vmin = Math.min(vmin, p.y);
          vmax = Math.max(vmax, p.y);
        }
        const bu = w.ball.x * m.attackDir[team];
        samples.push({ team, attack: holder === team, length: umax - umin, width: vmax - vmin, deepestFromBall: umin - bu, frontFromBall: umax - bu, step: n });
      }
    }
    o.each?.(m, n);
  }
  return { match: m, samples, turnovers, worstOverlap, worstOutside };
}

export const median = (a: number[]): number => {
  const s = [...a].sort((x, y) => x - y);
  return s.length === 0 ? NaN : s[Math.floor(s.length / 2)]!;
};
