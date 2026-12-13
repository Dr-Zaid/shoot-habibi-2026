import { describe, expect, it } from 'vitest';
import { KEEP_TRIES, registerRoom } from '../src/net/transport';
import { loadKept, saveKept } from '../src/host/keep';

/** Finding 2: a reload of the computer page keeps its room code, so the phones find it again by themselves. */
class Memory {
  map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
}

describe('the room code is kept across a reload', () => {
  it('the code and the seats are stored, and read back; nonsense is ignored', () => {
    const m = new Memory();
    expect(loadKept(m)).toBeNull();
    saveKept(m, { code: 'XGEJ', tokens: ['phone-a', null] });
    expect(loadKept(m)).toEqual({ code: 'XGEJ', tokens: ['phone-a', null] });
    m.setItem('shoothabibi-host-room', '{"code":"xx1"}');
    expect(loadKept(m)).toBeNull();
    m.setItem('shoothabibi-host-room', 'not json');
    expect(loadKept(m)).toBeNull();
    expect(loadKept(null)).toBeNull();
  });

  it('the kept code is asked for first, and again while the broker still holds it for the page that went away', async () => {
    const asked: string[] = [];
    let busy = 3; // the old page's registration lingers for three tries
    const code = await registerRoom(
      async (c) => {
        asked.push(c);
        return c === 'XGEJ' && busy-- > 0 ? 'taken' : 'ok';
      },
      () => 'NEWW',
      'XGEJ',
      async () => {},
    );
    expect(code).toBe('XGEJ');
    expect(asked).toEqual(['XGEJ', 'XGEJ', 'XGEJ', 'XGEJ']);
  });

  it('a kept code that stays taken (another game has it now) gives way to a new one', async () => {
    const asked: string[] = [];
    const code = await registerRoom(async (c) => (asked.push(c), c === 'XGEJ' ? 'taken' : 'ok'), () => 'NEWW', 'XGEJ', async () => {});
    expect(code).toBe('NEWW');
    expect(asked.filter((c) => c === 'XGEJ').length).toBe(KEEP_TRIES);
  });

  it('without a kept code a new code is made, as before; a broker error is passed on', async () => {
    expect(await registerRoom(async () => 'ok', () => 'ABCD', null, async () => {})).toBe('ABCD');
    await expect(registerRoom(async () => 'Broker error (network): x', () => 'ABCD', 'XGEJ', async () => {})).rejects.toThrow('Broker error');
  });
});
