/**
 * The match display of the host page: a small score and clock in the top left corner (team short names, score, match
 * minute and second, the cards shown), a one-line caption under it for a goal, half-time and the like, and, at full time, a small
 * card near the top with the score, until the result screen opens (src/ui/menu/). Everything is derived from the match's own state and drawn into the page's DOM; nothing
 * here touches the simulation. The near side of the pitch (the lower part of the screen) is never covered.
 */
import type { Team } from '../data/team';
import type { Match } from '../sim/match';
import { inkOn } from '../ui/menu/teams';

const el = <T extends HTMLElement>(id: string): T => {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing #${id}`);
  return e as T;
};

export class MatchHud {
  private readonly root = el('hud');
  private readonly score = el('hudScore');
  private readonly clock = el('hudClock');
  /** The added time, "+3", next to the clock while the half plays on (Milestone 4, step 5). Made here so the page needs no new markup. */
  private readonly added = HudAdded.make(this.clock);
  private readonly caption = el('hudCaption');
  private readonly result = el('result');
  private readonly resultScore = el('resultScore');
  private captionUntil = 0;
  private priority = 0;
  private lastScore = '';
  private lastClock = '';
  private lastAdded = '';
  private lastCaption = '';
  private lastCards = '';
  private resultOn = false;
  /** The big 3, 2, 1 before play goes on after a phone came back, and the kick-off prompt. Made here so the page needs no new markup. */
  private readonly count = HudAdded.box('countIn', 'status');
  private readonly kick = HudAdded.box('kickPrompt', 'status');
  private lastCount = 0;
  private lastPrompt = '';

  /** The count-in number, or 0 to hide it. */
  countIn(n: number): void {
    if (n === this.lastCount) return;
    this.lastCount = n;
    this.count.textContent = n > 0 ? String(n) : '';
    this.count.classList.toggle('on', n > 0);
    // a new number plays its little pop again
    if (n > 0) {
      this.count.classList.remove('pop');
      void this.count.offsetWidth;
      this.count.classList.add('pop');
    }
  }

  /** "Press J (Pass) to kick off": shown while the kick-off waits for its human, '' to hide it. */
  prompt(text: string): void {
    if (text === this.lastPrompt) return;
    this.lastPrompt = text;
    this.kick.textContent = text;
    this.kick.classList.toggle('on', text !== '');
  }

  /** Shows the two teams: short names and a chip in the kit colour each plays in. */
  setTeams(home: Team, away: Team): void {
    el('hudHome').textContent = home.shortName;
    el('hudAway').textContent = away.shortName;
    for (const [id, team] of [['hudHomeChip', home], ['hudAwayChip', away]] as const) {
      el(id).style.background = team.kits.home.main;
      el(id).style.color = inkOn(team.kits.home.main);
    }
  }

  show(on: boolean): void {
    this.root.classList.toggle('on', on);
    if (!on) this.hideResult();
  }

  /**
   * A caption for `ms` milliseconds. It replaces the one showing unless that one is more important (`priority`: goals and the
   * match's own messages 2, the referee's calls 1, a restart 0). `card` draws a small card in its colour and `number` the shirt
   * number of the player it is for, after the words.
   */
  say(text: string, ms: number, now: number, opts: { priority?: number; card?: 'yellow' | 'red'; number?: number } = {}): void {
    const priority = opts.priority ?? 2;
    if (text !== '' && this.captionUntil > 0 && now < this.captionUntil && priority < this.priority) return;
    this.priority = text === '' ? 0 : priority;
    this.captionUntil = now + ms;
    this.setCaption(text, opts.card, opts.number);
  }

  private setCaption(text: string, card?: 'yellow' | 'red', number?: number): void {
    const key = `${text}|${card ?? ''}|${number ?? ''}`;
    if (key === this.lastCaption) return;
    this.lastCaption = key;
    this.caption.textContent = text;
    if (card) {
      const chip = document.createElement('span');
      chip.className = 'refcard';
      chip.style.background = card === 'red' ? '#e5392f' : '#f4c61c';
      this.caption.append(' ', chip, number !== undefined ? String(number) : '');
    }
    this.caption.classList.toggle('on', text !== '');
  }

  /** Call every frame: score and clock from the match, the caption's timeout, the result card at full time. */
  update(match: Match, now: number, teams: readonly [Team, Team]): void {
    const score = `${match.score[0]} - ${match.score[1]}`;
    if (score !== this.lastScore) {
      this.lastScore = score;
      this.score.textContent = score;
    }
    const c = match.clock;
    const clock = `${String(c.minute).padStart(2, '0')}:${String(c.second).padStart(2, '0')}`;
    if (clock !== this.lastClock) {
      this.lastClock = clock;
      this.clock.textContent = clock;
    }
    const added = match.inAddedTime && match.addedMinutes > 0 ? `+${match.addedMinutes}` : '';
    if (added !== this.lastAdded) {
      this.lastAdded = added;
      this.added.textContent = added;
    }
    let cards = '';
    for (const e of match.refEvents) if (e.card === 'yellow' || e.card === 'red') cards += `${e.foulingTeam}${e.card === 'red' ? 'r' : 'y'}`;
    if (cards !== this.lastCards) {
      this.lastCards = cards;
      for (const [id, team] of [['hudHomeCards', '0'], ['hudAwayCards', '1']] as const) {
        el(id).innerHTML = [...cards.matchAll(/(\d)([yr])/g)].filter((c) => c[1] === team).map((c) => `<i class="${c[2]}c"></i>`).join('');
      }
    }
    if (this.captionUntil > 0 && now >= this.captionUntil) {
      this.captionUntil = 0;
      this.setCaption('');
    }
    if (match.finished && !this.resultOn) {
      this.resultOn = true;
      const [a, b] = match.score;
      this.resultScore.textContent = `${teams[0].shortName} ${a} - ${b} ${teams[1].shortName}`;
      this.result.classList.add('on');
    }
  }

  hideResult(): void {
    this.resultOn = false;
    this.result.classList.remove('on');
  }
}

/** The little "+N" next to the clock. */
const HudAdded = {
  /** A box of its own on the page, after the match display. */
  box(id: string, role: string): HTMLElement {
    const e = document.createElement('div');
    e.id = id;
    e.setAttribute('role', role);
    document.body.append(e);
    return e;
  },
  make(clock: HTMLElement): HTMLElement {
    const span = document.createElement('span');
    span.id = 'hudAdded';
    clock.after(span);
    return span;
  },
};
