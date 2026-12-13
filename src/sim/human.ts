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
 *  - Manual: a press of Through (the PRD's "switch player" button) while the other team holds the ball switches to the best placed
 *    teammate other than the one he has (the one he has is usually the best placed already). The press is used up: the button
 *    does nothing until he lets it go. For `manualLockSteps` after it the automatic defending switch is off. (Milestone 3 also
 *    switched on Pass; Milestone 4 step 1 moved that to Through alone, and gave Pass the job of Press.)
 *  - At every kick-off and restart: the outfield player nearest the ball.
 * The defending buttons (Milestone 4, step 1; PRD section 6), while the other team holds the ball: button 1 Pass is Press (held:
 * the controlled player is steered to close the carrier down, the stick still adds direction, and when he is within reach and the
 * chance is good he makes the standing tackle, as a computer defender does); button 2 Shoot is a slide tackle (a fresh press, along
 * the stick, or the way he faces); button 3 Through switches player (above); button 4 Long calls help (a second teammate presses the
 * carrier; held for half a second, the keeper comes out towards the ball). Buttons pressed while defending are used up until let
 * go, so a held button never starts charging a kick when the ball changes hands.
 * What a button means (attack or defence) is decided once, when it is pressed, and kept until it is let go (2026-12-12, the "buttons
 * flicker near the opponent" bug): at the press it is defence when the other team holds the ball and attack when his own does; with
 * the ball loose it is the settled mode (src/sim/mode.ts, with hysteresis: it turns to defence only after the other team has held the
 * ball for a quarter of a second). The same settled mode is what the phone writes on its buttons, so the labels never flicker.
 * Pure and deterministic: its only random numbers are its own generator's (seeded from the match's seed, so the match's
 * own sequence is untouched).
 */
import { STARTERS } from '../data/team';
import { aimOf, ASSIST, assistKick, passLifeSteps, pickReceiver, powerOfHold } from './ai/assist';
import { tackleChanceGood } from './ai/ball';
import { AI } from './ai/tuning';
import { pathOf } from './ballphysics';
import { SIM } from './config';
import type { Match } from './match';
import { ModeTracker, type ButtonMode, type Holder } from './mode';
import { Rng } from './rng';
import { NO_INPUT, wrapPi, type KickKind, type Player, type SimInput } from './world';

export const CONTROL = {
  /** A teammate takes over from the one controlled only when he is this much nearer the ball (m). */
  switchMargin: 3,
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
  /** Press: the controlled player sprints while he is further than this from where he is heading (m), and closes at a jog nearer. */
  pressSprintFrom: 4,
  /** Press: within this distance (m) of his stand-off point he stops steering by himself when the stick is at rest. */
  pressArrive: 0.4,
  /** Call help held this many steps (30 = half a second) sends the keeper out; he stays out while it is held. */
  keeperOutHold: 30,
  /** After a Press tackle he waits this many steps before the next (the same as a computer defender). */
  pokeCooldownSteps: AI.defend.cooldownSteps,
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
  private readonly prevShoot: boolean[] = [];
  private readonly prevLong: boolean[] = [];
  /** The other team holds the ball, for each human, on this step. */
  private readonly defending: boolean[] = [];
  /** The settled meaning of the buttons for each human (hysteresis; for the phone's labels and for a press with the ball loose). */
  private readonly tracker: ModeTracker[] = [];
  /** Each button's state on the last step, and the meaning it got when it was pressed (true: defence). Kept until it is let go. */
  private readonly down: Record<KickKind, boolean[]> = { pass: [], shoot: [], through: [], long: [] };
  private readonly defMeaning: Record<KickKind, boolean[]> = { pass: [], shoot: [], through: [], long: [] };
  /** A kick button with the defence meaning, or held while the settled mode is defence, is used up until it is let go (by button): it never starts a kick, or charges one, afterwards. */
  private readonly spent: Record<KickKind, boolean[]> = { pass: [], shoot: [], through: [], long: [] };
  /** Call help: the button was pressed while defending and is still down; how many steps it has been held. */
  private readonly helpOn: boolean[] = [];
  private readonly helpHeld: number[] = [];
  /** The step before which Press does not make another standing tackle. */
  private readonly pokeAt: number[] = [];
  private readonly rng: Rng;
  /** The pass preview of each human, and the step each of its three targets last changed (see `updatePreview`). */
  private readonly previews: PassPreview[] = [];
  private readonly previewSince: Array<Record<(typeof PREVIEW_KINDS)[number], number>> = [];
  /** Each human's input as the world gets it (a copy of what he sent, with the assist applied), and the whole list for the match. */
  private readonly given: SimInput[] = [];
  private readonly merged: Array<SimInput | null | undefined> = [];

  constructor(seats: readonly HumanSeat[], seed: number) {
    if (seats.length < 1 || seats.length > 2) throw new Error(`a match has one or two humans, got ${seats.length}`);
    this.seats = seats;
    this.rng = new Rng(((seed ^ 0x27d4eb2f) >>> 0) || 1);
    for (let h = 0; h < seats.length; h++) {
      this.ctrl.push(-1);
      this.lastSwitch.push(-1e9);
      this.lastManual.push(-1e9);
      this.prevThrough.push(false);
      this.prevShoot.push(false);
      this.prevLong.push(false);
      this.defending.push(false);
      this.tracker.push(new ModeTracker());
      for (const k of KICKS) {
        this.spent[k].push(false);
        this.down[k].push(false);
        this.defMeaning[k].push(false);
      }
      this.helpOn.push(false);
      this.helpHeld.push(0);
      this.pokeAt.push(0);
      this.given.push({ ...NO_INPUT });
      this.previews.push({ pass: -1, through: -1, long: -1 });
      this.previewSince.push({ pass: -1e9, through: -1e9, long: -1e9 });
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
    return false;
  }

  /**
   * The inputs to give the match's brains and the world for this step: `inputs` (a computer-side script or nothing) with
   * each human's player taking that human's input. Updates who is controlled first.
   */
  apply(m: Match, inputs: ReadonlyArray<SimInput | null | undefined>, humanInputs: ReadonlyArray<SimInput | null | undefined>): ReadonlyArray<SimInput | null | undefined> {
    for (let i = 0; i < this.merged.length; i++) this.merged[i] = inputs[i] ?? null;
    for (let h = 0; h < this.seats.length; h++) {
      const hin = humanInputs[h] ?? NO_INPUT;
      if (this.locked || this.hold) this.holdControl(m, h, hin);
      else this.updateControl(m, h, hin);
      this.updatePreview(m, h, hin);
      this.merged[this.ctrl[h] as number] = this.build(m, h, hin);
      this.prevThrough[h] = hin.through;
      this.prevShoot[h] = hin.shoot;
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
  private readButtons(h: number, hin: SimInput, holder: Holder): void {
    const mode = (this.tracker[h] as ModeTracker).mode;
    for (const k of KICKS) {
      if (!hin[k]) {
        this.down[k][h] = false;
        this.defMeaning[k][h] = false;
        this.spent[k][h] = false;
        continue;
      }
      if (!this.down[k][h]) {
        this.down[k][h] = true;
        this.defMeaning[k][h] = holder === 'theirs' || (holder === 'loose' && mode === 'defence');
      }
      if (this.defMeaning[k][h] || mode === 'defence' || holder === 'theirs') this.spent[k][h] = true;
    }
  }

  private updateControl(m: Match, h: number, hin: SimInput): void {
    const w = m.world;
    const ball = w.ball;
    const team = (this.seats[h] as HumanSeat).team;
    const cur = this.ctrl[h] as number;
    const pCur = w.players[cur] as Player;
    const owner = ball.owner >= 0 ? (w.players[ball.owner] as Player) : null;
    const theirs = owner !== null && owner.team !== team;

    this.defending[h] = theirs;
    // the settled mode, then the meaning of each button that was just pressed; a button pressed (or held) while the other team has
    // the ball, or while the settled mode is defence, is used up until it is let go, so it never starts a kick afterwards
    (this.tracker[h] as ModeTracker).update(this.holderOf(m, h));
    this.readButtons(h, hin, this.holderOf(m, h));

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
        if (tb && held >= CONTROL.keeperOutHold) tb.keeperOutUntil = m.steps + 10;
      }
    } else {
      this.helpOn[h] = false;
      this.helpHeld[h] = 0;
    }

    // manual switch: Through (the PRD's "switch player" button) pressed while the other team holds the ball
    if (hin.through && !this.prevThrough[h] && theirs && this.defMeaning.through[h]) {
      const to = this.bestPlaced(m, h, owner.x, owner.y, cur);
      if (to >= 0) {
        this.setControl(m, h, to, 'manual');
        this.lastManual[h] = m.steps;
      }
      return;
    }

    if (this.busy(pCur)) return;

    // attacking: control goes to the teammate who holds the ball
    if (owner !== null && owner.team === team) {
      const o = ball.owner;
      if (o !== cur && o % STARTERS !== 0 && !this.heldByOther(h, o) && !this.busy(owner)) this.setControl(m, h, o, 'receive');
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
    if (!contest || m.steps - (this.lastSwitch[h] as number) < CONTROL.cooldownSteps || m.steps - (this.lastManual[h] as number) < CONTROL.manualLockSteps) return;
    const best = this.bestPlaced(m, h, tx, ty, -1);
    if (best < 0 || best === cur) return;
    const dBest = Math.hypot((w.players[best] as Player).x - tx, (w.players[best] as Player).y - ty);
    const dCur = Math.hypot(pCur.x - tx, pCur.y - ty);
    if (dCur - dBest > CONTROL.switchMargin) this.setControl(m, h, best, 'defend');
  }

  /** The outfield teammate (not `except`, not held by the other human, not mid-kick) nearest the point, or -1. Ties go to the lower index. */
  private bestPlaced(m: Match, h: number, x: number, y: number, except: number): number {
    const base = (this.seats[h] as HumanSeat).team * STARTERS;
    let best = -1;
    let bestD = Infinity;
    for (let slot = 1; slot < STARTERS; slot++) {
      const i = base + slot;
      if (i === except || this.heldByOther(h, i)) continue;
      const p = m.world.players[i] as Player;
      if (!p.active || this.busy(p)) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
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
    out.slide = false;
    if (this.defending[h]) this.defend(m, h, hin, out, p);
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
      const a = assistKick(m, idx, kind, out.x, out.y, powerOfHold(thrown ? 'pass' : kind, p.hold[kind]), this.rng, thrown, shown);
      const len = Math.min(1, Math.max(CONTROL.releaseStick, Math.hypot(out.x, out.y)));
      out.x = a.dx * len;
      out.y = a.dy * len;
      w.assistPlayer = idx;
      w.assistPower = a.power;
      this.assisted++;
      if (a.receiver >= 0) {
        this.assistedToMate++;
        if (m.brains) m.brains.teams[p.team as 0 | 1].pass = { from: idx, to: a.receiver, x: a.ax, y: a.ay, until: m.steps + passLifeSteps(kind, a.eta) };
      }
      break;
    }
    return out;
  }

  private passUsed(h: number): boolean {
    return this.spent.through[h] as boolean;
  }

  /**
   * The defending buttons for the controlled player while the other team holds the ball. Shoot: a fresh press is a slide along the
   * stick (or the way he faces, which the world reads). Pass: Press, held: steer to where a computer presser would stand (a stand-off
   * from the carrier on the goal side, a little ahead of where he is going), with the stick adding its own direction; and within
   * reach, with the chance good, make the standing tackle, as a computer defender does (the world's rules, not a stronger one).
   */
  private defend(m: Match, h: number, hin: SimInput, out: SimInput, me: Player): void {
    const w = m.world;
    const owner = w.players[w.ball.owner] as Player;
    if (hin.shoot && !this.prevShoot[h] && this.defMeaning.shoot[h]) out.slide = true;
    if (!hin.pass || !this.defMeaning.pass[h]) return;
    const team = (this.seats[h] as HumanSeat).team;
    const dir = m.attackDir[team] as number;
    let gx = -(SIM.pitch.length / 2) * dir - owner.x;
    let gy = -owner.y;
    const gd = Math.hypot(gx, gy) || 1;
    gx /= gd;
    gy /= gd;
    const tx = owner.x + Math.cos(owner.heading) * owner.speed * AI.press.lookAhead + gx * AI.press.standOff;
    const ty = owner.y + Math.sin(owner.heading) * owner.speed * AI.press.lookAhead + gy * AI.press.standOff;
    const dx = tx - me.x;
    const dy = ty - me.y;
    const d = Math.hypot(dx, dy);
    let vx = d > 1e-6 ? dx / d : 0;
    let vy = d > 1e-6 ? dy / d : 0;
    const stickMag = Math.hypot(hin.x, hin.y);
    const stickOn = stickMag > SIM.player.stickDeadzone;
    if (stickOn) {
      vx += hin.x * CONTROL.pressStick;
      vy += hin.y * CONTROL.pressStick;
    }
    const vl = Math.hypot(vx, vy);
    if (d < CONTROL.pressArrive && !stickOn) {
      out.x = 0;
      out.y = 0;
      out.sprint = 0;
    } else if (vl > 1e-6) {
      const mag = d > 2.5 ? 1 : 0.7;
      out.x = (vx / vl) * mag;
      out.y = (vy / vl) * mag;
      out.sprint = d > CONTROL.pressSprintFrom ? Math.max(hin.sprint, 1) : hin.sprint;
    }
    // the standing tackle, when he has got there and the chance is good
    const ball = w.ball;
    const fromOwner = Math.abs(wrapPi(Math.atan2(me.y - owner.y, me.x - owner.x) - owner.heading));
    if (
      m.steps >= (this.pokeAt[h] as number) &&
      Math.hypot(ball.x - me.x, ball.y - me.y) <= AI.defend.reach &&
      me.tackleLock <= 0 &&
      ball.protect <= 0 &&
      fromOwner <= SIM.possession.tackleArc - 0.1 &&
      tackleChanceGood(m, me, owner)
    ) {
      out.shoot = true;
      this.pokeAt[h] = m.steps + CONTROL.pokeCooldownSteps;
    }
  }

  /** The controlled players, for the snapshot. */
  snapshot(): number[] {
    return this.ctrl.slice();
  }
}
