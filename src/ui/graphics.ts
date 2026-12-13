/**
 * Minimum is the floor Auto drops to on a machine that cannot draw Low in time: no crowd, no lamp shadows, no bloom, no light
 * shafts, a still net and a lower resolution. It has no button, only Auto and `?gfx=minimum` reach it.
 */
const levels = ['Minimum', 'Low', 'Medium', 'High', 'Ultra'] as const;
export type GraphicsLevel = (typeof levels)[number];
/** Every level, lowest first (the speed test, src/host/bench.ts, walks them). */
export const GRAPHICS_LEVELS: readonly GraphicsLevel[] = levels;
type Choice = 'Auto' | GraphicsLevel;
const storageKey = 'shoot-habibi.graphics';
/** Frame time (ms) a level must hold to count as smooth: 60 Hz, with one missed refresh allowed in the short sample. */
const SMOOTH_MS = 17.1;
/** Frame time (ms) above which a level is too slow to keep (below about 36 frames a second). */
const SLOW_MS = 28;

/** `?gfx=minimum|low|medium|high|ultra` picks a level for this page load only, and is never stored (the tests use it). */
function preference(): Choice {
  try {
    const asked = new URLSearchParams(location.search).get('gfx')?.toLowerCase();
    const forced = levels.find(level => level.toLowerCase() === asked || (asked === 'min' && level === 'Minimum'));
    if (forced) return forced;
    const value = localStorage.getItem(storageKey);
    return levels.find(level => level === value && level !== 'Minimum') ?? 'Auto';
  } catch {
    return 'Auto';
  }
}

/** Average actual display intervals. Skip canvas reallocations and the initial shader compilation. */
export class Graphics {
  /**
   * The newest instance. The stage builds its own `Graphics`, so the speed test (src/host/bench.ts) reaches it here. Nothing else reads it.
   */
  static current: Graphics | null = null;
  private readonly overlay = document.getElementById('overlay')!;
  private readonly buttons = document.querySelectorAll<HTMLButtonElement>('#graphicsSeg button');
  private readonly times: Partial<Record<GraphicsLevel, number>> = {};
  private choice: Choice = preference();
  private probing = false;
  private warmUntil = 0;
  private start = 0;
  private frames = 0;
  private slowWindows = 0;
  level: GraphicsLevel = 'Medium';

  constructor() {
    for (const button of this.buttons) {
      button.onclick = () => {
        this.select(button.value as Choice);
        try {
          localStorage.setItem(storageKey, this.choice);
        } catch {
          // Private browsing may only allow the choice for this page.
        }
      };
    }
    this.select(this.choice);
    document.addEventListener('visibilitychange', this.resetSample);
    Graphics.current = this;
  }

  /**
   * For the speed test: start Auto's own probe now, whatever was stored, and store nothing. Same code path as a first visit.
   */
  benchAuto(): void {
    for (const level of levels) delete this.times[level];
    this.select('Auto');
  }

  /** For the speed test: hold one level (Minimum too) with no probing and no automatic step down. Stores nothing. */
  benchHold(level: GraphicsLevel): void {
    this.select(level);
  }

  /** True while Auto is still walking up the levels to find the one to keep. */
  get probingNow(): boolean {
    return this.probing;
  }

  /** What Auto's probe saw so far: milliseconds a frame at each level it has tried. */
  probeTimes(): Partial<Record<GraphicsLevel, number>> {
    return { ...this.times };
  }

  private select(choice: Choice): void {
    this.choice = choice;
    this.probing = choice === 'Auto';
    this.level = choice === 'Auto' ? 'Low' : choice;
    this.slowWindows = 0;
    for (const button of this.buttons) {
      button.classList.toggle('on', button.value === choice);
      button.setAttribute('aria-pressed', String(button.value === choice));
    }
    this.resetSample();
    this.report();
  }

  /** Throw away the frames counted so far: the goal replay calls it, so its own frames never change the Auto level. */
  resetSample = (): void => {
    this.warmUntil = 0;
    this.start = 0;
    this.frames = 0;
  };

  /** Called once per live draw, with the animation frame timestamp, independent of the capped simulation delta. */
  sample(now: number): void {
    if (document.hidden) return;
    if (!this.warmUntil) this.warmUntil = now + 250;
    if (now < this.warmUntil) return;
    if (!this.start) {
      this.start = now;
      return;
    }
    this.frames++;
    const elapsed = now - this.start;
    if (elapsed < 800) return;
    const ms = elapsed / this.frames;
    this.times[this.level] = ms;
    if (this.probing) {
      // Walk up from Low while each level stays smooth; stop at the first that is clearly slow, so a weak machine never
      // spends seconds drawing Ultra. Then keep the best level that held 60 Hz; if none did, keep Low unless even that is slow.
      const next = levels[levels.indexOf(this.level) + 1];
      const goOn = next !== undefined && ms <= SLOW_MS;
      if (goOn) {
        this.level = next;
      } else {
        const smooth = levels.slice().reverse().find(level => (this.times[level] ?? Infinity) <= SMOOTH_MS);
        this.level = smooth ?? ((this.times.Low ?? Infinity) <= SLOW_MS ? 'Low' : 'Minimum');
        this.probing = false;
      }
      this.resetSample();
    } else {
      // Auto keeps watching: a level that stays slow for two windows in a row (a busy match, a hot laptop) is dropped one step.
      this.slowWindows = this.choice === 'Auto' && ms > SLOW_MS ? this.slowWindows + 1 : 0;
      if (this.slowWindows >= 2 && this.level !== 'Minimum') {
        this.level = levels[levels.indexOf(this.level) - 1]!;
        this.slowWindows = 0;
        this.resetSample();
      } else {
        this.start = now;
        this.frames = 0;
      }
    }
    this.report();
  }

  private report(): void {
    const mode = this.choice === 'Auto' ? (this.probing ? 'Auto testing ' : 'Auto → ') : '';
    const timing = levels.map(level => level + ' ' + (this.times[level]?.toFixed(2) ?? '—')).join('   ');
    this.overlay.dataset.graphics = `Graphics  ${mode}${this.level}   ms/frame  ${timing}`;
  }

  dispose(): void {
    document.removeEventListener('visibilitychange', this.resetSample);
    for (const button of this.buttons) button.onclick = null;
  }
}
