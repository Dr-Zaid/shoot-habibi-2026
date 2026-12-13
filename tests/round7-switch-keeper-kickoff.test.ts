import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { SIM } from '../src/sim/config';
import { CONTROL } from '../src/sim/human';
import { Match } from '../src/sim/match';
import { KICKOFF } from '../src/sim/rules/restarts';
import { NO_INPUT, type Player, type SimInput } from '../src/sim/world';

/**
 * Round 7, builder B (docs/plans/m7-gameplay.md section B): switching by direction and to the receiver, the keeper who never throws the
 * ball out by hand, and the real kick-off. Simulation only, fixed seeds. Player index = team * 11 + slot (slot 0 the keeper).
 */

const stick = (x: number, y: number, extra: Partial<SimInput> = {}): SimInput => ({ ...NO_INPUT, x, y, ...extra });
const P = (m: Match, i: number) => m.world.players[i] as Player;

/** A match with one person on the home team; `brains: false` makes everybody else stand still. */
const oneHuman = (seed: number, brains = true, kickoffTeam: 0 | 1 = 0) =>
  new Match(HOME_TEST, AWAY_TEST, { seed, kickoffTeam, difficulty: 'easy', brains, humans: [{ team: 0 }] });

/** Steps until the kick-off set-up is over (the ball has been played), with the given person's input. */
function playKickoff(m: Match, input: SimInput = NO_INPUT): void {
  for (let s = 0; s < 1200 && m.kickoffSetup; s++) m.step([], [input]);
}

// ---------------------------------------------------------------------------------------------------------------- 1. switch by direction

describe('switch by direction', () => {
  /**
   * The away striker (20) has the ball at (-30, -20). The home man controlled stands at (-20, 0). Around him: 7 to the north (12 m), 6
   * to the east (10 m), 8 further north (24 m), 5 to the south-west; everybody else of his far off in the other corner.
   */
  function scene(seed = 3): Match {
    const m = oneHuman(seed, false);
    playKickoff(m, NO_INPUT);
    const w = m.world;
    w.placePlayer(20, -30, -20, Math.PI);
    w.placeBall(-30.4, -20);
    for (const i of [1, 2, 3, 4, 10]) w.placePlayer(i, 30 + i, 30, 0);
    w.placePlayer(5, -26, -6, 0);
    w.placePlayer(6, -10, 0, 0);
    w.placePlayer(7, -20, 12, 0);
    w.placePlayer(8, -20, 24, 0);
    w.placePlayer(9, -20, 0, 0);
    for (let s = 0; s < CONTROL.nextSteps + 2; s++) m.step([], [NO_INPUT]);
    expect(w.ball.owner).toBe(20);
    // he controls 9 (set by hand, as the defending tools do: the automatic switch would have chosen the man nearest the ball)
    (m.control as unknown as { ctrl: number[] }).ctrl[0] = 9;
    return m;
  }

  it('the stick held north picks the nearest teammate in that cone, east the one to the east', () => {
    let m = scene();
    m.step([], [stick(0, 1, { through: true })]);
    expect(m.controlled(0)).toBe(7);
    expect(m.control!.switches.at(-1)).toMatchObject({ reason: 'manual', from: 9, to: 7 });
    m = scene();
    m.step([], [stick(1, 0, { through: true })]);
    expect(m.controlled(0)).toBe(6);
  });

  it('pressed again quickly with the stick still north: the next man that way, not back', () => {
    const m = scene();
    m.step([], [stick(0, 1, { through: true })]);
    expect(m.controlled(0)).toBe(7);
    m.step([], [stick(0, 1)]);
    m.step([], [stick(0, 1, { through: true })]);
    expect(m.controlled(0)).toBe(8);
  });

  it('a stick slightly off still finds him (the cone), and with the stick at rest it is the best placed man as before', () => {
    let m = scene();
    const a = (70 * Math.PI) / 180; // 20 degrees off north, towards the east
    m.step([], [stick(Math.cos(a), Math.sin(a), { through: true })]);
    expect(m.controlled(0)).toBe(7);
    m = scene();
    m.step([], [stick(0, 0, { through: true })]);
    // best placed for the ball at (-30, -20): the man to the south-west (5) is nearest
    expect(m.controlled(0)).toBe(5);
  });
});

// ---------------------------------------------------------------------------------------------------------------- 2. switch to the receiver

describe('switch to the receiver', () => {
  /** Home 9 has the ball at (-20, 0), facing +x; the away side far off; with `brains: false` everybody else stands still. */
  function withBall(seed = 5, brains = false): Match {
    const m = oneHuman(seed, brains);
    const w = m.world;
    for (let i = 11; i < 22; i++) w.placePlayer(i, 40, -30 + i, Math.PI);
    for (const i of [1, 2, 3, 4, 5, 6, 7, 8, 10]) w.placePlayer(i, -45 + i, -33, 0);
    w.placePlayer(9, -20, 0, 0);
    w.placeBall(-19.6, 0);
    m.step([], [NO_INPUT]);
    expect(w.ball.owner).toBe(9);
    m.control!.refocus(m);
    expect(m.controlled(0)).toBe(9);
    return m;
  }

  it('a long ball: control is on the man it was aimed at within one step of the strike, and stays there until he has it', () => {
    // (the computer players play here: the receiver, left alone by the person, runs onto the ball as the computer's receivers do)
    const m = withBall(5, true);
    const w = m.world;
    // the receiver 32 m up the pitch; a nearer teammate (6) out on the left, nearer where the ball comes down than the passer
    w.placePlayer(10, 12, 4, Math.PI);
    w.placePlayer(6, 4, 14, 0);
    let strike = -1;
    let arrived = -1;
    const wrong: number[] = [];
    for (let s = 0; s < 400; s++) {
      m.step([], [s < 23 ? stick(1, 0.12, { long: s < 22 }) : NO_INPUT]);
      if (strike < 0 && w.lastKick.step >= 0 && w.lastKick.player === 9) strike = w.lastKick.step;
      if (strike >= 0 && arrived < 0) {
        if (m.steps - 1 > strike && m.controlled(0) !== 10) wrong.push(m.steps);
        if (w.ball.owner >= 0 || w.ball.lastTouch !== 9) arrived = m.steps;
      }
      if (arrived >= 0) break;
    }
    expect(strike).toBeGreaterThan(0);
    expect(arrived).toBeGreaterThan(strike + 30); // a long ball's flight
    expect(wrong).toEqual([]);
    const sw = m.control!.switches.find((x) => x.to === 10);
    expect(sw).toMatchObject({ reason: 'receive', from: 9 });
    expect(sw!.step - strike).toBeLessThanOrEqual(1);
  });

  it('a ground pass: control moves at the strike, and a teammate nearer the slowing ball does not take it away before it arrives', () => {
    const m = withBall(6);
    const w = m.world;
    w.placePlayer(10, -2, 0, Math.PI);
    w.placePlayer(7, -6, 2.4, 0); // beside the line of the pass, nearer the ball as it slows than the receiver is
    let strike = -1;
    let owner = -1;
    for (let s = 0; s < 400 && owner < 0; s++) {
      m.step([], [s < 9 ? stick(1, 0, { pass: s < 8 }) : NO_INPUT]);
      if (strike < 0 && w.lastKick.step >= 0 && w.lastKick.player === 9) strike = w.lastKick.step;
      if (strike >= 0 && m.steps - 1 > strike && owner < 0) expect(m.controlled(0)).toBe(10);
      if (w.ball.owner >= 0 && w.ball.owner !== 9) owner = w.ball.owner;
    }
    expect(strike).toBeGreaterThan(0);
    expect(owner).toBeGreaterThan(0);
    expect(m.control!.switches.filter((x) => x.reason === 'defend')).toHaveLength(0);
  });

  it('an interception lets control move again: the hold is only while the ball is on its way untouched', () => {
    const m = withBall(7);
    const w = m.world;
    w.placePlayer(10, 4, 0, Math.PI);
    w.placePlayer(15, -8, 0.2, Math.PI); // an opponent stands on the line of the pass (nobody else is in the stick's cone: the pass goes to 10 all the same)
    let touched = -1;
    for (let s = 0; s < 300; s++) {
      m.step([], [s < 11 ? stick(1, 0, { pass: s < 10 }) : NO_INPUT]);
      if (touched < 0 && w.ball.lastTouch === 15) touched = m.steps;
      if (touched >= 0 && m.steps > touched + 60) break;
    }
    expect(touched).toBeGreaterThan(0);
    // he is defending now: control is on a man of his near the ball, not left on the receiver 12 m away
    const c = P(m, m.controlled(0));
    expect(Math.hypot(c.x - w.ball.x, c.y - w.ball.y)).toBeLessThan(Math.hypot(P(m, 10).x - w.ball.x, P(m, 10).y - w.ball.y));
  });
});

// ---------------------------------------------------------------------------------------------------------------- 3. the keeper

/**
 * Every keeper kick, seen on the step it begins (his kick turns active), by how it leaves him: a pass or a through ball begun with the ball
 * still in his hands is a throw (a roll) by hand, which must never happen; a long ball or a shot from the hands is a kick out of the hands.
 */
function watchKeepers(m: Match, was: boolean[], out: { byHand: number; punts: number; groundFromKeeper: number; goalKickHeld: number }): void {
  const w = m.world;
  for (const g of [0, 11]) {
    const k = P(m, g);
    const began = k.kick.active && !was[g];
    was[g] = k.kick.active;
    if (!began) continue;
    if (k.keeper.holding && (k.kick.kind === 'pass' || k.kick.kind === 'through')) out.byHand++;
    else if (k.keeper.holding) out.punts++;
    else if (k.kick.kind === 'pass' || k.kick.kind === 'through') out.groundFromKeeper++;
  }
  const sp = m.setPiece;
  if (sp && sp.kind === 'goalKick' && w.ball.owner === sp.taker && P(m, sp.taker).keeper.holding) out.goalKickHeld++;
}

describe('the keeper never throws the ball out by hand', () => {
  it('in whole matches (computer against computer, and a person who touches nothing) no keeper passes from his hands, and goal kicks are placed', () => {
    const tally = { byHand: 0, punts: 0, groundFromKeeper: 0, goalKickHeld: 0 };
    let goalKicks = 0;
    for (const [seed, human] of [
      [11, false],
      [12, false],
      [13, true],
      [14, true],
    ] as const) {
      const m = new Match(HOME_TEST, AWAY_TEST, { seed, halfMinutes: 3, kickoffTeam: 0, ...(human ? { humans: [{ team: 0 }] } : {}) });
      const was: boolean[] = [];
      while (!m.finished) {
        m.step([], human ? [NO_INPUT] : []);
        watchKeepers(m, was, tally);
      }
      goalKicks += m.setPieceLog.filter((sp) => sp.kind === 'goalKick' && sp.outcome === 'taken').length;
    }
    expect(tally.byHand).toBe(0);
    expect(tally.goalKickHeld).toBe(0);
    // (not an empty check: the keepers played the ball out many times, goal kicks among them; a catch in open play is rarer, and both ways
    // out of the hands are proved on their own in the scenes below)
    expect(goalKicks).toBeGreaterThan(3);
    expect(tally.groundFromKeeper + tally.punts).toBeGreaterThan(goalKicks - 1);
  }, 300_000);

  /**
   * The computer's keeper (home, 0) catches a ball at chest height; his side is in a build-up shape. `pressure`: the away side presses high,
   * men 6 to 12 m from him and on his defenders; otherwise it is far up the pitch.
   */
  function computerKeeper(seed: number, pressure: boolean) {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed, kickoffTeam: 1, difficulty: 'normal' });
    const w = m.world;
    playKickoff(m);
    const home: Array<[number, number, number]> = [[1, -36, 22], [2, -40, 9], [3, -40, -9], [4, -36, -22], [5, -20, 25], [6, -22, 8], [7, -22, -8], [8, -20, -25], [9, -5, 6], [10, -5, -6]];
    for (const [i, x, y] of home) w.placePlayer(i, x, y, 0);
    for (let i = 12; i < 22; i++) {
      if (pressure) w.placePlayer(i, -38 + ((i * 7) % 12), -20 + (i - 12) * 4.5, Math.PI);
      else w.placePlayer(i, 5 + (i % 3) * 8, -25 + (i - 12) * 5, Math.PI);
    }
    w.placePlayer(0, -48, 0, 0);
    w.placeBall(-43, 0);
    w.ball.z = 1.2;
    w.ball.vx = -7;
    w.ball.vz = 1.5;
    let caught = -1;
    for (let s = 0; s < 600; s++) {
      m.step();
      const k = P(m, 0);
      if (caught < 0 && w.ball.owner === 0 && k.keeper.holding) caught = m.steps;
      if (caught >= 0 && w.lastKick.step === w.steps - 1 && w.lastKick.player === 0) return { kind: w.lastKick.kind, putDowns: m.keeperPutDowns, seconds: (m.steps - caught) * SIM.dt, to: m.brains!.teams[0].pass?.to ?? -1 };
    }
    return null;
  }

  it('the computer keeper chooses the same way: short along the ground to a free defender when nobody presses, long out of his hands under pressure', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const free = computerKeeper(seed, false)!;
      expect(free).not.toBeNull();
      expect(free.kind).toBe('pass');
      expect(free.putDowns).toBe(1);
      expect(free.to).toBeGreaterThan(0);
      const pressed = computerKeeper(seed, true)!;
      expect(pressed).not.toBeNull();
      expect(pressed.kind).toBe('long');
      expect(pressed.putDowns).toBe(0);
      expect(pressed.seconds).toBeLessThan(RESTART_KEEPER_HOLD);
    }
  }, 120_000);

  /** Home keeper (0) with the ball in his hands at (-48, 0); the home side's 6 free at (-30, 12), everybody else far off. */
  function keeperHolds(seed = 21): Match {
    const m = oneHuman(seed, true, 1);
    playKickoff(m, NO_INPUT);
    const w = m.world;
    for (let i = 11; i < 22; i++) if (i !== 11) w.placePlayer(i, 30, -30 + (i - 11) * 5, Math.PI);
    for (const i of [1, 2, 3, 4, 5, 7, 8, 9, 10]) w.placePlayer(i, -2, -30 + i * 6, 0);
    w.placePlayer(6, -30, 12, 0);
    w.placePlayer(0, -48, 0, 0);
    // a ball at chest height into his hands (a slow roll at his feet bounces off them: the hands do not reach the ground standing)
    w.placeBall(-43, 0);
    w.ball.z = 1.2;
    w.ball.vx = -7;
    w.ball.vz = 1.5;
    // (the person moves the stick a little meanwhile, so he is not idle: the idle keeper is the last test's)
    for (let s = 0; s < 60 && !(w.ball.owner === 0 && P(m, 0).keeper.holding); s++) m.step([], [stick(0, 0.3)]);
    expect(w.ball.owner).toBe(0);
    expect(P(m, 0).keeper.holding).toBe(true);
    // a moment for the buttons to mean attack (they turn a tenth of a second after his side has the ball: src/sim/mode.ts)
    for (let s = 0; s < 12; s++) m.step([], [stick(0, 0.3)]);
    expect(P(m, 0).keeper.holding).toBe(true);
    return m;
  }

  it('a person controls his keeper with the ball in his hands; Pass puts it down and plays it along the ground to the man the stick points at', () => {
    const m = keeperHolds();
    const w = m.world;
    m.step([], [NO_INPUT]);
    expect(m.controlled(0)).toBe(0);
    const to6 = Math.atan2(12 - P(m, 0).y, -30 - P(m, 0).x);
    let strike = -1;
    for (let s = 0; s < 120 && strike < 0; s++) {
      const press = s < 10;
      m.step([], [stick(Math.cos(to6), Math.sin(to6), { pass: press })]);
      if (press && s > 0) expect(P(m, 0).keeper.holding).toBe(false); // down at his feet from the moment he presses
      if (w.lastKick.step >= 0 && w.lastKick.player === 0) strike = w.lastKick.step;
    }
    expect(strike).toBeGreaterThan(0);
    expect(w.lastKick.kind).toBe('pass');
    expect(w.lastKick.z).toBeLessThan(0.3); // off the ground, from his foot
    m.step([], [NO_INPUT]);
    expect(m.controlled(0)).toBe(6); // control on the receiver at the strike
  });

  it('a person’s Long is a kick out of the hands; a person who touches nothing has his keeper play it out well inside 8 seconds', () => {
    let m = keeperHolds(22);
    const w = m.world;
    let kicked = false;
    for (let s = 0; s < 120 && !kicked; s++) {
      m.step([], [stick(1, 0, { long: s < 25 })]);
      if (s < 25) expect(P(m, 0).keeper.holding || w.ball.owner !== 0).toBe(true);
      kicked = w.lastKick.step >= 0 && w.lastKick.player === 0;
    }
    expect(kicked).toBe(true);
    expect(w.lastKick.kind).toBe('long');

    m = keeperHolds(23);
    const start = m.steps;
    let out = -1;
    for (let s = 0; s < 8 / SIM.dt && out < 0; s++) {
      m.step([], [NO_INPUT]);
      if (m.world.ball.owner !== 0) out = m.steps;
    }
    expect(out).toBeGreaterThan(0);
    expect((out - start) * SIM.dt).toBeLessThan(RESTART_KEEPER_HOLD);
    expect(m.setPieceLog.some((sp) => sp.cause === 'keeperHold')).toBe(false);
  });
});
const RESTART_KEEPER_HOLD = 8;

// ---------------------------------------------------------------------------------------------------------------- 4. the kick-off

/** Runs a full-game match until the first goal and then on to the kick-off's whistle; returns what was seen on the way. */
function toWhistleAfterGoal(seed: number) {
  const m = new Match(HOME_TEST, AWAY_TEST, { seed, halfMinutes: 3, kickoffTeam: 0 });
  const w = m.world;
  while (!m.finished && m.lastEvents.goal < 0) m.step();
  if (m.finished) return null;
  const goalStep = m.steps;
  let prev = w.players.map((p) => ({ x: p.x, y: p.y }));
  let worstShare = 0; // the fastest any man moved in one step, as a share of his own top (sprint) speed
  let placedBeforeWhistle = 0;
  for (;;) {
    m.step();
    if (m.finished || m.lastEvents.restart === 'kickoff') break;
    for (let i = 0; i < 22; i++) {
      const p = P(m, i);
      const v = Math.hypot(p.x - prev[i]!.x, p.y - prev[i]!.y) / SIM.dt;
      worstShare = Math.max(worstShare, v / w.bodyOf(p).top);
      if (v > 20) placedBeforeWhistle++;
    }
    prev = w.players.map((p) => ({ x: p.x, y: p.y }));
  }
  return { m, goalStep, worstShare, placedBeforeWhistle, prev };
}

describe('a real kick-off', () => {
  it('after a goal nobody is put anywhere: everybody walks or runs back, never faster than his sprint, and all are legal at the whistle', () => {
    let seen = 0;
    for (const seed of [1, 4, 5, 6]) {
      const r = toWhistleAfterGoal(seed);
      if (!r) continue;
      seen++;
      const { m } = r;
      const w = m.world;
      const sp = m.kickoffSetup!;
      expect(sp.kickoff!.walk).toBe(true);
      expect(m.state).toBe('play'); // (a stoppage while they walked back, play from the whistle)
      expect(r.placedBeforeWhistle).toBe(0);
      expect(r.worstShare).toBeLessThanOrEqual(1.02); // (a body pushed in a crowd may gain a touch on its own top speed for a step)
      // the whistle came after the celebration, and nobody had moved at the whistle (the stand at the whistle is not a jump)
      expect(m.steps - r.goalStep).toBeGreaterThan(Math.round(SIM.ball.goalResetSeconds / SIM.dt));
      for (let i = 0; i < 22; i++) expect(Math.hypot(P(m, i).x - r.prev[i]!.x, P(m, i).y - r.prev[i]!.y)).toBeLessThan(KICKOFF.stillSpeed * SIM.dt * 3 + 0.05);
      // everybody in his own half, the opponents outside the circle, the taker on the ball and his partner at it
      for (let i = 0; i < 22; i++) {
        const p = P(m, i);
        const team = m.teamOf(i);
        expect(p.x * m.attackDir[team]!).toBeLessThanOrEqual(1e-6);
        if (team !== sp.team) expect(Math.hypot(p.x, p.y)).toBeGreaterThanOrEqual(KICKOFF.circle);
      }
      expect(w.ball.owner).toBe(sp.taker);
      expect(Math.hypot(w.ball.x, w.ball.y)).toBeLessThan(1);
      expect(Math.hypot(P(m, sp.kickoff!.partner).x, P(m, sp.kickoff!.partner).y)).toBeLessThan(5.5);
      // the computer plays it: to a teammate, nobody enters the circle or the other half until it is played
      let first = -1;
      for (let s = 0; s < 600 && m.kickoffSetup === sp; s++) {
        m.step();
        if (m.kickoffSetup === sp) {
          for (let i = 0; i < 22; i++) {
            const p = P(m, i);
            const team = m.teamOf(i);
            expect(p.x * m.attackDir[team]!).toBeLessThanOrEqual(0.05);
            if (team !== sp.team) expect(Math.hypot(p.x, p.y)).toBeGreaterThanOrEqual(KICKOFF.circle - 0.05);
          }
        }
        if (first < 0 && w.lastKick.step === w.steps - 1) first = w.lastKick.player;
      }
      expect(sp.outcome).toBe('taken');
      expect(first).toBe(sp.taker);
      expect(w.lastKick.kind).toBe('pass');
      expect(sp.kickoff!.receiver).toBeGreaterThanOrEqual(0);
      expect(m.teamOf(sp.kickoff!.receiver)).toBe(sp.team);
      // not forward into nobody: the ball goes sideways or back
      expect(w.ball.vx * m.attackDir[sp.team]!).toBeLessThan(3);
    }
    expect(seen).toBeGreaterThanOrEqual(3);
  }, 300_000);

  it('the start of the match and of the second half: the teams are in place, the whistle, and the taker plays the ball (he does not dribble off with it)', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 2, halfMinutes: 3, kickoffTeam: 1 });
    const w = m.world;
    expect(m.state).toBe('play');
    expect(m.setPiece).toBeNull();
    expect(m.kickoffSetup!.kind).toBe('kickoff');
    expect(m.kickoffSetup!.kickoff!.walk).toBe(false);
    const check = () => {
      const sp = m.kickoffSetup!;
      let moved = 0;
      for (let s = 0; s < 600 && m.kickoffSetup === sp; s++) {
        m.step();
        if (m.kickoffSetup === sp) moved = Math.max(moved, Math.hypot(w.ball.x, w.ball.y));
      }
      expect(sp.outcome).toBe('taken');
      expect(moved).toBeLessThan(1.2); // the ball stays on the spot, at the taker's feet, until he plays it
      expect(w.lastKick.player).toBe(sp.taker);
      expect(w.lastKick.kind).toBe('pass');
      expect(m.teamOf(sp.kickoff!.receiver)).toBe(sp.team);
    };
    check();
    while (!m.lastEvents.halfTime) m.step();
    expect(m.lastEvents.restart).toBe('kickoff');
    expect(m.kickoffSetup!.kind).toBe('kickoff');
    check();
  }, 120_000);

  it('a person kicks off when he presses: until then the taker stands over the ball (no computer kick for him); then his pass goes to the partner and control with it', () => {
    const m = oneHuman(9, true, 0);
    const w = m.world;
    const sp = m.kickoffSetup!;
    expect(m.controlled(0)).toBe(sp.taker);
    for (let s = 0; s < 300; s++) m.step([], [NO_INPUT]);
    expect(m.kickoffSetup).toBe(sp);
    expect(w.lastKick.step).toBe(-1);
    expect(w.ball.owner).toBe(sp.taker);
    // his partner is beside him and he faces him: Pass with the stick at rest is the pass to him
    for (let s = 0; s < 120 && m.kickoffSetup === sp; s++) m.step([], [stick(0, 0, { pass: s < 6 })]);
    expect(sp.outcome).toBe('taken');
    m.step([], [NO_INPUT]);
    expect(m.controlled(0)).toBe(sp.kickoff!.partner);
  });
});
