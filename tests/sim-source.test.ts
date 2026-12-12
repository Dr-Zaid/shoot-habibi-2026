import { describe, expect, it } from 'vitest';

/**
 * Determinism is the tightest rule of the simulation: the same seed and the same inputs must give the same match. So
 * nothing under src/sim/ or the team-data loaders may reach for an unseeded random number, a clock or the system's
 * random source. This test reads the source text of every file there and fails if any of them is named.
 */
const sources = {
  ...import.meta.glob('/src/sim/**/*.ts', { query: '?raw', import: 'default', eager: true }),
  ...import.meta.glob('/src/data/**/*.ts', { query: '?raw', import: 'default', eager: true }),
} as Record<string, string>;

const BANNED: Array<[string, RegExp]> = [
  ['Math.random', /Math\s*\.\s*random/],
  ['Date', /\bDate\b/],
  ['performance.now', /performance\s*\.\s*now/],
  ['crypto', /\bcrypto\b/],
];

describe('the simulation source stays deterministic', () => {
  it('reads the sim and data files (so the scan cannot pass by finding nothing)', () => {
    const names = Object.keys(sources);
    for (const f of ['/src/sim/world.ts', '/src/sim/match.ts', '/src/sim/rng.ts', '/src/data/team.ts', '/src/data/teams/index.ts']) {
      expect(names).toContain(f);
    }
  });

  it('has no Math.random, Date, performance.now or crypto in any of them', () => {
    const hits: string[] = [];
    for (const [file, text] of Object.entries(sources)) {
      for (const [name, re] of BANNED) if (re.test(text)) hits.push(`${file}: ${name}`);
    }
    expect(hits).toEqual([]);
  });
});
