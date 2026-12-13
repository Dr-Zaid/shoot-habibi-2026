/**
 * What a player's ratings do to his body (Milestone 4, "ratings matter"). Pure numbers: no three.js, no browser, no random numbers.
 *
 * Every rating runs 1 to 99. Every mapping below is a curve through three points (rating 1, rating 75, rating 99), and the
 * middle point is what the game did before ratings counted: a player whose ratings are all 75 (or who has none) plays
 * exactly as every player did in Milestone 3. Ratings below 75 take the first slope, above 75 the second.
 *
 * | rating       | what it sets                                                      | at 1    | at 75   | at 99   |
 * | ------------ | ----------------------------------------------------------------- | ------- | ------- | ------- |
 * | pace         | top sprint speed (m/s); the jog follows a third as strongly       | 7.0     | 8.5     | 9.5     |
 * | acceleration | seconds from standing to top speed                                | 2.5     | 1.977   | 1.8     |
 * | stamina      | seconds of full sprint to empty / seconds to refill from empty    | 6 / 36  | 12 / 20 | 22 / 12 |
 * | strength     | body mass in a shoulder-to-shoulder push, and the tackle contest  | e^-1.48 | 1       | e^+0.48 |
 * | tackling     | how far the feet reach (standing: m, slide: foot radii)           | x0.8    | x1      | x1.12   |
 * | dribbling    | how close the ball is kept, and how sharp a turn must be to lose it | x1.15 | x1      | x0.9    |
 * | dribbling    | top speed with the ball, as a share of his own top speed          | 0.86    | 0.90    | 0.95    |
 * | shotPower    | the fastest shot (m/s); nothing above 75 (PRD: 20 to 33)          | 24      | 33      | 33      |
 * | heading      | stored for headers (none yet)                                     |         |         |         |
 */
import { SIM } from './config';

/** A rating a player does not have counts as this: the middle of the curves, so a player without ratings plays as before. */
export const MID_RATING = 75;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** The curve through (1, lo), (75, mid), (99, hi). */
export function curve(rating: number, lo: number, mid: number, hi: number): number {
  const r = clamp(rating, 1, 99);
  if (r === MID_RATING) return mid; // exactly, so an all-75 player is bit-for-bit the old game
  return r <= MID_RATING ? lerp(lo, mid, (r - 1) / (MID_RATING - 1)) : lerp(mid, hi, (r - MID_RATING) / (99 - MID_RATING));
}

export const BODY = {
  /** Top sprint speed (m/s) at pace 1, 75, 99. */
  top: { lo: 7.0, mid: SIM.player.sprintSpeed, hi: 9.5 },
  /** The jog is `jogSpeed x (1 + jogFollow x (top / sprintSpeed - 1))`: a faster man jogs a little faster. */
  jogFollow: 0.35,
  /** Seconds to go from standing to top speed (constant acceleration) at acceleration 1, 75, 99. The middle is the old 8.5 m/s at 4.3 m/s^2. */
  timeToTop: { lo: 2.5, mid: SIM.player.sprintSpeed / SIM.player.accel, hi: 1.8 },
  /** Seconds of full sprint that empty a full stamina bar, at stamina 1, 75, 99. */
  drainSeconds: { lo: 6, mid: 1 / SIM.player.staminaDrain, hi: 22 },
  /** Seconds to refill an empty bar while not sprinting, at stamina 1, 75, 99. */
  refillSeconds: { lo: 36, mid: 1 / SIM.player.staminaRefill, hi: 12 },
  /** Below this stamina the top speed starts to fall; at `staminaRecover` it has fallen to the exhausted speed. */
  tiredBelow: 0.35,
  /** Half-time: a rested player gets back this much of the bar, at stamina 1 and 99 (scaled by his stamina rating). */
  halfTimeGain: { lo: 0.35, hi: 0.65 },

  /** Body mass in a push is e^(massSlope x (strength - 75)): 90 against 60 is 1.35 to 0.74, so the weaker man gives way 65 to 35. */
  massSlope: 0.02,
  /** Standing tackle: the reach is `tackleReach x reachTackling(tackling) x (1 + clamp(reachStrength x (his strength - the carrier's), +-reachStrengthMax))`. */
  reachTackling: { lo: 0.8, mid: 1, hi: 1.12 },
  reachStrength: 0.004,
  reachStrengthMax: 0.15,
  /** Slide: the foot radius on the ball (a good tackler gets his foot to it) and on the man (a good tackler does not clatter him). */
  slideBallRadius: { lo: 0.85, mid: 1, hi: 1.12 },
  slideManRadius: { lo: 1.1, mid: 1, hi: 0.94 },

  /** Close control: the ball's distance in front of him (and how far it swings out at each touch) is multiplied by this. */
  carry: { lo: 1.15, mid: 1, hi: 0.9 },
  /**
   * Running with the ball costs speed (Round 7): his top speed with the ball at his feet is this share of his own top speed, by his
   * dribbling. The idea: football fitness tests time the same sprint with and without a ball (the Shuttle Sprint and Dribble Test,
   * Huijgen et al. 2009, J Sports Sci; the 30 m sprint with and without the ball), and the run with the ball is measurably slower, the
   * more so the weaker the dribbler. Our own numbers: 0.86, 0.90, 0.95. Close control and the jog are unchanged (both are slower than this).
   */
  carryTop: { lo: 0.86, mid: 0.9, hi: 0.95 },
  /** A heavy touch needs a speed of at least this share of HIS top speed with the ball (the old 0.9 at 75) ... */
  heavySpeedShare: { lo: 0.8, mid: SIM.possession.heavyMinSpeedShare, hi: 0.96 },
  /** ... and a stick reversal of more than this many degrees within the window (the old 135 at 75). */
  heavyAngleDeg: { lo: 120, mid: 135, hi: 150 },

  /** The fastest shot (m/s) at shotPower 1, 75, 99. At 75 and above it is the PRD's 33. */
  shotMax: { lo: 24, mid: SIM.kick.shootMax, hi: SIM.kick.shootMax },
} as const;

export interface Body {
  /** Top sprint speed with a full bar (m/s). */
  top: number;
  /** Jog speed (m/s) at the full stick. */
  jog: number;
  /** m/s^2: he reaches `top` in `timeToTop` seconds. */
  accel: number;
  timeToTop: number;
  /** Stamina (0..1) lost per second of full sprint, and gained per second otherwise. */
  drain: number;
  refill: number;
  /** Body mass in a push (1 at strength 75). */
  mass: number;
  strength: number;
  /** Tackle reach multipliers (1 at 75). */
  reach: number;
  slideBall: number;
  slideMan: number;
  /** Ball-distance multiplier (1 at 75). */
  carry: number;
  /** His top speed with the ball at his feet, as a share of `top` (0.90 at 75). */
  carryTop: number;
  heavySpeed: number;
  heavyAngle: number;
  /** The fastest shot (m/s). */
  shotMax: number;
  /** Stored for headers (none yet). */
  heading: number;
}

export type RatingsLike = Readonly<Record<string, number>>;

export const ratingOf = (ratings: RatingsLike, key: string): number => ratings[key] ?? MID_RATING;

const cache = new WeakMap<object, Body>();

/** The body a set of ratings makes. Computed once per ratings object. */
export function bodyOf(ratings: RatingsLike): Body {
  const hit = cache.get(ratings);
  if (hit) return hit;
  const B = BODY;
  const r = (key: string) => ratingOf(ratings, key);
  const top = curve(r('pace'), B.top.lo, B.top.mid, B.top.hi);
  const timeToTop = curve(r('acceleration'), B.timeToTop.lo, B.timeToTop.mid, B.timeToTop.hi);
  const body: Body = {
    top,
    jog: SIM.player.jogSpeed * (1 + B.jogFollow * (top / SIM.player.sprintSpeed - 1)),
    accel: top / timeToTop,
    timeToTop,
    drain: 1 / curve(r('stamina'), B.drainSeconds.lo, B.drainSeconds.mid, B.drainSeconds.hi),
    refill: 1 / curve(r('stamina'), B.refillSeconds.lo, B.refillSeconds.mid, B.refillSeconds.hi),
    mass: Math.exp(B.massSlope * (r('strength') - MID_RATING)),
    strength: r('strength'),
    reach: curve(r('tackling'), B.reachTackling.lo, B.reachTackling.mid, B.reachTackling.hi),
    slideBall: curve(r('tackling'), B.slideBallRadius.lo, B.slideBallRadius.mid, B.slideBallRadius.hi),
    slideMan: curve(r('tackling'), B.slideManRadius.lo, B.slideManRadius.mid, B.slideManRadius.hi),
    carry: curve(r('dribbling'), B.carry.lo, B.carry.mid, B.carry.hi),
    carryTop: curve(r('dribbling'), B.carryTop.lo, B.carryTop.mid, B.carryTop.hi),
    heavySpeed: curve(r('dribbling'), B.heavySpeedShare.lo, B.heavySpeedShare.mid, B.heavySpeedShare.hi),
    heavyAngle: (curve(r('dribbling'), B.heavyAngleDeg.lo, B.heavyAngleDeg.mid, B.heavyAngleDeg.hi) * Math.PI) / 180,
    shotMax: curve(r('shotPower'), B.shotMax.lo, B.shotMax.mid, B.shotMax.hi),
    heading: r('heading'),
  };
  cache.set(ratings, body);
  return body;
}

/** Share of the top speed kept at this stamina (1 above `tiredBelow`, falling smoothly to the exhausted speed at `staminaRecover`). `exhausted` pins it to the exhausted speed. */
export function tiredFactor(stamina: number, exhausted: boolean): number {
  const floor = SIM.player.exhaustedSprintSpeed / SIM.player.sprintSpeed;
  if (exhausted) return floor;
  const from = SIM.player.staminaRecover;
  const u = clamp((stamina - from) / (BODY.tiredBelow - from), 0, 1);
  return lerp(floor, 1, u * u * (3 - 2 * u));
}

/** How far a standing tackler's feet reach (m) to a carrier: his tackling, and who is the stronger. */
export function tackleReachOf(tackler: Body, carrier: Body): number {
  const edge = clamp(BODY.reachStrength * (tackler.strength - carrier.strength), -BODY.reachStrengthMax, BODY.reachStrengthMax);
  return SIM.possession.tackleReach * tackler.reach * (1 + edge);
}

/** The half-time stamina gain (0..1 of the bar) for this body: 0.35 at stamina 1, 0.65 at 99. */
export function halfTimeGain(ratings: RatingsLike): number {
  return lerp(BODY.halfTimeGain.lo, BODY.halfTimeGain.hi, (clamp(ratingOf(ratings, 'stamina'), 1, 99) - 1) / 98);
}
