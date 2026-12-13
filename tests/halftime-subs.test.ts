import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { Match } from '../src/sim/match';

/**
 * Finding 5: the half-time card offers Substitutions. The host opens the card on the step that says half time, with the match held. The
 * simulation has already made its half-time changes on that step (Squads.begin(true)), so a change asked for on the card is queued for the next
 * stoppage, as in play: the card says exactly that, and this test keeps it honest. (Making it free needs the simulation to take changes during the
 * break: reported for the builder of src/sim/, which this builder does not touch.)
 */
describe('a change made on the half-time card', () => {
  it('is accepted and queued for the next stoppage, as the card says', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 5, halfMinutes: 3, difficulty: 'normal', humans: [{ team: 0 }], computerSubs: false });
    let n = 0;
    while (!m.lastEvents.halfTime && n++ < 100_000) m.step();
    expect(m.half).toBe(2);
    const v = m.squads.view(0);
    const bench = v.bench.find((b) => b.position !== 'GK' && !b.unavailable)!;
    const r = m.requestSubstitution(0, 5, bench.roster);
    expect(r.ok).toBe(true);
    expect(m.squads.view(0).queued).toBe(1);
    // play on until it is made (at the next stoppage; whether it costs a window is the simulation's business, not the card's promise)
    let k = 0;
    while (m.squads.view(0).changesMade === 0 && k++ < 40_000 && !m.finished) m.step();
    const after = m.squads.view(0);
    expect(after.changesMade).toBe(1);
    expect(after.queued).toBe(0);
  });
});
