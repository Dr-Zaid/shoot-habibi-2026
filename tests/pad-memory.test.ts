import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seatsFor, SEATS_KEPT_MS, loadKept, saveKept } from '../src/host/keep';
import { NO_BROKER_MESSAGE, NO_PATH_MESSAGE } from '../src/net/transport';
import type { PadLink, PadTransport } from '../src/net/transport';
import { fullscreenOffer, isIos, type PhoneFacts } from '../src/pad/install';
import { JOIN, Joiner, troubleOf } from '../src/pad/joiner';
import type { JoinState } from '../src/pad/joiner';
import { PAD_ROOM_KEY, chooseRoom, forgetRoom, loadRoom, saveRoom } from '../src/pad/memory';
import { BTN, decodeState, encodeState } from '../src/net/protocol';

// no Node type definitions in this project: the file reads are typed by hand (as in tests/render/human.test.ts)
const { readFileSync, existsSync } = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as {
  readFileSync(path: string, enc?: string): Uint8Array & string;
  existsSync(path: string): boolean;
};
const join = (...parts: string[]): string => parts.join('/').replace(/\/+/g, '/');
/** The project folder: tests run from it. */
const ROOT = '.';
const u32 = (b: Uint8Array, at: number): number => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;

class Memory {
  map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

describe('the phone remembers the last room', () => {
  it('saves a valid code, reads it back, and forgets it', () => {
    const m = new Memory();
    expect(loadRoom(m)).toBeNull();
    saveRoom(m, 'XGEJ');
    expect(m.getItem(PAD_ROOM_KEY)).toBe('XGEJ');
    expect(loadRoom(m)).toBe('XGEJ');
    forgetRoom(m);
    expect(loadRoom(m)).toBeNull();
  });

  it('refuses nonsense in either direction', () => {
    const m = new Memory();
    saveRoom(m, 'xx');
    saveRoom(m, 'I0I0');
    expect(m.map.size).toBe(0);
    m.setItem(PAD_ROOM_KEY, 'not a code!');
    expect(loadRoom(m)).toBeNull();
    expect(loadRoom(null)).toBeNull();
    // a storage that throws (private browsing) is a phone that asks for the letters
    const broken = {
      getItem: () => {
        throw new Error('no');
      },
      setItem: () => {
        throw new Error('no');
      },
    };
    expect(loadRoom(broken)).toBeNull();
    expect(() => saveRoom(broken, 'ABCD')).not.toThrow();
  });

  it('the room in the address wins over the remembered one; with neither, the phone asks', () => {
    const m = new Memory();
    saveRoom(m, 'ABCD');
    expect(chooseRoom('?room=wxyz', m)).toEqual({ room: 'WXYZ', remembered: false });
    expect(chooseRoom('', m)).toEqual({ room: 'ABCD', remembered: true });
    expect(chooseRoom('?room=oops', m)).toEqual({ room: 'ABCD', remembered: true });
    expect(chooseRoom('', new Memory())).toEqual({ room: '', remembered: false });
  });
});

describe('the computer keeps its seats only for a reload', () => {
  it('seats written a minute ago come back, seats from another visit do not', () => {
    const now = 10_000_000;
    expect(seatsFor({ code: 'ABCD', tokens: ['a', null], at: now - 60_000 }, now)).toEqual(['a', null]);
    expect(seatsFor({ code: 'ABCD', tokens: ['a', null], at: now - SEATS_KEPT_MS - 1 }, now)).toEqual([]);
    expect(seatsFor({ code: 'ABCD', tokens: ['a', null] }, now)).toEqual([]); // an older save, with no time on it
    expect(seatsFor({ code: 'ABCD', tokens: ['a', null], at: now + 5000 }, now)).toEqual([]); // a clock that went backwards
    expect(seatsFor(null, now)).toEqual([]);
  });

  it('the time rides along in storage, and the code itself has no expiry', () => {
    const m = new Memory();
    saveKept(m, { code: 'ABCD', tokens: ['t', null], at: 123 });
    expect(loadKept(m)).toEqual({ code: 'ABCD', tokens: ['t', null], at: 123 });
    expect(loadKept(m)?.code).toBe('ABCD');
  });
});

describe('what a phone offers for more screen', () => {
  const base: PhoneFacts = { userAgent: '', platform: '', maxTouchPoints: 5, standalone: false, canFullscreen: false };
  const iphone: PhoneFacts = { ...base, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1', platform: 'iPhone' };
  const android: PhoneFacts = { ...base, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130.0 Mobile Safari/537.36', platform: 'Linux armv81', canFullscreen: true };

  it('an iPhone in Safari gets the Home Screen tip, because Safari has no full screen for pages', () => {
    expect(fullscreenOffer(iphone)).toBe('tip');
  });
  it('an iPhone opened from the Home Screen is full already', () => {
    expect(fullscreenOffer({ ...iphone, standalone: true })).toBe('none');
  });
  it('Android Chrome gets a real full screen button, and nothing once installed', () => {
    expect(fullscreenOffer(android)).toBe('button');
    expect(fullscreenOffer({ ...android, standalone: true })).toBe('none');
  });
  it('an iPad has the API (a button); one that says it is a Mac but has a touch screen is an iPad too', () => {
    const ipad: PhoneFacts = { ...base, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15', platform: 'MacIntel', canFullscreen: true };
    expect(isIos(ipad)).toBe(true);
    expect(fullscreenOffer(ipad)).toBe('button');
    expect(fullscreenOffer({ ...ipad, canFullscreen: false })).toBe('tip');
  });
  it('a desktop browser with no touch screen and no API offers nothing', () => {
    expect(fullscreenOffer({ ...base, userAgent: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', maxTouchPoints: 0 })).toBe('none');
  });
});

describe('the Home Screen app files', () => {
  const root = ROOT;
  const manifest = JSON.parse(readFileSync(join(root, 'public/pad/manifest.webmanifest'), 'utf8') as string) as {
    name: string;
    short_name: string;
    start_url: string;
    scope: string;
    display: string;
    orientation: string;
    icons: { src: string; sizes: string; type: string; purpose?: string }[];
  };

  it('is a standalone landscape app called Shoot Habibi Pad that starts at the pad page', () => {
    expect(manifest.name).toBe('Shoot Habibi Pad');
    expect(manifest.display).toBe('standalone');
    expect(manifest.orientation).toBe('landscape');
    // relative to the manifest, which sits in pad/: the pad page itself, under any base path
    expect(manifest.start_url).toBe('./');
    expect(manifest.scope).toBe('./');
  });

  it('every icon is a real PNG of the size it says, and a maskable one is there', () => {
    expect(manifest.icons.some((i) => i.purpose === 'maskable')).toBe(true);
    for (const icon of manifest.icons) {
      const file = join(root, 'public/pad', icon.src);
      expect(existsSync(file), icon.src).toBe(true);
      const buf = readFileSync(file) as Uint8Array;
      expect(String.fromCharCode(buf[1]!, buf[2]!, buf[3]!)).toBe('PNG');
      const [w, h] = icon.sizes.split('x').map(Number);
      expect([u32(buf, 16), u32(buf, 20)]).toEqual([w, h]);
    }
    // the sizes a phone needs for the install: 192 and 512
    expect(manifest.icons.map((i) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
  });

  it('the pad page links the manifest and the touch icon, hides the status bar and asks for the app look', () => {
    const html = readFileSync(join(root, 'pad/index.html'), 'utf8') as string;
    expect(html).toMatch(/<link rel="manifest" href="\/pad\/manifest\.webmanifest"/);
    expect(html).toMatch(/<link rel="apple-touch-icon" href="\/pad\/apple-touch-icon\.png"/);
    expect(html).toMatch(/name="apple-mobile-web-app-capable" content="yes"/);
    expect(html).toMatch(/name="apple-mobile-web-app-status-bar-style" content="black-translucent"/);
    expect(html).toMatch(/name="apple-mobile-web-app-title" content="Shoot Habibi Pad"/);
    expect(existsSync(join(root, 'public/pad/apple-touch-icon.png'))).toBe(true);
    const touch = readFileSync(join(root, 'public/pad/apple-touch-icon.png')) as Uint8Array;
    expect([u32(touch, 16), u32(touch, 20)]).toEqual([180, 180]);
  });
});

describe('the finesse, chip and curl bits ride in the same 8-byte packet', () => {
  it('are bits 5, 6 and 7, distinct from the five before, and survive the wire', () => {
    expect([BTN.finesse, BTN.chip, BTN.curlLeft]).toEqual([32, 64, 128]);
    const all = BTN.pass | BTN.shoot | BTN.through | BTN.long | BTN.sprint | BTN.finesse | BTN.chip | BTN.curlLeft;
    expect(all).toBe(255);
    const buf = encodeState({ seq: 1, stickX: 0, stickY: 0, buttons: BTN.shoot | BTN.finesse | BTN.curlLeft, tilt: 0, rawTilt: 0, clock: 0 });
    expect(buf.byteLength).toBe(8);
    expect(decodeState(buf)?.buttons).toBe(BTN.shoot | BTN.finesse | BTN.curlLeft);
  });
});

describe('a phone that cannot reach the computer says so and keeps trying', () => {
  class Link implements PadLink {
    open = true;
    channelKind = 'unreliable' as const;
    onMessage = () => {};
    onClose = () => {};
    sendControl(): void {}
    sendState(): void {}
    close(): void {
      this.open = false;
    }
  }
  function setup(answers: (Link | string)[]) {
    let connects = 0;
    const transport: PadTransport = {
      connect: () => {
        connects++;
        const a = answers.shift();
        return a === undefined ? new Promise(() => {}) : typeof a === 'string' ? Promise.reject(new Error(a)) : Promise.resolve(a);
      },
    };
    const j = new Joiner(transport, { t: 'hello', token: 'me' }, () => Date.now());
    const log: JoinState[] = [];
    j.onState = (s) => log.push(s);
    return { j, log, connects: () => connects };
  }
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  it('names the different-networks failure in its own kind, and the service and the silence as before', () => {
    expect(troubleOf(NO_PATH_MESSAGE)).toBe('network');
    expect(troubleOf(NO_BROKER_MESSAGE)).toBe('service');
    expect(troubleOf('That room was not found. Check the code on the computer screen.')).toBe('room');
    expect(troubleOf('No answer from the computer in 20 seconds. Is the game page still open?')).toBe('silent');
    // and the words tell the fix
    expect(NO_PATH_MESSAGE).toMatch(/same Wi-Fi as the computer/);
  });

  it('tries again by itself after 3 s, 6 s, then every 10 s, until it gets through', async () => {
    const { j, log, connects } = setup([NO_PATH_MESSAGE, NO_PATH_MESSAGE, NO_PATH_MESSAGE, NO_PATH_MESSAGE, new Link()]);
    j.join('ABCD');
    await pass(1);
    expect(connects()).toBe(1);
    expect(log.at(-1)).toEqual({ s: 'failed', why: 'network' });
    await pass(JOIN.firstRetryMs[0]! - 10);
    expect(connects()).toBe(1);
    await pass(20);
    expect(connects()).toBe(2);
    expect(log.some((s) => s.s === 'failed' && s.retrying === true)).toBe(true);
    await pass(1);
    expect(log.at(-1)).toEqual({ s: 'failed', why: 'network' });
    await pass(JOIN.firstRetryMs[1]! + 20);
    expect(connects()).toBe(3);
    await pass(JOIN.firstRetryMs[2]! + 20);
    expect(connects()).toBe(4);
    await pass(JOIN.firstRetryMs[2]! + 20);
    expect(connects()).toBe(5);
    expect(log.at(-1)).toEqual({ s: 'live' });
    // and then it stops: nothing more is tried
    await pass(60_000);
    expect(connects()).toBe(5);
  });

  it('a room that is not there is not retried: it needs new letters from a person', async () => {
    const { j, log, connects } = setup(['That room was not found. Check the code on the computer screen.']);
    j.join('ABCD');
    await pass(1);
    expect(log.at(-1)).toEqual({ s: 'failed', why: 'room' });
    await pass(60_000);
    expect(connects()).toBe(1);
  });

  it('a tap on Try again does not start a second attempt on top of the waiting one', async () => {
    const { j, connects } = setup([NO_PATH_MESSAGE, new Link()]);
    j.join('ABCD');
    await pass(1);
    j.join('ABCD');
    await pass(1);
    expect(connects()).toBe(2);
    await pass(60_000);
    expect(connects()).toBe(2);
  });
});
