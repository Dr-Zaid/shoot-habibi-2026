/** A cup in progress, for the main menu (the second judge's finding 3). Pure. */
import { isOver, yourRound, type CupSave } from './cup-model';

/** The round of a cup in progress that you play next (0 quarter-final, 1 semi-final, 2 final), or null: no cup, or it is over. */
export function cupWaiting(c: CupSave | null): number | null {
  return c && !isOver(c) ? yourRound(c) : null;
}
