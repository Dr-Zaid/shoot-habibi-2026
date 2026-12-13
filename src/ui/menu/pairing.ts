/**
 * Getting a room code. The free public service that introduces phones to the computer fails now and then, so this never gives up and never
 * hides it: after a few seconds without a code the menus say so (`slow`), with a Retry button and the keyboard, while new attempts go on
 * quietly. Whichever attempt answers first gives the code; the others are closed. No page and no PeerJS here: both are handed in.
 */
import type { HostTransport } from '../../net/transport';

export type PairingStatus = 'searching' | 'slow' | 'open';

export interface PairingDeps {
  transport: () => HostTransport;
  /** The code is here. Called once. */
  opened: (code: string) => void;
  changed: () => void;
  after: (ms: number, fn: () => void) => void;
}

/** How long a visitor waits before being told, and the pause between one failed attempt and the next. */
export const SLOW_AFTER_MS = 4000;
export const RETRY_AFTER_MS = 4000;

export class Pairing {
  status: PairingStatus = 'searching';
  code = '';
  attempts = 0;

  constructor(private readonly deps: PairingDeps) {}

  start(): void {
    this.deps.after(SLOW_AFTER_MS, () => this.slow());
    this.attempt(true);
  }

  /** The Retry button: a fresh attempt now, beside any that is still waiting. The notice goes away while it has its chance. */
  retry(): void {
    if (this.status === 'open') return;
    this.status = 'searching';
    this.deps.changed();
    this.deps.after(SLOW_AFTER_MS, () => this.slow());
    this.attempt(false);
  }

  private slow(): void {
    if (this.status !== 'searching') return;
    this.status = 'slow';
    this.deps.changed();
  }

  private attempt(repeat: boolean): void {
    if (this.status === 'open') return;
    this.attempts++;
    const tr = this.deps.transport();
    tr.open().then(
      (code) => {
        if (this.status === 'open') {
          tr.close(); // another attempt was first: this room must not stay open beside it
          return;
        }
        this.status = 'open';
        this.code = code;
        this.deps.opened(code);
        this.deps.changed();
      },
      () => {
        tr.close();
        this.slow();
        // only the first chain repeats itself, so pressing Retry often never piles up
        if (repeat) this.deps.after(RETRY_AFTER_MS, () => this.attempt(true));
      },
    );
  }
}
