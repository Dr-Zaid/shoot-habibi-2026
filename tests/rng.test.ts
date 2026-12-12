import { describe, expect, it } from 'vitest';
import { Rng } from '../src/sim/rng';

const take = (r: Rng, n: number) => Array.from({ length: n }, () => r.next());

describe('seeded random numbers', () => {
  it('gives the same sequence for the same seed', () => {
    expect(take(new Rng(12345), 200)).toEqual(take(new Rng(12345), 200));
  });

  it('gives different sequences for different seeds', () => {
    expect(take(new Rng(1), 10)).not.toEqual(take(new Rng(2), 10));
  });

  it('stays in [0, 1) and spreads out', () => {
    const r = new Rng(99);
    let sum = 0;
    const n = 20000;
    for (let i = 0; i < n; i++) {
      const v = r.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      sum += v;
    }
    expect(sum / n).toBeGreaterThan(0.48);
    expect(sum / n).toBeLessThan(0.52);
  });

  it('replays from a saved state', () => {
    const r = new Rng(7);
    take(r, 17);
    const saved = r.state;
    const a = take(r, 25);
    r.state = saved;
    expect(take(r, 25)).toEqual(a);
  });

  it('int, range and chance stay inside their bounds', () => {
    const r = new Rng(5);
    for (let i = 0; i < 1000; i++) {
      const k = r.int(6);
      expect(Number.isInteger(k) && k >= 0 && k < 6).toBe(true);
      const v = r.range(-3, 3);
      expect(v).toBeGreaterThanOrEqual(-3);
      expect(v).toBeLessThan(3);
    }
    expect(r.chance(0)).toBe(false);
    expect(r.chance(1)).toBe(true);
  });
});
