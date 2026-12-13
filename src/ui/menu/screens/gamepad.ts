/** Help's page for game controllers: what every button does, in the same two columns as the Keyboard and Phone page. */
import { t } from '../texts';
import { lk } from '../link-texts';
import { button, heading, helpLine, type View } from '../view';

export function gamepad(v: View): string {
  const c = t.controls;
  const g = lk.gamepad;
  const dual: readonly (readonly [string, string, string])[] = [
    [g.cross, c.pass, c.press],
    [g.square, c.shoot, `${c.tackleTap}<br>${c.slideHold}`],
    [g.triangle, c.through, c.switch],
    [g.circle, c.long, `${c.help}<br><small>${c.helpHold}</small>`],
  ];
  const table = `<table class="dual"><thead><tr><th></th><th>${c.attacking}</th><th>${c.defending}</th></tr></thead><tbody>${dual
    .map((r) => `<tr><td><span class="pbtn">${r[0]}</span></td><td><b>${r[1]}</b></td><td><b class="def">${r[2]}</b></td></tr>`)
    .join('')}</tbody></table>`;
  const line = (what: string, name: string, say = ''): string => `<li><span class="k"><span class="pbtn">${what}</span></span><b>${name}</b>${say ? `<span>${say}</span>` : ''}</li>`;
  const buttons = `<section class="kb"><h2>${g.buttons}</h2>${table}<p class="soft">${g.inMenus}</p></section>`;
  const more =
    `<section class="ph"><h2>${g.more}</h2><ul class="plain">` +
    line(g.leftStick, g.move, g.moveSay) +
    line(g.r2, g.sprint, g.sprintSay) +
    line(g.l2, g.close, g.closeSay) +
    line(g.r1, g.finesse, g.finesseSay) +
    line(g.l1, g.chip, g.chipSay) +
    line(g.rightStick, g.aim, g.aimSay) +
    line(g.view, g.camera, g.cameraSay) +
    line(g.options, g.pause) +
    `</ul></section>`;
  return `<div class="shade"></div><div class="board controls two gpad">${heading(g.heading, g.sub)}<div class="cols">${buttons}${more}</div><div class="foot">${button(v, 'back', c.back, 'big')}</div></div>${helpLine(v)}`;
}
