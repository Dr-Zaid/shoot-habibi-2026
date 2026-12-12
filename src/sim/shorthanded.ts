/**
 * A team with fewer than eleven men (Milestone 4, step 5): the shape it plays in after a sending-off (research 11.5: a sent-off player is
 * not replaced). Data and one pure function; the team brain (src/sim/ai/team.ts) and the restart set-ups read the spots this gives.
 */
import type { FormationName } from '../data/team';
import { FORMATIONS } from './formations';

export interface PlaySpot {
  depth: number;
  wide: number;
}

/**
 * The shape of a team down to `outfield` outfield men: the same measures as `FormationShape.play` (depth 0 the deepest line, 1 the most
 * advanced man; wide -1 to 1, positive to the left of a man facing his attack). Every line keeps the length a full team uses and the
 * block thins in width; the front man stands in the middle. Only the 4-4-2 exists today; another formation adds its own table here.
 * Ten outfield men is the full team and is not in the table. For fewer than the smallest entry, the smallest is used.
 */
export const SHORTHANDED: Record<FormationName, Record<number, readonly PlaySpot[]>> = {
  '4-4-2': {
    // 4-4-1: ten men
    9: [
      { depth: 0, wide: 0.92 },
      { depth: 0.03, wide: 0.3 },
      { depth: 0.03, wide: -0.3 },
      { depth: 0, wide: -0.92 },
      { depth: 0.46, wide: 1 },
      { depth: 0.4, wide: 0.33 },
      { depth: 0.4, wide: -0.33 },
      { depth: 0.46, wide: -1 },
      { depth: 1, wide: 0 },
    ],
    // 4-3-1: nine men
    8: [
      { depth: 0, wide: 0.92 },
      { depth: 0.03, wide: 0.3 },
      { depth: 0.03, wide: -0.3 },
      { depth: 0, wide: -0.92 },
      { depth: 0.46, wide: 0.8 },
      { depth: 0.4, wide: 0 },
      { depth: 0.46, wide: -0.8 },
      { depth: 1, wide: 0 },
    ],
    // 4-2-1: eight men
    7: [
      { depth: 0, wide: 0.92 },
      { depth: 0.03, wide: 0.3 },
      { depth: 0.03, wide: -0.3 },
      { depth: 0, wide: -0.92 },
      { depth: 0.4, wide: 0.35 },
      { depth: 0.4, wide: -0.35 },
      { depth: 1, wide: 0 },
    ],
    // 3-2-1: seven men, the fewest the Laws allow
    6: [
      { depth: 0.02, wide: 0.6 },
      { depth: 0.03, wide: 0 },
      { depth: 0.02, wide: -0.6 },
      { depth: 0.4, wide: 0.35 },
      { depth: 0.4, wide: -0.35 },
      { depth: 1, wide: 0 },
    ],
  },
};

function popcount(v: number): number {
  let c = 0;
  for (let x = v; x; x &= x - 1) c++;
  return c;
}

/**
 * Gives each outfield man still on the pitch a place in the shape for that many men: the cheapest way of moving everybody from the place
 * the full formation gave him (in metres of the block: a line is about 38 m long, a half width about 22 m). `present[slot]` for slot 1 to
 * 10 says who is still on (the goalkeeper's entry is not read). Returns one spot per slot: the full formation's own spots for a full team;
 * a man who is off the pitch keeps his old spot, which nobody reads. Pure and deterministic: ties go to the lower slot and the lower spot.
 */
export function playSpots(formation: FormationName, present: ReadonlyArray<boolean>): PlaySpot[] {
  const full = FORMATIONS[formation].play;
  const slots: number[] = [];
  for (let s = 1; s < full.length; s++) if (present[s] !== false) slots.push(s);
  const out: PlaySpot[] = full.map((p) => ({ depth: p.depth, wide: p.wide }));
  if (slots.length >= full.length - 1) return out;
  const table = SHORTHANDED[formation];
  const keys = Object.keys(table).map(Number);
  const key = Math.max(Math.min(...keys), Math.min(slots.length, Math.max(...keys)));
  const targets = table[key] as readonly PlaySpot[];
  const n = Math.min(slots.length, targets.length);
  const cost = (s: number, t: number): number => {
    const a = full[s] as PlaySpot;
    const b = targets[t] as PlaySpot;
    return ((a.depth - b.depth) * 38) ** 2 + ((a.wide - b.wide) * 22) ** 2;
  };
  // the cheapest way of giving the n men (in slot order) n of the targets: a small table over sets of targets (at most 2^9 states)
  const m = targets.length;
  const INF = Number.POSITIVE_INFINITY;
  const best: number[] = new Array<number>(1 << m).fill(INF);
  const from: number[] = new Array<number>(1 << m).fill(-1);
  best[0] = 0;
  for (let mask = 0; mask < 1 << m; mask++) {
    const k = popcount(mask);
    if (k >= n || (best[mask] as number) === INF) continue;
    for (let t = 0; t < m; t++) {
      if (mask & (1 << t)) continue;
      const c = (best[mask] as number) + cost(slots[k] as number, t);
      const next = mask | (1 << t);
      if (c < (best[next] as number) - 1e-9) {
        best[next] = c;
        from[next] = t;
      }
    }
  }
  let bestMask = -1;
  let bestCost = INF;
  for (let mask = 0; mask < 1 << m; mask++) {
    if (popcount(mask) === n && (best[mask] as number) < bestCost - 1e-9) {
      bestCost = best[mask] as number;
      bestMask = mask;
    }
  }
  let mask = bestMask;
  for (let k = n - 1; k >= 0; k--) {
    const t = from[mask] as number;
    const spot = targets[t] as PlaySpot;
    out[slots[k] as number] = { depth: spot.depth, wide: spot.wide };
    mask &= ~(1 << t);
  }
  return out;
}
