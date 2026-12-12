import { describe, expect, it } from 'vitest';
import {
  BTN,
  DelayEstimator,
  PACKET_BYTES,
  RateCounter,
  SeqTracker,
  decodeState,
  encodeState,
  hostPeerId,
  isHostMessage,
  isPadMessage,
  isValidRoomCode,
  makeRoomCode,
  normaliseRoomCode,
  padUrl,
  ROOM_ALPHABET,
  seqNewer,
  stateFromArray,
  stateToArray,
} from '../src/net/protocol';
import type { PadState } from '../src/net/protocol';

const sample: PadState = { seq: 7, stickX: -127, stickY: 64, buttons: BTN.pass | BTN.sprint, tilt: -33, rawTilt: 12, clock: 0xabcd };

describe('state packet', () => {
  it('is exactly 8 bytes with the documented layout', () => {
    const buf = encodeState(sample);
    expect(buf.byteLength).toBe(PACKET_BYTES);
    const u = new Uint8Array(buf);
    expect(u[0]).toBe(7);
    expect(u[1]).toBe(0x81); // -127 as i8
    expect(u[2]).toBe(64);
    expect(u[3]).toBe(0b10001);
    expect(u[4]).toBe(256 - 33);
    expect(u[5]).toBe(12);
    expect(u[6]).toBe(0xcd); // little endian clock
    expect(u[7]).toBe(0xab);
  });

  it('round trips', () => {
    expect(decodeState(encodeState(sample))).toEqual(sample);
  });

  it('clamps out-of-range values instead of wrapping', () => {
    const d = decodeState(encodeState({ ...sample, stickX: 500, stickY: -500, tilt: 999, rawTilt: -400 }));
    expect(d).toMatchObject({ stickX: 127, stickY: -127, tilt: 127, rawTilt: -90 });
  });

  it('wraps seq and clock to their widths', () => {
    const d = decodeState(encodeState({ ...sample, seq: 256 + 3, clock: 65536 + 9 }));
    expect(d?.seq).toBe(3);
    expect(d?.clock).toBe(9);
  });

  it('rejects the wrong length', () => {
    expect(decodeState(new ArrayBuffer(7))).toBeNull();
    expect(decodeState(new ArrayBuffer(9))).toBeNull();
  });

  it('survives the JSON fallback encoding', () => {
    const via = JSON.parse(JSON.stringify(stateToArray(sample)));
    expect(stateFromArray(via)).toEqual(sample);
    expect(stateFromArray([1, 2, 3])).toBeNull();
    expect(stateFromArray('x')).toBeNull();
  });
});

describe('sequence numbers', () => {
  it('knows newer across the wrap', () => {
    expect(seqNewer(5, 4)).toBe(true);
    expect(seqNewer(4, 5)).toBe(false);
    expect(seqNewer(5, 5)).toBe(false);
    expect(seqNewer(0, 255)).toBe(true);
    expect(seqNewer(255, 0)).toBe(false);
  });

  it('keeps only the newest packet and counts losses', () => {
    const t = new SeqTracker();
    expect(t.accept(10)).toBe(true);
    expect(t.accept(11)).toBe(true);
    expect(t.accept(14)).toBe(true); // 12 and 13 lost
    expect(t.accept(12)).toBe(false); // late: dropped, not queued
    expect(t.accept(14)).toBe(false); // duplicate
    expect(t.lost).toBe(2);
    expect(t.received).toBe(3);
    expect(t.dropped).toBe(2);
    expect(t.lostPercent).toBeCloseTo((2 / 5) * 100);
  });

  it('counts losses across the wrap', () => {
    const t = new SeqTracker();
    t.accept(254);
    t.accept(1); // 255 and 0 lost
    expect(t.lost).toBe(2);
  });
});

describe('link quality helpers', () => {
  it('delay is round trip / 2, smoothed over 5 samples', () => {
    const d = new DelayEstimator();
    expect(d.delayMs).toBeNull();
    for (const rtt of [100, 20, 20, 20, 20]) d.addRoundTrip(rtt);
    expect(d.delayMs).toBeCloseTo((50 + 10 * 4) / 5);
    d.addRoundTrip(20); // the 100 falls out of the window
    expect(d.delayMs).toBeCloseTo(10);
  });

  it('rate counter reports per second', () => {
    const r = new RateCounter();
    r.sample(0);
    for (let i = 0; i < 60; i++) r.tick();
    expect(r.sample(1000)).toBeCloseTo(60);
  });
});

describe('rooms and messages', () => {
  it('makes 4-letter codes from the allowed alphabet', () => {
    let i = 0;
    const seeded = () => ((i++ * 0.137) % 1);
    for (let n = 0; n < 50; n++) {
      const c = makeRoomCode(seeded);
      expect(c).toHaveLength(4);
      for (const ch of c) expect(ROOM_ALPHABET).toContain(ch);
      expect(isValidRoomCode(c)).toBe(true);
    }
    expect(ROOM_ALPHABET).not.toContain('I');
    expect(ROOM_ALPHABET).not.toContain('O');
  });

  it('normalises typed codes', () => {
    expect(normaliseRoomCode(' ab-c d9e ')).toBe('ABCD');
    expect(isValidRoomCode('ABCI')).toBe(false);
    expect(isValidRoomCode('ABC')).toBe(false);
  });

  it('builds the broker id and the pad address', () => {
    expect(hostPeerId('ABCD')).toBe('shoothabibi26-ABCD');
    expect(padUrl('https://192.168.0.10:5173/', 'ABCD')).toBe('https://192.168.0.10:5173/pad/?room=ABCD');
    expect(padUrl('https://example.github.io', 'ABCD', '/shoot-habibi-2026/')).toBe('https://example.github.io/shoot-habibi-2026/pad/?room=ABCD');
    expect(padUrl('https://example.github.io/', 'ABCD', 'shoot-habibi-2026')).toBe('https://example.github.io/shoot-habibi-2026/pad/?room=ABCD');
  });

  it('validates control messages', () => {
    expect(isPadMessage({ t: 'hello', token: 'x' })).toBe(true);
    expect(isPadMessage({ t: 'hello' })).toBe(false);
    expect(isPadMessage({ t: 'feint', dir: 1 })).toBe(true);
    expect(isPadMessage({ t: 'feint', dir: 2 })).toBe(false);
    expect(isPadMessage(null)).toBe(false);
    expect(isHostMessage({ t: 'welcome', player: 1, reconnect: false })).toBe(true);
    expect(isHostMessage({ t: 'possession', v: 'defence' })).toBe(true);
    expect(isHostMessage({ t: 'possession', v: 'nope' })).toBe(false);
    expect(isHostMessage({ t: 'full' })).toBe(true);
  });
});
