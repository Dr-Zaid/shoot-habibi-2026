// Pairs a simulated phone with the game on the public test link, with certificate checking ON.
// Usage: node tools/check-test-link.mjs
import { chromium } from 'playwright-core';
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const BASE = 'https://dr-zaid.github.io/shoot-habibi-2026/';
const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
let exe;
for (const n of readdirSync(cache).filter((n) => n.startsWith('chromium_headless_shell-')).sort().reverse())
  for (const sub of readdirSync(join(cache, n))) for (const bin of ['chrome-headless-shell', 'headless_shell']) { const p = join(cache, n, sub, bin); if (!exe && existsSync(p)) exe = p; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-features=WebRtcHideLocalIpsWithMdns'] });
let ok = false;
try {
  const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } }); // no ignoreHTTPSErrors: a bad certificate fails here
  const host = await hostCtx.newPage();
  await host.goto(BASE);
  let padUrl = '';
  for (let i = 0; i < 125 && !padUrl; i++) { padUrl = await host.evaluate(() => (window.__game?.roomCode ? window.__game.padUrl : '')); if (!padUrl) await sleep(200); }
  console.log('pad address in the QR code:', padUrl || '(none)');
  const padCtx = await browser.newContext({ viewport: { width: 896, height: 414 }, hasTouch: true });
  await padCtx.addInitScript(() => { if (window.DeviceMotionEvent) window.DeviceMotionEvent.requestPermission = () => Promise.resolve('granted'); });
  const pad = await padCtx.newPage();
  await pad.goto(padUrl);
  await pad.tap('#connectBtn');
  for (let i = 0; i < 125; i++) { if (await pad.evaluate(() => window.__pad?.state?.linkOpen)) { ok = true; break; } await sleep(200); }
  const ctl = await host.evaluate(() => window.__game.controllers?.()[0] ?? null);
  console.log('phone link open:', ok, '| host sees controller:', ctl ? JSON.stringify({ state: ctl.state ?? ctl.link ?? 'present' }).slice(0, 80) : 'none');
} catch (e) {
  console.log('CHECK FAILED:', e.message);
} finally { await browser.close(); }
console.log(ok ? 'TEST LINK OK' : 'TEST LINK NOT OK');
process.exit(ok ? 0 : 1);
