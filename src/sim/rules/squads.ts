/**
 * Who is on the pitch (Milestone 4, steps 5 and 6): the two squads of a match, the men sent off, the substitutions, and the walk off and on
 * that goes with both. The match (src/sim/match.ts) owns one of these and asks it at each stoppage; it holds no clock and draws random numbers
 * only from its own generator, made from the match's seed, so the match's own sequence is not touched.
 *
 * The world keeps its 22 bodies, one per place in the formation (index = team * 11 + slot, slot 0 the goalkeeper). A man is a body plus a
 * "persona": his ratings, height and strong foot, and his place in the team file. A substitution gives the body of the man who goes off the
 * persona of the man who comes on; a sending-off switches the body off for good (`World.setActive`). When the keeper is sent off, an outfield
 * man's persona moves into the keeper's body and that outfield body is switched off, so slot 0 is always the goalkeeper.
 *
 * The walk: a man who leaves (sent off, or replaced) is steered to the nearest point of the boundary by the same stick input a person's phone
 * sends, while the match is stopped (state 'stoppage'); when he is out, a replaced man's body becomes the substitute, standing at the halfway
 * line just outside the touchline. Nobody is moved by the laws of physics' back: only the substitute's arrival is a placement, and it happens
 * off the pitch.
 */
import { STARTERS, type Position, type TeamPlayer } from '../../data/team';
import { blankInput, setMove } from '../ai/steer';
import { SIM } from '../config';
import type { Match } from '../match';
import { Rng } from '../rng';
import type { SimInput } from '../world';
import { LEAVE, benchSpot, exitPoint, isOff, keeperSuccessor, sideOf, type Point } from './discipline';
import { ADDED, AddedTime } from './stoppage';
import { SUBS, SubsBook, chooseComputerSubs, type BenchView, type MadeChange, type PitchView, type QueuedChange, type RefusedBecause, type SubView } from './subs';

/** A man on his way off the pitch. */
export interface Departure {
  index: number;
  team: 0 | 1;
  slot: number;
  kind: 'off' | 'sub';
  startStep: number;
  exit: Point;
  /** The team-file index of the man who comes on in his place (a substitution), -1 for a sending-off. */
  bench: number;
}

/** A man sent off: who, when and why. */
export interface Dismissal {
  team: 0 | 1;
  /** The team-file index of the man, and the slot he played in. */
  roster: number;
  slot: number;
  step: number;
  half: 1 | 2;
  secondYellow: boolean;
}

/** One man for the pause menu: on the pitch or on the bench. */
export interface MenuPlayer {
  /** The slot (0 to 10) on the pitch, -1 on the bench; the team-file index (0 to 17). */
  slot: number;
  roster: number;
  number: number;
  name: string;
  position: Position;
  /** His stamina bar now (0 to 1), and the average of it over the last minute and more (the computer's fatigue measure). */
  stamina: number;
  fatigue: number;
  ratings: TeamPlayer['ratings'];
  /** A request is waiting that takes him off (pitch) or brings him on (bench). */
  queued: boolean;
  /** He cannot come on (he has been on, or was sent off): bench only. */
  unavailable: boolean;
}

export interface MenuView {
  team: 0 | 1;
  onPitch: MenuPlayer[];
  bench: MenuPlayer[];
  changesMade: number;
  changesLeft: number;
  windowsUsed: number;
  windowsLeft: number;
  queued: number;
}

const BENCH_FIRST = STARTERS;

/** A man walking off steers round a body within `ahead` m in front of him and less than `width` m to the side of his line, turning by `turn` times the closeness. */
const AVOID = { ahead: 2.5, width: 1.1, turn: 1.6, tie: 0.05 } as const;

export class Squads {
  /** Who plays in each slot: the team-file index (0 to 17), or -1 when the slot is empty (a man sent off). */
  readonly roster: [number[], number[]] = [[], []];
  readonly book = new SubsBook();
  readonly added = new AddedTime();
  /** Men on their way off now. */
  readonly departures: Departure[] = [];
  /** Every man sent off, in order. */
  readonly dismissals: Dismissal[] = [];
  /** The team-file indices (0 to 17) of the men sent off and of the bench men who have come on, per team. */
  readonly sentOffRoster: [boolean[], boolean[]] = [[], []];
  readonly cameOn: [boolean[], boolean[]] = [[], []];
  /** The average of each body's stamina bar over the last `SUBS.fatigueSeconds`. */
  readonly fatigue: number[] = [];
  private readonly pendingOff: Array<{ index: number; second: boolean }> = [];
  private readonly rng: Rng;
  private readonly scratch: SimInput[] = [];

  constructor(
    private readonly m: Match,
    seed: number,
  ) {
    this.rng = new Rng(((seed ^ 0x2545f491) >>> 0) || 1);
    for (let t = 0; t < 2; t++) {
      for (let s = 0; s < STARTERS; s++) this.roster[t]?.push(s);
      for (let r = 0; r < m.teams[t]!.players.length; r++) {
        this.sentOffRoster[t]?.push(false);
        this.cameOn[t]?.push(r < BENCH_FIRST);
      }
    }
    for (let i = 0; i < 2 * STARTERS; i++) {
      this.fatigue.push(1);
      this.scratch.push(blankInput());
    }
  }

  // ------------------------------------------------------------------ who is who

  /** The team-file index of the man in this body, or -1. */
  rosterOf(index: number): number {
    return this.roster[index < STARTERS ? 0 : 1]?.[index % STARTERS] ?? -1;
  }

  /** The man in this body, from the team file (null when the slot is empty). */
  playerOf(index: number): TeamPlayer | null {
    const r = this.rosterOf(index);
    return r < 0 ? null : (this.m.teams[index < STARTERS ? 0 : 1].players[r] ?? null);
  }

  /** Does a person play this team? (The computer changes only the teams nobody plays.) */
  isHuman(team: number): boolean {
    return this.m.control?.seats.some((s) => s.team === team) ?? false;
  }

  /** Bodies of this team on the pitch now (a man leaving still counts until he is out). */
  presentSlots(team: number): boolean[] {
    const out: boolean[] = [];
    for (let s = 0; s < STARTERS; s++) out.push((this.m.world.players[team * STARTERS + s] as { active: boolean }).active);
    return out;
  }

  /** Men sent off so far by this team. */
  sentOffCount(team: number): number {
    return this.dismissals.filter((d) => d.team === team).length;
  }

  private departing(index: number): boolean {
    return this.departures.some((d) => d.index === index);
  }

  // ------------------------------------------------------------------ fatigue

  /** Called every step; a measure every half second: the average stamina bar of each body on the pitch (a running average, `SUBS.fatigueSeconds` long). */
  tick(): void {
    if (this.m.steps % 30 !== 0) return;
    const a = 30 * SIM.dt / SUBS.fatigueSeconds;
    for (let i = 0; i < 2 * STARTERS; i++) {
      const p = this.m.world.players[i] as { active: boolean; stamina: number };
      if (p.active) this.fatigue[i] = (this.fatigue[i] as number) + (p.stamina - (this.fatigue[i] as number)) * a;
    }
  }

  // ------------------------------------------------------------------ sending off

  /** A red card has been shown to the man in this body (a second yellow counts): he leaves at the next stoppage. */
  noteRed(index: number, secondYellow: boolean): void {
    if (this.pendingOff.some((p) => p.index === index) || this.departing(index)) return;
    this.pendingOff.push({ index, second: secondYellow });
  }

  // ------------------------------------------------------------------ substitutions: requests

  /**
   * A person (or a test) asks for a change: the man in `slot` of `team` comes off and the bench man `bench` (a team-file index, 11 to 17)
   * comes on, at the next stoppage that is allowed. Refused with a reason when the limits say no (see `SubsBook.check`).
   */
  request(team: 0 | 1, slot: number, bench: number): { ok: true } | { ok: false; reason: RefusedBecause } {
    const reason = this.book.check(team, this.m.half, { slot, bench }, this.factsOf(team, slot, bench));
    if (reason) return { ok: false, reason };
    this.book.push(team, { slot, bench });
    return { ok: true };
  }

  /** Takes back a waiting request for this slot. */
  cancel(team: 0 | 1, slot: number): boolean {
    return this.book.cancel(team, slot);
  }

  private factsOf(team: 0 | 1, slot: number, bench: number): { onPitch: boolean; onBench: boolean; goalkeeper: boolean } {
    const index = team * STARTERS + slot;
    const onPitch = slot >= 0 && slot < STARTERS && (this.m.world.players[index] as { active: boolean }).active && !this.departing(index) && !this.pendingOff.some((p) => p.index === index);
    const benchPlayer = this.m.teams[team].players[bench];
    const onBench = bench >= BENCH_FIRST && benchPlayer !== undefined && !this.cameOn[team]?.[bench] && !this.sentOffRoster[team]?.[bench];
    // the keeper is replaced by the bench keeper only, an outfield man by an outfield man only
    const goalkeeper = onBench && ((slot === 0) !== (benchPlayer?.position === 'GK'));
    return { onPitch, onBench, goalkeeper };
  }

  // ------------------------------------------------------------------ the stoppage

  private minute(): number {
    return this.m.matchSeconds / 60;
  }

  /** The computer's wishes for a team nobody plays: what it wants changed at this stoppage goes into the queue (within the limits). */
  private queueComputer(team: 0 | 1, halfTime: boolean): void {
    const pitch: PitchView[] = [];
    for (let s = 0; s < STARTERS; s++) {
      const index = team * STARTERS + s;
      const p = this.m.world.players[index] as { active: boolean };
      const pl = this.playerOf(index);
      if (!p.active || !pl || this.departing(index) || this.book.queue[team].some((q) => q.slot === s)) continue;
      pitch.push({ slot: s, position: pl.position, fatigue: this.fatigue[index] as number });
    }
    const bench: BenchView[] = [];
    const players = this.m.teams[team].players;
    for (let r = BENCH_FIRST; r < players.length; r++) {
      if (this.cameOn[team]?.[r] || this.sentOffRoster[team]?.[r] || this.book.queue[team].some((q) => q.bench === r)) continue;
      bench.push({ bench: r, position: (players[r] as TeamPlayer).position });
    }
    const view: SubView = {
      minute: this.minute(),
      halfTime,
      changesLeft: this.book.changesLeft(team) - this.book.queue[team].length,
      windowsLeft: this.book.windowsLeft(team),
      lastWindow: this.book.lastWindow[team],
      goalDiff: (this.m.score[team] as number) - (this.m.score[team === 0 ? 1 : 0] as number),
      pitch,
      bench,
    };
    for (const c of chooseComputerSubs(view, this.rng)) this.request(team, c.slot, c.bench);
  }

  /**
   * A stoppage has begun (or half-time has): the men sent off and the changes that are due start to leave. Returns true when somebody is walking
   * off, so the match waits (state 'stoppage') until they have gone before it sets up the restart. At half-time everything is done at once.
   */
  begin(halfTime: boolean): boolean {
    const w = this.m.world;
    if (this.m.computerSubs) for (const t of [0, 1] as const) if (!this.isHuman(t)) this.queueComputer(t, halfTime);

    for (const off of this.pendingOff.splice(0)) {
      const p = w.players[off.index] as { active: boolean; x: number; y: number };
      if (!p.active || this.departing(off.index)) continue;
      const t = (off.index < STARTERS ? 0 : 1) as 0 | 1;
      this.dismissals.push({ team: t, roster: this.rosterOf(off.index), slot: off.index % STARTERS, step: this.m.steps, half: this.m.half, secondYellow: off.second });
      this.sentOffRoster[t]![this.rosterOf(off.index)] = true;
      this.departures.push({ index: off.index, team: t, slot: off.index % STARTERS, kind: 'off', startStep: this.m.steps, exit: exitPoint(p.x, p.y), bench: -1 });
    }

    for (const t of [0, 1] as const) {
      const done: MadeChange[] = [];
      for (const c of this.book.due(t, halfTime)) {
        const index = t * STARTERS + c.slot;
        const facts = this.factsOf(t, c.slot, c.bench);
        if (!facts.onPitch || !facts.onBench || facts.goalkeeper) {
          this.book.cancel(t, c.slot); // the man has been sent off or the like since it was asked for
          continue;
        }
        const p = w.players[index] as { x: number; y: number };
        this.departures.push({ index, team: t, slot: c.slot, kind: 'sub', startStep: this.m.steps, exit: exitPoint(p.x, p.y), bench: c.bench });
        done.push({ ...c, team: t, step: this.m.steps, half: this.m.half, off: this.rosterOf(index), halfTime });
      }
      this.book.record(t, done, halfTime, this.minute());
      if (done.length > 0 && !halfTime) this.added.add(this.m.half, ADDED.subWindow + done.length * ADDED.subChange);
      // a second-half request that can never be made (no window left) is dropped
      if (this.m.half === 2 && this.book.windows[t] >= SUBS.maxWindows) this.book.clearQueue(t);
    }
    if (halfTime) {
      this.finishNow();
      return false;
    }
    return this.departures.length > 0;
  }

  /**
   * The stick inputs of the men who are leaving, written into `plan` (a list of 22). The others are left as they are. While play is stopped
   * nobody else moves, so a man standing on the way to the exit (the man just fouled, the keeper in front of the goal line) would only be
   * pushed along by the walker: he steers round him instead (`AVOID`), still with the stick.
   */
  inputs(plan: Array<SimInput | null | undefined>): void {
    const ps = this.m.world.players;
    for (const d of this.departures) {
      const p = ps[d.index] as { x: number; y: number };
      const out = this.scratch[d.index] as SimInput;
      out.pass = out.shoot = out.through = out.long = false;
      out.slide = false;
      const dx = d.exit.x - p.x;
      const dy = d.exit.y - p.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 1e-6) {
        setMove(out, 0, 0, 0);
        plan[d.index] = out;
        continue;
      }
      const ux = dx / dist;
      const uy = dy / dist;
      // a body ahead and near the line: a push to the side away from him, stronger the nearer he is (one dead ahead, within `tie`: to the walker's right, so float noise cannot swing him from side to side)
      let side = 0;
      for (let j = 0; j < ps.length; j++) {
        const q = ps[j] as { x: number; y: number; active: boolean };
        if (j === d.index || !q.active) continue;
        const rx = q.x - p.x;
        const ry = q.y - p.y;
        const along = rx * ux + ry * uy;
        if (along <= 0 || along > AVOID.ahead || along > dist) continue;
        const across = ry * ux - rx * uy; // > 0: he is to the walker's left
        if (Math.abs(across) >= AVOID.width) continue;
        side += (across < -AVOID.tie ? -1 : 1) * (1 - along / AVOID.ahead); // > 0: to his right
      }
      // the right of (ux, uy) is (uy, -ux)
      const sx = ux + AVOID.turn * side * uy;
      const sy = uy - AVOID.turn * side * ux;
      const sl = Math.hypot(sx, sy);
      setMove(out, sx / sl, sy / sl, SIM.player.jogSpeed);
      plan[d.index] = out;
    }
  }

  /** After a world step: the men who are out of the pitch (or have taken more than ten seconds) are gone, and the substitutes come on. */
  afterStep(): void {
    for (let k = this.departures.length - 1; k >= 0; k--) {
      const d = this.departures[k] as Departure;
      const p = this.m.world.players[d.index] as { x: number; y: number };
      if (isOff(p.x, p.y) || this.m.steps - d.startStep > Math.round(LEAVE.maxSeconds / SIM.dt)) {
        this.departures.splice(k, 1);
        this.complete(d);
      }
    }
  }

  /** Everybody still walking is out at once (half-time, or the end of the match). */
  finishNow(): void {
    while (this.departures.length > 0) this.complete(this.departures.shift() as Departure);
  }

  private complete(d: Departure): void {
    const w = this.m.world;
    const i = d.index;
    const brain = this.m.brains?.teams[d.team];
    if (d.kind === 'off') {
      this.roster[d.team]![d.slot] = -1;
      this.switchOff(i);
      if (d.slot === 0) this.promoteKeeper(d.team);
    } else {
      const pl = this.m.teams[d.team].players[d.bench] as TeamPlayer;
      const p = w.players[i] as (typeof w.players)[number];
      this.roster[d.team]![d.slot] = d.bench;
      this.cameOn[d.team]![d.bench] = true;
      p.ratings = pl.ratings;
      p.height = pl.height;
      p.strongFoot = pl.strongFoot;
      p.stamina = 1;
      p.exhausted = false;
      const side = sideOf(d.exit, p.y);
      const spot = benchSpot(side);
      w.placePlayer(i, spot.x, spot.y, side > 0 ? -Math.PI / 2 : Math.PI / 2);
      this.fatigue[i] = 1;
      this.m.yellowCards[i] = 0;
      this.m.redCards[i] = false;
      brain?.resetSlot(d.slot);
      if (d.slot === 0) w.setKeeper(0 + d.team * STARTERS, (-(this.m.attackDir[d.team] as number)) as -1 | 1, this.m.nextKeeperSeed());
    }
    brain?.sync(w);
    this.m.control?.refocus(this.m);
  }

  /** A body leaves the match for good: inactive, and parked far outside the pitch so nothing that measures distances can see him. */
  private switchOff(index: number): void {
    const w = this.m.world;
    w.setActive(index, false);
    const p = w.players[index] as { x: number; y: number; speed: number };
    p.x = 0;
    p.y = 200;
    p.speed = 0;
  }

  /** The keeper has been sent off: the outfield man with the best goalkeeping rating goes in goal, in the keeper's body. */
  private promoteKeeper(team: 0 | 1): void {
    const w = this.m.world;
    const present = this.presentSlots(team);
    const k = keeperSuccessor(present, (s) => this.playerOf(team * STARTERS + s)?.ratings.goalkeeping ?? 0);
    if (k < 0) return;
    const to = team * STARTERS;
    const from = to + k;
    const pf = w.players[from] as (typeof w.players)[number];
    const pt = w.players[to] as (typeof w.players)[number];
    this.roster[team]![0] = this.roster[team]![k] as number;
    this.roster[team]![k] = -1;
    pt.ratings = pf.ratings;
    pt.height = pf.height;
    pt.strongFoot = pf.strongFoot;
    pt.stamina = pf.stamina;
    pt.exhausted = pf.exhausted;
    this.switchOff(to); // (his body is already off after the sending-off; this keeps it clean)
    w.placePlayer(to, pf.x, pf.y, pf.heading);
    w.setActive(to, true);
    this.switchOff(from);
    w.setKeeper(to, (-(this.m.attackDir[team] as number)) as -1 | 1, this.m.nextKeeperSeed());
    this.m.yellowCards[to] = this.m.yellowCards[from] as number;
    this.m.yellowCards[from] = 0;
    this.m.redCards[to] = false;
    this.fatigue[to] = this.fatigue[from] as number;
    const brain = this.m.brains?.teams[team];
    brain?.resetSlot(0);
    brain?.resetSlot(k);
  }

  // ------------------------------------------------------------------ for the menu

  /** What a person choosing a change needs to see: the eleven on the pitch and the bench, and where the limits stand. */
  view(team: 0 | 1): MenuView {
    const players = this.m.teams[team].players;
    const queue = this.book.queue[team];
    const mk = (roster: number, slot: number): MenuPlayer => {
      const pl = players[roster] as TeamPlayer;
      const index = team * STARTERS + (slot < 0 ? 0 : slot);
      const onBench = slot < 0;
      return {
        slot,
        roster,
        number: pl.number,
        name: pl.name,
        position: pl.position,
        stamina: onBench ? 1 : (this.m.world.players[index] as { stamina: number }).stamina,
        fatigue: onBench ? 1 : (this.fatigue[index] as number),
        ratings: pl.ratings,
        queued: onBench ? queue.some((q) => q.bench === roster) : queue.some((q) => q.slot === slot),
        unavailable: onBench && (this.cameOn[team]?.[roster] === true || this.sentOffRoster[team]?.[roster] === true),
      };
    };
    const onPitch: MenuPlayer[] = [];
    for (let s = 0; s < STARTERS; s++) {
      const r = this.roster[team]![s] as number;
      if (r >= 0 && (this.m.world.players[team * STARTERS + s] as { active: boolean }).active) onPitch.push(mk(r, s));
    }
    const bench: MenuPlayer[] = [];
    for (let r = BENCH_FIRST; r < players.length; r++) bench.push(mk(r, -1));
    return {
      team,
      onPitch,
      bench,
      changesMade: this.book.changes[team],
      changesLeft: this.book.changesLeft(team),
      windowsUsed: this.book.windows[team],
      windowsLeft: this.book.windowsLeft(team),
      queued: queue.length,
    };
  }
}

export type { QueuedChange };
