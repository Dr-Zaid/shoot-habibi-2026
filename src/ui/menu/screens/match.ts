/** The screens around a match: pause, the result, and the words of the lesson. */
import { resolveKits } from '../../../render/kits';
import { crest, key, marks, painting, phone, shirt } from '../art';
import { cx, esc } from '../html';
import { nextAngle } from '../../../render/camera-angles';
import { getLang } from '../../lang';
import { LESSON_STEPS } from '../lesson';
import type { SideNumbers } from '../stats';
import { inkOn, type MenuTeam } from '../teams';
import { t } from '../texts';
import { lk } from '../link-texts';
import { button, helpLine, type View } from '../view';

const colours = (team: MenuTeam): string => `--bg:${team.kits.home.main};--ink:${inkOn(team.kits.home.main)}`;

/**
 * The camera's angle on the pause screen: one line, "Camera: TV", that goes to the next angle when pressed (a click, OK); left and right
 * step through them too (it is a choice in the menu machine).
 */
function cameraButton(v: View): string {
  const s = t.settings;
  const now = v.s.options.camera;
  const next = nextAngle(now);
  const on = v.s.focus === 'camera';
  return `<button type="button" tabindex="-1" data-f="camera" data-v="${next}" class="${cx('btn', 'cam', on && 'f')}"><i class="nq"></i><span>${s.camera}: <b>${s.cameras[now]}</b></span></button>`;
}

export function pause(v: View): string {
  const p = t.pause;
  const m = v.f.playing === 'match' ? v.match : null;
  const line = m ? `<p class="scoreline"><b>${esc(m.home.shortName)}</b><span>${m.score[0]} - ${m.score[1]}</span><b>${esc(m.away.shortName)}</b><em>${p.half(m.half)}, ${m.clock}</em></p>` : `<p class="scoreline"><em>${p.practice}</em></p>`;
  const sure = v.s.armed;
  const fs = v.f.fullscreen ? button(v, 'fullscreen', v.f.fullscreen === 'on' ? lk.exitFullscreen : lk.fullscreen) : '';
  const list = m
    ? `${button(v, 'resume', p.resume)}${v.f.canSubstitute ? button(v, 'subs', p.subs) : ''}${button(v, 'settings', p.settings)}${button(v, 'controls', p.controls)}${v.f.canZoom ? cameraButton(v) : ''}${fs}${button(v, 'restart', sure === 'restart' ? p.restartSure : p.restart, sure === 'restart' ? 'sure' : '')}${button(v, 'quit', sure === 'quit' ? p.quitSure : p.quit, sure === 'quit' ? 'sure' : '')}`
    : `${button(v, 'resume', p.resume)}${button(v, 'lesson', p.lesson)}${button(v, 'controls', p.controls)}${button(v, 'settings', p.settings)}${fs}${button(v, 'quit', p.quit)}`;
  return `<div class="shade left"></div><div class="pauseBox"><h1>${p.heading}</h1>${line}<nav class="list">${list}</nav></div>${helpLine(v)}`;
}

/**
 * The half-time card (and the one before extra time in the cup): the score, three numbers of the match so far, Second half (or Extra time)
 * and Substitutions. The match waits behind it; it starts by itself after 20 seconds with nobody pressing anything.
 */
export function halftime(v: View): string {
  const x = t.break;
  const m = v.match;
  if (!m) return '';
  const n = v.breakNumbers;
  const stat = (name: string, a: number, b: number, unit = ''): string => {
    const share = a + b === 0 ? 50 : (a / (a + b)) * 100;
    return `<div class="stat"><b>${a}${unit}</b><span>${name}</span><b>${b}${unit}</b><div class="tug" style="--s:${share.toFixed(1)}%"></div></div>`;
  };
  const numbers = n
    ? `<div class="stats" style="--a:${m.home.kits.home.main};--b:${m.away.kits.home.main}">${stat(x.shots, n.sides[0].shots, n.sides[1].shots)}${stat(x.onTarget, n.sides[0].onTarget, n.sides[1].onTarget)}${stat(x.possession, n.sides[0].possession, n.sides[1].possession, '%')}</div>`
    : '';
  const side = (team: MenuTeam): string => `<div class="hs" style="${colours(team)}"><div class="crestBox">${crest(team, v.pictures)}</div><b>${esc(team.shortName)}</b></div>`;
  const extra = v.breakKind === 'extra';
  return (
    `<div class="shade"></div><div class="board breakCard"><p class="kicker">${extra ? x.extra : x.half}</p><div class="final">${side(m.home)}<b id="breakScore">${m.score[0]} - ${m.score[1]}</b>${side(m.away)}</div>${numbers}` +
    `<div class="row">${button(v, 'secondHalf', extra ? x.extraGo : x.second, 'big')}${v.f.canSubstitute ? button(v, 'subs', x.subs, 'big') : ''}</div><p class="soft">${v.f.canSubstitute ? `${x.subsFree} ` : ''}${x.auto}</p></div>${helpLine(v)}`
  );
}

export function result(v: View): string {
  const r = t.result;
  const m = v.match;
  const n = m?.numbers;
  if (!m || !n) return '';
  const [a, b] = n.sides;
  const goals = (team: 0 | 1): string => `<ul class="goals">${n.goals.filter((g) => g.team === team).map((g) => `<li>${esc(g.name)}${g.ownGoal ? ` (${r.ownGoal})` : ''} <i>${g.minute}’</i></li>`).join('')}</ul>`;
  const side = (team: MenuTeam, i: 0 | 1): string => `<div class="rs ${i === 0 ? 'one' : 'two'}" style="${colours(team)}"><div class="crestBox">${crest(team, v.pictures)}</div><h2>${esc(team.name)}</h2></div>`;
  const stat = (name: string, pick: (s: SideNumbers) => number, unit = ''): string => {
    const x = pick(a);
    const y = pick(b);
    const share = x + y === 0 ? 50 : (x / (x + y)) * 100;
    return `<div class="stat"><b>${x}${unit}</b><span>${name}</span><b>${y}${unit}</b><div class="tug" style="--s:${share.toFixed(1)}%"></div></div>`;
  };
  const cards = (s: SideNumbers): string => `<b class="cards">${'<i class="yc"></i>'.repeat(Math.min(6, s.yellows))}${'<i class="rc"></i>'.repeat(Math.min(4, s.reds))}${s.yellows + s.reds === 0 ? '0' : ''}</b>`;
  const best = n.best;
  const facts = best ? [best.goals > 0 && r.goals(best.goals), best.saves > 0 && r.saves(best.saves), best.tackles > 0 && r.tackles(best.tackles), r.passesOf(best.passesDone)].filter(Boolean).slice(0, 3) : [];
  const bestTeam = best?.team === 1 ? m.away : m.home;
  return (
    `<div class="shade"></div><div class="resultBox"><div class="final">${side(m.home, 0)}<div class="sc"><em>${m.after ? esc(m.after) : r.heading}</em><b id="finalScore">${m.score[0]} - ${m.score[1]}</b></div>${side(m.away, 1)}</div>` +
    `<div class="under2">${goals(0)}<div class="stats" style="--a:${m.home.kits.home.main};--b:${m.away.kits.home.main}">${stat(r.shots, (s) => s.shots)}${stat(r.onTarget, (s) => s.onTarget)}${stat(r.possession, (s) => s.possession, '%')}${stat(r.passes, (s) => s.passesDone)}<div class="stat flat">${cards(a)}<span>${r.cards}</span>${cards(b)}</div></div>${goals(1)}</div>` +
    (best ? `<div class="best">${shirt(best.keeper ? keeperKit(m.home, m.away, best.team) : bestTeam.kits.home, best.number)}<div><em>${r.best}</em><b>${esc(best.name)}</b><span>${facts.join(getLang() === 'ar' ? '، ' : ', ')}</span></div></div>` : '') +
    `<div class="row">${v.f.cupMatch ? button(v, 'toCup', r.toCup, 'big') : `${button(v, 'rematch', r.rematch, 'big')}${button(v, 'changeTeams', r.changeTeams, 'big')}${button(v, 'menu', r.menu, 'big')}`}</div></div>${helpLine(v)}`
  );
}

/** The goalkeeper's kit of a side, as the match drew it (src/render/kits.ts picks it clear of both outfield kits). */
function keeperKit(home: MenuTeam, away: MenuTeam, team: 0 | 1) {
  const k = resolveKits(home, away);
  const kk = team === 0 ? k.homeKeeper : k.awayKeeper;
  return { main: kk.shirt, second: kk.shorts, numberColour: kk.number, pattern: 'plain' as const };
}

/** The card above the pitch during the lesson: what to do now, and which button it is. */
export function lesson(v: View): string {
  const l = v.lesson;
  if (!l) return '';
  const x = t.lesson;
  const onPhone = v.phones[0].connected;
  const words = l.step === 'run' && l.needSprint ? x.runSprint : l.step === 'tackle' && l.missed ? x.tackleMiss : x[l.step];
  const c = t.controls;
  const pad = l.step === 'tackle' ? { pass: c.press, shoot: c.tackle, through: c.switch, long: c.help } : { pass: c.pass, shoot: c.shoot, through: c.through, long: c.long };
  const lit = l.step === 'run' ? 'stick' : l.step === 'pass' ? 'pass' : 'shoot';
  const picture = onPhone
    ? phone(pad, lit, l.step === 'run')
    : `<div class="keys">${l.step === 'run' ? `${key('Shift', true)}${key('D', true)}` : `${key('D', true)}${key(l.step === 'pass' ? 'J' : 'K', true)}`}</div>`;
  const body = l.good
    ? `<div class="praise" data-k="g${l.index}"><b>${x.good[l.index] ?? x.good[0]}</b></div>`
    : `<div class="task" data-k="t${l.index}${l.needSprint}${l.missed}">${picture}<div><h2>${words.head}</h2><p>${onPhone ? words.phone : words.keyboard}</p></div></div>`;
  return `<div class="${cx('lessonCard', l.good && 'good')}">${marks(l.index + 1, LESSON_STEPS.length, 'prog')}${body}</div><button type="button" tabindex="-1" data-f="back" class="skipLesson">${onPhone ? x.skipPhone : `${x.skip} ${key('Esc')}`}</button>`;
}

export function lessonDone(v: View): string {
  const x = t.lesson;
  return `<div class="shade"></div><div class="sheet withArt"><div class="art">${painting(v, 'quick')}</div><div class="say"><h1>${x.doneHead}</h1><p>${x.doneBody}</p><div class="row">${button(v, 'quick', x.play, 'big')}${button(v, 'practice', x.practice, 'big')}${button(v, 'main', x.menu, 'big')}</div></div></div>${helpLine(v)}`;
}
