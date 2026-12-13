/**
 * Where a team stands, as a shape. Every number is for a team that attacks towards +x: x runs along the pitch with its
 * own goal line at -52.5, y across it (the side to the left of a player facing +x is +y). A team attacking the other
 * way gets the mirror image (both signs flipped).
 */
import type { FormationName } from '../data/team';

export interface Spot {
  x: number;
  y: number;
}

export interface FormationShape {
  /** One spot per starter, in the order of the formation's slots (see FORMATION_SLOTS). The kick-off shape for the side that waits. */
  kickoff: readonly Spot[];
  /** The side that kicks off: the same, except these slots move to the centre spot (slot index -> spot). */
  kickoffTaker: ReadonlyArray<readonly [number, Spot]>;
  /**
   * Where each starter stands in open play, as a share of the team's shape, one entry per slot. `depth`: 0 is the deepest
   * outfield line, 1 the most advanced player (a share of the team's length). `wide`: -1 to 1 across the pitch, a share of
   * half the team's width; positive is to the left of a player facing his attack, like `Spot.y`. The goalkeeper's entry is
   * not used (he stays on his line). The team brain scales this shape: longer and wider with the ball, shorter and
   * narrower without it, and slides it up and down the pitch with the ball.
   */
  play: ReadonlyArray<{ depth: number; wide: number }>;
}

/**
 * 4-4-2. Everyone is in his own half. The side that waits keeps its forwards at least 10 m from the centre spot (the
 * centre circle is 9.15 m). The kicker stands 0.6 m behind the ball, his partner a step beside it, both in their half.
 */
export const FORMATIONS: Record<FormationName, FormationShape> = {
  '4-4-2': {
    kickoff: [
      { x: -50, y: 0 }, // GK
      { x: -32, y: 24 }, // LB
      { x: -33, y: 8 }, // CB
      { x: -33, y: -8 }, // CB
      { x: -32, y: -24 }, // RB
      { x: -20, y: 26 }, // LM
      { x: -21, y: 8 }, // CM
      { x: -21, y: -8 }, // CM
      { x: -20, y: -26 }, // RM
      { x: -11, y: 6 }, // ST
      { x: -11, y: -6 }, // ST
    ],
    kickoffTaker: [
      [9, { x: -0.6, y: 0 }],
      // (Round 7: two of the kicking team at the ball, as in the laws' pictures: his partner beside it, 4.5 m off, not 6.5: still in the circle, and far enough for the pass assist, which looks at nobody nearer than 4 m)
      [10, { x: -1.5, y: -4.2 }],
    ],
    play: [
      { depth: 0, wide: 0 }, // GK
      { depth: 0, wide: 0.92 }, // LB
      { depth: 0.03, wide: 0.3 }, // CB
      { depth: 0.03, wide: -0.3 }, // CB
      { depth: 0, wide: -0.92 }, // RB
      { depth: 0.46, wide: 1 }, // LM
      { depth: 0.4, wide: 0.33 }, // CM
      { depth: 0.4, wide: -0.33 }, // CM
      { depth: 0.46, wide: -1 }, // RM
      { depth: 1, wide: 0.27 }, // ST
      { depth: 0.94, wide: -0.27 }, // ST
    ],
  },
};
