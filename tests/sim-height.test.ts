import { describe, expect, it } from 'vitest';
import { SIM } from '../src/sim/config';
import { NO_INPUT, World, heightScale } from '../src/sim/world';
import type { SimInput } from '../src/sim/world';

/** M2 step 7a: a player has a height (default 1.80 m); the touch rhythm scales with it for a short player only. */
const run = (x: number): SimInput => ({ ...NO_INPUT, x });

function dribbleRun(height: number | undefined, seconds = 9) {
  const w = new World();
  w.setActive(0, true);
  const p = w.players[0]!;
  if (height !== undefined) p.height = height;
  p.x = -30;
  p.y = 12;
  w.ball.x = p.x + SIM.possession.gapWalk;
  w.ball.y = p.y;
  let nearest = Infinity;
  let farthest = 0;
  let sum = 0;
  let n = 0;
  const trail: number[] = [];
  for (let i = 0; i < Math.round(seconds / SIM.dt); i++) {
    w.step([run(1), NO_INPUT]);
    trail.push(w.ball.x, w.ball.y, p.x, p.y);
    if (i > 5 * 60 && w.ball.owner === 0) {
      const d = Math.hypot(w.ball.x - p.x, w.ball.y - p.y);
      nearest = Math.min(nearest, d);
      farthest = Math.max(farthest, d);
      sum += d;
      n++;
    }
  }
  return { nearest, farthest, mean: sum / n, trail, speed: p.speed };
}

describe('a player has a height (M2 step 7a)', () => {
  it('is 1.80 m by default, and the scale is exactly 1 at 1.80 m and for anyone taller', () => {
    expect(new World().players[0]!.height).toBe(SIM.player.height);
    expect(SIM.player.height).toBe(1.8);
    expect(heightScale({ height: 1.8 })).toBe(1);
    expect(heightScale({ height: 1.95 })).toBe(1);
    expect(heightScale({ height: 1.65 })).toBeCloseTo(1.65 / 1.8, 12);
  });

  it('an explicit 1.80 m plays exactly like the default, step for step', () => {
    const a = dribbleRun(undefined);
    const b = dribbleRun(1.8);
    expect(b.trail).toEqual(a.trail);
  });

  it('a taller player keeps the 1.80 m rhythm and distances exactly', () => {
    const a = dribbleRun(1.8);
    const b = dribbleRun(1.95);
    expect(b.trail).toEqual(a.trail);
  });

  it('a 1.65 m player carries the ball in proportion to his leg: the mean distance, the nearest and the farthest all scale', () => {
    const tall = dribbleRun(1.8);
    const short = dribbleRun(1.65);
    const s = 1.65 / 1.8;
    // (at the same full sprint, the ball stays with him, as in Zaid's first test)
    expect(short.speed).toBeCloseTo(tall.speed, 6);
    expect(short.mean / tall.mean).toBeCloseTo(s, 2);
    expect(short.nearest / tall.nearest).toBeCloseTo(s, 1);
    expect(short.farthest / tall.farthest).toBeCloseTo(s, 1);
    expect(short.farthest).toBeLessThan(tall.farthest);
    // the ball never leaves him: it is his on every step of the run
    const w = new World();
    w.setActive(0, true);
    w.players[0]!.height = 1.65;
    w.players[0]!.x = -30;
    w.ball.x = -30 + SIM.possession.gapWalk;
    for (let i = 0; i < 9 * 60; i++) {
      w.step([run(1), NO_INPUT]);
      if (i > 5) expect(w.ball.owner, `step ${i}`).toBe(0);
    }
  });

  it('a kick from a 1.65 m player still leaves the ball the contact delay after the button is let go', () => {
    const w = new World();
    w.setActive(0, true);
    w.players[0]!.height = 1.65;
    w.players[0]!.x = -20;
    w.ball.x = -20 + SIM.possession.gapWalk;
    w.step([NO_INPUT, NO_INPUT]);
    expect(w.ball.owner).toBe(0);
    for (let i = 0; i < 20; i++) w.step([{ ...NO_INPUT, x: 1, pass: true }, NO_INPUT]);
    w.step([{ ...NO_INPUT, x: 1 }, NO_INPUT]);
    for (let i = 0; i < 12; i++) w.step([{ ...NO_INPUT, x: 1 }, NO_INPUT]);
    expect(w.ball.owner).toBe(-1);
    expect(Math.hypot(w.ball.vx, w.ball.vy)).toBeGreaterThan(SIM.kick.passMin - 1);
  });
});
