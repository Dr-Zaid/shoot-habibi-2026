/** What every screen is drawn from, and the few pieces they share. A screen is a function from `View` to markup; it decides nothing. */
import { GRAPHICS_CHOICES, SETTINGS_TABS, rowsOf, valueOf, type Facts, type MenuState } from './machine';
import type { Lesson } from './lesson';
import type { MatchNumbers } from './stats';
import type { MenuTeam } from './teams';
import type { Pictures } from './pictures';
import { cx, esc } from './html';
import { t } from './texts';
import { lk } from './link-texts';

export interface PhoneFact {
  connected: boolean;
  /** Set has been tapped: he is ready to play. */
  ready: boolean;
  dropped: boolean;
  /** The seat is held by a game controller, not a phone. */
  pad?: boolean;
}

export interface View {
  s: MenuState;
  f: Facts;
  teams: readonly MenuTeam[];
  pictures: Pictures;
  room: { code: string; url: string; qr: string };
  phones: readonly [PhoneFact, PhoneFact];
  /** The match behind the menus: the teams in the kits they wear, the score, the clock and the numbers. */
  match: { home: MenuTeam; away: MenuTeam; score: readonly [number, number]; half: 1 | 2; clock: string; numbers: MatchNumbers | null; after?: string } | null;
  lesson: Lesson | null;
  /** The level the picture is drawn at now (Auto picks one). */
  level: string;
  soundLabels: ReadonlyMap<string, string>;
  /** The Cup screen's own markup, once Cup mode is plugged in. */
  cupHtml: string | null;
  /** The break card: half time or the one before extra time, and the numbers of the match so far. */
  breakKind?: 'half' | 'extra';
  breakNumbers?: MatchNumbers | null;
}

/** A button. The focus is a class, so a phone, the keyboard and the mouse share one. */
export function button(v: View, id: string, label: string, cls = ''): string {
  const on = v.s.focus === id;
  return `<button type="button" tabindex="-1" data-f="${esc(id)}" class="${cx('btn', cls, on && 'f')}"><i class="nq"></i><span>${label}</span></button>`;
}

/** A choice: its name, and all its values side by side with the present one filled. Long ranges (the volumes) are a bar. */
export function choice(v: View, id: string, label: string, names: (value: string) => string, note = ''): string {
  const item = rowsOf(v.s, v.f).flat().find((i) => i.id === id);
  const values = item?.values ?? [];
  const now = valueOf(v.s, v.f, id);
  const on = v.s.focus === id;
  const level = values.length > 6;
  return `<div class="${cx('choice', on && 'f')}" data-f="${esc(id)}" role="group" aria-label="${esc(label)}"><i class="nq"></i><span class="what">${label}</span><span class="${cx('vals', level && 'level')}">${values
    .map((val) => `<button type="button" tabindex="-1" data-f="${esc(id)}" data-v="${esc(val)}" aria-pressed="${val === now}" class="${cx(val === now && 'on', level && Number(val) <= Number(now) && 'fill')}">${level ? '' : names(val)}</button>`)
    .join('')}</span>${note ? `<span class="note">${note}</span>` : ''}</div>`;
}

export const onOff = (x: string): string => (x === 'on' ? t.settings.on : t.settings.off);
export const isGraphics = (x: string): boolean => (GRAPHICS_CHOICES as readonly string[]).includes(x);
export const tabs = SETTINGS_TABS;

/** The line at the foot of a screen that says how to move. It names the phone's buttons once a phone is there. */
export const helpLine = (v: View): string => {
  const ready = v.phones.filter((p) => p.ready);
  // only game controllers: Cross and Circle, not the phone's OK and Back
  const text = ready.length === 0 ? t.help.keys : ready.every((p) => p.pad) ? lk.pad.help : t.help.phone;
  return `<p class="help">${text}</p>`;
};

/** A button that goes back, at the top of a screen, for the mouse; the keyboard and the phone have their own. */
export const heading = (text: string, sub = ''): string => `<header class="head"><h1>${text}</h1>${sub ? `<p>${sub}</p>` : ''}</header>`;
