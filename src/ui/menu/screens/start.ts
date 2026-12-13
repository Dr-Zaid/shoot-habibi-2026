/** The first screens: the title, connecting a phone, the offer of the lesson, and the compact start card of an address with parameters. */
import { key, logo, painting } from '../art';
import { cx, esc } from '../html';
import { t } from '../texts';
import { lk } from '../link-texts';
import { button, helpLine, type View } from '../view';

export function title(v: View): string {
  const painted = v.pictures.get('menu/title.webp');
  return `<div class="shade left"></div>${painted ? `<div class="paint" style="background-image:url('${esc(painted)}')"></div>` : ''}<div class="titleBox">${logo()}<p class="pressKey"><i class="nq"></i>${t.title.press}</p></div>`;
}

/** The two places for phones. They fill when one joins. `names` adds the team each plays for. */
export function slots(v: View, names?: readonly [string, string]): string {
  return `<div class="slots">${v.phones
    .map((p, i) => {
      const line = p.connected ? (p.pad ? lk.pad.in : p.ready ? t.connect.in : t.connect.almost) : p.dropped ? t.connect.dropped : i === 0 ? t.connect.waiting : t.connect.waitingTwo;
      return `<div id="pill${i}" class="${cx('slot', `p${i + 1}`, p.connected && 'in', p.connected && p.ready && 'set', p.dropped && !p.connected && 'lost')}"><span class="gem">${i + 1}</span><span class="who"><b>${t.connect.player(i + 1)}${names ? ` (${esc(names[i as 0 | 1])})` : ''}</b> <span>${line}</span></span>${p.connected ? `<span class="burst" aria-hidden="true">${'<i class="nq"></i>'.repeat(10)}</span>` : ''}</div>`;
    })
    .join('')}</div>`;
}

/** The phone page's address, short enough to type: no "https://", no "?room=" (the page asks for the letters). */
export function shortAddress(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/\?.*$/, '').replace(/\/$/, '');
}

/** The code to scan. Never blank and never an endless wait: without a code it says what is wrong and what to do. */
export function codeCard(v: View, retry = ''): string {
  if (v.f.room === 'open')
    return `<div class="code"><div id="qr">${v.room.qr}</div><div class="letters"><span>${t.connect.code}</span><b id="roomCode">${esc(v.room.code)}</b></div><p class="addr" id="padAddress">${t.connect.orType} <b><bdi dir="ltr">${esc(shortAddress(v.room.url))}</bdi></b> ${t.connect.andCode}</p></div>`;
  if (v.f.room === 'searching') return `<div class="code none"><p class="wait">${t.connect.searching}<span class="dots"><i class="nq"></i><i class="nq"></i><i class="nq"></i></span></p></div>`;
  return `<div class="code none" id="noCode"><h2>${t.connect.slowHead}</h2><p>${t.connect.slow}</p>${retry}</div>`;
}

export function connect(v: View): string {
  const any = v.phones[0].connected || v.phones[1].connected;
  return `<div class="shade"></div><div class="split connect"><div class="say"><h1>${t.connect.heading}</h1><ol class="how">${t.connect.steps.map((x, i) => `<li><b>${i + 1}</b>${x}</li>`).join('')}</ol>${slots(v)}<div class="row">${button(v, 'play', any ? t.connect.go : t.connect.keyboard, 'big')}</div></div>${codeCard(v, button(v, 'retry', t.connect.retry, 'big'))}</div>${helpLine(v)}`;
}

export function welcome(v: View): string {
  const c = t.controls;
  const any = v.phones[0].connected || v.phones[1].connected;
  // each key once, with both its meanings: the same words the phone's buttons show when you have the ball and when they have it
  const keys: readonly (readonly [string, string])[] = [['WASD', c.move], ['J', `${c.pass} / ${c.press}`], ['K', `${c.shoot} / ${c.tackle}`], ['Shift', c.sprint]];
  const pad: readonly (readonly [string, string])[] = [['', c.move], ['', `${c.pass} / ${c.press}`], ['', `${c.shoot} / ${c.tackle}`], ['', c.sprintShort]];
  const four = (any ? pad : keys).map(([k, name]) => `<span>${any ? '<i class="nq"></i>' : key(k)}${name}</span>`).join('');
  return `<div class="shade"></div><div class="sheet withArt"><div class="art">${painting(v, 'practice')}</div><div class="say"><h1>${t.welcome.heading}</h1><p>${t.welcome.body}</p><div class="learn">${four}</div><p class="slash">${t.welcome.slash}</p><div class="row">${button(v, 'lesson', t.welcome.learn, 'big')}${button(v, 'skip', t.welcome.skip, 'big')}</div></div></div>${helpLine(v)}`;
}

/** ?mode=, ?seed= and the like: no menus, only the code and the way in. */
export function ready(v: View): string {
  const practice = v.f.playing === 'practice';
  const names = v.match ? ([v.match.home.shortName, v.match.away.shortName] as const) : undefined;
  return `<div class="shade"></div><div class="sheet readyCard">${logo()}<div class="readyMid">${codeCard(v)}<div class="say">${slots(v, names)}<div class="row">${button(v, 'start', practice ? t.ready.practice : t.ready.match, 'big')}</div><p class="soft">${t.ready.hint}</p></div></div></div>`;
}
