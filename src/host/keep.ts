/**
 * What the computer page keeps across a reload of itself (finding 2): its room code and which phone holds which player number. In
 * sessionStorage, so it lasts for this tab only: a new tab is a new game with a new code. Pure over the storage it is handed.
 */
import { isValidRoomCode } from '../net/protocol';

export interface Kept {
  code: string;
  /** The token of the phone holding player 1 and player 2, or null. */
  tokens: (string | null)[];
}

export const KEPT_KEY = 'shoothabibi-host-room';

export function loadKept(storage: Pick<Storage, 'getItem'> | null): Kept | null {
  try {
    const raw = storage?.getItem(KEPT_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as Partial<Kept>;
    if (typeof o.code !== 'string' || !isValidRoomCode(o.code)) return null;
    const tokens = Array.isArray(o.tokens) ? o.tokens.slice(0, 2).map((t) => (typeof t === 'string' && t.length > 0 && t.length < 100 ? t : null)) : [];
    return { code: o.code, tokens };
  } catch {
    return null;
  }
}

export function saveKept(storage: Pick<Storage, 'setItem'> | null, kept: Kept): void {
  try {
    storage?.setItem(KEPT_KEY, JSON.stringify(kept));
  } catch {
    // private browsing, or full: the next reload gets a new code, as before
  }
}
