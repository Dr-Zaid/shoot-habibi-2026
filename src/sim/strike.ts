/**
 * What a foot gives the ball: its speed, its lift and its spin, for every kind of kick. The world strikes the ball with this function and
 * the computer, the pass assist and the aim solver plan with it, so a planned kick and the real one are the same kick.
 *
 * Spin follows the contact: a foot under the middle of the ball gives backspin, over it topspin, to one side sidespin. `back` is
 * backspin in rad/s (negative: topspin) and `side` sidespin in rad/s (positive: the ball curls to the left of its way). Sizes: research
 * 10.2 for the plain and the curled shot; the rest is our choice (no measurement was found) and says so in `SIM.kick.spin`.
 *
 * `KickStyle` is the way a shot is struck. Every shot of a match is 'plain' (with the curl of a twist on an aimed shot); 'dip' and 'chip'
 * have no input on the controllers yet and are asked for by the practice page only (`World.strikeStyle`).
 */
import { SIM } from './config';
import type { KickKind } from './world';

export type KickStyle = 'plain' | 'curl' | 'dip' | 'chip';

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

/** The kick of this kind at this power (0..1). `shotMax` is the kicker's own fastest shot (`body.ts`). */
export function strike(kind: KickKind, power: number, shotMax: number = K.shootMax, style: KickStyle = 'plain'): Strike {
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
      if (style === 'dip') {
        const v = lerp(K.dip.min, K.dip.max, pw);
        return { h: v * Math.cos(K.dip.angle), vz: v * Math.sin(K.dip.angle), back: -K.dip.top, side: 0 };
      }
      const h = lerp(K.shootMin, shotMax, pw);
      return { h, vz: h * lerp(K.shootLiftMin, K.shootLiftMax, pw), back: shotBackspin(h), side: style === 'curl' ? S.curl : 0 };
    }
  }
}
