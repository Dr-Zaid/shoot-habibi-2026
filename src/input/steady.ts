/**
 * Is the phone being held still, the way its owner likes to hold it? Then that angle can become neutral by itself. Pure.
 */
export const STEADY = {
  /** The angle may wander this many degrees and still count as still. */
  within: 3,
  /** For this long. */
  forMs: 2000,
} as const;

export class SteadyHold {
  private from = -1;
  private lo = 0;
  private hi = 0;

  /** The newest angle. Returns how far along the hold is, 0..1; 1 is "now". A move starts it again. */
  update(angle: number, now: number): number {
    if (this.from >= 0) {
      this.lo = Math.min(this.lo, angle);
      this.hi = Math.max(this.hi, angle);
    }
    if (this.from < 0 || this.hi - this.lo > STEADY.within) {
      this.from = now;
      this.lo = this.hi = angle;
    }
    return Math.min(1, (now - this.from) / STEADY.forMs);
  }

  reset(): void {
    this.from = -1;
  }
}
