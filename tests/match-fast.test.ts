import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { Match } from '../src/sim/match';
import { playBalanced, type BalanceReport } from '../tools/balance-lib';

/**
 * Milestone 3, step 5: the fast version of the balance run, part of `verify`. Five whole computer-against-computer matches
 * with 5-minute halves and fixed seeds, the full game (the default `Match`): nothing crashes, the ball never sticks for 10 s of
 * live play, every match ends at full time, and the same seed twice gives the same match. (`npm run balance` is the 200-match,
 * 5-minute-half version, with the numbers.)
 */
const SEEDS = [1, 2, 3, 4, 5];
// Five-minute halves, not three: the bar "more than 300 shape samples a match" sat inside the spread of 3-minute matches (268 to 338 after the restarts
// cut open play, 356 to 420 later: it flipped with any change to the computer); a 5-minute match gives 630 to 720 for the same bar.
const HALF_MINUTES = 5;
const STEPS = 2 * HALF_MINUTES * 60 * 60; // two halves at 60 steps a second

const reports: BalanceReport[] = [];
const results = () => {
  if (reports.length === 0) for (const seed of SEEDS) reports.push(playBalanced(seed, { halfMinutes: HALF_MINUTES }));
  return reports;
};

describe('five short matches with the full game', () => {
  it('none crashes, and each goes on to full time at the right step', () => {
    for (const r of results()) {
      expect(r.crash).toBe('');
      expect(r.finished).toBe(true);
      // (Track P, 2026-12-13) a half runs on until a penalty given in it is taken (Law 7, `Match.penaltyToComplete`): seed 5 now has
      // one at the end of its first half, so its match ends 422 steps late. Exactly on time otherwise, and never late without a penalty.
      expect(r.steps).toBeGreaterThanOrEqual(STEPS);
      if (r.steps !== STEPS) expect(r.penalties).toBeGreaterThan(0);
      expect(r.steps).toBeLessThan(STEPS + 60 * 60);
    }
  }, 120_000);

  it('the ball is never stuck: within 10 s of live play it has moved on or a restart has happened', () => {
    for (const r of results()) {
      expect(r.longestStuck).toBeLessThan(10);
      expect(r.longestLoose).toBeLessThan(10);
    }
  }, 120_000);

  it('they are matches: passes, shots and shape samples are all there', () => {
    for (const r of results()) {
      expect(r.passes).toBeGreaterThan(30);
      expect(r.shots).toBeGreaterThan(0);
      expect(r.shapeIn.samples + r.shapeOut.samples).toBeGreaterThan(300);
      expect(r.goals).toBe(r.score[0] + r.score[1]);
    }
  }, 120_000);

  it('the same seed twice gives the same report and the same final snapshot', () => {
    const again = playBalanced(3, { halfMinutes: HALF_MINUTES });
    expect(JSON.stringify(again)).toBe(JSON.stringify(results()[2]));
    const play = () => {
      const m = new Match(HOME_TEST, AWAY_TEST, { seed: 3, halfMinutes: HALF_MINUTES });
      while (!m.finished) m.step();
      return JSON.stringify(m.snapshot());
    };
    expect(play()).toBe(play());
  }, 120_000);
});
