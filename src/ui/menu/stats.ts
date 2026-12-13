/**
 * The numbers of a match for the result screen: scorers with their minutes, shots, shots on target, possession, passes completed, cards and
 * the best player. It only watches: call `step` after every `Match.step`. Nothing is added to the simulation, and it costs a few comparisons
 * a step. The way kicks, passes and possession are counted is that of tools/balance-lib.ts, so the two agree (tests/menu-stats.test.ts).
 * A shot is on target when it went in or a goalkeeper had to deal with it.
 */
import { SIM } from '../../sim/config';
import type { Match } from '../../sim/match';

export interface Goal {
  team: 0 | 1;
  /** The scorer's name as the team file has it, and whether he put it in his own net. */
  name: string;
  minute: number;
  ownGoal: boolean;
}

export interface SideNumbers {
  shots: number;
  onTarget: number;
  passes: number;
  passesDone: number;
  /** Share of the live play with the ball, 0 to 100. The two sides add up to 100. */
  possession: number;
  yellows: number;
  reds: number;
}

export interface BestPlayer {
  team: 0 | 1;
  name: string;
  number: number;
  goals: number;
  saves: number;
  tackles: number;
  passesDone: number;
  /** He is a goalkeeper: his shirt is the keeper's kit. */
  keeper?: boolean;
}

export interface MatchNumbers {
  sides: [SideNumbers, SideNumbers];
  goals: Goal[];
  best: BestPlayer | null;
}

interface Man extends BestPlayer {
  onTarget: number;
  assists: number;
  conceded: number;
}

/** A kick this long ago (s) still counts as the one that made the goal. */
const FRESH = 5;
/** What each thing is worth when the best player is chosen. */
const WORTH = { goal: 3, assist: 1.6, onTarget: 0.4, save: 0.8, tackle: 0.35, pass: 0.06, winner: 0.5 } as const;

const steps = (seconds: number): number => seconds / SIM.dt;

export class MatchStats {
  private readonly side = [0, 1].map(() => ({ shots: 0, onTarget: 0, passes: 0, passesDone: 0, live: 0 })) as { shots: number; onTarget: number; passes: number; passesDone: number; live: number }[];
  private readonly men = new Map<string, Man>();
  readonly goals: Goal[] = [];
  private lastKickStep = -1;
  private lastSaveStep = -1;
  private lastSaveOf = -1;
  private shot: { team: 0 | 1; man: Man; step: number; counted: boolean } | null = null;
  private kicker: { team: 0 | 1; man: Man; step: number } | null = null;
  /** The last completed pass: its passer may have made the next goal. */
  private feed: { from: Man; to: Man; step: number } | null = null;
  private pending: { team: 0 | 1; from: number; man: Man } | null = null;
  private readonly cleared = [-1, -1];
  private readonly clears = [0, 0];
  private holder: 0 | 1;

  constructor(private readonly m: Match) {
    this.holder = m.kickoffTeam;
  }

  /** The man in this body now. Substitutes reuse bodies, so he is looked up when something happens, never later. */
  private man(index: number): Man {
    const team = this.m.teamOf(index);
    const p = this.m.squads.playerOf(index);
    const key = `${team}:${p?.number ?? -index}`;
    let man = this.men.get(key);
    if (!man) {
      man = { team, keeper: p?.position === 'GK', name: p?.name ?? '', number: p?.number ?? 0, goals: 0, saves: 0, tackles: 0, passesDone: 0, onTarget: 0, assists: 0, conceded: 0 };
      this.men.set(key, man);
    }
    return man;
  }

  private onTarget(): void {
    if (!this.shot || this.shot.counted) return;
    this.shot.counted = true;
    this.side[this.shot.team]!.onTarget++;
    this.shot.man.onTarget++;
  }

  step(): void {
    const m = this.m;
    if (m.knockout?.shootout) return; // [cup] kicks from the penalty mark are not part of the match's numbers
    const w = m.world;
    const now = m.steps;

    for (let t = 0; t < 2; t++) {
      const n = m.brains?.teams[t]?.chosen.clear ?? 0;
      if (n > this.clears[t]!) this.cleared[t] = now;
      this.clears[t] = n;
    }

    const k = w.lastKick;
    if (k.step !== this.lastKickStep && k.step === w.steps - 1) {
      this.lastKickStep = k.step;
      const team = m.teamOf(k.player);
      const man = this.man(k.player);
      // (Track P) a pass met in the air by a teammate, with a header or a volley on, reached him
      if (this.pending && k.part !== 'foot' && team === this.pending.team && k.player !== this.pending.from) {
        this.side[team]!.passesDone++;
        this.pending.man.passesDone++;
      }
      this.pending = null;
      this.kicker = { team, man, step: now };
      if (k.kind === 'shoot') {
        this.side[team]!.shots++;
        this.shot = { team, man, step: now, counted: false };
      } else {
        this.shot = null;
        if (this.cleared[team]! >= 0 && now - this.cleared[team]! < steps(6)) this.cleared[team] = -1;
        else if (k.part !== 'foot' && k.kind === 'long') {
          // (Track P) a header or a volley sent long is a clearance, as in the balance tool
        } else {
          this.side[team]!.passes++;
          this.pending = { team, from: k.player, man };
        }
      }
    }

    const save = w.lastSave;
    if (save.step !== this.lastSaveStep && save.step >= 0) {
      this.lastSaveStep = save.step;
      const team = m.teamOf(save.player);
      if (this.shot && this.shot.team !== team && now - this.shot.step < steps(FRESH)) {
        if (!this.shot.counted && save.kind !== 'beaten') {
          this.man(save.player).saves++;
          this.lastSaveOf = now;
        }
        this.onTarget();
      }
    }

    for (const c of w.lastChallenges) if (c.ballFirst && c.victimHadBall) this.man(c.tackler).tackles++;

    const owner = w.ball.owner;
    if (owner >= 0) {
      const team = m.teamOf(owner);
      if (this.pending && owner !== this.pending.from) {
        if (team === this.pending.team) {
          this.side[team]!.passesDone++;
          this.pending.man.passesDone++;
          this.feed = { from: this.pending.man, to: this.man(owner), step: now };
        }
        this.pending = null;
      } else if (this.pending && w.steps - this.lastKickStep > 20) this.pending = null;
      if (team !== this.holder) this.feed = null;
      this.holder = team;
    }

    if (m.lastEvents.goal >= 0) this.goal(m.lastEvents.goal as 0 | 1, now);
    if (m.state === 'play' && w.ball.outTimer <= 0) this.side[this.holder]!.live++;
  }

  private goal(team: 0 | 1, now: number): void {
    const other = (1 - team) as 0 | 1;
    const minute = Math.max(1, this.m.clock.minute + (this.m.clock.second > 0 ? 1 : 0));
    const last = this.m.world.ball.lastTouch;
    const mine = this.kicker && this.kicker.team === team && now - this.kicker.step < steps(FRESH) ? this.kicker : null;
    const man = mine ? mine.man : last >= 0 ? this.man(last) : null;
    const ownGoal = !mine && man !== null && man.team === other;
    if (man && !ownGoal) {
      man.goals++;
      if (this.feed && this.feed.to === man && this.feed.from !== man && now - this.feed.step < steps(12)) this.feed.from.assists++;
      // a cross or a pass that went in was a shot after all
      if (this.shot === null || this.shot.man !== man) {
        this.side[team]!.shots++;
        this.shot = { team, man, step: now, counted: false };
      }
      this.onTarget();
      // a save that did not keep it out is no save
      if (now - this.lastSaveOf < steps(1.5)) for (const x of this.men.values()) if (x.team === other && x.saves > 0) x.saves--;
    }
    this.goals.push({ team, name: man?.name ?? '', minute, ownGoal });
    this.shot = null;
    this.feed = null;
  }

  numbers(): MatchNumbers {
    const live = this.side[0]!.live + this.side[1]!.live;
    const first = live === 0 ? 50 : Math.round((this.side[0]!.live / live) * 100);
    const sides = this.side.map((s, t) => {
      const cards = this.m.refEvents.filter((e) => e.foulingTeam === t);
      return {
        shots: s.shots,
        onTarget: s.onTarget,
        passes: s.passes,
        passesDone: s.passesDone,
        possession: t === 0 ? first : 100 - first,
        yellows: cards.filter((e) => e.card === 'yellow').length,
        reds: cards.filter((e) => e.card === 'red').length,
      };
    }) as [SideNumbers, SideNumbers];
    const [a, b] = this.m.score;
    const value = (p: Man): number =>
      p.goals * WORTH.goal + p.assists * WORTH.assist + p.onTarget * WORTH.onTarget + p.saves * WORTH.save + p.tackles * WORTH.tackle + p.passesDone * WORTH.pass + ((p.team === 0 ? a > b : b > a) ? WORTH.winner : 0);
    let best: Man | null = null;
    for (const p of this.men.values()) if (p.name && (!best || value(p) > value(best))) best = p;
    return { sides, goals: [...this.goals], best };
  }
}
