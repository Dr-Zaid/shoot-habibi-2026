import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST, TEAMS, teamById } from '../src/data/teams';
import { Match } from '../src/sim/match';
import { stillTrial, ZONES } from '../tools/defend-lib';

/**
 * The judge's cheat (2026-12-13): "score once, then stand still". A person's man stood with the ball at his own penalty area and some sides
 * (Italy, Sporting Tokens, Deep Learning Rovers: low pressing) never challenged him; their presser shadowed him 3 to 6 m off for minutes.
 * The rule now: whatever the style, a man who stands or dawdles on the ball is closed down and challenged (`TeamBrain.dawdling`), sooner
 * near a penalty area, softer on Easy. Every team at every difficulty, the carrier still at his own box, at halfway and at theirs, with two of
 * theirs 4 and 6 m off as the judge saw (tools/defend-lib.ts `stillTrial`).
 */
const LIMIT = { easy: 7, normal: 4, hard: 3, legend: 3 } as const;

describe('nobody stands still on the ball unchallenged', () => {
  for (const level of ['easy', 'normal', 'hard', 'legend'] as const) {
    it(`${level}: every team challenges a still carrier within ${LIMIT[level]} s, at his own box, at halfway and at theirs`, () => {
      const slow: string[] = [];
      for (const t of TEAMS) {
        for (const zone of ZONES) {
          const r = stillTrial(t.id, level, zone, 1, 12);
          if (!(r.challenge <= LIMIT[level])) slow.push(`${t.id} ${zone}: ${r.challenge.toFixed(1)} s`);
        }
      }
      expect(slow).toEqual([]);
    }, 120_000);
  }

  it("the judge's case, Italy at Normal, his own box: challenged (it never was)", () => {
    for (const seed of [1, 2, 3]) {
      const r = stillTrial('italy', 'normal', 'ownBox', seed, 30);
      expect(r.challenge).toBeLessThan(LIMIT.normal);
    }
  });

  /** The longest unbroken time (s) the person's man has the ball in play in a whole match in which the person touches nothing. */
  function idleMatch(away: string, level: 'normal' | 'hard', seed: number): number {
    const m = new Match(HOME_TEST, teamById(away) ?? AWAY_TEST, { seed, difficulty: level, halfMinutes: 3, kickoffTeam: 1, humans: [{ team: 0 }] });
    let run = 0;
    let worst = 0;
    while (!m.finished) {
      m.step([], [null]);
      const o = m.world.ball.owner;
      run = m.state === 'play' && o >= 0 && o === m.controlled(0) ? run + 1 : 0;
      worst = Math.max(worst, run);
    }
    return worst / 60;
  }

  // the judge's repro (Italy, Normal, seed 3, the person touching nothing: 157 s on the ball in his own box), and a still man after a
  // scrum (the standard side at Hard, seed 3: the defenders held their tackles for the scrum and never stopped holding, 15 s with one of
  // theirs at his shoulder; `AI.ball.scrumHold`)
  it('whole matches with the person touching nothing: he never keeps the ball 10 s on end', () => {
    expect(idleMatch('italy', 'normal', 3)).toBeLessThan(10);
    expect(idleMatch('away-test', 'hard', 3)).toBeLessThan(10);
  }, 60_000);
});
