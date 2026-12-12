/**
 * Gait numbers as functions of speed (m/s). Plain numbers in, plain numbers out: no state, no imports, so the simulation
 * can share them later (step 5 puts the dribble touch on this same clock).
 *
 * Sources (docs/research.md section 9):
 * - Running, 3.1 m/s and up: step rate = 0.31 v + 1.58 steps/s and contact per foot = 0.78 v^-0.89 s (Checked, 9.1).
 * - Walking: 1.94 steps/s at 1.31 m/s (search summary), about 60 percent of the cycle on the ground, no flight (Checked, 9.2).
 * - Between 1.31 and 3.1 m/s no source gives the numbers. The blend here is a design choice, tuned by eye.
 * Step length is always speed / step rate, so the feet add up to the speed.
 */

export const GAIT = {
  /** Usual walking pace and its cadence. */
  walkSpeed: 1.31,
  walkStepRate: 1.94,
  /** Share of a stride one foot is on the ground when walking. */
  walkDuty: 0.6,
  /** The running fit starts here. */
  fitFrom: 3.1,
  /** Walk to run blend: 0 below `blendStart`, 1 above `blendEnd` (design choice, no source). */
  blendStart: 1.8,
  blendEnd: 2.6,
  /** The contact-time fit is used down to this speed inside the blend (at 2.5 m/s it gives 40 percent; a study measured 37.7). */
  runDutyFloorSpeed: 2.0,
  /** Shortest step, so a start from standing does not divide by zero. */
  minStepLength: 0.15,
  /**
   * Step 7a: ground time follows the player's height. The contact-time fit above is for a mixed group; a shorter
   * player's leg is shorter, so a foot on the ground at a run sweeps through less of it if it stays down for a shorter
   * time (the flight is longer by the same amount, so step length and rate do not change). The running share of the
   * stride on the ground is multiplied by (height / 1.8) to this power, blended in with the walk-to-run blend. A design
   * choice, no source gives it. Only for players shorter than 1.80 m (a taller leg reaches the 1.80 m numbers with room
   * to spare, and a longer ground time shortens his swing: at 1.95 m the knee then turned 26.5 degrees a step); exactly
   * 1 at 1.80 m and above.
   */
  dutyHeightExponent: 1,
  /** The height (m) the numbers above are for. */
  refHeight: 1.8,
} as const;

/** The factor on a running foot's ground time for a player of this height (m): 1 at 1.80 m. */
export function dutyScale(height: number): number {
  return Math.pow(Math.min(1, height / GAIT.refHeight), GAIT.dutyHeightExponent);
}

const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);
const smooth = (t: number) => {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
};

/** The running fit: steps per second at speed v (Checked from 3.1 m/s up). */
export function runStepRate(v: number): number {
  return 0.31 * v + 1.58;
}

/** Steps per second at speed v. */
export function stepRate(v: number): number {
  const s = Math.max(0, v);
  if (s >= GAIT.fitFrom) return runStepRate(s);
  if (s >= GAIT.walkSpeed) {
    const t = (s - GAIT.walkSpeed) / (GAIT.fitFrom - GAIT.walkSpeed);
    return GAIT.walkStepRate + (runStepRate(GAIT.fitFrom) - GAIT.walkStepRate) * t;
  }
  // slower than a normal walk: shorter and slower steps together
  return GAIT.walkStepRate * Math.sqrt(s / GAIT.walkSpeed);
}

/** Metres per step at speed v: speed / step rate, never below the floor. */
export function stepLength(v: number): number {
  const r = stepRate(v);
  if (r <= 1e-9) return GAIT.minStepLength;
  return Math.max(GAIT.minStepLength, Math.max(0, v) / r);
}

/** Seconds one foot is on the ground per step, running fit (Checked from 3.1 m/s up). */
export function contactTime(v: number): number {
  return 0.78 * Math.pow(Math.max(v, 0.5), -0.89);
}

/** 0 = walking, 1 = running. */
export function gaitBlend(v: number): number {
  return smooth((v - GAIT.blendStart) / (GAIT.blendEnd - GAIT.blendStart));
}

/** Share of the stride one foot is on the ground. Above 0.5 both feet touch at times (walk); below, there is flight (run). */
export function dutyFactor(v: number): number {
  const sv = Math.max(v, GAIT.runDutyFloorSpeed);
  const run = Math.min(GAIT.walkDuty, (contactTime(sv) * stepRate(sv)) / 2);
  const w = gaitBlend(v);
  return GAIT.walkDuty + (run - GAIT.walkDuty) * w;
}

/**
 * Starting from standing (step 3): while he speeds up hard, the steps are shorter and quicker than at a steady speed,
 * and the foot stays down a little longer. A design choice tuned by eye: research 9.1 (Checked) has sprinters three
 * steps into a standing start at about 3.6 steps a second and 6 m/s, a few percent above the steady fit, with ground
 * contact of 0.17 to 0.23 s. Below about 2 m/s a foot is always down (no flight while barely moving). These are only used while speeding up; at a steady speed the plain numbers above apply.
 */
export const START = {
  /** Steps per second at standstill, and the rise per m/s. */
  rateBase: 2.6,
  rateSlope: 0.15,
  /** Share of the stride on the ground at standstill, and the fall per m/s. Never below the running fit. */
  dutyBase: 0.62,
  dutySlope: 0.06,
} as const;

/** Steps per second while speeding up hard: never slower than the steady rate. */
export function startStepRate(v: number): number {
  const s = Math.max(0, v);
  return Math.max(stepRate(s), START.rateBase + START.rateSlope * s);
}

/** Running share of the stride on the ground (no walk blend): the contact fit, floored at 2 m/s as in dutyFactor. */
export function runDutyFactor(v: number): number {
  const sv = Math.max(v, GAIT.runDutyFloorSpeed);
  return Math.min(GAIT.walkDuty, (contactTime(sv) * stepRate(sv)) / 2);
}

/** Share of the stride on the ground while speeding up hard. */
export function startDutyFactor(v: number): number {
  const s = Math.max(0, v);
  return Math.min(GAIT.walkDuty, Math.max(runDutyFactor(s), START.dutyBase - START.dutySlope * s));
}

// ------------------------------------------------------------------ the shared clock (step 5)

/**
 * The numbers that make the gait clock tick. Shared by the movement solver (src/motion/locomotion.ts) and the
 * simulation (src/sim/world.ts), so both run the same clock.
 */
export const CLOCK = {
  dt: 1 / 60,
  /** Time constant (s) of the acceleration and turn-rate estimates. */
  historyTime: 0.1,
  /** Speeding up counts from this acceleration (m/s^2) and fully from `accelFull`: quick short steps, run style. */
  accelFrom: 0.5,
  accelFull: 3,
  /** Sharp turns: quick steps from this turn rate (rad/s) and fully at `plantTo`. */
  plantFrom: 1.5,
  plantTo: 4.5,
  /** Braking: the clock runs at least this many steps a second, however slow he is going. */
  brakeStepRate: 2.6,
} as const;

const frac = (x: number) => x - Math.floor(x);
const wrapPi = (a: number) => {
  let x = a;
  while (x > Math.PI) x -= 2 * Math.PI;
  while (x < -Math.PI) x += 2 * Math.PI;
  return x;
};

/** How far the quick steps of speeding up, braking and turning apply (each 0..1), from the estimates of the last steps. */
export interface QuickShares {
  accel: number;
  brake: number;
  turn: number;
  /** The largest of the three. */
  quick: number;
}

/** Quick-step shares from the smoothed acceleration (m/s^2) and turn rate (rad/s). Zero when he stands. */
export function quickShares(accel: number, turnRate: number, standingNow: boolean, out: QuickShares): QuickShares {
  if (standingNow) {
    out.accel = 0;
    out.brake = 0;
    out.turn = 0;
    out.quick = 0;
    return out;
  }
  out.accel = smooth((accel - CLOCK.accelFrom) / (CLOCK.accelFull - CLOCK.accelFrom));
  out.brake = smooth((-accel - CLOCK.accelFrom) / (CLOCK.accelFull - CLOCK.accelFrom));
  out.turn = smooth((Math.abs(turnRate) - CLOCK.plantFrom) / (CLOCK.plantTo - CLOCK.plantFrom));
  out.quick = Math.max(out.accel, out.brake, out.turn);
  return out;
}

/** Metres per step with the quick steps applied (never below the floor): the stride is twice this. */
export function quickStepLength(v: number, quick: number): number {
  const rate = stepRate(v) + (startStepRate(v) - stepRate(v)) * quick;
  return rate > 1e-9 ? Math.max(GAIT.minStepLength, v / rate) : GAIT.minStepLength;
}

/** Share of the stride one foot is on the ground, with the start duty blended in while speeding up. */
export function quickDuty(v: number, accelShare: number): number {
  return dutyFactor(v) + (startDutyFactor(v) - dutyFactor(v)) * accelShare;
}

/** Phase gained in one step of `dist` metres at speed v (before any caller's own extra factor). Braking never lets it crawl. */
export function clockAdvance(dist: number, v: number, s: QuickShares): number {
  const stride = 2 * quickStepLength(v, s.quick);
  return Math.max(dist / stride, (s.brake * CLOCK.brakeStepRate * CLOCK.dt) / 2);
}

/** The phase to start moving from standing, with foot `lift` (0 left, 1 right) lifting first. */
export function startPhase(lift: number, duty: number): number {
  return frac(0.5 + duty / 2 - 0.5 * lift);
}

/** Phase of a standing player, as the solver's `reset` sets it. */
export function standPhase(): number {
  return 0.5 + dutyFactor(0) / 2;
}

/**
 * The gait clock of one player, owned by the simulation (src/sim/world.ts, `Player.gait`) and stepped there from the
 * player's position, heading and speed after each simulation step. The left foot lands at phase 0 and the right at
 * 0.5, one full turn is one stride (two steps). It runs by the same rules as the movement solver's own clock (which
 * follows this one while he dribbles), and starts from standing with the foot that is not his strong foot lifting first.
 * No allocation per step.
 */
export class GaitClock {
  phase = standPhase();
  /** Estimated forward acceleration (m/s^2) and turn rate (rad/s), as the solver estimates them. */
  accel = 0;
  turnRate = 0;
  /** True while he stands (the simulation has him still). */
  standing = true;
  started = false;
  /**
   * How many times the clock has been stood somewhere afresh (`reset`). The simulation resets it on the step after a
   * placement (`World.placePlayer` leaves it unstarted), so the drawing's feed (src/render/feed.ts) sees every placement
   * from this count, whenever in a step it happened.
   */
  resets = 0;
  private px = 0;
  private py = 0;
  private pHeading = 0;
  private pSpeed = 0;
  private readonly shares: QuickShares = { accel: 0, brake: 0, turn: 0, quick: 0 };

  /** Stand still at (x, y) facing `heading`. */
  reset(x: number, y: number, heading: number): void {
    this.px = x;
    this.py = y;
    this.pHeading = heading;
    this.pSpeed = 0;
    this.accel = 0;
    this.turnRate = 0;
    this.standing = true;
    this.phase = standPhase();
    this.started = true;
    this.resets++;
  }

  /** One step. `strongFoot` is 0 (left) or 1 (right). Returns the phase gained. */
  step(x: number, y: number, heading: number, speed: number, strongFoot: number): number {
    if (!this.started) {
      this.reset(x, y, heading);
      return 0;
    }
    const dt = CLOCK.dt;
    const dist = Math.hypot(x - this.px, y - this.py);
    const ease = 1 - Math.exp(-dt / CLOCK.historyTime);
    this.accel += ((speed - this.pSpeed) / dt - this.accel) * ease;
    this.turnRate += (wrapPi(heading - this.pHeading) / dt - this.turnRate) * ease;
    this.px = x;
    this.py = y;
    this.pHeading = heading;
    this.pSpeed = speed;
    const moving = dist > 1e-9;
    const standingNow = !moving && speed < 1e-6;
    const s = quickShares(this.accel, this.turnRate, standingNow, this.shares);
    if (standingNow) {
      this.standing = true;
      return 0;
    }
    if (this.standing) {
      this.standing = false;
      this.phase = startPhase(1 - strongFoot, quickDuty(speed, s.accel));
    }
    if (!moving) return 0;
    const adv = clockAdvance(dist, speed, s);
    this.phase = frac(this.phase + adv);
    return adv;
  }
}
