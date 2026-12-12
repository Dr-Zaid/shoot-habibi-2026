/**
 * Added (injury) time, Law 7 (Milestone 4, step 5; research 11.7). Pure: it keeps a tally and does a little arithmetic, draws no
 * random numbers and reads no clock. The match (src/sim/match.ts) tells it what stopped play, and asks it how long the half now runs.
 *
 * The Law: the referee adds, at the end of each half, the time lost to substitutions, disciplinary sanctions, time wasting, goal
 * celebrations, injuries, VAR checks and other long delays; the fourth official shows the minimum, the referee may add more, never less.
 * Real figures (research 11.7): about 3 to 4 minutes in the first half and 6.5 to 7.5 in the second, which is 7 to 9 % and 15 to 17 % of
 * the 45 minutes. The game has no injuries and no VAR, so those minutes are made of what it does have: the allowances below are in MATCH
 * seconds (the clock runs 9 times faster than real time at 5-minute halves), each is what that kind of stoppage costs in a real match
 * (a goal and its celebration about a minute, a card and the talking half a minute to a minute and a half, a substitution about half a
 * minute) and a little more where the game compresses a stoppage that really takes longer (a free kick, a goal kick or a throw-in is
 * taken faster here than at a stadium). They are scaled to the half's length by the match clock itself, so a 3-minute half and an
 * 8-minute half both add the same match minutes. Nothing is added when nothing stopped play, so a match of standing players ends at
 * exactly 90:00.
 */

/** What each kind of stoppage adds, in match seconds. */
export const ADDED = {
  /** A goal and its celebration, and the walk back. */
  goal: 75,
  /** A foul that stopped play: the free kick's set-up, the treatment, the wall. */
  foul: 25,
  /** A caution; a sending-off (the walk off, the talking). */
  yellow: 30,
  red: 90,
  /** A substitution: every window adds this once and every change in it adds `change` (the board, the walk off and on). Half-time changes add nothing. */
  subWindow: 30,
  subChange: 14,
  /** The time wasted at a throw-in, a goal kick or a corner (a slow walk to the ball, a pause before it is taken). */
  restart: 8,
  /** A restart that takes longer than this many real seconds to set up adds the rest (match seconds = real seconds x the clock speed). */
  setupGrace: 6,
  /** The longest added time of a half (match minutes): the referee does not add more. */
  maxMinutes: 12,
} as const;

/** The tally of one match: seconds of match time lost in each half. */
export class AddedTime {
  /** Match seconds lost so far in half 1 and half 2. */
  readonly lost: [number, number] = [0, 0];

  add(half: 1 | 2, matchSeconds: number): void {
    if (matchSeconds > 0) this.lost[half - 1] = (this.lost[half - 1] as number) + matchSeconds;
  }

  /** The whole minutes the half runs on for, as the fourth official's board shows them: the time lost rounded to the nearest minute (half a minute up), at most `ADDED.maxMinutes`. Zero when nothing was lost. */
  minutes(half: 1 | 2): number {
    return Math.min(ADDED.maxMinutes, Math.round((this.lost[half - 1] as number) / 60 + 1e-9));
  }

  get total(): number {
    return (this.lost[0] as number) + (this.lost[1] as number);
  }
}
