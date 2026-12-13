/**
 * What a foot gives the ball: its speed, its lift and its spin, for every kind of kick. The world strikes the ball with this function and
 * the computer, the pass assist and the aim solver plan with it, so a planned kick and the real one are the same kick.
 *
 * Spin follows the contact: a foot under the middle of the ball gives backspin, over it topspin, to one side sidespin. `back` is
 * backspin in rad/s (negative: topspin) and `side` sidespin in rad/s (positive: the ball curls to the left of its way). Sizes: research
 * 10.2 for the plain and the curled shot; the rest is our choice (no measurement was found) and says so in `SIM.kick.spin`.
 *
 * `KickStyle` is the way a shot is struck. 'plain' is the power shot (with the curl of a twist on an aimed shot). 'finesse' and 'chip'
 * (Round 7, section F) come from the controllers through `SimInput.shotStyle`, for a person and the computer alike; 'dip' and 'curl' are
 * asked for by the practice page only (`World.strikeStyle`).
 *
 * The finesse: the side of the foot, placed. Slower than the power shot at the same charge (`SIM.kick.finesse.speed`, 80 %), low, with
 * strong sidespin that bends it back in (`curlSign` +1: to the kicker's left), and more accurate (the error model's `finesse` share). The
 * chip: under the ball, high and soft with backspin, the charge setting its length.
 */
import { SIM } from './config';
import type { KickKind } from './world';

export type KickStyle = 'plain' | 'curl' | 'dip' | 'chip' | 'finesse';

export interface Strike {
  /** Speed along the ground and upwards (m/s). */
  h: number;
  vz: number;
  back: number;
  side: number;
}

const K = SIM.kick;
const S = SIM.kick.spin;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Backspin of a plain shot that leaves at this speed: the harder the shot, the nearer the middle of the ball it was hit and the less it spins. */
export function shotBackspin(speed: number): number {
  return lerp(S.shotSlow, S.shotFast, clamp((speed - S.shotSlowSpeed) / (S.shotFastSpeed - S.shotSlowSpeed), 0, 1));
}

/**
 * The way a finesse bends when the shooter gives no side ('natural'): back in towards the middle of the goal the ball is struck at, so a
 * ball aimed outside the far post comes back inside it. +1: to the left of the ball's way (`Strike.side` positive), -1: to the right.
 * Struck straight at the middle, the strong foot's own way (a right foot's inside bends the ball left).
 */
export function naturalCurl(x: number, y: number, dx: number, dy: number, foot: 'left' | 'right'): 1 | -1 {
  const gx = (dx >= 0 ? 1 : -1) * (SIM.pitch.length / 2);
  const cross = dx * (0 - y) - dy * (gx - x); // > 0: the goal's middle is to the left of the ball's way
  if (Math.abs(cross) < 0.02 * Math.hypot(gx - x, y)) return foot === 'right' ? 1 : -1;
  return cross > 0 ? 1 : -1;
}

/** The kick of this kind at this power (0..1). `shotMax` is the kicker's own fastest shot (`body.ts`). `curlSign` is a finesse's way (+1 left, -1 right). */
export function strike(kind: KickKind, power: number, shotMax: number = K.shootMax, style: KickStyle = 'plain', curlSign: number = 1): Strike {
  const pw = clamp(power, 0, 1);
  switch (kind) {
    case 'pass':
    case 'through': {
      const h = lerp(K.passMin, K.passMax, pw) * (kind === 'through' ? K.throughFactor : 1);
      return { h, vz: 0, back: (-S.passRoll * h) / SIM.ball.radius, side: 0 };
    }
    case 'long': {
      const v = lerp(K.longMin, K.longMax, pw);
      return { h: v * Math.cos(K.longAngle), vz: v * Math.sin(K.longAngle), back: S.long, side: 0 };
    }
    case 'shoot': {
      if (style === 'chip') {
        const v = lerp(K.chip.min, K.chip.max, pw);
        return { h: v * Math.cos(K.chip.angle), vz: v * Math.sin(K.chip.angle), back: K.chip.back, side: 0 };
      }
      if (style === 'finesse') {
        const F = K.finesse;
        const h = lerp(K.shootMin, shotMax, pw) * F.speed;
        return { h, vz: h * lerp(F.liftMin, F.liftMax, pw), back: shotBackspin(h) * F.back, side: (curlSign < 0 ? -1 : 1) * F.side };
      }
      if (style === 'dip') {
        const v = lerp(K.dip.min, K.dip.max, pw);
        return { h: v * Math.cos(K.dip.angle), vz: v * Math.sin(K.dip.angle), back: -K.dip.top, side: 0 };
      }
      const h = lerp(K.shootMin, shotMax, pw);
      return { h, vz: h * lerp(K.shootLiftMin, K.shootLiftMax, pw), back: shotBackspin(h), side: style === 'curl' ? S.curl : 0 };
    }
  }
}
