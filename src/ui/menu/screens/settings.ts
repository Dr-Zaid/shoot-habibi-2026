/** Settings in five groups, and the picture of the controls. */
import { key } from '../art';
import { cx } from '../html';
import { t } from '../texts';
import { lk } from '../link-texts';
import { button, choice, heading, helpLine, onOff, tabs, type View } from '../view';

function page(v: View): string {
  const s = t.settings;
  const onoff = (id: string, label: string, note = ''): string => choice(v, id, label, onOff, note);
  switch (v.s.tab) {
    case 'match':
      return `${choice(v, 'lang', s.language, (x) => s.langNames[x as keyof typeof s.langNames])}${choice(v, 'half', t.setup.half, t.setup.minutes)}${choice(v, 'difficulty', t.setup.difficulty, (x) => t.setup.levels[x as keyof typeof t.setup.levels], `${t.setup.lines[v.s.options.difficulty]} ${t.setup.fair}`)}${v.f.playing === 'match' ? `<p class="soft">${s.nextMatch}</p>` : ''}`;
    case 'controls':
      return `${onoff('hints', s.hints)}${button(v, 'controls', s.seeControls, 'wide')}${v.f.playing === 'match' ? '' : button(v, 'lesson', s.lesson, 'wide')}<p class="soft">${s.tilt}</p>`;
    case 'picture':
      return `${choice(v, 'graphics', s.graphics, (x) => s.graphicsLevels[x as keyof typeof s.graphicsLevels] ?? x, v.f.graphics === 'Auto' && v.level ? s.graphicsAutoNow(s.graphicsLevels[v.level as keyof typeof s.graphicsLevels] ?? v.level) : s.graphicsAuto)}${choice(v, 'players', s.players, (x) => s.playerKinds[x as keyof typeof s.playerKinds])}${v.f.canZoom ? choice(v, 'zoom', s.zoom, (x) => s.zooms[x as keyof typeof s.zooms]) + choice(v, 'camera', s.camera, (x) => s.cameras[x as keyof typeof s.cameras]) : ''}${onoff('showFps', s.showFps)}${button(v, 'bench', s.bench, 'wide')}<p class="soft">${s.benchLine}</p>`;
    case 'sound':
      return v.f.sound.length === 0 ? `<p class="soft large">${s.soundNone}</p>` : v.f.sound.map((x) => choice(v, `sound:${x.id}`, v.soundLabels.get(x.id) ?? x.id, onOff)).join('') + `<p class="soft">${s.soundKey}</p>`;
    case 'access':
      return `${onoff('reducedMotion', s.reducedMotion)}${v.f.canRecolour ? onoff('safeMarkers', s.safeMarkers, s.safeMarkersLine) : ''}${onoff('bigHud', s.bigHud)}`;
  }
}

export function settings(v: View): string {
  const onTab = v.s.focus === 'tab';
  return (
    `<div class="shade"></div><div class="board tall">${heading(t.settings.heading)}<div class="${cx('tabs', onTab && 'f')}" data-f="tab" role="tablist">${tabs.map((x) => `<button type="button" role="tab" tabindex="-1" data-f="tab" data-v="${x}" aria-selected="${x === v.s.tab}" class="${cx(x === v.s.tab && 'on')}">${t.settings.tabs[x]}</button>`).join('')}</div>` +
    `<div class="page" data-k="${v.s.tab}">${page(v)}</div><div class="foot">${button(v, 'back', t.settings.done, 'big')}</div></div>${helpLine(v)}`
  );
}

/** Who made what. The crowd recording's licence asks for a credit players can see, with the licence and the word "edited": keep it. */
export function credits(v: View): string {
  const a = (href: string, text: string): string => `<a href="${href}" target="_blank" rel="noopener">${text}</a>`;
  const c = t.credits;
  const crowd = c.crowdBody(a('https://commons.wikimedia.org/wiki/File:WWS_FootballAustriavs.Sweden.ogg', c.recording), a('https://creativecommons.org/licenses/by/4.0/', 'CC BY 4.0'));
  const others = c.othersBody(a(`${import.meta.env.BASE_URL}assets/sound/LICENCES.txt`, c.notes));
  const code = c.codeBody(a('https://github.com/Dr-Zaid/shoot-habibi-2026', c.github));
  return `<div class="shade"></div><div class="board credits">${heading(c.heading, c.made)}<ul>
<li id="soundCredit"><b>${c.crowd}</b><span>${crowd}</span></li>
<li><b>${c.others}</b><span>${others}</span></li>
<li><b>${c.lettering}</b><span>${c.letteringBody}</span></li>
<li><b>${c.posters}</b><span>${c.postersBody}</span></li>
<li><b>${c.code}</b><span>${code}</span></li>
</ul><div class="foot">${button(v, 'back', t.credits.back, 'big')}</div></div>${helpLine(v)}`;
}

/**
 * The controls in two clear columns, Keyboard and Phone. The four kick keys and buttons mean one thing when you have the ball and another when
 * they have it: each row says both, in the words the phone's buttons show (src/input/labels.ts).
 */
export function controls(v: View): string {
  const c = t.controls;
  const dual: readonly (readonly [string, string, string])[] = [
    ['J', c.pass, c.press],
    ['K', c.shoot, `${c.tackleTap}<br>${c.slideHold}`],
    ['U', c.through, c.switch],
    ['I', c.long, `${c.help}<br><small>${c.helpHold}</small>`],
  ];
  const table = (first: (row: readonly [string, string, string]) => string): string =>
    `<table class="dual"><thead><tr><th></th><th>${c.attacking}</th><th>${c.defending}</th></tr></thead><tbody>${dual
      .map((r) => `<tr><td>${first(r)}</td><td><b>${r[1]}</b></td><td><b class="def">${r[2]}</b></td></tr>`)
      .join('')}</tbody></table>`;
  const line = (what: string, name: string, say = ''): string => `<li><span class="k">${what}</span><b>${name}</b>${say ? `<span>${say}</span>` : ''}</li>`;
  const keyboard =
    `<section class="kb"><h2>${c.keyboard}</h2>${table((r) => key(r[0]))}<ul class="plain">` +
    line(`${key('W')}${key('A')}${key('S')}${key('D')}`, c.move) +
    line(key('Shift'), c.sprint, c.sprintKeys) +
    line(key('C'), c.close, c.closeSay) +
    line(key('V'), c.camera, c.cameraSay) +
    line(key('Esc'), c.pause) +
    `</ul></section>`;
  const phoneCol =
    `<section class="ph"><h2>${c.phone}</h2>${table((r) => `<span class="pbtn">${r[1]}</span>`)}<ul class="plain">` +
    line(`<span class="pbtn">${c.stick}</span>`, c.move, c.moveSay) +
    line('<span class="pbtn">↗</span>', c.sprint, c.sprintTilt) +
    line('<span class="pbtn">↻</span>', c.feint, c.feintSay) +
    line('<span class="pbtn">❚❚</span>', c.pause, c.pauseSay) +
    line('<span class="pbtn">⟲</span>', c.recentre, c.recentreSay) +
    `</ul></section>`;
  return (
    `<div class="shade"></div><div class="board controls two">${heading(c.heading, c.dual)}<div class="cols">${keyboard}${phoneCol}</div>` +
    `<div class="foot">${button(v, 'back', c.back, 'big')}${v.f.playing === 'match' ? '' : button(v, 'lesson', c.lesson, 'big')}${button(v, 'gamepad', lk.controller, 'big')}</div></div>${helpLine(v)}`
  );
}
