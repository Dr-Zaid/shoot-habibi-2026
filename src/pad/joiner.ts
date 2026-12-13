/**
 * Getting to the computer, and getting back to it. One attempt at a time, each with its own patience; after a dropped link it keeps trying
 * by itself with the same token, so the phone gets its own seat back. No page in here: the transport comes in and the states go out.
 */
import type { HostMessage, PadMessage } from '../net/protocol';
import type { PadLink, PadTransport } from '../net/transport';

/**
 * Why it did not work: the pairing service is silent, the computer's room is not there, the computer did not answer, or the pairing worked
 * but no path for the packets could be made between the two (the phone and the computer are on different networks, see docs/research.md).
 */
export type Trouble = 'service' | 'room' | 'silent' | 'network';

export type JoinState =
  | { s: 'idle' }
  /** `slow` after a while, so the player knows it is still trying. */
  | { s: 'looking'; slow: boolean }
  /** `retrying`: it is trying again by itself (after `JOIN.firstRetryMs`); the words stay up, so the player sees why. */
  | { s: 'failed'; why: Trouble; retrying?: true }
  | { s: 'live' }
  /**
   * The link dropped and is being looked for. `long` once it is taking a while. `gone` once the computer's room has not been there for
   * `JOIN.goneMs`: the computer page was reloaded or closed and started a new game with a new code, so waiting here will not bring it back.
   */
  | { s: 'lost'; long: boolean; gone?: boolean };

export const JOIN = {
  slowMs: 5000,
  /**
   * An attempt that has not answered by now is given up. Just over the transport's own 20 s, so normally that one ends first and cleans
   * up after itself: an answer arriving later would say hello with our token and take the seat from a newer link.
   */
  patienceMs: 21000,
  /** Waits between attempts after a drop: quick at first. */
  retryMs: [0, 600, 1200, 2000] as readonly number[],
  longMs: 6000,
  /** The computer speaks to the phone once a second. Nothing for this long, with the page in view, means the link is dead. */
  deafMs: 5000,
  /**
   * Lost this long, with the room answering "not found" meanwhile: the computer started a new game. A reloaded computer page asks for its old
   * code back for about 8 s after it has loaded (src/net/transport.ts), so this is well past that.
   */
  goneMs: 18000,
  /**
   * After a first attempt that failed for any reason but "no such room", it tries again by itself: after these waits, the last one repeating.
   * (A phone on the wrong network that is moved to the right one then joins without a tap.)
   */
  firstRetryMs: [3000, 6000, 10000] as readonly number[],
} as const;

export function troubleOf(message: string): Trouble {
  if (/not found|unavailable/i.test(message)) return 'room';
  if (/no path|different network|same wi-?fi/i.test(message)) return 'network';
  if (/link error|broker|server|network|socket/i.test(message)) return 'service';
  return 'silent';
}

export class Joiner {
  link: PadLink | null = null;
  state: JoinState = { s: 'idle' };
  onState: (s: JoinState) => void = () => {};
  onMessage: (m: HostMessage) => void = () => {};

  private room = '';
  private attempt = 0;
  private tries = 0;
  private firstTries = 0;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private heardAt = 0;

  constructor(
    private readonly transport: PadTransport,
    private readonly hello: PadMessage,
    private readonly now: () => number,
  ) {}

  /** The first time, "Try again", or a new code typed after the computer started a new game. */
  join(room: string): void {
    if (room !== this.room) this.roomMissing = false;
    this.room = room;
    this.firstTries = 0;
    if (this.state.s === 'lost') {
      this.tries = 0;
      this.go();
      return;
    }
    this.set({ s: 'looking', slow: false });
    this.go();
    this.later(JOIN.slowMs, () => this.state.s === 'looking' && this.set({ s: 'looking', slow: true }));
  }

  /** For good: the room is full, or the page is going. */
  leave(): void {
    this.cancel();
    this.attempt++;
    const l = this.link;
    this.link = null;
    l?.close();
    this.set({ s: 'idle' });
  }

  /** Every second or so while the page is in view, and when the page comes back into view. */
  check(): void {
    if (this.state.s === 'lost') this.noteGone();
    if (this.state.s !== 'live') return;
    if (!this.link?.open || this.now() - this.heardAt > JOIN.deafMs) this.dropped();
  }

  /** The page was away: what the phone did not hear meanwhile does not count against the link. It gets a little time to speak. */
  woke(): void {
    this.heardAt = Math.max(this.heardAt, this.now() - JOIN.deafMs + 2500);
    this.check();
  }

  private go(): void {
    this.cancel();
    const id = ++this.attempt;
    let over = false;
    const fail = (message: string) => {
      if (over || id !== this.attempt) return;
      over = true;
      this.failed(message);
    };
    this.later(JOIN.patienceMs, () => fail('no answer'));
    this.transport.connect(this.room, this.hello).then(
      (l) => {
        // an answer that came after we stopped waiting
        if (over || id !== this.attempt) return l.close();
        over = true;
        this.cancel();
        this.link = l;
        this.tries = 0;
        this.roomMissing = false;
        this.heardAt = this.now();
        l.onMessage = (m) => {
          this.heardAt = this.now();
          this.onMessage(m);
        };
        l.onClose = () => {
          if (this.link === l) this.dropped();
        };
        this.set({ s: 'live' });
      },
      (e: unknown) => fail(e instanceof Error ? e.message : String(e)),
    );
  }

  /** The words of the last attempt that failed (for the debug state). */
  lastError = '';

  private failed(message: string): void {
    this.lastError = message;
    this.cancel();
    if (this.state.s !== 'lost') {
      const why = troubleOf(message);
      this.set({ s: 'failed', why });
      // a missing room needs new letters from a person; every other trouble may pass (the network, the service), so it tries again by itself
      if (why !== 'room') {
        const wait = JOIN.firstRetryMs[Math.min(this.firstTries++, JOIN.firstRetryMs.length - 1)] ?? 10000;
        this.later(wait, () => {
          if (this.state.s !== 'failed') return;
          this.set({ s: 'failed', why, retrying: true });
          this.go();
        });
      }
      return;
    }
    // the computer's room is not there: once that has lasted, say so (the phone keeps trying, in case it comes back with the same code)
    if (troubleOf(message) === 'room') {
      this.roomMissing = true;
      this.noteGone();
    }
    const wait = JOIN.retryMs[Math.min(this.tries++, JOIN.retryMs.length - 1)] ?? 2000;
    this.later(wait, () => this.go());
  }

  private dropped(): void {
    const l = this.link;
    this.link = null;
    if (l) {
      l.onClose = () => {};
      l.close();
    }
    this.tries = 0;
    this.roomMissing = false;
    this.lostAt = this.now();
    this.set({ s: 'lost', long: false });
    this.go();
    setTimeout(() => this.noteLong(), JOIN.longMs);
    // looked at again then, even while an attempt still waits for an answer that will not come
    setTimeout(() => this.noteGone(), JOIN.goneMs + 20);
  }

  /** Lost for `JOIN.goneMs`, and the room has answered "not found" in that time: the computer started a new game. Said once. */
  private noteGone(): void {
    const st = this.state;
    if (st.s !== 'lost' || st.gone || !this.roomMissing) return;
    if (this.now() - this.lostAt >= JOIN.goneMs) this.set({ s: 'lost', long: true, gone: true });
  }

  private lostAt = 0;
  /** The room has answered "not found" since the link was lost. */
  private roomMissing = false;
  private noteLong(): void {
    if (this.state.s === 'lost' && !this.state.long && this.now() - this.lostAt >= JOIN.longMs - 50) this.set({ s: 'lost', long: true });
  }

  private set(s: JoinState): void {
    this.state = s;
    this.onState(s);
  }

  private later(ms: number, fn: () => unknown): void {
    this.timers.push(setTimeout(fn, ms));
  }

  private cancel(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }
}
