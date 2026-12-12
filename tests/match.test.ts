import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { HALF_MINUTES_OPTIONS, Match, PLAYERS_PER_TEAM } from '../src/sim/match';
import type { HalfMinutes } from '../src/sim/match';
import { Rng } from '../src/sim/rng';
import { SIM } from '../src/sim/config';
import { NO_INPUT, type SimInput } from '../src/sim/world';

const inp = (o: Partial<SimInput>): SimInput => ({ ...NO_INPUT, ...o });
const newMatch = (o: ConstructorParameters<typeof Match>[2] = {}) => new Match(HOME_TEST, AWAY_TEST, { kickoffTeam: 0, brains: false, ballPlay: false, ...o }); // step 5: the full game became the default; this test needs standing players (no brains)
const TAKER = 9; // the first striker of a team: slot 9
const GK1 = PLAYERS_PER_TEAM; // team 1's goalkeeper

describe('the clock and the length of a match', () => {
  for (const [minutes, stepsPerHalf] of [
    [3, 10800],
    [5, 18000],
    [8, 28800],
  ] as const) {
    it(`standing players play to full time in ${2 * stepsPerHalf} steps with ${minutes}-minute halves`, () => {
      const m = newMatch({ halfMinutes: minutes });
      expect(m.halfSteps).toBe(stepsPerHalf);
      expect(m.clockSpeed).toBe(45 / minutes);
      let n = 0;
      let halfTimeAt = -1;
      let fullTimeAt = -1;
      while (!m.finished) {
        m.step();
        n++;
        if (m.lastEvents.halfTime) halfTimeAt = n;
        if (m.lastEvents.fullTime) fullTimeAt = n;
        if (n === stepsPerHalf - 1) expect(m.clock).toEqual({ minute: 44, second: 59 });
        if (n === stepsPerHalf / 2) expect(m.clock).toEqual({ minute: 22, second: 30 });
        if (n > 4 * stepsPerHalf) throw new Error('never finished');
      }
      expect(n).toBe(2 * stepsPerHalf);
      expect(halfTimeAt).toBe(stepsPerHalf);
      expect(fullTimeAt).toBe(2 * stepsPerHalf);
      expect(m.clock).toEqual({ minute: 90, second: 0 });
      expect(m.score).toEqual([0, 0]);
      // after full time the match is inert
      const frozen = () => JSON.stringify({ ...m.snapshot(), events: null });
      const before = frozen();
      m.step();
      expect(frozen()).toBe(before);
    }, 60_000);
  }

  it('the default is 5-minute halves, a clock 9 times faster than real time', () => {
    const m = new Match(HOME_TEST, AWAY_TEST);
    expect(m.halfMinutes).toBe(5);
    expect(m.clockSpeed).toBe(9);
    expect([...HALF_MINUTES_OPTIONS]).toEqual([3, 5, 8]);
  });

  it('refuses a half length that is not offered', () => {
    expect(() => new Match(HOME_TEST, AWAY_TEST, { halfMinutes: 4 as HalfMinutes })).toThrow(/halfMinutes/);
  });

  it('one real second is 9 match seconds at the default', () => {
    const m = newMatch();
    for (let i = 0; i < 60; i++) m.step();
    expect(m.matchSeconds).toBe(9);
  });
});

describe('the kick-off', () => {
  it('puts 22 players in their own halves, the kicking team at the centre spot, the others outside the centre circle', () => {
    const m = newMatch({ kickoffTeam: 1 });
    const w = m.world;
    expect(w.players).toHaveLength(22);
    expect(w.players.every((p) => p.active)).toBe(true);
    expect(m.attackDir).toEqual([1, -1]);
    w.players.forEach((p, i) => {
      const team = m.teamOf(i);
      const ownHalf = team === 0 ? p.x <= 0 : p.x >= 0;
      expect(ownHalf).toBe(true);
      if (team !== m.kickoffTeam) expect(Math.hypot(p.x, p.y)).toBeGreaterThan(9.15);
      expect(p.heading).toBeCloseTo(team === 0 ? 0 : Math.PI, 9);
    });
    // the taker is next to the ball on the centre spot, on his own side
    const taker = w.players[PLAYERS_PER_TEAM + TAKER]!;
    expect(taker.x).toBeCloseTo(0.6, 9);
    expect(taker.y).toBeCloseTo(0, 9);
    expect(m.positionOf(0)).toBe('GK');
    expect(m.positionOf(PLAYERS_PER_TEAM + TAKER)).toBe('ST');
    // the goalkeepers are on their goal lines' side of the pitch
    expect(w.players[0]!.x).toBeLessThan(-45);
    expect(w.players[GK1]!.x).toBeGreaterThan(45);
  });

  it('gives the ball to the taker on the first step', () => {
    const m = newMatch({ kickoffTeam: 0 });
    m.step();
    expect(m.world.ball.owner).toBe(TAKER);
  });

  it('copies each player\'s height, strong foot and ratings from his team file', () => {
    const m = newMatch();
    const p = m.world.players[PLAYERS_PER_TEAM + 4]!;
    const tp = AWAY_TEST.players[4]!;
    expect(p.height).toBe(tp.height);
    expect(p.strongFoot).toBe(tp.strongFoot);
    expect(p.ratings).toEqual(tp.ratings);
    expect(p.team).toBe(1);
  });

  it('the seed tosses for the first kick-off when none is given, and both sides come up', () => {
    const seen = new Set<number>();
    for (let seed = 1; seed <= 20; seed++) seen.add(new Match(HOME_TEST, AWAY_TEST, { seed }).kickoffTeam);
    expect(seen.size).toBe(2);
    expect(new Match(HOME_TEST, AWAY_TEST, { seed: 4 }).kickoffTeam).toBe(new Match(HOME_TEST, AWAY_TEST, { seed: 4 }).kickoffTeam);
  });
});

/**
 * Scripted shot: `shooter` (a player index) stands 14 m from the goal at the end `towards` (+1 right, -1 left), both
 * goalkeepers are moved out of the way, and he plays a full-power flat pass (a pass is flat) into the open goal. Runs
 * until the step the goal is scored on.
 */
function scriptedGoal(m: Match, shooter: number, towards: 1 | -1): void {
  const w = m.world;
  w.placePlayer(0, -10, 30, 0);
  w.placePlayer(GK1, 10, 30, 0);
  w.placePlayer(shooter, towards * 38, -8, towards > 0 ? 0 : Math.PI);
  w.placeBall(towards * 38.5, -8);
  const aimX = towards * (SIM.pitch.length / 2) - towards * 38.5;
  const aim = Math.hypot(aimX, 8);
  for (let i = 0; i < 40; i++) m.step([...Array(22)].map((_, k) => (k === shooter ? inp({ pass: true }) : null)));
  // let go with the stick on the open goal
  m.step([...Array(22)].map((_, k) => (k === shooter ? inp({ x: aimX / aim, y: 8 / aim }) : null)));
  for (let i = 0; i < 200 && m.lastEvents.goal < 0; i++) m.step();
}

describe('goals', () => {
  it('a goal counts for the team that attacks that end and the other team kicks off', () => {
    const m = newMatch({ kickoffTeam: 0 });
    scriptedGoal(m, TAKER, 1);
    expect(m.lastEvents.goal).toBe(0);
    expect(m.score).toEqual([1, 0]);
    expect(m.state).toBe('goal');
    expect(m.world.ball.inNet).toBe(1);
    // the goal is shown for two seconds, then the conceding side kicks off
    let steps = 0;
    while (m.state === 'goal') {
      m.step();
      steps++;
      if (steps > 500) throw new Error('no restart');
    }
    expect(steps).toBe(Math.round(SIM.ball.goalResetSeconds / SIM.dt));
    expect(m.lastEvents.restart).toBe('kickoff');
    expect(m.kickoffTeam).toBe(1);
    expect(m.score).toEqual([1, 0]);
    expect(m.world.ball.x).toBe(0);
    expect(m.world.ball.y).toBe(0);
    expect(m.world.ball.inNet).toBe(0);
    // everyone is back in his own half, team 1's striker is on the spot and takes the ball
    expect(m.world.players[TAKER]!.x).toBeLessThanOrEqual(-9.15);
    m.step();
    expect(m.world.ball.owner).toBe(PLAYERS_PER_TEAM + TAKER);
    expect(m.world.players[PLAYERS_PER_TEAM + TAKER]!.x).toBeCloseTo(0.6, 1);
  });

  it('a goal at the other end counts for the other team, and then team 0 kicks off', () => {
    const m = newMatch({ kickoffTeam: 0 });
    scriptedGoal(m, PLAYERS_PER_TEAM + TAKER, -1);
    expect(m.score).toEqual([0, 1]);
    while (m.state === 'goal') m.step();
    expect(m.kickoffTeam).toBe(0);
    m.step();
    expect(m.world.ball.owner).toBe(TAKER);
  });

  it('an own goal counts for the other team', () => {
    const m = newMatch({ kickoffTeam: 0 });
    // team 1 puts it into the goal it defends (the right-hand one in the first half)
    scriptedGoal(m, PLAYERS_PER_TEAM + TAKER, 1);
    expect(m.score).toEqual([1, 0]);
  });

  it('the clock keeps running while the goal is shown', () => {
    const m = newMatch({ kickoffTeam: 0 });
    scriptedGoal(m, TAKER, 1);
    expect(m.stepInHalf).toBe(m.steps);
    expect(m.steps).toBeGreaterThan(40);
  });

  it('scores in the second half for the right team after the ends change', () => {
    const m = newMatch({ kickoffTeam: 0 });
    for (let i = 0; i < m.halfSteps; i++) m.step();
    expect(m.half).toBe(2);
    // team 0 now attacks the left-hand goal
    scriptedGoal(m, TAKER, -1);
    expect(m.score).toEqual([1, 0]);
  }, 30_000);
});

describe('half-time and full time', () => {
  it('changes ends at half-time and the other team kicks off', () => {
    const m = newMatch({ kickoffTeam: 0 });
    for (let i = 0; i < m.halfSteps - 1; i++) m.step();
    expect(m.half).toBe(1);
    expect(m.lastEvents.halfTime).toBe(false);
    m.step();
    expect(m.lastEvents.halfTime).toBe(true);
    expect(m.lastEvents.restart).toBe('kickoff');
    expect(m.half).toBe(2);
    expect(m.stepInHalf).toBe(0);
    expect(m.clock).toEqual({ minute: 45, second: 0 });
    expect(m.attackDir).toEqual([-1, 1]);
    expect(m.kickoffTeam).toBe(1);
    // team 0 is now in the right-hand half, team 1 in the left-hand half
    expect(m.world.players[0]!.x).toBeGreaterThan(45);
    expect(m.world.players[GK1]!.x).toBeLessThan(-45);
    expect(m.world.players[0]!.heading).toBeCloseTo(Math.PI, 9);
    // the ball is on the centre spot and team 1's striker, now on the left, takes it
    expect(m.world.ball.x).toBe(0);
    m.step();
    expect(m.world.ball.owner).toBe(PLAYERS_PER_TEAM + TAKER);
    expect(m.world.players[PLAYERS_PER_TEAM + TAKER]!.x).toBeLessThan(0.1);
  });

  it('the second-half kick-off goes to the team that did not start, whoever that is', () => {
    const m = newMatch({ kickoffTeam: 1 });
    for (let i = 0; i < m.halfSteps; i++) m.step();
    expect(m.kickoffTeam).toBe(0);
  });

  it('a goal on the last step of the half still counts, and the half ends', () => {
    const m = newMatch({ kickoffTeam: 0 });
    for (let i = 0; i < m.halfSteps - 100; i++) m.step();
    scriptedGoal(m, TAKER, 1);
    expect(m.score).toEqual([1, 0]);
    while (m.half === 1) m.step();
    expect(m.score).toEqual([1, 0]);
    expect(m.state).toBe('play');
    expect(m.kickoffTeam).toBe(1);
  }, 30_000);
});

/** Random sticks and buttons for all 22 players, from the test's own seeded generator. */
function randomInputs(r: Rng): SimInput[] {
  return Array.from({ length: 22 }, () =>
    inp({
      x: r.range(-1, 1),
      y: r.range(-1, 1),
      pass: r.chance(0.08),
      shoot: r.chance(0.08),
      through: r.chance(0.03),
      long: r.chance(0.03),
      sprint: r.chance(0.3) ? r.next() : 0,
      close: 0,
    }),
  );
}

describe('determinism', () => {
  it('the same seed and the same inputs give identical snapshots at every step', () => {
    const a = newMatch({ seed: 42 });
    const b = newMatch({ seed: 42 });
    const ra = new Rng(2026);
    const rb = new Rng(2026);
    let moved = 0;
    for (let i = 0; i < 3000; i++) {
      a.step(randomInputs(ra));
      b.step(randomInputs(rb));
      expect(JSON.stringify(b.snapshot())).toBe(JSON.stringify(a.snapshot()));
      if (a.world.ball.owner >= 0) moved++;
    }
    // the run is not trivial: the ball was held, kicked, and the players moved
    expect(moved).toBeGreaterThan(10);
    expect(a.world.lastKick.step).toBeGreaterThanOrEqual(0);
    expect(a.world.players.some((p) => Math.hypot(p.x, p.y) > 20)).toBe(true);
  });

  it('different seeds give a different random start, and the snapshot carries the generator state', () => {
    const a = new Match(HOME_TEST, AWAY_TEST, { seed: 1 });
    const b = new Match(HOME_TEST, AWAY_TEST, { seed: 2 });
    expect(a.snapshot().rngState).not.toBe(b.snapshot().rngState);
  });
});

describe('the stand-in restart after the ball goes out', () => {
  /** Puts the ball outside the touchline at x = 20 (moving on a little), last touched by `lastTouch`, and runs to the restart. */
  function outAt(lastTouch: number, bx = 20, by = 34.05, vx = 5, vy = 5): Match {
    const m = newMatch({ kickoffTeam: 0 });
    m.step();
    m.world.placeBall(bx, by);
    m.world.ball.vx = vx;
    m.world.ball.vy = vy;
    m.world.ball.lastTouch = lastTouch;
    let n = 0;
    while (m.lastEvents.restart !== 'outOfPlay') {
      m.step();
      if (++n > 300) throw new Error('no restart');
    }
    return m;
  }

  it('gives the ball to the other team when team 0 touched it last, on the spot where it left the pitch', () => {
    const m = outAt(3);
    expect(m.world.ball.y).toBeCloseTo(SIM.pitch.width / 2 - 0.5, 9);
    expect(m.world.ball.x).toBeLessThan(20.8); // not where it rolled on to
    expect(m.world.ball.x).toBeGreaterThan(19.5);
    m.step();
    const owner = m.world.ball.owner;
    expect(owner).toBeGreaterThanOrEqual(PLAYERS_PER_TEAM);
    expect(m.teamOf(owner)).toBe(1);
    // he is the nearest outfield player of team 1: it is not the goalkeeper
    expect(owner).not.toBe(GK1);
  });

  it('gives it to team 0 when team 1 touched it last', () => {
    const m = outAt(PLAYERS_PER_TEAM + 2, -15, -34.05, -3, -5);
    expect(m.world.ball.y).toBeCloseTo(-(SIM.pitch.width / 2 - 0.5), 9);
    m.step();
    expect(m.teamOf(m.world.ball.owner)).toBe(0);
  });

  it('works past the goal line too, and puts the ball on the pitch', () => {
    const m = outAt(2, 53, 30, 4, 0);
    expect(Math.abs(m.world.ball.x)).toBeLessThanOrEqual(SIM.pitch.length / 2);
    m.step();
    expect(m.teamOf(m.world.ball.owner)).toBe(1);
  });

  it('moves a player of the other team who is standing on the spot away from the ball', () => {
    const m = newMatch({ kickoffTeam: 0 });
    m.step();
    m.world.placePlayer(3, 20, 33.1, 0); // a team 0 defender stands near the spot (too far to take the ball: 1.1 m)
    m.world.placeBall(20, 34.2);
    m.world.ball.lastTouch = 5; // team 0 touched it last, so team 1 gets it
    let n = 0;
    while (m.lastEvents.restart !== 'outOfPlay' && n++ < 300) m.step();
    m.step();
    expect(m.teamOf(m.world.ball.owner)).toBe(1);
    const p = m.world.players[3]!;
    expect(Math.hypot(p.x - 20, p.y - 33.5)).toBeGreaterThan(1.4);
  });

  it('the ball is live again after the restart (state play) and the clock never stopped', () => {
    const m = outAt(3);
    expect(m.state).toBe('play');
    expect(m.stepInHalf).toBe(m.steps);
  });
});
