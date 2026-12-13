/**
 * The people who play a match (Milestone 3, step 6). Up to two humans, each on a team; each controls exactly one outfield
 * player of his team at a time, and everybody else is run by the computer brains. The human's `SimInput` drives his player
 * directly (stick, sprint, close control, the four kick buttons), exactly as in practice mode, with two additions that
 * never change the world's rules: control moves between players, and a kick he lets go gets the pass assist
 * (src/sim/ai/assist.ts).
 *
 * Who is controlled (the genre's rules):
 *  - Attacking: when his team has the ball (a teammate gained it, from a pass or a loose ball), control moves to the
 *    one who holds it, at once. A goalkeeper holding it is never taken over.
 *  - Defending (the other team holds the ball, or it is loose and it was not his own team who last touched it, or it has nearly
 *    stopped): control moves to the teammate best placed to win it (nearest the ball, or where the loose ball is heading in
 *    `lookAhead` seconds), but only when he is `switchMargin` metres nearer than the one controlled and at least
 *    `cooldownSteps` steps have passed since the last switch, so it does not flicker.
 *  - Never while his player is winding up a kick (a kick waiting for contact, or a kick button held), and never to a player
 *    who is himself in a kick (a computer player's wind-up) or whom the other human controls.
 *    "Best placed" is the distance to the ball plus what it costs him to be on the wrong side of it (`behindCost`), and nobody on the ground.
 *    Control is not taken away while his man is in a tackle, while the Tackle button is down, or while he holds Press within `engaged` m
 *    of the carrier.
 *  - Manual: a press of Through (the PRD's "switch player" button) while the other team holds the ball (or it is loose and his buttons
 *    mean defence) switches player. With the stick held (Round 7) it goes to the teammate in that direction from the man he has: the
 *    nearest within `switchCone` of the stick (then `switchConeWide`); with the stick at rest, to the best placed teammate other than the
 *    one he has. Pressed again within `nextSteps` it goes on to the next man (in that direction, or the next best), never back. The press
 *    is used up: the button does nothing until he lets it go. For `manualLockSteps` after it the automatic defending switch is off.
 *  - The receiver (Round 7): when his team plays a pass of any kind (a pass, a through ball, a long ball, a cross, a throw-in, a headed
 *    pass, the keeper's distribution, his own or a computer teammate's) meant for a teammate, control goes to that teammate on the step
 *    after the ball is struck, and stays with him while the ball is on its way: no automatic switch takes him away before it arrives,
 *    unless somebody else touches it first (an interception, a deflection) or the pass's time runs out. Until the person moves the stick
 *    away from where it was at the strike (`receiveStickMove`) or presses a button, the receiver runs onto the ball by himself.
 *  - His keeper (Round 7): when his team's goalkeeper has the ball in his hands, control goes to him. Pass is the ball put down and played
 *    along the ground to the teammate the stick points at, Through a driven ball along the ground, Long the kick out of his hands (the
 *    match puts the ball down: src/sim/match.ts, `keeperPutDown`). If the person touches nothing for `keeperIdleSteps` the keeper's own
 *    brain plays it out.
 *  - At every kick-off and restart: the outfield player nearest the ball.
 * The defending buttons (PRD section 6), while the other team holds the ball:
 *  - Button 1 Pass is Press, held: his man closes the carrier down by himself and stays at tackling distance, goal side, showing him
 *    outside (the computer's own `pressSpot`, sharper than its best level); the stick bends his way. A ball that runs off the carrier's feet within
 *    his reach he pokes away by himself; everything else is the Tackle button's.
 *  - Button 2 Shoot is Tackle, decided when it is let go: a tap (under `slideHoldSteps`) is the standing tackle, aimed at the ball when it is
 *    near; a hold is the slide, along the stick or the way he faces.
 *  - Button 3 Through switches player (above).
 *  - Button 4 Long calls help: a second teammate goes at the carrier while it is held (a tap: `AI.press.helpSeconds`); held for half a second the
 *    keeper comes out as well.
 * Buttons pressed while defending are used up until let go, so a held button never starts charging a kick when the ball changes hands.
 * What a button means (attack or defence) is decided once, when it is pressed, and kept until it is let go (2026-12-12, the "buttons
 * flicker near the opponent" bug): at the press it is defence when the other team holds the ball and attack when his own does; with
 * the ball loose it is the settled mode (src/sim/mode.ts, with hysteresis: it turns to defence only after the other team has held the
 * ball for a quarter of a second). The same settled mode is what the phone writes on its buttons, so the labels never flicker.
 * The ball in the air (Track P): while the ball is loose and up and his man can get to it (`World.airChance`), a button pressed means a
 * touch on it whoever had the ball last: Shoot a header (or a volley) at goal, Pass a headed pass, Long a clearance, Through a flick-on. The
 * assist turns a header at goal to the goal and a headed pass to the teammate the stick points at (`airAssist`). While his own team's
 * lofted ball is in the air, control moves to the teammate it is meant for, so he can go up for it.
 * Pure and deterministic: its only random numbers are its own generator's (seeded from the match's seed, so the match's
 * own sequence is untouched).
 */
import { STARTERS } from '../data/team';
import { aimOf, ASSIST, assistKick, passLifeSteps, pickReceiver, powerOfHold } from './ai/assist';
import { footAim, pressingMate, pressSpot } from './ai/defend';
import { setMove } from './ai/steer';
import { AI } from './ai/tuning';
import { pathOf } from './ballphysics';
import { SIM } from './config';
import type { Match } from './match';
import { ModeTracker, type ButtonMode, type Holder } from './mode';
import { Rng } from './rng';
import { NO_INPUT, type KickKind, type Player, type SimInput } from './world';

export const CONTROL = {
  /** A teammate takes over from the one controlled only when he is this much nearer the ball (m). */
  switchMargin: 3,
  /** ... or better placed by this much in all, being goal side counted (see `behindCost`). */
  sideMargin: 5,
  /** Steps after a switch before the next automatic one (30 = half a second). */
  cooldownSteps: 30,
  /** After a manual switch the automatic defending switch is off for this long (120 = two seconds), so the player he chose is not taken away again at once. */
  manualLockSteps: 120,
  /** For a loose ball: where it is heading in this many seconds counts as where it is. */
  lookAhead: 0.5,
  /** A loose ball slower than this (m/s) is up for grabs even if his own team touched it last. */
  restSpeed: 3,
  /** The stick's length at the release of an assisted kick, if it was shorter (above the dead zone, so the world reads the direction). */
  releaseStick: 0.2,
  /** Press: the human's stick adds this much of its own direction to the chase (1 = as much as the chase itself). */
  pressStick: 0.6,
  /** Press: how far off the carrier he stands (m): close enough for the Tackle tap to reach the ball. */
  pressStandOff: 1.1,
  /** Press: the ball has been off the carrier's feet within his reach for this many steps: he pokes it away. */
  pressPokeSteps: 8,
  /** Tackle held this many steps (15 = 0.25 s) and let go is the slide; let go earlier it is the standing tackle. */
  slideHoldSteps: 15,
  /** A tap aims at the ball by itself when it is within this distance (m). */
  tackleAim: 3,
  /** Choosing a man: each metre (after the first) he is further from his own goal than the ball counts as this many metres more, up to `behindMax`. */
  behindCost: 0.7,
  behindMax: 7,
  /** Switch pressed again within this many steps (72 = 1.2 s) goes on to the next man instead of back. */
  nextSteps: 72,
  /** Holding Press this near the carrier (m), his man is not taken away from him. */
  engaged: 4,
  /** Call help held this many steps (30 = half a second) sends the keeper out; he stays out while it is held. */
  keeperOutHold: 30,
  /** His team's lofted ball has been in the air this many steps (12 = 0.2 s) before control moves to the teammate it is for. */
  airSwitchSteps: 12,
  /** The air assist: a header at goal is turned to the goal when the stick is within this angle of it; a headed pass goes to the teammate nearest the stick within `airPassCone`. */
  airGoalCone: (60 * Math.PI) / 180,
  airPassCone: (35 * Math.PI) / 180,
  /** How far ahead (s) a ball in the air is looked at when a button is pressed: a little longer than the world's own window, so a press as it comes is read as one. */
  airLook: 1.2,
  /**
   * Switch with the stick held (Round 7): the teammate in that direction, seen from the man he controls now, within this half-angle of
   * the stick (the nearest of those); nobody in it, the wider cone; nobody in that either, the best placed man as with the stick at rest.
   */
  switchCone: (35 * Math.PI) / 180,
  switchConeWide: (65 * Math.PI) / 180,
  /** The receiver runs onto the pass by himself until the person moves the stick this far (in stick units, 0 to 1) from where it was at the strike, or presses a button. */
  receiveStickMove: 0.35,
  /** A person's keeper with the ball in his hands: when the person has touched nothing (stick or button) for this many steps (180 = 3 s), the keeper's own brain plays it out, well inside the 8-second rule. */
  keeperIdleSteps: 180,
} as const;

export interface HumanSeat {
  /** The team he plays for: 0 (home) or 1 (away). */
  team: 0 | 1;
}

export type SwitchReason = 'receive' | 'defend' | 'manual' | 'restart';

/** One change of the controlled player, kept for the tests and the drawing. */
export interface SwitchRecord {
  step: number;
  human: number;
  from: number;
  to: number;
  reason: SwitchReason;
}

const KICKS: readonly KickKind[] = ['pass', 'shoot', 'through', 'long'];
const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Who a kick would go to if he let go of the button right now, as a player index, or -1 (nobody: he does not hold the ball, or nobody is
 * in the cone). It is the pass assist's own choice (`pickReceiver`, with the same stick or facing and the same players), so the player it
 * names is the one who gets the ball; at release the assist is handed this very target.
 */
export interface PassPreview {
  pass: number;
  through: number;
  long: number;
}
const PREVIEW_KINDS = ['pass', 'through', 'long'] as const;
const MAX_LOG = 5000;

export class HumanControl {
  readonly seats: readonly HumanSeat[];
  /** The player index each human controls now. */
  readonly ctrl: number[] = [];
  readonly switches: SwitchRecord[] = [];
  /** How many kicks the pass assist handled, and how many of them found a receiver. */
  assisted = 0;
  assistedToMate = 0;
  /** The pass assist is on (default). Off, a kick goes where the stick points, with the power the hold gave (no error model either). */
  assist = true;
  /**
   * A restart is being set up (Milestone 4, step 2): who is controlled does not change (the taker keeps his man until the ball is
   * played), and while the restart is not yet clear to be taken (`gate.open` false) the taker's kick buttons do nothing. Set by the match.
   */
  locked = false;
  gate: { index: number; open: boolean } | null = null;
  /** A throw-in is being taken by this player: his kick is a throw (the assist aims it at a teammate with the throw's own flight). */
  throwTaker = -1;
  /** The taker of a penalty or a free kick being aimed (Milestone 4, step 3): his Shoot is struck at the aim mark, so the pass assist leaves it alone. -1: none. */
  aimTaker = -1;
  /** Control is held where it is (as during a restart) after the restart is over: a penalty's goalkeeper stays a person's until the shot is dealt with. Set by the match. */
  hold = false;
  private readonly lastSwitch: number[] = [];
  private readonly lastManual: number[] = [];
  private readonly prevThrough: boolean[] = [];
  private readonly prevLong: boolean[] = [];
  /** The other team holds the ball, for each human, on this step. */
  private readonly defending: boolean[] = [];
  /** The settled meaning of the buttons for each human (hysteresis; for the phone's labels and for a press with the ball loose). */
  private readonly tracker: ModeTracker[] = [];
  /** Each button's state on the last step, and the meaning it got when it was pressed (true: defence). Kept until it is let go. */
  private readonly down: Record<KickKind, boolean[]> = { pass: [], shoot: [], through: [], long: [] };
  private readonly defMeaning: Record<KickKind, boolean[]> = { pass: [], shoot: [], through: [], long: [] };
  /** The button was pressed for a ball in the air (Track P): a header, a volley, a clearance. Kept until it is let go. */
  private readonly airMeaning: Record<KickKind, boolean[]> = { pass: [], shoot: [], through: [], long: [] };
  /** A kick button with the defence meaning, or held while the settled mode is defence, is used up until it is let go (by button): it never starts a kick, or charges one, afterwards. */
  private readonly spent: Record<KickKind, boolean[]> = { pass: [], shoot: [], through: [], long: [] };
  /** Call help: the button was pressed while defending and is still down; how many steps it has been held. */
  private readonly helpOn: boolean[] = [];
  private readonly helpHeld: number[] = [];
  /** For how many steps the ball has been there for the taking while he holds Press. */
  private readonly pokeFor: number[] = [];
  /** How many steps the Tackle button has been down with the defence meaning (0: up). */
  private readonly tackleFor: number[] = [];
  /** The men the Switch button has been through in this run of presses. */
  private readonly visited: number[][] = [];
  private readonly rng: Rng;
  /** The pass preview of each human, and the step each of its three targets last changed (see `updatePreview`). */
  private readonly previews: PassPreview[] = [];
  private readonly previewSince: Array<Record<(typeof PREVIEW_KINDS)[number], number>> = [];
  /** Each human's input as the world gets it (a copy of what he sent, with the assist applied), and the whole list for the match. */
  private readonly given: SimInput[] = [];
  private readonly merged: Array<SimInput | null | undefined> = [];
  /** The teammate his last assisted kick was meant for (set at the release, used when the ball is struck), per human. */
  private readonly intended: Array<{ from: number; to: number; until: number } | null> = [];
  /** Control is on the receiver of his team's pass while the ball is on its way to him (Round 7), per human; null when not. */
  private readonly receiving: Array<{ from: number; to: number; until: number; sx: number; sy: number; own: boolean } | null> = [];
  /** Steps since he last moved his stick or pressed a button, per human. */
  private readonly idle: number[] = [];

  constructor(seats: readonly HumanSeat[], seed: number) {
    if (seats.length < 1 || seats.length > 2) throw new Error(`a match has one or two humans, got ${seats.length}`);
    this.seats = seats;
    this.rng = new Rng(((seed ^ 0x27d4eb2f) >>> 0) || 1);
    for (let h = 0; h < seats.length; h++) {
      this.ctrl.push(-1);
      this.lastSwitch.push(-1e9);
      this.lastManual.push(-1e9);
      this.prevThrough.push(false);
      this.prevLong.push(false);
      this.defending.push(false);
      this.tracker.push(new ModeTracker());
      for (const k of KICKS) {
        this.spent[k].push(false);
        this.down[k].push(false);
        this.defMeaning[k].push(false);
        this.airMeaning[k].push(false);
      }
      this.helpOn.push(false);
      this.helpHeld.push(0);
      this.pokeFor.push(0);
      this.tackleFor.push(0);
      this.visited.push([]);
      this.given.push({ ...NO_INPUT });
      this.previews.push({ pass: -1, through: -1, long: -1 });
      this.previewSince.push({ pass: -1e9, through: -1e9, long: -1e9 });
      this.intended.push(null);
      this.receiving.push(null);
      this.idle.push(0);
    }
    for (let i = 0; i < 2 * STARTERS; i++) this.merged.push(null);
  }

  /** Which human controls this player, or -1. */
  humanOf(index: number): number {
    return this.ctrl.indexOf(index);
  }

  /** The settled meaning of human `h`'s four buttons: 'attack' or 'defence'. Never flickers; this is what the phone's labels show. */
  modeOf(h: number): ButtonMode {
    return this.tracker[h]?.mode ?? 'attack';
  }

  /** How many times human `h`'s mode has changed (for the tests). */
  modeChanges(h: number): number {
    return this.tracker[h]?.changes ?? 0;
  }

  /** A restart (kick-off, or the stand-in restart): every human takes the outfield player nearest the ball. */
  refocus(m: Match): void {
    const b = m.world.ball;
    for (let h = 0; h < this.seats.length; h++) {
      let best = -1;
      let bestD = Infinity;
      const base = (this.seats[h] as HumanSeat).team * STARTERS;
      for (let slot = 1; slot < STARTERS; slot++) {
        const i = base + slot;
        if (this.heldByOther(h, i)) continue;
        const p = m.world.players[i] as Player;
        if (!p.active) continue;
        const d = Math.hypot(p.x - b.x, p.y - b.y);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      this.setControl(m, h, best, 'restart');
    }
  }

  /**
   * A restart is set up with `taker` taking it: the first human of the taker's team is given him (an outfield player; a goalkeeper
   * who takes a goal kick is never a human's, so a human of that team keeps an outfield man), every other human the outfield player
   * nearest the ball, and control stays there until `endRestart`.
   */
  beginRestart(m: Match, taker: number, throwIn: boolean, defendingKeeper = -1): void {
    this.locked = true;
    this.hold = false;
    this.gate = { index: taker, open: false };
    this.throwTaker = throwIn ? taker : -1;
    this.aimTaker = -1;
    const takerTeam = taker < STARTERS ? 0 : 1;
    const b = m.world.ball;
    let given = false;
    let keeperGiven = false;
    for (let h = 0; h < this.seats.length; h++) {
      const seat = this.seats[h] as HumanSeat;
      if (seat.team === takerTeam && !given && taker % STARTERS !== 0 && !this.heldByOther(h, taker)) {
        this.setControl(m, h, taker, 'restart');
        given = true;
        continue;
      }
      // a penalty: the first person on the defending side keeps his goal (his tilt is the dive)
      if (defendingKeeper >= 0 && seat.team !== takerTeam && !keeperGiven && !this.heldByOther(h, defendingKeeper)) {
        this.setControl(m, h, defendingKeeper, 'restart');
        keeperGiven = true;
        continue;
      }
      let best = -1;
      let bestD = Infinity;
      for (let slot = 1; slot < STARTERS; slot++) {
        const i = seat.team * STARTERS + slot;
        if (i === taker || this.heldByOther(h, i)) continue;
        const p = m.world.players[i] as Player;
        if (!p.active) continue;
        const d = Math.hypot(p.x - b.x, p.y - b.y);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      this.setControl(m, h, best, 'restart');
    }
  }

  /** The restart is over (taken, or play went on from the spot): control moves again by the usual rules. */
  endRestart(): void {
    this.locked = false;
    this.gate = null;
    this.throwTaker = -1;
    this.aimTaker = -1;
  }

  private setControl(m: Match, h: number, to: number, reason: SwitchReason): void {
    const from = this.ctrl[h] as number;
    this.lastSwitch[h] = m.steps;
    if (to === from) return;
    this.ctrl[h] = to;
    if (this.switches.length < MAX_LOG) this.switches.push({ step: m.steps, human: h, from, to, reason });
  }

  private heldByOther(h: number, index: number): boolean {
    for (let g = 0; g < this.ctrl.length; g++) if (g !== h && this.ctrl[g] === index) return true;
    return false;
  }

  /** Mid-kick: a kick waiting for contact or a kick button held (a computer player's wind-up, or a human's). */
  private busy(p: Player): boolean {
    if (p.kick.active) return true;
    for (const k of KICKS) if (p.hold[k] > 0) return true;
    return p.stand.active;
  }

  /**
   * The inputs to give the match's brains and the world for this step: `inputs` (a computer-side script or nothing) with
   * each human's player taking that human's input. Updates who is controlled first.
   */
  apply(m: Match, inputs: ReadonlyArray<SimInput | null | undefined>, humanInputs: ReadonlyArray<SimInput | null | undefined>): ReadonlyArray<SimInput | null | undefined> {
    for (let i = 0; i < this.merged.length; i++) this.merged[i] = inputs[i] ?? null;
    for (let h = 0; h < this.seats.length; h++) {
      const hin = humanInputs[h] ?? NO_INPUT;
      const acting = Math.hypot(hin.x, hin.y) > SIM.player.stickDeadzone || hin.pass || hin.shoot || hin.through || hin.long;
      this.idle[h] = acting ? 0 : (this.idle[h] as number) + 1;
      if (this.locked || this.hold) this.holdControl(m, h, hin);
      else this.updateControl(m, h, hin);
      this.updatePreview(m, h, hin);
      const idx = this.ctrl[h] as number;
      this.merged[idx] = this.build(m, h, hin);
      // his keeper with the ball, and the person has touched nothing for a while: the keeper's own brain plays it out (no 8-second corner for a person who has not noticed)
      if (idx % STARTERS === 0 && !this.locked && !this.hold && m.world.ball.owner === idx && (this.idle[h] as number) >= CONTROL.keeperIdleSteps) this.merged[idx] = inputs[idx] ?? null;
      // the receiver of his team's pass, while the ball is on its way: until the person moves the stick away from where it was when the ball was
      // struck (or presses a button) he runs onto it by himself (the computer's receiving run, as before control moved at the strike), so the
      // stick still held from aiming the pass does not send him off the wrong way; after that he is the person's
      else if (this.receiving[h]) {
        const rc = this.receiving[h] as { sx: number; sy: number; own: boolean };
        if (hin.pass || hin.shoot || hin.through || hin.long || Math.hypot(hin.x - rc.sx, hin.y - rc.sy) > CONTROL.receiveStickMove) rc.own = true;
        if (!rc.own) this.merged[idx] = inputs[idx] ?? null;
      }
      this.prevThrough[h] = hin.through;
      this.prevLong[h] = hin.long;
    }
    return this.merged;
  }

  // ------------------------------------------------------------------ the pass preview

  /** The preview of human `h` as it stands after the last step (a copy). */
  previewOf(h: number): PassPreview {
    const p = this.previews[h] ?? { pass: -1, through: -1, long: -1 };
    return { pass: p.pass, through: p.through, long: p.long };
  }

  /** Every human's preview, for the snapshot. */
  previewSnapshot(): PassPreview[] {
    return this.previews.map((_, h) => this.previewOf(h));
  }

  /**
   * Every step, while his controlled player holds the ball: who a Pass, a Through and a Long would go to right now, from the stick (or
   * the way he faces when it is at rest). All three come from `pickReceiver`, the function the assist uses at release, with the same
   * players and the same direction. The rule that keeps it from flickering: the target stays the target unless another teammate's score
   * is better by more than `ASSIST.hysteresis`, and for `ASSIST.dwellSteps` steps (a quarter of a second) after it changed it is held
   * whatever, unless he stops being a candidate at all. When he does not hold the ball (or nobody is in the cone) it is -1.
   */
  private updatePreview(m: Match, h: number, hin: SimInput): void {
    const pv = this.previews[h] as PassPreview;
    const since = this.previewSince[h] as Record<(typeof PREVIEW_KINDS)[number], number>;
    const idx = this.ctrl[h] as number;
    const w = m.world;
    const p = idx >= 0 ? (w.players[idx] as Player) : null;
    if (!p || !p.active || w.ball.owner !== idx) {
      for (const k of PREVIEW_KINDS) {
        if (pv[k] !== -1) since[k] = m.steps;
        pv[k] = -1;
      }
      return;
    }
    const aim = aimOf(p, hin.x, hin.y);
    for (const k of PREVIEW_KINDS) {
      const next = pickReceiver(m, idx, aim, k, pv[k], m.steps - since[k] < ASSIST.dwellSteps);
      if (next !== pv[k]) {
        pv[k] = next;
        since[k] = m.steps;
      }
    }
  }

  // ------------------------------------------------------------------ who is controlled

  /** During a restart nobody is switched and nobody defends: only the used-up buttons are let go of as they are released. */
  private holdControl(m: Match, h: number, hin: SimInput): void {
    const holder = this.holderOf(m, h);
    (this.tracker[h] as ModeTracker).update(holder);
    this.defending[h] = false;
    this.helpOn[h] = false;
    this.helpHeld[h] = 0;
    this.tackleFor[h] = 0;
    this.readButtons(h, hin, holder);
  }

  /** Who holds the ball, seen from human `h`'s team, on this step. */
  private holderOf(m: Match, h: number): Holder {
    const o = m.world.ball.owner;
    if (o < 0) return 'loose';
    return (m.world.players[o] as Player).team === (this.seats[h] as HumanSeat).team ? 'ours' : 'theirs';
  }

  /**
   * The buttons' meaning. A button that has just been pressed gets its meaning now (defence when the other team holds the ball,
   * attack when his own does, the settled mode when the ball is loose) and keeps it until it is let go; a button held while
   * the settled mode is defence is used up too (it never starts a kick). Called once a step for each human, before anything reads it.
   */
  private readButtons(h: number, hin: SimInput, holder: Holder, air = false): void {
    const mode = (this.tracker[h] as ModeTracker).mode;
    for (const k of KICKS) {
      if (!hin[k]) {
        this.down[k][h] = false;
        this.defMeaning[k][h] = false;
        this.airMeaning[k][h] = false;
        this.spent[k][h] = false;
        continue;
      }
      if (!this.down[k][h]) {
        this.down[k][h] = true;
        // a ball in the air that his man can get to: every button is a touch on it (Track P), whoever had it last
        this.airMeaning[k][h] = air && holder === 'loose';
        this.defMeaning[k][h] = !this.airMeaning[k][h] && (holder === 'theirs' || (holder === 'loose' && mode === 'defence'));
      }
      if (this.airMeaning[k][h] && holder === 'loose') continue;
      if (this.defMeaning[k][h] || mode === 'defence' || holder === 'theirs') this.spent[k][h] = true;
    }
  }

  private updateControl(m: Match, h: number, hin: SimInput): void {
    const w = m.world;
    const ball = w.ball;
    const team = (this.seats[h] as HumanSeat).team;
    const cur = this.ctrl[h] as number;
    const pCur = w.players[cur] as Player | undefined;
    if (!pCur) {
      // nobody controlled (every man of his was out of reach at a restart): the best placed one
      const to = this.bestPlaced(m, h, ball.x, ball.y, []);
      if (to >= 0) this.setControl(m, h, to, 'restart');
      return;
    }
    const owner = ball.owner >= 0 ? (w.players[ball.owner] as Player) : null;
    const theirs = owner !== null && owner.team !== team;

    this.defending[h] = theirs;
    // the settled mode, then the meaning of each button that was just pressed; a button pressed (or held) while the other team has
    // the ball, or while the settled mode is defence, is used up until it is let go, so it never starts a kick afterwards
    (this.tracker[h] as ModeTracker).update(this.holderOf(m, h));
    this.readButtons(h, hin, this.holderOf(m, h), this.airFor(m, cur));

    // Call help (button 4): a press while defending asks a second teammate to press; held for half a second the keeper comes out
    const tb = m.brains?.teams[team];
    if (theirs && hin.long && this.defMeaning.long[h]) {
      if (!this.helpOn[h] && !this.prevLong[h]) {
        this.helpOn[h] = true;
        this.helpHeld[h] = 0;
        if (tb) tb.helpUntil = m.steps + Math.round(AI.press.helpSeconds / SIM.dt);
      }
      if (this.helpOn[h]) {
        const held = (this.helpHeld[h] as number) + 1;
        this.helpHeld[h] = held;
        if (tb) tb.helpUntil = Math.max(tb.helpUntil, m.steps + 10);
        if (tb && held >= CONTROL.keeperOutHold) tb.keeperOutUntil = m.steps + 10;
      }
    } else {
      this.helpOn[h] = false;
      this.helpHeld[h] = 0;
    }

    // manual switch: Through (the PRD's "switch player" button) pressed while the other team holds the ball (or it is loose and his buttons mean defence):
    // with the stick held, the teammate in that direction; at rest, the best placed one
    const ours = owner !== null && owner.team === team;
    if (hin.through && !this.prevThrough[h] && !ours && this.defMeaning.through[h]) {
      const seen = this.visited[h] as number[];
      if (m.steps - (this.lastManual[h] as number) > CONTROL.nextSteps) seen.length = 0;
      seen.push(cur);
      const bx = owner ? owner.x : ball.x;
      const by = owner ? owner.y : ball.y;
      const stickOn = Math.hypot(hin.x, hin.y) > SIM.player.stickDeadzone;
      let to = stickOn ? this.inDirection(m, h, pCur, Math.atan2(hin.y, hin.x), seen) : -1;
      if (to < 0) to = this.bestPlaced(m, h, bx, by, seen);
      if (to < 0 || seen.length > 5) {
        seen.length = 0;
        seen.push(cur);
        to = this.bestPlaced(m, h, bx, by, seen);
      }
      if (to >= 0) {
        this.setControl(m, h, to, 'manual');
        this.lastManual[h] = m.steps;
        this.receiving[h] = null;
      }
      return;
    }

    // his team's pass was struck on the last step: control goes to the man it is meant for, and stays with him while it is on its way
    if (this.followPass(m, h, hin)) return;
    const rc = this.receiving[h];
    if (rc && (ball.owner >= 0 || ball.lastTouch !== rc.from || m.steps > rc.until || this.ctrl[h] !== rc.to || ball.inNet !== 0)) this.receiving[h] = null;
    if (this.receiving[h]) return;
    // his keeper has played the ball out (to nobody in particular) or lost it: control goes back to the best placed outfield man at once
    if (cur % STARTERS === 0 && ball.owner !== cur && !pCur.kick.active) {
      const to = this.bestPlaced(m, h, ball.x, ball.y, []);
      if (to >= 0) {
        this.setControl(m, h, to, 'receive');
        return;
      }
    }

    if (this.busy(pCur)) return;

    // his own team's ball in the air, meant for a teammate: he takes that teammate, so he can go up for it (Track P)
    const tp = m.brains?.teams[team].pass;
    if (owner === null && tp && tp.to !== cur && tp.from === ball.lastTouch && w.steps - w.lastKick.step >= CONTROL.airSwitchSteps && (ball.z > 1 || ball.vz > 2)) {
      const to = tp.to;
      if (to % STARTERS !== 0 && !this.heldByOther(h, to) && (w.players[to] as Player).active && !this.busy(w.players[to] as Player)) {
        this.setControl(m, h, to, 'receive');
        return;
      }
    }

    // attacking: control goes to the teammate who holds the ball (his keeper too, once he has it in his hands: the person plays it out)
    if (owner !== null && owner.team === team) {
      const o = ball.owner;
      const takes = o % STARTERS !== 0 || owner.keeper.holding;
      if (o !== cur && takes && !this.heldByOther(h, o) && !this.busy(owner)) this.setControl(m, h, o, 'receive');
      return;
    }

    // defending: the other team holds it, or it is loose and up for grabs
    let contest = theirs;
    let tx = ball.x;
    let ty = ball.y;
    if (owner !== null) {
      tx = owner.x;
      ty = owner.y;
    } else {
      const sp = Math.hypot(ball.vx, ball.vy);
      if (sp > 1e-6) {
        const path = pathOf(ball);
        const i = Math.round(CONTROL.lookAhead / SIM.dt);
        path.upTo(i);
        tx = path.x[i] as number;
        ty = path.y[i] as number;
      }
      const last = ball.lastTouch;
      contest = last < 0 || (w.players[last] as Player).team !== team || sp < CONTROL.restSpeed;
    }
    // not at a bad moment: the Tackle button is down, or he is on the carrier with Press held
    if ((this.tackleFor[h] as number) > 0) return;
    if (theirs && hin.pass && this.defMeaning.pass[h] && Math.hypot(pCur.x - tx, pCur.y - ty) < CONTROL.engaged && pCur.knocked <= 0 && !pCur.slide.active) return;
    if (!contest || m.steps - (this.lastSwitch[h] as number) < CONTROL.cooldownSteps || m.steps - (this.lastManual[h] as number) < CONTROL.manualLockSteps) return;
    const best = this.bestPlaced(m, h, tx, ty, []);
    if (best < 0 || best === cur) return;
    // a person who is not steering is not handed the man the computer has sent at the carrier: it would stop him dead (Round 7, A)
    if (Math.hypot(hin.x, hin.y) <= SIM.player.stickDeadzone && !KICKS.some((k) => hin[k]) && pressingMate(m, team, best)) return;
    const p = w.players[best] as Player;
    const gain = this.placeCost(m, h, pCur, tx, ty) - this.placeCost(m, h, p, tx, ty);
    const nearer = Math.hypot(pCur.x - tx, pCur.y - ty) - Math.hypot(p.x - tx, p.y - ty);
    if (gain > CONTROL.switchMargin && (nearer > CONTROL.switchMargin || gain > CONTROL.sideMargin)) this.setControl(m, h, best, 'defend');
  }

  /** How badly placed this man is to win a ball at (x, y), in metres: how far he is, and more when he is on the wrong side of it (he would have to run past it first) or on the ground. */
  private placeCost(m: Match, h: number, p: Player, x: number, y: number): number {
    const dir = m.attackDir[(this.seats[h] as HumanSeat).team] as number;
    const behind = Math.min(CONTROL.behindMax, Math.max(0, (p.x - x) * dir - 1) * CONTROL.behindCost);
    return Math.hypot(p.x - x, p.y - y) + behind + (p.slide.active || p.knocked > 0 ? 12 : 0);
  }

  /** The outfield teammate (not one of `except`, not held by the other human, not mid-kick) best placed for a ball at the point, or -1. Ties go to the lower index. */
  private bestPlaced(m: Match, h: number, x: number, y: number, except: readonly number[]): number {
    const base = (this.seats[h] as HumanSeat).team * STARTERS;
    let best = -1;
    let bestD = Infinity;
    for (let slot = 1; slot < STARTERS; slot++) {
      const i = base + slot;
      if (except.includes(i) || this.heldByOther(h, i)) continue;
      const p = m.world.players[i] as Player;
      if (!p.active || this.busy(p)) continue;
      const d = this.placeCost(m, h, p, x, y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  /**
   * The teammate in the direction `angle` from `from` (Round 7's directional switch): the nearest within `switchCone` of it, then within
   * `switchConeWide`; not one of `except`, not held by the other human, not mid-kick, not the keeper. -1: nobody that way.
   */
  private inDirection(m: Match, h: number, from: Player, angle: number, except: readonly number[]): number {
    const base = (this.seats[h] as HumanSeat).team * STARTERS;
    for (const cone of [CONTROL.switchCone, CONTROL.switchConeWide]) {
      let best = -1;
      let bestD = Infinity;
      for (let slot = 1; slot < STARTERS; slot++) {
        const i = base + slot;
        if (except.includes(i) || this.heldByOther(h, i)) continue;
        const p = m.world.players[i] as Player;
        if (!p.active || p === from || this.busy(p)) continue;
        const dx = p.x - from.x;
        const dy = p.y - from.y;
        const d = Math.hypot(dx, dy);
        if (d < 0.5 || Math.abs(wrapAngle(Math.atan2(dy, dx) - angle)) > cone) continue;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  /**
   * A kick by his own team was struck on the last step (the ball left the foot, the head or the hands): if it was meant for a teammate
   * (his own assisted kick's receiver, or the computer passer's), control goes to that teammate now and is kept on him while the ball is
   * on its way (`receiving`). A shot, a clearance with nobody in mind, or a ball meant for the keeper: nothing. True when it switched.
   */
  private followPass(m: Match, h: number, hin: SimInput): boolean {
    const w = m.world;
    const k = w.lastKick;
    if (k.step < 0 || k.step !== w.steps - 1 || k.kind === 'shoot' || k.player < 0) return false;
    const team = (this.seats[h] as HumanSeat).team;
    const kicker = k.player;
    if ((w.players[kicker] as Player).team !== team) return false;
    let to = -1;
    let until = m.steps + 240;
    const own = this.intended[h];
    if (own && own.from === kicker && own.until >= m.steps) {
      to = own.to;
      until = own.until;
    } else {
      const tp = m.brains?.teams[team].pass;
      if (tp && tp.from === kicker && tp.until >= m.steps) {
        to = tp.to;
        until = tp.until;
      }
    }
    this.intended[h] = null;
    if (to < 0 || to === kicker || to % STARTERS === 0 || this.heldByOther(h, to)) return false;
    const p = w.players[to] as Player | undefined;
    if (!p || !p.active || p.team !== team) return false;
    this.setControl(m, h, to, 'receive');
    this.receiving[h] = { from: kicker, to, until, sx: hin.x, sy: hin.y, own: false };
    return true;
  }

  // ------------------------------------------------------------------ what the world gets

  private build(m: Match, h: number, hin: SimInput): SimInput {
    const w = m.world;
    const idx = this.ctrl[h] as number;
    const p = w.players[idx] as Player;
    const out = this.given[h] as SimInput;
    out.x = hin.x;
    out.y = hin.y;
    // (a button pressed while the other team has the ball is used up: it is not a kick, now or later, until it is let go)
    out.pass = hin.pass && !this.spent.pass[h];
    out.shoot = hin.shoot && !this.spent.shoot[h];
    out.through = hin.through && !this.passUsed(h);
    out.long = hin.long && !this.spent.long[h];
    out.sprint = hin.sprint;
    out.close = hin.close;
    out.shotStyle = hin.shotStyle; // Round 7, section F: the finesse and the chip
    out.curl = hin.curl;
    out.slide = false;
    out.tackle = false;
    if (this.defending[h]) this.press(m, h, hin, out, p);
    this.tackleButton(m, h, hin, out, p);
    // the taker of a restart that is not yet clear to be taken: his kick buttons do nothing yet
    if (this.gate && !this.gate.open && idx === this.gate.index) {
      out.pass = false;
      out.shoot = false;
      out.through = false;
      out.long = false;
    }

    // a kick button let go on this step, with the ball his to kick: the assist chooses its direction and power
    for (const kind of KICKS) {
      if (!this.assist || !p.prev[kind] || out[kind] || !w.canKick(idx, kind)) continue;
      if (kind === 'shoot' && idx === this.aimTaker) continue; // an aimed set-piece shot goes to the aim mark, not where the assist would put it
      const thrown = idx === this.throwTaker;
      // the target the preview showed (when he holds the ball), so what was shown is what the ball goes to
      const shown = w.ball.owner === idx && kind !== 'shoot' ? (this.previews[h] as PassPreview)[thrown ? 'pass' : (kind as (typeof PREVIEW_KINDS)[number])] : undefined;
      const a = assistKick(m, idx, kind, out.x, out.y, powerOfHold(thrown ? 'pass' : kind, p.hold[kind]), this.rng, thrown, shown, kind === 'shoot' ? w.shotAsked(p, out) : undefined);
      if (a.style === 'finesse' || a.style === 'chip') {
        // the finesse's way the assist settled (and planned its line for) is the one the world strikes
        out.shotStyle = a.style;
        out.curl = a.curl ?? 0;
      }
      const len = Math.min(1, Math.max(CONTROL.releaseStick, Math.hypot(out.x, out.y)));
      out.x = a.dx * len;
      out.y = a.dy * len;
      w.assistPlayer = idx;
      w.assistPower = a.power;
      this.assisted++;
      if (a.receiver >= 0) {
        this.assistedToMate++;
        const until = m.steps + passLifeSteps(kind, a.eta);
        if (m.brains) m.brains.teams[p.team as 0 | 1].pass = { from: idx, to: a.receiver, x: a.ax, y: a.ay, until };
        this.intended[h] = { from: idx, to: a.receiver, until };
      }
      break;
    }
    // a button let go for a ball in the air: the assist turns a header at goal to the goal, a headed pass to the teammate the stick points at
    for (const kind of KICKS) {
      if (!this.assist || !p.prev[kind] || out[kind] || !this.airMeaning[kind][h]) continue;
      const a = this.airAssist(m, idx, kind, out.x, out.y);
      if (!a) break;
      const len = Math.min(1, Math.max(CONTROL.releaseStick, Math.hypot(out.x, out.y)));
      out.x = a.dx * len;
      out.y = a.dy * len;
      if (a.to >= 0) {
        if (m.brains) m.brains.teams[p.team as 0 | 1].pass = { from: idx, to: a.to, x: (w.players[a.to] as Player).x, y: (w.players[a.to] as Player).y, until: m.steps + 180 };
        this.intended[h] = { from: idx, to: a.to, until: m.steps + 180 };
      }
      break;
    }
    return out;
  }

  /** Can his man get to the ball in the air now (it is loose and up, and a header or a volley is in reach)? */
  private airFor(m: Match, idx: number): boolean {
    const w = m.world;
    const p = w.players[idx] as Player | undefined;
    if (!p || w.ball.owner >= 0) return false;
    if (w.ball.z <= SIM.possession.gainMaxHeight + 0.1 && w.ball.vz <= 1.5) return false;
    return w.airChance(idx, Math.cos(p.heading), Math.sin(p.heading), CONTROL.airLook) !== null || p.air.active;
  }

  /**
   * Where the assist sends a touch in the air: a header or volley at goal (Shoot) to the goal when the stick is within `airGoalCone` of
   * it (the far half of the goal from the keeper); a headed pass or flick-on (Pass, Through) to the teammate nearest the stick within
   * `airPassCone`; anything else along the stick. The world adds the header's own spread.
   */
  private airAssist(m: Match, idx: number, kind: KickKind, x: number, y: number): { dx: number; dy: number; to: number } | null {
    const w = m.world;
    const p = w.players[idx] as Player;
    const b = w.ball;
    const mag = Math.hypot(x, y);
    const aim = mag > SIM.player.stickDeadzone ? Math.atan2(y, x) : p.heading;
    const team = p.team as 0 | 1;
    const dir = m.attackDir[team] as number;
    if (kind === 'shoot') {
      const gx = dir * (SIM.pitch.length / 2);
      const gk = w.players[(1 - team) * STARTERS] as Player;
      const half = SIM.goal.width / 2 - 0.7;
      const ty = gk.y > 0 ? -half * 0.6 : half * 0.6;
      const a = Math.atan2(ty - b.y, gx - b.x);
      if (Math.abs(wrapAngle(a - aim)) > CONTROL.airGoalCone) return null;
      return { dx: Math.cos(a), dy: Math.sin(a), to: -1 };
    }
    if (kind === 'long') return null;
    let best = -1;
    let bestOff = CONTROL.airPassCone;
    for (let s = 1; s < STARTERS; s++) {
      const j = team * STARTERS + s;
      if (j === idx) continue;
      const q = w.players[j] as Player;
      if (!q.active) continue;
      const d = Math.hypot(q.x - b.x, q.y - b.y);
      if (d < 3 || d > 30) continue;
      const off = Math.abs(wrapAngle(Math.atan2(q.y - b.y, q.x - b.x) - aim));
      if (off < bestOff) {
        bestOff = off;
        best = j;
      }
    }
    if (best < 0) return null;
    const q = w.players[best] as Player;
    const a = Math.atan2(q.y - b.y, q.x - b.x);
    return { dx: Math.cos(a), dy: Math.sin(a), to: best };
  }

  private passUsed(h: number): boolean {
    return this.spent.through[h] as boolean;
  }

  /**
   * The Tackle button (Shoot with the defence meaning): let go early it is the standing tackle, held `slideHoldSteps` and let go the slide. A tap with the
   * ball near is aimed at where the ball will be when the foot gets there; otherwise both go along the stick, or the way he faces. If his
   * own team has the ball by then, nothing.
   */
  private tackleButton(m: Match, h: number, hin: SimInput, out: SimInput, me: Player): void {
    if (hin.shoot) {
      if (this.defMeaning.shoot[h] && this.gate === null) (this.tackleFor[h] as number)++;
      return;
    }
    const held = this.tackleFor[h] as number;
    this.tackleFor[h] = 0;
    if (held === 0) return;
    const w = m.world;
    const owner = w.ball.owner >= 0 ? (w.players[w.ball.owner] as Player) : null;
    if (owner && owner.team === me.team) return;
    out.x = hin.x;
    out.y = hin.y;
    if (held >= CONTROL.slideHoldSteps) {
      out.slide = true;
      return;
    }
    out.tackle = true;
    if (owner && Math.hypot(w.ball.x - me.x, w.ball.y - me.y) <= CONTROL.tackleAim) {
      const a = footAim(w, me, owner).angle;
      out.x = Math.cos(a);
      out.y = Math.sin(a);
    }
  }

  /**
   * Press, held, while the other team has the ball: his man runs to the place a presser takes (`pressSpot`), with the stick adding its
   * own direction. A carrier who turns his back on him and stands is gone round. Within reach of a ball that has run off the
   * carrier's feet he pokes it away.
   */
  private press(m: Match, h: number, hin: SimInput, out: SimInput, me: Player): void {
    if (!hin.pass || !this.defMeaning.pass[h]) {
      this.pokeFor[h] = 0;
      return;
    }
    const w = m.world;
    const b = w.ball;
    const owner = w.players[b.owner] as Player;
    const team = (this.seats[h] as HumanSeat).team;
    const tb = m.brains?.teams[team];
    if (tb) tb.personPressUntil = m.steps + 6;
    const goalX = -(SIM.pitch.length / 2) * (m.attackDir[team] as number);
    const round = owner.speed < AI.defend.slowSpeed && w.shielded(me, owner, b.x, b.y) && Math.hypot(b.x - me.x, b.y - me.y) < CONTROL.engaged;
    const s = pressSpot(w, goalX, me, owner, { standOff: CONTROL.pressStandOff, hunt: round });
    const dx = s.x - me.x;
    const dy = s.y - me.y;
    const d = Math.hypot(dx, dy);
    const stickOn = Math.hypot(hin.x, hin.y) > SIM.player.stickDeadzone;
    const speed = Math.min(SIM.player.sprintSpeed, Math.sqrt(2 * AI.steer.arriveDecel * Math.max(0, d - AI.steer.stop)) + s.flow);
    if (d < AI.steer.start && s.flow < 0.5 && !stickOn) setMove(out, 0, 0, 0);
    else {
      let vx = d > 1e-6 ? dx / d : 0;
      let vy = d > 1e-6 ? dy / d : 0;
      if (stickOn) {
        vx += hin.x * CONTROL.pressStick;
        vy += hin.y * CONTROL.pressStick;
      }
      const l = Math.hypot(vx, vy);
      if (l > 1e-6) setMove(out, vx / l, vy / l, stickOn ? Math.max(speed, SIM.player.closeSpeed) : speed);
      out.sprint = Math.max(out.sprint, stickOn ? hin.sprint : 0);
    }
    const there = Math.hypot(b.x - owner.x, b.y - owner.y) > AI.defend.exposedFrom && b.protect <= 0.1 && w.canTackle(this.ctrl[h] as number);
    const foot = there ? footAim(w, me, owner) : null;
    if (!foot || !foot.on) this.pokeFor[h] = 0;
    else if (++(this.pokeFor[h] as number) >= CONTROL.pressPokeSteps) {
      out.tackle = true;
      out.x = Math.cos(foot.angle);
      out.y = Math.sin(foot.angle);
      this.pokeFor[h] = 0;
    }
  }

  /** The controlled players, for the snapshot. */
  snapshot(): number[] {
    return this.ctrl.slice();
  }
}
