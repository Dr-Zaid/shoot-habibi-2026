/**
 * Tilt maths. Pure: no browser APIs and no clock. The caller passes a timestamp in ms.
 *
 * Input is the gravity vector from `devicemotion.accelerationIncludingGravity`
 * (device axes: x to the right of the portrait screen, y towards its top, z out of the screen).
 * It is NOT computed from deviceorientation beta/gamma: held in landscape, gamma hits its
 * plus or minus 90 limit and flips exactly in the "lift towards you" range.
 *
 * Flatness = 0 with the screen upright, 90 with the phone flat on a table. Taking absolute
 * values makes it the same on iPhone and Android (opposite signs) and in either landscape.
 */

export type Sensitivity = 'low' | 'normal' | 'high';

/** Every threshold lives here. These are starting values: Milestone 1 exists to find the right ones. */
export const TILT_CONFIG = {
  /** Time constant of the gravity smoothing, ms. */
  smoothMs: 90,
  /** Faster smoothing used only for the roll angle (twist), ms. */
  rollSmoothMs: 30,
  /**
   * Sprint switches on past this many degrees flatter than neutral (the dead zone), off under `sprintStop`,
   * by sensitivity. The three settings are spread wide on purpose, so they can be felt (feedback round 1, Fix 5).
   */
  sprintStart: { low: 10, normal: 8, high: 5 } as Record<Sensitivity, number>,
  sprintStop: { low: 8, normal: 6, high: 3 } as Record<Sensitivity, number>,
  /** Degrees past neutral for full sprint, by sensitivity. */
  fullSprintAt: { low: 40, normal: 25, high: 14 } as Record<Sensitivity, number>,
  /** Close control switches on when delta passes this (negative), off above `closeStop`. */
  closeStart: -10,
  closeStop: -8,
  /** Degrees beyond `closeStart` for full close control. */
  closeRange: 15,
  /** A neutral flatter than this leaves no room to sprint. */
  maxNeutral: 70,
  twist: {
    /** Roll change that counts as a twist, within `withinMs`. */
    degrees: 18,
    withinMs: 200,
    cooldownMs: 500,
    /** Below this horizontal gravity (m/s^2) the phone is nearly flat and roll is noise. */
    minPlanar: 3,
    /** Multiplies the feint direction by the landscape side, as the plan says. Set false if the phone test shows it is wrong. */
    useLandscapeSide: true,
    /** Flip this to reverse the feint direction without touching the maths. */
    sign: 1 as 1 | -1,
  },
  /**
   * Aiming a penalty or a free kick and a goalkeeper's dive (Milestone 4, step 3). The signs are one flip each, in case the real phone
   * says the other way: `lateralSign` (+1: tilting the right edge down is "right"), `pitchSign` (+1: laying the phone flatter, top edge
   * away, is "forward"), `twistSign` (+1: turning the phone clockwise seen from above, to the right, is "right"). The twist is the yaw rate
   * from the gyroscope (`DeviceMotionEvent.rotationRate`), not from gravity: gravity cannot see yaw, and the steering-wheel roll that the
   * feint uses is the same motion as the sideways tilt, so it could not tell a twist from moving the mark.
   */
  aim: {
    lateralSign: 1 as 1 | -1,
    pitchSign: 1 as 1 | -1,
    twistSign: 1 as 1 | -1,
  },
};

export type TiltConfig = typeof TILT_CONFIG;

export interface TiltOutput {
  /** Smoothed flatness in degrees, 0..90. */
  flatness: number;
  /** Flatness minus neutral. Positive is flatter. */
  delta: number;
  /** 0..1 */
  sprint: number;
  /** 0..1 */
  close: number;
  /** -127..127 for byte 4 of the packet. */
  value: number;
  /** delta rounded and clamped to -90..90, for byte 5. */
  rawTilt: number;
  /** -1, 1, or 0 when no twist fired on this sample. */
  feint: -1 | 0 | 1;
  /** Aiming (Milestone 4, step 3), all from the neutral set at pairing: degrees tilted to the right (negative: left), degrees tilted forward (flatter; negative: back), and the twist's turning speed in degrees a second (positive: right; the yaw rate from the gyroscope, 0 when the device gives none). */
  aimLateral: number;
  aimPitch: number;
  aimTwist: number;
}

const RAD = 180 / Math.PI;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const wrap180 = (d: number) => {
  let x = d % 360;
  if (x > 180) x -= 360;
  else if (x < -180) x += 360;
  return x;
};

/** +1 or -1 for the two landscape directions, from `screen.orientation.angle` or `window.orientation`. */
export function landscapeSideFromAngle(angle: number): 1 | -1 {
  const a = ((Math.round(angle) % 360) + 360) % 360;
  return a === 270 ? -1 : 1;
}

export function flatnessOf(gx: number, gy: number, gz: number): number {
  return Math.atan2(Math.abs(gz), Math.sqrt(gx * gx + gy * gy)) * RAD;
}

/**
 * How far the phone, held in landscape, is tilted to the side: degrees with the right edge down positive, from gravity in the device
 * axes (x to the right of the portrait screen, y towards its top, z out of the screen). The phone's up and down in landscape is the
 * device x axis, its right is -y (or +y in the other landscape direction, `side` -1). `gravSign` is +1 or -1 and says which way the
 * platform signs gravity (iPhone and Android differ): it is the sign of the vertical component with the phone upright at neutral, so the
 * result is the same on both. Pure.
 */
export function lateralOf(gx: number, gy: number, gz: number, side: 1 | -1, gravSign: 1 | -1): number {
  const up = side * gx * gravSign; // the way the phone's top points on its screen, positive when upright
  const right = -side * gy * gravSign;
  // the angle in the screen's own up-and-right plane, so laying the phone flatter or lifting it does not change it
  return -Math.atan2(right, up) * RAD;
}

export class TiltProcessor {
  sensitivity: Sensitivity = 'normal';
  landscapeSide: 1 | -1 = 1;
  neutral = 0;

  private sx = 0;
  private sy = 0;
  private sz = 0;
  private fx = 0;
  private fy = 0;
  private lastT = -1;
  private sprinting = false;
  private closing = false;

  /** Aiming: the lateral tilt at neutral, which way the platform signs gravity (from the vertical component at neutral), and the smoothed twist rate. */
  private lateralNeutral = 0;
  private gravSign: 1 | -1 = 1;
  /** The gyroscope's turning speed about the device axes (deg/s) as `DeviceMotionEvent.rotationRate` gives it (x: beta, y: gamma, z: alpha), or null when the device gives none. */
  private rot: { x: number; y: number; z: number } | null = null;

  private rollPrev = 0;
  private rollUnwrapped = 0;
  private rollHaveSample = false;
  private rollHistory: { t: number; roll: number }[] = [];
  private lastFeintAt = -Infinity;

  constructor(readonly config: TiltConfig = TILT_CONFIG) {}

  get ready(): boolean {
    return this.lastT >= 0;
  }

  /** Smoothed flatness right now, degrees. */
  get flatness(): number {
    return flatnessOf(this.sx, this.sy, this.sz);
  }

  /**
   * The current smoothed flatness becomes neutral. Returns false (and changes nothing)
   * when it is over `maxNeutral`: the phone is nearly flat and there is no room left to sprint.
   */
  setNeutral(): { ok: boolean; neutral: number } {
    const f = this.flatness;
    if (f > this.config.maxNeutral) return { ok: false, neutral: f };
    this.neutral = f;
    this.gravSign = this.landscapeSide * this.sx >= 0 ? 1 : -1;
    this.lateralNeutral = lateralOf(this.sx, this.sy, this.sz, this.landscapeSide, this.gravSign);
    this.sprinting = false;
    this.closing = false;
    return { ok: true, neutral: f };
  }

  /** The gyroscope's reading for the next `update`: `rotationRate`'s beta (about the device x axis), gamma (y) and alpha (z), deg/s; none (null) when the device has no gyroscope. */
  setRotation(beta: number | null | undefined, gamma: number | null | undefined, alpha: number | null | undefined): void {
    this.rot = beta == null || gamma == null || alpha == null ? null : { x: beta, y: gamma, z: alpha };
  }

  /**
   * How fast the phone is turning about the vertical (yaw), deg/s, positive to the right (clockwise seen from above): the gyroscope's
   * turning vector projected on the direction of gravity (smoothed, signed so both platforms agree: the neutral's `gravSign`). A roll about the
   * screen's normal at a flat angle leaks only the share of it that is really about the vertical. 0 without a gyroscope.
   */
  private yawRate(): number {
    if (!this.rot) return 0;
    const n = Math.hypot(this.sx, this.sy, this.sz);
    if (n < 1e-6) return 0;
    const about = (this.rot.x * this.sx + this.rot.y * this.sy + this.rot.z * this.sz) / n; // positive: counter-clockwise from above, with the up vector as Android signs it
    return -about * this.gravSign;
  }

  update(gx: number, gy: number, gz: number, tMs: number): TiltOutput {
    const c = this.config;
    if (this.lastT < 0) {
      this.sx = gx;
      this.sy = gy;
      this.sz = gz;
      this.fx = gx;
      this.fy = gy;
    } else {
      const dt = Math.max(0, tMs - this.lastT);
      const a = 1 - Math.exp(-dt / c.smoothMs);
      this.sx += (gx - this.sx) * a;
      this.sy += (gy - this.sy) * a;
      this.sz += (gz - this.sz) * a;
      const af = 1 - Math.exp(-dt / c.rollSmoothMs);
      this.fx += (gx - this.fx) * af;
      this.fy += (gy - this.fy) * af;
    }
    this.lastT = tMs;

    const flatness = flatnessOf(this.sx, this.sy, this.sz);
    const delta = flatness - this.neutral;

    // Sprint: on past sprintStart, off under sprintStop.
    const full = c.fullSprintAt[this.sensitivity];
    const start = c.sprintStart[this.sensitivity];
    const stop = c.sprintStop[this.sensitivity];
    if (!this.sprinting && delta > start) this.sprinting = true;
    else if (this.sprinting && delta < stop) this.sprinting = false;
    const sprint = this.sprinting ? clamp((delta - start) / (full - start), 0, 1) : 0;

    // Close control: on past closeStart, off above closeStop.
    if (!this.closing && delta < c.closeStart) this.closing = true;
    else if (this.closing && delta > c.closeStop) this.closing = false;
    const close = this.closing ? clamp((-delta + c.closeStart) / c.closeRange, 0, 1) : 0;

    const feint = this.detectTwist(tMs);
    const ac = c.aim;
    const lateral = clamp((lateralOf(this.sx, this.sy, this.sz, this.landscapeSide, this.gravSign) - this.lateralNeutral) * ac.lateralSign, -90, 90);

    let value = 0;
    if (this.sprinting) value = Math.max(1, Math.round(sprint * 127));
    else if (this.closing) value = -Math.max(1, Math.round(close * 127));

    return {
      flatness,
      delta,
      sprint,
      close,
      value,
      rawTilt: clamp(Math.round(delta), -90, 90),
      feint,
      aimLateral: lateral,
      aimPitch: clamp(delta, -90, 90) * ac.pitchSign,
      aimTwist: this.yawRate() * ac.twistSign,
    };
  }

  private detectTwist(tMs: number): -1 | 0 | 1 {
    const tw = this.config.twist;
    const planar = Math.hypot(this.fx, this.fy);
    if (planar < tw.minPlanar) {
      this.rollHaveSample = false;
      this.rollHistory.length = 0;
      return 0;
    }
    const roll = Math.atan2(this.fy, this.fx) * RAD;
    if (!this.rollHaveSample) {
      this.rollHaveSample = true;
      this.rollUnwrapped = roll;
    } else {
      this.rollUnwrapped += wrap180(roll - this.rollPrev);
    }
    this.rollPrev = roll;
    this.rollHistory.push({ t: tMs, roll: this.rollUnwrapped });
    while (this.rollHistory.length > 0 && tMs - (this.rollHistory[0]?.t ?? tMs) > tw.withinMs) {
      this.rollHistory.shift();
    }
    if (tMs - this.lastFeintAt < tw.cooldownMs) return 0;

    let best = 0;
    for (const h of this.rollHistory) {
      const d = this.rollUnwrapped - h.roll;
      if (Math.abs(d) > Math.abs(best)) best = d;
    }
    if (Math.abs(best) <= tw.degrees) return 0;

    this.lastFeintAt = tMs;
    this.rollHistory.length = 0;
    this.rollHistory.push({ t: tMs, roll: this.rollUnwrapped });
    const side = tw.useLandscapeSide ? this.landscapeSide : 1;
    return (Math.sign(best) * side * tw.sign) as -1 | 1;
  }
}
