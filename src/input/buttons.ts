/**
 * Thumbs on buttons. Pure: positions and times come in, button bits go out.
 *
 *  - `Thumbs` says which button each thumb holds. Touching down takes the nearest button, so every px of that side of the phone presses
 *    something. A thumb that slides changes button only once it is well inside the other one, so a drifting thumb never lets go of a shot.
 *  - `WireBits` keeps every press on the wire long enough for the computer to see it. The computer looks once per picture, at
 *    the newest packet only, so a tap shorter than a picture would otherwise never have happened.
 */
export interface Target {
  bit: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** A sliding thumb must be this many px inside another button to take it. */
export const SLIDE_INSET = 10;

export class Thumbs {
  private targets: readonly Target[] = [];
  private readonly held = new Map<number, number>();
  /** The buttons down right now. */
  bits = 0;

  setTargets(targets: readonly Target[]): void {
    this.targets = targets;
  }

  /** A thumb came down. Returns the bit it presses (0: there are no buttons). */
  down(id: number, x: number, y: number): number {
    let best = 0;
    let bestD = Infinity;
    for (const t of this.targets) {
      const dx = Math.max(t.left - x, 0, x - t.right);
      const dy = Math.max(t.top - y, 0, y - t.bottom);
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = t.bit;
      }
    }
    if (best) this.held.set(id, best);
    this.sum();
    return best;
  }

  /** A thumb moved. True when it took another button. */
  move(id: number, x: number, y: number): boolean {
    const now = this.held.get(id);
    if (now === undefined) return false;
    for (const t of this.targets) {
      if (t.bit === now || x < t.left + SLIDE_INSET || x > t.right - SLIDE_INSET || y < t.top + SLIDE_INSET || y > t.bottom - SLIDE_INSET) continue;
      this.held.set(id, t.bit);
      this.sum();
      return true;
    }
    return false;
  }

  up(id: number): boolean {
    const had = this.held.delete(id);
    this.sum();
    return had;
  }

  has(id: number): boolean {
    return this.held.has(id);
  }

  clear(): void {
    this.held.clear();
    this.bits = 0;
  }

  private sum(): void {
    let b = 0;
    for (const bit of this.held.values()) b |= bit;
    this.bits = b;
  }
}

/** A press stays on the wire at least this long: three pictures at 60 a second, one and a half at 30. Well under the 250 ms that make a slide. */
export const MIN_PRESS_MS = 50;
/** And between two presses of the same button the wire shows it let go for at least this long. */
export const MIN_GAP_MS = 34;

export class WireBits {
  /** What the packets carry. */
  bits = 0;
  private thumbs = 0;
  /** For each button: the changes of the thumb the wire has not shown yet, and when the wire last changed. */
  private readonly waiting = new Map<number, number>();
  private readonly since = new Map<number, number>();

  /** Bring the wire towards the thumbs. Call on every change and on every beat. True when the wire changed. */
  update(thumbs: number, now: number): boolean {
    const was = this.bits;
    for (let bit = 1; bit < 256; bit <<= 1) {
      let owed = this.waiting.get(bit) ?? 0;
      // three at most are kept (let go, press, let go): a thumb cannot do more in so short a time
      if (((thumbs ^ this.thumbs) & bit) !== 0) owed = owed >= 3 ? owed - 1 : owed + 1;
      const least = (this.bits & bit) !== 0 ? MIN_PRESS_MS : MIN_GAP_MS;
      if (owed > 0 && now - (this.since.get(bit) ?? -Infinity) >= least) {
        this.bits ^= bit;
        this.since.set(bit, now);
        owed--;
      }
      this.waiting.set(bit, owed);
    }
    this.thumbs = thumbs;
    return this.bits !== was;
  }

  /** Everything up at once: the phone was put away. */
  clear(): void {
    this.bits = 0;
    this.thumbs = 0;
    this.waiting.clear();
    this.since.clear();
  }
}
