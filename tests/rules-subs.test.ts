import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { PadNav, PauseModel, fits, keyRatings, limitsText, type PauseAction } from '../src/host/pause';
import { BTN, isHostMessage, isPadMessage } from '../src/net/protocol';
import { SIM } from '../src/sim/config';
import { Match, type MatchOptions } from '../src/sim/match';
import { Rng } from '../src/sim/rng';
import { SUBS, SubsBook, chooseComputerSubs, pickBench, type SubView } from '../src/sim/rules/subs';

/**
 * Milestone 4, step 6: substitutions. A bench of seven, up to five changes in at most three stoppages plus half-time; a change is made only at a
 * stoppage, the man who goes off walks to the boundary and the substitute enters at the halfway line; a sent-off man is not replaced; the
 * computer changes tired men (and sometimes a forward for a defender when it is behind late); a person asks through the pause menu, whose
 * logic is a pure function tested here without a page. Standing players, 3-minute halves.
 */

const SPS = Math.round(1 / SIM.dt);
const W = SIM.pitch.width;
const newMatch = (o: MatchOptions = {}) => new Match(HOME_TEST, AWAY_TEST, { kickoffTeam: 0, brains: false, ballPlay: false, halfMinutes: 3, addedTime: true, ...o });

/** A stoppage (a throw-in is awarded), and the steps until it has been dealt with (the men gone, the set-up begun). */
function stoppage(m: Match): void {
  m.awardRestart('throwIn', 0, 0, 34);
  for (let i = 0; i < 30 * SPS && m.state === 'stoppage'; i++) m.step();
}

const BENCH = { GK: 11, CB: 12, RB: 13, CM: 14, LM: 15, ST1: 16, ST2: 17 };

describe('the limits (the book on its own)', () => {
  const facts = { onPitch: true, onBench: true, goalkeeper: false };

  it('a sixth change is refused: five at most, counting what is waiting', () => {
    const b = new SubsBook();
    for (let k = 0; k < 5; k++) {
      expect(b.check(0, 1, { slot: k + 1, bench: 12 + k }, facts)).toBeNull();
      b.push(0, { slot: k + 1, bench: 12 + k });
    }
    expect(b.check(0, 1, { slot: 6, bench: 17 }, facts)).toBe('changes');
    expect(b.check(1, 1, { slot: 6, bench: 17 }, facts)).toBeNull(); // the other team has its own five
    // and made ones count too
    const c = new SubsBook();
    c.record(0, [1, 2, 3, 4, 5].map((k) => ({ slot: k, bench: 11 + k, team: 0, step: 0, half: 1, off: k, halfTime: false })), true, 40);
    expect(c.check(0, 1, { slot: 6, bench: 17 }, facts)).toBe('changes');
    expect(c.changesLeft(0)).toBe(0);
  });

  it('a fourth stoppage is refused in the second half, half-time is not counted, and the same man cannot be asked for twice', () => {
    const b = new SubsBook();
    const made = (slot: number, bench: number, halfTime: boolean) => ({ slot, bench, team: 0 as const, step: 0, half: 1 as const, off: slot, halfTime });
    b.record(0, [made(1, 12, false)], false, 20);
    b.record(0, [made(2, 13, false)], false, 30);
    expect(b.windows[0]).toBe(2);
    b.record(0, [made(3, 14, true)], true, 45); // half-time: a change, not a stoppage
    expect(b.windows[0]).toBe(2);
    expect(b.changes[0]).toBe(3);
    expect(b.windowsLeft(0)).toBe(1);
    expect(b.check(0, 2, { slot: 4, bench: 15 }, facts)).toBeNull();
    b.record(0, [made(4, 15, false)], false, 60);
    expect(b.windows[0]).toBe(SUBS.maxWindows);
    expect(b.check(0, 2, { slot: 5, bench: 16 }, facts)).toBe('windows');
    expect(b.check(0, 1, { slot: 5, bench: 16 }, facts)).toBeNull(); // in the first half it may wait for half-time
    b.push(0, { slot: 5, bench: 16 });
    expect(b.check(0, 1, { slot: 5, bench: 17 }, facts)).toBe('duplicate');
    expect(b.check(0, 1, { slot: 6, bench: 16 }, facts)).toBe('duplicate');
    // with no window left, a waiting request is not due at an ordinary stoppage, but it is at half-time
    expect(b.due(0, false)).toEqual([]);
    expect(b.due(0, true)).toEqual([{ slot: 5, bench: 16 }]);
  });

  it('the facts a request is checked against: not on the pitch, not on the bench, and the keeper only for the keeper', () => {
    const b = new SubsBook();
    expect(b.check(0, 1, { slot: 3, bench: 12 }, { ...facts, onPitch: false })).toBe('notOnPitch');
    expect(b.check(0, 1, { slot: 3, bench: 12 }, { ...facts, onBench: false })).toBe('notOnBench');
    expect(b.check(0, 1, { slot: 3, bench: 11 }, { ...facts, goalkeeper: true })).toBe('goalkeeper');
  });
});

describe('a change in a match', () => {
  it('is made only at a stoppage: asking in open play changes nobody until play stops', () => {
    const m = newMatch();
    expect(m.requestSubstitution(0, 10, BENCH.ST1)).toEqual({ ok: true });
    for (let i = 0; i < 600; i++) m.step();
    expect(m.state).toBe('play');
    expect(m.squads.roster[0][10]).toBe(10);
    expect(m.squads.book.changes[0]).toBe(0);
    expect(m.squads.book.queue[0]).toEqual([{ slot: 10, bench: BENCH.ST1 }]);
    m.awardRestart('throwIn', 1, 0, 34);
    expect(m.state).toBe('stoppage');
    expect(m.squads.book.changes[0]).toBe(1); // counted when it is allowed
    expect(m.squads.book.windows[0]).toBe(1);
  });

  it('the man who goes off walks to the nearest boundary; the substitute enters at the halfway line, fresh, with his own ratings, and the man who went off cannot return', () => {
    const m = newMatch();
    const idx = 10; // team 0's second striker
    m.world.placePlayer(idx, 20, 12, 0); // he is nearer the near touchline than the end
    m.world.players[idx]!.stamina = 0.2;
    expect(m.requestSubstitution(0, 10, BENCH.ST1)).toEqual({ ok: true });
    m.awardRestart('throwIn', 1, 0, 34);
    expect(m.state).toBe('stoppage');
    expect(m.world.dead).toBe(true);
    let last = { x: 20, y: 12 };
    let maxStep = 0;
    let steps = 0;
    while (m.squads.roster[0][10] === 10 && steps < 15 * SPS) {
      m.step();
      steps++;
      const p = m.world.players[idx]!;
      if (m.squads.roster[0][10] === 10) {
        maxStep = Math.max(maxStep, Math.hypot(p.x - last.x, p.y - last.y));
        last = { x: p.x, y: p.y };
      }
    }
    expect(maxStep).toBeLessThan(0.2); // he walked (a jog is 0.075 m a step)
    expect(steps).toBeLessThan(10 * SPS); // within ten seconds of the signal (2026/27)
    // the step on which the change was made: the substitute is at the halfway line, just outside the touchline on the side the man left by
    const p = m.world.players[idx]!;
    expect(m.squads.roster[0][10]).toBe(BENCH.ST1);
    expect(p.active).toBe(true);
    expect(p.x).toBe(0);
    expect(Math.abs(p.y)).toBeGreaterThan(W / 2);
    expect(Math.abs(p.y)).toBeLessThan(W / 2 + 2);
    expect(p.y).toBeGreaterThan(0); // the side he left by
    expect(p.stamina).toBe(1);
    expect(p.ratings).toBe(HOME_TEST.players[BENCH.ST1]!.ratings);
    expect(p.height).toBe(HOME_TEST.players[BENCH.ST1]!.height);
    expect(m.squads.playerOf(idx)!.number).toBe(HOME_TEST.players[BENCH.ST1]!.number);
    expect(m.squads.cameOn[0][BENCH.ST1]).toBe(true);
    // the restart goes on: the throw-in is set up
    for (let i = 0; i < 10 * SPS && m.state === 'stoppage'; i++) m.step();
    expect(m.state).toBe('setPiece');
    // the man who went off cannot come back, and cannot be asked for as a substitute
    expect(m.requestSubstitution(0, 9, 10)).toEqual({ ok: false, reason: 'notOnBench' });
    expect(m.squads.view(0).bench.find((b) => b.roster === BENCH.ST1)!.unavailable).toBe(true);
  });

  it('a substitute who is sent off cannot be replaced either; neither can a man sent off', () => {
    const m = newMatch();
    expect(m.requestSubstitution(0, 3, BENCH.CB)).toEqual({ ok: true });
    stoppage(m);
    expect(m.squads.roster[0][3]).toBe(BENCH.CB);
    m.squads.noteRed(3, false);
    stoppage(m);
    expect(m.world.players[3]!.active).toBe(false);
    expect(m.squads.roster[0][3]).toBe(-1);
    expect(m.requestSubstitution(0, 3, BENCH.RB)).toEqual({ ok: false, reason: 'notOnPitch' });
    expect(m.world.players.filter((p) => p.team === 0 && p.active)).toHaveLength(10);
    expect(m.squads.sentOffRoster[0][BENCH.CB]).toBe(true);
  });

  it('the keeper is replaced by the bench keeper only, and an outfield man by an outfield man only', () => {
    const m = newMatch();
    expect(m.requestSubstitution(0, 0, BENCH.CB)).toEqual({ ok: false, reason: 'goalkeeper' });
    expect(m.requestSubstitution(0, 4, BENCH.GK)).toEqual({ ok: false, reason: 'goalkeeper' });
    expect(m.requestSubstitution(0, 0, BENCH.GK)).toEqual({ ok: true });
    stoppage(m);
    expect(m.squads.roster[0][0]).toBe(BENCH.GK);
    expect(m.world.players[0]!.keeper.side).not.toBe(0);
    expect(m.world.players[0]!.ratings).toBe(HOME_TEST.players[BENCH.GK]!.ratings);
  });

  it('five changes in three stoppages, then a fourth stoppage is refused in the second half; half-time is not one of the three', () => {
    const m = newMatch();
    // stoppage 1: two changes; stoppage 2: one; stoppage 3: one
    expect(m.requestSubstitution(0, 1, BENCH.RB)).toEqual({ ok: true });
    expect(m.requestSubstitution(0, 10, BENCH.ST1)).toEqual({ ok: true });
    stoppage(m);
    expect(m.squads.book.windows[0]).toBe(1);
    expect(m.requestSubstitution(0, 9, BENCH.ST2)).toEqual({ ok: true });
    stoppage(m);
    expect(m.requestSubstitution(0, 7, BENCH.CM)).toEqual({ ok: true });
    stoppage(m);
    expect(m.squads.book.windows[0]).toBe(3);
    expect(m.squads.book.changes[0]).toBe(4);
    // a fifth change asked for in the first half waits for half-time
    expect(m.requestSubstitution(0, 5, BENCH.LM)).toEqual({ ok: true });
    stoppage(m);
    expect(m.squads.book.changes[0]).toBe(4);
    expect(m.squads.book.windows[0]).toBe(3);
    expect(m.squads.roster[0][5]).toBe(5);
    // half-time: the change is made, and it is not a window
    while (m.half === 1) m.step();
    expect(m.squads.book.changes[0]).toBe(5);
    expect(m.squads.book.windows[0]).toBe(3);
    expect(m.squads.roster[0][5]).toBe(BENCH.LM);
    expect(m.squads.departures).toHaveLength(0);
    // a sixth is refused (changes), and so is a stoppage after the third (windows) for a team that still had a change
    expect(m.requestSubstitution(0, 2, BENCH.CB)).toEqual({ ok: false, reason: 'changes' });
    const n = newMatch();
    for (const [slot, bench] of [[1, BENCH.RB], [2, BENCH.CB], [3, BENCH.CM]] as const) {
      n.requestSubstitution(0, slot, bench);
      stoppage(n);
    }
    expect(n.squads.book.windows[0]).toBe(3);
    while (n.half === 1) n.step();
    expect(n.requestSubstitution(0, 4, BENCH.LM)).toEqual({ ok: false, reason: 'windows' });
    // the other team still has its three
    expect(n.requestSubstitution(1, 4, BENCH.LM)).toEqual({ ok: true });
  }, 120_000);

  it('both teams may change at one stoppage; when the man a person controls is replaced, control goes to another man', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { kickoffTeam: 0, brains: false, ballPlay: false, halfMinutes: 3, humans: [{ team: 0 }] });
    const ctrl = m.controlled(0);
    expect(ctrl).toBeGreaterThan(0);
    expect(m.requestSubstitution(0, ctrl, BENCH.CB)).toEqual({ ok: true });
    expect(m.requestSubstitution(1, 10, BENCH.ST1)).toEqual({ ok: true });
    stoppage(m);
    expect(m.squads.roster[0][ctrl]).toBe(BENCH.CB);
    expect(m.squads.roster[1][10]).toBe(BENCH.ST1);
    expect(m.squads.book.windows).toEqual([1, 1]);
    expect(m.controlled(0)).toBeGreaterThan(0);
    expect(m.world.players[m.controlled(0)]!.active).toBe(true);
  }, 60_000);
});

describe('the computer\'s changes', () => {
  /** A match of standing players played on to the given match minute. */
  function toMinute(m: Match, minute: number): void {
    while (m.matchSeconds < minute * 60 && !m.finished) m.step();
  }

  it('makes none before about minute 55, and then changes the men who are tired, by position, at the next stoppage', () => {
    const m = newMatch({ computerSubs: true });
    const tire = () => {
      m.squads.fatigue[11 + 9] = 0.2;
      m.squads.fatigue[11 + 5] = 0.3;
      m.squads.fatigue[11 + 3] = 0.9;
    };
    toMinute(m, 30);
    tire();
    stoppage(m);
    expect(m.squads.book.made).toHaveLength(0); // too early
    toMinute(m, 57);
    expect(m.half).toBe(2);
    tire(); // (the measure is an average over a minute and a bit: it recovers while nothing is asked of them)
    stoppage(m);
    const made = m.squads.book.made;
    expect(made.map((c) => [c.team, c.slot, c.bench])).toEqual([
      [1, 9, 16], // the most tired first: a striker for a striker
      [1, 5, 15], // a left midfielder for a left midfielder
    ]);
    expect(m.squads.roster[1][9]).toBe(16);
    expect(m.squads.roster[1][5]).toBe(15);
    expect(m.squads.roster[1][3]).toBe(3); // fresh: not touched
    expect(m.squads.book.changes[1]).toBe(2);
    expect(m.squads.book.windows[1]).toBe(1);
    expect(m.world.players[11 + 9]!.stamina).toBe(1);
    expect(m.squads.fatigue[11 + 9]).toBe(1);
    // the other team was fresh: nothing for it
    expect(m.squads.book.changes[0]).toBe(0);
  }, 60_000);

  it('never changes the team a person plays, and spaces its changes out (at least eight match minutes between two windows)', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { kickoffTeam: 0, brains: false, ballPlay: false, halfMinutes: 3, addedTime: true, computerSubs: true, humans: [{ team: 0 }] });
    toMinute(m, 58);
    for (const i of [9, 10, 11 + 9]) m.squads.fatigue[i] = 0.1;
    stoppage(m);
    expect(m.squads.book.changes[0]).toBe(0);
    expect(m.squads.book.changes[1]).toBe(1);
    // right away another man is tired: not now, only after the gap
    m.squads.fatigue[11 + 8] = 0.1;
    stoppage(m);
    expect(m.squads.book.windows[1]).toBe(1);
    toMinute(m, 58 + SUBS.gapMinutes + 1);
    m.squads.fatigue[11 + 8] = 0.1;
    stoppage(m);
    expect(m.squads.book.windows[1]).toBe(2);
    expect(m.squads.roster[1][8]).not.toBe(8);
  }, 60_000);

  it('behind late, sometimes a forward for a defender (a draw from its own generator, not the match\'s)', () => {
    const m = newMatch({ computerSubs: true });
    toMinute(m, 72);
    m.score[0] = 1; // team 1 trails
    const rngBefore = m.rng.state;
    for (let k = 0; k < 8 && m.squads.book.made.length === 0; k++) stoppage(m);
    expect(m.rng.state).toBe(rngBefore); // the match's own random numbers were not used
    const c = m.squads.book.made[0]!;
    expect(c.team).toBe(1);
    expect([16, 17]).toContain(c.bench); // a striker comes on
    expect(['CB', 'LB', 'RB', 'CM', 'LM', 'RM']).toContain(AWAY_TEST.players[c.off]!.position);
    expect(AWAY_TEST.players[c.off]!.position === 'CB' || AWAY_TEST.players[c.off]!.position === 'LB' || AWAY_TEST.players[c.off]!.position === 'RB').toBe(true); // a defender first
  }, 60_000);

  it('the choice on its own: tired men first (most tired first), never the keeper, a match of fresh men changes nobody', () => {
    const rng = new Rng(1);
    const view = (o: Partial<SubView> = {}): SubView => ({
      minute: 60,
      halfTime: false,
      changesLeft: 5,
      windowsLeft: 3,
      lastWindow: -Infinity,
      goalDiff: 0,
      pitch: [
        { slot: 0, position: 'GK', fatigue: 0.1 },
        { slot: 1, position: 'LB', fatigue: 0.5 },
        { slot: 2, position: 'CB', fatigue: 0.9 },
        { slot: 9, position: 'ST', fatigue: 0.4 },
        { slot: 10, position: 'ST', fatigue: 0.45 },
      ],
      bench: [
        { bench: 11, position: 'GK' },
        { bench: 13, position: 'RB' },
        { bench: 16, position: 'ST' },
      ],
      ...o,
    });
    const picks = chooseComputerSubs(view(), rng);
    expect(picks).toEqual([
      { slot: 9, bench: 16 }, // the most tired outfield man: a striker for a striker
      { slot: 1, bench: 13 }, // a full-back for a full-back
    ]);
    expect(picks.some((p) => p.slot === 0)).toBe(false);
    expect(chooseComputerSubs(view({ pitch: [{ slot: 1, position: 'LB', fatigue: 0.9 }] }), rng)).toEqual([]);
    expect(chooseComputerSubs(view({ minute: 40 }), rng)).toEqual([]);
    expect(chooseComputerSubs(view({ windowsLeft: 0 }), rng)).toEqual([]);
    expect(chooseComputerSubs(view({ changesLeft: 1 }), rng)).toHaveLength(1);
    expect(pickBench('CB', [{ bench: 13, position: 'RB' }], new Set())).toEqual({ bench: 13, position: 'RB' });
    expect(pickBench('LB', [{ bench: 13, position: 'RB' }], new Set([13]))).toBeNull();
  });
});

describe('the pause menu (its logic on its own)', () => {
  it('picks a man to go off, then a man to come on, and returns the change to queue; the keeper only for the keeper', () => {
    const m = newMatch();
    const model = new PauseModel(m.squads.view(0));
    expect(model.view.onPitch).toHaveLength(11);
    expect(model.view.bench).toHaveLength(7);
    // move down to the man in slot 3, choose him; the cursor goes to the bench's first man who can replace an outfield man
    for (let i = 0; i < 3; i++) expect(model.press('down')).toEqual({ type: 'none' });
    expect(model.view.onPitch[model.row]!.slot).toBe(3);
    expect(model.press('confirm')).toEqual({ type: 'none' });
    expect(model.out).toBe(3);
    expect(model.column).toBe('bench');
    expect(model.view.bench[model.row]!.position).not.toBe('GK');
    expect(model.press('confirm')).toEqual({ type: 'queue', slot: 3, bench: 12 });
    expect(model.out).toBe(-1);
    expect(model.column).toBe('pitch');
    // the page queues it on the match: the view now shows it, and the limits text counts it
    expect(m.requestSubstitution(0, 3, 12)).toEqual({ ok: true });
    model.setView(m.squads.view(0));
    expect(model.view.onPitch.find((p) => p.slot === 3)!.queued).toBe(true);
    expect(model.view.bench.find((b) => b.roster === 12)!.queued).toBe(true);
    expect(limitsText(model.view)).toContain('1 waiting for the next stoppage');
    expect(limitsText(model.view)).toContain('Changes 0 of 5');
    // choosing the same man again takes the change back
    model.row = 3;
    expect(model.press('confirm')).toEqual({ type: 'cancel', slot: 3 });
    // the keeper is replaced by the bench keeper only
    model.row = 0;
    model.column = 'pitch';
    model.press('confirm');
    expect(model.out).toBe(0);
    expect(model.view.bench[model.row]!.position).toBe('GK');
    expect(fits(0, model.view.bench[0]!)).toBe(true);
    model.row = 2; // an outfield man on the bench
    expect(model.press('confirm')).toEqual({ type: 'none' });
    expect(model.message).toMatch(/keeper/);
    expect(model.out).toBe(0); // still choosing
    // Escape goes back one step, then closes
    expect(model.press('back')).toEqual({ type: 'none' });
    expect(model.out).toBe(-1);
    expect(model.press('back')).toEqual({ type: 'close' });
  });

  it('the whole thing end to end: keys to an action, the action to the match, the change at the next stoppage', () => {
    const m = newMatch();
    const model = new PauseModel(m.squads.view(1));
    const run = (a: PauseAction) => {
      if (a.type === 'queue') return m.requestSubstitution(1, a.slot, a.bench);
      return null;
    };
    for (let i = 0; i < 9; i++) model.press('down'); // the first striker (slot 9)
    model.press('confirm');
    expect(model.view.onPitch[0]).toBeDefined();
    // down to the first striker on the bench (team-file index 16, after the keeper and four outfield men)
    while (model.view.bench[model.row]!.roster !== 16) model.press('down');
    const action = model.press('confirm');
    expect(action).toEqual({ type: 'queue', slot: 9, bench: 16 });
    expect(run(action)).toEqual({ ok: true });
    stoppage(m);
    expect(m.squads.roster[1][9]).toBe(16);
    // the menu shows the man with his number, position, stamina and key ratings
    const v = m.squads.view(1);
    const st = v.onPitch.find((p) => p.slot === 9)!;
    expect(st.number).toBe(AWAY_TEST.players[16]!.number);
    expect(st.stamina).toBe(1);
    expect(keyRatings(st)).toMatch(/shoot \d+/);
    expect(keyRatings(v.onPitch.find((p) => p.slot === 0)!)).toMatch(/gk \d+/);
  });

  it('a mouse click picks a row (the man to go off first, then the man to come on)', () => {
    const m = newMatch();
    const model = new PauseModel(m.squads.view(0));
    expect(model.pick('bench', 1)).toEqual({ type: 'none' }); // nobody to go off yet
    expect(model.message).toMatch(/goes off first/);
    expect(model.pick('pitch', 6)).toEqual({ type: 'none' });
    expect(model.out).toBe(6);
    expect(model.pick('bench', 3)).toEqual({ type: 'queue', slot: 6, bench: 14 });
  });

  it('the phone: the stick moves (an edge, then a repeat), Pass chooses, Shoot goes back', () => {
    const nav = new PadNav();
    expect(nav.read(0, 0, 0, 0)).toEqual([]);
    expect(nav.read(0, -100, 0, 10)).toEqual(['down']); // pushed down
    expect(nav.read(0, -100, 0, 100)).toEqual([]); // still held: nothing yet
    expect(nav.read(0, -100, 0, 500)).toEqual(['down']); // the repeat starts after 450 ms
    expect(nav.read(0, -100, 0, 560)).toEqual([]);
    expect(nav.read(0, -100, 0, 680)).toEqual(['down']);
    expect(nav.read(0, 0, 0, 700)).toEqual([]); // let go
    expect(nav.read(100, 20, 0, 720)).toEqual(['right']);
    expect(nav.read(0, 0, BTN.pass, 740)).toEqual(['confirm']);
    expect(nav.read(0, 0, BTN.pass, 760)).toEqual([]); // held: once
    expect(nav.read(0, 0, 0, 780)).toEqual([]);
    expect(nav.read(0, 0, BTN.shoot, 800)).toEqual(['back']);
    expect(nav.read(-90, 40, 0, 820)).toEqual(['left']);
    expect(nav.read(10, 10, 0, 830)).toEqual([]); // inside the dead zone
  });
});

describe('the pause message of the phone link (already in the protocol; kept backward-compatible)', () => {
  it('the phone\'s Pause is a valid pad message and the host\'s pause is a valid host message', () => {
    expect(isPadMessage({ t: 'pause' })).toBe(true);
    expect(isHostMessage({ t: 'pause', paused: true })).toBe(true);
    expect(isHostMessage({ t: 'pause', paused: false })).toBe(true);
    expect(isHostMessage({ t: 'pause' })).toBe(false);
    expect(isHostMessage({ t: 'pause', paused: 1 })).toBe(false);
    expect(isPadMessage({ t: 'pause', extra: 'ignored' })).toBe(true);
  });
});
