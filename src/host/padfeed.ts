/**
 * What the computer tells each phone about its player: number, name, team colour, stamina, how good the link is, whether a menu is open,
 * and the moments (a goal, a card, half time). Only what changed is sent, looked at a few times a second. Pure: the room and the facts come in.
 */
import { NOTE_MAX } from '../net/protocol';
import { getLang } from '../ui/lang';
import { t } from '../ui/menu/texts';
import type { HudMessage, Moment } from '../net/protocol';

export interface PadFacts {
  colour?: string;
  number?: number;
  name?: string;
  /** 0..1 */
  stamina?: number;
  menu: boolean;
  /** The score, this phone's team first. Left out in practice. */
  score?: readonly [number, number];
  half?: number;
  finished?: boolean;
  /** How many cards this team has been shown so far, and the newest one. */
  cards?: number;
  lastCard?: { card: 'yellow' | 'red'; number?: number };
  /** A message that stays on the phone until it changes ('' for none): "Tap Pass to kick off", "This match started without you". */
  note?: string;
}

export interface LinkFacts {
  connected: boolean;
  delayMs: number | null;
  lostPercent: number;
}

export interface FeedRoom {
  info(player: number): LinkFacts;
  sendHud(player: number, m: HudMessage): void;
}

const EVERY_MS = 100;

/** 3 good, 2 fair, 1 poor. Under 30 ms on the same Wi-Fi and under 80 ms on mobile data are the targets (PRD section 5). */
export function linkGrade(f: LinkFacts): number {
  const d = f.delayMs ?? 0;
  if (d > 80 || f.lostPercent > 15) return 1;
  return d > 30 || f.lostPercent > 5 ? 2 : 3;
}

interface Seen {
  sent: Omit<HudMessage, 't' | 'moment' | 'line'>;
  facts: PadFacts | null;
}

export class PadFeed {
  private readonly seen: Seen[] = [];
  private nextAt = 0;

  constructor(private readonly room: FeedRoom) {}

  /** A phone (re)joined: it knows nothing, so it gets everything. Moments that are over are not sent again. */
  joined(player: number): void {
    this.seen[player] = { sent: {}, facts: null };
    this.nextAt = 0;
  }

  /** Call every picture. `facts` is asked for a phone that is there, and only when it is time to look. */
  frame(now: number, facts: (player: number) => PadFacts): void {
    if (now < this.nextAt) return;
    this.nextAt = now + EVERY_MS;
    for (let p = 0; p < 2; p++) {
      const link = this.room.info(p);
      if (!link.connected) continue;
      const s = (this.seen[p] ??= { sent: {}, facts: null });
      const f = facts(p);
      const want: Seen['sent'] = {
        colour: f.colour,
        number: f.number,
        name: f.name?.slice(0, 40),
        // in steps of 5: enough for a bar, and quiet on the wire
        stamina: f.stamina === undefined ? undefined : Math.round(f.stamina * 20) * 5,
        link: linkGrade(link),
        // the phone shows the computer's language; it hears it again whenever it changes (and when the phone joins)
        lang: getLang(),
        menu: f.menu,
        note: f.note === undefined ? undefined : f.note.slice(0, NOTE_MAX),
      };
      const m: HudMessage = { t: 'hud' };
      let any = false;
      for (const k of Object.keys(want) as (keyof typeof want)[]) {
        if (want[k] === undefined || want[k] === s.sent[k]) continue;
        Object.assign(m, { [k]: want[k] });
        any = true;
      }
      const moment = s.facts ? momentOf(s.facts, f) : null;
      if (moment) Object.assign(m, moment);
      if (any || moment) this.room.sendHud(p, m);
      Object.assign(s.sent, want);
      s.facts = { ...f, score: f.score && [f.score[0], f.score[1]] };
    }
  }
}

/** What happened between two looks, or null. A new match (the score went back) is not a moment. */
export function momentOf(was: PadFacts, is: PadFacts): { moment: Moment; line?: string } | null {
  const line = is.score ? `${is.score[0]} : ${is.score[1]}` : undefined;
  if (is.score && was.score && is.score[0] > was.score[0]) return { moment: 'goal', line };
  if ((is.cards ?? 0) > (was.cards ?? 0) && is.lastCard) return { moment: is.lastCard.card, line: is.lastCard.number === undefined ? undefined : t.hud.number(is.lastCard.number) };
  if (is.finished && !was.finished) return { moment: 'full', line };
  if (was.half === 1 && is.half === 2) return { moment: 'half', line };
  return null;
}
