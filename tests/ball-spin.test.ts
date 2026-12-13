import { describe, expect, it } from 'vitest';
import { loftFor, AIM } from '../src/sim/aim';
import { headedIn, predictCrossing } from '../src/sim/ai/keeper';
import { flight, kickAt, longLanding, planLong, planPass, planShot, HOLD_STEPS, launchSpeeds, powerOfSteps } from '../src/sim/ai/kickmath';
import { liftCoefficient, passLaunchSpeed, passSpeedAfter, passTime, pathOf, setRolling, slipSpeed, stepMotion, type BallMotion } from '../src/sim/ballphysics';
import { SIM } from '../src/sim/config';
import { Rng } from '../src/sim/rng';
import { shotBackspin, strike, type KickStyle } from '../src/sim/strike';
import { NO_INPUT, World, type KickKind } from '../src/sim/world';

/**
 * The spin of the ball against the measurements in docs/research.md 10.2: the curl, the dip, the float, the bounce and the skid; and that
 * everything that predicts the ball puts it where the world puts it. The expected numbers are written from the research, not from a run.
 */

const R = SIM.ball.radius;
const deg = Math.PI / 180;

/** A world with nobody on the pitch and the ball sent along +x from the middle of the left half. */
function free(v: Partial<BallMotion>): World {
  const w = new World();
  w.setActive(0, false);
  Object.assign(w.ball, { x: -40, y: 0, z: R }, v);
  return w;
}
const step = (w: World) => w.step([NO_INPUT, NO_INPUT]);

/** Plays until the ball has gone `dist` m along x: the time, the sideways place (left is +) and the height there. */
function over(w: World, dist: number): { t: number; left: number; z: number } {
  const x0 = w.ball.x;
  let t = 0;
  while (w.ball.x - x0 < dist && t < 6) {
    step(w);
    t += SIM.dt;
  }
  return { t, left: w.ball.y, z: w.ball.z };
}

describe('the push of the spin (Magnus): the measured points', () => {
  it('lift coefficient: 0 at spin share 0.05, 0.32 at 0.43 (Carre), about 0.35 at 0.5 and levelling off (Goff and Carre)', () => {
    expect(liftCoefficient(0.05)).toBe(0);
    expect(liftCoefficient(0.43)).toBeGreaterThan(0.3);
    expect(liftCoefficient(0.43)).toBeLessThan(0.34);
    expect(liftCoefficient(0.5)).toBeGreaterThan(0.32);
    expect(liftCoefficient(0.5)).toBeLessThan(0.37);
    expect(liftCoefficient(1) - liftCoefficient(0.6)).toBeLessThan(0.04);
  });

  it('the curling kick (18.5 m/s, 64 rad/s or 610 turns a minute) starts to bend at about 5.8 m/s2, takes about 1.4 s to the goal and bends metres', () => {
    const first = free({ z: 1, vx: 18.5, wz: 64 });
    step(first);
    expect(first.ball.vy / SIM.dt).toBeGreaterThan(5.2);
    expect(first.ball.vy / SIM.dt).toBeLessThan(6.4);
    const up = 16 * deg;
    const r = over(free({ vx: 18.5 * Math.cos(up), vz: 18.5 * Math.sin(up), wz: 64 }), Math.hypot(18, 6));
    expect(r.t).toBeGreaterThan(1.2);
    expect(r.t).toBeLessThan(1.5);
    expect(r.left).toBeGreaterThan(2.5);
    expect(r.left).toBeLessThan(4.5);
  });

  it('the curved kicks of Whiteside (19.2 m/s, 36.4 rad/s, axis 62.6 degrees up): they bent 1.49 m back from their widest point in 20.12 m, so the whole bend is that or more, and not twice it', () => {
    const up = 16 * deg;
    const r = over(free({ vx: 19.2 * Math.cos(up), vz: 19.2 * Math.sin(up), wz: 36.4 * Math.sin(62.6 * deg), wy: -36.4 * Math.cos(62.6 * deg) }), 20.12);
    expect(r.left).toBeGreaterThan(1.49);
    expect(r.left).toBeLessThan(2.98);
  });

  it('a ball struck through its middle (26 m/s, 12 rad/s) flies almost straight and takes about 0.9 s', () => {
    const up = 9 * deg;
    const r = over(free({ vx: 26 * Math.cos(up), vz: 26 * Math.sin(up), wz: 12 }), Math.hypot(18, 6));
    expect(Math.abs(r.left)).toBeLessThan(0.15);
    expect(r.t).toBeGreaterThan(0.75);
    expect(r.t).toBeLessThan(0.98);
  });

  it('positive sidespin bends to the left of its way whichever way it goes, and the other spin the same to the right', () => {
    for (const a of [0, 1, 2.5, -2]) {
      for (const s of [1, -1]) {
        const m: BallMotion = { x: 0, y: 0, z: 2, vx: 20 * Math.cos(a), vy: 20 * Math.sin(a), vz: 0, wx: 0, wy: 0, wz: 50 * s };
        for (let i = 0; i < 120; i++) stepMotion(m, SIM.dt / SIM.ball.substeps);
        expect(Math.sign(Math.cos(a) * m.y - Math.sin(a) * m.x)).toBe(s);
      }
    }
  });

  it('topspin dips, backspin floats: from the same kick the dipping ball is a metre and more lower at 20 m and the floating one a metre and more higher', () => {
    const up = 20 * deg;
    const kick = (wy: number) => over(free({ vx: 24 * Math.cos(up), vz: 24 * Math.sin(up), wy }), 20).z;
    expect(kick(0) - kick(50)).toBeGreaterThan(1);
    expect(kick(-50) - kick(0)).toBeGreaterThan(1);
  });

  it('the spin hardly dies in the air: a curling kick keeps 95 to 99.5 percent of it over 20 m', () => {
    const w = free({ z: 1.5, vx: 18, vz: 5, wz: 64 });
    over(w, 20);
    expect(w.ball.wz / 64).toBeGreaterThan(0.95);
    expect(w.ball.wz / 64).toBeLessThan(0.995);
  });
});

describe('landing: skid and grip', () => {
  /** One bounce: a ball arriving at `speed` at `angle` degrees below level with this much spin about +y (topspin positive). Returns it just after. */
  function bounce(speed: number, angle: number, wy: number): { vx: number; vz: number; wy: number } {
    const m: BallMotion = { x: 0, y: 0, z: R + 1e-4, vx: speed * Math.cos(angle * deg), vy: 0, vz: -speed * Math.sin(angle * deg), wx: 0, wy, wz: 0 };
    expect(stepMotion(m, 1e-4)).toBe(true);
    return m;
  }

  it('without spin at 50 km/h and 30 degrees it grips: it leaves rolling, with three fifths of its speed along the ground (a thin shell)', () => {
    const v = 50 / 3.6;
    const b = bounce(v, 30, 0);
    expect(b.vx / (v * Math.cos(30 * deg))).toBeCloseTo(0.6, 2);
    expect(b.wy * R).toBeCloseTo(b.vx, 6);
  });

  it('coming in flat it skids: it loses only what friction can take, and does not roll yet', () => {
    const v = 25;
    const b = bounce(v, 6, 0);
    const down = v * Math.sin(6 * deg);
    const taken = SIM.ball.friction * (1 + Math.sqrt(SIM.ball.bounceHeightKeep)) * down;
    expect(v * Math.cos(6 * deg) - b.vx).toBeCloseTo(taken, 1);
    expect(b.wy * R).toBeLessThan(b.vx * 0.9);
  });

  it('backspin checks it and topspin kicks it on', () => {
    const along = 14 * Math.cos(35 * deg);
    const none = bounce(14, 35, 0).vx;
    const back = bounce(14, 35, -50).vx;
    const top = bounce(14, 35, (1.6 * along) / R).vx;
    expect(back).toBeLessThan(none - 1.5);
    expect(top).toBeGreaterThan(along); // spinning faster than it rolls: the grass throws it forward
  });

  it('enough backspin on a steep, slow ball brings it back', () => {
    expect(bounce(9, 65, -90).vx).toBeLessThan(0);
  });

  it('a bounce never makes energy, whatever the spin', () => {
    const rng = new Rng(5);
    const energy = (m: BallMotion) => m.vx ** 2 + m.vy ** 2 + m.vz ** 2 + SIM.ball.inertia * R * R * (m.wx ** 2 + m.wy ** 2 + m.wz ** 2);
    for (let i = 0; i < 400; i++) {
      const m: BallMotion = { x: 0, y: 0, z: R + 1e-5, vx: rng.range(-30, 30), vy: rng.range(-30, 30), vz: -rng.range(1, 20), wx: rng.range(-90, 90), wy: rng.range(-90, 90), wz: rng.range(-90, 90) };
      const before = energy(m);
      stepMotion(m, 1e-5);
      expect(energy(m)).toBeLessThanOrEqual(before + 0.05);
    }
  });

  it('a ball sliding along the grass slows quickly, then rolls: about three fifths of the speed are left when it grips', () => {
    const m: BallMotion = { x: 0, y: 0, z: R, vx: 12, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0 };
    let t = 0;
    while (slipSpeed(m) > 1e-3 && t < 5) {
      stepMotion(m, SIM.dt / SIM.ball.substeps);
      t += SIM.dt / SIM.ball.substeps;
    }
    // the air takes a little as well, so a little under 7.2
    expect(m.vx).toBeGreaterThan(6);
    expect(m.vx).toBeLessThan(7.3);
    expect(t).toBeGreaterThan(0.5);
    expect(t).toBeLessThan(1.1);
    expect(m.wy * R).toBeCloseTo(m.vx, 6);
  });

  it('a rolling ball stays rolling and straight', () => {
    const m: BallMotion = { x: 0, y: 0, z: R, vx: 9, vy: 4, vz: 0, wx: 0, wy: 0, wz: 0 };
    setRolling(m);
    for (let i = 0; i < 600; i++) {
      stepMotion(m, SIM.dt / SIM.ball.substeps);
      expect(slipSpeed(m)).toBeLessThan(1e-3);
    }
    expect(m.y / m.x).toBeCloseTo(4 / 9, 6);
    expect(m.z).toBe(R);
  });
});

// ------------------------------------------------------------------ the kicks

/** Player 0 at the place given strikes a ball at his feet along +x with this button held for `hold` s, in a world with nobody else. */
function struck(kind: KickKind, hold: number, style: KickStyle = 'plain', x = -20): World {
  const w = new World();
  w.setActive(0, true);
  w.placePlayer(0, x, 0, 0);
  w.placeBall(x + 0.45, 0);
  w.strikeStyle[0] = style;
  step(w);
  const down = { ...NO_INPUT, [kind]: true };
  for (let i = 0; i < Math.round(hold / SIM.dt); i++) w.step([down, NO_INPUT]);
  for (let i = 0; i < 30 && w.lastKick.step < 0; i++) step(w);
  expect(w.lastKick.step).toBeGreaterThanOrEqual(0);
  return w;
}

describe('a kick gives the spin its contact would give', () => {
  it('plain shot: backspin, about 20 rad/s at 22 m/s and about 12 at 26 (measured), less the harder it is hit', () => {
    expect(shotBackspin(22)).toBeGreaterThan(17);
    expect(shotBackspin(22)).toBeLessThan(22.6);
    expect(Math.abs(shotBackspin(26) - 12)).toBeLessThan(2);
    const w = struck('shoot', 0.4);
    expect(w.ball.wy).toBeLessThan(-8); // along +x backspin is -y
    expect(w.ball.wz).toBe(0);
  });

  it('ground pass: topspin, a little less than rolling; after a short skid it rolls', () => {
    const w = struck('pass', 0.3);
    const v0 = w.ball.vx;
    expect(w.ball.wy * R).toBeGreaterThan(0.75 * v0);
    expect(slipSpeed(w.ball)).toBeGreaterThan(0.5);
    for (let i = 0; i < 40; i++) step(w);
    expect(slipSpeed(w.ball)).toBeLessThan(1e-3);
    expect(w.ball.x - w.lastKick.x).toBeGreaterThan(5);
  });

  it('lofted ball: backspin, so it carries further than the same kick without spin', () => {
    const w = struck('long', 0.4);
    expect(w.ball.wy).toBeLessThan(-15);
    const { h, vz, back } = strike('long', 0.5);
    const land = (b: number) => {
      let d = 0;
      flight(h, vz, 5, (_t, dd, _z, _h, bounced) => {
        d = dd;
        return bounced;
      }, { back: b });
      return d;
    };
    expect(land(back)).toBeGreaterThan(land(0) + 2);
  });

  it('dip and chip (practice): the dip clears a wall at 9.15 m and is back under the bar at 20 m, where the same kick without spin goes over; the chip goes up over a man 4 m away and stops soon after it lands', () => {
    const d = strike('shoot', 0.5, SIM.kick.shootMax, 'dip');
    const at = (dist: number, back: number) => {
      let z = 0;
      flight(d.h, d.vz, 3, (_t, dd, zz) => {
        z = zz;
        return dd >= dist;
      }, { back });
      return z;
    };
    expect(at(9.15, d.back)).toBeGreaterThan(1.95 + R);
    expect(at(20, d.back)).toBeLessThan(SIM.goal.height);
    expect(at(20, 0)).toBeGreaterThan(SIM.goal.height);

    const w = struck('shoot', 0.3, 'chip');
    const r = over(w, 4 - (w.ball.x - w.lastKick.x));
    expect(r.z).toBeGreaterThan(1.95 + R);
    let landed = NaN;
    for (let i = 0; i < 400; i++) {
      step(w);
      if (Number.isNaN(landed) && w.ball.z <= R + 0.02) landed = w.ball.x;
    }
    expect(w.ball.x - landed).toBeLessThan(0.75 * (landed - w.lastKick.x));
  });

  it('a match never uses them: without the practice setting every shot is plain', () => {
    expect(new World().strikeStyle.length).toBe(0);
    expect(struck('shoot', 0.4).ball.wy).toBeLessThan(0);
  });
});

// ------------------------------------------------------------------ the predictions

describe('whoever predicts the ball sees the ball that flies', () => {
  const KICKS: Array<[string, KickKind, KickStyle]> = [
    ['a plain shot', 'shoot', 'plain'],
    ['a curled shot', 'shoot', 'curl'],
    ['a dipping shot', 'shoot', 'dip'],
    ['a chip', 'shoot', 'chip'],
    ['a lofted ball', 'long', 'plain'],
    ['a ground pass', 'pass', 'plain'],
    ['a through ball', 'through', 'plain'],
  ];

  it.each(KICKS)('%s: the path is exactly the world\'s, bounces, skid and roll included, for 4 seconds', (_n, kind, style) => {
    const w = struck(kind, 0.35, style, -45);
    const path = pathOf(w.ball);
    for (let i = 1; i <= 240; i++) {
      step(w);
      path.upTo(i);
      if (Math.abs(w.ball.x) > 52 || Math.abs(w.ball.y) > 33) break;
      expect(path.x[i]).toBe(w.ball.x);
      expect(path.y[i]).toBe(w.ball.y);
      expect(path.z[i]).toBe(w.ball.z);
    }
  });

  it.each(KICKS.slice(0, 5))('%s: the keeper\'s look ahead puts it through the goal line within 3 cm of where it goes', (_n, kind, style) => {
    const w = struck(kind, 0.35, style, 34);
    const plane = 51;
    const c = predictCrossing(w.ball, plane, 4);
    expect(c).not.toBeNull();
    let before = { ...w.ball };
    let t = 0;
    while (w.ball.x < plane && t < 4) {
      before = { ...w.ball };
      step(w);
      t += SIM.dt;
    }
    const f = (plane - before.x) / (w.ball.x - before.x);
    expect(Math.abs(c!.y - (before.y + (w.ball.y - before.y) * f))).toBeLessThan(0.03);
    expect(Math.abs(c!.z - (before.z + (w.ball.z - before.z) * f))).toBeLessThan(0.03);
    expect(Math.abs(c!.t - (t - SIM.dt + f * SIM.dt))).toBeLessThan(1e-6);
  });

  it('headedIn follows the curl: a shot that starts wide and bends in is on target, the same shot without spin is not', () => {
    const b: BallMotion = { x: 34, y: -4.9, z: R, vx: 20, vy: 0, vz: 4.5, wx: 0, wy: 0, wz: 64 };
    expect(headedIn(b, 52.5)).toBe(true);
    expect(headedIn({ ...b, wz: 0 }, 52.5)).toBe(false);
  });

  it('a ground pass takes the time, and has the speed, that the pass tables say', () => {
    for (const hold of [0.02, 0.2, 0.4, 0.6]) {
      const w = struck('pass', hold, 'plain', -45);
      const v0 = launchSpeeds('pass', Math.min(1, Math.round(hold / SIM.dt) * SIM.dt / SIM.kick.passHold)).h;
      const x0 = w.lastKick.x;
      let n = 1; // the launching step has moved it once
      for (const d of [3, 8, 15, 25]) {
        if (!Number.isFinite(passTime(v0, d))) break;
        while (w.ball.x - x0 < d && n < 900) {
          step(w);
          n++;
        }
        const late = (w.ball.x - x0 - d) / Math.max(0.5, w.ball.vx);
        expect(Math.abs(n * SIM.dt - late - passTime(v0, d))).toBeLessThan(0.05);
        expect(Math.abs(w.ball.vx - passSpeedAfter(v0, w.ball.x - x0))).toBeLessThan(0.15);
      }
    }
    for (const arrive of [4, 8, 12]) for (const d of [5, 15, 30]) expect(passSpeedAfter(passLaunchSpeed(arrive, d), d)).toBeCloseTo(arrive, 2);
  });

  it('the computer\'s pass, loft and shot land where they were planned, struck in the world', () => {
    const me = { x: 0, y: 0, heading: 0, speed: 0, strongFoot: 'right' as const };
    const go = (kind: KickKind, steps: number, dx: number, dy: number, at: { x: number; y: number }) => {
      const w = new World();
      w.setActive(0, true);
      w.placePlayer(0, at.x, at.y, 0);
      w.placeBall(at.x + 0.45, at.y);
      step(w);
      for (let i = 0; i < steps; i++) w.step([{ ...NO_INPUT, [kind]: true }, NO_INPUT]);
      w.step([{ ...NO_INPUT, x: dx, y: dy }, NO_INPUT]);
      for (let i = 0; i < 30 && w.lastKick.step < 0; i++) step(w);
      w.setActive(0, false);
      return w;
    };
    const pass = planPass(me, 18, 6, 0, 0);
    expect(pass.feasible).toBe(true);
    const p = go('pass', pass.steps, pass.dx, pass.dy, me);
    let best = Infinity;
    for (let i = 0; i < 300; i++) {
      best = Math.min(best, Math.hypot(p.ball.x - 18, p.ball.y - 6));
      step(p);
    }
    expect(best).toBeLessThan(0.35);

    const loft = planLong(me, 30, -8, 0, 0);
    expect(loft.feasible).toBe(true);
    const l = go('long', loft.steps, loft.dx, loft.dy, me);
    // until it has come down: the step on which it turns from falling to rising (or lies still)
    for (let i = 0, vz = 1; i < 400 && !(vz < 0 && l.ball.vz >= 0); i++) {
      vz = l.ball.vz;
      step(l);
    }
    expect(Math.hypot(l.ball.x - 30, l.ball.y + 8)).toBeLessThan(1.6);
    expect(Math.abs(longLanding(loft.steps).d - loft.distance)).toBeLessThan(1.5);

    const from = { ...me, x: 52.5 - 17, y: 3 };
    const shot = planShot(from, 52.5, -2.6);
    expect(shot.feasible).toBe(true);
    const s = go('shoot', shot.steps, shot.dx, shot.dy, from);
    const c = predictCrossing(s.ball, 52.5, 3)!;
    expect(Math.abs(c.y + 2.6)).toBeLessThan(0.2);
    expect(c.z).toBeGreaterThan(0.1);
    expect(c.z).toBeLessThan(1.8);
    expect(Math.abs(kickAt('shoot', shot.steps, shot.distance)!.z - c.z)).toBeLessThan(0.1);
    expect(powerOfSteps('shoot', HOLD_STEPS.shoot)).toBe(1);
  });

  it('the aim solver counts the spin in: the loft it gives puts a plain and a curled shot through the height asked for', () => {
    for (const curl of [0, AIM.curlSpin]) {
      for (const z of [0.5, 1.5, 2.2]) {
        const h = 24;
        const vz = loftFor(h, 18, z, curl);
        const c = predictCrossing({ x: 0, y: 0, z: R, vx: h, vy: 0, vz, wx: 0, wy: -shotBackspin(h), wz: curl }, 18, 3)!;
        expect(Math.abs(c.z - z)).toBeLessThan(0.15);
      }
    }
  });
});
