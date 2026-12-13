import { guessLevel } from './chip';
import { SCALES, Tuner } from './tuner';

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

interface Drawing {
  /** Pixels of the canvas per page pixel, never above the screen's own. The picture drawn on it has as many, or fewer when the machine is slow. */
  ratio: number;
  /** Samples a pixel, for smooth edges. Two are enough where the pixels themselves are this small. */
  samples: (ratio: number) => number;
}
const four = (): number => 4;
/** How each level draws. What it draws (crowd, shafts, shadows) is decided where those are made. */
export const DRAWING: Readonly<Record<GraphicsLevel, Drawing>> = {
  Minimum: { ratio: 0.7, samples: four },
  Low: { ratio: 0.9, samples: four },
  Medium: { ratio: 1.125, samples: four },
  High: { ratio: 1.5, samples: four },
  Ultra: { ratio: 2, samples: ratio => (ratio > 1.7 ? 2 : 4) },
};
/** The most pixels (millions) the first picture is drawn with, until the machine has shown what it can do. */
const FIRST_MEGAPIXELS = [0.6, 1.0, 1.9, 3.6, 8.4];

/** `?gfx=minimum|low|medium|high|ultra` picks a level for this page load only, and is never stored (the tests use it). */
function forced(): GraphicsLevel | undefined {
  try {
    const asked = new URLSearchParams(location.search).get('gfx')?.toLowerCase();
    return levels.find(level => level.toLowerCase() === asked || (asked === 'min' && level === 'Minimum'));
  } catch {
    return undefined;
  }
}

function stored(): Choice {
  try {
    const value = localStorage.getItem(storageKey);
    return levels.find(level => level === value && level !== 'Minimum') ?? 'Auto';
  } catch {
    return 'Auto';
  }
}

function chipName(gl: WebGL2RenderingContext): string {
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
}

/**
 * The graphics setting. On Auto it begins at the level the chip's name suggests and then follows the real frame times: the number of pixels first, the
 * level only when that is not enough (src/ui/tuner.ts). A level a person picks is kept, and only the pixels follow. `?gfx=` and the speed test hold
 * one level at its full size, so pictures and numbers can be compared.
 */
export class Graphics {
  /**
   * The newest instance. The stage builds its own `Graphics`, so the speed test (src/host/bench.ts) reaches it here. Nothing else reads it.
   */
  static current: Graphics | null = null;
  private readonly overlay = document.getElementById('overlay')!;
  private readonly buttons = document.querySelectorAll<HTMLButtonElement>('#graphicsSeg button');
  private times: Partial<Record<GraphicsLevel, number>> = {};
  private choice: Choice = 'Auto';
  private tuner: Tuner | null = null;
  private held: GraphicsLevel = 'Medium';
  /** The share of the level's width and height that is drawn. */
  private heldScale = 1;
  private readonly guess: number;
  private count = 0;
  private fences: { before: WebGLSync | null; issued: number; after: WebGLSync | null } | null = null;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.guess = guessLevel(chipName(gl), navigator.hardwareConcurrency);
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
    const level = forced();
    if (level) this.benchHold(level);
    else this.select(stored());
    document.addEventListener('visibilitychange', this.resetSample);
    Graphics.current = this;
  }

  get level(): GraphicsLevel {
    return this.tuner ? levels[this.tuner.level]! : this.held;
  }

  /** Canvas pixels per page pixel. It changes with the level only. */
  get canvasRatio(): number {
    return this.fullRatio(this.level);
  }

  /** Pixels of the drawn picture per page pixel: the canvas is filled from it. */
  get pictureRatio(): number {
    return this.fullRatio(this.level) * this.scale;
  }

  get scale(): number {
    return this.tuner ? this.tuner.scale : this.heldScale;
  }

  get samples(): number {
    return DRAWING[this.level].samples(this.fullRatio(this.level));
  }

  /** What the chip needed for a picture lately (ms), or null when that is not known. */
  get chipMs(): number | null {
    return this.tuner?.busy ?? null;
  }

  private fullRatio(level: GraphicsLevel): number {
    const dpr = window.devicePixelRatio || 1;
    const { ratio } = DRAWING[level];
    return level === 'Minimum' ? Math.min(ratio, dpr * 0.7) : level === 'Low' ? Math.min(ratio, dpr * 0.8) : Math.min(ratio, dpr);
  }

  /**
   * For the speed test: start Auto from its first guess now, whatever was stored, and store nothing. Same code path as a first visit.
   */
  benchAuto(): void {
    this.times = {};
    this.select('Auto');
  }

  /** For the speed test: hold one level (Minimum too) at one size, with nothing automatic. Stores nothing. */
  benchHold(level: GraphicsLevel, scale = 1): void {
    this.tuner = null;
    this.held = level;
    this.heldScale = scale;
    this.mark(level);
  }

  /** True while Auto is still finding its place. */
  get probingNow(): boolean {
    return this.tuner?.settling ?? false;
  }

  /** Milliseconds a frame at each level Auto has been at. */
  probeTimes(): Partial<Record<GraphicsLevel, number>> {
    return { ...this.times };
  }

  private select(choice: Choice): void {
    const level = choice === 'Auto' ? this.guess : levels.indexOf(choice);
    const area = (window.innerWidth * window.innerHeight * this.fullRatio(levels[level]!) ** 2) / 1e6;
    const step = SCALES.findIndex(s => area * s * s <= FIRST_MEGAPIXELS[level]!);
    this.tuner = new Tuner({
      levels: levels.length, level, step: step < 0 ? SCALES.length - 1 : step,
      width: l => window.innerWidth * this.fullRatio(levels[l]!),
      // never below six tenths of a page pixel, nor below half of what the level is made for
      floor: l => Math.min(1, Math.max(l ? 0.5 : 0.69, 0.6 / this.fullRatio(levels[l]!))),
      ...(choice === 'Auto' ? {} : { lowest: level, highest: level }),
    });
    this.mark(choice);
  }

  private mark(choice: Choice): void {
    this.choice = choice;
    for (const button of this.buttons) {
      button.classList.toggle('on', button.value === choice);
      button.setAttribute('aria-pressed', String(button.value === choice));
    }
    this.report();
  }

  /** Throw away the frames counted so far: the goal replay calls it, so its own frames never change what Auto has chosen. */
  resetSample = (): void => this.tuner?.pause();

  /** Called once per live draw, before drawing, with the animation frame timestamp, independent of the capped simulation delta. */
  sample(now: number): void {
    const t = this.tuner;
    if (!t || document.hidden) return;
    const at = this.level;
    const before = t.average;
    const changed = t.frame(now);
    if (t.average !== before) {
      this.times[at] = t.average;
      this.report();
    }
    if (changed) this.report();
    // every third picture is timed by two fences, one before it and one after: see `drawn`
    if (!this.fences && ++this.count % 3 === 0) this.fences = { before: this.fence(), issued: performance.now(), after: null };
  }

  private fence(): WebGLSync | null {
    const gl = this.gl;
    const f = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    return f;
  }

  /**
   * Called once per live draw, after drawing. A fence opens when the chip has done everything before it, some milliseconds late (the browser has to notice). The time
   * between the fence before the picture and the one after is what the chip needed for it; how late the first one opened is how long pictures wait in line. That says
   * whether slow frames are the chip's doing at all. Works in every browser (the exact timers do not) and costs nothing that can be measured.
   */
  drawn(): void {
    const t = this.tuner;
    const f = this.fences;
    if (!t || !f || f.after || !f.before) return;
    f.after = this.fence();
    const { gl } = this;
    let opened = 0;
    const look = (): void => {
      const now = performance.now();
      const lost = gl.isContextLost() || now - f.issued > 1000;
      if (!opened && !lost && gl.getSyncParameter(f.before!, gl.SYNC_STATUS) === gl.SIGNALED) opened = now;
      if (!lost && (!opened || gl.getSyncParameter(f.after!, gl.SYNC_STATUS) !== gl.SIGNALED)) {
        setTimeout(look, 0);
        return;
      }
      gl.deleteSync(f.before);
      gl.deleteSync(f.after);
      this.fences = null;
      if (!lost && t === this.tuner && !document.hidden) t.chip(now - opened, opened - f.issued);
    };
    setTimeout(look, 0);
  }

  private report(): void {
    const t = this.tuner;
    const mode = this.choice === 'Auto' && t ? (t.settling ? 'Auto testing ' : 'Auto → ') : '';
    const timing = levels.map(level => level + ' ' + (this.times[level]?.toFixed(2) ?? '—')).join('   ');
    this.overlay.dataset.graphics = `Graphics  ${mode}${this.level} at ${Math.round(100 * this.scale)}%   chip ${t?.busy?.toFixed(1) ?? '—'}   ms/frame  ${timing}`;
  }

  dispose(): void {
    document.removeEventListener('visibilitychange', this.resetSample);
    for (const button of this.buttons) button.onclick = null;
  }
}
