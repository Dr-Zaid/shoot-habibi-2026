/**
 * Knockout matches (Cup mode): extra time and kicks from the penalty mark, by the Laws of the Game. Opt-in: `new Match(home, away,
 * { knockout: true })` builds a `Knockout`; a match built without it never makes one and is unchanged step for step. Pure and
 * deterministic: no three.js, no browser APIs, no wall clock, and its own seeded generator (made from the match's seed), so it draws
 * nothing from the match's own sequence: a knockout match is the same match as an ordinary one up to 90:00.
 *
 * Extra time (Law 7): level after 90 minutes, two halves of extra time follow, each a third of a half (real football's 15 of 45), with a
 * kick-off by the team that wins a new toss, the sides changing ends before each. The match clock reads 90:00 to 120:00. The game adds no
 * added time to extra time (the "+N" is for the two halves only). A penalty given late in a half of extra time is still completed (Law 7).
 *
 * Kicks from the penalty mark (Law 10): level after extra time, a coin chooses the goal and another who kicks first. Each team takes five
 * kicks, alternately; the kicks stop as soon as one team has scored more than the other could reach with all its kicks left. Level after
 * five each, they go on in pairs (sudden death) until one team scores and the other misses. Only the men on the pitch at the end may kick;
 * a team with more of them leaves its extra men out, so the two have the same number; nobody takes a second kick before every eligible
 * team-mate has taken one. The goalkeeper is the last of his team's order. The other players wait in the centre circle, the kicking
 * team's goalkeeper outside the penalty area. Goals in the shoot-out are not goals of the match: `Match.score` keeps the score after
 * extra time, and the shoot-out has its own (`Shootout.tally`).
 *
 * Every kick is a real penalty of the match (`Match.awardPenalty`): a person aims it with the phone's tilt or the stick and a person in goal
 * dives with a tilt, as in a match; a computer taker plans his shot and a computer keeper reads it, through `SimInput` like every
 * computer player. A kick is over when the ball is in the net, out of play, held, at rest, or `KNOCKOUT.kickSeconds` after the strike;
 * while it is on, nobody else moves, so nothing comes of a rebound. A kick that is never taken (a person who never shoots before the
 * set-up gives up) is a miss.
 */
import { STARTERS } from '../../data/team';
import { SIM } from '../config';
import { Rng } from '../rng';
import { NO_INPUT, type SimInput } from '../world';
import { penaltyMark } from './freekick';
import type { SetPiece } from './restarts';
import type { Match } from '../match';

export const KNOCKOUT = {
  /** A half of extra time is this share of a half (15 of 45 minutes). */
  extraShare: 1 / 3,
  /** Kicks each in the first round of the shoot-out. */
  kicks: 5,
  /** How long a kick may run after the strike before it is over (s): long enough for a parry to roll in. */
  kickSeconds: 3.5,
  /** The ball counts as at rest below this speed (m/s), once the kick is this old (s). */
  restSpeed: 0.35,
  restAfter: 0.6,
  /** The pause after each kick, before the next taker is set up (s): long enough to see what happened. */
  pauseSeconds: 1.8,
  /** The shoot-out's start: everybody walks to the centre circle (s) before the first kick. */
  startSeconds: 1.0,
  /** How far behind the mark the taker is put down (m): a short walk to the ball. */
  takerBack: 2.6,
} as const;

const L = SIM.pitch.length;

/** The shoot-out's score, by the Laws: who kicks next, and whether it is decided. Pure bookkeeping (it moves nobody), tested on its own. */
export class ShootoutTally {
  /** Every kick so far, in order. */
  readonly kicks: { team: 0 | 1; scored: boolean }[] = [];
  readonly taken: [number, number] = [0, 0];
  readonly scored: [number, number] = [0, 0];
  /** The team that has won the shoot-out, or -1 while it goes on. */
  winner: -1 | 0 | 1 = -1;

  constructor(
    /** The team that kicks first. */
    readonly first: 0 | 1,
    /** Kicks each before sudden death (5). */
    readonly rounds: number = KNOCKOUT.kicks,
  ) {}

  /** The team whose kick is next: the two alternate, `first` first. */
  get next(): 0 | 1 {
    return (this.kicks.length % 2 === 0 ? this.first : 1 - this.first) as 0 | 1;
  }

  /** True while the five each are being taken; false in sudden death. */
  get inFirstRound(): boolean {
    return this.taken[0] + this.taken[1] < 2 * this.rounds;
  }

  /** Records the next kick (the team whose turn it is). Does nothing once the shoot-out is decided. */
  record(scored: boolean): void {
    if (this.winner >= 0) return;
    const team = this.next;
    this.kicks.push({ team, scored });
    this.taken[team]++;
    if (scored) this.scored[team]++;
    this.winner = this.decide();
  }

  private decide(): -1 | 0 | 1 {
    const [a, b] = this.scored;
    const [ta, tb] = this.taken;
    const n = this.rounds;
    if (ta + tb < 2 * n) {
      // the first five each: decided as soon as one side cannot be caught with the kicks the other has left
      if (a > b + (n - tb)) return 0;
      if (b > a + (n - ta)) return 1;
      return -1;
    }
    // level after five each, or sudden death: decided after a pair of kicks with different results
    if (ta === tb && a !== b) return a > b ? 0 : 1;
    return -1;
  }
}

/** One kick of the shoot-out as it was taken: the team, the player index of the taker, and whether he scored. */
export interface ShootoutKick {
  team: 0 | 1;
  taker: number;
  scored: boolean;
  /** The match step the kick was decided on. */
  step: number;
}

/**
 * The shoot-out of a match: the goal, the orders of takers, the tally, and the kick being taken. `phase`: 'start' (everybody is put in
 * the centre circle), 'setup' (the penalty is being set up: the taker walks to the ball, aims, strikes), 'flight' (the ball is on its way),
 * 'pause' (the kick is decided; the next one is set up after a moment), 'over' (decided, and the last pause is over).
 */
export class Shootout {
  readonly tally: ShootoutTally;
  /** The goal every kick is taken at: the end at x = end * L / 2. */
  readonly end: -1 | 1;
  /** The order of takers of each team (player indices); the keeper last. Both the same length. */
  readonly order: [number[], number[]];
  readonly kicks: ShootoutKick[] = [];
  phase: 'start' | 'setup' | 'flight' | 'pause' | 'over' = 'start';
  /** The kick being taken: its team and taker (-1 before the first). */
  team: 0 | 1;
  taker = -1;
  /** The keeper facing it. */
  keeper = -1;
  /** The match step on which the players were last put in their places (the drawing jumps rather than glides on that step). */
  placedStep = -1;
  private sp: SetPiece | null = null;
  private kickStep = 0;
  private wait = 0;
  private readonly still: SimInput[] = [];
  private readonly moves: Array<SimInput | null | undefined> = [];

  constructor(m: Match, rng: Rng) {
    this.end = rng.int(2) === 0 ? -1 : 1;
    this.tally = new ShootoutTally(rng.int(2) as 0 | 1);
    this.team = this.tally.next;
    this.order = takerOrders(m);
    for (let i = 0; i < 2 * STARTERS; i++) {
      this.still.push({ ...NO_INPUT });
      this.moves.push(null);
    }
    this.wait = Math.max(1, Math.round(KNOCKOUT.startSeconds / SIM.dt));
    this.toCircle(m);
  }

  /** The score of the shoot-out. */
  get score(): readonly [number, number] {
    return this.tally.scored;
  }

  get winner(): -1 | 0 | 1 {
    return this.tally.winner;
  }

  /** Where player `i` waits during the shoot-out: the two teams side by side in the centre circle, the kicking side's keeper outside the area. */
  private spotOf(m: Match, i: number, kickingTeam: 0 | 1): { x: number; y: number } {
    const team = m.teamOf(i);
    const slot = i % STARTERS;
    if (slot === 0 && team === kickingTeam) return { x: this.end * (L / 2 - SIM.keeper.areaDepth - 3), y: (team === 0 ? -1 : 1) * (SIM.keeper.areaHalfWidth + 2) };
    if (slot === 0) return { x: this.end * 4.5, y: (team === 0 ? -1 : 1) * 7.2 };
    // ten men of each side in two short rows inside the circle, each side on its own half of it
    const k = slot - 1;
    return { x: this.end * (1.2 + (k % 2) * 1.6), y: (team === 0 ? -1 : 1) * (0.9 + Math.floor(k / 2) * 1.25) };
  }

  /** Everybody to his place in the circle (the start, and the men of the last kick going back). */
  private toCircle(m: Match): void {
    const w = m.world;
    const heading = this.end > 0 ? 0 : Math.PI;
    for (let i = 0; i < 2 * STARTERS; i++) {
      const p = w.players[i];
      if (!p || !p.active) continue;
      const s = this.spotOf(m, i, this.tally.next);
      w.placePlayer(i, s.x, s.y, heading);
    }
    w.placeBall(penaltyMark(this.end).x, 0);
    this.placedStep = m.steps;
  }

  /** The next taker of `team`: the next in its order, round again once all have kicked. */
  private nextTaker(team: 0 | 1): number {
    const list = this.order[team];
    return list[this.tally.taken[team] % list.length] as number;
  }

  /** Sets up the next kick: the ends and the keepers, the men in their places, and the penalty itself. */
  private beginKick(m: Match): void {
    const team = this.tally.next;
    const other = (1 - team) as 0 | 1;
    const w = m.world;
    // the kicking team attacks the shoot-out's goal; the other team's keeper defends it (his `side` is the goal he stands in)
    m.attackDir[team] = this.end;
    m.attackDir[other] = -this.end;
    w.setKeeper(other * STARTERS, this.end, m.nextKeeperSeed());
    w.setKeeper(team * STARTERS, (-this.end) as -1 | 1, m.nextKeeperSeed());
    this.toCircle(m);
    const taker = this.nextTaker(team);
    const mark = penaltyMark(this.end);
    const heading = this.end > 0 ? 0 : Math.PI;
    w.placePlayer(taker, mark.x - this.end * KNOCKOUT.takerBack, 0.4, heading);
    w.placePlayer(other * STARTERS, this.end * (L / 2 - 0.3), 0, heading + Math.PI);
    m.awardPenalty(team, taker);
    const sp = m.setPiece;
    if (!sp || sp.kind !== 'penalty') throw new Error('the shoot-out could not set up its penalty');
    // everybody else stays where he was put: the circle, and the keeper outside the area
    for (let i = 0; i < 2 * STARTERS; i++) {
      const p = w.players[i];
      if (!p || !p.active || i === sp.taker || i === sp.keeper) continue;
      sp.targets[i] = { x: p.x, y: p.y };
    }
    this.sp = sp;
    this.team = team;
    this.taker = sp.taker;
    this.keeper = sp.keeper;
    this.phase = 'setup';
    this.placedStep = m.steps;
  }

  /**
   * The inputs of a step of the shoot-out while the ball is live (the set-up runs as any penalty does): everybody stands still, except
   * the keeper facing a kick in flight (a person's input, or none for the computer's brain).
   */
  inputs(given: ReadonlyArray<SimInput | null | undefined>): ReadonlyArray<SimInput | null | undefined> {
    for (let i = 0; i < 2 * STARTERS; i++) {
      const s = this.still[i] as SimInput;
      s.x = s.y = 0;
      s.sprint = s.close = 0;
      s.pass = s.shoot = s.through = s.long = false;
      this.moves[i] = this.phase === 'flight' && i === this.keeper ? (given[i] ?? null) : s;
    }
    return this.moves;
  }

  /** After a step with the ball live. Returns true once the shoot-out is decided and its last pause is over: the match ends. */
  afterStep(m: Match): boolean {
    const w = m.world;
    const b = w.ball;
    if (this.phase === 'start' || this.phase === 'pause') {
      if (--this.wait > 0) return false;
      if (this.tally.winner >= 0) {
        this.phase = 'over';
        return true;
      }
      this.beginKick(m);
      return false;
    }
    if (this.phase === 'setup') {
      // the set-up is over: the penalty was struck, or it was never taken (a miss)
      const sp = this.sp as SetPiece;
      if (sp.outcome !== 'taken') return this.decide(m, false);
      this.phase = 'flight';
      this.kickStep = sp.takenStep;
    }
    const age = (m.steps - this.kickStep) * SIM.dt;
    if (w.lastEvents.goal > 0 || b.inNet !== 0) return this.decide(m, true);
    if (b.outTimer > 0) return this.decide(m, false);
    if (b.owner >= 0 && age > 0.1) return this.decide(m, false);
    if (age >= KNOCKOUT.restAfter && Math.hypot(b.vx, b.vy, b.vz) < KNOCKOUT.restSpeed && b.z < SIM.ball.radius * 3) return this.decide(m, false);
    if (age >= KNOCKOUT.kickSeconds) return this.decide(m, false);
    return false;
  }

  private decide(m: Match, scored: boolean): boolean {
    this.tally.record(scored);
    this.kicks.push({ team: this.team, taker: this.taker, scored, step: m.steps });
    this.phase = 'pause';
    this.wait = Math.max(1, Math.round(KNOCKOUT.pauseSeconds / SIM.dt));
    return false;
  }
}

/** The order of takers of both teams: the men on the pitch, best finishers first and the goalkeeper last; the bigger list cut to the smaller's length (its weakest outfield men left out). */
export function takerOrders(m: Match): [number[], number[]] {
  const w = m.world;
  const rank = (i: number): number => {
    const r = w.players[i]?.ratings ?? {};
    return (r.shooting ?? 75) * 2 + (r.shotPower ?? 75);
  };
  const lists = [0, 1].map((team) => {
    const men: number[] = [];
    for (let slot = 0; slot < STARTERS; slot++) if (w.players[team * STARTERS + slot]?.active) men.push(team * STARTERS + slot);
    // best first, the keeper last; ties by shirt place (the index), so the order never depends on the sort
    const outfield = men.filter((i) => i % STARTERS !== 0).sort((a, b) => rank(b) - rank(a) || a - b);
    return { outfield, keeper: men.filter((i) => i % STARTERS === 0) };
  });
  const size = Math.min(...lists.map((l) => l.outfield.length + l.keeper.length));
  return lists.map((l) => {
    const keep = Math.max(0, size - l.keeper.length);
    return [...l.outfield.slice(0, keep), ...l.keeper].slice(0, size);
  }) as [number[], number[]];
}

/**
 * The knockout part of a match: which period is being played (0: the ninety minutes, 1 and 2: the halves of extra time), the shoot-out
 * once it has begun, and how the match was won. The match (src/sim/match.ts) asks it at the end of the second half and of each half of
 * extra time whether play goes on (`goOn`), and hands it the steps of the shoot-out.
 */
export class Knockout {
  period: 0 | 1 | 2 = 0;
  shootout: Shootout | null = null;
  /** How the match was decided, once it is over: in the ninety minutes, in extra time, or on penalties. */
  decidedIn: 'normal' | 'extra' | 'penalties' | null = null;
  /** Steps in a half of extra time. */
  readonly periodSteps: number;
  private readonly rng: Rng;

  constructor(halfSteps: number, seed: number) {
    this.periodSteps = Math.max(1, Math.round(halfSteps * KNOCKOUT.extraShare));
    this.rng = new Rng(((seed ^ 0x7f4a7c15) >>> 0) || 1);
  }

  get inShootout(): boolean {
    return this.shootout !== null && this.shootout.phase !== 'over';
  }

  /** The winner of the match (0 or 1, the shoot-out counted), or -1 while it is not decided. */
  winner(m: Match): -1 | 0 | 1 {
    if (!m.finished) return -1;
    if (this.shootout) return this.shootout.winner;
    return m.score[0] === m.score[1] ? -1 : m.score[0] > m.score[1] ? 0 : 1;
  }

  /** "4-3" style score of the shoot-out, or null when there was none. */
  get penalties(): readonly [number, number] | null {
    return this.shootout ? this.shootout.score : null;
  }

  /**
   * The second half or a half of extra time has run out (Law 7's penalty completed). Level: the next half of extra time begins (true is
   * returned; `kickOff` sets up its kick-off) or, after extra time, the shoot-out. Not level: false, and the match ends.
   */
  goOn(m: Match, kickOff: (team: 0 | 1) => void): boolean {
    if (m.score[0] !== m.score[1]) {
      this.decidedIn = this.period === 0 ? 'normal' : 'extra';
      return false;
    }
    m.squads.finishNow();
    if (this.period < 2) {
      const first = this.period === 0;
      this.period = (this.period + 1) as 1 | 2;
      m.stepInHalf = 0;
      m.world.recoverStamina(); // the short break before extra time and at its half-time: part of the bar is back
      // the sides change ends before each half of extra time; a new toss decides who kicks off the first, the other team the second
      m.attackDir[0] = -(m.attackDir[0] as number);
      m.attackDir[1] = -(m.attackDir[1] as number);
      if (first) this.extraKickoff = this.rng.int(2) as 0 | 1;
      kickOff(first ? this.extraKickoff : ((1 - this.extraKickoff) as 0 | 1));
      return true;
    }
    // extra time is over and still level: kicks from the penalty mark. The kick-off set-up clears whatever play was left (an advantage, a
    // restart, a keeper's watch), then the shoot-out puts everybody in his place
    kickOff(m.kickoffTeam);
    this.decidedIn = 'penalties';
    this.shootout = new Shootout(m, this.rng);
    return true;
  }

  /** The team that kicked off the first half of extra time. */
  private extraKickoff: 0 | 1 = 0;
}
