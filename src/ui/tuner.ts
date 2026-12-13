/**
 * The part of the graphics setting that thinks: from how fast frames come it decides how many pixels to draw, and only then which level.
 * Pure arithmetic on numbers it is given (no page, no clock of its own), so tests/tuner.test.ts plays it whole machines in a millisecond.
 *
 * What it is told each frame: when the frame began, and sometimes how long the graphics chip needed for one (`busy`, from a fence, null when
 * unknown). What it does:
 *  - Slow frames, or pictures queueing up for the chip, and the chip is what they wait for: fewer pixels, one small step at a time (about 7% narrower each), more only if the game is
 *    really slow. At the smallest size and still slow: one level down.
 *  - Smooth for a while: one step back up. Fast when the chip is known to have room, slowly when that is not known. A step up that turns out too much is
 *    taken back at once and the next try waits twice as long, so the picture never pumps.
 *  - Frames that come slowly while the chip is idle are not the picture's fault: a 30 Hz battery saver, a 50 Hz screen, a busy page. Nothing changes.
 *    But that excuse only covers frames a screen or a saver can explain (30 a second at the slowest). Below about 20 a second for two windows running nothing is excused, and below
 *    about 15 the game is unplayable: it goes down to the lowest level at once. A reading of the chip that stopped coming (the fence was never seen to open
 *    while the queue grew) is thrown away, never trusted for ever.
 */

/** Sides of the picture, as shares of the level's own size. Neighbours differ by about 7%, which nobody sees change. */
export const SCALES = [1, 0.93, 0.865, 0.805, 0.75, 0.695, 0.645, 0.6, 0.555, 0.5] as const;

/** 60 frames a second, and the average (ms) that still counts as holding it: one refresh in thirty may be missed. */
const FRAME = 1000 / 60;
const SMOOTH = FRAME * 1.035;
/** Frames are judged over windows of this many ms. */
const WINDOW = 400;
/** Frames right after a change are not counted (ms): new pictures are made then. */
const SETTLE = 150;
/** A longer wait than this (ms) is a hidden tab or a stall, not a slow frame. Several in a row are a very slow machine after all. */
const GAP = 250;
/**
 * A picture that comes back later than this (ms) stood in a queue behind others: browsers keep showing 60 a second for a while as the queue grows, and the
 * game answers the controls that much later. It counts as slow. A picture that would cost more than `NEAR` is not tried without a sign of room.
 */
const QUEUED = FRAME * 2.2;
const NEAR = FRAME * 0.9;
/** Under this share of the frame, the chip was waiting, not working. */
const IDLE = 0.55;
/**
 * Two windows in a row slower than this on average (ms, under 20 a second) are not explained by a screen, a 30 Hz saver or a quiet chip: whatever the chip reads, the game must cost
 * less. Under SEVERE (15 a second) for two windows running, the smallest size comes at once, and then the lowest allowed level.
 */
const STALL = FRAME * 3;
const SEVERE = FRAME * 4;
/** Frames this long (ms) several in a row are a sustained stall, not a hiccup: they are counted even when they are longer than GAP. */
const HEAVY = 100;
/** Windows in a row without one reading of the chip, after which what it last said is forgotten. */
const STALE = 2;

export interface TunerOptions {
  /** How many levels there are, and the one to start at. */
  levels: number;
  level: number;
  /** Where to start in SCALES. */
  step?: number;
  /** The width of the picture at a level at full size, in pixels, and the smallest share of it that still looks right. */
  width(level: number): number;
  floor(level: number): number;
  /** Levels it may use (a person who picked a level keeps it, and only the pixels move). */
  lowest?: number;
  highest?: number;
}

export class Tuner {
  level: number;
  step: number;
  /** Average frame time of the last window (ms), and what the chip needed for a picture (ms, null unknown). */
  average = 0;
  busy: number | null = null;
  /** True until the picture has kept still for a while the first time. */
  settling = true;
  private readonly lowest: number;
  private readonly highest: number;
  private last = 0;
  private quietUntil = 0;
  private gaps = 0;
  private heavy = 0;
  private severe = 0;
  private stalled = 0;
  private unseen = 0;
  private intervals: number[] = [];
  private busies: number[] = [];
  private waits: number[] = [];
  /** How long pictures waited in line lately (ms), null unknown. */
  queue: number | null = null;
  private calm = 0;
  private slowAtFloor = 0;
  private changedAt = 0;
  private begun = 0;
  private raisedAt = -Infinity;
  private raisedLevelAt = -Infinity;
  /** How long it must be smooth before a step up is tried without knowing that the chip has room (ms); the same for a level. */
  private patience = 4000;
  private levelPatience = 15000;

  constructor(private readonly o: TunerOptions) {
    this.lowest = o.lowest ?? 0;
    this.highest = o.highest ?? o.levels - 1;
    this.level = Math.min(this.highest, Math.max(this.lowest, o.level));
    this.step = Math.min(this.lastStep(this.level), o.step ?? 0);
  }

  get scale(): number {
    return SCALES[this.step]!;
  }

  private lastStep(level: number): number {
    const floor = this.o.floor(level) - 0.01;
    let i = SCALES.length - 1;
    while (i > 0 && SCALES[i]! < floor) i--;
    return i;
  }

  /** Forget the frames counted so far, not what has been decided: after a replay, a hidden tab. */
  pause(): void {
    this.last = 0;
    this.intervals = [];
    this.busies = [];
    this.waits = [];
    this.gaps = this.heavy = this.severe = this.stalled = 0;
  }

  /** What the chip needed for one picture (ms), and how long it waited in line before the chip took it (ms, the fence's own lateness included). */
  chip(ms: number, waited = 0): void {
    this.busies.push(ms);
    this.waits.push(waited);
  }

  /** A frame begins (ms, any clock). Returns true when the picture changes size or level. */
  frame(now: number): boolean {
    if (!this.begun) {
      this.begun = this.changedAt = now;
      this.quietUntil = now + 300;
    }
    const dt = this.last ? now - this.last : 0;
    this.last = now;
    if (dt <= 0 || now < this.quietUntil) return false;
    // frames that are long again and again are the speed of the machine, however long: only the first two are taken for a stall of the page
    this.heavy = dt > HEAVY ? this.heavy + 1 : 0;
    if (dt > GAP && this.heavy < 3 && ++this.gaps < 4) {
      this.intervals = [];
      this.busies = [];
      this.waits = [];
      return false;
    }
    if (dt <= GAP) this.gaps = 0;
    this.intervals.push(dt);
    let sum = 0;
    for (const v of this.intervals) sum += v;
    if (sum < WINDOW || this.intervals.length < 4) return false;

    const n = this.intervals.length;
    // one odd frame in a window is a hiccup (the browser tidying up), not a speed
    this.average = n >= 10 ? (sum - Math.max(...this.intervals)) / (n - 1) : sum / n;
    if (this.busies.length) {
      this.busy = median(this.busies);
      this.queue = median(this.waits);
      this.unseen = 0;
    } else if (++this.unseen >= STALE) {
      // no fence came back for a while: what the chip once needed says nothing about now (under a deep queue the fences may never open)
      this.busy = this.queue = null;
    }
    this.intervals = [];
    this.busies = [];
    this.waits = [];
    const changed = this.judge(now, sum);
    if (changed) {
      this.changedAt = now;
      this.quietUntil = now + SETTLE;
      this.calm = this.slowAtFloor = 0;
      // what the chip needed was for another size
      this.busy = this.queue = null;
    }
    if (now - this.changedAt > 1500 && now - this.begun > 1500) this.settling = false;
    return changed;
  }

  private judge(now: number, ms: number): boolean {
    const { average, busy } = this;
    // frames that come slowly though the chip has long finished: the screen, the battery saver or the page. Fewer pixels would not help.
    // under 15 a second for two windows running: not a hiccup, a machine that cannot play this at all
    this.severe = average > SEVERE ? this.severe + 1 : 0;
    this.stalled = average > STALL ? this.stalled + 1 : 0;
    const dire = this.severe >= 2;
    // one slow window may still be the page or the screen; two running are the machine
    const waiting = average > SMOOTH && this.stalled < 2 && busy !== null && busy < IDLE * average;
    const queue = this.queue !== null && this.queue > QUEUED && !waiting;
    if (queue || (average > SMOOTH && !waiting)) {
      this.calm = 0;
      // a step up was too much
      if (now - this.raisedAt < 4000) this.patience = Math.min(this.patience * 2, 120_000);
      if (now - this.raisedLevelAt < 10_000) this.levelPatience = Math.min(this.levelPatience * 3, 600_000);
      const last = this.lastStep(this.level);
      if (this.step < last) {
        this.step = Math.min(last, dire ? last : this.step + (average > 30 || (this.queue ?? 0) > 2 * QUEUED ? 3 : average > 22 || (this.queue ?? 0) > 1.35 * QUEUED ? 2 : 1));
        return true;
      }
      if (this.level === this.lowest || ++this.slowAtFloor < (dire ? 1 : 3)) return false;
      this.toLevel(dire ? this.lowest : this.level - 1);
      return true;
    }
    this.slowAtFloor = 0;
    this.calm += ms;
    // room only while pictures do not wait in line either: under load the fences can open together and make a picture look cheap
    const short = this.queue === null || this.queue < FRAME;
    const room = (more: number, share: number): boolean => busy !== null && short && busy * more < share * FRAME;
    // not known to have room, but nothing speaks against a try
    const blind = (more: number): boolean => !waiting && short && (busy === null || busy * more < NEAR);
    if (this.step > 0) {
      const more = (SCALES[this.step - 1]! / SCALES[this.step]!) ** 2;
      if (this.calm < (room(more, 0.75) ? 1000 : blind(more) ? this.patience : Infinity)) return false;
      this.step -= this.step > 1 && room(more * more, 0.5) ? 2 : 1;
      this.raisedAt = now;
      return true;
    }
    if (this.level >= this.highest || this.calm < (room(2.2, 0.75) ? Math.min(2500, this.levelPatience) : blind(1.3) ? this.levelPatience : Infinity)) return false;
    this.toLevel(this.level + 1);
    this.raisedAt = this.raisedLevelAt = now;
    return true;
  }

  /** Another level at about as many pixels as now, so that the change is in what is drawn and not in how sharp it is. */
  private toLevel(level: number): void {
    const pixels = this.o.width(this.level) * this.scale;
    this.level = level;
    const last = this.lastStep(level);
    let step = 0;
    while (step < last && this.o.width(level) * SCALES[step]! > pixels * 1.03) step++;
    this.step = step;
  }
}

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  return values[values.length >> 1]!;
}
