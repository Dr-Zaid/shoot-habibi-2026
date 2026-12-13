/**
 * The replay's own clock. A shot says how fast the picture runs at a few frames of the recording (1 = real time, 0.25 = quarter speed);
 * this turns that into "which moment of the recording is on screen `u` seconds into the shot". Between the named frames the speed eases
 * from one to the next, so slow motion arrives and leaves without a jerk. Pure numbers.
 */
import { STEPS_PER_SECOND } from './replay-record';

export interface SpeedKey {
  /** Frame of the recording. */
  at: number;
  /** Speed there: 1 = real time. */
  rate: number;
}

/** Table step, in frames of the recording. */
const GRID = 0.25;

export class TimeCurve {
  /** Seconds on screen. */
  readonly duration: number;
  private readonly start: number;
  /** Screen time (s) at each grid step of the recording. */
  private readonly table: Float64Array;

  constructor(private readonly keys: readonly SpeedKey[]) {
    const first = keys[0];
    const last = keys[keys.length - 1];
    if (!first || !last || last.at <= first.at) throw new Error('a time curve needs two frames in order');
    for (let i = 0; i < keys.length; i++) if (!(keys[i]!.rate > 0) || (i > 0 && keys[i]!.at <= keys[i - 1]!.at)) throw new Error('a time curve runs forwards');
    this.start = first.at;
    const n = Math.max(1, Math.ceil((last.at - first.at) / GRID));
    this.table = new Float64Array(n + 1);
    const h = (last.at - first.at) / n;
    for (let i = 1; i <= n; i++) this.table[i] = this.table[i - 1]! + h / (STEPS_PER_SECOND * this.rateAt(first.at + (i - 0.5) * h));
    this.duration = this.table[n]!;
  }

  /** The speed at a frame of the recording. */
  rateAt(frame: number): number {
    const k = this.keys;
    if (frame <= k[0]!.at) return k[0]!.rate;
    for (let i = 1; i < k.length; i++) {
      const b = k[i]!;
      if (frame > b.at) continue;
      const a = k[i - 1]!;
      const t = (frame - a.at) / (b.at - a.at);
      return a.rate + (b.rate - a.rate) * t * t * (3 - 2 * t);
    }
    return k[k.length - 1]!.rate;
  }

  /** The moment of the recording shown `u` seconds into the shot (clamped to the shot). */
  at(u: number): number {
    const n = this.table.length - 1;
    const end = this.keys[this.keys.length - 1]!.at;
    if (u <= 0) return this.start;
    if (u >= this.duration) return end;
    let lo = 0;
    let hi = n;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.table[mid]! <= u) lo = mid;
      else hi = mid;
    }
    const a = this.table[lo]!;
    const t = (u - a) / (this.table[hi]! - a);
    return this.start + ((lo + t) / n) * (end - this.start);
  }

  /** Seconds into the shot at which a frame of the recording is shown. */
  when(frame: number): number {
    const n = this.table.length - 1;
    const end = this.keys[this.keys.length - 1]!.at;
    const x = Math.max(0, Math.min(n, ((frame - this.start) / (end - this.start)) * n));
    const i = Math.min(n - 1, Math.floor(x));
    return this.table[i]! + (this.table[i + 1]! - this.table[i]!) * (x - i);
  }
}

/** Keys in rising order with at least one frame between them; a key that has been squeezed out by its neighbours is dropped. */
export function speedKeys(...keys: SpeedKey[]): SpeedKey[] {
  const out: SpeedKey[] = [];
  for (const k of keys) {
    const last = out[out.length - 1];
    if (!last || k.at >= last.at + 1) out.push(k);
  }
  return out;
}
