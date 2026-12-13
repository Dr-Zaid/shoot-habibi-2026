import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { BREAK_IDLE_MS, BreakCard, COUNT_IN_MS, Holds, KICKOFF_WAIT_MS, KickoffWait } from '../src/host/holds';
import { Match } from '../src/sim/match';
import { NO_INPUT } from '../src/sim/world';

/** The judge's findings 1a, 4, 5, 10, 11: why the match is held, and who may let it go (src/host/holds.ts). */
describe('who may resume a pause (finding 1a)', () => {
  it('a phone pauses and resumes its own pause', () => {
    const h = new Holds();
    expect(h.person(0)).toBe('paused');
    expect(h.paused).toBe(true);
    expect(h.person(0)).toBe('resumed');
    expect(h.stopped).toBe(false);
  });

  it("the other phone cannot resume a player's pause; the pauser can", () => {
    const h = new Holds();
    h.person(1);
    expect(h.person(0)).toBe('refused');
    expect(h.person(0, false)).toBe('refused');
    expect(h.paused).toBe(true);
    expect(h.pausedBy).toBe(1);
    expect(h.person(1)).toBe('resumed');
    expect(h.stopped).toBe(false);
  });

  it('a phone that reconnects during the other player\'s pause does not resume it (the judge\'s case 1)', () => {
    const h = new Holds();
    h.person(1, true); // player 2 pauses
    h.drop(0); // player 1's page is reloaded
    expect(h.back(0, 1000)).toBe(true); // ... and he taps Ready again
    expect(h.paused).toBe(true); // still player 2's pause
    expect(h.count(1000)).toBe(0);
    expect(h.person(1, false, 2000)).toBe('resumed');
    expect(h.stopped).toBe(false);
  });

  it('a drop holds the match until that phone is back on its play screen, then counts in 3, 2, 1', () => {
    const h = new Holds();
    h.drop(1);
    expect(h.paused).toBe(true);
    expect(h.person(0)).toBe('same'); // the other phone cannot wave it away
    expect(h.paused).toBe(true);
    h.back(1, 10_000);
    expect(h.paused).toBe(false);
    expect(h.stopped).toBe(true); // the count-in
    expect(h.count(10_000)).toBe(3);
    expect(h.count(11_100)).toBe(2);
    expect(h.count(12_100)).toBe(1);
    expect(h.tick(10_000 + COUNT_IN_MS - 1)).toBe(false);
    expect(h.tick(10_000 + COUNT_IN_MS)).toBe(true);
    expect(h.stopped).toBe(false);
  });

  it("a drop during another person's pause adds its own hold: the pauser's resume waits for the phone", () => {
    const h = new Holds();
    h.person(0);
    h.drop(1);
    h.person(0, false);
    expect(h.paused).toBe(true);
    expect(h.has('drop', 1)).toBe(true);
    h.back(1, 0);
    expect(h.stopped).toBe(true);
    h.tick(COUNT_IN_MS);
    expect(h.stopped).toBe(false);
  });

  it('the computer\'s keyboard and mouse can always resume, even a pause of a phone that is gone', () => {
    const h = new Holds();
    h.person(1);
    h.drop(1);
    expect(h.person('computer')).toBe('resumed');
    expect(h.stopped).toBe(false);
  });

  it("a phone may resume the computer's own pause (Escape, a hidden tab)", () => {
    const h = new Holds();
    h.person('computer');
    expect(h.person(0)).toBe('resumed');
    h.hidden();
    expect(h.paused).toBe(true);
    expect(h.person(1)).toBe('resumed');
  });

  it('a press during the count-in pauses again', () => {
    const h = new Holds();
    h.drop(0);
    h.back(0, 0);
    expect(h.person(1)).toBe('paused');
    expect(h.paused).toBe(true);
    expect(h.tick(COUNT_IN_MS)).toBe(false);
  });
});

describe("the phone's settings panel (finding 10)", () => {
  it('holds the match while open; closing releases with a count-in', () => {
    const h = new Holds();
    h.gear(0, true, 0);
    expect(h.paused).toBe(true);
    h.gear(0, false, 500);
    expect(h.paused).toBe(false);
    expect(h.count(500)).toBe(3);
  });

  it('in practice (nobody to catch out) closing it resumes at once', () => {
    const h = new Holds();
    h.gear(0, true, 0, false);
    h.gear(0, false, 0, false);
    expect(h.stopped).toBe(false);
  });

  it("closing the panel during another person's pause does not resume it", () => {
    const h = new Holds();
    h.person(1);
    h.gear(0, true, 0);
    h.gear(0, false, 0);
    expect(h.paused).toBe(true);
  });

  it('a phone that drops with its panel open leaves only its drop hold', () => {
    const h = new Holds();
    h.gear(1, true, 0);
    h.drop(1);
    expect(h.has('gear', 1)).toBe(false);
    h.back(1, 0);
    expect(h.paused).toBe(false);
  });
});

describe('a hidden tab (finding 11)', () => {
  it('pauses, and the pause stays when the tab comes back', () => {
    const h = new Holds();
    h.hidden();
    h.hidden();
    expect(h.reasons.length).toBe(1);
    expect(h.tick(1e9)).toBe(false);
    expect(h.paused).toBe(true);
  });
});

describe('the kick-off waits for its human (finding 4)', () => {
  it("a human's kick-off waits for his first push, the computer's does not", () => {
    const k = new KickoffWait();
    k.kickoff();
    expect(k.free).toBe(false);
    k.begin(-1, 0);
    expect(k.free).toBe(true);
    k.kickoff();
    k.begin(0, 1000);
    expect(k.free).toBe(false);
    expect(k.look(false, 2000)).toBe(false);
    expect(k.secondsLeft(2000)).toBe(5);
    expect(k.look(true, 3000)).toBe(true);
    expect(k.free).toBe(true);
    expect(k.autoPass()).toBeNull(); // he took it himself: nothing is sent for him
  });

  it('after the wait the computer taps Pass for him: held, then let go', () => {
    const k = new KickoffWait();
    k.kickoff();
    k.begin(0, 0);
    expect(k.look(false, KICKOFF_WAIT_MS)).toBe(true);
    const taps: (boolean | null)[] = [];
    for (let i = 0; i < 20; i++) taps.push(k.autoPass());
    expect(taps.slice(0, 6).every((x) => x === true)).toBe(true);
    expect(taps.slice(6, 18).every((x) => x === false)).toBe(true);
    expect(taps[18]).toBeNull();
  });

  it('in a real match the tap takes the kick-off: the ball leaves the centre spot and the clock has not run before it', () => {
    for (const seed of [1, 7, 42]) {
      const m = new Match(HOME_TEST, AWAY_TEST, { seed, halfMinutes: 5, difficulty: 'normal', humans: [{ team: 0 }], kickoffTeam: 0 });
      const k = new KickoffWait();
      k.kickoff();
      k.begin(0, 0);
      // nobody touches anything for the whole wait: the page does not step the match, so the clock reads 0:00
      expect(k.look(false, KICKOFF_WAIT_MS)).toBe(true);
      expect(m.clock).toEqual({ minute: 0, second: 0 });
      let left = false;
      for (let i = 0; i < 60 && !left; i++) {
        const tap = k.autoPass();
        m.step([], [{ ...NO_INPUT, pass: tap === true }]);
        const b = m.world.ball;
        left = Math.hypot(b.x, b.y) > 2;
      }
      expect(left, `seed ${seed}`).toBe(true);
    }
  });
});

describe('the half-time card (finding 5)', () => {
  it('stays until Continue, or closes after 20 s with nobody acting; never while the substitutions list is open', () => {
    const c = new BreakCard();
    c.start('half', 0);
    expect(c.expired(BREAK_IDLE_MS - 1, false)).toBe(false);
    c.touched(10_000);
    expect(c.expired(BREAK_IDLE_MS + 1, false)).toBe(false);
    expect(c.expired(60_000, true)).toBe(false); // the list is open: the time starts again from now
    expect(c.expired(60_000 + BREAK_IDLE_MS - 1, false)).toBe(false);
    expect(c.expired(60_000 + BREAK_IDLE_MS, false)).toBe(true);
    c.close();
    expect(c.expired(1e9, false)).toBe(false);
  });
});
