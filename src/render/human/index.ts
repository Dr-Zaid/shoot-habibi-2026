/**
 * The realistic players, as the rest of the game sees them: whether to draw them, when their files are here, and the squad itself.
 * The files are fetched only after the pitch has been drawn, so a match never waits for them; until then (or if they never
 * arrive) the first bodies (src/render/character.ts) play on.
 */
import type * as THREE from 'three';
import type { MatchLook } from '../kits';
import { loadCast, type Cast } from './cast';
import { strayPerson, type Person } from './people';

export { loadCast, type Cast } from './cast';
export { Squad, SIZES } from './squad';
export { farLight } from './materials';
export { HEADS, peopleOf, type Person } from './people';

/** The graphics choice "Players". */
export type PlayerStyle = 'realistic' | 'classic';
export const PLAYER_STYLES: readonly PlayerStyle[] = ['realistic', 'classic'];
const KEY = 'shoot-habibi.players';
const listeners = new Set<() => void>();
let chosen: PlayerStyle | null = null;

const known = (v: string | null | undefined): PlayerStyle | null => PLAYER_STYLES.find((s) => s === v) ?? null;
/** `?players=realistic|classic` holds for this page only, even at the lowest graphics level. */
export function askedStyle(): PlayerStyle | null {
  return typeof location === 'undefined' ? null : known(new URLSearchParams(location.search).get('players')?.toLowerCase());
}
/** What the person chose in the graphics settings; realistic unless he said otherwise. */
export function playerStyle(): PlayerStyle {
  if (chosen) return chosen;
  let stored: string | null = null;
  try { stored = localStorage.getItem(KEY); } catch { /* private browsing: the choice lasts for this page */ }
  return (chosen = askedStyle() ?? known(stored) ?? 'realistic');
}
/** For the menu's button. Takes effect at the next quiet moment of the match, and is remembered. */
export function setPlayerStyle(style: PlayerStyle): void {
  chosen = style;
  try { localStorage.setItem(KEY, style); } catch { /* as above */ }
  for (const f of listeners) f();
}
export function onPlayerStyle(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

let coming: Promise<Cast | null> | null = null;
let here: Cast | null = null;
/** The people's files, fetched once for the page; null when they could not be had. */
export function fetchCast(renderer: THREE.WebGLRenderer): Promise<Cast | null> {
  return (coming ??= loadCast(renderer).then((c) => (here = c), (e: unknown) => {
    console.warn('The realistic players could not be loaded; the classic ones play instead.', e);
    return null;
  }));
}
export const castHere = (): Cast | null => here;

/** Who each look is: from his team, or a stray for practice. */
export const peopleFor = (looks: readonly MatchLook[]): Person[] => looks.map((l, i) => l.person ?? strayPerson(l, i));
