/**
 * Cup mode's screens (src/ui/menu/cup-mode.ts runs it): choosing a team, the bracket with the next match, going out, and the trophy. Each is a
 * function from the menus' `View` and the cup's own facts to markup; it decides nothing. The cup plugs into the menus through `CupMode`
 * (`front.useCup(cup)` in src/host/main.ts): the menus show `html()` on the Cup screen, move the focus over `rows()`, and hand each press
 * to `press`. To play one of the cup's matches `press` returns `{ play: [home id, away id], seed }`: it is kicked off as a knockout match
 * with the player's match settings, and `over` is told the score at full time, after which the result screen leads back to the Cup screen.
 */
import { crest, marks, teamShirt, trophy } from '../art';
import type { CupSave, TieResult } from '../cup-model';
import { ct } from '../cup-texts';
import { cx, esc } from '../html';
import type { MatchNumbers } from '../stats';
import { awayKitFor, characterLine, inkOn, marksFor, teamBars, type MenuTeam } from '../teams';
import { t } from '../texts';
import { button, heading, helpLine, type View } from '../view';

export interface CupMode {
  /** The ids that can be pressed, row by row ("data-f" in the markup). The Back button is added by the menus. */
  rows(): readonly (readonly string[])[];
  /** The screen. Draw buttons with `button(view, id, label)` from ../view so the focus looks the same everywhere. */
  html(v: View): string;
  /** A press. `seed`, when given, is the match's own seed (the cup's ties are reproducible). */
  press(id: string): { play: readonly [string, string]; seed?: number } | null;
  over(score: readonly [number, number], numbers: MatchNumbers): void;
  /** The cup as saved (src/ui/menu/cup-mode.ts has it): the main menu shows a cup in progress. */
  readonly state?: CupSave | null;
}

export function cup(v: View): string {
  const painted = v.pictures.get('menu/trophy.webp');
  const pot = painted ? `<img src="${esc(painted)}" alt="" />` : trophy();
  if (v.cupHtml !== null) return `<div class="shade"></div>${v.cupHtml}<div class="foot cupFoot">${button(v, 'back', t.controls.back)}</div>${helpLine(v)}`;
  return `<div class="shade"></div><div class="split cupSoon"><div class="say">${heading(t.cup.heading)}<p class="stamp">${t.cup.soon}</p><p>${t.cup.body}</p><div class="row">${button(v, 'back', t.controls.back, 'big')}</div></div><div class="pot">${pot}</div></div>${helpLine(v)}`;
}

// ------------------------------------------------------------------ what the cup hands the screens

export interface BracketTie {
  round: number;
  index: number;
  home: MenuTeam | null;
  away: MenuTeam | null;
  result: TieResult | null;
  /** The player's team is in it. */
  yours: boolean;
  /** It is the player's next match. */
  next: boolean;
  /** The computer is working it out now. */
  busy: boolean;
}

export interface CupFacts {
  you: MenuTeam;
  ties: BracketTie[];
  /** The player's next match: the round, the opponent (null while not known), whether it can start, whether he left it unfinished. */
  next: { round: number; opp: MenuTeam | null; ready: boolean; left: boolean } | null;
  /** The match just played, for the stamp on the card. */
  just: { round: number; won: boolean } | null;
  /** "Start a new cup" was pressed once. */
  armed: boolean;
}

const colours = (hex: string): string => `--bg:${hex};--ink:${inkOn(hex)}`;
const trophyPic = (v: View): string => {
  const painted = v.pictures.get('menu/trophy.webp');
  return painted ? `<img src="${esc(painted)}" alt="" />` : trophy();
};

/** "2-1", "1-1 a.e.t." and "4-3 pens" for a tie, from either side's view (`flip`: the away side first). */
export function resultWords(r: TieResult, flip = false): { score: string; extra: string } {
  const [a, b] = flip ? [r.score[1], r.score[0]] : r.score;
  const pens = r.pens ? (flip ? ct.bracket.pens(r.pens[1], r.pens[0]) : ct.bracket.pens(r.pens[0], r.pens[1])) : '';
  return { score: `${a}-${b}`, extra: pens || (r.extra ? ct.bracket.aet : '') };
}

// ------------------------------------------------------------------ choosing the team

/** The team select's look, for one player: the focused team on the left in its colours, the cup on the right, the eight crests below. */
export function cupPick(v: View, focusId: string, onePlayer: boolean): string {
  const team = v.teams.find((x) => `cupTeam:${x.id}` === focusId) ?? v.teams[0]!;
  const b = teamBars(team);
  const bar = (name: string, n: number): string => `<div class="bar"><span>${name}</span>${marks(marksFor(n), 10)}<b>${n}</b></div>`;
  const o = v.s.options;
  const left =
    `<section class="half one" style="${colours(team.kits.home.main)}"><div class="in"><p class="whose">${ct.pick.whose}</p><div class="kitRow"><div class="crestBox" data-k="${esc(team.id)}">${crest(team, v.pictures)}</div><div class="bigShirt" data-k="s${esc(team.id)}">${teamShirt(team, 'home', 10)}</div></div>` +
    `<h2 data-k="n${esc(team.id)}">${esc(team.name)}</h2><p class="char">${esc(characterLine(team))}</p><div class="bars">${bar(t.teams.attack, b.attack)}${bar(t.teams.midfield, b.midfield)}${bar(t.teams.defence, b.defence)}</div></div></section>`;
  const right =
    `<section class="half two cupSide"><div class="in"><div class="cupPot">${trophyPic(v)}</div><h2>${ct.pick.title}</h2><p class="char">${ct.pick.body}</p>` +
    `<p class="cupSet">${ct.pick.settings(o.half, t.setup.levels[o.difficulty])}</p>${onePlayer ? `<p class="cupNote">${ct.pick.onePlayer}</p>` : ''}</div></section>`;
  const strip = v.teams
    .map((x) => `<button type="button" tabindex="-1" data-f="cupTeam:${esc(x.id)}" aria-label="${esc(x.name)}" class="${cx('pick', focusId === `cupTeam:${x.id}` && 'f')}">${crest(x, v.pictures)}</button>`)
    .join('');
  return `<div class="halves cupHalves">${left}${right}</div><div class="strip" style="--n:${v.teams.length}">${strip}</div>`;
}

// ------------------------------------------------------------------ the bracket

/** Where each tie's box is in the bracket (rem, from its top left): x of the column, top of the box. */
const COL_X = [0, 30.5, 61] as const;
const BOX_W = 28;
const ROW_H = 4.6;
const TOPS: readonly (readonly number[])[] = [[0, 13, 26, 39], [6.5, 32.5], [19.5]];

function teamRow(v: View, team: MenuTeam | null, goals: string, state: 'win' | 'lose' | '', you: boolean): string {
  if (!team) return `<div class="tm tbd"><span class="cr"><i class="nq"></i></span><b>${ct.bracket.tbd}</b><i class="gs"></i></div>`;
  return `<div class="${cx('tm', state, you && 'you')}"><span class="cr">${crest(team, v.pictures)}</span><b class="${cx(team.name.length > 17 && 'long')}">${esc(team.name)}</b><i class="gs">${goals}</i></div>`;
}

function tieBox(v: View, tie: BracketTie): string {
  const r = tie.result;
  const st = (side: 0 | 1): 'win' | 'lose' | '' => (r ? (r.winner === side ? 'win' : 'lose') : '');
  const g = (side: 0 | 1): string => (r ? `${r.score[side]}${r.pens ? `<sup>${r.pens[side]}</sup>` : ''}` : '');
  const tag = r ? resultWords(r).extra : tie.busy ? ct.bracket.playing : '';
  const x = COL_X[tie.round]!;
  const top = TOPS[tie.round]![tie.index]!;
  return (
    `<div class="${cx('tie', tie.next && 'next', tie.yours && 'mine', tie.busy && 'busy', r && 'done')}" style="left:${x}rem;top:${top}rem" data-k="t${tie.round}${tie.index}${r ? 'r' : ''}">` +
    `${teamRow(v, tie.home, g(0), st(0), isYou(tie, 0))}${teamRow(v, tie.away, g(1), st(1), isYou(tie, 1))}` +
    `${tag ? `<span class="tag">${tag}</span>` : ''}</div>`
  );
}

/** Set by the bracket before drawing: the player's team id, so a row can be marked as his. */
let youId = '';
const isYou = (tie: BracketTie, side: 0 | 1): boolean => (side === 0 ? tie.home : tie.away)?.id === youId;

/** The lines between the rounds: grey while the winner is not known, filled in saffron from the winner's row once he is. */
function lines(ties: readonly BracketTie[]): string {
  const at = (round: number, index: number) => ties.find((x) => x.round === round && x.index === index);
  let base = '';
  let fill = '';
  for (let round = 0; round < 2; round++) {
    for (let index = 0; index < TOPS[round]!.length; index++) {
      const tie = at(round, index);
      const top = TOPS[round]![index]!;
      const x0 = COL_X[round]! + BOX_W;
      const x1 = COL_X[round + 1]!;
      const mid = (x0 + x1) / 2;
      const tTop = TOPS[round + 1]![Math.floor(index / 2)]!;
      const yt = tTop + ROW_H / 2 + (index % 2) * ROW_H;
      const ys = tie?.result ? top + ROW_H / 2 + tie.result.winner * ROW_H : top + ROW_H;
      const d = `M${x0} ${ys}H${mid}V${yt}H${x1}`;
      base += `<path d="M${x0} ${top + ROW_H}H${mid}V${yt}H${x1}"/>`;
      if (tie?.result) fill += `<path class="on" pathLength="1" d="${d}" data-k="l${round}${index}"/>`;
    }
  }
  const final = at(2, 0);
  const fx = COL_X[2] + BOX_W / 2;
  const ft = TOPS[2]![0]!;
  base += `<path d="M${fx} ${ft}V${ft - 2.6}"/>`;
  if (final?.result) fill += `<path class="on" pathLength="1" d="M${fx} ${ft}V${ft - 2.6}" data-k="lf"/>`;
  return `<svg class="lines" viewBox="0 0 89 52" aria-hidden="true"><g class="base">${base}</g><g class="fill">${fill}</g></svg>`;
}

export function cupBracket(v: View, f: CupFacts): string {
  youId = f.you.id;
  const n = f.next;
  const o = v.s.options;
  const heads = ct.rounds.map((name, r) => `<b class="colHead" style="left:${COL_X[r]}rem">${r === 2 ? name : `${name}s`}</b>`).join('');
  const champ = f.ties.find((x) => x.round === 2)?.result ? f.ties.find((x) => x.round === 2)! : null;
  const winner = champ?.result ? (champ.result.winner === 0 ? champ.home : champ.away) : null;
  const bracket = `<div class="bkt">${heads}<div class="bktPot${winner ? ' won' : ''}">${trophyPic(v)}</div>${lines(f.ties)}${f.ties.map((tie) => tieBox(v, tie)).join('')}</div>`;
  let card = '';
  if (n) {
    const opp = n.opp;
    const kit = o.kit;
    const shirtOf = (team: MenuTeam, side: 'home' | 'away') => `<div class="cs">${teamShirt(team, side)}</div>`;
    const oppKit = opp ? awayKitFor(f.you, kit, opp) : 'home';
    const side = (team: MenuTeam | null, k: 'home' | 'away', mine: boolean) =>
      team
        ? `<div class="${cx('nm', mine && 'mine')}" style="${colours(team.kits[k].main)}"><div class="crestBox">${crest(team, v.pictures)}</div>${shirtOf(team, k)}<b>${esc(team.name)}</b></div>`
        : `<div class="nm tbd"><div class="crestBox"><i class="nq"></i></div><b>${ct.bracket.tbd}</b></div>`;
    const stamp = f.just ? `<p class="stamp cupStamp">${ct.bracket.through[f.just.round]}</p>` : '';
    const note = n.left ? `<p class="cupNote">${ct.bracket.left}</p>` : !n.ready ? `<p class="cupNote wait">${ct.bracket.waitingLine}</p>` : `<p class="cupSet">${ct.pick.settings(o.half, t.setup.levels[o.difficulty])} ${ct.bracket.draw}</p>`;
    card =
      `<aside class="nextCard"><em>${ct.bracket.next}</em><h2>${ct.rounds[n.round]}</h2>${stamp}<div class="vs">${side(f.you, kit, true)}<i class="v">${ct.bracket.versus}</i>${side(opp, oppKit, false)}</div>${note}` +
      `<div class="row">${button(v, 'cupPlay', n.ready ? ct.bracket.kickOff : ct.bracket.waiting, cx('big', !n.ready && 'idle'))}</div><div class="row small">${button(v, 'cupNew', f.armed ? ct.bracket.newCupSure : ct.bracket.newCup, f.armed ? 'sure' : '')}</div></aside>`;
  }
  return `<div class="cupBoard">${heading(ct.heading)}${bracket}${card}</div>`;
}

// ------------------------------------------------------------------ out, and the trophy

export interface OutFacts {
  you: MenuTeam;
  by: MenuTeam;
  round: number;
  /** How he went out, in words: "Italy won 2-1." */
  line: string;
  /** The cup's winner, once the rest of it has been played. */
  champion: MenuTeam | null;
}

export function cupOut(v: View, f: OutFacts): string {
  const later = f.champion ? ct.out.champion(f.champion.name) : ct.out.stillGoing;
  return (
    `<div class="split cupOut"><div class="say">${heading(ct.out.heading)}<p class="big">${esc(f.line)}</p><p>${ct.out.jokes[f.round] ?? ct.out.kind}</p><p class="soft">${ct.out.kind}</p><p class="soft later">${esc(later)}</p>` +
    `<div class="row">${button(v, 'cupAgain', ct.out.again, 'big')}</div></div>` +
    `<div class="outPot"><div class="glass">${trophyPic(v)}</div><div class="crestBox">${crest(f.you, v.pictures)}</div><p class="stamp">${ct.out.stamp}</p></div></div>`
  );
}

export interface ChampionFacts {
  you: MenuTeam;
  road: { round: number; opp: MenuTeam; score: string; extra: string }[];
  top: { name: string; goals: number; number: number | null } | null;
}

/** Confetti in the palette: a fixed scatter (the same each time), falling at different speeds. */
function confetti(): string {
  const colours = ['#b4122e', '#ffb51f', '#fff6e4', '#1fa36b', '#ffb51f', '#b4122e'];
  let out = '';
  for (let i = 0; i < 46; i++) {
    const x = (i * 37.3) % 100;
    const d = 2.6 + ((i * 7) % 11) / 4;
    const delay = -((i * 13) % 29) / 7;
    const w = 0.7 + (i % 3) * 0.35;
    out += `<i style="left:${x.toFixed(1)}%;--d:${d.toFixed(2)}s;--w:${w.toFixed(2)}rem;animation-delay:${delay.toFixed(2)}s;background:${colours[i % colours.length]};--r:${(i * 47) % 360}deg"></i>`;
  }
  return `<div class="confetti" aria-hidden="true">${out}</div>`;
}

export function cupChampion(v: View, f: ChampionFacts): string {
  const k = f.you.kits.home;
  const road = f.road.map((r) => `<li><em>${ct.rounds[r.round]}</em><span class="cr">${crest(r.opp, v.pictures)}</span><b>${esc(r.opp.name)}</b><i>${r.score}${r.extra ? ` <small>${r.extra}</small>` : ''}</i></li>`).join('');
  const top = f.top
    ? `<div class="topMan">${teamShirt(f.you, 'home', f.top.number ?? undefined)}<div><em>${ct.champion.top}</em><b>${esc(f.top.name)}</b><span>${ct.champion.goals(f.top.goals)}</span></div></div>`
    : `<div class="topMan none"><div><em>${ct.champion.top}</em><span>${ct.champion.nobody}</span></div></div>`;
  return (
    `${confetti()}<div class="champ" style="${colours(k.main)}"><div class="podium"><div class="bigPot">${trophyPic(v)}</div><div class="crestBox">${crest(f.you, v.pictures)}</div></div>` +
    `<div class="say">${heading(ct.champion.heading)}<p class="big">${esc(ct.champion.line(f.you.name))}</p><h3>${ct.champion.road}</h3><ol class="road">${road}</ol>${top}<div class="row">${button(v, 'cupAgain', ct.champion.again, 'big')}</div></div></div>`
  );
}
