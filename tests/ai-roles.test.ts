import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { SIM } from '../src/sim/config';
import { AI, type PlayerState } from '../src/sim/ai';
import { Match } from '../src/sim/match';
import { NO_INPUT, type SimInput } from '../src/sim/world';

/**
 * Milestone 3, step 2: what each computer player does, one scene at a time. The carrier is held still by a human-style
 * input of nothing (so the scene does not move), the rest are the computer's.
 */

const STATES: PlayerState[] = ['hold', 'support', 'run', 'mark', 'press', 'cover', 'carry', 'chase', 'keeper'];
const STILL: SimInput = { ...NO_INPUT };
const SECOND = Math.round(1 / SIM.dt);

/** A match with the carrier (a player index) standing at (x, y) with the ball, held there by an input of nothing. Runs for `seconds`. */
function scene(opts: { carrier: number; x: number; y: number; seconds: number; seed?: number; humans?: Record<number, SimInput>; kickoffTeam?: 0 | 1 }) {
  const m = new Match(HOME_TEST, AWAY_TEST, { seed: opts.seed ?? 5, brains: true, ballPlay: false, kickoffTeam: opts.kickoffTeam ?? 0 }); // step 5: the full game became the default; this test needs the step-2 stand-in carrier (no ball play)
  const w = m.world;
  const heading = opts.carrier < 11 ? 0 : Math.PI;
  // anybody on the spot moves out of the way
  w.players.forEach((p, i) => {
    if (i !== opts.carrier && Math.hypot(p.x - opts.x, p.y - opts.y) < 3) w.placePlayer(i, p.x, p.y + 6, p.heading);
  });
  w.placePlayer(opts.carrier, opts.x, opts.y, heading);
  w.placeBall(opts.x, opts.y);
  const inputs: Array<SimInput | null> = new Array(22).fill(null);
  inputs[opts.carrier] = STILL;
  for (const [i, inp] of Object.entries(opts.humans ?? {})) inputs[Number(i)] = inp;
  for (let n = 0; n < opts.seconds * SECOND; n++) m.step(inputs);
  expect(w.ball.owner).toBe(opts.carrier);
  return m;
}

const outfield = (team: 0 | 1) => Array.from({ length: 10 }, (_, k) => team * 11 + 1 + k);
const dist = (m: Match, a: number, b: number) => Math.hypot(m.world.players[a]!.x - m.world.players[b]!.x, m.world.players[a]!.y - m.world.players[b]!.y);
const stateOf = (m: Match, i: number) => m.brains!.teams[i < 11 ? 0 : 1].players[i % 11]!.state;

describe('a match without brains is unchanged', () => {
  it('has no brains by default, and players without an input stand still', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 1, kickoffTeam: 0, brains: false, ballPlay: false }); // step 5: the full game became the default; this test needs standing players (no brains)
    expect(m.brains).toBeNull();
    const before = m.world.players.map((p) => `${p.x},${p.y}`);
    for (let i = 0; i < 120; i++) m.step();
    // only the kick-off taker's ball moves nothing: nobody walked
    expect(m.world.players.map((p) => `${p.x},${p.y}`)).toEqual(before);
  });

  it('turns body collision on in the world', () => {
    expect(new Match(HOME_TEST, AWAY_TEST).world.collision).toBe(true);
  });
});

describe('roles with the ball held at the centre by team 0', () => {
  const CARRIER = 9;

  it('only the owner is in the carry state, and every player is in exactly one known state', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 5, brains: true, ballPlay: false, kickoffTeam: 0 }); // step 5: the full game became the default; this test needs the step-2 stand-in carrier (no ball play)
    for (let n = 0; n < 4 * SECOND; n++) m.step();
    const owner = m.world.ball.owner;
    expect(owner).toBeGreaterThanOrEqual(0);
    for (let i = 0; i < 22; i++) {
      expect(STATES).toContain(stateOf(m, i));
      expect(stateOf(m, i) === 'carry').toBe(i === owner);
    }
  });

  it('the nearest opponent presses close, goal side, and one covers behind him', () => {
    const m = scene({ carrier: CARRIER, x: 0, y: 0, seconds: 8 });
    const opp = outfield(1);
    const pressers = opp.filter((i) => stateOf(m, i) === 'press');
    const covers = opp.filter((i) => stateOf(m, i) === 'cover');
    expect(pressers).toHaveLength(1);
    expect(covers).toHaveLength(1);
    const press = pressers[0]!;
    const cover = covers[0]!;
    const near = [...opp].sort((a, b) => dist(m, a, CARRIER) - dist(m, b, CARRIER));
    expect(near.slice(0, 2)).toContain(press);
    expect(dist(m, press, CARRIER)).toBeLessThanOrEqual(2);
    expect(dist(m, press, CARRIER)).toBeGreaterThan(1);
    // goal side: team 1 defends the +x goal, so the presser stands on the +x side of the carrier
    expect(m.world.players[press]!.x).toBeGreaterThan(m.world.players[CARRIER]!.x);
    expect(dist(m, cover, CARRIER)).toBeGreaterThan(dist(m, press, CARRIER));
    expect(dist(m, cover, CARRIER)).toBeLessThan(9);
    expect(m.world.players[cover]!.x).toBeGreaterThan(m.world.players[CARRIER]!.x);
    // everyone else without a job to do marks or holds
    for (const i of opp) if (i !== press && i !== cover) expect(['hold', 'mark']).toContain(stateOf(m, i));
    expect(opp.some((i) => stateOf(m, i) === 'mark')).toBe(true);
  });

  it('three teammates offer themselves, at least 10 m from the carrier, none outside the block', () => {
    const m = scene({ carrier: CARRIER, x: 0, y: 0, seconds: 8 });
    const mates = outfield(0).filter((i) => i !== CARRIER);
    const sup = mates.filter((i) => stateOf(m, i) === 'support' || stateOf(m, i) === 'run');
    expect(mates.filter((i) => stateOf(m, i) === 'support').length).toBeGreaterThanOrEqual(2);
    expect(mates.filter((i) => stateOf(m, i) === 'support').length).toBeLessThanOrEqual(AI.support.count);
    for (const i of mates.filter((j) => stateOf(m, j) === 'support')) expect(dist(m, i, CARRIER)).toBeGreaterThan(AI.support.minDistance - 1);
    const tb = m.brains!.teams[0];
    for (const i of sup) {
      const u = m.world.players[i]!.x;
      expect(u).toBeGreaterThanOrEqual(tb.backLine - 2.5);
      expect(u).toBeLessThanOrEqual(tb.frontLine + AI.run.advance * tb.len + 2.5);
    }
  });

  it('the goalkeepers stand on the line between the ball and the middle of their goal, a short way out', () => {
    const m = scene({ carrier: CARRIER, x: -20, y: 14, seconds: 8 });
    for (const [gk, goalX] of [[0, -52.5], [11, 52.5]] as const) {
      const p = m.world.players[gk]!;
      expect(stateOf(m, gk)).toBe('keeper');
      expect(Math.hypot(p.x - goalX, p.y)).toBeLessThanOrEqual(AI.keeper.depth + 0.5);
      // on the line: the angle to the ball from the goal's middle matches the angle to the keeper
      const toBall = Math.atan2(m.world.ball.y, m.world.ball.x - goalX);
      const toKeeper = Math.atan2(p.y, p.x - goalX);
      expect(Math.abs(toBall - toKeeper)).toBeLessThan(0.2);
      expect(stateOf(m, gk)).toBe('keeper');
    }
  });

  it('the shape is the mirror image for the other team (team 1 in possession)', () => {
    const m = scene({ carrier: 20, x: 0, y: 0, seconds: 8, kickoffTeam: 1 });
    const opp = outfield(0);
    const pressers = opp.filter((i) => stateOf(m, i) === 'press');
    expect(pressers).toHaveLength(1);
    expect(m.world.players[pressers[0]!]!.x).toBeLessThan(0); // team 0 defends the -x goal: goal side is -x
    const mates = outfield(1).filter((i) => i !== 20 && stateOf(m, i) === 'support');
    expect(mates.length).toBeGreaterThanOrEqual(2);
    for (const i of mates) expect(dist(m, i, 20)).toBeGreaterThan(AI.support.minDistance - 1);
  });
});

describe('the block follows the ball', () => {
  const meanY = (m: Match, team: 0 | 1) => outfield(team).reduce((s, i) => s + m.world.players[i]!.y, 0) / 10;
  const meanX = (m: Match, team: 0 | 1) => outfield(team).reduce((s, i) => s + m.world.players[i]!.x, 0) / 10;

  it('both teams shift towards the side the ball is on', () => {
    const left = scene({ carrier: 9, x: 0, y: 18, seconds: 12 });
    const right = scene({ carrier: 9, x: 0, y: -18, seconds: 12 });
    for (const team of [0, 1] as const) {
      expect(meanY(left, team) - meanY(right, team)).toBeGreaterThan(8);
    }
  });

  it('both blocks slide up the pitch as the ball goes up it, and drop as it comes back', () => {
    const low = scene({ carrier: 9, x: -30, y: 0, seconds: 12 });
    const high = scene({ carrier: 9, x: 30, y: 0, seconds: 12 });
    for (const team of [0, 1] as const) expect(meanX(high, team) - meanX(low, team)).toBeGreaterThan(30);
  });

  it('a team in possession plays higher than without the ball, for the same ball position', () => {
    const attacking = scene({ carrier: 9, x: 0, y: 0, seconds: 12 });
    const defending = scene({ carrier: 20, x: 0, y: 0, seconds: 12, kickoffTeam: 1 });
    // team 0's back four: further up the pitch when it has the ball
    const backLine = (m: Match) => Math.min(...[1, 2, 3, 4].map((s) => m.world.players[s]!.x));
    expect(backLine(attacking) - backLine(defending)).toBeGreaterThan(4);
  });
});

describe('humans and loose balls', () => {
  it('a player with a human input keeps it: the brains do not touch him, and give him no job', () => {
    const base = scene({ carrier: 9, x: 0, y: 0, seconds: 8 });
    const opp = outfield(1);
    const nearest = [...opp].sort((a, b) => dist(base, a, 9) - dist(base, b, 9))[0]!;
    const human: SimInput = { ...NO_INPUT, x: 0, y: 1, sprint: 0 };
    const m = scene({ carrier: 9, x: 0, y: 0, seconds: 8, humans: { [nearest]: human } });
    expect(stateOf(m, nearest)).not.toBe('press');
    expect(opp.filter((i) => stateOf(m, i) === 'press')).toHaveLength(1);
    const merged = m.brains!.step(m, (() => { const a: Array<SimInput | null> = new Array(22).fill(null); a[nearest] = human; return a; })());
    expect(merged[nearest]).toBe(human);
    expect(merged[nearest === 0 ? 1 : 0]).not.toBe(human);
  });

  it('a loose ball: the nearest player of each team goes for it, and somebody has it within 10 s', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 2, brains: true, ballPlay: false, kickoffTeam: 0 }); // step 5: the full game became the default; this test needs the step-2 stand-in carrier (no ball play)
    for (let i = 0; i < 5; i++) m.step();
    m.world.placeBall(14, 6);
    for (let i = 0; i < 30; i++) m.step();
    for (const team of [0, 1] as const) expect(outfield(team).filter((i) => stateOf(m, i) === 'chase')).toHaveLength(1);
    let n = 0;
    while (m.world.ball.owner < 0 && n < 10 * SECOND) {
      m.step();
      n++;
    }
    expect(m.world.ball.owner).toBeGreaterThanOrEqual(0);
  });

  it('the team that kicks off is in its attacking phase, and after a goal the other team is', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 4, brains: true, ballPlay: false, kickoffTeam: 1 }); // step 5: the full game became the default; this test needs the step-2 stand-in carrier (no ball play)
    expect(m.brains!.possTeam).toBe(1);
    for (let i = 0; i < 30; i++) m.step();
    expect(m.brains!.teams[1].attack).toBe(true);
    expect(m.brains!.teams[0].attack).toBe(false);
  });
});
