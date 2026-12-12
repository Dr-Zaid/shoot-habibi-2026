// Confirms the preview server on port 4173 is up and that the QR code points at this machine's network address.
// Usage: npm run build && npm run preview (in another process), then: node tools/check-preview.mjs
import { createRequire } from 'node:module';
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
const PROJECT = join(import.meta.dirname, "..");
const require = createRequire(join(PROJECT, 'package.json'));
const { chromium } = require('playwright-core');
const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
let exe;
for (const n of readdirSync(cache).filter((n) => n.startsWith('chromium_headless_shell-')).sort().reverse())
  for (const sub of readdirSync(join(cache, n))) for (const bin of ['chrome-headless-shell', 'headless_shell']) { const p = join(cache, n, sub, bin); if (!exe && existsSync(p)) exe = p; }
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  await page.goto('https://localhost:4173/');
  let padUrl = '';
  for (let i = 0; i < 100 && !padUrl; i++) { padUrl = await page.evaluate(() => (window.__game?.roomCode ? window.__game.padUrl : '')); if (!padUrl) await new Promise((r) => setTimeout(r, 200)); }
  console.log('pad address in the QR code:', padUrl || '(none)');
  if (padUrl) {
    const pad = await ctx.newPage();
    const res = await pad.goto(padUrl);
    console.log('pad page over the LAN address:', res.status(), await pad.title());
  }
} finally { await browser.close(); }
