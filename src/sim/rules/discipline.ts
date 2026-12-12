/**
 * Sending off and leaving the pitch (Milestone 4, step 5; research 11.5 and 11.8). Pure helpers: where a man who leaves walks to, where a
 * substitute comes on, and who goes in goal when the keeper is sent off. The match (src/sim/match.ts) runs the walk, one stick input a step.
 *
 *  - A sent-off player leaves "the vicinity of the field of play": he walks to the nearest point of the boundary and out. He is not replaced.
 *  - A player who is replaced leaves at the nearest point of the boundary line too, within ten seconds of the signal (2026/27); the
 *    substitute enters at the halfway line, after he has left.
 *  - A keeper who is sent off is replaced in goal by an outfield player (the best goalkeeping rating among them). A substitute keeper
 *    coming on for an outfield man is the one thing the Laws allow after a red card that this game does not do yet: the team has
 *    already made its change or has none left, and a computer team never thinks of it.
 */
import { SIM } from '../config';

const L = SIM.pitch.length;
const W = SIM.pitch.width;

export const LEAVE = {
  /** How far outside the line he has to be to count as off the pitch (m), and how far beyond the line the exit point lies. */
  beyond: 0.6,
  /** The longest the walk may take (s): the Law's ten seconds for a replaced player; after it he is taken off at once. */
  maxSeconds: 10,
  /** How far outside the touchline the substitute stands when he comes on at the halfway line (m). */
  benchInset: 0.8,
} as const;

export interface Point {
  x: number;
  y: number;
}

/** The nearest point of the boundary (the touchline or the goal line) to a man at (x, y), a little beyond the line. */
export function exitPoint(x: number, y: number): Point {
  const hx = L / 2;
  const hy = W / 2;
  const toSide = hy - Math.abs(y);
  const toEnd = hx - Math.abs(x);
  if (toSide <= toEnd) return { x, y: (y < 0 ? -1 : 1) * (hy + LEAVE.beyond + 0.4) };
  return { x: (x < 0 ? -1 : 1) * (hx + LEAVE.beyond + 0.4), y };
}

/** Is he off the pitch: beyond the touchline or the goal line by `LEAVE.beyond`? */
export function isOff(x: number, y: number): boolean {
  return Math.abs(y) > W / 2 + LEAVE.beyond || Math.abs(x) > L / 2 + LEAVE.beyond;
}

/** Where a substitute comes on: the halfway line, just outside the touchline on the side `side` (-1 or 1, the sign of y). */
export function benchSpot(side: -1 | 1): Point {
  return { x: 0, y: side * (W / 2 + LEAVE.benchInset) };
}

/** The side of the pitch a man leaves on, for the substitute to come on at: the sign of the exit point's y, or of his own y when he leaves over a goal line. */
export function sideOf(exit: Point, y: number): -1 | 1 {
  const s = Math.abs(exit.y) > W / 2 ? exit.y : y;
  return s < 0 ? -1 : 1;
}

/**
 * The outfield man who goes in goal when the keeper is sent off: the best goalkeeping rating of the outfield men on the pitch (ties go to
 * the lower slot). `rating(slot)` is the rating of the man in that slot; `present` says which slots are on the pitch.
 */
export function keeperSuccessor(present: ReadonlyArray<boolean>, rating: (slot: number) => number): number {
  let best = -1;
  let bestR = -Infinity;
  for (let s = 1; s < present.length; s++) {
    if (present[s] === false) continue;
    const r = rating(s);
    if (r > bestR) {
      bestR = r;
      best = s;
    }
  }
  return best;
}
