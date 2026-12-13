/**
 * The phone remembers the last room (the 4 letters on the computer's screen), so opened from the Home Screen or a bookmark it joins that
 * room by itself and nobody scans a code each time. The computer keeps the same code on its browser (src/host/keep.ts). Pure over the
 * storage it is handed (tests/pad-memory.test.ts).
 */
import { isValidRoomCode, normaliseRoomCode } from '../net/protocol';

export const PAD_ROOM_KEY = 'shoothabibi-pad-room';

export function loadRoom(storage: Pick<Storage, 'getItem'> | null): string | null {
  try {
    const raw = storage?.getItem(PAD_ROOM_KEY);
    if (!raw) return null;
    const code = normaliseRoomCode(raw);
    return isValidRoomCode(code) ? code : null;
  } catch {
    return null;
  }
}

export function saveRoom(storage: Pick<Storage, 'setItem'> | null, code: string): void {
  if (!isValidRoomCode(code)) return;
  try {
    storage?.setItem(PAD_ROOM_KEY, code);
  } catch {
    // private browsing, or full: the phone asks for the letters next time
  }
}

export function forgetRoom(storage: Pick<Storage, 'removeItem'> | null): void {
  try {
    storage?.removeItem(PAD_ROOM_KEY);
  } catch {
    // nothing to forget
  }
}

/** Which room the page is for: the one in its address (a scan, a link) first, then the remembered one. `remembered` says where it came from. */
export function chooseRoom(search: string, storage: Pick<Storage, 'getItem'> | null): { room: string; remembered: boolean } {
  const fromAddress = normaliseRoomCode(new URLSearchParams(search).get('room') ?? '');
  if (isValidRoomCode(fromAddress)) return { room: fromAddress, remembered: false };
  const kept = loadRoom(storage);
  return kept ? { room: kept, remembered: true } : { room: '', remembered: false };
}
