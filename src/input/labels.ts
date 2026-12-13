/**
 * The words on the phone's four buttons (PRD section 6): attack = Pass, Shoot, Through, Long; defence = Press, Tackle, Switch, Help.
 * The mode comes from the host, already settled (src/sim/mode.ts). A button that is held keeps the words it had when it was
 * pressed until it is let go, as it keeps its meaning in the simulation, so a label never changes under a thumb.
 *
 * One exception, on purpose: Tackle held for a quarter of a second says Slide, because it now is one.
 *
 * With a time given, no word is replaced before it has been readable for `DWELL_MS`, so nothing flickers. Pure.
 */
import { BTN } from '../net/protocol';
import type { Possession } from '../net/protocol';
import { SLIDE_MS } from './charge';

export type ButtonName = 'pass' | 'shoot' | 'through' | 'long';

export const BUTTON_NAMES: readonly ButtonName[] = ['pass', 'shoot', 'through', 'long'];

export const LABELS: Record<Possession, Record<ButtonName, string>> = {
  attack: { pass: 'Pass', shoot: 'Shoot', through: 'Through', long: 'Long' },
  defence: { pass: 'Press', shoot: 'Tackle', through: 'Switch', long: 'Help' },
};

/** A word stays at least this long. */
export const DWELL_MS = 300;

export class ButtonLabels {
  private mode: Possession = 'attack';
  private readonly shown: Record<ButtonName, Possession> = { pass: 'attack', shoot: 'attack', through: 'attack', long: 'attack' };
  private readonly since: Record<ButtonName, number> = { pass: -Infinity, shoot: -Infinity, through: -Infinity, long: -Infinity };
  private tackleAt = -1;
  private slide = false;
  /** How many times a button's words have changed (for the tests). */
  changes = 0;

  /** The host's settled mode. Held buttons keep their words. */
  setMode(mode: Possession, buttons: number, now?: number): void {
    this.mode = mode;
    this.refresh(buttons, now);
  }

  /** A button was pressed or let go, or time passed: the ones not held take the current mode's words. */
  refresh(buttons: number, now?: number): void {
    const t = now ?? -Infinity;
    const ready = (n: ButtonName) => now === undefined || now - this.since[n] >= DWELL_MS;
    if (now !== undefined) {
      const tackling = (buttons & BTN.shoot) !== 0 && this.shown.shoot === 'defence';
      if (!tackling) this.tackleAt = -1;
      else if (this.tackleAt < 0) this.tackleAt = now;
      const sliding = tackling && now - this.tackleAt >= SLIDE_MS;
      // Slide is news the player acts on, so it shows at once; only going back waits
      if (sliding !== this.slide && (sliding || (ready('shoot') && this.shown.shoot === this.mode))) this.change('shoot', now, () => (this.slide = sliding));
    }
    for (const n of BUTTON_NAMES) {
      if ((buttons & BTN[n]) !== 0 || this.shown[n] === this.mode || !ready(n)) continue;
      this.change(n, t, () => {
        this.shown[n] = this.mode;
        if (n === 'shoot') this.slide = false;
      });
    }
  }

  private change(n: ButtonName, t: number, set: () => unknown): void {
    set();
    this.since[n] = t;
    this.changes++;
  }

  text(n: ButtonName): string {
    return n === 'shoot' && this.slide ? 'Slide' : LABELS[this.shown[n]][n];
  }

  /** Which set of words this button shows. */
  modeOf(n: ButtonName): Possession {
    return this.shown[n];
  }
}
