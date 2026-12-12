import { describe, expect, it } from 'vitest';
import { playMatch, sum, type MatchStats } from './ai-ball-harness';

/**
 * Milestone 3, step 3, smoke run: three whole computer-against-computer matches at the default length (two halves of 5
 * minutes, 36,000 steps) with ball play on. The goalkeeper is still the simple step-2 one, so the numbers are NOT the balance
 * numbers (that is step 5, after the keeper); this only proves a match runs from kick-off to full time, nothing sticks, and
 * the same seed gives the same match. The figures are printed for the log.
 */
describe('three full computer-against-computer matches', () => {
  const runs: MatchStats[] = [];
  const results = () => {
    if (runs.length === 0) for (const seed of [31, 32, 33]) runs.push(playMatch(seed));
    return runs;
  };

  it('each runs to full time with passes, shots and goals, and the ball is never dead for 10 s', () => {
    for (const r of results()) {
      const t = sum(r.teams[0], r.teams[1]);
      const ground = t.passes - t.long;
      const groundDone = t.completed - t.longCompleted;
      const clears = r.chosen[0].clear! + r.chosen[1].clear!;
      console.log(
        `[smoke seed ${r.seed}] score ${r.score[0]}-${r.score[1]}; goals ${t.goals}; shots ${t.shots} (${t.onTarget} on target); ` +
          `passes ${t.passes} = ${ground} ground (${groundDone} arrived, ${((100 * groundDone) / Math.max(1, ground)).toFixed(0)} %) + ${t.long} lofted kicks (${clears} chosen as clearances, ` +
          `${r.chosen[0].long! + r.chosen[1].long!} chosen as long passes; ${t.longCompleted} arrived); all passes ${((100 * t.completed) / Math.max(1, t.passes)).toFixed(0)} % arrived; ` +
          `tackles/steals ${t.tackles}; decisions: ${JSON.stringify(r.chosen)}; longest dead ball ${(r.longestDead / 60).toFixed(2)} s`,
      );
      expect(r.steps).toBe(36000);
      expect(t.passes).toBeGreaterThan(30);
      expect(t.shots).toBeGreaterThan(3);
      expect(t.goals).toBe(r.score[0] + r.score[1]);
      expect(r.longestDead).toBeLessThan(600);
    }
  }, 120_000);

  it('the same seed gives the same match', () => {
    const again = playMatch(31);
    expect(JSON.stringify(again)).toBe(JSON.stringify(results()[0]));
  }, 120_000);
});
