import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { BENCH_SEED, PREROLL_STEPS } from '../src/host/benchstats';
import { Match } from '../src/sim/match';

/** The match the speed test plays (src/host/bench.ts builds it with exactly these options). */
function benchMatch(): Match {
  return new Match(HOME_TEST, AWAY_TEST, { seed: BENCH_SEED, halfMinutes: 5, difficulty: 'normal', addedTime: true, computerSubs: true, kickoffTeam: 0 });
}

describe('the speed test match', () => {
  it('is the same match every time', () => {
    const a = benchMatch();
    const b = benchMatch();
    for (let i = 0; i < PREROLL_STEPS + 1200; i++) {
      a.step([], []);
      b.step([], []);
    }
    expect(JSON.stringify(a.snapshot())).toBe(JSON.stringify(b.snapshot()));
  });

  it('is in open play when the measured part starts, and stays in play for the next 40 seconds', () => {
    const m = benchMatch();
    for (let i = 0; i < PREROLL_STEPS; i++) m.step([], []);
    const speeds: number[] = [];
    for (let i = 0; i < 40 * 60; i++) {
      m.step([], []);
      expect(m.state).toBe('play');
      if (i % 60 === 0) speeds.push(Math.hypot(m.world.ball.vx, m.world.ball.vy));
    }
    // the ball is moving for most of the time: nobody is standing at a restart
    expect(speeds.filter(s => s > 1).length).toBeGreaterThan(30);
  });
});
