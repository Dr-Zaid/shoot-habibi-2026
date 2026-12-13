/**
 * The page's part of the sound: the volume row (the lobby and the pause menu each show one; they always agree) and the small chip in the
 * corner that asks for a click while the browser blocks sound, or says for a moment that M switched it off or on.
 */
import { t } from '../ui/menu/texts';
import type { SoundSettings } from './settings';

export class SoundRow {
  readonly el = document.createElement('div');
  private readonly crowd: HTMLInputElement;
  private readonly match: HTMLInputElement;
  private readonly mute = document.createElement('button');

  constructor(private readonly change: (s: Partial<SoundSettings>) => void) {
    this.el.className = 'opts sound';
    const label = document.createElement('span');
    label.textContent = 'Sound';
    this.crowd = this.slider('crowd');
    this.match = this.slider('match');
    this.mute.type = 'button';
    this.mute.className = 'mute';
    this.mute.title = 'M';
    this.mute.addEventListener('click', () => {
      this.change({ muted: this.mute.getAttribute('aria-pressed') !== 'true' });
      this.mute.blur(); // Enter belongs to the kick-off and the pause menu, not to the last button clicked
    });
    this.el.append(label, this.field('Crowd', this.crowd), this.field('Match', this.match), this.mute);
  }

  private slider(key: 'crowd' | 'match'): HTMLInputElement {
    const i = document.createElement('input');
    i.type = 'range';
    i.min = '0';
    i.max = '100';
    i.step = '5';
    i.setAttribute('aria-label', key === 'crowd' ? 'Crowd volume' : 'Match sound volume');
    i.addEventListener('input', () => this.change({ [key]: Number(i.value) / 100, muted: false }));
    // the arrow keys are the players' and the menu's, so a slider gives the keyboard back as soon as the mouse lets go
    i.addEventListener('change', () => i.blur());
    return i;
  }

  private field(text: string, input: HTMLInputElement): HTMLElement {
    const l = document.createElement('label');
    l.append(text, input);
    return l;
  }

  show(s: SoundSettings): void {
    this.crowd.value = String(Math.round(s.crowd * 100));
    this.match.value = String(Math.round(s.match * 100));
    this.mute.textContent = s.muted ? 'Muted' : 'Mute';
    this.mute.classList.toggle('on', s.muted);
    this.mute.setAttribute('aria-pressed', String(s.muted));
    this.el.classList.toggle('muted', s.muted);
  }
}

export class SoundChip {
  private readonly el = document.createElement('button');
  private asking = false;
  private until = 0;

  constructor(onClick: () => void) {
    this.el.id = 'soundChip';
    this.el.type = 'button';
    this.el.addEventListener('click', () => {
      onClick();
      this.el.blur();
    });
    document.body.append(this.el);
  }

  /** Shows or hides the request for a click. */
  ask(on: boolean, now: number): void {
    if (on) this.until = 0;
    if (on !== this.asking || (this.until > 0 && now >= this.until)) {
      this.asking = on;
      if (now >= this.until) {
        this.until = 0;
        this.draw(on ? t.sound.click : '');
      }
    }
  }

  /** A word that goes away by itself. */
  say(text: string, now: number): void {
    this.until = now + 1400;
    this.draw(text);
  }

  private draw(text: string): void {
    if (text) this.el.textContent = text;
    this.el.classList.toggle('on', text !== '');
  }
}
