const levels = ['Low', 'Medium', 'High', 'Ultra'] as const;
export type GraphicsLevel = (typeof levels)[number];
type Choice = 'Auto' | GraphicsLevel;
const storageKey = 'shoot-habibi.graphics';

function preference(): Choice {
  try {
    const value = localStorage.getItem(storageKey);
    return levels.find(level => level === value) ?? 'Auto';
  } catch {
    return 'Auto';
  }
}

/** Average actual display intervals. Skip canvas reallocations and the initial shader compilation. */
export class Graphics {
  private readonly overlay = document.getElementById('overlay')!;
  private readonly buttons = document.querySelectorAll<HTMLButtonElement>('#graphicsSeg button');
  private readonly times: Partial<Record<GraphicsLevel, number>> = {};
  private choice: Choice = preference();
  private probing = false;
  private warmUntil = 0;
  private start = 0;
  private frames = 0;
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
  }

  private select(choice: Choice): void {
    this.choice = choice;
    this.probing = choice === 'Auto';
    this.level = choice === 'Auto' ? 'Low' : choice;
    for (const button of this.buttons) {
      button.classList.toggle('on', button.value === choice);
      button.setAttribute('aria-pressed', String(button.value === choice));
    }
    this.resetSample();
    this.report();
  }

  private resetSample = (): void => {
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
    this.times[this.level] = elapsed / this.frames;
    if (this.probing) {
      const next = levels[levels.indexOf(this.level) + 1];
      // Allow one missed refresh in the short 60 Hz sample. Keep Auto saved for the next visit.
      this.level = next ?? levels.slice().reverse().find(level => this.times[level]! <= 17.1) ?? 'Low';
      this.probing = !!next;
      this.resetSample();
    } else {
      this.start = now;
      this.frames = 0;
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
