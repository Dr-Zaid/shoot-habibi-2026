import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { AI } from '../src/sim/ai/tuning';
import { Match } from '../src/sim/match';

/**
 * Determinism holds for any tuning value: the same seed, the same options and the same tuning give the same match, step for step, whatever
 * the value is. Each match is played twice with every rule of Milestone 4 on (free kicks, penalties, offside, cards and sendings-off, added
 * time, the computer's substitutions), the second time after all the other matches have been played (so state carried from one match to
 * the next, a module-level cache say, would show), at several values of a tuning number that changes the match a lot (the computer's
 * rash-slide angle, `AI.slide.rashAngle`: 125 in the game; at 130 the "is deterministic" test of tests/rules-restarts.test.ts once failed,
 * on its count of set-ups, not on its comparison) and several seeds.
 *
 * (Whether a given seed produces enough set-ups to be interesting is a property of that trajectory, not of determinism, so this test asserts
 * nothing about counts.)
 */

const ANGLES = [100, 130, 180] as const;
const SEEDS = [7, 21, 64] as const;

function play(seed: number, rashAngle: number): string {
  const slide = AI.slide as { rashAngle: number };
  const before = slide.rashAngle;
  slide.rashAngle = rashAngle;
  try {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed, halfMinutes: 3, addedTime: true, computerSubs: true });
    while (!m.finished) m.step();
    return JSON.stringify({
      snapshot: m.snapshot(),
      refEvents: m.refEvents,
      setPieces: m.setPieceLog.map((s) => ({ ...s, targets: undefined, moving: undefined })),
      changes: m.squads.book.made,
      dismissals: m.squads.dismissals,
      lastAim: m.lastAimShot,
    });
  } finally {
    slide.rashAngle = before;
  }
}

describe('determinism whatever the tuning', () => {
  it('every (rash angle, seed) gives the same whole match twice, the second time after all the others', () => {
    const cases = ANGLES.flatMap((a) => SEEDS.map((s) => ({ a, s })));
    const first = new Map<string, string>();
    for (const c of cases) first.set(`${c.a}/${c.s}`, play(c.s, c.a));
    for (const c of [...cases].reverse()) expect(play(c.s, c.a), `rashAngle ${c.a}, seed ${c.s}`).toBe(first.get(`${c.a}/${c.s}`));
    // the tuning value really changes the match (otherwise this would prove little)
    expect(new Set(SEEDS.map((s) => first.get(`${ANGLES[0]}/${s}`))).size).toBe(SEEDS.length);
    expect(first.get(`${ANGLES[0]}/${SEEDS[0]}`)).not.toBe(first.get(`${ANGLES[2]}/${SEEDS[0]}`));
  }, 240_000);
});
