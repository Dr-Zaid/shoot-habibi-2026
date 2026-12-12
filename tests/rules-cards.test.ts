import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { Match } from '../src/sim/match';
import { playSpots } from '../src/sim/shorthanded';
import { exitPoint, isOff, keeperSuccessor } from '../src/sim/rules/discipline';
import { NO_INPUT, type SimInput } from '../src/sim/world';
import { SHAPE_RANGE, SHAPE_TOLERANCE } from '../tools/balance-lib';
import { runScripted } from './ai-harness';

/**
 * Milestone 4, step 5: a second yellow is a red, a man sent off walks off the pitch and is not replaced, his team re-shapes for ten, a sent-off
 * keeper is replaced in goal by an outfield man. (The card proportions, research 11.9: about 17 % of fouls a yellow, under 1 % a straight red, are a bar of
 * `npm run balance`: over its 200 matches, yellows 10 to 25 % of fouls and straight reds at most 2 %, and the tool exits with 1 when either is out. A test over a
 * few dozen matches has too few fouls to hold a bar that wide: 60 matches of 3-minute halves gave 95 fouls and 24.2 %, 4 points of noise.)
 */

const inp = (o: Partial<SimInput>): SimInput => ({ ...NO_INPUT, ...o });
const ATT = 9; // team 0, the attacker with the ball
const DEF = 20; // team 1 (slot 9), the one who slides
const pl = (m: Match, i: number) => m.world.players[i]!;
const dist = (m: Match, a: number, b: number) => Math.hypot(pl(m, a).x - pl(m, b).x, pl(m, a).y - pl(m, b).y);

/** A match with the 20 other outfield players parked far behind the attack (as in tests/rules-fouls.test.ts). */
function scene(seed = 1): Match {
  const m = new Match(HOME_TEST, AWAY_TEST, { seed, kickoffTeam: 0, brains: false, ballPlay: false });
  let k = 0;
  for (let i = 0; i < 22; i++) {
    if (i % 11 === 0) continue;
    m.world.placePlayer(i, -50 + (i < 11 ? 0 : 2), -30 + k * 3, 0);
    k = (k + 1) % 20;
  }
  m.world.placeBall(0, 0);
  return m;
}

function give(m: Match, i: number): void {
  const p = pl(m, i);
  m.world.placeBall(p.x + Math.cos(p.heading) * 0.5, p.y + Math.sin(p.heading) * 0.5);
  for (let s = 0; s < 5 && m.world.ball.owner !== i; s++) m.step();
}

/** One late slide from behind at a moderate speed in his own half: a reckless challenge, a yellow card (the scene of the step-1 test). */
function recklessSlide(m: Match): void {
  const n = m.refEvents.length;
  m.world.placePlayer(ATT, -20, 0, 0);
  m.world.placePlayer(DEF, -23, 0, 0);
  give(m, ATT);
  let slid = false;
  for (let s = 0; s < 300 && m.refEvents.length === n; s++) {
    const inputs: Array<SimInput | null> = new Array(22).fill(null);
    inputs[ATT] = inp({ x: 0.5, y: 0 });
    if (!slid && dist(m, ATT, DEF) <= 1.7) {
      slid = true;
      inputs[DEF] = inp({ x: 1, y: 0, slide: true });
    } else inputs[DEF] = slid ? NO_INPUT : inp({ x: 1 });
    m.step(inputs);
  }
}

/** Steps until the match is playing again after a stoppage (the restart taken). */
function untilPlay(m: Match, max = 1200): number {
  let s = 0;
  while (s < max && m.state !== 'play') {
    m.step();
    s++;
  }
  return s;
}

describe('a second yellow card is a red and sends the man off', () => {
  it('the first yellow is only a caution; the second is shown as a red, he walks off the pitch and his body is out of play', () => {
    const m = scene();
    recklessSlide(m);
    expect(m.refEvents[0]).toMatchObject({ card: 'yellow', secondYellow: false });
    expect(m.yellowCards[DEF]).toBe(1);
    untilPlay(m);
    expect(pl(m, DEF).active).toBe(true); // a caution sends nobody off
    expect(m.squads.dismissals).toHaveLength(0);

    recklessSlide(m);
    const e = m.refEvents[1]!;
    expect(e).toMatchObject({ card: 'red', secondYellow: true, tackler: DEF });
    expect(m.redCards[DEF]).toBe(true);
    // the man is still on the pitch when the card is shown: he leaves when play is stopped, before the restart
    expect(pl(m, DEF).active).toBe(true);
    let sawStoppage = false;
    let sawWalker = false;
    for (let s = 0; s < 1500 && !(m.squads.dismissals.length > 0 && m.squads.departures.length === 0); s++) {
      m.step();
      if (m.state === 'stoppage') {
        sawStoppage = true;
        if (m.squads.departures.some((d) => d.index === DEF)) sawWalker = true;
      }
    }
    expect(sawStoppage).toBe(true);
    expect(sawWalker).toBe(true);
    expect(m.squads.dismissals).toHaveLength(1);
    expect(m.squads.dismissals[0]).toMatchObject({ team: 1, slot: 9, secondYellow: true });
    expect(pl(m, DEF).active).toBe(false); // off the pitch for good
    expect(m.squads.roster[1][9]).toBe(-1); // nobody replaces him
    expect(m.squads.sentOffRoster[1][9]).toBe(true);
    untilPlay(m);
    expect(m.state).toBe('play');
    expect(m.lastEvents.restart === 'foul' || m.state === 'play').toBe(true);
    // the other ten of his team play on: nobody is switched off but him
    expect(m.world.players.filter((p) => p.team === 1 && p.active)).toHaveLength(10);
    expect(m.world.players.filter((p) => p.team === 0 && p.active)).toHaveLength(11);
  });

  it('he walks: the nearest point of the boundary, no jumps, and the restart waits until he is out (at most ten seconds)', () => {
    const m = scene();
    recklessSlide(m);
    untilPlay(m);
    recklessSlide(m);
    const start = { x: pl(m, DEF).x, y: pl(m, DEF).y };
    let last = start;
    let maxStep = 0;
    let steps = 0;
    while (!(m.squads.dismissals.length > 0 && m.squads.departures.length === 0) && steps < 1500) {
      m.step();
      steps++;
      if (!pl(m, DEF).active) break;
      const p = pl(m, DEF);
      maxStep = Math.max(maxStep, Math.hypot(p.x - last.x, p.y - last.y));
      last = { x: p.x, y: p.y };
    }
    expect(maxStep).toBeLessThan(0.2); // a jog step (4.5 m/s at 60 steps a second is 0.075 m), never a jump
    expect(m.squads.dismissals).toHaveLength(1);
    expect(isOff(last.x, last.y) || Math.abs(last.y) > 33).toBe(true);
    expect(m.squads.dismissals[0]!.step - m.refEvents[1]!.step).toBeLessThan(Math.round((10 + 2) * 60));
  });

  it('a straight red (excessive force) sends a man off at the next stoppage too, and a team cannot make a change for him', () => {
    const m = scene();
    m.squads.noteRed(DEF, false);
    expect(m.squads.dismissals).toHaveLength(0); // waiting for a stoppage: play is on
    m.awardRestart('throwIn', 0, 0, 34);
    expect(m.state).toBe('stoppage');
    untilPlay(m);
    expect(pl(m, DEF).active).toBe(false);
    expect(m.squads.dismissals).toHaveLength(1);
    // he cannot be replaced, and nobody can come on in his place
    expect(m.requestSubstitution(1, 9, 16)).toEqual({ ok: false, reason: 'notOnPitch' });
  });

  it('the pure helpers: the exit is the nearest boundary point, and the best goalkeeping rating among the outfield men goes in goal', () => {
    expect(exitPoint(10, 30).y).toBeGreaterThan(34);
    expect(exitPoint(10, -30).y).toBeLessThan(-34);
    expect(exitPoint(50, 0).x).toBeGreaterThan(52.5);
    expect(exitPoint(-50, 3).x).toBeLessThan(-52.5);
    expect(isOff(0, 35)).toBe(true);
    expect(isOff(0, 33)).toBe(false);
    const present = [true, true, true, false, true];
    expect(keeperSuccessor(present, (s) => [0, 10, 40, 90, 40][s]!)).toBe(2); // slot 3 is off; the first of the two at 40 wins
    expect(keeperSuccessor([true, false, false], () => 5)).toBe(-1);
  });
});

describe('a sent-off keeper is replaced in goal by an outfield player', () => {
  it('the outfield man with the best goalkeeping rating takes the keeper\'s body, the outfield body is switched off, and the team plays on with ten', () => {
    const m = scene();
    const keeper = 11; // team 1's goalkeeper
    const expected = (() => {
      let best = -1;
      let r = -1;
      for (let s = 1; s < 11; s++) {
        const g = AWAY_TEST.players[s]!.ratings.goalkeeping;
        if (g > r) {
          r = g;
          best = s;
        }
      }
      return best;
    })();
    m.squads.noteRed(keeper, false);
    m.awardRestart('throwIn', 0, 0, 34);
    untilPlay(m);
    expect(pl(m, keeper).active).toBe(true); // slot 0 is a goalkeeper again
    expect(m.squads.roster[1][0]).toBe(expected); // the man who was sent off is gone; this one is in goal
    expect(m.squads.roster[1][expected]).toBe(-1);
    expect(pl(m, 11 + expected).active).toBe(false);
    expect(pl(m, keeper).keeper.side).not.toBe(0); // marked as the keeper of his goal
    expect(pl(m, keeper).ratings).toBe(AWAY_TEST.players[expected]!.ratings);
    expect(m.world.players.filter((p) => p.team === 1 && p.active)).toHaveLength(10);
    expect(m.squads.dismissals[0]).toMatchObject({ team: 1, slot: 0, roster: 0 });
    // and the match goes on
    for (let s = 0; s < 600; s++) m.step();
    expect(m.state === 'play' || m.state === 'setPiece').toBe(true);
  });
});

describe('a team of ten keeps a sensible shape', () => {
  it('the shape for fewer men: every slot has a place, the places are distinct and keep the block\'s length', () => {
    const present = (off: number[]) => Array.from({ length: 11 }, (_, s) => !off.includes(s));
    for (const off of [[10], [1], [5], [9], [2, 10], [3, 7, 10]]) {
      const spots = playSpots('4-4-2', present(off));
      const used = spots.filter((_, s) => s >= 1 && !off.includes(s));
      expect(used).toHaveLength(10 - off.length);
      const keys = used.map((p) => `${p.depth.toFixed(3)}:${p.wide.toFixed(3)}`);
      expect(new Set(keys).size).toBe(keys.length); // nobody shares a place
      const depths = used.map((p) => p.depth);
      expect(Math.max(...depths) - Math.min(...depths)).toBeGreaterThan(0.9); // from the back line to the front man
    }
    // a full team keeps the formation's own places
    expect(playSpots('4-4-2', present([]))[9]!.depth).toBe(1);
  });

  it('after a sending-off the nine outfield men keep a block as long and as wide as the researched shape: the medians inside the range, most samples within 5 m of it (the step-2 shape harness)', () => {
    const samples: Array<{ attack: boolean; length: number; width: number }> = [];
    // a different man sent off in each match: a full-back, a centre-back, a winger, a centre-midfielder, a striker, the keeper
    for (const [seed, off] of [
      [31, 1],
      [32, 2],
      [33, 5],
      [34, 7],
      [35, 10],
      [36, 0],
    ] as const) {
      let sentAt = -1;
      const r = runScripted({
        seed,
        halfMinutes: 3,
        each: (m, n) => {
          if (n === 1) m.squads.noteRed(11 + off, false);
          if (sentAt < 0 && m.squads.dismissals.length > 0 && m.squads.departures.length === 0 && m.state === 'play') sentAt = n + 120;
        },
      });
      expect(r.match.squads.dismissals).toHaveLength(1);
      expect(sentAt).toBeGreaterThan(0);
      for (const s of r.samples) if (s.team === 1 && s.step >= sentAt) samples.push(s);
    }
    const inside = (v: number, [lo, hi]: readonly number[], tol: number) => v >= lo! - tol && v <= hi! + tol;
    const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]!;
    // a full team: 90 % (the step-2 bar; 92 and 93 % in this harness). One man fewer thins the front or the middle, so the bar for ten is lower: measured 74.5 % in
    // possession and 92.3 % out of it over seven cases of six matches each (docs/plans/balance-m4.md); this test's six matches are one case each
    const bar = { in: 0.7, out: 0.88 };
    for (const phase of ['in', 'out'] as const) {
      const r = SHAPE_RANGE[phase];
      const s = samples.filter((x) => x.attack === (phase === 'in'));
      const both = s.filter((x) => inside(x.length, r.length, SHAPE_TOLERANCE) && inside(x.width, r.width, SHAPE_TOLERANCE)).length / Math.max(1, s.length);
      console.log(`[ten men, ${phase} possession] ${s.length} samples, median length ${median(s.map((x) => x.length)).toFixed(1)} m, median width ${median(s.map((x) => x.width)).toFixed(1)} m, both inside the range +-${SHAPE_TOLERANCE} m: ${(both * 100).toFixed(1)} %`);
      expect(s.length).toBeGreaterThan(150);
      expect(inside(median(s.map((x) => x.length)), r.length, 2)).toBe(true);
      expect(inside(median(s.map((x) => x.width)), r.width, 2)).toBe(true);
      expect(both).toBeGreaterThanOrEqual(bar[phase]);
    }
  }, 240_000);
});
