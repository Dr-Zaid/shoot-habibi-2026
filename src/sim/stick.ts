/**
 * The analog stick, one curve applied once (on the host, in the simulation).
 * Pure: no browser APIs. The phone sends the raw offset (0..1 of its 60 px radius); this shapes it.
 */
import { SIM } from './config';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Raw stick length 0..1 to the shaped value 0..1: dead zone below 12 percent, a smooth rise to 92 percent, full above. */
export function stickValue(rawMagnitude: number): number {
  const c = SIM.player;
  if (rawMagnitude <= c.stickDeadzone) return 0;
  return clamp01((rawMagnitude - c.stickDeadzone) / (c.stickFull - c.stickDeadzone));
}

/** Shaped stick value 0..1 to walking and jogging speed (m/s): up to `walkBand` it is a walk (to 2.5 m/s), then it rises to the jog speed. */
export function stickSpeed(value: number): number {
  const c = SIM.player;
  const v = clamp01(value);
  if (v <= c.walkBand) return (c.closeSpeed * v) / c.walkBand;
  return c.closeSpeed + (c.jogSpeed - c.closeSpeed) * ((v - c.walkBand) / (1 - c.walkBand));
}
