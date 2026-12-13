import { describe, expect, it } from 'vitest';
import { SIM } from '../src/sim/config';
import { NO_INPUT, World } from '../src/sim/world';

/**
 * Law 10: a goal is scored when the WHOLE of the ball passes over the goal line, between the posts and under the bar. The line's outer
 * edge is x = +-52.5 (the same edge a ball must be wholly past to be out of play), so the ball's middle must be a radius beyond it.
 * Found by the sound builder (2026-12-13): a parry on the line counted as a goal with the ball's middle 1 cm past the line.
 */
const HALF = SIM.pitch.length / 2;
const R = SIM.ball.radius;

describe('a goal is the whole ball over the line', () => {
  /**
   * The case found in seed 64 (step 6449), rebuilt as a fixed scene so it does not hang on one match's path: a shot crosses the edge of
   * the line, and the moment its middle is `past` beyond it the keeper's hands send it back out (the parry is applied to the ball here,
   * so the test is about the line, not about how the keeper's hands are judged). Returns the world and how deep the middle went.
   */
  function parried(past: number): { w: World; deepest: number } {
    const w = new World([{ team: 0, x: -HALF + 3, y: -6, heading: 0 }, { team: 1, x: 0, y: 30, heading: 0 }]);
    w.autoRestart = false;
    w.placeBall(-HALF + 0.3, 0.8);
    Object.assign(w.ball, { z: 0.9, vx: -1.2, vy: 0, vz: 0 });
    w.ball.lastTouch = w.ball.lastContact = 1;
    let deepest = 0;
    let turned = false;
    for (let i = 0; i < 90; i++) {
      w.step([NO_INPUT, NO_INPUT]);
      deepest = Math.max(deepest, -w.ball.x - HALF);
      if (!turned && -w.ball.x - HALF >= past) {
        Object.assign(w.ball, { vx: 7, vy: 2, vz: 1.5 });
        w.ball.lastTouch = w.ball.lastContact = 0;
        turned = true;
      }
    }
    expect(turned).toBe(true);
    return { w, deepest };
  }

  it('a parry on the line with the ball 1 cm over it is a save, not a goal, and the ball is back in play', () => {
    const { w, deepest } = parried(0.01);
    expect(deepest).toBeGreaterThan(0.005); // part of it went over the edge of the line ...
    expect(deepest).toBeLessThan(R); // ... not all of it
    expect(w.goals).toBe(0);
    expect(w.ball.inNet).toBe(0);
    expect(w.ball.x).toBeGreaterThan(-HALF + 1);
    // the same parry once the whole ball is over is too late: a goal
    expect(parried(R + 0.02).w.goals).toBe(1);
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
