/** Choosing the teams, the match settings and the line-up. */
import { FORMATIONS } from '../../../sim/formations';
import { crest, marks, shirt, teamShirt } from '../art';
import { cx, esc } from '../html';
import { pickSide } from '../machine';
import { t } from '../texts';
import { awayKitFor, characterLine, inkOn, marksFor, teamBars, type MenuTeam } from '../teams';
import { button, choice, heading, helpLine, type View } from '../view';

const colours = (hex: string): string => `--bg:${hex};--ink:${inkOn(hex)}`;

function half(v: View, side: 0 | 1): string {
  const team = v.teams[v.s.pick.cursor[side]];
  if (!team) return '';
  const two = v.f.phones[1];
  const ready = v.s.pick.ready[side];
  const turn = two || pickSide(v.s.pick, v.f, 0) === side;
  const b = teamBars(team);
  const bar = (name: string, n: number): string => `<div class="bar"><span>${name}</span>${marks(marksFor(n), 10)}<b>${n}</b></div>`;
  const label = two ? t.teams.player(side + 1) : side === 0 ? t.teams.yours : t.teams.theirs;
  return `<section class="${cx('half', side === 0 ? 'one' : 'two', !turn && !ready && 'later', ready && 'ready')}" style="${colours(team.kits.home.main)}"><div class="in"><p class="whose">${label}${ready ? `<em>${t.teams.ready}</em>` : ''}</p><div class="kitRow"><div class="crestBox" data-k="${esc(team.id)}">${crest(team, v.pictures)}</div><div class="bigShirt" data-k="s${esc(team.id)}">${teamShirt(team, 'home', 10)}</div></div><h2 data-k="n${esc(team.id)}">${esc(team.name)}</h2><p class="char">${esc(characterLine(team))}</p><div class="bars">${bar(t.teams.attack, b.attack)}${bar(t.teams.midfield, b.midfield)}${bar(t.teams.defence, b.defence)}</div></div></section>`;
}

export function teams(v: View): string {
  const two = v.f.phones[1];
  const side = pickSide(v.s.pick, v.f, 0);
  const at = (i: number, s: 0 | 1): boolean => v.s.pick.cursor[s] === i && (two || s === side || v.s.pick.ready[s]);
  return (
    `<div class="halves">${half(v, 0)}${half(v, 1)}</div>` +
    `<div class="strip" style="--n:${v.teams.length}">${v.teams
      .map((team, i) => {
        const one = at(i, 0);
        const other = at(i, 1);
        return `<button type="button" tabindex="-1" data-f="team:${esc(team.id)}" aria-label="${esc(team.name)}" class="${cx('pick', ((two && (one || other)) || (!two && v.s.pick.cursor[side] === i)) && 'f')}">${crest(team, v.pictures)}${one ? '<i class="nq c1">1</i>' : ''}${other ? `<i class="nq c2">${two ? 2 : ''}</i>` : ''}</button>`;
      })
      .join('')}</div>${helpLine(v)}`
  );
}

/** The two chosen teams in the kits they will wear. */
function chosen(v: View): { home: MenuTeam; away: MenuTeam; kits: ['home' | 'away', 'home' | 'away'] } {
  const home = v.teams[v.s.pick.cursor[0]] ?? v.teams[0]!;
  const away = v.teams[v.s.pick.cursor[1]] ?? v.teams[1]!;
  const kit = v.s.options.kit;
  return { home, away, kits: [kit, awayKitFor(home, kit, away)] };
}

export function setup(v: View): string {
  const { home, away, kits } = chosen(v);
  const side = (team: MenuTeam, i: 0 | 1): string => `<div class="side" style="${colours(team.kits[kits[i]].main)}">${teamShirt(team, kits[i], 10)}<b>${esc(team.name)}</b></div>`;
  const o = v.s.options;
  return (
    `<div class="shade"></div><div class="split setup"><div class="fixture">${side(home, 0)}<i class="v">v</i>${side(away, 1)}</div>` +
    `<div class="board">${heading(t.setup.heading)}${choice(v, 'half', t.setup.half, t.setup.minutes)}${choice(v, 'difficulty', t.setup.difficulty, (x) => t.setup.levels[x as keyof typeof t.setup.levels], t.setup.lines[o.difficulty])}${choice(v, 'kit', t.setup.kit, (x) => (x === 'home' ? t.setup.home : t.setup.away))}` +
    `<div class="row">${button(v, 'kickOff', t.setup.kickOff, 'big')}${button(v, 'lineup', t.setup.lineup, 'big')}</div></div></div>${helpLine(v)}`
  );
}

export function lineup(v: View): string {
  const { home, away, kits } = chosen(v);
  const team = v.s.side === 0 ? home : away;
  const kit = team.kits[kits[v.s.side]];
  // the shape of open play, spread over the whole drawing, attacking to the right; the keeper (the first) stands on his line
  const spots = FORMATIONS[team.formation].play;
  const men = spots
    .map((p, i) => {
      const m = team.players[i]!;
      return `<div class="man" style="--x:${i === 0 ? 6 : (25 + p.depth * 61).toFixed(1)};--y:${(50 - p.wide * 37).toFixed(1)}">${shirt(i === 0 ? { ...kit, main: '#8d9aa6', second: '#1b2a41', numberColour: '#101418', pattern: 'plain' } : { ...kit, pattern: 'plain' }, m.number)}<b>${esc(m.name)}</b></div>`;
    })
    .join('');
  return (
    `<div class="shade"></div><div class="lineup"><div class="lineHead">${heading(t.lineup.heading)}<div class="row">${button(v, 'side0', esc(home.name), v.s.side === 0 ? 'on' : '')}${button(v, 'side1', esc(away.name), v.s.side === 1 ? 'on' : '')}</div></div>` +
    `<div class="pitch" data-k="${esc(team.id)}${v.s.side}"><svg viewBox="0 0 105 68" preserveAspectRatio="none" aria-hidden="true"><g fill="none" stroke="#fff6e4" stroke-opacity=".5" stroke-width=".4"><path d="M1 1H104V67H1Z M52.5 1V67"/><circle cx="52.5" cy="34" r="9.15"/><path d="M1 13.8H17.5V54.2H1 M104 13.8H87.5V54.2H104 M1 24.8H6.5V43.2H1 M104 24.8H98.5V43.2H104"/></g></svg>${men}</div>` +
    `<div class="benchRow"><b>${t.lineup.bench}</b>${team.players.slice(11).map((m) => `<span><i>${m.number}</i><bdi>${esc(m.name)}</bdi></span>`).join('')}</div><div class="foot">${button(v, 'back', t.lineup.back)}</div></div>${helpLine(v)}`
  );
}
