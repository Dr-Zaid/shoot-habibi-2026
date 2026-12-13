/**
 * Cup mode, the game's main mode for one player: all eight teams in a knockout (quarter-final, semi-final, final). The player picks a team
 * and plays its matches; the other matches are decided by the real simulation with nobody watching (src/ui/menu/cup-sim.ts), each from its
 * own seed, in a worker while he is in the menus or playing; a draw goes to extra time and then penalties (src/sim/rules/knockout.ts).
 * Progress is kept in the browser (src/ui/menu/cup-model.ts) after every step, so closing the tab loses nothing: the cup opens again
 * where it was, and a match left unfinished is played again from 0-0.
 *
 * It plugs into the menus as a `CupMode` (`front.useCup(cup)` in src/host/main.ts). Its screens are in screens/cup.ts, its words in
 * cup-texts.ts, its look in cup.css.
 */
import './cup.css';
import type { Match } from '../../sim/match';
import { canPlay, CupStore, isChampion, isOut, newCup, resultOf, ROUND_TIES, ROUNDS, teamsOf, tieSeed, tiesToSimulate, topScorer, winnerOf, withResult, withYourResult, yourRound, yourTie, type CupSave, type TieResult } from './cup-model';
import { QuickSim, type SimJob } from './cup-sim';
import { cupBracket, cupChampion, cupOut, cupPick, resultWords, type BracketTie, type CupMode } from './screens/cup';
import { ct } from './cup-texts';
import type { MatchNumbers } from './stats';
import type { MenuTeam } from './teams';
import type { View } from './view';

export interface CupHost {
  teams: readonly MenuTeam[];
  /** The match being played (for its knockout result at full time). */
  match(): Match | null;
  /** The Cup screen changed by itself (a result came in): the menus draw it again and check the focus. */
  changed(): void;
  /** Where the cup is kept; null in private browsing (the cup then lasts for the visit). */
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  /** Makes the seed of a new cup (the page may use a clock or Math.random; the cup never does otherwise). */
  random?: () => number;
  /** A second phone is connected (the cup is for one player: it is told so, politely). */
  twoPhones?: () => boolean;
}

/** Works the computer's ties out: in a worker when the page can make one, else a slice at a time between frames. One at a time, in order. */
class SimRunner {
  private worker: Worker | null = null;
  /** Matches the worker has finished on this page (a reload mid-cup may have nothing left for it to do yet). */
  fromWorker = 0;
  private failed = false;
  private readonly queue: (SimJob & { key: string })[] = [];
  private busy: string | null = null;
  private slice: { key: string; sim: QuickSim } | null = null;

  constructor(private readonly done: (key: string, r: TieResult) => void) {}

  /** A worker is doing the work. */
  get usesWorker(): boolean {
    return this.worker !== null;
  }

  /** The key of the job being worked out now, or null. */
  get current(): string | null {
    return this.busy;
  }

  has(key: string): boolean {
    return this.busy === key || this.queue.some((j) => j.key === key);
  }

  add(job: SimJob & { key: string }): void {
    if (this.has(job.key)) return;
    this.queue.push(job);
    this.next();
  }

  /** Forget everything waiting (a new cup). The job being worked out finishes and is thrown away by its key. */
  clear(): void {
    this.queue.length = 0;
  }

  private next(): void {
    if (this.busy !== null) return;
    const job = this.queue.shift();
    if (!job) return;
    this.busy = job.key;
    const w = this.ensureWorker();
    if (w) w.postMessage(job);
    else {
      this.slice = { key: job.key, sim: new QuickSim(job) };
      setTimeout(() => this.work(), 0);
    }
  }

  private ensureWorker(): Worker | null {
    if (this.worker || this.failed) return this.worker;
    try {
      if (typeof Worker === 'undefined') throw new Error('no workers here');
      const w = new Worker(new URL('./cup.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<{ key: string; result?: TieResult; error?: string }>) => {
        const key = this.busy;
        this.busy = null;
        if (e.data.result && key === e.data.key) {
          this.fromWorker++;
          this.done(key, e.data.result);
        }
        else if (e.data.error) console.warn('a cup match could not be worked out:', e.data.error);
        this.next();
      };
      w.onerror = (e) => {
        // the worker could not start (an old browser, a strict page): the page works the ties out itself from now on
        e.preventDefault();
        console.warn('the cup worker failed, the page works the other matches out itself:', e.message);
        this.failed = true;
        this.worker?.terminate();
        this.worker = null;
        const key = this.busy;
        this.busy = null;
        if (key) {
          const job = this.lost.get(key);
          if (job) this.queue.unshift(job);
        }
        this.next();
      };
      this.worker = w;
    } catch {
      this.failed = true;
    }
    return this.worker;
  }

  /** The jobs sent to the worker, by key, so one lost with the worker can be worked out again. */
  private readonly lost = new Map<string, SimJob & { key: string }>();

  /** A slice of the job on the page: about 6 ms, then the next frame. */
  private work(): void {
    const s = this.slice;
    if (!s) return;
    const r = s.sim.run(6, () => performance.now());
    if (!r) {
      setTimeout(() => this.work(), 0);
      return;
    }
    this.slice = null;
    this.busy = null;
    this.done(s.key, r);
    this.next();
  }

  /** Sends a job and remembers it. */
  send(job: SimJob & { key: string }): void {
    this.lost.set(job.key, job);
    this.add(job);
  }
}

export class Cup implements CupMode {
  private save: CupSave | null;
  private readonly store: CupStore;
  private readonly runner: SimRunner;
  private armed = false;
  /** The match just played (round and whether it was won), for the stamp on the bracket; not kept. */
  private just: { round: number; won: boolean } | null = null;
  /** The pick screen is showing although a finished cup is saved (Try again). */
  private picking = false;

  constructor(private readonly host: CupHost) {
    this.runner = new SimRunner((key, r) => this.simulated(key, r));
    this.store = new CupStore(host.storage, host.teams.map((x) => x.id));
    this.save = this.store.load();
    this.feed();
  }

  /** The cup as it stands (for the tests and the screenshots). */
  get state(): CupSave | null {
    return this.save;
  }

  private team(id: string | null): MenuTeam | null {
    return id ? (this.host.teams.find((x) => x.id === id) ?? null) : null;
  }

  private screen(): 'pick' | 'bracket' | 'out' | 'champion' {
    const c = this.save;
    if (!c || this.picking) return 'pick';
    if (isChampion(c)) return 'champion';
    if (isOut(c)) return 'out';
    return 'bracket';
  }

  private keep(c: CupSave | null): void {
    this.save = c;
    this.store.save(c);
  }

  /** Hands the computer's ties that can be played now to the runner. */
  private feed(): void {
    const c = this.save;
    if (!c) return;
    for (const p of tiesToSimulate(c)) {
      const [home, away] = teamsOf(c, p.round, p.index) as [string, string];
      this.runner.send({ key: `${c.seed}:${p.round}:${p.index}`, home, away, seed: tieSeed(c.seed, p.round, p.index) });
    }
  }

  private simulated(key: string, r: TieResult): void {
    const c = this.save;
    const [seed, round, index] = key.split(':').map(Number) as [number, number, number];
    if (!c || c.seed !== seed || resultOf(c, round, index)) return;
    this.keep(withResult(c, round, index, r));
    this.feed();
    this.host.changed();
  }

  // ------------------------------------------------------------------ CupMode

  rows(): readonly (readonly string[])[] {
    switch (this.screen()) {
      case 'pick':
        return [this.host.teams.map((x) => `cupTeam:${x.id}`)];
      case 'bracket':
        return [['cupPlay'], ['cupNew']];
      case 'out':
      case 'champion':
        return [['cupAgain']];
    }
  }

  html(v: View): string {
    if (this.armed && v.s.focus !== 'cupNew') this.armed = false; // "Sure?" asks only while the focus stays on it
    const c = this.save;
    const kind = this.screen();
    if (kind === 'pick' || !c) return cupPick(v, v.s.focus.startsWith('cupTeam:') ? v.s.focus : `cupTeam:${c?.you ?? this.host.teams[0]?.id ?? ''}`, this.host.twoPhones?.() ?? false);
    const you = this.team(c.you)!;
    if (kind === 'champion') {
      const road: { round: number; opp: MenuTeam; score: string; extra: string }[] = [];
      for (let round = 0; round < ROUNDS; round++) {
        for (let index = 0; index < ROUND_TIES[round]!; index++) {
          const teams = teamsOf(c, round, index);
          const r = resultOf(c, round, index);
          if (!r || !teams.includes(c.you)) continue;
          const home = teams[0] === c.you;
          const w = resultWords(r, !home);
          road.push({ round, opp: this.team(home ? teams[1] : teams[0])!, score: w.score, extra: w.extra });
        }
      }
      const top = topScorer(c);
      const number = top ? (you.players.find((p) => p.name === top.name)?.number ?? null) : null;
      return cupChampion(v, { you, road, top: top ? { ...top, number } : null });
    }
    if (kind === 'out') {
      for (let round = 0; round < ROUNDS; round++) {
        for (let index = 0; index < ROUND_TIES[round]!; index++) {
          const teams = teamsOf(c, round, index);
          const r = resultOf(c, round, index);
          if (!r || !teams.includes(c.you) || winnerOf(c, round, index) === c.you) continue;
          const home = teams[0] === c.you;
          const by = this.team(home ? teams[1] : teams[0])!;
          // from the winner's side, as a score is said: "Italy won 2-1"
          const [a, b] = home ? [r.score[1], r.score[0]] : r.score;
          const score = `${a}-${b}`;
          const pens = r.pens ? (home ? `${r.pens[1]}-${r.pens[0]}` : `${r.pens[0]}-${r.pens[1]}`) : '';
          const line = r.pens ? ct.out.beatenPens(by.name, pens, score) : r.extra ? ct.out.beatenExtra(by.name, score) : ct.out.beaten(by.name, score);
          return cupOut(v, { you, by, round, line, champion: this.team(winnerOf(c, ROUNDS - 1, 0)) });
        }
      }
    }
    const next = yourTie(c);
    const ties: BracketTie[] = [];
    for (let round = 0; round < ROUNDS; round++) {
      for (let index = 0; index < ROUND_TIES[round]!; index++) {
        const [h, a] = teamsOf(c, round, index);
        ties.push({
          round,
          index,
          home: this.team(h),
          away: this.team(a),
          result: resultOf(c, round, index),
          yours: h === c.you || a === c.you,
          next: next !== null && next.round === round && next.index === index,
          busy: this.runner.current === `${c.seed}:${round}:${index}`,
        });
      }
    }
    let nextFacts = null;
    if (next) {
      const [h, a] = teamsOf(c, next.round, next.index);
      nextFacts = { round: next.round, opp: this.team(h === c.you ? a : h), ready: canPlay(c), left: c.left };
    }
    return cupBracket(v, { you, ties, next: nextFacts, just: this.just, armed: this.armed });
  }

  press(id: string): { play: readonly [string, string]; seed?: number } | null {
    if (id !== 'cupNew') this.armed = false;
    if (id.startsWith('cupTeam:')) {
      const team = id.slice(8);
      if (!this.host.teams.some((x) => x.id === team)) return null;
      const random = this.host.random ?? Math.random;
      this.runner.clear();
      this.picking = false;
      this.just = null;
      this.keep(newCup(this.host.teams.map((x) => x.id), team, 1 + Math.floor(random() * 0x7ffffffe)));
      this.feed();
      this.changedSoon();
      return null;
    }
    if (id === 'cupNew') {
      if (!this.armed) {
        this.armed = true;
        this.changedSoon();
        return null;
      }
      this.armed = false;
      this.runner.clear();
      this.keep(null);
      this.picking = true;
      this.changedSoon();
      return null;
    }
    if (id === 'cupAgain') {
      this.picking = true;
      this.just = null;
      this.changedSoon();
      return null;
    }
    if (id === 'cupPlay') {
      const c = this.save;
      if (!c || !canPlay(c)) return null;
      const t = yourTie(c)!;
      const [h, a] = teamsOf(c, t.round, t.index) as [string, string];
      // he is the first team of the match (the person plays the first team); marked as left until full time, so a closed tab plays it again
      this.keep({ ...c, left: true });
      this.just = null;
      return { play: [c.you, h === c.you ? a : h], seed: tieSeed(c.seed, t.round, t.index) };
    }
    return null;
  }

  over(score: readonly [number, number], numbers: MatchNumbers): void {
    const c = this.save;
    if (!c) return;
    const t = yourTie(c);
    if (!t) return;
    const m = this.host.match();
    const k = m?.knockout ?? null;
    const winner = k && m ? k.winner(m) : score[0] > score[1] ? 0 : score[0] < score[1] ? 1 : -1;
    const pens = k?.penalties ?? null;
    const scorers = numbers.goals.filter((g) => g.team === 0 && !g.ownGoal).map((g) => g.name);
    this.keep(withYourResult(c, score, pens, (k?.period ?? 0) > 0, winner === 0, scorers));
    this.just = winner === 0 ? { round: t.round, won: true } : null;
    this.feed();
    this.changedSoon();
  }

  private changedSoon(): void {
    queueMicrotask(() => this.host.changed());
  }

  /** The player's next match can start now (its opponent is known), for the tests. */
  get ready(): boolean {
    return this.save !== null && canPlay(this.save);
  }

  /** The other matches are worked out in a worker (false: on the page, a slice at a time), for the tests. */
  get inWorker(): boolean {
    return this.runner.usesWorker || this.runner.fromWorker > 0;
  }

  /** The round the player has reached, for the tests. */
  get round(): number {
    return this.save ? yourRound(this.save) : 0;
  }

  /** The ties being or waiting to be worked out, for the tests. */
  get pending(): number {
    return this.save ? tiesToSimulate(this.save).length : 0;
  }
}
