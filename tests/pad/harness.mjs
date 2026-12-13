/**
 * Shared parts of the headless checks of the phone page (no internet: tests/pad/stub-transport.ts stands in for the link).
 * The port is SHOTS_PORT, or 5273.
 */
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.SHOTS_PORT || 5273);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChromium() {
  const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  const names = readdirSync(cache).filter((n) => n.startsWith('chromium_headless_shell-')).sort().reverse();
  for (const n of names) for (const sub of readdirSync(join(cache, n))) for (const bin of ['chrome-headless-shell', 'headless_shell']) {
    const p = join(cache, n, sub, bin);
    if (existsSync(p)) return p;
  }
  throw new Error('no chromium under ~/Library/Caches/ms-playwright');
}

/** `real`: the true link over the public pairing service instead of the stand-in (needs internet). */
export async function open({ real = false } = {}) {
  const server = await createServer({
    root: ROOT,
    logLevel: 'error',
    server: { port: PORT, strictPort: true, host: 'localhost', hmr: false },
    plugins: real ? [] : [{
      name: 'stub-transport',
      enforce: 'pre',
      resolveId(id, from) {
        if (id.endsWith('/net/transport') && from?.includes('/src/pad/')) return join(ROOT, 'tests/pad/stub-transport.ts');
        if (id.endsWith('/net/transport') && from?.endsWith('/src/host/main.ts')) return join(ROOT, 'tests/pad/stub-host.ts');
      },
    }],
  });
  await server.listen();
  const browser = await chromium.launch({ executablePath: findChromium(), headless: true, args: ['--mute-audio', ...(real ? ['--disable-features=WebRtcHideLocalIpsWithMdns'] : [])] });
  return {
    browser,
    base: `https://localhost:${PORT}`,
    async close() {
      await browser.close().catch(() => {});
      await server.close().catch(() => {});
    },
  };
}

/** A phone page with touch. `safe` fakes the notch and the home bar (headless Chromium reports none): [top, right, bottom, left] in px. */
export async function phone(env, { width = 896, height = 414, scale = 2, token = 'tok', safe = null, ua, settings, init, room = 'ABCD', motion = true } = {}) {
  const ctx = await env.browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height }, deviceScaleFactor: scale, hasTouch: true, isMobile: true, ...(ua ? { userAgent: ua } : {}) });
  await ctx.addInitScript(([t, s, m]) => {
    try {
      localStorage.setItem('shoothabibi-token', t);
      if (s) localStorage.setItem('shoothabibi-pad-settings', JSON.stringify(s));
    } catch {}
    window.__permissionCalls = 0;
    window.DeviceMotionEvent.requestPermission = () => {
      window.__permissionCalls++;
      window.__permissionStack = new Error().stack || '';
      return Promise.resolve(m ? 'granted' : 'denied');
    };
  }, [token, settings ?? null, motion]);
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${env.base}/pad/${room ? `?room=${room}` : ''}`);
  if (safe) await page.addStyleTag({ content: `:root{--safe-t:${safe[0]}px!important;--safe-r:${safe[1]}px!important;--safe-b:${safe[2]}px!important;--safe-l:${safe[3]}px!important}` });
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  const cdp = await ctx.newCDPSession(page);
  return { ctx, page, cdp, errors, fingers: fingers(cdp) };
}

/** Several fingers at once, through CDP touch events. */
export function fingers(cdp) {
  const pts = new Map();
  const send = (type, list) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: list });
  return {
    has: (id) => pts.has(id),
    async down(id, x, y) { pts.set(id, { x, y, id }); await send('touchStart', [...pts.values()]); },
    async move(id, x, y) { const p = pts.get(id); p.x = x; p.y = y; await send('touchMove', [...pts.values()]); },
    async up(id) { const p = pts.get(id); if (!p) return; pts.delete(id); await send('touchEnd', [p]); },
    async cancel() { pts.clear(); await send('touchCancel', []); },
  };
}

export async function waitFor(fn, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch {}
    await sleep(40);
  }
  throw new Error(`timeout: ${what}`);
}

export const centre = async (page, sel) => {
  const b = await page.locator(sel).boundingBox();
  if (!b) throw new Error(`not on screen: ${sel}`);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
export const tap = async (page, sel) => {
  const c = await centre(page, sel);
  await page.touchscreen.tap(c.x, c.y);
};

/** Fake gravity, the phone held `flat` degrees from upright. */
export const gravity = (page, flat) =>
  page.evaluate((f) => {
    const g = 9.81;
    const a = (f * Math.PI) / 180;
    window.__g = { x: g * Math.cos(a), y: 0, z: g * Math.sin(a) };
    window.__gTimer ??= setInterval(() => window.dispatchEvent(new DeviceMotionEvent('devicemotion', { accelerationIncludingGravity: window.__g })), 16);
  }, flat);

/** From the first screen to the play screen: Play, then Set. */
export async function join2play(p, { flat = 30 } = {}) {
  if (flat !== null) await gravity(p.page, flat);
  await tap(p.page, '#connectBtn');
  await waitFor(() => p.page.evaluate(() => document.getElementById('calibrate').classList.contains('on')), 8000, 'the calibrate screen');
  await sleep(350);
  if (await p.page.evaluate(() => document.getElementById('calibrate').classList.contains('on'))) await tap(p.page, '#setBtn');
  await waitFor(() => p.page.evaluate(() => document.getElementById('play').classList.contains('on')), 5000, 'the play screen');
}
