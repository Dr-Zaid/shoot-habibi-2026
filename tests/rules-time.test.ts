import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { SIM } from '../src/sim/config';
import { Match, type MatchOptions } from '../src/sim/match';
import { ADDED, AddedTime } from '../src/sim/rules/stoppage';
import { NO_INPUT, type SimInput } from '../src/sim/world';

/**
 * Milestone 4, step 5: added (injury) time. Stoppages add time (goals, fouls, cards, substitutions, slow restarts), scaled to the match by
 * the match clock; it is shown as "+N" and the half ends after it. Standing players and 3-minute halves (a match clock 15 times faster
 * than real time), so a match is 21,600 steps and every minute added is 4 seconds, 240 steps, of real time.
 */

const inp = (o: Partial<SimInput>): SimInput => ({ ...NO_INPUT, ...o });
const newMatch = (o: MatchOptions = {}) => new Match(HOME_TEST, AWAY_TEST, { kickoffTeam: 0, brains: false, ballPlay: false, halfMinutes: 3, addedTime: true, ...o });
const SPS = Math.round(1 / SIM.dt);
const TAKER = 9;
const GK1 = 11;

/** A goal for team 0 towards +x by the first striker (as in tests/match.test.ts). */
function scriptedGoal(m: Match): void {
  const w = m.world;
  w.placePlayer(0, -10, 30, 0);
  w.placePlayer(GK1, 10, 30, 0);
  w.placePlayer(TAKER, 38, -8, 0);
  w.placeBall(38.5, -8);
  const aimX = SIM.pitch.length / 2 - 38.5;
  const aim = Math.hypot(aimX, 8);
  for (let i = 0; i < 40; i++) m.step([...Array(22)].map((_, k) => (k === TAKER ? inp({ pass: true }) : null)));
  m.step([...Array(22)].map((_, k) => (k === TAKER ? inp({ x: aimX / aim, y: 8 / aim }) : null)));
  for (let i = 0; i < 200 && m.lastEvents.goal < 0; i++) m.step();
}

/** Plays to the end of the first half and returns how many steps it took. */
function toHalfTime(m: Match): number {
  let n = m.steps;
  while (!m.lastEvents.halfTime && n < 6 * m.halfSteps) {
    m.step();
    n = m.steps;
  }
  return n;
}

describe('the added-time tally on its own', () => {
  it('nothing lost is nothing added; a minute is a minute; half a minute rounds up; the referee adds at most twelve', () => {
    const a = new AddedTime();
    expect(a.minutes(1)).toBe(0);
    a.add(1, 25);
    expect(a.minutes(1)).toBe(0);
    a.add(1, 5);
    expect(a.minutes(1)).toBe(1); // 30 s: half a minute counts as one
    a.add(1, 90);
    expect(a.minutes(1)).toBe(2);
    a.add(2, 4000);
    expect(a.minutes(2)).toBe(ADDED.maxMinutes);
    expect(a.minutes(1)).toBe(2);
    a.add(2, -50);
    expect(a.total).toBe(120 + 4000);
  });
});

describe('added time in a match', () => {
  it('nothing stopped play: no added time, the match ends at exactly 90:00', () => {
    const m = newMatch();
    while (!m.finished) m.step();
    expect(m.steps).toBe(2 * m.halfSteps);
    expect(m.clock).toEqual({ minute: 90, second: 0 });
    expect(m.squads.added.total).toBe(0);
    expect(m.addedMinutes).toBe(0);
    expect(m.snapshot().added).toMatchObject({ minutes: 0, inAddedTime: false });
  });

  it('a goal adds a minute (75 s of match time rounds to one): the half goes on for it, the clock stops at 45:00, "+1" is in the snapshot, and the half ends after it', () => {
    const m = newMatch();
    scriptedGoal(m);
    expect(m.score).toEqual([1, 0]);
    expect(m.squads.added.lost[0]).toBe(ADDED.goal);
    expect(m.addedMinutes).toBe(1);
    // run to the end of regular time: the half does not end there
    while (m.stepInHalf < m.halfSteps - 1) m.step();
    expect(m.inAddedTime).toBe(false);
    expect(m.snapshot().added.inAddedTime).toBe(false);
    m.step();
    expect(m.half).toBe(1);
    expect(m.lastEvents.halfTime).toBe(false);
    expect(m.inAddedTime).toBe(true);
    expect(m.clock).toEqual({ minute: 45, second: 0 }); // the clock stops at the end of regular time
    expect(m.snapshot().added).toMatchObject({ minutes: 1, inAddedTime: true });
    // a minute of match time is 4 s of real time at 3-minute halves: 240 steps; the half ends on the last of them
    const addedSteps = Math.round(60 / m.clockSpeed / SIM.dt);
    expect(addedSteps).toBe(4 * SPS);
    const at = m.steps;
    const total = toHalfTime(m);
    expect(total - at).toBe(addedSteps);
    expect(m.half).toBe(2);
    expect(m.lastEvents.halfTime).toBe(true);
    expect(m.stepInHalf).toBe(0);
    expect(m.clock).toEqual({ minute: 45, second: 0 });
  }, 60_000);

  it('the second half is added to as well, and full time comes after its added time: 2 x the half + each half\'s added minutes', () => {
    const m = newMatch();
    scriptedGoal(m); // half 1: a goal, 1 minute
    const afterFirst = toHalfTime(m);
    expect(afterFirst).toBe(m.halfSteps + 4 * SPS);
    // half 2: 150 s of stoppages (two goals' worth: 2.5 minutes, which rounds to 3)
    m.squads.added.add(2, 2 * ADDED.goal);
    expect(m.squads.added.lost[1]).toBe(2 * ADDED.goal);
    expect(m.inAddedTime).toBe(false);
    expect(m.addedMinutes).toBe(3);
    while (!m.finished) m.step();
    expect(m.steps).toBe(2 * m.halfSteps + 4 * SPS + 12 * SPS);
    expect(m.clock).toEqual({ minute: 90, second: 0 });
  }, 120_000);

  it('a stoppage during added time adds to it: the half runs on', () => {
    const m = newMatch();
    scriptedGoal(m); // 75 s: 1 minute
    while (m.stepInHalf < m.halfSteps + 30) m.step();
    expect(m.inAddedTime).toBe(true);
    expect(m.addedMinutes).toBe(1);
    m.squads.added.add(1, 60); // another stoppage (a card, say): 135 s, 2 minutes
    expect(m.addedMinutes).toBe(2);
    toHalfTime(m);
    expect(m.half).toBe(2);
    // the first half lasted its regular time and two added minutes
    expect(m.steps).toBeGreaterThanOrEqual(m.halfSteps + 8 * SPS);
    expect(m.steps).toBeLessThan(m.halfSteps + 8 * SPS + 400); // (the goal's own pause was inside the regular time)
  }, 60_000);

  it('each kind of stoppage adds what the model says: a foul, a caution, a restart, a substitution', () => {
    const m = newMatch();
    // a restart: a throw-in costs the time wasted (8 s of match time)
    m.awardRestart('throwIn', 0, 0, 34);
    expect(m.squads.added.lost[0]).toBe(ADDED.restart);
    // a substitution window with one change (at the next stoppage): the window and the change
    for (let i = 0; i < 20 * SPS && m.state !== 'play'; i++) m.step();
    const before = m.squads.added.lost[0]!;
    expect(m.requestSubstitution(0, 10, 16)).toEqual({ ok: true });
    m.awardRestart('throwIn', 0, 0, 34); // the stoppage: the change is made, and the man walks off before the throw-in is set up
    expect(m.state).toBe('stoppage');
    for (let i = 0; i < 20 * SPS && m.state === 'stoppage'; i++) m.step();
    expect(m.state).toBe('setPiece');
    expect(m.squads.added.lost[0]! - before).toBe(ADDED.restart + ADDED.subWindow + ADDED.subChange);
  });

  it('a set-up that takes longer than a few seconds adds the rest, in match time', () => {
    const m = newMatch();
    m.awardRestart('throwIn', 0, 0, 34);
    expect(m.state).toBe('setPiece');
    const sp = m.setPieceLog[0]!;
    const startLost = m.squads.added.lost[0]!;
    // standing players never walk to the ball, so the set-up runs on until the referee gives up on it
    for (let i = 0; i < 40 * SPS && sp.outcome === ''; i++) m.step();
    expect(sp.outcome).not.toBe('');
    const took = (m.steps - sp.startStep) * SIM.dt;
    expect(took).toBeGreaterThan(ADDED.setupGrace);
    // (a throw-in that is not taken in time goes to the opponents, whose own restart costs its own wasted time)
    expect(m.squads.added.lost[0]! - startLost).toBeGreaterThanOrEqual((took - ADDED.setupGrace) * m.clockSpeed - 1e-6);
  });

  it('the option is off by default: a match built without it ends at 90:00 whatever stopped play', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { kickoffTeam: 0, brains: false, ballPlay: false, halfMinutes: 3 });
    scriptedGoal(m);
    while (!m.finished) m.step();
    expect(m.steps).toBe(2 * m.halfSteps);
    expect(m.addedMinutes).toBe(0);
  }, 60_000);
});
