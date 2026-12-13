/** How full the ring round a held button is, and what that means. The times are the simulation's own, so the ring and the kick agree. Pure. */
import { SIM } from '../sim/config';
import type { Possession } from '../net/protocol';
import type { ButtonName } from './labels';

/** Tackle held this long is a slide. */
export const SLIDE_MS = 250;
/** Help held this long brings the keeper out (src/sim/human.ts, `keeperOutHold`). */
export const KEEPER_MS = 500;

/**
 * The part of the shot's power that puts the ball in the upper half of the goal and under the bar, from 11 to 22 m. Below it the shot is
 * low; above it, from 14 m and further, it goes over. Measured on the simulation; tests/pad/charge.test.ts plays the shots.
 */
export const SWEET = { from: 0.7, to: 0.9 } as const;

/** Ms from empty to full, or 0 for a button that does not fill. */
export function fillTime(n: ButtonName, mode: Possession): number {
  if (mode === 'defence') return n === 'shoot' ? SLIDE_MS : n === 'long' ? KEEPER_MS : 0;
  const k = SIM.kick;
  return 1000 * (n === 'shoot' ? k.shootHold : n === 'long' ? k.longHold : k.passHold);
}

export type Zone = 'fill' | 'sweet' | 'over';

/** What the ring says at this fill (0..1). Only a shot has a sweet zone. */
export function zoneOf(n: ButtonName, mode: Possession, fill: number): Zone {
  if (mode !== 'attack' || n !== 'shoot' || fill < SWEET.from) return 'fill';
  return fill <= SWEET.to ? 'sweet' : 'over';
}
