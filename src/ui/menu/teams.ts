/**
 * What the menus show of a team: the list to choose from, three bars, the crest, and which kit each side wears. Pure: the pictures are
 * made in art.ts. Teams are data; nothing here names one.
 */
import { resolveKits } from '../../render/kits';
import type { Kit, Team, TeamPlayer } from '../../data/team';
import * as files from '../../data/teams';
import type { KitSide } from './options';
import { t as words } from './texts';

/** Fields newer team files may bring along. All optional, so an older file still works. */
export type MenuTeam = Team & { character?: string; tagline?: string; style?: unknown };

/** The teams to choose from: `TEAMS` when the team files export it, the two test teams until then. */
export function allTeams(source: Record<string, unknown> = files as unknown as Record<string, unknown>): MenuTeam[] {
  const list = source.TEAMS;
  if (Array.isArray(list) && list.length >= 2) return list as MenuTeam[];
  return [source.HOME_TEST, source.AWAY_TEST].filter(Boolean) as MenuTeam[];
}

export interface Bars {
  attack: number;
  midfield: number;
  defence: number;
}

const mean = (n: number[]): number => (n.length === 0 ? 0 : n.reduce((a, b) => a + b, 0) / n.length);

/** The three bars, 1 to 99, from the ratings of the eleven who start: each line by what that line is for. */
export function teamBars(t: Team): Bars {
  const eleven = t.players.slice(0, 11);
  const line = (positions: readonly string[], value: (p: TeamPlayer) => number): number[] => eleven.filter((p) => positions.includes(p.position)).map(value);
  const r = (p: TeamPlayer) => p.ratings;
  const front = line(['ST'], (p) => mean([r(p).shooting, r(p).shotPower, r(p).pace, r(p).dribbling]));
  const wings = line(['LM', 'RM'], (p) => mean([r(p).dribbling, r(p).pace, r(p).shooting]));
  const middle = line(['LM', 'CM', 'RM'], (p) => mean([r(p).passing, r(p).stamina, r(p).dribbling, r(p).tackling]));
  const back = line(['LB', 'CB', 'RB'], (p) => mean([r(p).tackling, r(p).strength, r(p).heading, r(p).pace]));
  const keeper = line(['GK'], (p) => r(p).goalkeeping);
  return {
    attack: Math.round(mean([mean(front), mean(front), mean(wings)])),
    midfield: Math.round(mean(middle)),
    defence: Math.round(mean([mean(back), mean(back), mean(keeper)])),
  };
}

/** Ten marks for a rating: the squads sit between about 45 and 95, so the marks are spread over that range and a difference can be seen. */
export function marksFor(rating: number): number {
  return Math.max(1, Math.min(10, Math.round((rating - 42) / 5)));
}

/** One line about how the team plays. Its own words when the file has them, else a true one from the bars. */
export function characterLine(team: MenuTeam): string {
  // the team file's own line is English; another language has its own for each team (texts-ar.ts `teamLines`)
  const own = words.teamLines[team.id] ?? team.character ?? team.tagline;
  if (typeof own === 'string' && own.trim() !== '') return own;
  const b = teamBars(team);
  const best = Math.max(b.attack, b.midfield, b.defence);
  if (best === b.attack) return words.teams.lines.attack;
  return best === b.midfield ? words.teams.lines.midfield : words.teams.lines.defence;
}

// ------------------------------------------------------------------ colours

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Relative luminance, 0 to 1 (WCAG). */
export function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export const MILK = '#fff6e4';
export const KOHL = '#2a0b1c';

/** The text colour that reads best on a team's colour. */
export const inkOn = (hex: string): string => (contrast(hex, KOHL) >= contrast(hex, MILK) ? KOHL : MILK);

/** The kit the other side wears: its first, or its second when the first clashes. The rule itself is the match's own (`resolveKits`). */
export function awayKitFor(home: Team, homeKit: KitSide, away: Team): KitSide {
  return resolveKits(wearing(home, homeKit), away).awayChanged ? 'away' : 'home';
}

/** The team wearing that kit: the rest of the game always draws `kits.home`, so the two are swapped in a copy. */
export function wearing(t: Team, side: KitSide): Team {
  return side === 'home' ? t : { ...t, kits: { home: t.kits.away, away: t.kits.home } };
}

export const kitOf = (t: Team, side: KitSide): Kit => t.kits[side];
