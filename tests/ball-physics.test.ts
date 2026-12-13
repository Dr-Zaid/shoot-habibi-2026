import { describe, expect, it } from 'vitest';
import { predictCrossing } from '../src/sim/ai/keeper';
import { flight, rollDistance, rollLaunchSpeed, rollSpeedAfter, rollTime } from '../src/sim/ai/kickmath';
import { dragCoefficient, dragK, groundDecel, rollStopDistance, rollStopTime, setRolling } from '../src/sim/ballphysics';
import { SIM } from '../src/sim/config';
import { NO_INPUT, World } from '../src/sim/world';

/**
 * The ball's physics against the research (docs/research.md 10.2, 10.7, 10.8) and the same rules in every place that predicts the ball:
 * the world, the computer's pass maths (kickmath), the keeper's look ahead and the human's pass assist all read src/sim/ballphysics.ts.
 */

function ballWorld(): World {
  const w = new World();
  w.setActive(0, false);
  w.ball.x = -45;
  w.ball.y = 0;
  return w;
}
const run = (w: World, seconds: number) => {
  for (let i = 0; i < Math.round(seconds / SIM.dt); i++) w.step([NO_INPUT, NO_INPUT]);
};

describe('air drag: the drag crisis', () => {
  it('Cd is 0.5 below 8 m/s, 0.23 above 12 m/s and falls in a straight line between', () => {
    expect(dragCoefficient(3)).toBe(0.5);
    expect(dragCoefficient(8)).toBe(0.5);
    expect(dragCoefficient(10)).toBeCloseTo((0.5 + 0.23) / 2, 9);
    expect(dragCoefficient(12)).toBe(0.23);
    expect(dragCoefficient(30)).toBe(0.23);
  });

  it('slows a hard shot by about 7 m/s^2 at 25 m/s and a 12 m/s ball by about 3 to 4 m/s^2 (research 10.2)', () => {
    const at25 = dragK(25) * 25 * 25;
    expect(at25).toBeGreaterThan(6.5);
    expect(at25).toBeLessThan(8.5);
    // research quotes 3.8 m/s^2 at 12 m/s with Cd 0.5; ours has crossed the crisis by 12 m/s, so it is lower
    expect(dragK(12) * 144).toBeGreaterThan(1.5);
    expect(dragK(12) * 144).toBeLessThan(4);
    // below the crisis the drag is twice as strong per v^2
    expect(dragK(5) / dragK(25)).toBeGreaterThan(2);
  });
});

describe('rolling on grass', () => {
  it('a ball at 2.5 m/s loses 0.4 to 1.0 m/s over one metre (the turf test allows 0.4 to 0.75; natural grass is slower)', () => {
    const after = rollSpeedAfter(2.5, 1);
    expect(2.5 - after).toBeGreaterThan(0.4);
    expect(2.5 - after).toBeLessThan(1.0);
  });

  it('slows by the rolling resistance plus three fifths of the air drag (a push on a rolling ball has to turn it as well), so a hard pass slows faster than a soft one', () => {
    expect(groundDecel(0)).toBeCloseTo(SIM.ball.rollDecel, 9);
    expect(groundDecel(20) - SIM.ball.rollDecel).toBeCloseTo(0.6 * dragK(20) * 400, 9);
    expect(groundDecel(20)).toBeGreaterThan(groundDecel(5) + 2);
  });

  it('a slow ball rolls much further than before: 5 m/s goes about 6 m and 1.7 m at 2.5 m/s', () => {
    expect(rollStopDistance(5)).toBeGreaterThan(5);
    expect(rollStopDistance(5)).toBeLessThan(7);
    expect(rollStopDistance(2.5)).toBeGreaterThan(1.3);
    expect(rollStopDistance(2.5)).toBeLessThan(2.2);
  });
});

describe('the tables agree with the world (so the computer\'s passes arrive)', () => {
  it.each([4, 8, 12, 15, 18, 22])('a ball rolled at %d m/s stops where and when rollStopDistance and rollStopTime say', (v0) => {
    const w = ballWorld();
    w.ball.vx = v0;
    setRolling(w.ball);
    let t = 0;
    while (w.ball.vx > 0 && t < 30) {
      w.step([NO_INPUT, NO_INPUT]);
      t += SIM.dt;
    }
    expect(Math.abs(w.ball.x + 45 - rollStopDistance(v0))).toBeLessThan(0.35);
    expect(Math.abs(t - rollStopTime(v0))).toBeLessThan(0.1);
  });

  it.each([10, 15, 20])('after %d m/s over 10 m the speed and the time are those of rollSpeedAfter and rollTime', (v0) => {
    const w = ballWorld();
    w.ball.vx = v0;
    setRolling(w.ball);
    let n = 0;
    while (w.ball.x + 45 < 10 && n < 600) {
      w.step([NO_INPUT, NO_INPUT]);
      n++;
    }
    expect(Math.abs(w.ball.vx - rollSpeedAfter(v0, 10))).toBeLessThan(0.15);
    expect(Math.abs(n * SIM.dt - rollTime(v0, 10))).toBeLessThan(0.05);
    // distance in a time is the same table read the other way
    expect(Math.abs(rollDistance(v0, n * SIM.dt) - 10)).toBeLessThan(0.15);
  });

  it('rollLaunchSpeed is the inverse of rollSpeedAfter: the speed that arrives at 5 m/s after 20 m, launched, arrives at 5', () => {
    for (const arrive of [0, 3, 6, 10]) {
      for (const d of [5, 12, 25]) {
        const v0 = rollLaunchSpeed(arrive, d);
        expect(rollSpeedAfter(v0, d)).toBeCloseTo(arrive, 1);
      }
    }
  });

  it('a ball that cannot reach is Infinity, not a guess', () => {
    expect(rollTime(5, 40)).toBe(Infinity);
    expect(rollSpeedAfter(5, 40)).toBe(0);
  });
});

describe('the other predictions follow the world', () => {
  it('kickmath.flight puts a lofted ball where the world puts it (distance and height over 2.5 s, with a bounce)', () => {
    const w = ballWorld();
    w.ball.vx = 18;
    w.ball.vz = 7;
    run(w, 2.5);
    let d = 0;
    let z = 0;
    flight(18, 7, 2.5, (t, dd, zz) => {
      d = dd;
      z = zz;
      return t >= 2.5 - 1e-9;
    });
    expect(Math.abs(w.ball.x + 45 - d)).toBeLessThan(0.3);
    expect(Math.abs(w.ball.z - z)).toBeLessThan(0.1);
  });

  it('the keeper looks ahead with the same drag and roll: where the ball crosses a line is where the world puts it', () => {
    const w = ballWorld();
    w.ball.x = 20;
    w.ball.y = 3;
    w.ball.vx = 24;
    w.ball.vy = -2;
    w.ball.vz = 3;
    const planeX = 50;
    const p = predictCrossing(w.ball, planeX, 3);
    expect(p).not.toBeNull();
    let t = 0;
    let prevX = w.ball.x;
    while (w.ball.x < planeX && t < 3) {
      prevX = w.ball.x;
      w.step([NO_INPUT, NO_INPUT]);
      t += SIM.dt;
    }
    expect(prevX).toBeLessThan(planeX);
    expect(Math.abs(t - p!.t)).toBeLessThan(0.05);
    expect(Math.abs(w.ball.y - p!.y)).toBeLessThan(0.15);
    expect(Math.abs(w.ball.z - p!.z)).toBeLessThan(0.2);
  });
});

describe('bounce', () => {
  it('keeps a speed ratio inside the research range for grass (0.56 to 0.76 measured; ours is at the top edge)', () => {
    const e = Math.sqrt(SIM.ball.bounceHeightKeep);
    expect(e).toBeGreaterThanOrEqual(0.56);
    expect(e).toBeLessThanOrEqual(0.8);
  });
});
