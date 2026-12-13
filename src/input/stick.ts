/**
 * The phone's stick: where the thumb is, turned into what goes on the wire. Pure: no page, no clock.
 *
 *  - The stick is where the thumb lands, so touching down never moves the player.
 *  - A thumb that drifts past `LEASH` px drags the base along, so turning back is always at most that far away.
 *  - Near the edge of the glass there is no room for a full push, so the push is measured against the room there is.
 *  - Three shelves: a walk, a jog and a run each cover a wide band of the push, so a thumb that trembles a few pixels keeps its speed.
 *
 * The computer shapes the stick too (src/sim/stick.ts: dead zone, walk band). `pushToWire` sends the value that comes out of
 * that shaping as the speed we want, so there is one dead zone and one curve, not two on top of each other.
 */
import { SIM } from '../sim/config';

/** A push of this many px is a full push. */
export const STICK_RADIUS = 60;
/** The base follows the thumb once it is further away than this. */
export const LEASH = 75;
/** The smallest radius a push is measured against beside the edge of the glass. */
const EDGE_RADIUS = 34;
/** Px kept free at the very edge: a thumb cannot be read there. */
const EDGE_MARGIN = 6;

/** The push in px and the speed (m/s) it asks for; straight lines between. The flat stretches are the shelves. */
export const SHELVES: readonly (readonly [px: number, speed: number])[] = [
  [SIM.player.stickDeadzone * STICK_RADIUS, 0],
  [20, 2.25],
  [32, 2.7],
  [38, 3.35],
  [46, 3.65],
  [53, SIM.player.jogSpeed],
];

/** The speed (m/s) a push of `px` asks for, with the phone held still. */
export function pushSpeed(px: number): number {
  let prev = SHELVES[0]!;
  if (px <= prev[0]) return 0;
  for (const p of SHELVES) {
    if (px <= p[0]) return prev[1] + ((p[1] - prev[1]) * (px - prev[0])) / (p[0] - prev[0] || 1);
    prev = p;
  }
  return prev[1];
}

/** The stick length (0..1) to send for a push of `px`: the computer's own curve, run backwards. */
export function pushToWire(px: number): number {
  const p = SIM.player;
  if (px <= SHELVES[0]![0]) return 0;
  const last = SHELVES[SHELVES.length - 1]![0];
  // past the run shelf's edge: full, rising to exactly 1 at the rim
  if (px >= last) return Math.min(1, p.stickFull + ((1 - p.stickFull) * (px - last)) / (STICK_RADIUS - last));
  const v = pushSpeed(px);
  const share = v <= p.closeSpeed ? (v * p.walkBand) / p.closeSpeed : p.walkBand + ((1 - p.walkBand) * (v - p.closeSpeed)) / (p.jogSpeed - p.closeSpeed);
  return p.stickDeadzone + share * (p.stickFull - p.stickDeadzone);
}

export class ThumbStick {
  /** What goes on the wire, -1..1; up on the screen is positive y. */
  x = 0;
  y = 0;
  held = false;
  /** Where the base is and how far the knob is from it, px, for the drawing. */
  baseX = 0;
  baseY = 0;
  knobX = 0;
  knobY = 0;
  private width = Infinity;
  private height = Infinity;

  /** The size of the screen, for the push beside an edge. */
  setScreen(width: number, height: number): void {
    this.width = width;
    this.height = height;
  }

  down(x: number, y: number): void {
    this.held = true;
    this.baseX = x;
    this.baseY = y;
    this.set(0, 0);
  }

  /** The thumb moved. True when the value on the wire changed. */
  move(x: number, y: number): boolean {
    if (!this.held) return false;
    let dx = x - this.baseX;
    let dy = y - this.baseY;
    const far = Math.hypot(dx, dy);
    if (far > LEASH) {
      const pull = (far - LEASH) / far;
      this.baseX += dx * pull;
      this.baseY += dy * pull;
      dx -= dx * pull;
      dy -= dy * pull;
    }
    return this.set(dx, dy);
  }

  up(): void {
    this.held = false;
    this.set(0, 0);
  }

  private set(dx: number, dy: number): boolean {
    const px = this.x;
    const py = this.y;
    const roomX = dx < 0 ? this.baseX : this.width - this.baseX;
    const roomY = dy < 0 ? this.baseY : this.height - this.baseY;
    const ex = dx * stretch(roomX);
    const ey = dy * stretch(roomY);
    const len = Math.hypot(ex, ey);
    const wire = pushToWire(len);
    this.x = len > 0 ? (ex / len) * wire : 0;
    this.y = len > 0 ? -(ey / len) * wire : 0;
    const drawn = Math.hypot(dx, dy);
    const k = drawn > STICK_RADIUS ? STICK_RADIUS / drawn : 1;
    this.knobX = dx * k;
    this.knobY = dy * k;
    return this.x !== px || this.y !== py;
  }
}

/** How much a push towards an edge `room` px away is worth: 1 with room for a full push, more without. */
function stretch(room: number): number {
  const r = room - EDGE_MARGIN;
  return r >= STICK_RADIUS ? 1 : STICK_RADIUS / Math.max(EDGE_RADIUS, r);
}

/** The arrows of the menu state: one of four directions at full push, or nothing in the middle. `dx`, `dy` from the middle of the cross, px. */
export function arrowOf(dx: number, dy: number, dead = 24): { x: number; y: number } {
  if (Math.hypot(dx, dy) < dead) return { x: 0, y: 0 };
  return Math.abs(dx) >= Math.abs(dy) ? { x: Math.sign(dx), y: 0 } : { x: 0, y: -Math.sign(dy) };
}
