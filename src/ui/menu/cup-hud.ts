/**
 * The match display's part for knockout matches (Cup mode): the captions for extra time and the shoot-out, the shoot-out's scoreboard under
 * the score (a dot for each kick: filled for a goal, crossed for a miss, empty for one still to take), and "After extra time" or "After
 * penalties" on the full-time card. It only reads the match; it is drawn into the match display (#hud, #result) so it shows and hides with it.
 */
import type { Team } from '../../data/team';
import type { Match } from '../../sim/match';
import { KNOCKOUT } from '../../sim/rules/knockout';
import { ct } from './cup-texts';
import { t } from './texts';
import { inkOn } from './teams';

/** What a caption needs: the match display's own `say`. */
export interface Captions {
  say(text: string, ms: number, now: number, opts?: { priority?: number }): void;
}

export class CupHud {
  private readonly board: HTMLElement;
  private readonly pensLine: HTMLElement;
  private readonly title: HTMLElement | null;
  private period = 0;
  private kicks = 0;
  private shootout = false;
  private finished = false;
  private boardKey = '';

  constructor() {
    const hud = document.getElementById('hud');
    const caption = document.getElementById('hudCaption');
    this.board = document.createElement('div');
    this.board.id = 'cupBoard';
    if (hud && caption) hud.insertBefore(this.board, caption);
    const result = document.getElementById('result');
    this.title = result?.querySelector<HTMLElement>('.t') ?? null;
    this.pensLine = document.createElement('div');
    this.pensLine.className = 'p';
    this.pensLine.id = 'resultPens';
    result?.append(this.pensLine);
    this.reset();
  }

  /** A new match: nothing of the last one is shown. */
  reset(): void {
    this.period = 0;
    this.kicks = 0;
    this.shootout = false;
    this.finished = false;
    this.boardKey = '';
    this.board.classList.remove('on');
    this.board.innerHTML = '';
    this.pensLine.textContent = '';
    if (this.title) this.title.textContent = t.hud.fullTime;
  }

  /**
   * After every step of a match. Returns true when the match should be held for a moment, as at half-time: a half of extra time is about to
   * begin.
   */
  stepped(m: Match, teams: readonly [Team, Team], hud: Captions, now: number): boolean {
    const k = m.knockout;
    if (!k) return false;
    let hold = false;
    if (k.period !== this.period) {
      this.period = k.period;
      if (k.period > 0 && !k.shootout) {
        hud.say(k.period === 1 ? ct.hud.extraTime : ct.hud.extraHalf, 3500, now);
        hold = true;
      }
    }
    const s = k.shootout;
    if (s && !this.shootout) {
      this.shootout = true;
      hud.say(ct.hud.penalties, 3000, now);
    }
    if (s && s.kicks.length > this.kicks) {
      this.kicks = s.kicks.length;
      const kick = s.kicks.at(-1)!;
      const b = m.world.ball;
      const saved = !kick.scored && (b.lastTouch === s.keeper || b.lastContact === s.keeper || b.owner === s.keeper);
      hud.say(kick.scored ? ct.hud.goal(teams[kick.team].shortName) : saved ? ct.hud.saved : ct.hud.missed, 1700, now);
    }
    if (s) this.drawBoard(m, teams);
    if (m.finished && !this.finished) {
      this.finished = true;
      if (s && s.winner >= 0) {
        const [a, b] = s.score;
        const w = s.winner as 0 | 1;
        hud.say(ct.hud.won(teams[w].shortName, w === 0 ? a : b, w === 0 ? b : a), 0, now);
        this.pensLine.textContent = ct.hud.pensLine(a, b);
        if (this.title) this.title.textContent = ct.hud.afterPens;
      } else if (k.period > 0 && this.title) this.title.textContent = ct.hud.afterExtra;
    }
    return hold;
  }

  /** The shoot-out's scoreboard: two rows, a dot for each kick (at least five each), the team to kick next marked. */
  private drawBoard(m: Match, teams: readonly [Team, Team]): void {
    const s = m.knockout!.shootout!;
    const per = Math.max(KNOCKOUT.kicks, Math.ceil(s.kicks.length / 2) + (s.winner < 0 && s.kicks.length % 2 === 0 && s.kicks.length >= 2 * KNOCKOUT.kicks ? 1 : 0));
    const next = s.winner >= 0 ? -1 : s.phase === 'setup' || s.phase === 'flight' ? s.team : s.tally.next;
    const key = `${s.kicks.length}|${per}|${next}|${s.winner}`;
    if (key === this.boardKey) return;
    this.boardKey = key;
    const row = (team: 0 | 1): string => {
      const mine = s.kicks.filter((k) => k.team === team);
      let dots = '';
      for (let i = 0; i < per; i++) {
        const k = mine[i];
        dots += `<i class="${k ? (k.scored ? 'in' : 'out') : ''}"></i>`;
      }
      const t = teams[team];
      return `<div class="r${next === team ? ' up' : ''}${s.winner === team ? ' won' : ''}"><b style="background:${t.kits.home.main};color:${inkOn(t.kits.home.main)}">${t.shortName}</b><span>${dots}</span><em>${s.score[team]}</em></div>`;
    };
    this.board.innerHTML = `<p>${ct.hud.pensTitle}</p>${row(0)}${row(1)}`;
    this.board.classList.add('on');
  }
}
