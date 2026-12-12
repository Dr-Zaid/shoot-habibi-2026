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
 *  - Manual: a press of Pass (or Through: the PRD's "switch player" button) while the other team holds the ball (they mean nothing then) switches to the best placed
 *    teammate other than the one he has (the one he has is usually the best placed already). The press is used up: the button
 *    does nothing until he lets it go. For `manualLockSteps` after it the automatic defending switch is off.
 *  - At every kick-off and restart: the outfield player nearest the ball.
 * Pure and deterministic: its only random numbers are its own generator's (seeded from the match's seed, so the match's
 * own sequence is untouched).
 */
import { STARTERS } from '../data/team';
import { assistKick, passLifeSteps, powerOfHold } from './ai/assist';
import { rollDistance } from './ai/kickmath';
import type { Match } from './match';
import { Rng } from './rng';
import { NO_INPUT, type KickKind, type Player, type SimInput } from './world';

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
  private readonly lastSwitch: number[] = [];
  private readonly lastManual: number[] = [];
  private readonly prevPass: boolean[] = [];
  private readonly prevThrough: boolean[] = [];
  private readonly passUsed: boolean[] = [];
  private readonly rng: Rng;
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
      this.prevPass.push(false);
      this.prevThrough.push(false);
      this.passUsed.push(false);
      this.given.push({ ...NO_INPUT });
    }
    for (let i = 0; i < 2 * STARTERS; i++) this.merged.push(null);
  }

  /** Which human controls this player, or -1. */
  humanOf(index: number): number {
    return this.ctrl.indexOf(index);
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
        const d = Math.hypot(p.x - b.x, p.y - b.y);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      this.setControl(m, h, best, 'restart');
    }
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
      this.updateControl(m, h, hin);
      this.merged[this.ctrl[h] as number] = this.build(m, h, hin);
      this.prevPass[h] = hin.pass;
      this.prevThrough[h] = hin.through;
    }
    return this.merged;
  }

  // ------------------------------------------------------------------ who is controlled

  private updateControl(m: Match, h: number, hin: SimInput): void {
    const w = m.world;
    const ball = w.ball;
    const team = (this.seats[h] as HumanSeat).team;
    const cur = this.ctrl[h] as number;
    const pCur = w.players[cur] as Player;
    const owner = ball.owner >= 0 ? (w.players[ball.owner] as Player) : null;
    const theirs = owner !== null && owner.team !== team;

    if (!hin.pass && !hin.through) this.passUsed[h] = false;

    // manual switch: Pass (or Through, the PRD's "switch player" button) pressed while the other team holds the ball
    if (((hin.pass && !this.prevPass[h]) || (hin.through && !this.prevThrough[h])) && theirs) {
      const to = this.bestPlaced(m, h, owner.x, owner.y, cur);
      if (to >= 0) {
        this.setControl(m, h, to, 'manual');
        this.lastManual[h] = m.steps;
      }
      this.passUsed[h] = true; // the press is spent whether or not there was anybody to switch to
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
        const d = rollDistance(sp, CONTROL.lookAhead);
        tx += (ball.vx / sp) * d;
        ty += (ball.vy / sp) * d;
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
    out.pass = hin.pass && !this.passUsed[h];
    out.shoot = hin.shoot;
    out.through = hin.through && !this.passUsed[h];
    out.long = hin.long;
    out.sprint = hin.sprint;
    out.close = hin.close;

    // a kick button let go on this step, with the ball his to kick: the assist chooses its direction and power
    for (const kind of KICKS) {
      if (!this.assist || !p.prev[kind] || out[kind] || !w.canKick(idx, kind)) continue;
      const a = assistKick(m, idx, kind, out.x, out.y, powerOfHold(kind, p.hold[kind]), this.rng);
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

  /** The controlled players, for the snapshot. */
  snapshot(): number[] {
    return this.ctrl.slice();
  }
}
