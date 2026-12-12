/**
 * The words on the phone's four buttons (PRD section 6): attack = Pass, Shoot, Through, Long; defence = Press, Tackle, Switch, Help.
 * The mode comes from the host, already settled (src/sim/mode.ts). A button that is held keeps the words it had when it was
 * pressed until it is let go, as it keeps its meaning in the simulation, so a label never changes under a thumb. Pure.
 */
import { BTN } from '../net/protocol';
import type { Possession } from '../net/protocol';

export type ButtonName = 'pass' | 'shoot' | 'through' | 'long';

export const BUTTON_NAMES: readonly ButtonName[] = ['pass', 'shoot', 'through', 'long'];

export const LABELS: Record<Possession, Record<ButtonName, string>> = {
  attack: { pass: 'Pass', shoot: 'Shoot', through: 'Through', long: 'Long' },
  defence: { pass: 'Press', shoot: 'Tackle', through: 'Switch', long: 'Help' },
};

export class ButtonLabels {
  private mode: Possession = 'attack';
  private readonly shown: Record<ButtonName, Possession> = { pass: 'attack', shoot: 'attack', through: 'attack', long: 'attack' };
  /** How many times a button's words have changed (for the tests). */
  changes = 0;

  /** The host's settled mode. Held buttons keep their words. */
  setMode(mode: Possession, buttons: number): void {
    this.mode = mode;
    this.refresh(buttons);
  }

  /** A button was pressed or let go: the ones not held take the current mode's words. */
  refresh(buttons: number): void {
    for (const n of BUTTON_NAMES) {
      if ((buttons & BTN[n]) !== 0) continue;
      if (this.shown[n] !== this.mode) {
        this.shown[n] = this.mode;
        this.changes++;
      }
    }
  }

  text(n: ButtonName): string {
    return LABELS[this.shown[n]][n];
  }
}
