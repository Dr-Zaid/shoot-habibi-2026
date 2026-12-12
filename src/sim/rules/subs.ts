/**
 * Substitutions, Law 3 (Milestone 4, step 6; research 11.8). Pure: the rules about how many changes and when (`SubsBook`), and the
 * computer's choice of who to change (`chooseComputerSubs`). No drawing, no clock; the choice draws from the generator it is given and
 * from nothing else. The match (src/sim/match.ts) runs the walk off and on; this file decides what is allowed and what is wanted.
 *
 *  - A bench of seven (the last seven of the team file). Up to five changes in a match, in at most three stoppages (the Laws' "opportunities")
 *    plus half-time, which is not counted. Several players may be changed in one stoppage.
 *  - A change happens only at a stoppage: a person's request waits in the queue until the next one. A man who was sent off cannot be
 *    replaced, a substitute who was sent off cannot be replaced either, and a man who has been taken off cannot come back on.
 *  - The computer changes tired players from about 55 match minutes, and, when it is losing late, sometimes puts a forward on for a defender
 *    or a midfielder. The slot keeps its place in the team's shape, so this is a change of ratings (a striker's shooting and pace in that man's
 *    role), not of formation: a formation change (3-4-3) is not built. It never changes the keeper, and never a team a person plays: that is his call.
 */
import type { Position } from '../../data/team';
import type { Rng } from '../rng';

export const SUBS = {
  maxChanges: 5,
  /** Stoppages in which a team may change players; half-time does not count (the first half's windows are used up before it). */
  maxWindows: 3,
  /** The computer makes no change in play before this match minute; and a tactical one (a forward on) not before `tacticalFrom` while behind. */
  firstMinute: 55,
  tacticalFrom: 68,
  /** A man is tired when the average of his stamina bar over the last `fatigueSeconds` real seconds is under this (0..1). */
  tiredBelow: 0.62,
  /** At half-time a computer team only changes a man this tired. */
  halfTimeTiredBelow: 0.5,
  /** Most changes the computer makes in one stoppage, and the least match minutes between two of its windows. */
  perWindow: 2,
  gapMinutes: 8,
  /** The chance a trailing computer team makes its tactical change at a stoppage once it is late enough. */
  tacticalChance: 0.5,
  /** The averaging time of the fatigue measure (real seconds). */
  fatigueSeconds: 75,
} as const;

/** Who can stand in for whom when no bench player has the same position (first choice first). */
export const SIMILAR: Record<Position, readonly Position[]> = {
  GK: [],
  LB: ['RB', 'CB', 'LM'],
  RB: ['LB', 'CB', 'RM'],
  CB: ['RB', 'LB', 'CM'],
  LM: ['RM', 'CM', 'ST'],
  RM: ['LM', 'CM', 'ST'],
  CM: ['LM', 'RM', 'CB'],
  ST: ['LM', 'RM', 'CM'],
};

export type RefusedBecause = 'changes' | 'windows' | 'duplicate' | 'notOnPitch' | 'notOnBench' | 'sentOff' | 'goalkeeper';

export interface QueuedChange {
  /** The slot (0 to 10) of the man who goes off, and the team-file index (11 to 17) of the man who comes on. */
  slot: number;
  bench: number;
}

export interface MadeChange extends QueuedChange {
  team: 0 | 1;
  /** The match step and half it was made in, and the team-file index of the man who went off. */
  step: number;
  half: 1 | 2;
  off: number;
  /** Made at half-time (not counted as a window). */
  halfTime: boolean;
}

/** The limits and the queue of both teams. */
export class SubsBook {
  /** Changes made and windows used by each team. */
  readonly changes: [number, number] = [0, 0];
  readonly windows: [number, number] = [0, 0];
  /** The requests waiting for the next stoppage. */
  readonly queue: [QueuedChange[], QueuedChange[]] = [[], []];
  readonly made: MadeChange[] = [];
  /** The match minute of each team's last window (a computer team spaces its changes out), -Infinity before the first. */
  readonly lastWindow: [number, number] = [-Infinity, -Infinity];

  /**
   * May this team ask for this change now? `onPitch`: the man in `slot` is on the pitch (not sent off); `onBench`: `bench` is a man on the
   * bench who has not come on and has not been sent off. Counts what is already waiting in the queue. A request in the second half after the
   * third window is refused; in the first half it may wait for half-time.
   */
  check(team: 0 | 1, half: 1 | 2, c: QueuedChange, facts: { onPitch: boolean; onBench: boolean; goalkeeper: boolean }): RefusedBecause | null {
    const q = this.queue[team];
    if (!facts.onPitch) return 'notOnPitch';
    if (!facts.onBench) return 'notOnBench';
    if (facts.goalkeeper) return 'goalkeeper';
    if (q.some((x) => x.slot === c.slot || x.bench === c.bench)) return 'duplicate';
    if (this.changes[team] + q.length >= SUBS.maxChanges) return 'changes';
    if (half === 2 && this.windows[team] >= SUBS.maxWindows) return 'windows';
    return null;
  }

  /** Adds the request to the queue (the caller has checked it). */
  push(team: 0 | 1, c: QueuedChange): void {
    this.queue[team].push({ slot: c.slot, bench: c.bench });
  }

  /** Takes the request for this slot out of the queue. */
  cancel(team: 0 | 1, slot: number): boolean {
    const q = this.queue[team];
    const at = q.findIndex((x) => x.slot === slot);
    if (at < 0) return false;
    q.splice(at, 1);
    return true;
  }

  /** The requests that can be made at this stoppage: all of them at half-time, all of them if a window is left, otherwise none (they stay for half-time). */
  due(team: 0 | 1, atHalfTime: boolean): QueuedChange[] {
    const q = this.queue[team];
    if (q.length === 0) return [];
    if (atHalfTime || this.windows[team] < SUBS.maxWindows) return q.slice(0, Math.max(0, SUBS.maxChanges - this.changes[team]));
    return [];
  }

  /** The changes in `done` were made at this stoppage: they leave the queue, the changes are counted, and a window is used unless it was half-time. */
  record(team: 0 | 1, done: readonly MadeChange[], atHalfTime: boolean, minute: number): void {
    if (done.length === 0) return;
    for (const d of done) {
      const at = this.queue[team].findIndex((x) => x.slot === d.slot && x.bench === d.bench);
      if (at >= 0) this.queue[team].splice(at, 1);
      this.made.push(d);
    }
    this.changes[team] += done.length;
    if (!atHalfTime) {
      this.windows[team]++;
      this.lastWindow[team] = minute;
    }
  }

  /** Throws away what is still waiting (the second half has no window left for it, or the player it was for has gone). */
  clearQueue(team: 0 | 1): void {
    this.queue[team].length = 0;
  }

  changesLeft(team: 0 | 1): number {
    return SUBS.maxChanges - this.changes[team];
  }

  windowsLeft(team: 0 | 1): number {
    return SUBS.maxWindows - this.windows[team];
  }
}

/** One man on the pitch, as the computer's choice sees him. */
export interface PitchView {
  slot: number;
  position: Position;
  /** The average of his stamina bar over the last `SUBS.fatigueSeconds`: 1 fresh, 0 spent. */
  fatigue: number;
}

/** One man on the bench who is free to come on. */
export interface BenchView {
  bench: number;
  position: Position;
}

export interface SubView {
  /** The match minute now (0 to 90 and beyond), and whether this is half-time. */
  minute: number;
  halfTime: boolean;
  changesLeft: number;
  windowsLeft: number;
  lastWindow: number;
  /** Goals scored minus goals conceded, for this team. */
  goalDiff: number;
  pitch: readonly PitchView[];
  bench: readonly BenchView[];
}

/** The bench man who stands in best for a man of this position: the same position, else the nearest in `SIMILAR`. Null when the bench has nobody who fits (the tired man stays on). */
export function pickBench(position: Position, bench: readonly BenchView[], taken: ReadonlySet<number>): BenchView | null {
  const free = bench.filter((b) => !taken.has(b.bench) && b.position !== 'GK');
  const order: Position[] = [position, ...SIMILAR[position]];
  for (const p of order) {
    const hit = free.find((b) => b.position === p);
    if (hit) return hit;
  }
  return null;
}

/**
 * What the computer wants to change at this stoppage. Tired players first (the most tired first, at most `perWindow` in a window), then, when
 * the team is behind and it is late, a tactical change now and then (a forward for a defender, else for a midfielder). `rng` is the match's
 * substitution generator and is drawn from only when the tactical change is in question. Returns slots and bench indices; never the keeper.
 */
export function chooseComputerSubs(v: SubView, rng: Rng): QueuedChange[] {
  const out: QueuedChange[] = [];
  if (v.changesLeft <= 0 || (!v.halfTime && v.windowsLeft <= 0)) return out;
  if (!v.halfTime && (v.minute < SUBS.firstMinute || v.minute - v.lastWindow < SUBS.gapMinutes)) return out;
  const limit = Math.min(SUBS.perWindow, v.changesLeft);
  const taken = new Set<number>();
  const used = new Set<number>();
  const bar = v.halfTime ? SUBS.halfTimeTiredBelow : SUBS.tiredBelow;
  const tired = v.pitch
    .filter((p) => p.position !== 'GK' && p.fatigue < bar)
    .sort((a, b) => a.fatigue - b.fatigue || a.slot - b.slot);
  for (const p of tired) {
    if (out.length >= limit) break;
    const b = pickBench(p.position, v.bench, taken);
    if (!b) continue;
    taken.add(b.bench);
    used.add(p.slot);
    out.push({ slot: p.slot, bench: b.bench });
  }
  // a tactical change: behind late in the match, a forward for a defender (else a midfielder)
  if (!v.halfTime && out.length < limit && v.goalDiff < 0 && v.minute >= SUBS.tacticalFrom) {
    const forward = v.bench.find((b) => b.position === 'ST' && !taken.has(b.bench));
    if (forward && rng.next() < SUBS.tacticalChance) {
      const cands = v.pitch.filter((p) => !used.has(p.slot) && p.position !== 'GK' && p.position !== 'ST');
      const rank = (p: PitchView) => (p.position === 'CB' ? 0 : p.position === 'LB' || p.position === 'RB' ? 1 : 2);
      cands.sort((a, b) => rank(a) - rank(b) || a.fatigue - b.fatigue || a.slot - b.slot);
      const out0 = cands[0];
      if (out0) out.push({ slot: out0.slot, bench: forward.bench });
    }
  }
  return out;
}
