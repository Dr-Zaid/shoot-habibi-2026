import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { SIM } from '../src/sim/config';
import { Match } from '../src/sim/match';
import { NO_INPUT, World } from '../src/sim/world';

/**
 * Law 10: a goal is scored when the WHOLE of the ball passes over the goal line, between the posts and under the bar. The line's outer
 * edge is x = +-52.5 (the same edge a ball must be wholly past to be out of play), so the ball's middle must be a radius beyond it.
 * Found by the sound builder (2026-12-13): a parry on the line counted as a goal with the ball's middle 1 cm past the line.
 */
const HALF = SIM.pitch.length / 2;
const R = SIM.ball.radius;

describe('a goal is the whole ball over the line', () => {
  it('seed 64, step 6449: the keeper parries a shot on his line with the ball 1 cm over it; it is a save, not a goal, and the ball is back in play', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 64, halfMinutes: 3, addedTime: true, computerSubs: true });
    let parry = -1;
    let deepest = 0;
    while (m.steps < 6470) {
      m.step();
      const w = m.world;
      if (m.steps >= 6440) {
        expect(m.lastEvents.goal).toBe(-1);
        expect(w.ball.inNet).toBe(0);
        deepest = Math.max(deepest, Math.abs(w.ball.x) - HALF);
        if (w.lastSave.step === w.steps - 1 && w.lastSave.kind === 'parry') parry = m.steps;
      }
    }
    expect(parry).toBe(6449);
    expect(m.score).toEqual([0, 0]);
    // it went over the edge of the line by less than its own radius, and came back
    expect(deepest).toBeLessThan(R);
    expect(Math.abs(m.world.ball.x)).toBeLessThan(HALF - 1);
  });

  /** A ball rolling slowly at the middle of the goal along -x from 0.2 m in front of the line, nobody near. */
  function roll(speed: number): World {
    const w = new World();
    w.autoRestart = false;
    w.placeBall(-HALF + 0.2, 0);
    w.ball.vx = -speed;
    for (let i = 0; i < 180; i++) w.step([NO_INPUT, NO_INPUT]);
    return w;
  }

  it('a ball that stops with its middle on the line, or less than a radius past it, is not a goal; one that rolls on is', () => {
    const short = roll(1.25);
    expect(short.goals).toBe(0);
    expect(short.ball.inNet).toBe(0);
    expect(-short.ball.x - HALF).toBeGreaterThan(0); // part of it is over the line ...
    expect(-short.ball.x - HALF).toBeLessThan(R); // ... not all of it
    const over = roll(1.6);
    expect(over.goals).toBe(1);
    expect(over.ball.inNet).toBe(-1);
  });
});
