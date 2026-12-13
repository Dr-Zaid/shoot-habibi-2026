/**
 * The order of things after a goal, and the rules for skipping it. Pure: it is told what each step of the match did and how much time has
 * passed, and answers what to show, how fast the match may run, and how much of the screen the wipe covers.
 *
 *   goal       the ball is in the net, the match camera stays a moment
 *   celebrate  a close camera on the scorer as he runs off, a little slower than life
 *   replay     the match is held (the page does not step it) while the shots play
 *   flush      skipped during the celebration: the match runs through what is left of it at once, behind the wipe
 *   back       the wipe opens on the kick-off and the match runs again
 *
 * The simulation never knows. It is stepped the same steps with the same inputs, only later by the clock on the wall.
 */
export type Phase = 'idle' | 'goal' | 'celebrate' | 'replay' | 'flush' | 'back';

export const TIMING = {
  /** Seconds the match camera keeps after the ball crosses the line. */
  goal: 0.55,
  /** How fast the celebration runs (1 = real time). */
  celebratePace: 0.62,
  /** Seconds the wipe takes to close, and to open. */
  close: 0.26,
  open: 0.3,
  /** Seconds it stays shut after a cut made without warning. */
  shut: 0.05,
  /** A button pressed this soon after the goal is a late kick, not a wish to skip. */
  deaf: 0.6,
  /** The most steps of the match run in one frame while it catches up behind the wipe, as seconds of play. */
  flush: 0.5,
} as const;

export class GoalSequence {
  phase: Phase = 'idle';
  /** Seconds in this phase, and since the goal. */
  t = 0;
  since = 0;
  /** How long the replay lasts (s); set by the caller when it starts. */
  length = 0;
  private stepsLeft = 0;
  /** The opening wipe's own clock: runs from a full cover. */
  private openT = Infinity;

  /** `stepsToRestart`: how many steps the match shows the goal for before it lines up again. */
  constructor(private readonly stepsToRestart: number) {}

  get active(): boolean {
    return this.phase !== 'idle';
  }

  /** The match must not be stepped. */
  get holding(): boolean {
    return this.phase === 'replay';
  }

  /** A goal has been given on this step. */
  goal(): void {
    this.enter('goal');
    this.since = 0;
    this.openT = Infinity;
    this.stepsLeft = this.stepsToRestart;
  }

  /** The match took a step and is still showing the goal. */
  stepped(): void {
    if (this.stepsLeft > 0) this.stepsLeft--;
  }

  /** The match has left the goal (the line-up for the kick-off, half time, full time, a man walking off). True: start the replay now. */
  over(): boolean {
    if (this.phase === 'flush') {
      this.enter('back');
      this.openT = -TIMING.shut;
      return false;
    }
    if (this.phase !== 'goal' && this.phase !== 'celebrate') return false;
    this.enter('replay');
    this.openT = -TIMING.shut;
    return true;
  }

  /** There is nothing to show after all, or it has been seen. */
  back(): void {
    this.enter('back');
    this.openT = -TIMING.shut;
  }

  cancel(): void {
    this.enter('idle');
    this.openT = Infinity;
  }

  /** Somebody asked to skip. True when something was skipped. */
  skip(): boolean {
    if (this.phase === 'replay') this.back();
    else if (this.phase === 'celebrate' || this.phase === 'goal') this.enter('flush');
    else return false;
    return true;
  }

  /** Time passes on screen. Returns the phase that has just begun, if any. */
  tick(dt: number): Phase | null {
    if (this.phase === 'idle') return null;
    this.t += dt;
    this.since += dt;
    this.openT += dt;
    if (this.phase === 'goal' && this.t >= TIMING.goal) return this.enter('celebrate');
    if (this.phase === 'replay' && this.t >= this.length) {
      this.back();
      return 'back';
    }
    if (this.phase === 'back' && this.openT >= TIMING.open) return this.enter('idle');
    return null;
  }

  private enter(p: Phase): Phase {
    this.phase = p;
    this.t = 0;
    return p;
  }

  /** The match time (s) owed for `dt` seconds on the wall. */
  pace(dt: number): number {
    if (this.phase === 'celebrate') return dt * TIMING.celebratePace;
    if (this.phase === 'flush') return TIMING.flush;
    return dt;
  }

  /** The wipe: -1 open, rising to 0 as it closes, 0 shut, up to 1 as it opens on the other side. */
  get wipe(): number {
    if (this.phase === 'flush') return 0;
    if (this.openT < TIMING.open) return Math.max(0, this.openT) / TIMING.open;
    let left = Infinity;
    if (this.phase === 'celebrate') left = this.stepsLeft / 60 / TIMING.celebratePace;
    else if (this.phase === 'replay') left = this.length - this.t;
    return left < TIMING.close ? -Math.max(0, left) / TIMING.close : -1;
  }
}

/**
 * Who pressed what, for skipping. A source is a phone or the keyboard. Only a fresh press counts: a button held since the goal has to be let
 * go first. After a skip (and after any replay) the buttons still down are kept from the match until each has been let go, so the tap that
 * skips never becomes a kick.
 */
export class SkipGate {
  private readonly was: number[] = [];
  private readonly kept: number[] = [];

  /** Call every frame of the match, goal or not, with the buttons down now. True when one has just been pressed. */
  press(source: number, down: number): boolean {
    const before = this.was[source] ?? ~0;
    this.was[source] = down;
    return (down & ~before) !== 0;
  }

  /** The match runs again: whatever is down now belongs to the replay. */
  keep(): void {
    for (let i = 0; i < this.was.length; i++) this.kept[i] = this.was[i]!;
  }

  /** The buttons the match may see. */
  pass(source: number, down: number): number {
    const k = (this.kept[source] ?? 0) & down;
    this.kept[source] = k;
    return down & ~k;
  }
}
