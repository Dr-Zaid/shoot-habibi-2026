import { describe, expect, it } from 'vitest';
import { SIM } from '../src/sim/config';
import { BODY } from '../src/sim/body';
import { inputFromPad } from '../src/sim/input';
import { stickSpeed, stickValue } from '../src/sim/stick';
import { setRolling } from '../src/sim/ballphysics';
import { NO_INPUT, World, contactSteps } from '../src/sim/world';
import type { KickKind, SimInput } from '../src/sim/world';

const inp = (o: Partial<SimInput>): SimInput => ({ ...NO_INPUT, ...o });

function runFor(w: World, seconds: number, input: SimInput | ((t: number) => SimInput) = NO_INPUT, p2: SimInput = NO_INPUT): void {
  const n = Math.round(seconds / SIM.dt);
  for (let i = 0; i < n; i++) {
    const a = typeof input === 'function' ? input(i * SIM.dt) : input;
    w.step([a, p2]);
  }
}

/** The kick waits for its contact moment after the button is let go (6 steps for a pass, 8 for a shot): step through it. */
function throughContact(w: World, kind: KickKind): void {
  for (let i = 0; i < contactSteps(kind); i++) w.step([NO_INPUT, NO_INPUT]);
}

function newWorld(): World {
  const w = new World();
  w.setActive(0, true);
  // keep the ball out of the way of the player unless a test wants it
  w.ball.x = 30;
  w.ball.y = 20;
  return w;
}

describe('player speeds', () => {
  it('jogs at 4.5 m/s at full stick', () => {
    const w = newWorld();
    runFor(w, 3, inp({ x: 1 }));
    expect(w.players[0]!.speed).toBeCloseTo(4.5, 2);
  });

  it('sprints at up to 8.5 m/s, reached in about 2 seconds', () => {
    const w = newWorld();
    runFor(w, 1.0, inp({ x: 1, sprint: 1 }));
    expect(w.players[0]!.speed).toBeLessThan(8.5 - 2);
    runFor(w, 1.1, inp({ x: 1, sprint: 1 }));
    expect(w.players[0]!.speed).toBeGreaterThan(8.3);
    runFor(w, 1, inp({ x: 1, sprint: 1 }));
    expect(w.players[0]!.speed).toBeCloseTo(8.5, 2);
  });

  it('half sprint gives a speed in between', () => {
    const w = newWorld();
    runFor(w, 4, inp({ x: 1, sprint: 0.5 }));
    expect(w.players[0]!.speed).toBeCloseTo(6.5, 2);
  });

  it('close control caps at 2.5 m/s', () => {
    const w = newWorld();
    runFor(w, 4, inp({ x: 1, close: 1 }));
    expect(w.players[0]!.speed).toBeCloseTo(2.5, 2);
  });

  it('a small stick push is a slow walk, and the dead zone ignores a touch', () => {
    const w = newWorld();
    runFor(w, 3, inp({ x: 0.05 }));
    expect(w.players[0]!.speed).toBe(0);
    runFor(w, 3, inp({ x: 0.55 }));
    expect(w.players[0]!.speed).toBeGreaterThan(1.5);
    expect(w.players[0]!.speed).toBeLessThan(4.5);
  });

  it('the stick is analog: dead zone 12 percent, full at 92 percent, 45 percent of the value is a 2.5 m/s walk, full is the 4.5 m/s jog', () => {
    expect(stickValue(0.12)).toBe(0);
    expect(stickValue(0.05)).toBe(0);
    expect(stickValue(0.92)).toBe(1);
    expect(stickValue(1)).toBe(1);
    expect(stickValue(0.52)).toBeCloseTo(0.5, 5);
    expect(stickSpeed(0)).toBe(0);
    expect(stickSpeed(0.45)).toBeCloseTo(2.5, 5);
    expect(stickSpeed(1)).toBeCloseTo(4.5, 5);
    expect(stickSpeed(0.725)).toBeCloseTo(3.5, 5); // halfway between walk and jog
    // and through the whole simulation: raw 0.48 is a shaped 0.45
    const w = newWorld();
    runFor(w, 3, inp({ x: 0.12 + 0.45 * 0.8 }));
    expect(w.players[0]!.speed).toBeCloseTo(2.5, 2);
    const full = newWorld();
    runFor(full, 3, inp({ x: 0.92 }));
    expect(full.players[0]!.speed).toBeCloseTo(4.5, 2);
  });

  it('up on the stick moves the player up the screen (+y)', () => {
    const w = newWorld();
    runFor(w, 1, inp({ y: 1 }));
    expect(w.players[0]!.y).toBeGreaterThan(1);
    expect(Math.abs(w.players[0]!.x - -10)).toBeLessThan(0.1);
  });

  it('a 90 degree turn at full sprint costs speed (up to a third); at a jog it is tight', () => {
    const sprint = newWorld();
    runFor(sprint, 4, inp({ x: 1, sprint: 1 }));
    let min = sprint.players[0]!.speed;
    for (let i = 0; i < 120; i++) {
      sprint.step([inp({ y: 1, sprint: 1 }), NO_INPUT]);
      min = Math.min(min, sprint.players[0]!.speed);
    }
    expect(min / 8.5).toBeLessThan(0.85);
    expect(min / 8.5).toBeGreaterThan(0.55);

    const jog = newWorld();
    runFor(jog, 3, inp({ x: 1 }));
    let jmin = jog.players[0]!.speed;
    for (let i = 0; i < 30; i++) {
      jog.step([inp({ y: 1 }), NO_INPUT]);
      jmin = Math.min(jmin, jog.players[0]!.speed);
    }
    expect(jmin / 4.5).toBeGreaterThan(0.95);
  });

  it('turning at sprint is slower than at a jog', () => {
    const turnTime = (sprint: number) => {
      const w = newWorld();
      runFor(w, 4, inp({ x: 1, sprint }));
      let steps = 0;
      while (Math.abs(w.players[0]!.heading - Math.PI / 2) > 0.02 && steps < 600) {
        w.step([inp({ y: 1, sprint }), NO_INPUT]);
        steps++;
      }
      return steps;
    };
    expect(turnTime(1)).toBeGreaterThan(turnTime(0) * 2);
  });
});

describe('stamina', () => {
  it('full sprint empties it in about 12 seconds and caps speed at 6 m/s', () => {
    const w = newWorld();
    runFor(w, 6, inp({ x: 1, sprint: 1 }));
    expect(w.players[0]!.stamina).toBeCloseTo(0.5, 1);
    runFor(w, 6.5, inp({ x: 1, sprint: 1 }));
    expect(w.players[0]!.stamina).toBe(0);
    expect(w.players[0]!.exhausted).toBe(true);
    runFor(w, 2, inp({ x: 1, sprint: 1 }));
    expect(w.players[0]!.speed).toBeLessThanOrEqual(6.001);
    expect(w.players[0]!.speed).toBeGreaterThan(5.5);
  });

  it('refills in about 20 seconds', () => {
    const w = newWorld();
    w.players[0]!.stamina = 0;
    w.players[0]!.exhausted = true;
    runFor(w, 10, NO_INPUT);
    expect(w.players[0]!.stamina).toBeCloseTo(0.5, 1);
    runFor(w, 10.5, NO_INPUT);
    expect(w.players[0]!.stamina).toBe(1);
    expect(w.players[0]!.exhausted).toBe(false);
  });
});

describe('the ball', () => {
  it('a 15 m/s pass rolls to a stop in roughly 30 metres', () => {
    const w = newWorld();
    w.setActive(0, false);
    w.ball.x = -45;
    w.ball.y = 0;
    w.ball.vx = 15;
    runFor(w, 12);
    expect(w.ball.vx).toBe(0);
    const travelled = w.ball.x + 45;
    expect(travelled).toBeGreaterThan(25);
    expect(travelled).toBeLessThan(35);
  });

  it('bounces lower each time, keeping about 60 percent of the height', () => {
    const w = newWorld();
    w.setActive(0, false);
    w.ball.x = 0;
    w.ball.y = 0;
    w.ball.z = 3;
    const peaks: number[] = [];
    let prevVz = 0;
    let bounces = 0;
    for (let i = 0; i < 60 * 12 && bounces < 4; i++) {
      w.step([NO_INPUT, NO_INPUT]);
      if (prevVz > 0 && w.ball.vz <= 0) peaks.push(w.ball.z - SIM.ball.radius);
      if (prevVz < -1 && w.ball.vz > 0) bounces++;
      prevVz = w.ball.vz;
    }
    expect(peaks.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < peaks.length; i++) {
      expect(peaks[i]!).toBeLessThan(peaks[i - 1]!);
      expect(peaks[i]! / peaks[i - 1]!).toBeGreaterThan(0.52);
      expect(peaks[i]! / peaks[i - 1]!).toBeLessThan(0.68);
    }
  });

  it('the shadow case: the ball keeps its ground position while in the air (z is separate from x, y)', () => {
    const w = newWorld();
    w.setActive(0, false);
    w.ball.x = 0;
    w.ball.y = 0;
    w.ball.vz = 8;
    runFor(w, 0.5);
    expect(w.ball.z).toBeGreaterThan(1);
    expect(w.ball.x).toBe(0);
    expect(w.ball.y).toBe(0);
  });

  it('a ball out of play is put back inside after one second', () => {
    const w = newWorld();
    w.setActive(0, false);
    w.ball.x = 60;
    w.ball.y = 10;
    runFor(w, 0.9);
    expect(w.ball.x).toBe(60);
    runFor(w, 0.2);
    expect(w.ball.x).toBeLessThan(52.6);
    expect(w.ball.y).toBe(10);
  });

  it('a shot between the posts is a goal and stops in the net', () => {
    const w = newWorld();
    w.setActive(0, false);
    w.ball.x = 45;
    w.ball.y = 0;
    w.ball.vx = 28;
    runFor(w, 0.8);
    expect(w.ball.inNet).toBe(1);
    expect(w.goals).toBe(1);
    expect(w.ball.x).toBeLessThanOrEqual(52.5 + SIM.goal.depth);
    expect(w.ball.x).toBeGreaterThan(52.5);
    runFor(w, 1.0); // still inside the 2 s the goal is shown
    expect(Math.hypot(w.ball.vx, w.ball.vy)).toBeLessThan(0.1);
  });

  it('rebounds off the post and stays out', () => {
    const w = newWorld();
    w.setActive(0, false);
    w.ball.x = 45;
    w.ball.y = SIM.goal.width / 2;
    w.ball.vx = 25;
    runFor(w, 1);
    expect(w.ball.inNet).toBe(0);
    expect(w.goals).toBe(0);
    expect(w.ball.vx).toBeLessThan(25);
  });

  it('the bar stops a high shot', () => {
    const w = newWorld();
    w.setActive(0, false);
    w.ball.x = 51;
    w.ball.y = 0;
    w.ball.z = 2.44;
    w.ball.vx = 20;
    runFor(w, 0.6);
    expect(w.goals).toBe(0);
    expect(w.ball.inNet).toBe(0);
    expect(w.ball.vx).toBeLessThan(0); // it came back off the bar
  });
});

/** A world where player 0 stands at the origin facing east and holds the ball. Player 1 is switched on only when asked. */
function holding(withP2 = false): World {
  const w = new World();
  w.setActive(0, true);
  if (withP2) w.setActive(1, true);
  const p = w.players[0]!;
  p.x = 0;
  p.y = 0;
  p.heading = 0;
  w.players[1]!.x = 40; // far away until a test moves him
  w.ball.x = 0.4;
  w.ball.y = 0;
  w.step([NO_INPUT, NO_INPUT]);
  expect(w.ball.owner).toBe(0);
  return w;
}

describe('holding the ball (Fix 1)', () => {
  it('a jogging player keeps the ball through a full circle', () => {
    const w = holding();
    let minGap = 9;
    let maxGap = 0;
    let t = 0;
    // jog speed 4.5 m/s on a circle of about 3 m radius: 1.5 rad/s, one lap in 4.2 s
    for (let i = 0; i < 60 * 9; i++) {
      t += SIM.dt;
      w.step([inp({ x: Math.cos(1.5 * t), y: Math.sin(1.5 * t) }), NO_INPUT]);
      const p = w.players[0]!;
      const g = Math.hypot(w.ball.x - p.x, w.ball.y - p.y);
      minGap = Math.min(minGap, g);
      maxGap = Math.max(maxGap, g);
      expect(w.ball.owner).toBe(0);
    }
    expect(w.players[0]!.speed).toBeGreaterThan(4);
    expect(minGap).toBeGreaterThan(0.3);
    expect(maxGap).toBeLessThan(1.0); // 0.7 at a jog, plus the touch rhythm
  });

  it('a sprinting player keeps the ball in a straight line for 5 s', () => {
    const w = holding();
    let maxGap = 0;
    for (let i = 0; i < 60 * 5; i++) {
      w.step([inp({ x: 1, sprint: 1 }), NO_INPUT]);
      const p = w.players[0]!;
      maxGap = Math.max(maxGap, Math.hypot(w.ball.x - p.x, w.ball.y - p.y));
      expect(w.ball.owner).toBe(0);
    }
    // (Round 7: the ball costs speed: his top speed with it is 0.90 of his own at dribbling 75, 7.65 m/s, where it was 8.5)
    expect(w.players[0]!.speed).toBeGreaterThan(SIM.player.sprintSpeed * BODY.carryTop.mid - 0.05);
    expect(maxGap).toBeLessThan(1.1 + 0.13 + 0.05);
    expect(maxGap).toBeGreaterThan(1.0);
  });

  it('the distance follows his real speed: walk 0.45 m, jog 0.7 m, sprint up to 1.1 m, with a touch rhythm on top', () => {
    const gaps = (input: SimInput) => {
      const w = holding();
      runFor(w, 5, input);
      const out: number[] = [];
      for (let i = 0; i < 60; i++) {
        w.step([input, NO_INPUT]);
        const p = w.players[0]!;
        out.push(Math.hypot(w.ball.x - p.x, w.ball.y - p.y));
      }
      return { mean: out.reduce((a, b) => a + b, 0) / out.length, swing: Math.max(...out) - Math.min(...out) };
    };
    const stand = gaps(NO_INPUT);
    const walk = gaps(inp({ x: 0.12 + 0.45 * 0.8 }));
    const jog = gaps(inp({ x: 1 }));
    const sprint = gaps(inp({ x: 1, sprint: 1 }));
    expect(stand.mean).toBeCloseTo(0.45, 2);
    expect(stand.swing).toBeLessThan(0.01); // no rhythm while standing
    expect(walk.mean).toBeCloseTo(0.45, 1);
    expect(jog.mean).toBeCloseTo(0.7, 1);
    expect(sprint.mean).toBeGreaterThan(1.0);
    expect(sprint.mean).toBeLessThanOrEqual(1.11);
    expect(walk.mean).toBeLessThan(jog.mean);
    expect(jog.mean).toBeLessThan(sprint.mean);
    expect(jog.swing).toBeGreaterThan(0.15); // the ball is touched in time with the stride
    expect(jog.swing).toBeLessThanOrEqual(0.26);
  });

  it('the ball swings round to a new front over about 0.15 s, it does not teleport', () => {
    const w = holding();
    runFor(w, 1, inp({ x: 1 }));
    const p = w.players[0]!;
    const before = Math.atan2(w.ball.y - p.y, w.ball.x - p.x);
    expect(Math.abs(before)).toBeLessThan(0.1);
    // stick flips to the left: the player turns fast at a jog, the ball follows round the other way
    let maxStep = 0;
    let lastAngle = before;
    for (let i = 0; i < 30; i++) {
      w.step([inp({ x: -1 }), NO_INPUT]);
      const a = Math.atan2(w.ball.y - p.y, w.ball.x - p.x);
      maxStep = Math.max(maxStep, Math.abs(Math.atan2(Math.sin(a - lastAngle), Math.cos(a - lastAngle))));
      lastAngle = a;
    }
    expect(maxStep).toBeLessThan(1.4); // never a jump of 180 degrees in one step
    expect(Math.abs(Math.abs(lastAngle) - Math.PI)).toBeLessThan(0.15); // and it did arrive at the new front
    expect(w.ball.owner).toBe(0);
  });

  it("the held ball's velocity matches its motion", () => {
    const w = holding();
    runFor(w, 3, inp({ x: 1, sprint: 1 }));
    const speeds: number[] = [];
    for (let i = 0; i < 60; i++) {
      w.step([inp({ x: 1, sprint: 1 }), NO_INPUT]);
      speeds.push(w.ball.vx);
      expect(w.ball.vz).toBe(0);
      expect(w.ball.z).toBeCloseTo(SIM.ball.radius, 5);
    }
    const mean = speeds.reduce((a, b) => a + b, 0) / speeds.length;
    expect(mean).toBeGreaterThan(w.players[0]!.speed - 0.5);
    expect(mean).toBeLessThan(w.players[0]!.speed + 0.5);
  });

  // Changed in M2 step 4: the ball now leaves after the contact delay, so the test steps through it before reading the ball.
  it('a pass and a shot take the ball away; the kicker cannot take it back for 0.25 s', () => {
    for (const kind of ['pass', 'shoot'] as const) {
      const w = holding();
      runFor(w, 0.2, inp({ [kind]: true }));
      w.step([NO_INPUT, NO_INPUT]); // release
      throughContact(w, kind);
      expect(w.ball.owner, kind).toBe(-1);
      expect(Math.hypot(w.ball.vx, w.ball.vy), kind).toBeGreaterThan(11);
      expect(w.players[0]!.lockout, kind).toBeGreaterThan(0.2);
      // right after the kick the ball is still within reach of him: he must not re-take it
      for (let i = 0; i < 3; i++) {
        w.step([NO_INPUT, NO_INPUT]);
        expect(w.ball.owner, kind).toBe(-1);
      }
    }
    // the lockout itself: a ball lying at his feet is left alone for 0.25 s, then collected
    const w = new World();
    w.setActive(0, true);
    w.players[0]!.x = 0;
    w.players[0]!.y = 0;
    w.players[1]!.x = 40;
    w.ball.x = 0.5;
    w.ball.y = 0;
    w.players[0]!.lockout = SIM.possession.kickLockout;
    for (let i = 0; i < 14; i++) {
      w.step([NO_INPUT, NO_INPUT]);
      expect(w.ball.owner).toBe(-1);
    }
    for (let i = 0; i < 4; i++) w.step([NO_INPUT, NO_INPUT]);
    expect(w.ball.owner).toBe(0);
  });

  it('a 25 m/s ball is not controlled and bounces off; a 15 m/s ball is controlled', () => {
    const fast = new World();
    fast.setActive(0, true);
    fast.players[0]!.x = 0;
    fast.players[0]!.y = 0;
    fast.players[1]!.x = 40;
    fast.ball.x = 8;
    fast.ball.y = 0;
    fast.ball.vx = -25;
    setRolling(fast.ball);
    for (let i = 0; i < 40; i++) {
      fast.step([NO_INPUT, NO_INPUT]);
      expect(fast.ball.owner).toBe(-1);
    }
    expect(fast.ball.vx).toBeGreaterThan(0); // it came back off him

    const slow = new World();
    slow.setActive(0, true);
    slow.players[0]!.x = 0;
    slow.players[0]!.y = 0;
    slow.players[1]!.x = 40;
    slow.ball.x = 8;
    slow.ball.y = 0;
    slow.ball.vx = -15;
    for (let i = 0; i < 40; i++) slow.step([NO_INPUT, NO_INPUT]);
    expect(slow.ball.owner).toBe(0);
    expect(Math.hypot(slow.ball.x, slow.ball.y)).toBeLessThan(1.0);
  });

  it('a ball above 0.6 m is not controlled', () => {
    const w = new World();
    w.setActive(0, true);
    w.players[0]!.x = 0;
    w.players[1]!.x = 40;
    w.ball.x = 0.3;
    w.ball.y = 0;
    w.ball.z = 1.5;
    w.step([NO_INPUT, NO_INPUT]);
    expect(w.ball.owner).toBe(-1);
  });

  it('when a loose ball is between two players, the nearer one gets it', () => {
    const w = new World();
    w.setActive(0, true);
    w.setActive(1, true);
    w.ball.x = 0;
    w.ball.y = 0;
    w.players[0]!.x = -0.8;
    w.players[0]!.y = 0;
    w.players[1]!.x = 0.3;
    w.players[1]!.y = 0;
    w.step([NO_INPUT, NO_INPUT]);
    expect(w.ball.owner).toBe(1);
  });

  it('a tackle from the front with the button takes the ball, and letting go does not fire a shot', () => {
    const w = holding(true);
    const p2 = w.players[1]!;
    p2.x = 1.6;
    p2.y = 0;
    p2.heading = Math.PI;
    w.step([NO_INPUT, inp({ shoot: true })]);
    expect(w.ball.owner).toBe(1);
    expect(w.players[0]!.lockout).toBeGreaterThan(0.4);
    // the new owner keeps it while the button is still down ...
    for (let i = 0; i < 20; i++) w.step([NO_INPUT, inp({ shoot: true })]);
    expect(w.ball.owner).toBe(1);
    // ... and does not shoot when he lets go
    w.step([NO_INPUT, NO_INPUT]);
    w.step([NO_INPUT, NO_INPUT]);
    expect(w.ball.owner).toBe(1);
    // the old owner holding the button right away does not take it straight back (he is locked out for 0.5 s)
    for (let i = 0; i < 6; i++) w.step([inp({ shoot: true }), NO_INPUT]);
    expect(w.ball.owner).toBe(1);
  });

  it('a tackle from behind does not take it', () => {
    const w = holding(true);
    const p2 = w.players[1]!;
    p2.x = -0.85; // 1.25 m from the ball, inside the reach, but behind the owner
    p2.y = 0;
    for (let i = 0; i < 30; i++) w.step([NO_INPUT, inp({ shoot: true })]);
    expect(w.ball.owner).toBe(0);
    // from the front at the same distance it works
    p2.x = 1.7;
    w.step([NO_INPUT, inp({ shoot: true })]);
    expect(w.ball.owner).toBe(1);
  });

  it('a tackle needs the button and the reach', () => {
    const w = holding(true);
    const p2 = w.players[1]!;
    p2.x = 1.6;
    p2.y = 0;
    for (let i = 0; i < 30; i++) w.step([NO_INPUT, inp({ pass: true })]); // wrong button
    expect(w.ball.owner).toBe(0);
    p2.x = 3; // too far
    for (let i = 0; i < 30; i++) w.step([NO_INPUT, inp({ shoot: true })]);
    expect(w.ball.owner).toBe(0);
    // and the defender's buttons never kick a ball somebody else holds
    p2.x = 0.9;
    p2.y = 0.9;
    for (let i = 0; i < 10; i++) w.step([NO_INPUT, inp({ long: true })]);
    w.step([NO_INPUT, NO_INPUT]);
    expect(w.ball.owner).toBe(0);
  });

  it('running at the ball without the button does not take it from a moving owner', () => {
    const w = new World();
    w.setActive(0, true);
    w.setActive(1, true);
    w.players[0]!.x = -10;
    w.players[0]!.y = 0;
    w.players[1]!.x = 10;
    w.players[1]!.y = 0;
    w.ball.x = -9.6;
    w.ball.y = 0;
    for (let i = 0; i < 60 * 5; i++) {
      w.step([inp({ x: 1 }), inp({ x: -1 })]);
      expect(w.ball.owner).toBe(0);
    }
    expect(w.players[0]!.x).toBeGreaterThan(5);
    expect(w.players[1]!.x).toBeLessThan(0); // they ran through each other
  });

  it('walking into a ball whose owner has stood still for over 1 s takes it; two idle players do not lock', () => {
    const w = holding(true);
    runFor(w, 0.8);
    const p2 = w.players[1]!;
    p2.x = 3;
    p2.y = 0;
    p2.heading = Math.PI;
    // walks in from the front, but the owner has not been still for a full second yet
    let taken = false;
    for (let i = 0; i < 60 * 3 && !taken; i++) {
      w.step([NO_INPUT, inp({ x: -0.5 })]);
      if (w.ball.owner === 1) taken = true;
      if (w.players[0]!.stillTime <= 1) expect(w.ball.owner).toBe(0);
    }
    expect(taken).toBe(true);

    // two idle players next to the ball: nothing changes hands
    const idle = holding(true);
    idle.players[1]!.x = 1.0;
    idle.players[1]!.y = 0;
    runFor(idle, 4);
    expect(idle.ball.owner).toBe(0);
  });

  it('a sharp reverse at full sprint knocks the ball loose; a 90 degree turn does not, and neither does a reverse at a jog', () => {
    const sprintUp = () => {
      const w = holding();
      runFor(w, 4, inp({ x: 1, sprint: 1 }));
      expect(w.players[0]!.speed).toBeGreaterThan(SIM.player.sprintSpeed * BODY.carryTop.mid - 0.1); // his full sprint with the ball (Round 7)
      expect(w.ball.owner).toBe(0);
      return w;
    };
    const w = sprintUp();
    const releaseX = w.ball.x;
    runFor(w, 0.1, inp({ x: -1, sprint: 1 }));
    expect(w.ball.owner).toBe(-1);
    runFor(w, 0.4, inp({ x: -1, sprint: 1 }));
    expect(w.ball.owner).toBe(-1); // he cannot simply take it back at once
    let stop = w.ball.x;
    for (let i = 0; i < 60 * 3; i++) {
      w.step([inp({ x: -1, sprint: 1 }), NO_INPUT]);
      if (w.ball.owner === 0) break;
      stop = w.ball.x;
    }
    // it ran on about 1.5 m in the old direction
    expect(stop - releaseX).toBeGreaterThan(1.2);
    expect(stop - releaseX).toBeLessThan(1.8);

    const turn = sprintUp();
    runFor(turn, 2, inp({ y: 1, sprint: 1 }));
    expect(turn.ball.owner).toBe(0);

    const jog = holding();
    runFor(jog, 3, inp({ x: 1 }));
    runFor(jog, 2, inp({ x: -1 }));
    expect(jog.ball.owner).toBe(0);
  });

  // Changed in M2 step 4: a kick would leave after the contact delay, so the test steps through it before reading the ball.
  it('a stuck-ball kick by someone who does not hold it is ignored', () => {
    const w = holding(true);
    w.players[1]!.x = 1.0;
    w.players[1]!.y = 0.5;
    for (let i = 0; i < 20; i++) w.step([NO_INPUT, inp({ pass: true })]);
    w.step([NO_INPUT, NO_INPUT]);
    throughContact(w, 'pass');
    expect(w.ball.owner).toBe(0);
    expect(Math.hypot(w.ball.vx, w.ball.vy)).toBeLessThan(0.5);
  });

  it('carried over the goal line between the posts is a goal; carried out over the touchline is put back', () => {
    const g = new World();
    g.setActive(0, true);
    g.players[1]!.x = 40;
    g.players[0]!.x = 50;
    g.players[0]!.y = 0;
    g.ball.x = 50.4;
    g.ball.y = 0;
    for (let i = 0; i < 60 * 2 && g.goals === 0; i++) g.step([inp({ x: 1 }), NO_INPUT]);
    expect(g.goals).toBe(1);
    expect(g.ball.inNet).toBe(1);
    expect(g.ball.owner).toBe(-1);

    const o = new World();
    o.setActive(0, true);
    o.players[1]!.x = 40;
    o.players[0]!.x = 0;
    o.players[0]!.y = 30;
    o.players[0]!.heading = Math.PI / 2;
    o.ball.x = 0;
    o.ball.y = 30.4;
    let wentOut = false;
    for (let i = 0; i < 60 * 5; i++) {
      o.step([inp({ y: 1 }), NO_INPUT]);
      if (Math.abs(o.ball.y) > SIM.pitch.width / 2 + SIM.ball.radius) wentOut = true;
      if (wentOut && Math.abs(o.ball.y) < SIM.pitch.width / 2) break;
    }
    expect(wentOut).toBe(true);
    expect(Math.abs(o.ball.y)).toBeLessThanOrEqual(SIM.pitch.width / 2);
    expect(o.ball.owner).toBe(-1);
  });
});

describe('after a goal (Fix 2)', () => {
  it('shows the goal for 2 s, then the ball is on the centre spot and everyone is back at his start, fresh', () => {
    const w = new World();
    w.setActive(0, true);
    w.setActive(1, true);
    w.players[0]!.x = 44;
    w.players[0]!.y = 0;
    w.ball.x = 44.4;
    w.ball.y = 0;
    w.players[1]!.x = -30;
    w.players[1]!.y = 12;
    w.players[1]!.stamina = 0.2;
    w.players[1]!.exhausted = true;
    let ticks = 0;
    // sprint with the ball into the goal
    while (w.goals === 0 && ticks < 60 * 5) {
      w.step([inp({ x: 1, sprint: 1 }), NO_INPUT]);
      ticks++;
    }
    expect(w.goals).toBe(1);
    expect(w.ball.inNet).toBe(1);
    // 1.9 s later the goal is still on show
    for (let i = 0; i < 60 * 1.9; i++) w.step([inp({ x: 1, sprint: 1 }), NO_INPUT]);
    expect(w.ball.inNet).toBe(1);
    expect(w.players[0]!.x).toBeGreaterThan(44);
    // 0.2 s later: reset
    for (let i = 0; i < 12; i++) w.step([inp({ x: 1, sprint: 1 }), NO_INPUT]);
    expect(w.ball.inNet).toBe(0);
    expect(w.ball.x).toBe(0);
    expect(w.ball.y).toBe(0);
    expect(w.ball.owner).toBe(-1);
    const [a, b] = w.players as [typeof w.players[0], typeof w.players[0]];
    expect(a.x).toBeCloseTo(-10, 0); // one step of movement may already have happened
    expect(b.x).toBeCloseTo(10, 0);
    expect(a.y).toBeCloseTo(0, 0);
    expect(Math.abs(a.heading)).toBeLessThan(0.1); // facing the centre
    expect(Math.abs(Math.abs(b.heading) - Math.PI)).toBeLessThan(0.1);
    expect(b.stamina).toBeGreaterThan(0.99);
    expect(b.exhausted).toBe(false);
    expect(a.speed).toBeLessThan(1);
    expect(a.power).toBe(0);
  });
});

describe('kicks', () => {
  // Changed in M2 step 4: the ball now leaves after the contact delay, so the test steps through it before reading the ball.
  it('pass: leaves at 12 to 22 m/s along the stick, then stops by itself', () => {
    const w = new World();
    w.setActive(0, true);
    w.players[0]!.x = -45;
    w.ball.x = -44.6;
    w.ball.y = 0;
    // tap: minimum power
    for (let i = 0; i < 5; i++) w.step([inp({ pass: true }), NO_INPUT]);
    w.step([inp({ pass: false, x: 1 }), NO_INPUT]);
    throughContact(w, 'pass');
    const v = Math.hypot(w.ball.vx, w.ball.vy);
    expect(v).toBeGreaterThanOrEqual(11.5);
    expect(v).toBeLessThan(14);
    expect(w.ball.vx).toBeGreaterThan(0);
    runFor(w, 15);
    expect(Math.hypot(w.ball.vx, w.ball.vy)).toBe(0);
    expect(w.ball.x).toBeGreaterThan(-40);
  });

  // Changed in M2 step 4: the ball now leaves after the contact delay, so the test steps through it before reading the ball.
  it('pass power grows with hold time, up to 22 m/s at 0.6 s', () => {
    const speedFor = (ticks: number) => {
      const w = new World();
      w.setActive(0, true);
      w.players[0]!.x = -45;
      w.ball.x = -44.6;
      w.ball.y = 0;
      for (let i = 0; i < ticks; i++) w.step([inp({ pass: true }), NO_INPUT]);
      w.step([NO_INPUT, NO_INPUT]);
      throughContact(w, 'pass');
      return Math.hypot(w.ball.vx, w.ball.vy);
    };
    expect(speedFor(36)).toBeGreaterThan(21.5);
    expect(speedFor(36)).toBeLessThanOrEqual(22.01);
    expect(speedFor(90)).toBeLessThanOrEqual(22.01);
    expect(speedFor(18)).toBeGreaterThan(speedFor(3));
  });

  // Changed in M2 step 4: the ball now leaves after the contact delay, so the test steps through it before reading the ball.
  it('shoot: 20 to 33 m/s with lift that grows; through is 2/3 of a pass; long flies at 30 degrees', () => {
    const kick = (button: 'shoot' | 'through' | 'long', ticks: number) => {
      const w = new World();
      w.setActive(0, true);
      w.players[0]!.x = -45;
      w.ball.x = -44.6;
      w.ball.y = 0;
      for (let i = 0; i < ticks; i++) w.step([inp({ [button]: true }), NO_INPUT]);
      w.step([NO_INPUT, NO_INPUT]);
      throughContact(w, button);
      return { h: Math.hypot(w.ball.vx, w.ball.vy), v: w.ball.vz };
    };
    const weak = kick('shoot', 3);
    const strong = kick('shoot', 48);
    expect(weak.h).toBeGreaterThanOrEqual(19.5);
    expect(strong.h).toBeCloseTo(33, 0);
    expect(strong.v / strong.h).toBeGreaterThan(weak.v / weak.h);
    expect(strong.v).toBeGreaterThan(0);
    const thr = kick('through', 36);
    expect(thr.h).toBeCloseTo((22 * 2) / 3, 0);
    const lng = kick('long', 48);
    const speed = Math.hypot(lng.h, lng.v);
    expect(speed).toBeCloseTo(26, 0);
    expect(Math.atan2(lng.v, lng.h)).toBeCloseTo((30 * Math.PI) / 180, 1); // one step of gravity has already acted
  });

  it('a kick with no ball nearby does nothing', () => {
    const w = new World();
    w.setActive(0, true);
    w.ball.x = 20;
    w.ball.y = 0;
    for (let i = 0; i < 20; i++) w.step([inp({ shoot: true }), NO_INPUT]);
    w.step([NO_INPUT, NO_INPUT]);
    expect(w.ball.vx).toBe(0);
  });

  it('feint: a quick sidestep of about 1 metre to the right of the facing direction', () => {
    const w = newWorld();
    const x0 = w.players[0]!.x;
    const y0 = w.players[0]!.y;
    w.feint(0, 1); // facing +x: right-hand side is -y (down the screen)
    runFor(w, 0.5);
    const p = w.players[0]!;
    expect(Math.hypot(p.x - x0, p.y - y0)).toBeCloseTo(1, 1);
    expect(p.y).toBeLessThan(y0 - 0.9);
    w.feint(0, -1);
    runFor(w, 0.5);
    expect(w.players[0]!.y).toBeCloseTo(y0, 1);
  });
});

describe('the kick timing (M2 step 4): the ball leaves after a contact delay', () => {
  it('a pass leaves exactly 6 steps (0.10 s) and a shot 8 steps (0.13 s) after the button is let go', () => {
    expect(contactSteps('pass')).toBe(6);
    expect(contactSteps('through')).toBe(6);
    expect(contactSteps('shoot')).toBe(8);
    expect(contactSteps('long')).toBe(8);
    for (const kind of ['pass', 'shoot', 'through', 'long'] as const) {
      const w = holding();
      runFor(w, 0.3, inp({ [kind]: true }));
      w.step([NO_INPUT, NO_INPUT]); // let go
      const letGo = w.steps - 1;
      expect(w.players[0]!.kick.active, kind).toBe(true);
      for (let i = 1; i < contactSteps(kind); i++) {
        w.step([NO_INPUT, NO_INPUT]);
        expect(w.ball.owner, `${kind} step ${i}`).toBe(0);
        expect(w.lastEvents.kicks, `${kind} step ${i}`).toBe(0);
      }
      w.step([NO_INPUT, NO_INPUT]);
      expect(w.ball.owner, kind).toBe(-1);
      expect(w.lastEvents.kicks, kind).toBe(1);
      expect(w.lastKick.step - letGo, kind).toBe(contactSteps(kind));
      expect(w.lastKick.player, kind).toBe(0);
      expect(w.players[0]!.kick.active, kind).toBe(false);
    }
  });

  it('direction and power are those fixed when the button is let go, whatever the stick and buttons do after', () => {
    const run = (after: SimInput) => {
      const w = holding();
      runFor(w, 1, inp({ x: 1 })); // jogging along +x with the ball
      runFor(w, 0.3, inp({ x: 1, pass: true }));
      w.step([inp({ y: 1 }), NO_INPUT]); // let go with the stick pointing up the screen: a pass sideways
      for (let i = 0; i < contactSteps('pass'); i++) w.step([after, NO_INPUT]);
      return w;
    };
    const plain = run(NO_INPUT);
    const busy = run(inp({ x: -1, y: -1, pass: true, shoot: true, sprint: 1 }));
    for (const w of [plain, busy]) {
      expect(w.ball.owner).toBe(-1);
      const v = Math.hypot(w.ball.vx, w.ball.vy);
      expect(Math.atan2(w.ball.vy, w.ball.vx)).toBeCloseTo(Math.PI / 2, 6);
      // 0.3 s of a 0.6 s pass charge: half power (the step that pressed counts too), less one step of rolling
      expect(v).toBeGreaterThan(SIM.kick.passMin + (SIM.kick.passMax - SIM.kick.passMin) * 0.45);
      expect(v).toBeLessThan(SIM.kick.passMin + (SIM.kick.passMax - SIM.kick.passMin) * 0.56);
    }
    expect(busy.ball.vx).toBeCloseTo(plain.ball.vx, 9);
    expect(busy.ball.vy).toBeCloseTo(plain.ball.vy, 9);
  });

  it('while the kick waits he keeps the ball, it eases to the kick spot beside his plant foot, and leaves from there', () => {
    for (const foot of ['right', 'left'] as const) {
      const w = holding();
      w.players[0]!.strongFoot = foot;
      runFor(w, 1, inp({ x: 1 }));
      runFor(w, 0.2, inp({ x: 1, shoot: true }));
      w.step([inp({ x: 1 }), NO_INPUT]);
      const p = w.players[0]!;
      let maxJump = 0;
      let last = { x: w.ball.x - p.x, y: w.ball.y - p.y };
      for (let i = 1; i < contactSteps('shoot'); i++) {
        w.step([inp({ x: 1 }), NO_INPUT]);
        expect(w.ball.owner).toBe(0);
        const rel = { x: w.ball.x - p.x, y: w.ball.y - p.y };
        maxJump = Math.max(maxJump, Math.hypot(rel.x - last.x, rel.y - last.y));
        last = rel;
      }
      const predicted = { x: p.kick.spotX, y: p.kick.spotY };
      w.step([inp({ x: 1 }), NO_INPUT]);
      // contact: ahead along the kick, to the kicking foot's side (right foot: -y here)
      const side = foot === 'right' ? -1 : 1;
      expect(w.lastKick.x - p.x).toBeCloseTo(SIM.kick.spotAhead, 9);
      expect(w.lastKick.y - p.y).toBeCloseTo(side * SIM.kick.spotSide, 9);
      expect(w.lastKick.foot).toBe(foot);
      // the prediction made one step before was exact (nothing changed)
      expect(Math.hypot(predicted.x - w.lastKick.x, predicted.y - w.lastKick.y)).toBeLessThan(1e-9);
      // eased, never jumping (it comes back from 0.7 m ahead at a jog)
      expect(maxJump).toBeLessThan(0.15);
      // and the flight starts from that spot: one step of flight from it
      const v = Math.hypot(w.ball.vx, w.ball.vy);
      expect(Math.hypot(w.ball.x - w.lastKick.x, w.ball.y - w.lastKick.y)).toBeLessThan(v * SIM.dt + 0.01);
    }
  });

  it('a tackle during the delay cancels the kick: the tackler keeps the ball and nothing flies', () => {
    const w = holding(true);
    runFor(w, 0.2, inp({ pass: true }));
    w.step([NO_INPUT, NO_INPUT]); // let go
    expect(w.players[0]!.kick.active).toBe(true);
    const p2 = w.players[1]!;
    p2.x = 1.4;
    p2.y = 0;
    p2.heading = Math.PI;
    w.ball.protect = 0;
    w.step([NO_INPUT, inp({ shoot: true })]); // tackled
    expect(w.ball.owner).toBe(1);
    expect(w.players[0]!.kick.active).toBe(false);
    for (let i = 0; i < 20; i++) w.step([NO_INPUT, inp({ shoot: true })]);
    expect(w.ball.owner).toBe(1);
    expect(w.lastKick.step).toBe(-1);
    expect(Math.hypot(w.ball.vx, w.ball.vy)).toBeLessThan(5);
  });

  it('a pass back the way he came at full sprint is a pass: the stick reversed on the release does not knock it loose', () => {
    const w = holding();
    runFor(w, 4, inp({ x: 1, sprint: 1 }));
    runFor(w, 0.1, inp({ x: 1, sprint: 1, pass: true }));
    w.step([inp({ x: -1, sprint: 1 }), NO_INPUT]); // let go, aiming back
    for (let i = 1; i < contactSteps('pass'); i++) {
      w.step([inp({ x: -1, sprint: 1 }), NO_INPUT]);
      expect(w.ball.owner).toBe(0);
    }
    w.step([inp({ x: -1, sprint: 1 }), NO_INPUT]);
    expect(w.lastKick.step).toBeGreaterThan(0);
    expect(w.ball.vx).toBeLessThan(-11);
    // and with no kick waiting, the same reversal is still a heavy touch
    const h = holding();
    runFor(h, 4, inp({ x: 1, sprint: 1 }));
    runFor(h, 0.1, inp({ x: -1, sprint: 1 }));
    expect(h.ball.owner).toBe(-1);
  });

  it('a loose ball within reach is kicked if it is still within reach at contact; one that rolls out of reach is not', () => {
    const setup = (ballV: number) => {
      const w = new World();
      w.setActive(0, true);
      w.players[1]!.x = 40;
      w.players[0]!.x = 0;
      w.players[0]!.y = 0;
      w.players[0]!.lockout = 1; // he cannot collect it, only kick it
      w.ball.x = 0.95;
      w.ball.y = 0;
      w.ball.vx = ballV;
      for (let i = 0; i < 3; i++) w.step([inp({ shoot: true }), NO_INPUT]);
      w.ball.x = 0.95;
      w.ball.vx = ballV;
      w.step([NO_INPUT, NO_INPUT]); // let go
      expect(w.players[0]!.kick.active).toBe(true);
      expect(w.players[0]!.kick.held).toBe(false);
      for (let i = 0; i < contactSteps('shoot'); i++) w.step([NO_INPUT, NO_INPUT]);
      return w;
    };
    const still = setup(0);
    expect(still.lastKick.step).toBeGreaterThan(0);
    expect(Math.hypot(still.ball.vx, still.ball.vy)).toBeGreaterThan(19.5);
    const away = setup(3); // 3 m/s away: over 1 m from him by contact
    expect(away.lastKick.step).toBe(-1);
    expect(away.players[0]!.kick.active).toBe(false);
    expect(away.ball.vx).toBeLessThan(3.1);
  });

  it('the kick turn: while the kick waits the stick does not steer him; he turns towards the kick at his own rate', () => {
    const w = holding();
    runFor(w, 1.5, inp({ x: 1 })); // jog along +x
    runFor(w, 0.1, inp({ x: 1, pass: true }));
    w.step([inp({ y: 1 }), NO_INPUT]); // let go aiming up the screen
    const h0 = w.players[0]!.heading;
    for (let i = 0; i < contactSteps('pass'); i++) w.step([inp({ x: 1, y: -1 }), NO_INPUT]); // the stick points elsewhere
    const h1 = w.players[0]!.heading;
    expect(h1).toBeGreaterThan(h0); // turned left, towards the pass, not down towards the stick
    expect(h1 - h0).toBeLessThanOrEqual(SIM.player.turnRateJog * SIM.dt * contactSteps('pass') + 1e-9);
  });
});

describe('determinism and input mapping', () => {
  function script(w: World): void {
    for (let i = 0; i < 60 * 20; i++) {
      const t = i * SIM.dt;
      const a = inp({
        x: Math.cos(t * 0.9),
        y: Math.sin(t * 1.3),
        sprint: (Math.sin(t) + 1) / 2,
        pass: i % 97 < 20,
        shoot: i % 211 < 40,
      });
      const b = inp({ x: Math.sin(t), y: -Math.cos(t * 0.7), long: i % 150 < 30 });
      if (i === 300) w.feint(0, 1);
      w.step([a, b]);
    }
  }

  it('the same input sequence gives exactly the same result twice', () => {
    const a = new World();
    const b = new World();
    for (const w of [a, b]) {
      w.setActive(0, true);
      w.setActive(1, true);
      script(w);
    }
    expect(JSON.stringify(a.snapshot())).toBe(JSON.stringify(b.snapshot()));
  });

  it('maps a state packet to simulation input', () => {
    const i = inputFromPad({ seq: 0, stickX: 127, stickY: -127, buttons: 0b10010, tilt: 64, rawTilt: 0, clock: 0 });
    expect(i.x).toBe(1);
    expect(i.y).toBe(-1);
    expect(i.shoot).toBe(true);
    expect(i.pass).toBe(false);
    expect(i.sprint).toBe(1); // the sprint button wins
    const c = inputFromPad({ seq: 0, stickX: 0, stickY: 0, buttons: 0, tilt: -127, rawTilt: 0, clock: 0 });
    expect(c.close).toBe(1);
    expect(c.sprint).toBe(0);
    const s = inputFromPad({ seq: 0, stickX: 0, stickY: 0, buttons: 0, tilt: 64, rawTilt: 0, clock: 0 });
    expect(s.sprint).toBeCloseTo(0.504, 2);
  });
});
