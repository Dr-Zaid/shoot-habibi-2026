/**
 * Full screen for the game on the computer: the browser's Fullscreen API, from the F key and from a button on the main menu and the pause
 * menu. Esc leaves it (the browser's own). Whether the player wants it is remembered for the visit (sessionStorage): a reload ends full
 * screen, because a browser only enters it from a press, so the first key or click after the reload goes back in.
 *
 * Pure over the document it is handed, so it is tested with a fake one (tests/fullscreen.test.ts).
 */

export const FULLSCREEN_KEY = 'shoothabibi-fullscreen';

/** The parts of `Document` it uses, with Safari's older prefixed names. */
export interface FsDoc {
  fullscreenEnabled?: boolean;
  webkitFullscreenEnabled?: boolean;
  fullscreenElement?: Element | null;
  webkitFullscreenElement?: Element | null;
  documentElement: {
    requestFullscreen?: () => Promise<void>;
    webkitRequestFullscreen?: () => Promise<void> | void;
  };
  exitFullscreen?: () => Promise<void>;
  webkitExitFullscreen?: () => Promise<void> | void;
  addEventListener(type: string, fn: () => void): void;
}

/** What it listens on for the press that takes the page back to full screen (the window). */
export interface PressTarget {
  addEventListener(type: 'keydown' | 'pointerdown', fn: (e: Event) => void): void;
  removeEventListener(type: 'keydown' | 'pointerdown', fn: (e: Event) => void): void;
}

export class Fullscreen {
  /** Called when full screen starts or ends, so a button can change its words. */
  onChange: () => void = () => {};
  /** Called when entering was refused (a press that the browser does not count, such as a controller's button). */
  onRefused: () => void = () => {};
  private wanted: boolean;
  private unloading = false;

  constructor(
    private readonly doc: FsDoc,
    private readonly store: Pick<Storage, 'getItem' | 'setItem'> | null,
  ) {
    this.wanted = this.read() === '1';
    const changed = () => {
      // leaving by Esc (or the window button) is a choice: it is not forced back on the next press. A page that is going away is not.
      if (!this.active && !this.unloading) this.write('0');
      this.onChange();
    };
    doc.addEventListener('fullscreenchange', changed);
    doc.addEventListener('webkitfullscreenchange', changed);
  }

  /** The page is being reloaded or closed: the browser leaving full screen with it is not the player's choice. */
  markUnloading(): void {
    this.unloading = true;
  }

  /** The browser can do it (not an iPhone, and not a frame that forbids it). */
  get supported(): boolean {
    const d = this.doc;
    const can = d.fullscreenEnabled ?? d.webkitFullscreenEnabled;
    return can !== false && (typeof d.documentElement.requestFullscreen === 'function' || typeof d.documentElement.webkitRequestFullscreen === 'function');
  }

  get active(): boolean {
    return !!(this.doc.fullscreenElement ?? this.doc.webkitFullscreenElement);
  }

  /** The player asked for full screen earlier in this visit and the page is not in it now (after a reload). */
  get owed(): boolean {
    return this.supported && !this.active && this.wanted;
  }

  /** Must be called from a key press or a click: the browser refuses it otherwise. */
  async toggle(): Promise<void> {
    if (this.active) return this.leave();
    return this.enter();
  }

  async enter(): Promise<void> {
    if (!this.supported || this.active) return;
    try {
      const r = this.doc.documentElement.requestFullscreen
        ? this.doc.documentElement.requestFullscreen()
        : this.doc.documentElement.webkitRequestFullscreen?.();
      await r;
      this.wanted = true;
      this.write('1');
    } catch {
      this.onRefused();
    }
  }

  async leave(): Promise<void> {
    if (!this.active) return;
    this.wanted = false;
    this.write('0');
    try {
      const r = this.doc.exitFullscreen ? this.doc.exitFullscreen() : this.doc.webkitExitFullscreen?.();
      await r;
    } catch {
      // already out
    }
  }

  /** Goes back in on the first real press, if the player had full screen before a reload. */
  resumeOnPress(target: PressTarget): void {
    if (!this.owed) return;
    const go = (e: Event) => {
      if (e.type === 'keydown' && (e as KeyboardEvent).code === 'Escape') return;
      for (const t of ['keydown', 'pointerdown'] as const) target.removeEventListener(t, go);
      void this.enter();
    };
    for (const t of ['keydown', 'pointerdown'] as const) target.addEventListener(t, go);
  }

  private read(): string | null {
    try {
      return this.store?.getItem(FULLSCREEN_KEY) ?? null;
    } catch {
      return null;
    }
  }

  private write(v: '0' | '1'): void {
    try {
      this.store?.setItem(FULLSCREEN_KEY, v);
    } catch {
      // private browsing: it is not remembered
    }
  }
}
