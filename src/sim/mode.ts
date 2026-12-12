/**
 * Which meaning the four buttons have (PRD section 6): attack (Pass, Shoot, Through, Long) or defence (Press, Tackle, Switch, Help).
 *
 * The meaning must not flicker. The raw signal does: the ball changes hands, and is loose between two feet or in the air during
 * a pass, many times a second in a close duel. So the mode is settled, with hysteresis (the bug report of 2026-12-12: "when I
 * get close to the opponent with the ball, the buttons switch between attack and defence all the time"):
 *  - Defence only once the other team has held the ball for `defendSteps` (0.25 s) in a row.
 *  - Attack once our team has held it for `attackSteps` (0.1 s): short, so a pass can be played at once after winning the ball,
 *    but long enough to ignore a one-step blip.
 *  - A loose ball keeps the current mode, and keeps the count that was running (it neither resets nor advances it).
 *  - After any change the mode holds for at least `dwellSteps` (0.25 s), whatever the ball does.
 * Pure and deterministic. Used by the match's human control, and by the host for practice mode.
 */
export type ButtonMode = 'attack' | 'defence';

/** Who holds the ball, seen from one human's team: 'ours', 'theirs', or 'loose' (nobody has it, or a keeper's hands are not counted differently). */
export type Holder = 'ours' | 'theirs' | 'loose';

export const MODE = {
  /** The other team must hold the ball this many steps in a row before the buttons turn to defence (15 = 0.25 s). */
  defendSteps: 15,
  /** Our team must hold it this many steps in a row before they turn back to attack (6 = 0.1 s). */
  attackSteps: 6,
  /** After a change the mode holds at least this many steps (15 = 0.25 s). */
  dwellSteps: 30,
} as const;

export class ModeTracker {
  /** The settled mode. */
  mode: ButtonMode = 'attack';
  /** How many mode changes there have been (for the tests and the debug overlay). */
  changes = 0;
  private theirsRun = 0;
  private oursRun = 0;
  private sinceChange = 1e9;

  /** One simulation step with who holds the ball now. Returns the settled mode. */
  update(holder: Holder): ButtonMode {
    this.sinceChange++;
    if (holder === 'theirs') {
      this.theirsRun++;
      this.oursRun = 0;
    } else if (holder === 'ours') {
      this.oursRun++;
      this.theirsRun = 0;
    }
    // (a loose ball changes nothing: neither count resets or advances)
    if (this.sinceChange >= MODE.dwellSteps) {
      if (this.mode === 'attack' && this.theirsRun >= MODE.defendSteps) this.set('defence');
      else if (this.mode === 'defence' && this.oursRun >= MODE.attackSteps) this.set('attack');
    }
    return this.mode;
  }

  /** A restart, a new half, a new match: back to attack with nothing counted. */
  reset(): void {
    this.mode = 'attack';
    this.theirsRun = 0;
    this.oursRun = 0;
    this.sinceChange = 1e9;
  }

  private set(m: ButtonMode): void {
    this.mode = m;
    this.changes++;
    this.sinceChange = 0;
    this.theirsRun = 0;
    this.oursRun = 0;
  }
}
