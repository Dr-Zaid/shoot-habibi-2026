// Headless screenshots of the lobby, the phone pages and the running pitch.
// Usage: node tools/shots.mjs <output folder>
// Starts its own dev server on port 5193, pairs a simulated iPhone 11 (896 x 414), saves numbered PNGs, stops the server.
// The frame rate shown in these pictures is from a browser with no graphics card. It is not the real frame rate.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { readdirSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const PROJECT = join(import.meta.dirname, "..");
const OUT = process.argv[2];
if (!OUT) { console.error("usage: node tools/shots.mjs <output folder>"); process.exit(2); }
const PORT = 5193;
const BASE = `https://localhost:${PORT}`;
const require = createRequire(join(PROJECT, 'package.json'));
const { chromium } = require('playwright-core');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChromium() {
  const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  const names = readdirSync(cache).filter((n) => n.startsWith('chromium_headless_shell-')).sort().reverse();
  for (const n of names) for (const sub of readdirSync(join(cache, n))) for (const bin of ['chrome-headless-shell', 'headless_shell']) {
    const p = join(cache, n, sub, bin); if (existsSync(p)) return p;
  }
  throw new Error('no chromium');
}
async function waitFor(fn, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  throw new Error('timeout: ' + what);
}

const server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: PROJECT, stdio: ['ignore', 'pipe', 'pipe'] });
let browser;
try {
  await waitFor(async () => { try { const r = await fetch(`http://localhost:${PORT}`).catch(() => null); return true; } catch { return false; } }, 3000, 'boot').catch(() => {});
  await sleep(2500);
  browser = await chromium.launch({ executablePath: findChromium(), headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-features=WebRtcHideLocalIpsWithMdns'] });

  const hostCtx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 810 }, deviceScaleFactor: 2 });
  const host = await hostCtx.newPage();
  host.on('pageerror', (e) => console.log('[host] pageerror', e.message));
  await host.goto(`${BASE}/`);
  const code = await waitFor(() => host.evaluate(() => window.__game?.roomCode || ''), 25000, 'room code');
  console.log('room', code);
  await sleep(800);
  await host.screenshot({ path: join(OUT, '01-lobby-qr-code.png') });

  // iPhone 11 in landscape: 896 x 414 points, 2x pixels.
  const padCtx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 896, height: 414 }, deviceScaleFactor: 2, hasTouch: false });
  await padCtx.addInitScript(() => {
    if (window.DeviceMotionEvent) window.DeviceMotionEvent.requestPermission = () => Promise.resolve('granted');
  });
  const pad = await padCtx.newPage();
  pad.on('pageerror', (e) => console.log('[pad] pageerror', e.message));
  await pad.goto(`${BASE}/pad/?room=${code}`);
  await sleep(600);
  await pad.screenshot({ path: join(OUT, '02-phone-connect.png') });

  const setGravity = (flatDeg) => pad.evaluate((f) => {
    const g = 9.81, r = (f * Math.PI) / 180;
    window.__fakeG = { x: g * Math.cos(r), y: 0, z: -g * Math.sin(r) };
    if (!window.__fakeTimer) window.__fakeTimer = setInterval(() => {
      window.dispatchEvent(new DeviceMotionEvent('devicemotion', { accelerationIncludingGravity: window.__fakeG }));
    }, 16);
  }, flatDeg);
  await setGravity(35);
  await pad.click('#connectBtn');
  await waitFor(() => pad.evaluate(() => document.getElementById('calibrate').classList.contains('on')), 25000, 'calibrate screen');
  await sleep(500);
  await pad.screenshot({ path: join(OUT, '03-phone-set-neutral.png') });
  await host.screenshot({ path: join(OUT, '04-lobby-player-1-connected.png') });
  await pad.click('#setBtn');
  await sleep(700);
  await pad.screenshot({ path: join(OUT, '05-phone-controller.png') });

  // Run: stick up-right, then lay the phone flatter to sprint.
  await pad.mouse.move(160, 260);
  await pad.mouse.down();
  await pad.mouse.move(205, 215, { steps: 4 });
  await sleep(1200);
  await host.screenshot({ path: join(OUT, '06-pitch-jogging.png') });
  await setGravity(62);
  await sleep(1500);
  await pad.screenshot({ path: join(OUT, '07-phone-sprinting-tilt-bar.png') });
  await host.screenshot({ path: join(OUT, '08-pitch-sprinting-with-overlay.png') });
  await pad.mouse.up();
  await setGravity(35);
  await sleep(300);

  // Hold Shoot to show the power ring, then let it fly.
  const sb = await pad.locator('#bShoot').boundingBox();
  await pad.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
  await pad.mouse.down();
  await sleep(450);
  await host.screenshot({ path: join(OUT, '09-pitch-power-ring.png') });
  await pad.mouse.up();
  await sleep(500);
  await host.screenshot({ path: join(OUT, '10-pitch-shot-in-flight.png') });

  await pad.click('#gearBtn');
  await sleep(300);
  await pad.screenshot({ path: join(OUT, '11-phone-settings.png') });
  console.log('SHOTS DONE');
} catch (e) {
  console.log('SHOTS FAILED', e.message);
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } catch {}
  server.kill('SIGTERM');
}
