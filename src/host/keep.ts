/**
 * What the computer page keeps across a reload of itself (finding 2): its room code and which phone holds which player number. In
 * localStorage (Round 7): the code stays the same on this browser for good, across reloads, new tabs and new days, so a phone that remembers
 * it joins with one tap and nobody scans again. The seats are kept only for a reload (`SEATS_KEPT_MS`): a phone from yesterday does not hold
 * Player 1 for today. Pure over the storage it is handed.
 */
import { isValidRoomCode } from '../net/protocol';

export interface Kept {
  code: string;
  /** The token of the phone holding player 1 and player 2, or null. */
  tokens: (string | null)[];
  /** When it was written (ms, the page's clock), so old seats can be told from a reload. Absent in older saves. */
  at?: number;
}

/** The seats written down this recently are a reload's; older ones are from another visit. */
export const SEATS_KEPT_MS = 5 * 60 * 1000;

/** The seats worth restoring now: those of a reload, none for an old save (or one with no time on it). */
export function seatsFor(kept: Kept | null, nowMs: number): (string | null)[] {
  if (!kept || typeof kept.at !== 'number' || nowMs - kept.at > SEATS_KEPT_MS || nowMs < kept.at) return [];
  return kept.tokens;
}

export const KEPT_KEY = 'shoothabibi-host-room';

export function loadKept(storage: Pick<Storage, 'getItem'> | null): Kept | null {
  try {
    const raw = storage?.getItem(KEPT_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as Partial<Kept>;
    if (typeof o.code !== 'string' || !isValidRoomCode(o.code)) return null;
    const tokens = Array.isArray(o.tokens) ? o.tokens.slice(0, 2).map((t) => (typeof t === 'string' && t.length > 0 && t.length < 100 ? t : null)) : [];
    return typeof o.at === 'number' && Number.isFinite(o.at) ? { code: o.code, tokens, at: o.at } : { code: o.code, tokens };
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
