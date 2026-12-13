// Headless sheets of the eight crests and the sixteen kits.
//   node tools/teams-sheets.mjs <output folder> [prefix]
// Starts its own dev server on port SHOTS_PORT (default 5253), opens tools/teams-sheet/crests.html and kits.html headless, and saves
//   <prefix>-crests.png          the eight crests at 300 px, and at 32 and 64 px on dark, light and grass backgrounds
//   <prefix>-kits-front.png      the 16 kits (home row above, away row below) on the existing player body, from the front
//   <prefix>-kits-back.png       the same from the back (the number)
//   <prefix>-kits-close-front.png / -close-back.png   head-to-waist portraits of the 16 (patterns and numbers up close)
//   <prefix>-kits-side.png       the same turned a third of the way round
//   <prefix>-kits-flat.png       the same 16 shirts drawn flat (what a menu would show)
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { readdirSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const PROJECT = join(import.meta.dirname, '..');
const OUT = process.argv[2];
const PREFIX = process.argv[3] || 'sheet';
if (!OUT) { console.error('usage: node tools/teams-sheets.mjs <output folder> [prefix]'); process.exit(2); }
const PORT = Number(process.env.SHOTS_PORT || 5253);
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
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  throw new Error('timeout: ' + what);
}

const server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: PROJECT, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
const stopServer = () => { try { process.kill(-server.pid, 'SIGTERM'); } catch { try { server.kill('SIGTERM'); } catch {} } };
let browser;
try {
  browser = await chromium.launch({ executablePath: findChromium(), headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 2480, height: 1000 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('[sheet] pageerror', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('[sheet] console.error', m.text()); });

  await waitFor(async () => { await page.goto(`${BASE}/tools/teams-sheet/crests.html`, { timeout: 8000 }); return true; }, 40000, 'crests page');
  await waitFor(() => page.evaluate(() => window.__ready), 20000, 'crests ready');
  await page.locator('#sheet').screenshot({ path: join(OUT, `${PREFIX}-crests.png`) });
  console.log('saved crests');

  await page.goto(`${BASE}/tools/teams-sheet/kits.html`, { timeout: 30000 });
  await waitFor(() => page.evaluate(() => window.__ready), 40000, 'kits ready');
  for (const [name, yaw, close, w, h] of [['front', 0, false, 2400, 900], ['back', Math.PI, false, 2400, 900], ['side', Math.PI / 3, false, 2400, 900], ['close-front', 0, true, 2400, 1800], ['close-back', Math.PI, true, 2400, 1800]]) {
    await page.evaluate(({ w, h }) => { const c = document.getElementById('gl'); c.width = w; c.height = h; window.__sheet.resize(w, h); }, { w, h });
    await page.evaluate(([y, c]) => window.__sheet.render(y, c), [yaw, close]);
    const url = await page.evaluate(() => document.getElementById('gl').toDataURL('image/png'));
    writeFileSync(join(OUT, `${PREFIX}-kits-${name}.png`), Buffer.from(url.split(',')[1], 'base64'));
    console.log('saved kits', name);
  }
  const flat = await page.evaluate(() => document.getElementById('flat').toDataURL('image/png'));
  writeFileSync(join(OUT, `${PREFIX}-kits-flat.png`), Buffer.from(flat.split(',')[1], 'base64'));
  console.log('SHEETS DONE');
} catch (e) {
  console.log('SHEETS FAILED', e.message);
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } catch {}
  stopServer();
}
