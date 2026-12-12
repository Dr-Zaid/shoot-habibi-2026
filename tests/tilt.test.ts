import { describe, expect, it } from 'vitest';
import { TILT_CONFIG, TiltProcessor, flatnessOf, landscapeSideFromAngle } from '../src/input/tilt';
import type { TiltOutput } from '../src/input/tilt';

const G = 9.81;
const rad = (d: number) => (d * Math.PI) / 180;

/** Gravity for a phone at `flat` degrees of flatness, rolled by `roll` degrees, as iPhone (sign -1) or Android (+1) reports it. */
function gravity(flat: number, roll = 0, sign: 1 | -1 = 1): [number, number, number] {
  const planar = G * Math.cos(rad(flat));
  return [sign * planar * Math.cos(rad(roll)), sign * planar * Math.sin(rad(roll)), sign * G * Math.sin(rad(flat))];
}

class Rig {
  t = 1000;
  p = new TiltProcessor();
  last!: TiltOutput;
  constructor(public sign: 1 | -1 = 1) {}
  hold(flat: number, ms = 800, roll = 0): TiltOutput {
    const end = this.t + ms;
    while (this.t < end) {
      this.t += 16;
      const [x, y, z] = gravity(flat, roll, this.sign);
      this.last = this.p.update(x, y, z, this.t);
    }
    return this.last;
  }
  neutral(flat: number) {
    this.hold(flat);
    return this.p.setNeutral();
  }
}

describe('flatness', () => {
  it('is 0 upright, 90 flat, and the same for both platform signs', () => {
    expect(flatnessOf(G, 0, 0)).toBeCloseTo(0);
    expect(flatnessOf(0, 0, G)).toBeCloseTo(90);
    expect(flatnessOf(...gravity(30, 0, 1))).toBeCloseTo(30);
    expect(flatnessOf(...gravity(30, 0, -1))).toBeCloseTo(30);
    expect(flatnessOf(-G, 0, 0)).toBeCloseTo(0); // other landscape side
  });
});

describe('neutral and the dead zone', () => {
  it('neutral gives 0', () => {
    const r = new Rig();
    expect(r.neutral(30).ok).toBe(true);
    const o = r.hold(30);
    expect(o.value).toBe(0);
    expect(o.delta).toBeCloseTo(0, 1);
    expect(o.sprint).toBe(0);
    expect(o.close).toBe(0);
  });

  it('refuses a neutral that is nearly flat', () => {
    const r = new Rig();
    r.hold(75);
    expect(r.p.setNeutral().ok).toBe(false);
    expect(r.p.neutral).toBe(0);
    r.hold(60);
    expect(r.p.setNeutral().ok).toBe(true);
  });

  it('nothing happens in the first 8 degrees either way', () => {
    const r = new Rig();
    r.neutral(30);
    expect(r.hold(37).value).toBe(0);
    expect(r.hold(22).value).toBe(0);
  });
});

describe('sprint', () => {
  it('starts past 8 degrees and ramps up to full at 25 (normal)', () => {
    const r = new Rig();
    r.neutral(20);
    const a = r.hold(20 + 9);
    expect(a.value).toBeGreaterThan(0);
    expect(a.sprint).toBeCloseTo((9 - 8) / 17, 1);
    expect(r.hold(20 + 16.5).sprint).toBeCloseTo(0.5, 1);
    const full = r.hold(20 + 25);
    expect(full.sprint).toBeCloseTo(1, 2);
    expect(full.value).toBe(127);
    expect(r.hold(20 + 40).value).toBe(127); // clamped
  });

  it('full sprint angle follows the sensitivity setting', () => {
    for (const [s, deg] of [['low', 40], ['normal', 25], ['high', 14]] as const) {
      const r = new Rig();
      r.p.sensitivity = s;
      r.neutral(20);
      expect(r.hold(20 + deg).sprint).toBeCloseTo(1, 2);
      expect(r.hold(20 + deg - 4).sprint).toBeLessThan(0.97);
    }
    expect(TILT_CONFIG.fullSprintAt).toEqual({ low: 40, normal: 25, high: 14 });
    expect(TILT_CONFIG.sprintStart).toEqual({ low: 10, normal: 8, high: 5 });
    expect(TILT_CONFIG.sprintStop).toEqual({ low: 8, normal: 6, high: 3 });
  });

  it('the dead zone scales with the sensitivity: 10, 8 and 5 degrees, stopping 2 degrees lower', () => {
    for (const [s, start] of [['low', 10], ['normal', 8], ['high', 5]] as const) {
      const r = new Rig();
      r.p.sensitivity = s;
      r.neutral(20);
      expect(r.hold(20 + start - 1).value, `${s} just inside the dead zone`).toBe(0);
      expect(r.hold(20 + start + 1).value, `${s} just past it`).toBeGreaterThan(0);
      expect(r.hold(20 + start - 1).value, `${s} between stop and start: still on`).toBeGreaterThan(0);
      expect(r.hold(20 + start - 3).value, `${s} under the stop threshold`).toBe(0);
    }
  });

  it('the three settings feel different: at 20 degrees past neutral they give clearly different amounts', () => {
    const at = (s: 'low' | 'normal' | 'high') => {
      const r = new Rig();
      r.p.sensitivity = s;
      r.neutral(20);
      return r.hold(40).sprint;
    };
    expect(at('low')).toBeLessThan(0.4);
    expect(at('normal')).toBeGreaterThan(0.6);
    expect(at('normal')).toBeLessThan(0.8);
    expect(at('high')).toBe(1);
  });

  it('has hysteresis: on at 8, stays on until under 6', () => {
    const r = new Rig();
    r.neutral(20);
    expect(r.hold(20 + 7).value).toBe(0); // not yet
    expect(r.hold(20 + 9).value).toBeGreaterThan(0); // on
    expect(r.hold(20 + 7).value).toBeGreaterThan(0); // between 6 and 8: still on
    expect(r.hold(20 + 5.5).value).toBe(0); // under 6: off
    expect(r.hold(20 + 7).value).toBe(0); // and it needs 8 again
  });

  it('smooths a shaky hand', () => {
    const r = new Rig();
    r.neutral(20);
    // jitter of +-6 degrees around +7 degrees: the smoothed value must not cross 8
    let on = 0;
    for (let i = 0; i < 120; i++) {
      r.t += 16;
      const [x, y, z] = gravity(20 + 7 + (i % 2 === 0 ? 6 : -6), 0, 1);
      if (r.p.update(x, y, z, r.t).value > 0) on++;
    }
    expect(on).toBe(0);
  });
});

describe('close control', () => {
  it('starts past -10, stays until above -8, full at -25', () => {
    const r = new Rig();
    r.neutral(40);
    expect(r.hold(40 - 9).value).toBe(0);
    expect(r.hold(40 - 11).value).toBeLessThan(0);
    expect(r.hold(40 - 9).value).toBeLessThan(0); // between -10 and -8: still on
    expect(r.hold(40 - 7).value).toBe(0);
    const full = r.hold(40 - 25);
    expect(full.close).toBeCloseTo(1, 2);
    expect(full.value).toBe(-127);
    expect(r.hold(40 - 17.5).close).toBeCloseTo(0.5, 1);
  });
});

describe('platforms and landscape sides', () => {
  it('iPhone (negative) and Android (positive) signs give the same output', () => {
    const a = new Rig(1);
    const b = new Rig(-1);
    a.neutral(25);
    b.neutral(25);
    for (const f of [25, 40, 52, 10, 25]) {
      expect(b.hold(f).value).toBe(a.hold(f).value);
    }
  });

  it('works the same with the phone turned the other way round (x flips)', () => {
    const a = new Rig();
    a.neutral(25);
    const mirrored = new TiltProcessor();
    let t = 0;
    for (let i = 0; i < 60; i++) {
      t += 16;
      const [x, y, z] = gravity(25);
      mirrored.update(-x, -y, z, t);
    }
    mirrored.setNeutral();
    let out!: TiltOutput;
    for (let i = 0; i < 60; i++) {
      t += 16;
      const [x, y, z] = gravity(55);
      out = mirrored.update(-x, -y, z, t);
    }
    expect(out.value).toBe(127);
  });

  it('maps the screen angle to a landscape side', () => {
    expect(landscapeSideFromAngle(90)).toBe(1);
    expect(landscapeSideFromAngle(270)).toBe(-1);
    expect(landscapeSideFromAngle(-90)).toBe(-1);
    expect(landscapeSideFromAngle(0)).toBe(1);
  });
});

describe('twist (feint)', () => {
  function twist(rig: Rig, from: number, to: number, ms: number, flat = 30): number {
    const steps = Math.round(ms / 16);
    let fired = 0;
    for (let i = 1; i <= steps; i++) {
      rig.t += 16;
      const [x, y, z] = gravity(flat, from + ((to - from) * i) / steps, rig.sign);
      const o = rig.p.update(x, y, z, rig.t);
      if (o.feint !== 0) fired = fired === 0 ? o.feint : fired;
    }
    return fired;
  }

  it('fires on a quick roll of more than 18 degrees, in the roll direction', () => {
    const r = new Rig();
    r.neutral(30);
    expect(twist(r, 0, 40, 120)).toBe(1);
    r.hold(30, 800, 40);
    expect(twist(r, 40, 0, 120)).toBe(-1);
  });

  it('multiplies the direction by the landscape side', () => {
    const r = new Rig();
    r.p.landscapeSide = -1;
    r.neutral(30);
    expect(twist(r, 0, 40, 120)).toBe(-1);
  });

  it('does not fire for a small or a slow roll', () => {
    const r = new Rig();
    r.neutral(30);
    expect(twist(r, 0, 12, 100)).toBe(0); // too small
    r.hold(30, 800, 12);
    expect(twist(r, 12, 72, 1500)).toBe(0); // too slow
  });

  it('has a 500 ms cooldown', () => {
    const r = new Rig();
    r.neutral(30);
    expect(twist(r, 0, 40, 100)).toBe(1);
    expect(twist(r, 40, 0, 100)).toBe(0); // 100 ms later: still cooling down
    r.hold(30, 600);
    expect(twist(r, 0, 40, 100)).toBe(1);
  });

  it('unwraps the roll across +-180 (the other landscape side)', () => {
    const r = new Rig();
    r.neutral(30);
    r.hold(30, 800, 170);
    expect(twist(r, 170, 205, 120)).toBe(1); // 170 -> 205 passes through 180 / -155
  });

  it('is silent when the phone is nearly flat (roll is noise)', () => {
    const r = new Rig();
    r.neutral(30);
    expect(twist(r, 0, 60, 100, 88)).toBe(0);
  });

  it('works with iPhone signs', () => {
    const r = new Rig(-1);
    r.neutral(30);
    expect(twist(r, 0, 40, 120)).toBe(1);
  });
});
