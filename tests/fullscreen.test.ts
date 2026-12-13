import { describe, expect, it } from 'vitest';
import { FULLSCREEN_KEY, Fullscreen, type FsDoc } from '../src/host/fullscreen';

class Memory {
  map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
}

/** A fake document: requestFullscreen makes the element the full screen one and fires the change. */
function fakeDoc(opts: { enabled?: boolean; refuse?: boolean; prefixed?: boolean } = {}) {
  const listeners = new Map<string, (() => void)[]>();
  const doc: FsDoc & { fire(t: string): void; calls: string[] } = {
    calls: [],
    fullscreenEnabled: opts.prefixed ? undefined : opts.enabled ?? true,
    webkitFullscreenEnabled: opts.prefixed ? opts.enabled ?? true : undefined,
    fullscreenElement: null,
    documentElement: {},
    addEventListener(type, fn) {
      listeners.set(type, [...(listeners.get(type) ?? []), fn]);
    },
    fire(type) {
      for (const f of listeners.get(type) ?? []) f();
    },
  };
  const enter = async () => {
    doc.calls.push('enter');
    if (opts.refuse) throw new Error('not allowed');
    if (opts.prefixed) doc.webkitFullscreenElement = {} as Element;
    else doc.fullscreenElement = {} as Element;
    doc.fire(opts.prefixed ? 'webkitfullscreenchange' : 'fullscreenchange');
  };
  const exit = async () => {
    doc.calls.push('exit');
    doc.fullscreenElement = null;
    doc.webkitFullscreenElement = null;
    doc.fire(opts.prefixed ? 'webkitfullscreenchange' : 'fullscreenchange');
  };
  if (opts.prefixed) {
    doc.documentElement.webkitRequestFullscreen = enter;
    doc.webkitExitFullscreen = exit;
  } else {
    doc.documentElement.requestFullscreen = enter;
    doc.exitFullscreen = exit;
  }
  return doc;
}

describe('full screen on the computer', () => {
  it('toggles in and out, and says so', async () => {
    const doc = fakeDoc();
    const fs = new Fullscreen(doc, new Memory());
    let changes = 0;
    fs.onChange = () => changes++;
    expect(fs.supported).toBe(true);
    expect(fs.active).toBe(false);
    await fs.toggle();
    expect(fs.active).toBe(true);
    await fs.toggle();
    expect(fs.active).toBe(false);
    expect(doc.calls).toEqual(['enter', 'exit']);
    expect(changes).toBe(2);
  });

  it('works with the older Safari names', async () => {
    const fs = new Fullscreen(fakeDoc({ prefixed: true }), new Memory());
    expect(fs.supported).toBe(true);
    await fs.toggle();
    expect(fs.active).toBe(true);
  });

  it('is not offered where the browser cannot do it (an iPhone, a frame that forbids it)', () => {
    const none = fakeDoc();
    delete none.documentElement.requestFullscreen;
    expect(new Fullscreen(none, new Memory()).supported).toBe(false);
    expect(new Fullscreen(fakeDoc({ enabled: false }), new Memory()).supported).toBe(false);
  });

  it('a refused press (a controller button is not a click) says so and does nothing else', async () => {
    const fs = new Fullscreen(fakeDoc({ refuse: true }), new Memory());
    let refused = 0;
    fs.onRefused = () => refused++;
    await fs.toggle();
    expect(refused).toBe(1);
    expect(fs.active).toBe(false);
  });

  it('is remembered for the visit: after a reload the first press goes back in, and Esc is a choice that is not undone', async () => {
    const store = new Memory();
    const doc1 = fakeDoc();
    const a = new Fullscreen(doc1, store);
    await a.toggle();
    expect(store.getItem(FULLSCREEN_KEY)).toBe('1');
    // the page is reloaded: the browser left full screen with it, and the page says it is going away
    a.markUnloading();
    doc1.fullscreenElement = null;
    doc1.fire('fullscreenchange');
    expect(store.getItem(FULLSCREEN_KEY)).toBe('1');

    const doc2 = fakeDoc();
    const b = new Fullscreen(doc2, store);
    expect(b.owed).toBe(true);
    const handlers = new Map<string, (e: Event) => void>();
    b.resumeOnPress({ addEventListener: (t, f) => void handlers.set(t, f), removeEventListener: (t) => void handlers.delete(t) });
    expect(handlers.size).toBe(2);
    handlers.get('pointerdown')!({ type: 'pointerdown' } as Event);
    await Promise.resolve();
    expect(b.active).toBe(true);
    expect(handlers.size).toBe(0);

    // Esc: the browser leaves, the page is not going away: not wanted again
    doc2.fullscreenElement = null;
    doc2.fire('fullscreenchange');
    expect(store.getItem(FULLSCREEN_KEY)).toBe('0');
    expect(new Fullscreen(fakeDoc(), store).owed).toBe(false);
  });

  it('Escape is never the press that goes back in', async () => {
    const store = new Memory();
    store.setItem(FULLSCREEN_KEY, '1');
    const doc = fakeDoc();
    const fs = new Fullscreen(doc, store);
    const handlers = new Map<string, (e: Event) => void>();
    fs.resumeOnPress({ addEventListener: (t, f) => void handlers.set(t, f), removeEventListener: (t) => void handlers.delete(t) });
    handlers.get('keydown')!({ type: 'keydown', code: 'Escape' } as unknown as Event);
    await Promise.resolve();
    expect(fs.active).toBe(false);
    handlers.get('keydown')!({ type: 'keydown', code: 'KeyW' } as unknown as Event);
    await Promise.resolve();
    expect(fs.active).toBe(true);
  });
});
