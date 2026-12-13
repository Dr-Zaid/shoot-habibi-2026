/** The main menu: four posters on the coffee shop's wall, and the place to scan a phone. */
import { logo, painting, type PosterName } from '../art';
import { cx, esc } from '../html';
import { quickTeams } from '../machine';
import { ct } from '../cup-texts';
import { t } from '../texts';
import { lk } from '../link-texts';
import { button, helpLine, type View } from '../view';
import { codeCard, slots } from './start';

/** `badge`: a word that shows whether or not the poster has the focus (a cup in progress). */
function card(v: View, id: PosterName, name: string, line: string, badge = ''): string {
  const f = v.s.focus === id;
  return `<button type="button" tabindex="-1" data-f="${id}" class="${cx('poster', id, f && 'f')}"><span class="pic">${painting(v, id)}</span><span class="foot">${badge ? `<em class="inCup">${badge}</em>` : ''}<b>${name}</b><span class="line">${line}</span></span><i class="nq pin"></i></button>`;
}

export function main(v: View): string {
  const o = v.s.options;
  const [h, a] = quickTeams(o, v.f.teams).map((id) => esc(v.teams.find((x) => x.id === id)?.name ?? ''));
  const any = v.phones[0].connected || v.phones[1].connected;
  return (
    `<div class="shade"></div><div class="mainTop">${logo()}</div><div class="tv" aria-hidden="true"><div class="glass"></div><i class="knob"></i><i class="knob"></i><i class="grille"></i></div>` +
    `<div class="wall">${card(v, 'quick', t.main.quick, `${t.main.versus(`<bdi>${h ?? ''}</bdi>`, `<bdi>${a ?? ''}</bdi>`)}<br>${t.main.quickLine(String(o.half), t.setup.levels[o.difficulty])}`)}${card(v, 'exhibition', t.main.exhibition, t.main.exhibitionLine)}${card(v, 'cup', t.main.cup, t.main.cupLine, v.f.cupWaiting !== undefined && v.f.cupWaiting !== null ? t.main.cupOn(ct.roundsLower[v.f.cupWaiting] ?? '') : '')}${card(v, 'practice', t.main.practice, t.main.practiceLine)}</div>` +
    `<aside class="${cx('phonesBox', any && 'any')}">${codeCard(v)}${slots(v)}</aside>` +
    `<nav class="under">${button(v, 'phones', t.main.phones)}${button(v, 'controls', t.main.controls)}${button(v, 'settings', t.main.settings)}${v.f.fullscreen ? button(v, 'fullscreen', v.f.fullscreen === 'on' ? lk.exitFullscreen : lk.fullscreen) : ''}${button(v, 'credits', t.main.credits)}</nav><p class="credit">${t.credits.short}</p>${helpLine(v)}`
  );
}
