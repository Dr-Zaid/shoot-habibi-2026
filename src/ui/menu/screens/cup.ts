/**
 * Cup mode, not built yet: the place it plugs into. To plug it in, call `front.useCup(cup)` in src/host/main.ts with an object of this type.
 * The menus then show `html()` on the Cup screen, move the focus over `rows()`, and hand each press to `press`. To play one of the cup's
 * matches return `{ play: [home id, away id] }`: it is kicked off with the player's match settings, and `over` is told the score at full
 * time, after which the result screen has one button, back to the Cup screen.
 */
import { trophy } from '../art';
import { esc } from '../html';
import type { MatchNumbers } from '../stats';
import { t } from '../texts';
import { button, heading, helpLine, type View } from '../view';

export interface CupMode {
  /** The ids that can be pressed, row by row ("data-f" in the markup). The Back button is added by the menus. */
  rows(): readonly (readonly string[])[];
  /** The screen. Draw buttons with `button(view, id, label)` from ../view so the focus looks the same everywhere. */
  html(v: View): string;
  press(id: string): { play: readonly [string, string] } | null;
  over(score: readonly [number, number], numbers: MatchNumbers): void;
}

export function cup(v: View): string {
  const painted = v.pictures.get('menu/trophy.webp');
  const pot = painted ? `<img src="${esc(painted)}" alt="" />` : trophy();
  if (v.cupHtml !== null) return `<div class="shade"></div>${v.cupHtml}<div class="foot">${button(v, 'back', t.controls.back)}</div>${helpLine(v)}`;
  return `<div class="shade"></div><div class="split cupSoon"><div class="say">${heading(t.cup.heading)}<p class="stamp">${t.cup.soon}</p><p>${t.cup.body}</p><div class="row">${button(v, 'back', t.controls.back, 'big')}</div></div><div class="pot">${pot}</div></div>${helpLine(v)}`;
}
