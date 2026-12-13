/**
 * The menus' own drawings, as SVG text: shirts, the stand-in crest, the four posters, the phone and the keys. All original, drawn for this
 * game. The repeated mark is the nuqta, the rhombic dot of Arabic calligraphy: it is the dot on the logo's i, the focus mark, and the unit
 * the ratings are counted in.
 */
import type { Kit, Team } from '../../data/team';
import logoSvg from './logo.svg?raw';
import { esc } from './html';
import { inkOn, kitOf, type MenuTeam } from './teams';
import type { KitSide } from './options';
import type { Pictures } from './pictures';

export const logo = (): string => `<div class="logo">${logoSvg}</div>`;

/** `n` of `of` marks filled in. */
export function marks(n: number, of: number, cls = ''): string {
  let out = '';
  for (let i = 0; i < of; i++) out += `<i class="nq${i < n ? ' on' : ''}" style="--i:${i}"></i>`;
  return `<span class="marks ${cls}" aria-hidden="true">${out}</span>`;
}

// ------------------------------------------------------------------ kit and crest

const SHIRT = 'M66 22 L30 38 L6 84 L38 102 L50 84 L50 184 Q100 194 150 184 L150 84 L162 102 L194 84 L170 38 L134 22 Q100 46 66 22Z';

function pattern(k: Kit): string {
  const c = k.second;
  switch (k.pattern as string) {
    case 'stripes':
      return [62, 90, 118].map((x) => `<rect x="${x}" y="0" width="14" height="200" fill="${c}"/>`).join('') + `<rect x="34" y="0" width="14" height="200" fill="${c}"/><rect x="146" y="0" width="14" height="200" fill="${c}"/>`;
    case 'hoops':
      return [52, 88, 124, 160].map((y) => `<rect x="0" y="${y}" width="200" height="18" fill="${c}"/>`).join('');
    case 'halves':
      return `<rect x="100" y="0" width="100" height="200" fill="${c}"/>`;
    case 'sash':
      return `<path d="M40 20 L74 20 L164 190 L126 196Z" fill="${c}"/>`;
    case 'pinstripes':
      return [42, 58, 74, 90, 106, 122, 138, 154].map((x) => `<rect x="${x}" y="0" width="4" height="200" fill="${c}"/>`).join('');
    case 'chevrons':
      return [-10, 42, 94, 146].map((y) => `<path d="M0 ${y} L100 ${y + 62} L200 ${y} V${y + 26} L100 ${y + 88} L0 ${y + 26}Z" fill="${c}"/>`).join('');
    case 'gradient':
      return [0, 1, 2, 3, 4, 5, 6, 7].map((i) => `<rect x="0" y="${56 + i * 17}" width="200" height="18" fill="${c}" opacity="${((i + 1) / 8).toFixed(2)}"/>`).join('');
    default:
      return '';
  }
}

/** The shirt of a kit, with a number when there is one. */
export function shirt(k: Kit, number?: number): string {
  // the same markup for the same shirt, so `patch` leaves it alone
  const key = `c${k.main.slice(1)}${k.second.slice(1)}${k.pattern}`;
  return `<svg class="shirt" viewBox="0 0 200 200" aria-hidden="true"><defs><clipPath id="${key}"><path d="${SHIRT}"/></clipPath></defs><g clip-path="url(#${key})"><rect width="200" height="200" fill="${k.main}"/>${pattern(k)}<path d="M150 84 L150 190 L120 190 Q138 130 132 60Z" fill="#2a0b1c" opacity=".13"/><path d="M6 84 L38 102 M194 84 L162 102" stroke="${k.second}" stroke-width="14"/><path d="M66 22 Q100 46 134 22" fill="none" stroke="${k.second}" stroke-width="13"/></g><path d="${SHIRT}" fill="none" stroke="#2a0b1c" stroke-width="6" stroke-linejoin="round"/>${number === undefined ? '' : `<text x="100" y="136" text-anchor="middle" class="shirtNo" fill="${k.numberColour}" stroke="${k.main}">${number}</text>`}</svg>`;
}

/** A plain badge in the team's colours, for a team with no crest file (or until it has loaded). */
export function badge(team: Team): string {
  const k = team.kits.home;
  const ink = inkOn(k.main);
  return `<svg class="badge" viewBox="0 0 120 140" aria-hidden="true"><path d="M60 4 L114 20 V72 Q110 116 60 136 Q10 116 6 72 V20Z" fill="${k.second}" stroke="#2a0b1c" stroke-width="5" stroke-linejoin="round"/><path d="M60 16 L103 29 V72 Q99 107 60 124 Q21 107 17 72 V29Z" fill="${k.main}"/><text x="60" y="84" text-anchor="middle" class="badgeText" fill="${ink}">${esc(team.shortName)}</text><path d="M60 96 L67 103 L60 110 L53 103Z" fill="${ink}"/></svg>`;
}

export function crest(team: MenuTeam, pictures: Pictures): string {
  const url = pictures.get(`crests/${team.id}.svg`);
  return url ? `<img class="badge" src="${esc(url)}" alt="" />` : badge(team);
}

export const teamShirt = (team: Team, side: KitSide, number?: number): string => shirt(kitOf(team, side), number);

// ------------------------------------------------------------------ the four posters

const BALL = (x: number, y: number, r: number, turn = 0): string => {
  const p = (q: number, deg: number): string => {
    const a = ((deg + turn) * Math.PI) / 180;
    return `${(x + r * q * Math.sin(a)).toFixed(1)} ${(y - r * q * Math.cos(a)).toFixed(1)}`;
  };
  const five = [0, 72, 144, 216, 288];
  return (
    `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff6e4" stroke="#2a0b1c" stroke-width="${(r * 0.09).toFixed(1)}"/>` +
    `<path fill="#2a0b1c" d="M${five.map((d) => p(0.36, d)).join('L')}Z"/>` +
    five.map((d) => `<path d="M${p(0.36, d)}L${p(0.72, d)}" stroke="#2a0b1c" stroke-width="${(r * 0.08).toFixed(1)}"/><path fill="#2a0b1c" d="M${p(0.98, d - 21)}L${p(0.8, d - 12)}L${p(0.72, d)}L${p(0.8, d + 12)}L${p(0.98, d + 21)}Z"/>`).join('')
  );
};

const CUP = (x: number, y: number, s: number): string =>
  `<g transform="translate(${x} ${y}) scale(${s})" stroke="#2a0b1c" stroke-width="5" stroke-linejoin="round"><path d="M-46 -52 H-70 Q-74 -2 -32 10 L-34 -4 Q-58 -12 -56 -38 H-44Z M46 -52 H70 Q74 -2 32 10 L34 -4 Q58 -12 56 -38 H44Z" fill="#e08c00"/><path d="M-50 -66 H50 Q52 12 12 30 V54 H34 V74 H-34 V54 H-12 V30 Q-52 12 -50 -66Z" fill="#ffb51f"/><path d="M-30 -54 Q-30 0 -8 16" fill="none" stroke="#fff6e4" stroke-width="8" stroke-linecap="round"/><path d="M-46 74 H46 V96 H-46Z" fill="#b4122e"/><path d="M0 -40 L14 -24 L0 -8 L-14 -24Z" fill="#fff6e4"/></g>`;

export type PosterName = 'quick' | 'exhibition' | 'cup' | 'practice';

/** The drawn posters: shown at once, and for good when there is no painted one. */
function poster(name: PosterName, home: Team, away: Team): string {
  const art: Record<PosterName, string> = {
    quick:
      `<rect width="300" height="400" fill="#ffb51f"/>` +
      Array.from({ length: 14 }, (_, i) => `<path d="M150 150 L${(150 + 420 * Math.cos((i * Math.PI) / 7)).toFixed(0)} ${(150 + 420 * Math.sin((i * Math.PI) / 7)).toFixed(0)} L${(150 + 420 * Math.cos(((i + 0.5) * Math.PI) / 7)).toFixed(0)} ${(150 + 420 * Math.sin(((i + 0.5) * Math.PI) / 7)).toFixed(0)}Z" fill="#f29a00"/>`).join('') +
      `<path d="M150 18 L176 84 L246 60 L218 124 L288 150 L218 176 L246 240 L176 216 L150 282 L124 216 L54 240 L82 176 L12 150 L82 124 L54 60 L124 84Z" fill="#b4122e" stroke="#2a0b1c" stroke-width="7" stroke-linejoin="round"/>${BALL(150, 150, 74, 14)}`,
    exhibition:
      `<rect width="300" height="400" fill="#b4122e"/><path d="M0 0 H300 L0 300Z" fill="#c8203c"/>` +
      `<g transform="translate(24 62) rotate(-9 80 80) scale(.84)">${shirt(home.kits.home, 10)}</g><g transform="translate(112 104) rotate(9 80 80) scale(.84)">${shirt(away.kits.home, 9)}</g>`,
    cup:
      `<rect width="300" height="400" fill="#471530"/><circle cx="150" cy="150" r="128" fill="#6b1f3d"/><circle cx="150" cy="150" r="92" fill="#8f2a45"/>` +
      `<path d="M-10 18 Q75 66 150 34 T310 22" fill="none" stroke="#2a0b1c" stroke-width="4"/>${[20, 66, 112, 158, 204, 250, 286].map((x, i) => `<circle cx="${x}" cy="${[40, 56, 54, 42, 34, 36, 36][i]}" r="9" fill="#ffd98a" stroke="#2a0b1c" stroke-width="3"/>`).join('')}${CUP(150, 158, 1.12)}`,
    practice:
      `<rect width="300" height="400" fill="#1fa36b"/><path d="M0 232 H300 V400 H0Z" fill="#178554"/><path d="M-20 300 Q60 120 150 214 T318 96" fill="none" stroke="#fff6e4" stroke-width="7" stroke-dasharray="2 20" stroke-linecap="round"/>` +
      [[58, 252], [242, 238], [150, 284]].map(([x, y]) => `<g stroke="#2a0b1c" stroke-width="5" stroke-linejoin="round"><path d="M${x! - 34} ${y! + 4} H${x! + 34} L${x! + 28} ${y! + 16} H${x! - 28}Z" fill="#b4122e"/><path d="M${x! - 22} ${y! + 4} L${x! - 5} ${y! - 58} H${x! + 5} L${x! + 22} ${y! + 4}Z" fill="#ffb51f"/><path d="M${x! - 15} ${y! - 20} H${x! + 15} L${x! + 10} ${y! - 38} H${x! - 10}Z" fill="#fff6e4"/></g>`).join('') +
      BALL(150, 118, 50, -20),
  };
  return `<svg viewBox="0 0 300 400" preserveAspectRatio="xMidYMin slice" aria-hidden="true">${art[name]}</svg>`;
}

/** The painted poster when it has arrived, the drawn one until then. The drawn Exhibition shows the last two teams' shirts. */
export function painting(v: { pictures: Pictures; teams: readonly MenuTeam[]; s: { options: { home: string | null; away: string | null } } }, name: PosterName): string {
  const url = v.pictures.get(`menu/${name}.webp`);
  if (url) return `<img src="${esc(url)}" alt="" />`;
  const team = (id: string | null, other: number): MenuTeam => v.teams.find((x) => x.id === id) ?? v.teams[other]!;
  return poster(name, team(v.s.options.home, 0), team(v.s.options.away, 1));
}

export const trophy = (): string => `<svg viewBox="-90 -90 180 200" aria-hidden="true">${CUP(0, 0, 1)}</svg>`;

// ------------------------------------------------------------------ the phone and the keys

export interface PadWords {
  pass: string;
  shoot: string;
  through: string;
  long: string;
}

/** The phone as the controller, held sideways: the stick on the left, the four buttons on the right. `lit` is the part to press now. */
export function phone(words: PadWords, lit: 'stick' | 'pass' | 'shoot' | 'through' | 'long' | null = null, tilted = false): string {
  const btn = (id: keyof PadWords, x: number, y: number): string =>
    `<g class="pb${lit === id ? ' lit' : ''}"><rect x="${x}" y="${y}" width="76" height="62" rx="12"/><text x="${x + 38}" y="${y + 38}" text-anchor="middle">${esc(words[id])}</text></g>`;
  return `<svg class="phone${tilted ? ' tilt' : ''}" viewBox="0 0 400 190" aria-hidden="true"><rect x="5" y="5" width="390" height="180" rx="28" class="ph"/><rect x="18" y="17" width="364" height="156" rx="16" class="ps"/><g class="pb${lit === 'stick' ? ' lit' : ''}"><circle cx="112" cy="100" r="50" class="st"/><circle cx="${lit === 'stick' ? 134 : 112}" cy="100" r="24" class="kn"/></g>${btn('through', 214, 28)}${btn('long', 298, 28)}${btn('pass', 214, 100)}${btn('shoot', 298, 100)}</svg>`;
}

export const key = (label: string, lit = false): string => `<kbd class="${lit ? 'lit' : ''}">${esc(label)}</kbd>`;
