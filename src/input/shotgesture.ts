/**
 * The Shoot button's slide (Round 7, section F). Pure: positions and times come in, the shot bits go out.
 *
 * Press and hold Shoot to charge, as always. Where the thumb is when it lets go decides the shot: still on the spot it pressed, the
 * power shot; slid up, a chip; slid left or right, a finesse shot curling that way (the kicker's left or right). The slide is measured
 * from where the thumb came down, not from the button's middle, so a thumb that lands near an edge has the same room every way.
 *
 * The numbers, for an iPhone 11 in landscape (896 x 414 points, a button about 170 points square, 163 points to the inch):
 *  - `SLIDE_PX` 36 points (about 5.6 mm): well beyond the 10 to 15 points a thumb drifts while it presses hard, well short of the
 *    1 cm a deliberate slide covers, and far inside the button, so the slide never needs to reach another button.
 *  - `BACK_PX` 26 points: a slid thumb must come back this near to its spot to be a power shot again (no flicker on the edge).
 *  - The ways: up is the 100 degrees round straight up; left and right are what is beside it down to 45 degrees below level; a thumb
 *    slid down is still the power shot. `EDGE_DEG` of slack keeps the shot it has on the border between two ways.
 *  - `LINGER_MS` 150: the bits stay on the wire this long after the thumb lets go, so the packet that lets Shoot go carries them even
 *    when the wire holds Shoot down a little longer (`MIN_PRESS_MS`) or the computer skips a packet.
 */
import { shotStyleBits, type ShotStyle } from '../net/protocol';

export const SLIDE_PX = 36;
export const BACK_PX = 26;
export const EDGE_DEG = 8;
export const LINGER_MS = 150;

export type ShotZone = 'power' | 'chip' | 'left' | 'right';

/** The way a slide of (dx, dy) screen points (y down) points, ignoring how far. */
export function wayOf(dx: number, dy: number, current: ShotZone = 'power'): ShotZone {
  const deg = (Math.atan2(-dy, dx) * 180) / Math.PI; // 90 is straight up, 0 right, 180 / -180 left
  const e = (z: ShotZone) => (z === current ? EDGE_DEG : 0);
  if (deg >= 40 - e('chip') && deg <= 140 + e('chip')) return 'chip';
  if (deg > -45 - e('right') && deg < 40 + e('right')) return 'right';
  if (deg > 140 - e('left') || deg < -135 + e('left')) return 'left';
  return 'power';
}

export function styleOfZone(z: ShotZone): { style: ShotStyle; curl: -1 | 0 | 1 } {
  if (z === 'chip') return { style: 'chip', curl: 0 };
  if (z === 'left') return { style: 'finesse', curl: 1 };
  if (z === 'right') return { style: 'finesse', curl: -1 };
  return { style: 'power', curl: 0 };
}

/** The word the Shoot button shows for a slide, or null for the plain one. */
export function wordOfZone(z: ShotZone): string | null {
  return z === 'chip' ? 'Chip' : z === 'left' || z === 'right' ? 'Finesse' : null;
}

export class ShotGesture {
  private id = -1;
  private x0 = 0;
  private y0 = 0;
  /** The shot the thumb asks for now (or asked for when it let go). */
  zone: ShotZone = 'power';
  private endedAt = -Infinity;

  /** A thumb came down on Shoot (with its attack meaning). */
  begin(id: number, x: number, y: number): void {
    this.id = id;
    this.x0 = x;
    this.y0 = y;
    this.zone = 'power';
    this.endedAt = -Infinity;
  }

  /** True while this thumb is the one on Shoot. */
  has(id: number): boolean {
    return id === this.id;
  }

  get active(): boolean {
    return this.id !== -1;
  }

  /** The thumb moved. True when the shot it asks for changed. */
  move(id: number, x: number, y: number): boolean {
    if (id !== this.id) return false;
    const dx = x - this.x0;
    const dy = y - this.y0;
    const d = Math.hypot(dx, dy);
    let z: ShotZone = this.zone;
    if (this.zone === 'power') {
      if (d >= SLIDE_PX) z = wayOf(dx, dy);
    } else if (d < BACK_PX) {
      z = 'power';
    } else {
      z = wayOf(dx, dy, this.zone);
    }
    if (z === this.zone) return false;
    this.zone = z;
    return true;
  }

  /** The thumb let go: the shot it chose stays on the wire for `LINGER_MS`. */
  end(id: number, now: number): void {
    if (id !== this.id) return;
    this.id = -1;
    this.endedAt = now;
  }

  /** Everything up at once (the phone was put away): nothing lingers. */
  clear(): void {
    this.id = -1;
    this.zone = 'power';
    this.endedAt = -Infinity;
  }

  /** The shot bits to put on the wire now. */
  bits(now: number): number {
    if (this.id === -1 && now - this.endedAt > LINGER_MS) {
      this.zone = 'power';
      return 0;
    }
    const s = styleOfZone(this.zone);
    return shotStyleBits(s.style, s.curl);
  }

  /** The word on the Shoot button while the thumb is on it, or null for the plain one. */
  word(): string | null {
    return this.id === -1 ? null : wordOfZone(this.zone);
  }
}
