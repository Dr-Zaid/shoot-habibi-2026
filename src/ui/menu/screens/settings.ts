/** Settings in five groups, and the picture of the controls. */
import { key, phone } from '../art';
import { cx } from '../html';
import { t } from '../texts';
import { button, choice, heading, helpLine, onOff, tabs, type View } from '../view';

function page(v: View): string {
  const s = t.settings;
  const onoff = (id: string, label: string, note = ''): string => choice(v, id, label, onOff, note);
  switch (v.s.tab) {
    case 'match':
      return `${choice(v, 'half', t.setup.half, t.setup.minutes)}${choice(v, 'difficulty', t.setup.difficulty, (x) => t.setup.levels[x as keyof typeof t.setup.levels], `${t.setup.lines[v.s.options.difficulty]} ${t.setup.fair}`)}${v.f.playing === 'match' ? `<p class="soft">${s.nextMatch}</p>` : ''}`;
    case 'controls':
      return `${onoff('hints', s.hints)}${button(v, 'controls', s.seeControls, 'wide')}${v.f.playing === 'match' ? '' : button(v, 'lesson', s.lesson, 'wide')}<p class="soft">${s.tilt}</p>`;
    case 'picture':
      return `${choice(v, 'graphics', s.graphics, (x) => x, v.f.graphics === 'Auto' && v.level ? s.graphicsAutoNow(v.level) : s.graphicsAuto)}${choice(v, 'players', s.players, (x) => s.playerKinds[x as keyof typeof s.playerKinds])}${v.f.canZoom ? choice(v, 'zoom', s.zoom, (x) => s.zooms[x as keyof typeof s.zooms]) : ''}${onoff('showFps', s.showFps)}${button(v, 'bench', s.bench, 'wide')}<p class="soft">${s.benchLine}</p>`;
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
  return `<div class="shade"></div><div class="board credits">${heading(t.credits.heading, t.credits.made)}<ul>
<li id="soundCredit"><b>Stadium crowd</b><span>Includes ${a('https://commons.wikimedia.org/wiki/File:WWS_FootballAustriavs.Sweden.ogg', 'a recording')} by Work With Sounds / Torsten Nilsson, ${a('https://creativecommons.org/licenses/by/4.0/', 'CC BY 4.0')}, edited.</span></li>
<li><b>Other sounds</b><span>Public domain recordings, listed one by one in ${a(`${import.meta.env.BASE_URL}assets/sound/LICENCES.txt`, 'the sound notes')}. Kicks, post and net are made in code.</span></li>
<li><b>Lettering</b><span>Lalezar and Rubik, SIL Open Font License 1.1.</span></li>
<li><b>Posters</b><span>Made for this game with an image model, then edited. Everyone in them is invented.</span></li>
<li><b>Code</b><span>${a('https://github.com/Dr-Zaid/shoot-habibi-2026', 'Open on GitHub')}, MIT licence. Built with three.js, PeerJS and Vite.</span></li>
</ul><div class="foot">${button(v, 'back', t.credits.back, 'big')}</div></div>${helpLine(v)}`;
}

export function controls(v: View): string {
  const c = t.controls;
  const say = c.say;
  const col = (head: string, cls: string, ids: readonly [keyof typeof say, string, string][]): string =>
    `<section class="${cls}"><h2>${head}</h2>${phone(
      cls === 'attack' ? { pass: c.pass, shoot: c.shoot, through: c.through, long: c.long } : { pass: c.press, shoot: c.tackle, through: c.switch, long: c.help },
    )}<dl>${ids.map(([id, name, k]) => `<div><dt>${key(k)}<b>${name}</b></dt><dd>${say[id]}</dd></div>`).join('')}</dl></section>`;
  return (
    `<div class="shade"></div><div class="board controls">${heading(c.heading)}<div class="cols">` +
    col(c.attack, 'attack', [['pass', c.pass, 'J'], ['shoot', c.shoot, 'K'], ['through', c.through, 'U'], ['long', c.long, 'I']]) +
    col(c.defence, 'defend', [['press', c.press, 'J'], ['tackle', c.tackle, 'K'], ['switch', c.switch, 'U'], ['help', c.help, 'I']]) +
    `</div><div class="always"><div>${key('W')}${key('A')}${key('S')}${key('D')}<b>${c.move}</b><span>${c.moveSay}</span></div><div>${key('Shift')}<b>${c.sprint}</b><span>${c.sprintPhone}</span></div><div><b>${c.feint}</b><span>${c.feintPhone}</span></div><div>${key('C')}<b>${c.close}</b></div><div>${key('Esc')}<b>${c.pause}</b></div></div>` +
    `<div class="foot">${button(v, 'back', c.back, 'big')}${v.f.playing === 'match' ? '' : button(v, 'lesson', c.lesson, 'big')}</div></div>${helpLine(v)}`
  );
}
