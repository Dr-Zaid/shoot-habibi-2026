import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { SIM } from '../src/sim/config';
import { Match, type MatchOptions } from '../src/sim/match';
import { RESTART, inPenaltyArea, type RestartKind, type SetPiece } from '../src/sim/rules/restarts';
import { NO_INPUT, type SimInput } from '../src/sim/world';

/**
 * Milestone 4, step 2: the restarts for a ball out of play (research section 11.1, the 2026/27 laws). Full matches with the computer
 * players, a ball forced out at a chosen place, then the whole set-up watched: who takes it, where from, how the others stand when the
 * taker is let go, that the ball is in play once he has played it, and that nobody is moved by anything but his own legs.
 * Player index = team * 11 + slot; team 0 attacks +x in the first half, team 1 defends the +x goal.
 */

const L = SIM.pitch.length;
const W = SIM.pitch.width;
const SPS = 60;
const inp = (o: Partial<SimInput>): SimInput => ({ ...NO_INPUT, ...o });

function newMatch(o: Partial<MatchOptions> = {}): Match {
  const m = new Match(HOME_TEST, AWAY_TEST, { seed: 1, kickoffTeam: 0, ...o });
  for (let i = 0; i < 5; i++) m.step();
  return m;
}

/** Puts the ball outside the lines at (x, y), at rest, last touched by player `touch`. */
function sendOut(m: Match, x: number, y: number, touch: number): void {
  m.world.placeBall(x, y);
  m.world.ball.lastTouch = touch;
  m.world.ball.lastContact = touch;
}

interface Watch {
  /** The set-up as the match logged it. */
  sp: SetPiece;
  /** The players' positions on the step before the set-up began (for "the nearest took it"). */
  before: Array<{ x: number; y: number }>;
  /** The positions at the step the taker was let go (`goStep`) and at the step the ball was played. */
  atGo: Array<{ x: number; y: number }>;
  atTaken: Array<{ x: number; y: number }>;
  /** The ball one step after the taker played it. */
  ballAfter: { x: number; y: number; z: number; speed: number };
  /** The biggest distance (m) by which any player's step, from the set-up to the ball played, went beyond a sprint step at HIS OWN top speed (a negative number: nobody got near it). */
  maxStep: number;
  /** Steps from the set-up to the ball played. */
  steps: number;
  lastKickKind: string;
  lastKickPlayer: number;
  takenKind: RestartKind | null;
  stateAfter: string;
}

const snap = (m: Match) => m.world.players.map((p) => ({ x: p.x, y: p.y }));

/** Steps until a set-up has begun, then until the ball has been played (or `max` steps), recording what the tests ask about. */
function watch(m: Match, max = 60 * SPS, inputs?: (m: Match) => Array<SimInput | null>): Watch | null {
  let prev = snap(m);
  let before = prev;
  for (let s = 0; s < 600 && m.state !== 'setPiece'; s++) {
    before = snap(m);
    m.step(inputs ? inputs(m) : []);
    if (m.state === 'play' && m.world.ball.outTimer === 0 && s > 590) return null;
  }
  if (m.state !== 'setPiece') return null;
  const sp = m.setPiece as SetPiece;
  prev = snap(m);
  const w: Watch = { sp, before, atGo: [], atTaken: [], ballAfter: { x: 0, y: 0, z: 0, speed: 0 }, maxStep: -Infinity, steps: 0, lastKickKind: '', lastKickPlayer: -1, takenKind: null, stateAfter: '' };
  for (let s = 0; s < max; s++) {
    m.step(inputs ? inputs(m) : []);
    const now = snap(m);
    for (let i = 0; i < now.length; i++) w.maxStep = Math.max(w.maxStep, Math.hypot(now[i]!.x - prev[i]!.x, now[i]!.y - prev[i]!.y) - m.world.bodyOf(m.world.players[i]!).top * SIM.dt);
    prev = now;
    if (sp.goStep === m.steps && w.atGo.length === 0) w.atGo = now;
    if (m.lastEvents.taken) {
      w.takenKind = m.lastEvents.taken;
      w.atTaken = now;
      w.steps = m.steps - sp.startStep;
      w.lastKickKind = m.world.lastKick.kind;
      w.lastKickPlayer = m.world.lastKick.player;
      m.step(inputs ? inputs(m) : []);
      const b = m.world.ball;
      w.ballAfter = { x: b.x, y: b.y, z: b.z, speed: Math.hypot(b.vx, b.vy, b.vz) };
      w.stateAfter = m.state;
      return w;
    }
    if (m.state !== 'setPiece') {
      w.steps = m.steps - sp.startStep;
      w.stateAfter = m.state;
      return w;
    }
  }
  w.steps = m.steps - sp.startStep;
  return w;
}

/** Puts the whole of `team` in the half of the pitch towards the goal end `side` (as if it were attacking it) and the other team in front of that goal. */
function attack(m: Match, team: 0 | 1, side: -1 | 1): void {
  for (let slot = 1; slot < 11; slot++) {
    const y = ((slot % 5) - 2) * 11;
    m.world.placePlayer(team * 11 + slot, side * (8 + (slot % 4) * 7), y, side > 0 ? 0 : Math.PI);
    m.world.placePlayer((1 - team) * 11 + slot, side * (22 + (slot % 3) * 6), -y, side > 0 ? Math.PI : 0);
  }
}

/** The most a player's step may exceed a sprint step at his own top speed (see `Watch.maxStep`): a hair for rounding. */
// ratings (2026-12-12): each player's own top speed, not one speed for all
const MAX_LEG_STEP = 0.01;

const teamOfIdx = (i: number) => (i < 11 ? 0 : 1);
const distTo = (p: { x: number; y: number }, x: number, y: number) => Math.hypot(p.x - x, p.y - y);

describe('a throw-in', () => {
  for (const [name, touch, expectTeam, y] of [
    ['over the near touchline, last touched by team 0', 3, 1, W / 2 + 0.3],
    ['over the far touchline, last touched by team 1', 14, 0, -W / 2 - 0.3],
  ] as const) {
    it(`${name}: the other team, from where it went out, the nearest man, opponents 2 m back, a throw that is in play`, () => {
      const m = newMatch();
      sendOut(m, 12.5, y, touch);
      const w = watch(m) as Watch;
      expect(w).not.toBeNull();
      const sp = w.sp;
      expect(sp.kind).toBe('throwIn');
      expect(sp.team).toBe(expectTeam);
      expect(sp.cause).toBe('out');
      expect(sp.x).toBeCloseTo(12.5, 1);
      expect(Math.abs(sp.y)).toBeCloseTo(W / 2, 1);
      expect(Math.sign(sp.y)).toBe(Math.sign(y));
      // the nearest outfield man of that team (as they stood a step before) takes it
      let best = -1;
      let bestD = Infinity;
      for (let slot = 1; slot < 11; slot++) {
        const i = expectTeam * 11 + slot;
        const d = distTo(w.before[i]!, sp.x, sp.y);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      expect(sp.taker).toBe(best);
      // legal before it is taken: every opponent at least 2 m from the ball
      expect(sp.legalAtGo).toBe(true);
      for (let i = 0; i < 22; i++) if (teamOfIdx(i) !== expectTeam) expect(distTo(w.atTaken[i]!, sp.x, sp.y)).toBeGreaterThanOrEqual(RESTART.throwInDistance - 1e-6);
      // taken: its own kick kind, by the taker, and the ball clearly moves and play is on
      expect(w.takenKind).toBe('throwIn');
      expect(w.lastKickKind).toBe('throw');
      expect(w.lastKickPlayer).toBe(sp.taker);
      expect(w.ballAfter.speed).toBeGreaterThan(3);
      expect(w.ballAfter.z).toBeGreaterThan(1); // released from about head height
      expect(w.stateAfter).toBe('play');
      expect(sp.outcome).toBe('taken');
    });
  }

  it('is aimed at a teammate by the computer: the ball comes down within a few metres of one', () => {
    let aimed = 0;
    for (const seed of [1, 2, 3, 4]) {
      const m = newMatch({ seed });
      sendOut(m, -8, W / 2 + 0.3, 14);
      const w = watch(m) as Watch;
      expect(w.takenKind).toBe('throwIn');
      // follow the ball until it first touches the ground, then see who is near it
      let landed = false;
      for (let s = 0; s < 120 && !landed; s++) {
        m.step();
        if (m.world.ball.z < 0.2 && m.world.ball.vz <= 0) landed = true;
      }
      const b = m.world.ball;
      const near = m.world.players.some((p, i) => teamOfIdx(i) === w.sp.team && i !== w.sp.taker && distTo(p, b.x, b.y) < 4);
      if (near) aimed++;
    }
    expect(aimed).toBeGreaterThanOrEqual(3);
  });

  it('cannot be scored from directly: a throw that goes straight into the goal is a goal kick for the defenders; into the thrower\'s own goal a corner', () => {
    for (const [side, expectKind, expectTeam] of [
      [1, 'goalKick', 1],
      [-1, 'corner', 1],
    ] as const) {
      const m = newMatch();
      // team 0 throws in near the right-hand goal line; first half: team 0 attacks +x
      sendOut(m, 40, W / 2 + 0.3, 14);
      const w = watch(m) as Watch;
      expect(w.takenKind).toBe('throwIn');
      expect(w.sp.team).toBe(0);
      // the ball is now in play with nobody else having touched it: send it straight into a goal
      const b = m.world.ball;
      b.x = side * (L / 2 - 6);
      b.y = 3.2; // inside the post, out of the keeper's reach
      b.z = 0.3;
      b.vx = side * 25;
      b.vy = 0;
      b.vz = 0;
      b.lastTouch = w.sp.taker;
      b.owner = -1;
      const before = [m.score[0], m.score[1]];
      let n = 0;
      while (m.state !== 'setPiece' && n++ < 60) m.step();
      expect(m.score).toEqual(before); // no goal
      expect(m.state).toBe('setPiece');
      const sp = m.setPiece as SetPiece;
      expect(sp.kind).toBe(expectKind);
      expect(sp.team).toBe(expectTeam);
      expect(sp.cause).toBe('noDirectGoal');
      expect(m.world.ball.inNet).toBe(0);
      expect(m.world.goals).toBe(0);
    }
  });

  it('a goal is a goal once another player has touched the ball after the throw', () => {
    const m = newMatch();
    sendOut(m, 40, W / 2 + 0.3, 14);
    const w = watch(m) as Watch;
    const b = m.world.ball;
    b.x = L / 2 - 6;
    b.y = 3.2;
    b.z = 0.3;
    b.vx = 25;
    b.vy = 0;
    b.vz = 0;
    b.owner = -1;
    b.lastTouch = 3; // a teammate has touched it since the throw
    b.lastContact = 3;
    expect(w.sp.taker).not.toBe(3);
    let n = 0;
    while (m.score[0] === 0 && n++ < 60) m.step();
    expect(m.score[0]).toBe(1);
  });
});

describe('who touched the ball last', () => {
  /** A shot along y = 8 towards the right-hand goal line, wide of the goal; `defender` (or nobody) stands in the way and grazes it. */
  function shotWide(defender: boolean): Match {
    const m = newMatch({ brains: false, ballPlay: false, restarts: 'laws' });
    // 0.25 m beside its line, so it clips his leg (it was 0.8 m, where a ball used to bounce off the air; since 2026-12-13 it has to hit him)
    if (defender) m.world.placePlayer(14, 51.6, 8.25, 0);
    m.world.placeBall(46, 8);
    m.world.ball.vx = 30;
    m.world.ball.lastTouch = 9; // the shooter, team 0
    m.world.ball.lastContact = 9;
    let n = 0;
    while (m.state !== 'setPiece' && n++ < 120) m.step();
    return m;
  }

  it('a hard shot that is deflected by a defender and goes over the goal line is a corner, not a goal kick', () => {
    const m = shotWide(true);
    expect(m.state).toBe('setPiece');
    const sp = m.setPiece as SetPiece;
    expect(sp.kind).toBe('corner');
    expect(sp.team).toBe(0);
    expect(sp.side).toBe(1);
    expect(sp.cornerSide).toBe(1);
  });

  it('the same shot with nobody to deflect it is a goal kick for the defenders', () => {
    const m = shotWide(false);
    expect(m.state).toBe('setPiece');
    const sp = m.setPiece as SetPiece;
    expect(sp.kind).toBe('goalKick');
    expect(sp.team).toBe(1);
  });
});

describe('the dead ball belongs to the taker', () => {
  it('an opposing human pressing Shoot beside a goal-kick ball cannot kick it, and cannot pick it up: the keeper takes the kick', () => {
    // team 1 has the goal kick at the right-hand end; the human plays team 0 (the attackers), who stand in the area
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 1, kickoffTeam: 0, humans: [{ team: 0 }] });
    for (let i = 0; i < 5; i++) m.step();
    attack(m, 0, 1);
    sendOut(m, L / 2 + 0.3, 2, 5);
    let n = 0;
    while (m.state !== 'setPiece' && n++ < 100) m.step();
    const sp = m.setPiece as SetPiece;
    expect(sp.kind).toBe('goalKick');
    expect(sp.team).toBe(1);
    const h = m.controlled(0);
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThan(11);
    // put him beside the ball and hold Shoot, aimed at the goal, for the whole set-up
    m.world.placePlayer(h, sp.x - 0.9, sp.y + 0.4, 0);
    let firstKick = -1;
    let ballWasHis = false;
    n = 0;
    while (m.setPiece === sp && n++ < 20 * SPS) {
      const p = m.world.players[h]!;
      const dx = sp.x - p.x;
      const dy = sp.y - p.y;
      const l = Math.hypot(dx, dy) || 1;
      m.step([], [inp({ x: dx / l, y: dy / l, shoot: n % 20 < 10 })]); // press for 10 steps, let go for 10, again and again
      if (firstKick < 0 && m.world.lastKick.step >= 0) firstKick = m.world.lastKick.player;
      if (m.world.ball.owner === h) ballWasHis = true;
    }
    expect(ballWasHis).toBe(false);
    expect(firstKick).toBe(sp.taker);
    expect(sp.outcome).toBe('taken');
    expect(m.score).toEqual([0, 0]);
  });
});

describe('a goal kick', () => {
  for (const [name, x, y, touch, expectTeam, side] of [
    ['over the right-hand goal line, last touched by team 0 (the attackers)', L / 2 + 0.3, 12, 5, 1, 1],
    ['over the left-hand goal line, last touched by team 1 (the attackers there)', -L / 2 - 0.3, -14, 16, 0, -1],
  ] as const) {
    it(`${name}: the defenders, from the goal area, the keeper takes it, the opponents are outside the penalty area, and it is in play when kicked and moving`, () => {
      const m = newMatch();
      sendOut(m, x, y, touch);
      const w = watch(m) as Watch;
      expect(w).not.toBeNull();
      const sp = w.sp;
      expect(sp.kind).toBe('goalKick');
      expect(sp.team).toBe(expectTeam);
      expect(sp.side).toBe(side);
      expect(sp.taker).toBe(expectTeam * 11);
      // the ball in the goal area
      expect(side * sp.x).toBeGreaterThanOrEqual(L / 2 - RESTART.goalAreaDepth);
      expect(side * sp.x).toBeLessThanOrEqual(L / 2);
      expect(Math.abs(sp.y)).toBeLessThanOrEqual(RESTART.goalAreaHalfWidth);
      // opponents outside the penalty area until it is in play
      expect(sp.legalAtGo).toBe(true);
      for (let i = 0; i < 22; i++) if (teamOfIdx(i) !== expectTeam) expect(inPenaltyArea(side, w.atTaken[i]!.x, w.atTaken[i]!.y)).toBe(false);
      expect(w.takenKind).toBe('goalKick');
      expect(w.lastKickPlayer).toBe(sp.taker);
      expect(w.ballAfter.speed).toBeGreaterThan(3);
      expect(w.stateAfter).toBe('play');
    });
  }

  it('may be scored directly against the opponents (the goal counts), but not into the kicker\'s own goal (a corner)', () => {
    // against the opponents: the ball struck from the goal area at the far goal, nobody touching it: a goal
    const m = newMatch();
    sendOut(m, L / 2 + 0.3, 12, 5);
    const w = watch(m) as Watch;
    expect(w.takenKind).toBe('goalKick');
    const b = m.world.ball;
    b.x = -L / 2 + 8;
    b.y = 3.2;
    b.z = 0.3;
    b.vx = -25;
    b.vy = 0;
    b.vz = 0;
    b.owner = -1;
    b.lastTouch = w.sp.taker;
    // team 1 kicked it (the goal kick was team 1's); the left-hand goal is team 0's: a goal for team 1 is allowed
    let n = 0;
    while (m.score[1] === 0 && n++ < 60) m.step();
    expect(m.score[1]).toBe(1);

    // into his own goal: the keeper of the right-hand goal puts it into the right-hand goal himself: a corner for the opponents
    const m2 = newMatch();
    sendOut(m2, L / 2 + 0.3, 12, 5);
    const w2 = watch(m2) as Watch;
    const b2 = m2.world.ball;
    b2.x = L / 2 - 6;
    b2.y = 3.2;
    b2.z = 0.3;
    b2.vx = 25;
    b2.vy = 0;
    b2.vz = 0;
    b2.owner = -1;
    b2.lastTouch = w2.sp.taker;
    n = 0;
    while (m2.state !== 'setPiece' && n++ < 60) m2.step();
    expect(m2.score).toEqual([0, 0]);
    const sp2 = m2.setPiece as SetPiece;
    expect(sp2.kind).toBe('corner');
    expect(sp2.team).toBe(0);
  });
});

describe('a corner', () => {
  for (const [name, x, y, touch, expectTeam, side, cs] of [
    ['over the right-hand goal line, last touched by team 1 (the defenders)', L / 2 + 0.3, 12, 16, 0, 1, 1],
    ['over the left-hand goal line, last touched by team 0 (the defenders there)', -L / 2 - 0.3, -9, 4, 1, -1, -1],
  ] as const) {
    it(`${name}: the attackers, from the corner arc on that side, the nearest man, the opponents 9.15 m away, the box filled, and it is in play when kicked and moving`, () => {
      const m = newMatch();
      attack(m, expectTeam, side);
      sendOut(m, x, y, touch);
      const w = watch(m) as Watch;
      expect(w).not.toBeNull();
      const sp = w.sp;
      expect(sp.kind).toBe('corner');
      expect(sp.team).toBe(expectTeam);
      expect(sp.side).toBe(side);
      expect(sp.cornerSide).toBe(cs);
      // in the corner arc: within a metre of the flag
      expect(distTo(sp, side * (L / 2), cs * (W / 2))).toBeLessThanOrEqual(1);
      let best = -1;
      let bestD = Infinity;
      for (let slot = 1; slot < 11; slot++) {
        const i = expectTeam * 11 + slot;
        const d = distTo(w.before[i]!, sp.x, sp.y);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      expect(sp.taker).toBe(best);
      expect(sp.legalAtGo).toBe(true);
      for (let i = 0; i < 22; i++) if (teamOfIdx(i) !== expectTeam) expect(distTo(w.atTaken[i]!, sp.x, sp.y)).toBeGreaterThanOrEqual(RESTART.cornerDistance - 1e-6);
      // the box: at least three of the attackers inside the penalty area, and at least three defenders (the keeper among them) near their goal
      const inBox = w.atTaken.filter((p, i) => teamOfIdx(i) === expectTeam && i !== sp.taker && inPenaltyArea(side, p.x, p.y)).length;
      const back = w.atTaken.filter((p, i) => teamOfIdx(i) !== expectTeam && Math.abs(p.x - side * (L / 2)) < 8 && Math.abs(p.y) < 12).length;
      expect(inBox).toBeGreaterThanOrEqual(3);
      expect(back).toBeGreaterThanOrEqual(3);
      expect(w.takenKind).toBe('corner');
      expect(w.lastKickPlayer).toBe(sp.taker);
      expect(w.ballAfter.speed).toBeGreaterThan(3);
      expect(w.stateAfter).toBe('play');
    });
  }
});

describe('a dropped ball', () => {
  it('outside a penalty area it goes to the team that touched the ball last, the nearest man, everybody else 4 m away, and play goes on', () => {
    const m = newMatch();
    m.world.placeBall(10, 5);
    m.world.ball.lastTouch = 14; // team 1
    const before = snap(m);
    m.dropBall();
    const sp = m.setPiece as SetPiece;
    expect(sp.kind).toBe('droppedBall');
    expect(sp.team).toBe(1);
    expect(sp.cause).toBe('awarded');
    let best = -1;
    let bestD = Infinity;
    for (let slot = 1; slot < 11; slot++) {
      const d = distTo(before[11 + slot]!, 10, 5);
      if (d < bestD) {
        bestD = d;
        best = 11 + slot;
      }
    }
    expect(sp.taker).toBe(best);
    const w = watch(m) as Watch;
    expect(w.sp.legalAtGo).toBe(true);
    expect(w.sp.outcome).toBe('taken');
    for (let i = 0; i < 22; i++) if (i !== sp.taker) expect(distTo(w.atGo[i]!, sp.x, sp.y)).toBeGreaterThanOrEqual(RESTART.droppedDistance - 1e-6);
    expect(m.state).toBe('play');
  });

  it('inside a penalty area it goes to that area\'s keeper, whoever touched it last', () => {
    for (const [x, y, keeper] of [
      [-45, 3, 0], // the left-hand area belongs to team 0 in the first half
      [46, -6, 11],
    ] as const) {
      const m = newMatch();
      m.world.placeBall(x, y);
      m.world.ball.lastTouch = keeper === 0 ? 12 : 3; // the attackers touched it last
      m.dropBall();
      const sp = m.setPiece as SetPiece;
      expect(sp.taker).toBe(keeper);
      expect(sp.team).toBe(keeper === 0 ? 0 : 1);
      const w = watch(m) as Watch;
      expect(w.sp.outcome).toBe('taken');
      for (let i = 0; i < 22; i++) if (i !== keeper) expect(distTo(w.atGo[i]!, x, y)).toBeGreaterThanOrEqual(RESTART.droppedDistance - 1e-6);
    }
  });

  it('with nothing said it goes to the team that holds the ball', () => {
    const m = newMatch();
    const p = m.world.players[15]!;
    m.world.placeBall(p.x + 0.3, p.y);
    for (let s = 0; s < 10 && m.world.ball.owner < 0; s++) m.step();
    // some player of either team has it; the drop goes to that team
    const owner = m.world.ball.owner;
    if (owner >= 0) {
      m.dropBall();
      expect((m.setPiece as SetPiece).team).toBe(teamOfIdx(owner));
    }
  });
});

describe('the countdowns (2026/27)', () => {
  /** A match without brains that still uses the laws: nobody takes a restart by himself, so the taker waits at the ball. */
  const idle = (o: Partial<MatchOptions> = {}) => newMatch({ brains: false, ballPlay: false, restarts: 'laws', ...o });

  it('a throw-in not taken within 5 s of the taker being ready goes to the opponents, from the same spot', () => {
    const m = idle();
    sendOut(m, 5, W / 2 + 0.3, 3);
    let n = 0;
    while (m.state !== 'setPiece' && n++ < 100) m.step();
    const first = m.setPiece as SetPiece;
    expect(first.kind).toBe('throwIn');
    expect(first.team).toBe(1);
    n = 0;
    while (m.setPiece === first && n++ < 40 * SPS) m.step();
    expect(first.outcome).toBe('late');
    expect(first.goStep).toBeGreaterThan(0);
    expect(m.steps - first.goStep).toBeGreaterThanOrEqual(5 * SPS);
    expect(m.steps - first.goStep).toBeLessThanOrEqual(5 * SPS + 2);
    const second = m.setPiece as SetPiece;
    expect(second.kind).toBe('throwIn');
    expect(second.team).toBe(0);
    expect(second.cause).toBe('late');
    expect(second.x).toBeCloseTo(first.x, 9);
    expect(second.y).toBeCloseTo(first.y, 9);
  });

  it('a goal kick not taken within 5 s gives the opponents a corner, on the side the ball went out', () => {
    const m = idle();
    sendOut(m, L / 2 + 0.3, 12, 5);
    let n = 0;
    while (m.state !== 'setPiece' && n++ < 100) m.step();
    const first = m.setPiece as SetPiece;
    expect(first.kind).toBe('goalKick');
    expect(first.team).toBe(1);
    n = 0;
    while (m.setPiece === first && n++ < 40 * SPS) m.step();
    expect(first.outcome).toBe('late');
    expect(m.steps - first.goStep).toBeGreaterThanOrEqual(5 * SPS);
    expect(m.steps - first.goStep).toBeLessThanOrEqual(5 * SPS + 2);
    const second = m.setPiece as SetPiece;
    expect(second.kind).toBe('corner');
    expect(second.team).toBe(0);
    expect(second.side).toBe(1);
    expect(second.cornerSide).toBe(1);
    expect(second.cause).toBe('late');
  });

  it('a keeper who holds the ball in his hands for more than 8 s concedes a corner', () => {
    const m = newMatch();
    // the computer players are switched off, so nobody lets the ball go: the keeper stands with it in his hands
    (m as unknown as { brains: null }).brains = null;
    const gk = m.world.players[0]!;
    m.world.placeBall(gk.x + 0.4, gk.y);
    let held = -1;
    let n = 0;
    while (m.state === 'play' && n++ < 12 * SPS) {
      m.step();
      if (held < 0 && m.world.players[0]!.keeper.holding) held = m.steps;
    }
    expect(held).toBeGreaterThan(0);
    expect(m.state).toBe('setPiece');
    const sp = m.setPiece as SetPiece;
    expect(sp.kind).toBe('corner');
    expect(sp.cause).toBe('keeperHold');
    expect(sp.team).toBe(1);
    expect(sp.side).toBe(-1); // team 0's keeper defends the left-hand goal in the first half
    expect(m.steps - held).toBeGreaterThanOrEqual(8 * SPS);
    expect(m.steps - held).toBeLessThanOrEqual(8 * SPS + 3);
  });
});

describe('a human on the taking team', () => {
  it('is given the taker; Pass takes the throw-in at a teammate; if he does nothing the throw goes to the opponents after 5 s', () => {
    // team 1 throws in (team 0 touched it last); the human plays for team 1
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 1, kickoffTeam: 0, humans: [{ team: 1 }] });
    for (let i = 0; i < 5; i++) m.step();
    sendOut(m, 0, W / 2 + 0.3, 3);
    let n = 0;
    while (m.state !== 'setPiece' && n++ < 100) m.step();
    const sp = m.setPiece as SetPiece;
    expect(sp.team).toBe(1);
    expect(m.controlled(0)).toBe(sp.taker);
    // he does nothing: his taker walks to the ball (by the match), then the countdown runs out
    n = 0;
    while (m.setPiece === sp && n++ < 40 * SPS) m.step([], [inp({})]);
    expect(sp.outcome).toBe('late');
    const second = m.setPiece as SetPiece;
    expect(second.team).toBe(0);
    expect(second.kind).toBe('throwIn');

    // and one who presses Pass once everything is clear: the throw is taken
    const m2 = new Match(HOME_TEST, AWAY_TEST, { seed: 1, kickoffTeam: 0, humans: [{ team: 1 }] });
    for (let i = 0; i < 5; i++) m2.step();
    sendOut(m2, 0, W / 2 + 0.3, 3);
    n = 0;
    while (m2.state !== 'setPiece' && n++ < 100) m2.step();
    const sp2 = m2.setPiece as SetPiece;
    let released = false;
    let heldFor = 0;
    n = 0;
    while (m2.setPiece === sp2 && n++ < 20 * SPS) {
      // hold Pass once the match says the throw may be taken, aimed along the touchline into the pitch; let go after 14 steps
      const open = sp2.goStep >= 0;
      if (open) heldFor++;
      m2.step([], [inp({ y: -1, pass: open && heldFor <= 14 })]);
      if (m2.lastEvents.taken) released = true;
    }
    expect(released).toBe(true);
    expect(sp2.outcome).toBe('taken');
    expect(m2.world.lastKick.kind).toBe('throw');
    expect(m2.world.lastKick.player).toBe(sp2.taker);
    expect(Math.hypot(m2.world.ball.vx, m2.world.ball.vy)).toBeGreaterThan(2);
  });
});

describe('set-ups in whole matches', () => {
  it('a corner and a goal kick each lead back to open play within 20 s, with the ball clearly moving, and nobody is moved but by his own legs', () => {
    for (const [kind, x, y, touch] of [
      ['goalKick', L / 2 + 0.3, 6, 7],
      ['corner', L / 2 + 0.3, 6, 18],
    ] as const) {
      for (const seed of [1, 2, 3, 4, 5, 6]) {
        const m = newMatch({ seed });
        sendOut(m, x, y, touch);
        const w = watch(m) as Watch;
        expect(w.sp.kind).toBe(kind);
        expect(w.sp.outcome, `${kind} seed ${seed}`).toBe('taken');
        expect(w.steps, `${kind} seed ${seed}`).toBeLessThan(20 * SPS);
        expect(w.ballAfter.speed, `${kind} seed ${seed}`).toBeGreaterThan(2);
        expect(w.stateAfter).toBe('play');
        // observed: 0.142 m, exactly a sprint step, in every one of these (bodies pushed apart add nothing here)
        expect(w.maxStep, `${kind} seed ${seed}`).toBeLessThan(MAX_LEG_STEP);
      }
    }
  });

  it('walking takes seconds, not a jump: the taker of a throw-in 25 m from the spot needs about 3 s, and his position never jumps', () => {
    const m = newMatch();
    // the ball goes out where team 1's nearest man is 25 m or so away
    sendOut(m, -30, W / 2 + 0.3, 3);
    for (let i = 11; i < 22; i++) m.world.placePlayer(i, 30, (i - 16) * 4, Math.PI);
    m.world.placePlayer(12, 0, 0, 0); // the nearest of team 1: about 36 m from the spot
    const w = watch(m) as Watch;
    expect(w.sp.taker).toBe(12);
    expect(w.sp.readyStep - w.sp.startStep).toBeGreaterThan(3 * SPS);
    expect(w.maxStep).toBeLessThan(MAX_LEG_STEP);
  });

  it('half-time in the middle of a set-up cancels it: the kick-off takes over, nothing stays locked', () => {
    // (seed 2: in seed 1 a foul happened on the very step the ball was put out, once the ball cost the carrier speed (Round 7, A); the sim changed, not the rule)
    const m = newMatch({ halfMinutes: 3, seed: 2 });
    while (m.stepInHalf < m.halfSteps - 40) m.step();
    sendOut(m, 0, W / 2 + 0.3, 3);
    let sawSetPiece = false;
    for (let s = 0; s < 120 && !m.lastEvents.halfTime; s++) {
      m.step();
      if (m.state === 'setPiece') sawSetPiece = true;
    }
    expect(sawSetPiece).toBe(true);
    expect(m.half).toBe(2);
    expect(m.state).toBe('play');
    expect(m.setPiece).toBeNull();
    // (Round 7: the kick-off pins the ball for its own taker until he plays it; the throw-in's lock is gone)
    expect(m.world.restartLock).toEqual({ taker: m.kickoffSetup!.taker, throwIn: false });
    expect(m.lastEvents.restart).toBe('kickoff');
    for (let s = 0; s < 600 && m.kickoffSetup; s++) m.step();
    expect(m.world.restartLock).toBeNull();
  });

  it('is deterministic: the same seed twice gives the same restarts and the same match', () => {
    const run = () => {
      // (seed 10, was 7, 2026-12-13 Track P: seed 7's match, then seed 8's after the goal-line fix, has only three restarts; this wants more)
      const m = new Match(HOME_TEST, AWAY_TEST, { seed: 10, halfMinutes: 3 });
      while (!m.finished) m.step();
      return JSON.stringify({ snapshot: m.snapshot(), log: m.setPieceLog.map((s) => ({ ...s, targets: undefined, moving: undefined })) });
    };
    const a = run();
    expect(run()).toBe(a);
    expect(JSON.parse(a).log.length).toBeGreaterThan(3);
  }, 120_000);

  it('in whole matches the restarts are legal and are taken: none late, none abandoned, the taker is let go with everybody clear almost always', () => {
    const log: SetPiece[] = [];
    for (const seed of [11, 12, 13]) {
      const m = new Match(HOME_TEST, AWAY_TEST, { seed, halfMinutes: 3 });
      while (!m.finished) m.step();
      log.push(...m.setPieceLog.filter((s) => s.outcome !== ''));
    }
    expect(log.length).toBeGreaterThan(8);
    expect(log.filter((s) => s.outcome === 'late').length).toBe(0);
    expect(log.filter((s) => s.outcome === 'abandoned').length).toBe(0);
    const illegal = log.filter((s) => s.goStep >= 0 && !s.legalAtGo).length;
    expect(illegal).toBeLessThanOrEqual(Math.ceil(log.length * 0.25));
    for (const s of log) expect((s.takenStep - s.startStep) / SPS).toBeLessThan(15);
  }, 120_000);
});
