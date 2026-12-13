/**
 * Why the match is not running, and who may set it going again. Pure: no page, no room, no match; src/host/main.ts tells it what happened and
 * reads the answer. Tested in tests/holds.test.ts.
 *
 * The rules (the judge's findings 1a, 4, 5, 10 and 11):
 * - A pause made by a person stays until that person resumes it. A phone's Pause does nothing to another phone's pause.
 * - The computer's own keyboard and mouse can always resume (Escape, the pause screen's Resume). When a phone that paused is gone for good, that is
 *   how the match goes on. The computer's own pauses (its Escape key, a hidden tab) may be resumed by anybody.
 * - A phone that drops holds the match until it is back on its play screen (Ready tapped), however many other reasons there are. Then, if nothing
 *   else holds it, a count-in (3, 2, 1) so nobody is caught out.
 * - A phone's settings panel holds the match while it is open; closing it releases that hold (with the count-in when it was the last one).
 * - A hidden tab pauses; the pause screen is there when the tab comes back.
 */

/** Who did something: phone 0 or phone 1, or the computer itself (its keyboard and mouse, the page being hidden). */
export type Source = 0 | 1 | 'computer';

export type Hold =
  | { kind: 'person'; by: Source }
  | { kind: 'drop'; player: 0 | 1 }
  | { kind: 'gear'; player: 0 | 1 }
  | { kind: 'hidden' };

/** Milliseconds of the count-in after a phone comes back. */
export const COUNT_IN_MS = 3000;

export class Holds {
  private list: Hold[] = [];
  /** When the count-in ends (ms), or 0 when there is none. */
  private countUntil = 0;

  /** The reasons in force, oldest first. */
  get reasons(): readonly Hold[] {
    return this.list;
  }

  /** The match must not run: a reason holds it, or the count-in is on. */
  get stopped(): boolean {
    return this.list.length > 0 || this.countUntil > 0;
  }

  /** A reason holds it: the pause screen is shown (during the count-in it is not). */
  get paused(): boolean {
    return this.list.length > 0;
  }

  /** The number to show in the count-in (3, 2, 1), or 0. */
  count(now: number): number {
    return this.countUntil > 0 ? Math.max(1, Math.ceil((this.countUntil - now) / 1000)) : 0;
  }

  /** The person who paused (the first person's pause in force), for the substitutions of the pause screen; null when no person did. */
  get pausedBy(): Source | null {
    const p = this.list.find((h) => h.kind === 'person');
    return p && p.kind === 'person' ? p.by : null;
  }

  has(kind: Hold['kind'], who?: Source): boolean {
    return this.list.some((h) => h.kind === kind && (who === undefined || ('by' in h ? h.by === who : 'player' in h ? h.player === who : true)));
  }

  /**
   * A person pressed Pause (or Resume). `want` true: pause, false: resume, undefined: whichever it is not (an older phone, the Escape key).
   * Returns what came of it: 'paused', 'resumed', 'refused' (a phone asked to resume a pause that is not its own) or 'same'.
   */
  person(by: Source, want?: boolean, now = 0): 'paused' | 'resumed' | 'refused' | 'same' {
    const mine = this.list.some((h) => h.kind === 'person' && h.by === by);
    // a toggle resumes while something holds the match; during the count-in it pauses again ("wait, not yet")
    const resume = want === undefined ? this.paused : !want;
    if (!resume) {
      if (mine) return 'same';
      this.countUntil = 0;
      this.list.push({ kind: 'person', by });
      return 'paused';
    }
    if (!this.paused) return 'same'; // nothing holds it (the count-in runs out by itself)
    if (by === 'computer') {
      // the computer's own keyboard and mouse: everything goes, at once (a phone that is gone for good cannot hold the match forever)
      this.list = [];
      this.countUntil = 0;
      return 'resumed';
    }
    // a phone lets go of its own pause; the computer's pauses (Escape, a hidden tab) may be let go by anybody, the other phone's may not
    const others = this.list.filter((h) => h.kind === 'person' && h.by !== by && h.by !== 'computer');
    const before = this.list.length;
    this.list = this.list.filter((h) => !((h.kind === 'person' && (h.by === by || h.by === 'computer')) || h.kind === 'hidden'));
    if (this.list.length > 0 || this.list.length === before) return others.length > 0 ? 'refused' : 'same';
    return this.release(now, false);
  }

  /** A phone that has a team in the match dropped. Its hold stays until `back`, whatever else happens. */
  drop(player: 0 | 1): void {
    this.countUntil = 0;
    // its settings panel went with it
    this.list = this.list.filter((h) => !(h.kind === 'gear' && h.player === player));
    if (!this.has('drop', player)) this.list.push({ kind: 'drop', player });
  }

  /** That phone is back on its play screen. True when its hold was let go. `countIn` false: play goes on at once (practice, nobody to catch out). */
  back(player: 0 | 1, now: number, countIn = true): boolean {
    if (!this.has('drop', player)) return false;
    this.list = this.list.filter((h) => !(h.kind === 'drop' && h.player === player));
    if (this.list.length === 0) this.release(now, countIn);
    return true;
  }

  /** A phone's settings panel opened or closed. `countIn` as for `back`. */
  gear(player: 0 | 1, open: boolean, now: number, countIn = true): void {
    if (open) {
      if (!this.has('gear', player)) {
        this.countUntil = 0;
        this.list.push({ kind: 'gear', player });
      }
      return;
    }
    if (!this.has('gear', player)) return;
    this.list = this.list.filter((h) => !(h.kind === 'gear' && h.player === player));
    if (this.list.length === 0) this.release(now, countIn);
  }

  /** The page was hidden (another tab, the window minimised). */
  hidden(): void {
    if (this.has('hidden')) return;
    this.countUntil = 0;
    this.list.push({ kind: 'hidden' });
  }

  /** Every frame. True on the frame the count-in ends (the match runs again). */
  tick(now: number): boolean {
    if (this.countUntil > 0 && now >= this.countUntil) {
      this.countUntil = 0;
      return true;
    }
    return false;
  }

  /** A new match, another mode: nothing holds any more. */
  clear(): void {
    this.list = [];
    this.countUntil = 0;
  }

  private release(now: number, countIn: boolean): 'resumed' {
    this.countUntil = countIn ? now + COUNT_IN_MS : 0;
    return 'resumed';
  }
}

/** Seconds a human's kick-off waits for him before the computer takes it (finding 4). */
export const KICKOFF_WAIT_MS = 6000;

/**
 * The kick-off of a human's team waits for that human: the clock does not run until his first stick push or button, or until `KICKOFF_WAIT_MS`,
 * when the computer takes it for him (a tap of Pass, sent as his own input). The computer's own kick-offs are taken at once.
 */
export class KickoffWait {
  /** A kick-off was set up and has not been looked at yet (it may still be behind a replay or a break). */
  pending = false;
  /** The human it waits for, and until when; null while it waits for nobody. */
  waiting: { human: number; until: number } | null = null;
  /** Steps of the computer's Pass tap still to send (pressed, then let go). */
  private auto = 0;

  /** A kick-off has been set up (the match's first, after a goal, after a break). */
  kickoff(): void {
    this.pending = true;
    this.waiting = null;
    this.auto = 0;
  }

  /** The match is free to run now: look at the pending kick-off. `human`: the human whose team kicks off, or -1 (the computer's). */
  begin(human: number, now: number): void {
    if (!this.pending) return;
    this.pending = false;
    this.waiting = human >= 0 ? { human, until: now + KICKOFF_WAIT_MS } : null;
  }

  /** The match may step: nothing pending and nobody waited for. */
  get free(): boolean {
    return !this.pending && this.waiting === null;
  }

  /** Every frame while waiting: `active` is true when the human pushed his stick or pressed a button. True when the wait ends this frame. */
  look(active: boolean, now: number): boolean {
    if (!this.waiting) return false;
    if (active) {
      this.waiting = null;
      return true;
    }
    if (now >= this.waiting.until) {
      this.waiting = null;
      this.auto = AUTO_PRESS + AUTO_RELEASE;
      return true;
    }
    return false;
  }

  /** The Pass tap the computer makes for an idle human: true while Pass is held. Call once per match step; null when there is nothing to send. */
  autoPass(): boolean | null {
    if (this.auto <= 0) return null;
    this.auto--;
    return this.auto >= AUTO_RELEASE;
  }

  /** Seconds left before the computer takes it (for the prompt), or 0. */
  secondsLeft(now: number): number {
    return this.waiting ? Math.max(0, Math.ceil((this.waiting.until - now) / 1000)) : 0;
  }

  clear(): void {
    this.pending = false;
    this.waiting = null;
    this.auto = 0;
  }
}
/** The computer's Pass tap: held this many steps, then let go for this many (the ball leaves 0.1 s after the release). */
const AUTO_PRESS = 6;
const AUTO_RELEASE = 12;

/** Seconds the half-time card waits for somebody before the second half starts by itself (finding 5). */
export const BREAK_IDLE_MS = 20000;

/** The break card (half time, and the break before extra time): open until Continue, or `BREAK_IDLE_MS` with nobody touching anything. */
export class BreakCard {
  open = false;
  kind: 'half' | 'extra' = 'half';
  private lastAction = 0;

  start(kind: 'half' | 'extra', now: number): void {
    this.open = true;
    this.kind = kind;
    this.lastAction = now;
  }

  /** Somebody did something on the card (a key, a stick, a click, the substitutions list): the wait starts again. */
  touched(now: number): void {
    this.lastAction = now;
  }

  /** True when the card should close by itself now. `busy`: a list is open on it (the substitutions), which never times out. */
  expired(now: number, busy: boolean): boolean {
    if (!this.open) return false;
    if (busy) {
      this.lastAction = now;
      return false;
    }
    return now - this.lastAction >= BREAK_IDLE_MS;
  }

  close(): void {
    this.open = false;
  }
}
