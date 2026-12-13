import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { KeyboardController } from '../src/input/keyboard';
import { ASSIST, assistKick, pickReceiver } from '../src/sim/ai/assist';
import { HOLD_STEPS, launchSpeeds, longLanding, passSpeedAfter } from '../src/sim/ai/kickmath';
import { SIM } from '../src/sim/config';
import { CONTROL } from '../src/sim/human';
import { inputFromPad } from '../src/sim/input';
import { Match } from '../src/sim/match';
import { Rng } from '../src/sim/rng';
import { NO_INPUT, type SimInput } from '../src/sim/world';

/**
 * Milestone 3, step 6: a person plays one side. Everything here is the simulation alone: scripted input as the keyboard would
 * send it (stick values and button presses and releases over steps) into `Match.step`'s second argument, at Easy, with fixed
 * seeds. Player index = team * 11 + slot (slot 0 the keeper; at kick-off the taker is slot 9 and his partner slot 10).
 */

/**
 * A person at the keyboard: the project's own KeyboardController fed key events, read the way the host page reads it (a pad
 * state, then `inputFromPad`). `hold('KeyD', 'KeyJ')` is the set of keys down on this step; keys not named are let go.
 * W A S D move (the diagonal is normalised, so there are eight directions), Shift sprints, J pass, K shoot, U through, I long.
 */
class Keys {
  private readonly kb = new KeyboardController();
  private readonly target = new EventTarget();
  private readonly held = new Set<string>();
  constructor() {
    this.kb.attach(this.target as unknown as Window);
  }
  hold(...codes: string[]): SimInput {
    const want = new Set(codes);
    for (const c of [...this.held]) {
      if (!want.has(c)) {
        this.target.dispatchEvent(Object.assign(new Event('keyup'), { code: c }));
        this.held.delete(c);
      }
    }
    for (const c of want) {
      if (!this.held.has(c)) {
        this.target.dispatchEvent(Object.assign(new Event('keydown'), { code: c, repeat: false }));
        this.held.add(c);
      }
    }
    return inputFromPad(this.kb.read(0));
  }
}

const stick = (x: number, y: number, extra: Partial<SimInput> = {}): SimInput => ({ ...NO_INPUT, x, y, ...extra });
const dist = (m: Match, a: number, x: number, y: number) => Math.hypot((m.world.players[a] as { x: number }).x - x, (m.world.players[a] as { y: number }).y - y);
const pos = (m: Match, i: number) => m.world.players[i] as NonNullable<Match['world']['players'][number]>;

/** A match at Easy with one human on the home team. `brains: false` makes everybody else stand still (for the placed set-ups). */
function oneHuman(seed: number, brains = true): Match {
  return new Match(HOME_TEST, AWAY_TEST, { seed, kickoffTeam: 0, difficulty: 'easy', brains, humans: [{ team: 0 }] });
}

// ---------------------------------------------------------------------------------------------------------------- the pass

describe('a person passes and control follows the ball', () => {
  // Round 7 (docs/plans/m7-gameplay.md B.2): control moves to the receiver as the ball is struck, not when he gets it (Zaid: "on a long ball
  // too, it switches to the nearest player"). Until 2026-12-13 this test held control on the passer until the receiver had the ball.
  it('from kick-off: the taker passes, the assisted pass arrives, and control moves to the receiver as the ball is struck', () => {
    const m = oneHuman(7);
    expect(m.controlled(0)).toBe(9); // the kick-off taker: the outfield player nearest the ball
    const receiver = 10; // his partner, down the screen from him; the stick points that way, a little off
    const keys = new Keys();
    let received = -1;
    let strike = -1;
    for (let s = 0; s < 300; s++) {
      // keys: S held (the stick points down the screen; the partner is about 20 degrees round from that), J down from step 5 for 7 steps
      const pressed = s >= 5 && s < 12;
      m.step([], [pressed ? keys.hold('KeyS', 'KeyJ') : keys.hold('KeyS')]);
      if (strike < 0 && m.world.lastKick.player === 9) strike = m.world.lastKick.step;
      if (received < 0 && m.world.ball.owner === receiver) received = s;
      // control stays on the passer until the ball leaves his foot, and is on the receiver from the next step on
      if (strike < 0) expect(m.controlled(0)).toBe(9);
      else if (m.steps - 1 > strike) expect(m.controlled(0)).toBe(receiver);
      if (received >= 0 && s > received + 2) break;
    }
    expect(strike).toBeGreaterThan(12);
    expect(received).toBeGreaterThan(12);
    expect(received).toBeLessThan(240);
    expect(m.control!.assistedToMate).toBe(1);
    expect(m.controlled(0)).toBe(receiver);
    const sw = m.control!.switches.filter((x) => x.reason === 'receive');
    expect(sw).toHaveLength(1);
    expect(sw[0]).toMatchObject({ human: 0, from: 9, to: receiver });
    expect(sw[0]!.step - strike).toBeLessThanOrEqual(1);
  });

  it('the assist pulls a pass that is 15 degrees off line onto the teammate; without it the ball goes past him', () => {
    // a stationary teammate (nobody else moves) 16 m away; the stick points 15 degrees off him. The ball must come within 0.9 m to be his.
    const run = (seed: number, assist: boolean): boolean => {
      const m = oneHuman(seed, false);
      m.control!.assist = assist;
      const me = m.controlled(0);
      m.world.placePlayer(me, -10, 0, 0);
      m.world.placeBall(-9.6, 0);
      m.world.placePlayer(7, -10 + 12.3, 10.3, 0); // 16 m away, 40 degrees up from the x axis
      m.control!.refocus(m);
      const a = (25 * Math.PI) / 180;
      for (let s = 0; s < 300; s++) {
        m.step([], [stick(Math.cos(a), Math.sin(a), { pass: s < 12 })]);
        if (m.world.ball.owner === 7) return true;
      }
      return false;
    };
    let withAssist = 0;
    let without = 0;
    for (let seed = 1; seed <= 20; seed++) {
      if (run(seed, true)) withAssist++;
      if (run(seed, false)) without++;
    }
    expect(without).toBe(0);
    expect(withAssist).toBeGreaterThanOrEqual(12); // a stationary receiver with the passer's own error (rating 60): about three in four arrive
  });

  it('the computer receiver of a human pass is told about it: he runs onto the ball', () => {
    const m = oneHuman(7);
    const keys = new Keys();
    for (let s = 0; s < 14; s++) m.step([], [s >= 5 && s < 12 ? keys.hold('KeyS', 'KeyJ') : keys.hold('KeyS')]);
    const rec = m.brains!.teams[0].pass;
    expect(rec).not.toBeNull();
    expect(rec).toMatchObject({ from: 9, to: 10 });
  });
});

// ---------------------------------------------------------------------------------------------------------------- the maths of the assist

describe('the pass assist: who gets it, with what power, and the error', () => {
  /** A placed set-up: team 0's player 9 at (-10, 0) facing +x, every other home outfield player parked well outside the cone. */
  function placed(): Match {
    const m = oneHuman(3, false);
    for (let slot = 1; slot < 11; slot++) m.world.placePlayer(slot, -40, -20 + slot * 3, Math.PI);
    m.world.placePlayer(9, -10, 0, 0);
    m.world.placeBall(-9.6, 0);
    m.control!.refocus(m);
    // a top passer and shooter, so the error is a degree or two and the maths can be read off
    pos(m, 9).ratings = { passing: 99, shooting: 99 };
    return m;
  }
  const angleOf = (a: { dx: number; dy: number }) => Math.atan2(a.dy, a.dx);

  it('picks the teammate best lined up inside the cone; of two equally lined up the nearer; nobody in the cone: the stick', () => {
    const m = placed();
    m.world.placePlayer(7, 0, 0, 0); // 10 m dead ahead
    m.world.placePlayer(8, 20, 0, 0); // 30 m dead ahead
    expect(pickReceiver(m, 9, 0)).toBe(7);
    m.world.placePlayer(7, -10, 20, 0); // now one at 90 degrees: outside the 50 degree cone
    expect(pickReceiver(m, 9, 0)).toBe(8);
    expect(pickReceiver(m, 9, Math.PI / 2)).toBe(7); // and with the stick up the screen, he is the one
    m.world.placePlayer(8, 20, 30, 0); // 30 m away, 45 degrees off: still in the cone for the stick at 0 degrees ...
    expect(pickReceiver(m, 9, 0)).toBe(8);
    m.world.placePlayer(8, 20, 40, 0); // ... but not at 53 degrees
    expect(pickReceiver(m, 9, 0)).toBe(-1);
    const a = assistKick(m, 9, 'pass', 1, 0, 0.5, new Rng(1));
    expect(a.receiver).toBe(-1);
    expect(a.power).toBe(0.5);
    expect(Math.abs(angleOf(a))).toBeLessThan((4 * Math.PI) / 180); // the stick's direction, with the error
    // the keeper is never chosen, however well lined up
    m.world.placePlayer(0, 0, 0, 0);
    m.world.placePlayer(8, 20, 40, 0);
    expect(pickReceiver(m, 9, 0)).toBe(-1);
  });

  it('with the stick at rest the cone is round the way he faces', () => {
    const m = placed();
    pos(m, 9).heading = Math.PI / 2;
    m.world.placePlayer(7, -10, 12, 0);
    const a = assistKick(m, 9, 'pass', 0, 0, 0.4, new Rng(1));
    expect(a.receiver).toBe(7);
  });

  it('keeps the person’s power while the ball arrives at 4 to 18 m/s, and moves it to the edge outside that', () => {
    const arrive = (m: Match, a: ReturnType<typeof assistKick>, kind: 'pass' | 'through') => {
      const o = pos(m, 9);
      const d = Math.hypot(a.ax - o.x, a.ay - o.y);
      return passSpeedAfter(launchSpeeds(kind, a.power).h, d);
    };
    // inside the band: exactly the power he gave
    let m = placed();
    m.world.placePlayer(7, 6, 0, 0); // 16 m
    let a = assistKick(m, 9, 'pass', 1, 0, 0.5, new Rng(1));
    expect(a.receiver).toBe(7);
    expect(a.power).toBe(0.5);
    // a tap over 30 m would die long before: raised so that it arrives at the slowest speed of the band
    m = placed();
    m.world.placePlayer(7, 20, 0, 0);
    a = assistKick(m, 9, 'pass', 1, 0, 0, new Rng(1));
    expect(a.power).toBeGreaterThan(0.3);
    expect(arrive(m, a, 'pass')).toBeGreaterThan(ASSIST.minArrive - 0.6);
    expect(arrive(m, a, 'pass')).toBeLessThan(ASSIST.minArrive + 0.6);
    // full power over 5 m would arrive far too hard: lowered to the fastest speed of the band
    m = placed();
    m.world.placePlayer(7, -5, 0, 0);
    m.world.placePlayer(9, -10, 0, 0);
    m.world.placePlayer(7, -3, 0, 0);
    a = assistKick(m, 9, 'pass', 1, 0, 1, new Rng(1));
    expect(a.power).toBeLessThan(1);
    expect(arrive(m, a, 'pass')).toBeLessThan(ASSIST.maxArrive + 0.6);
    expect(arrive(m, a, 'pass')).toBeGreaterThan(ASSIST.maxArrive - 0.6);
  });

  it('leads a runner by the time the ball takes, and aims a through ball beyond him', () => {
    const m = placed();
    m.world.placePlayer(7, 6, 0, 0);
    pos(m, 7).speed = 5; // running along +x at 5 m/s
    const ahead = assistKick(m, 9, 'pass', 1, 0, 0.5, new Rng(1));
    expect(ahead.ax).toBeGreaterThan(6 + 5 * ahead.eta - 0.2);
    expect(ahead.ax).toBeLessThan(6 + 5 * ahead.eta + 0.2);
    expect(ahead.eta).toBeGreaterThan(0.5);
    const m2 = placed();
    m2.world.placePlayer(7, 6, 0, 0); // standing still
    const through = assistKick(m2, 9, 'through', 1, 0, 0.5, new Rng(1));
    expect(through.receiver).toBe(7);
    expect(through.ax).toBeCloseTo(6 + ASSIST.throughAhead, 6); // towards the goal he attacks, beyond where he stands
    expect(through.ay).toBeCloseTo(0, 6);
  });

  it('a lofted ball keeps a hold that lands near him, and takes the hold that lands on him when the person’s is wildly short', () => {
    const m = placed();
    m.world.placePlayer(7, 20, 10, 0); // about 36 m
    const wanted = Math.hypot(30, 10);
    const tap = assistKick(m, 9, 'long', Math.cos(0.3), Math.sin(0.3), 3 / HOLD_STEPS.long, new Rng(1)); // three steps: lands about 8 m away
    expect(tap.receiver).toBe(7);
    expect(tap.power).toBeGreaterThan(3 / HOLD_STEPS.long);
    const steps = Math.round(tap.power * HOLD_STEPS.long);
    expect(Math.abs(longLanding(steps).d - wanted)).toBeLessThan(0.3 * wanted);
    // a hold that already lands there is the person's own, untouched
    const keep = assistKick(m, 9, 'long', Math.cos(0.3), Math.sin(0.3), tap.power, new Rng(1));
    expect(keep.power).toBe(tap.power);
  });

  it('a shot goes where the stick points, power untouched, with an error that grows as the shooting rating falls', () => {
    const spread = (rating: number) => {
      const m = placed();
      pos(m, 9).ratings = { passing: 99, shooting: rating };
      m.world.placePlayer(9, 30, 0, 0);
      const rng = new Rng(11);
      let sum = 0;
      for (let i = 0; i < 300; i++) {
        const a = assistKick(m, 9, 'shoot', 1, 0.2, 0.7, rng);
        expect(a.receiver).toBe(-1);
        expect(a.power).toBe(0.7);
        sum += Math.abs(angleOf(a) - Math.atan2(0.2, 1));
      }
      return sum / 300;
    };
    const best = spread(99);
    const worst = spread(1);
    expect(best).toBeGreaterThan(0); // there is an error
    expect(worst).toBeGreaterThan(3 * best);
    expect(worst).toBeLessThan((30 * Math.PI) / 180); // and it is cut at 2.5 spreads
  });
});

// ---------------------------------------------------------------------------------------------------------------- dribble, shoot, score

/**
 * The scenario: a counter-attack from the first third, played on the keyboard (the keys a person would press, through the
 * project's own KeyboardController, so a browser test can send the very same keys). Home player 9 has the ball at (16, -10) and
 * his partner (10) stands at (27, 2.5) between the opposing midfield and defence; everybody else is in the kick-off shape, all
 * 20 others run by the computer at Easy. The person watches: he holds D and W (up and to the right, 45 degrees; the partner is
 * 47 degrees from him) and taps J for 12 steps; when control has moved to the partner he holds D (runs at goal) for 1.5 s, then
 * holds D and K (Shoot) for two-thirds of a second and lets go. One attempt is one fresh match, seed = attempt number. Measured:
 * seed 1 scores (attempt 1: control moves to the partner at step 85, the shot is from (31.1, 1.6)); 6 of seeds 1 to 20 score (1, 2, 5, 7, 12, 16).
 */
interface Attempt {
  seed: number;
  scored: boolean;
  /** The step control moved to the partner (-1: never), and where the shooter was when he started to shoot. */
  switchStep: number;
  shotFrom: { x: number; y: number } | null;
  shooter: number;
  kickKind: string;
  kickBy: number;
  snapshot: string;
}

function counterAttack(seed: number): Attempt {
  const m = oneHuman(seed);
  const keys = new Keys();
  const A = m.controlled(0);
  const B = 10;
  m.world.placePlayer(A, 16, -10, 0);
  m.world.placeBall(16.4, -10);
  m.world.placePlayer(B, 27, 2.5, 0);
  m.control!.refocus(m);
  m.step([], [NO_INPUT]);
  let phase: 'pass' | 'run' | 'shoot' = 'pass';
  let t0 = 1;
  const out: Attempt = { seed, scored: false, switchStep: -1, shotFrom: null, shooter: -1, kickKind: '', kickBy: -1, snapshot: '' };
  for (let s = 1; s < 900; s++) {
    let inp: SimInput = NO_INPUT;
    if (phase === 'pass') {
      inp = s - t0 < 12 ? keys.hold('KeyD', 'KeyW', 'KeyJ') : keys.hold('KeyD', 'KeyW');
      // (Round 7: control is on B from the strike, and he runs onto the ball by himself while the stick stays as it was; the run starts once he has it)
      if (m.controlled(0) === B && m.world.ball.owner === B) {
        phase = 'run';
        t0 = s;
        out.switchStep = s;
      }
    }
    if (phase === 'run') {
      inp = keys.hold('KeyD');
      if (s - t0 >= 90) {
        phase = 'shoot';
        t0 = s;
        const p = pos(m, m.controlled(0));
        out.shotFrom = { x: p.x, y: p.y };
        out.shooter = m.controlled(0);
      }
    }
    if (phase === 'shoot') inp = s - t0 < 40 ? keys.hold('KeyD', 'KeyK') : keys.hold('KeyD');
    const before = m.score[0];
    m.step([], [inp]);
    if (m.score[0] > before) {
      out.scored = true;
      out.kickKind = m.world.lastKick.kind;
      out.kickBy = m.world.lastKick.player;
      break;
    }
    if (phase === 'shoot' && s - t0 > 130) break;
    if (phase === 'pass' && s > 300) break;
  }
  out.snapshot = JSON.stringify(m.snapshot());
  return out;
}

describe('a person passes, dribbles at goal, shoots and scores', () => {
  const MAX_ATTEMPTS = 10;

  it('scores within a bounded number of attempts: pass, control moves to the receiver, run, shot, goal', () => {
    let attempts = 0;
    let won: Attempt | null = null;
    for (let seed = 1; seed <= MAX_ATTEMPTS && !won; seed++) {
      attempts++;
      const a = counterAttack(seed);
      if (a.scored) won = a;
    }
    expect(won).not.toBeNull();
    const w = won as Attempt;
    expect(attempts).toBeLessThanOrEqual(MAX_ATTEMPTS);
    // what happened in the scoring attempt: control had moved to the partner, he ran with the ball towards goal, shot with his own foot
    expect(w.switchStep).toBeGreaterThan(20);
    expect(w.shooter).toBe(10);
    expect(w.shotFrom!.x).toBeGreaterThan(27 + 3); // he ran at goal
    expect(w.kickKind).toBe('shoot');
    expect(w.kickBy).toBe(10);
  }, 60_000);

  it('it is a fair chance, not a rigged one: over 20 seeds some score and most do not', () => {
    let goals = 0;
    let passed = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const a = counterAttack(seed);
      if (a.scored) goals++;
      if (a.switchStep > 0) passed++;
    }
    expect(passed).toBeGreaterThanOrEqual(18); // the assisted pass nearly always finds him
    expect(goals).toBeGreaterThanOrEqual(3);
    expect(goals).toBeLessThanOrEqual(12);
  }, 120_000);

  it('the same seed and the same inputs give the same attempt', () => {
    const a = counterAttack(2);
    const b = counterAttack(2);
    expect(b).toEqual(a);
  }, 60_000);
});

// ---------------------------------------------------------------------------------------------------------------- defending

describe('control when the other team has the ball', () => {
  /** The opposing striker (index 20) holds the ball at (-25, 15) in the home half; the home players stand where the kick-off put them. */
  function defending(seed = 3): Match {
    const m = oneHuman(seed, false);
    m.world.placePlayer(20, -25, 15, Math.PI);
    m.world.placeBall(-25.4, 15);
    m.step([], [NO_INPUT]);
    expect(m.world.ball.owner).toBe(20);
    return m;
  }
  const outfield = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const nearestTo = (m: Match, x: number, y: number, except = -1) =>
    outfield.filter((i) => i !== except).sort((a, b) => dist(m, a, x, y) - dist(m, b, x, y) || a - b)[0]!;

  it('moves to the teammate best placed to win the ball, once, and stays there', () => {
    const m = defending();
    expect(m.controlled(0)).toBe(9); // he was the kick-off taker, 28 m from the ball
    for (let s = 0; s < 600; s++) m.step([], [NO_INPUT]);
    const best = nearestTo(m, -25, 15);
    expect(best).toBe(6); // the central midfielder 8 m from him
    expect(m.controlled(0)).toBe(best);
    const defend = m.control!.switches.filter((x) => x.reason === 'defend');
    expect(defend).toHaveLength(1); // one switch, no flicker
    expect(defend[0]!.step).toBeGreaterThanOrEqual(CONTROL.cooldownSteps);
  });

  it('does not switch for a teammate who is less than the margin nearer, and does for one who is more', () => {
    const m = defending();
    for (let s = 0; s < 120; s++) m.step([], [NO_INPUT]);
    expect(m.controlled(0)).toBe(6); // 8.06 m from the ball
    m.world.placePlayer(7, -25, 9, 0); // 6 m from him: 2 m nearer than the one he controls
    for (let s = 0; s < 300; s++) m.step([], [NO_INPUT]);
    expect(m.controlled(0)).toBe(6);
    m.world.placePlayer(7, -25, 11, 0); // 4 m: 4 m nearer
    for (let s = 0; s < 40; s++) m.step([], [NO_INPUT]);
    expect(m.controlled(0)).toBe(7);
  });

  it('never switches while the controlled player is winding up a kick', () => {
    const m = defending();
    for (let s = 0; s < 120; s++) m.step([], [NO_INPUT]);
    expect(m.controlled(0)).toBe(6);
    m.world.placePlayer(7, -25, 11, 0); // clearly the best placed now
    const p = pos(m, 6);
    p.kick.active = true; // a kick waiting for contact (the world clears this on its first step: the ball is not his)
    const before = m.control!.switches.length;
    m.step([], [NO_INPUT]);
    expect(m.control!.switches.length).toBe(before);
    expect(m.controlled(0)).toBe(6);
    m.step([], [NO_INPUT]);
    expect(m.controlled(0)).toBe(7); // the wind-up is over: control goes to the best placed

    // the same with a kick button held (a charge in progress) instead of a waiting kick
    m.world.placePlayer(5, -40, -20, 0);
    m.world.placePlayer(6, -40, -25, 0);
    m.world.placePlayer(7, -25, 5, 0); // 10 m from the ball
    m.world.placePlayer(8, -25, 21, 0); // 6 m: the best placed now
    for (let s = 0; s < 200; s++) m.step([], [NO_INPUT]);
    expect(m.controlled(0)).toBe(8);
    m.world.placePlayer(4, -24.5, 15, 0); // 0.5 m from the ball: more than 3 m nearer than 8
    pos(m, 8).hold.shoot = 0.3;
    const n = m.control!.switches.length;
    m.step([], [NO_INPUT]);
    expect(m.control!.switches.length).toBe(n);
    expect(m.controlled(0)).toBe(8);
    m.step([], [NO_INPUT]);
    expect(m.controlled(0)).toBe(4);
  });

  // step 1 of Milestone 4: switch player moved to button 3 (PRD section 6); Pass is Press now
  it('Through while the other team has the ball switches to the best placed teammate other than the one he has; the press is used up', () => {
    const m = defending();
    for (let s = 0; s < 120; s++) m.step([], [NO_INPUT]);
    expect(m.controlled(0)).toBe(6);
    const second = nearestTo(m, -25, 15, 6);
    m.step([], [stick(0, 0, { through: true })]);
    expect(m.controlled(0)).toBe(second);
    const sw = m.control!.switches[m.control!.switches.length - 1]!;
    expect(sw).toMatchObject({ reason: 'manual', from: 6, to: second });
    // held down on, it does nothing more: no second switch, no kick
    for (let s = 0; s < 30; s++) m.step([], [stick(0, 0, { through: true })]);
    expect(m.controlled(0)).toBe(second);
    expect(m.world.lastKick.step).toBe(-1);
    // and the automatic switch stays off for two seconds, so the player he chose is not taken away again at once
    for (let s = 0; s < CONTROL.manualLockSteps - 40; s++) m.step([], [NO_INPUT]);
    expect(m.controlled(0)).toBe(second);
    // pressing again goes on to the next one
    m.step([], [NO_INPUT]);
    m.step([], [stick(0, 0, { through: true })]);
    expect(m.controlled(0)).not.toBe(second);
    expect(m.control!.switches.filter((x) => x.reason === 'manual')).toHaveLength(2);
  });

  it('Through does the same (the PRD puts "switch player" on the through button when defending)', () => {
    const m = defending();
    for (let s = 0; s < 120; s++) m.step([], [NO_INPUT]);
    const second = nearestTo(m, -25, 15, m.controlled(0));
    m.step([], [stick(0, 0, { through: true })]);
    expect(m.controlled(0)).toBe(second);
    expect(m.control!.switches[m.control!.switches.length - 1]).toMatchObject({ reason: 'manual', to: second });
  });

  it('Pass with his own team on the ball is a pass, not a switch', () => {
    const m = oneHuman(7);
    const keys = new Keys();
    for (let s = 0; s < 20; s++) m.step([], [s >= 5 && s < 12 ? keys.hold('KeyS', 'KeyJ') : keys.hold('KeyS')]);
    expect(m.control!.switches.some((x) => x.reason === 'manual')).toBe(false);
    expect(m.control!.assisted).toBe(1);
  });

  it('a loose ball: control goes to the teammate nearest where it is heading; but not while his own side\u2019s ball is still flying', () => {
    const loose = (lastTouch: number, vx: number): Match => {
      const m = oneHuman(4, false);
      m.world.placePlayer(20, -19, 0.5, Math.PI);
      m.world.placeBall(-20, 0);
      m.world.ball.vx = vx;
      m.world.ball.lastTouch = lastTouch;
      m.world.players.forEach((p) => (p.lockout = 5)); // nobody can pick it up: this is only about who is controlled
      return m;
    };
    // last touched by the other side: up for grabs, the nearest teammate (a midfielder, 8 m off) takes over
    let m = loose(20, -4);
    for (let s = 0; s < 40; s++) m.step([], [NO_INPUT]);
    expect(m.controlled(0)).not.toBe(9);
    expect(pos(m, m.controlled(0)).team).toBe(0);
    // last touched by his own side and still rolling fast (a pass or a shot of his): control stays where it is
    m = loose(9, -10);
    for (let s = 0; s < 40; s++) m.step([], [NO_INPUT]);
    expect(m.controlled(0)).toBe(9);
    // the same ball, once it has nearly stopped, is up for grabs
    m.world.ball.vx = 0;
    for (let s = 0; s < 40; s++) m.step([], [NO_INPUT]);
    expect(m.controlled(0)).not.toBe(9);
  });
});

// ---------------------------------------------------------------------------------------------------------------- two humans

/** Round 7: the home side's kick-off is a set-up its person plays: a tap of Pass with the stick at rest sends it to the partner beside him. */
function playKickoffAway(m: Match): void {
  for (let s = 0; s < 120 && m.kickoffSetup; s++) m.step([], [stick(0, 0, { pass: s < 6 }), NO_INPUT]);
  for (let s = 0; s < 120 && m.world.ball.owner < 0; s++) m.step([], [NO_INPUT, NO_INPUT]);
}

describe('two humans on opposite teams', () => {
  const twoHumans = (seed = 5) => new Match(HOME_TEST, AWAY_TEST, { seed, kickoffTeam: 0, difficulty: 'easy', brains: true, humans: [{ team: 0 }, { team: 1 }] });

  it('each controls one player of his own team, and the two are different', () => {
    const m = twoHumans();
    const a = m.controlled(0);
    const b = m.controlled(1);
    expect(a).toBeGreaterThanOrEqual(1);
    expect(a).toBeLessThan(11);
    expect(b).toBeGreaterThanOrEqual(12);
    expect(b).toBeLessThan(22);
    expect(a).not.toBe(b);
  });

  it('each stick drives only his own player', () => {
    // (all inside the first half second, before the automatic switching can move either human to another player)
    const m = twoHumans();
    playKickoffAway(m);
    const a = m.controlled(0);
    const b = m.controlled(1);
    const a0 = { x: pos(m, a).x, y: pos(m, a).y };
    const b0 = { x: pos(m, b).x, y: pos(m, b).y };
    // first only the home human moves; the other's player stands still: he is nobody's but his
    for (let s = 0; s < 14; s++) m.step([], [stick(0, 1, { sprint: 1 }), NO_INPUT]);
    expect(pos(m, a).y).toBeGreaterThan(a0.y + 0.05);
    expect(Math.hypot(pos(m, b).x - b0.x, pos(m, b).y - b0.y)).toBeLessThan(0.3);
    // then the away human moves down the screen, the home one lets go
    const a1 = { x: pos(m, a).x, y: pos(m, a).y };
    for (let s = 0; s < 14; s++) m.step([], [NO_INPUT, stick(0, -1, { sprint: 1 })]);
    expect(pos(m, b).y).toBeLessThan(b0.y - 0.05);
    expect(Math.abs(pos(m, a).y - a1.y)).toBeLessThan(0.8); // (he slows to a stop: he is not driven any more)
    expect(m.controlled(0)).toBe(a);
    expect(m.controlled(1)).toBe(b);
  });

  it('each has his own control switching: the away human’s Through switches his player, the home human’s stays', () => {
    const m = twoHumans();
    // the home side kicked off: for the away human the other team has the ball, so Pass is a switch
    playKickoffAway(m); // (Round 7: the kick-off is played first; the home side's receiver has the ball)
    expect(m.world.ball.owner).toBe(10);
    const a = m.controlled(0);
    const b = m.controlled(1);
    // step 1 of Milestone 4: switch player moved to button 3 (PRD section 6)
    m.step([], [NO_INPUT, stick(0, 0, { through: true })]);
    expect(m.controlled(0)).toBe(a);
    expect(m.controlled(1)).not.toBe(b);
    expect(pos(m, m.controlled(1)).team).toBe(1);
    expect(m.control!.switches.filter((x) => x.human === 1 && x.reason === 'manual')).toHaveLength(1);
  });

  it('the same seed and the same inputs give the same match, step for step; a different seed does not', () => {
    const play = (seed: number): string[] => {
      const m = twoHumans(seed);
      const script = new Rng(99);
      const pads = [new Keys(), new Keys()];
      const down = [new Set<string>(), new Set<string>()];
      const CODES = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyJ', 'KeyK', 'KeyU', 'KeyI', 'ShiftLeft'];
      const log: string[] = [];
      for (let s = 0; s < 1500; s++) {
        // two keyboards: now and then a key goes down or up
        for (let h = 0; h < 2; h++) {
          if (script.chance(0.04)) {
            const c = CODES[script.int(CODES.length)] as string;
            if (down[h]!.has(c)) down[h]!.delete(c);
            else down[h]!.add(c);
          }
        }
        m.step([], [pads[0]!.hold(...down[0]!), pads[1]!.hold(...down[1]!)]);
        if (s % 150 === 0) log.push(JSON.stringify(m.snapshot()));
      }
      log.push(JSON.stringify(m.snapshot()), JSON.stringify(m.control!.switches), `${m.control!.assisted}`);
      return log;
    };
    const first = play(21);
    expect(play(21)).toEqual(first);
    expect(play(22)).not.toEqual(first);
    expect(Number(first[first.length - 1])).toBeGreaterThan(0); // the script did let go of kick buttons with the ball at somebody's feet
  }, 60_000);
});

// ---------------------------------------------------------------------------------------------------------------- nobody playing

describe('a match with no humans is as before', () => {
  it('has no control, and its snapshot says nobody is controlled', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 1 });
    expect(m.control).toBeNull();
    expect(m.controlled(0)).toBe(-1);
    for (let s = 0; s < 120; s++) m.step();
    expect(m.snapshot().controlled).toEqual([]);
  });

  it('a human with no input stands still while the computer plays on', () => {
    // (Round 7: the other side kicks off, so the computer plays at once: a person's own kick-off waits for him)
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 2, kickoffTeam: 1, difficulty: 'easy', humans: [{ team: 0 }] });
    const me = m.controlled(0);
    const p0 = { x: pos(m, me).x, y: pos(m, me).y };
    const n = Math.round(2.5 / SIM.dt);
    for (let s = 0; s < n; s++) m.step([], [NO_INPUT]);
    // (his man, doing nothing: he has not moved)
    expect(Math.hypot(pos(m, me).x - p0.x, pos(m, me).y - p0.y)).toBeLessThan(0.3);
    // but the others have: the computer is running his team-mates
    expect(Math.hypot(pos(m, 8).x - -20, pos(m, 8).y - -26)).toBeGreaterThan(0.2);
  });
});

void dist;
