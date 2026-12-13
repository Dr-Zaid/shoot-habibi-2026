import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { KeyboardController } from '../src/input/keyboard';
import { BACK_PX, LINGER_MS, SLIDE_PX, ShotGesture } from '../src/input/shotgesture';
import { BTN, decodeState, encodeState, shotStyleBits, shotStyleOf, type PadState } from '../src/net/protocol';
import { buildCtx, evaluateOptions } from '../src/sim/ai/ball';
import { oneOnOne } from '../src/sim/ai/keeper';
import { HOLD_STEPS, planChip } from '../src/sim/ai/kickmath';
import { SHOT_STYLE } from '../src/sim/ai/shotstyle';
import { SIM } from '../src/sim/config';
import { inputFromPad } from '../src/sim/input';
import { Match } from '../src/sim/match';
import { Rng } from '../src/sim/rng';
import { NO_INPUT, type Player, type SimInput } from '../src/sim/world';

/**
 * Round 7, section F: the finesse shot and the chip. Everything runs in the real simulation (a Match with the person's assist and its
 * error model, the world's ball physics, a keeper's body), with fixed seeds. Team 0 attacks +x (the goal line at x = 52.5) in the first
 * half; player index = team * 11 + slot, slot 0 the keeper.
 */

const GOAL_X = SIM.pitch.length / 2;
const BAR = SIM.goal.height;
const pos = (m: Match, i: number) => m.world.players[i] as Player;

/** A match with one person on the home team, everybody else standing (brains off) unless `brains`. */
function oneHuman(seed: number, brains = false): Match {
  return new Match(HOME_TEST, AWAY_TEST, { seed, kickoffTeam: 0, difficulty: 'normal', brains, humans: [{ team: 0 }] });
}

/** Everybody but the shooter (home 9) and, if `keeper`, the away keeper parked far away, so nothing but the keeper is in the way. */
function clearPitch(m: Match, keeper: boolean): void {
  for (let i = 0; i < 22; i++) {
    if (i === 9 || (keeper && i === 11)) continue;
    m.world.placePlayer(i, -45, -30 + i * 2.5, Math.PI);
  }
}

/** A packet as the phone sends it, through the bytes and back, into what the simulation reads. */
function fromWire(stickX: number, stickY: number, buttons: number): SimInput {
  const s: PadState = { seq: 1, stickX: Math.round(stickX * 127), stickY: Math.round(stickY * 127), buttons, tilt: 0, rawTilt: 0, clock: 0 };
  return inputFromPad(decodeState(encodeState(s)) as PadState);
}

interface ShotResult {
  /** Where the ball crossed the goal line (y, z), or null if it did not get there within 4 s. */
  cross: { y: number; z: number } | null;
  /** The most the ball's path bent away from its launch line (m), measured up to the goal line. */
  bend: number;
  style: string;
  goal: boolean;
}

/**
 * The person's man (home 9) at (x, y) facing goal with the ball; he holds Shoot `holdSteps` steps with the stick at (tx, ty) and the shot
 * bits `bits` (through the 8-byte packet), then lets go with every bit up (the world remembers the style of the held steps).
 */
function personShot(seed: number, x: number, y: number, tx: number, ty: number, holdSteps: number, bits: number, keeper: { x: number; y: number } | null, brains = false): ShotResult {
  const m = oneHuman(seed, brains);
  clearPitch(m, keeper !== null);
  if (keeper) m.world.placePlayer(11, keeper.x, keeper.y, Math.PI);
  m.world.placePlayer(9, x, y, Math.atan2(ty - y, tx - x));
  m.world.placeBall(x + 0.4 * Math.cos(Math.atan2(ty - y, tx - x)), y + 0.4 * Math.sin(Math.atan2(ty - y, tx - x)));
  m.control!.refocus(m);
  const p = pos(m, 9);
  p.ratings = { ...p.ratings, shooting: 75 };
  const d = Math.hypot(tx - x, ty - y);
  const sx = (tx - x) / d;
  const sy = (ty - y) / d;
  // let him settle on the ball
  for (let s = 0; s < 20; s++) m.step([], [{ ...NO_INPUT }]);
  for (let s = 0; s < holdSteps; s++) m.step([], [fromWire(sx, sy, BTN.shoot | bits)]);
  m.step([], [fromWire(sx, sy, 0)]);
  const style = p.kick.style;
  const kicks = m.world.lastKick.step;
  let ox = NaN;
  let oy = NaN;
  let ux = 0;
  let uy = 0;
  let bend = 0;
  let cross: ShotResult['cross'] = null;
  let goal = false;
  const goalsBefore = m.score[0];
  let px = m.world.ball.x;
  let py = m.world.ball.y;
  let pz = m.world.ball.z;
  for (let s = 0; s < 240; s++) {
    m.step([], [{ ...NO_INPUT }]);
    const b = m.world.ball;
    if (Number.isNaN(ox) && m.world.lastKick.step > kicks - 1 && m.world.lastKick.player === 9 && b.owner < 0 && Math.hypot(b.vx, b.vy) > 5) {
      ox = b.x;
      oy = b.y;
      const v = Math.hypot(b.vx, b.vy);
      ux = b.vx / v;
      uy = b.vy / v;
    }
    if (!Number.isNaN(ox) && cross === null) {
      bend = Math.max(bend, Math.abs((b.x - ox) * uy - (b.y - oy) * ux));
      if (px < GOAL_X && b.x >= GOAL_X) {
        const f = (GOAL_X - px) / (b.x - px);
        cross = { y: py + f * (b.y - py), z: pz + f * (b.z - pz) };
      }
    }
    px = b.x;
    py = b.y;
    pz = b.z;
    if (m.score[0] > goalsBefore) goal = true;
  }
  return { cross, bend, style, goal };
}

// ------------------------------------------------------------------------------------------------------ the wire

describe('the shot bits on the wire', () => {
  it('the 8-byte packet carries the finesse, the chip and the finesse\'s way, and the simulation reads them', () => {
    expect(BTN.finesse).toBe(1 << 5);
    expect(BTN.chip).toBe(1 << 6);
    expect(BTN.curlLeft).toBe(1 << 7);
    const cases = [
      { style: 'power', curl: 0 },
      { style: 'chip', curl: 0 },
      { style: 'finesse', curl: 0 },
      { style: 'finesse', curl: 1 },
      { style: 'finesse', curl: -1 },
    ] as const;
    for (const c of cases) {
      const bits = shotStyleBits(c.style, c.curl);
      const back = decodeState(encodeState({ seq: 9, stickX: 0, stickY: 0, buttons: BTN.shoot | BTN.sprint | bits, tilt: 0, rawTilt: 0, clock: 0 }))!;
      expect(back.buttons & (BTN.shoot | BTN.sprint)).toBe(BTN.shoot | BTN.sprint);
      expect(shotStyleOf(back.buttons)).toEqual(c);
      const inp = inputFromPad(back);
      expect(inp.shoot).toBe(true);
      expect(inp.shotStyle ?? 'power').toBe(c.style);
      if (c.style === 'finesse') expect(inp.curl).toBe(c.curl);
    }
  });

  it('the keyboard: L is a finesse and O a chip, alone or with K, and the style stays until every shot key is up', () => {
    const kb = new KeyboardController();
    const target = new EventTarget();
    kb.attach(target as unknown as Window);
    const key = (type: 'keydown' | 'keyup', code: string) => target.dispatchEvent(Object.assign(new Event(type), { code, repeat: false }));
    const read = () => inputFromPad(kb.read(0));
    key('keydown', 'KeyL');
    expect(read()).toMatchObject({ shoot: true, shotStyle: 'finesse', curl: 0 });
    key('keyup', 'KeyL');
    expect(read().shoot).toBe(false);
    expect(read().shotStyle).toBeUndefined();
    key('keydown', 'KeyK');
    expect(read().shotStyle).toBeUndefined();
    key('keydown', 'KeyO');
    expect(read()).toMatchObject({ shoot: true, shotStyle: 'chip' });
    key('keyup', 'KeyO'); // O let go a moment before K: still a chip
    expect(read()).toMatchObject({ shoot: true, shotStyle: 'chip' });
    key('keyup', 'KeyK');
    expect(read().shotStyle).toBeUndefined();
  });
});

describe('the Shoot button slide on the phone', () => {
  it(`on the spot it is the power shot; ${SLIDE_PX} points up is a chip, left or right a finesse that way; back within ${BACK_PX} points is power again`, () => {
    const g = new ShotGesture();
    g.begin(4, 700, 300);
    expect(g.bits(0)).toBe(0);
    expect(g.move(4, 712, 290)).toBe(false); // a thumb's drift while it presses
    expect(g.zone).toBe('power');
    expect(g.move(4, 703, 300 - SLIDE_PX - 1)).toBe(true);
    expect(g.zone).toBe('chip');
    expect(g.word()).toBe('Chip');
    expect(shotStyleOf(g.bits(0))).toEqual({ style: 'chip', curl: 0 });
    expect(g.move(4, 700 - SLIDE_PX - 4, 296)).toBe(true);
    expect(g.zone).toBe('left');
    expect(g.word()).toBe('Finesse');
    expect(shotStyleOf(g.bits(0))).toEqual({ style: 'finesse', curl: 1 });
    expect(g.move(4, 700 + SLIDE_PX + 4, 310)).toBe(true);
    expect(g.zone).toBe('right');
    expect(shotStyleOf(g.bits(0))).toEqual({ style: 'finesse', curl: -1 });
    expect(g.move(4, 700 + BACK_PX + 2, 300)).toBe(false); // inside the slide distance but not back yet: still a finesse
    expect(g.move(4, 700 + BACK_PX - 2, 300)).toBe(true);
    expect(g.zone).toBe('power');
    g.move(4, 700, 300 + 60); // slid down: still the power shot
    expect(g.zone).toBe('power');
    g.move(4, 700, 300 - 60);
    expect(g.zone).toBe('chip');
  });

  it(`the chosen shot stays on the wire ${LINGER_MS} ms after the thumb lets go, then goes; a new press starts on the power shot`, () => {
    const g = new ShotGesture();
    g.begin(1, 500, 300);
    g.move(1, 440, 300);
    g.end(1, 1000);
    expect(g.word()).toBeNull();
    expect(shotStyleOf(g.bits(1000 + LINGER_MS - 1))).toEqual({ style: 'finesse', curl: 1 });
    expect(g.bits(1000 + LINGER_MS + 1)).toBe(0);
    g.begin(2, 500, 300);
    expect(g.bits(2000)).toBe(0);
    g.move(2, 500, 250);
    g.clear();
    expect(g.bits(2000)).toBe(0);
  });
});

// ------------------------------------------------------------------------------------------------------ through the whole chain

describe('a person\'s finesse and chip go through the match to the ball', () => {
  it('packet bits -> inputFromPad -> Match.step -> the kick is struck as asked, even when the release packet has no bits', () => {
    const fin = personShot(1, 34, -9, GOAL_X, 3, 30, shotStyleBits('finesse', 0), null);
    expect(fin.style).toBe('finesse');
    const chip = personShot(1, 34, -9, GOAL_X, 3, 20, shotStyleBits('chip'), null);
    expect(chip.style).toBe('chip');
    const power = personShot(1, 34, -9, GOAL_X, 3, 30, 0, null);
    expect(power.style).toBe('plain');
  });

  it('a finesse is slower than a power shot of the same charge (75 to 85 %), bends the way asked, and the natural way bends back in', () => {
    const speedOf = (bits: number) => {
      const m = oneHuman(2);
      clearPitch(m, false);
      m.world.placePlayer(9, 30, 0, 0);
      m.world.placeBall(30.4, 0);
      m.control!.refocus(m);
      for (let s = 0; s < 20; s++) m.step([], [{ ...NO_INPUT }]);
      for (let s = 0; s < 36; s++) m.step([], [fromWire(1, 0, BTN.shoot | bits)]);
      m.step([], [fromWire(1, 0, 0)]);
      for (let s = 0; s < 12; s++) {
        m.step([], [{ ...NO_INPUT }]);
        if (m.world.ball.owner < 0 && Math.hypot(m.world.ball.vx, m.world.ball.vy) > 5) break;
      }
      const b = m.world.ball;
      return { h: Math.hypot(b.vx, b.vy), wz: b.wz };
    };
    const power = speedOf(0);
    const left = speedOf(shotStyleBits('finesse', 1));
    const right = speedOf(shotStyleBits('finesse', -1));
    expect(left.h / power.h).toBeGreaterThanOrEqual(0.75);
    expect(left.h / power.h).toBeLessThanOrEqual(0.85);
    expect(left.wz).toBeGreaterThan(30); // sidespin about the upright: bends to the left of its way
    expect(right.wz).toBeLessThan(-30);
    expect(Math.abs(power.wz)).toBeLessThan(1);
    // from the right of the goal (y < 0 attacking +x) at the far post, the natural finesse bends left, back in
    const nat = personShot(3, 36, -10, GOAL_X, 3, 30, shotStyleBits('finesse', 0), null);
    expect(nat.cross).not.toBeNull();
    expect(nat.bend).toBeGreaterThan(1);
  });
});

// ------------------------------------------------------------------------------------------------------ the bars

describe('bar: the finesse from the edge of the box', () => {
  /**
   * From the edge of the box at an angle (16.5 m out, 10 m to the right of the middle), aimed by the stick at the far corner (0.6 m inside
   * the far post) of an empty net, a charge of half a second, a 75-rated shooter, 60 seeds. The far corner counts as the far third of the
   * goal, under the bar.
   */
  const X = GOAL_X - 16.5;
  const Y = -10;
  const TY = SIM.goal.width / 2 - 0.6;
  const inFar = (r: ShotResult) => r.cross !== null && r.cross.y > SIM.goal.width / 6 && r.cross.y < SIM.goal.width / 2 && r.cross.z < BAR;
  const run = (bits: number) => Array.from({ length: 60 }, (_, i) => personShot(100 + i, X, Y, GOAL_X, TY, 30, bits, null));

  it('curls at least 1.5 m and goes in the far corner more often than a power shot from the same spot', () => {
    const fin = run(shotStyleBits('finesse', 0));
    const power = run(0);
    const bends = fin.map((r) => r.bend).sort((a, b) => a - b);
    const finFar = fin.filter(inFar).length;
    const powFar = power.filter(inFar).length;
    const finOn = fin.filter((r) => r.cross && Math.abs(r.cross.y) < SIM.goal.width / 2 && r.cross.z < BAR).length;
    const powOn = power.filter((r) => r.cross && Math.abs(r.cross.y) < SIM.goal.width / 2 && r.cross.z < BAR).length;
    // eslint-disable-next-line no-console
    console.log(`finesse: least bend ${bends[0]!.toFixed(2)} m, median ${bends[30]!.toFixed(2)} m; far corner ${finFar}/60 (on target ${finOn}); power: far corner ${powFar}/60 (on target ${powOn})`);
    expect(fin.every((r) => r.style === 'finesse')).toBe(true);
    expect(bends[0]).toBeGreaterThanOrEqual(1.5);
    expect(finFar).toBeGreaterThan(powFar);
  });
});

describe('bar: the chip over a keeper off his line', () => {
  it('from 16 m, over a keeper 6 m off his line (a real keeper, deciding for himself), the chip drops under the bar into the goal', () => {
    const x = GOAL_X - 16;
    const keeper = { x: GOAL_X - 6, y: 0 };
    // the hold the computer would choose for this chip (the person's charge does the same job)
    const plan = planChip({ x, y: 0, heading: 0, speed: 0, strongFoot: 'right' }, GOAL_X, 0, 10, SHOT_STYLE.chip.overZ, SHOT_STYLE.chip.underZ);
    expect(plan.feasible).toBe(true);
    const r = personShot(5, x, 0, GOAL_X, 0, plan.steps, shotStyleBits('chip'), keeper, true);
    expect(r.style).toBe('chip');
    expect(r.cross).not.toBeNull();
    expect(r.cross!.z).toBeLessThan(BAR - SIM.ball.radius);
    expect(Math.abs(r.cross!.y)).toBeLessThan(SIM.goal.width / 2);
    expect(r.goal).toBe(true);
    // how forgiving the charge is: the holds (in steps of 1/60 s) whose chip goes over him and in
    const ok: number[] = [];
    for (let n = 4; n <= HOLD_STEPS.shoot; n += 2) if (personShot(5, x, 0, GOAL_X, 0, n, shotStyleBits('chip'), keeper, true).goal) ok.push(n);
    // eslint-disable-next-line no-console
    console.log(`chip from 16 m over a keeper 6 m out: planned hold ${plan.steps} steps; holds that score: ${ok.join(', ')}`);
    expect(ok.length).toBeGreaterThanOrEqual(3);
  });

  it('the same shot struck as a power shot from there does not go over him: the chip is the shot', () => {
    const x = GOAL_X - 16;
    const r = personShot(5, x, 0, GOAL_X, 0, 30, 0, { x: GOAL_X - 6, y: 0 }, true);
    expect(r.style).toBe('plain');
    expect(r.goal).toBe(false);
  });
});

// ------------------------------------------------------------------------------------------------------ the computer

describe('the computer uses them', () => {
  /** A computer carrier (away team, attacking -x: the goal line at x = -52.5) with the ball, the keeper placed, the rest parked. */
  function carrier(x: number, y: number, keeperX: number, keeperY: number, level: 'easy' | 'normal' | 'legend' = 'normal'): { m: Match; shoot: { plan: { style?: string } | null } | undefined } {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 4, kickoffTeam: 1, difficulty: level, brains: true });
    for (let i = 1; i < 22; i++) if (i !== 20) m.world.placePlayer(i, 45, -30 + i * 2.5, 0);
    m.world.placePlayer(0, keeperX, keeperY, 0);
    m.world.placePlayer(20, x, y, Math.PI);
    m.world.placeBall(x - 0.4, y);
    m.world.ball.owner = 20;
    const t = m.brains!.teams[1];
    const ctx = buildCtx(m, t, 9);
    const opts = evaluateOptions(ctx, t.players[9]!, new Rng(1), false);
    return { m, shoot: opts.find((o) => o.type === 'shoot') };
  }

  it('a chip when the keeper is well off his line and the shooter is in range; not when the keeper is on his line', () => {
    expect(carrier(-52.5 + 16, 0, -52.5 + 7, 0).shoot?.plan?.style).toBe('chip');
    expect(carrier(-52.5 + 16, 0, -52.5 + 1.5, 0).shoot?.plan?.style).not.toBe('chip');
  });

  it('difficulty changes the judgement: a keeper 5 m out is chipped on Legend, not on Easy', () => {
    expect(carrier(-52.5 + 16, 0, -52.5 + 5, 0, 'legend').shoot?.plan?.style).toBe('chip');
    expect(carrier(-52.5 + 16, 0, -52.5 + 5, 0, 'easy').shoot?.plan?.style).not.toBe('chip');
  });

  it('a finesse from the edge of the box at an angle, with the keeper on his line', () => {
    expect(carrier(-52.5 + 17, 10, -52.5 + 1.5, 2).shoot?.plan?.style).toBe('finesse');
  });
});

describe('the keeper in a one-on-one', () => {
  it('comes well off his line to narrow the angle when a runner is through on goal, and stays home when a defender is goal side', () => {
    const run = (defender: boolean) => {
      const m = new Match(HOME_TEST, AWAY_TEST, { seed: 6, kickoffTeam: 0, difficulty: 'normal', brains: true });
      for (let i = 1; i < 22; i++) if (i !== 9) m.world.placePlayer(i, -45, -30 + i * 2.5, Math.PI);
      m.world.placePlayer(11, GOAL_X - 1.5, 0, Math.PI);
      if (defender) m.world.placePlayer(14, GOAL_X - 12, 0.5, Math.PI);
      m.world.placePlayer(9, GOAL_X - 30, 0, 0);
      m.world.placeBall(GOAL_X - 29.6, 0);
      m.world.ball.owner = 9;
      let most = 0;
      let seen = false;
      for (let s = 0; s < 200; s++) {
        // the runner carries the ball straight at goal (a person with the stick held; brains run everybody else)
        m.step([], []);
        const r = pos(m, 9);
        if (m.world.ball.owner !== 9 || r.x > GOAL_X - 14) break; // to 14 m out: still chipping range
        seen ||= oneOnOne(m, 1, 1, 9);
        most = Math.max(most, GOAL_X - pos(m, 11).x);
      }
      return { most, seen };
    };
    const alone = run(false);
    expect(alone.seen).toBe(true);
    expect(alone.most).toBeGreaterThanOrEqual(5); // his normal place with the ball 17 m out and central is 4.4 m off his line
    const covered = run(true);
    expect(covered.most).toBeLessThan(alone.most);
  });
});
