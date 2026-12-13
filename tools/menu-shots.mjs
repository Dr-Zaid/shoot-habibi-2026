// Headless pictures of every screen of the menus (src/ui/menu/), to look at. Nothing is checked here except that each screen opens.
// Usage: node tools/menu-shots.mjs <output folder> [only,these,names] [size ...]      sizes like 1440x900 (default: 1440x900 and 1280x720)
// Its own dev server (SHOTS_PORT, default 5263). The pairing service is blocked, so "no room code" is the real thing; the pictures with a
// code and with phones put made-up ones in through the menus' own `roomStatus` and a stand-in for the phones (nothing is paired).
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { clickItem, pressKey, remember, waitScreen } from '../tests/e2e/menu-nav.mjs';

const ROOT = join(import.meta.dirname, '..');
const [OUT, only = '', ...sizeArgs] = process.argv.slice(2);
if (!OUT) {
  console.error('usage: node tools/menu-shots.mjs <output folder> [names|all] [1440x900 ...]');
  process.exit(2);
}
const PORT = Number(process.env.SHOTS_PORT || 5263);
const names = only && only !== 'all' ? only.split(',') : null;
const sizes = (sizeArgs.length ? sizeArgs : ['1440x900', '1280x720']).map((s) => s.split('x').map(Number));
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  for (const n of readdirSync(cache).filter((x) => x.startsWith('chromium_headless_shell-')).sort().reverse())
    for (const sub of readdirSync(join(cache, n)))
      for (const bin of ['chrome-headless-shell', 'headless_shell']) if (existsSync(join(cache, n, sub, bin))) return join(cache, n, sub, bin);
  throw new Error('No Chromium found under ~/Library/Caches/ms-playwright');
}

const server = await createServer({ root: ROOT, logLevel: 'error', server: { port: PORT, strictPort: true, host: 'localhost', hmr: false } });
await server.listen();
const browser = await chromium.launch({ executablePath: findChromium(), headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--mute-audio'] });

const LEARNED = { learned: true, lastInput: 'keyboard', difficulty: 'normal' };
/** Puts a code on screen, and `n` phones (the last one still has to tap Set when `setting`). */
const pair = (page, n, setting = false) =>
  page.evaluate(
    ([count, waiting]) => {
      const f = window.__game.front;
      f.roomStatus('open', 'HBNK', 'https://192.168.1.20:5173/pad/?room=HBNK');
      f.port.phones = () => [0, 1].map((i) => ({ connected: i < count, ready: i < count && !(waiting && i === count - 1), dropped: false }));
      f.changed();
    },
    [n, setting],
  );
const focus = (page, id) => page.evaluate((i) => window.__game.front.send({ t: 'focus', id: i }), id);
const open = (page, screen) => page.evaluate((s) => window.__game.front.show(s), screen);

/** name: [options of an earlier visit (null: a first visit), what to do, extra query] */
const SHOTS = {
  '01-title': [null, async () => {}],
  '02-connect-searching': [null, async (p) => pressKey(p, 'Enter', 'connect'), '', 300],
  '03-connect-no-code': [null, async (p) => { await pressKey(p, 'Enter', 'connect'); await p.waitForSelector('#noCode', { timeout: 20000 }); }],
  '04-connect-code': [null, async (p) => { await pressKey(p, 'Enter', 'connect'); await pair(p, 0); }],
  '05-connect-two-phones': [null, async (p) => { await pressKey(p, 'Enter', 'connect'); await pair(p, 1); await sleep(900); await pair(p, 2, true); await sleep(180); }, '', 0],
  '06-welcome': [null, async (p) => { await pressKey(p, 'Enter', 'connect'); await pair(p, 0); await pressKey(p, 'Enter', 'welcome'); }],
  '07-lesson-run': [null, async (p) => { await pressKey(p, 'Enter', 'connect'); await pressKey(p, 'Enter', 'welcome'); await pressKey(p, 'Enter', 'lesson'); await sleep(900); }],
  '08-lesson-phone-tackle': [null, async (p) => { await open(p, 'welcome'); await pressKey(p, 'Enter', 'lesson'); await pair(p, 1); await p.evaluate(() => { const l = window.__game.front.lesson; l.index = 3; l.setUp(); }); await sleep(900); }],
  '09-main': [LEARNED, async (p) => { await pressKey(p, 'Enter', 'main'); await pair(p, 0); }],
  '10-main-cup-focus-two-phones': [LEARNED, async (p) => { await pressKey(p, 'Enter', 'main'); await pair(p, 2); await focus(p, 'cup'); await sleep(800); }],
  '11-main-no-code': [LEARNED, async (p) => { await pressKey(p, 'Enter', 'main'); await p.waitForSelector('#noCode', { timeout: 20000 }); await focus(p, 'settings'); }],
  '12-cup': [LEARNED, async (p) => { await pressKey(p, 'Enter', 'main'); await clickItem(p, 'cup'); await waitScreen(p, 'cup'); }],
  '13-teams-yours': [LEARNED, async (p) => { await pressKey(p, 'Enter', 'main'); await clickItem(p, 'exhibition'); await waitScreen(p, 'teams'); }],
  '14-teams-opponent': [LEARNED, async (p) => { await pressKey(p, 'Enter', 'main'); await clickItem(p, 'exhibition'); await waitScreen(p, 'teams'); await p.keyboard.press('Enter'); }],
  '15-teams-two-phones': [LEARNED, async (p) => { await pressKey(p, 'Enter', 'main'); await pair(p, 2); await clickItem(p, 'exhibition'); await waitScreen(p, 'teams'); await p.evaluate(() => window.__game.front.send({ t: 'key', key: 'confirm', by: 1 })); }],
  '16-setup': [LEARNED, async (p) => { await toSetup(p); }],
  '17-setup-difficulty-focus': [LEARNED, async (p) => { await toSetup(p); await focus(p, 'difficulty'); }],
  '18-lineup': [LEARNED, async (p) => { await toSetup(p); await clickItem(p, 'lineup'); await waitScreen(p, 'lineup'); }],
  '19-settings-match': [LEARNED, async (p) => { await pressKey(p, 'Enter', 'main'); await clickItem(p, 'settings'); await waitScreen(p, 'settings'); }],
  '20-settings-controls': [LEARNED, async (p) => toTab(p, 'controls')],
  '21-settings-picture': [LEARNED, async (p) => { await toTab(p, 'picture'); await focus(p, 'graphics'); }],
  '22-settings-sound': [LEARNED, async (p) => { await toTab(p, 'sound'); await focus(p, 'sound:volume0'); }],
  '23-settings-access': [LEARNED, async (p) => toTab(p, 'access')],
  '24-controls': [LEARNED, async (p) => { await pressKey(p, 'Enter', 'main'); await clickItem(p, 'controls'); await waitScreen(p, 'controls'); }],
  '25-credits': [LEARNED, async (p) => { await pressKey(p, 'Enter', 'main'); await clickItem(p, 'credits'); await waitScreen(p, 'credits'); }],
  '26-match-display': [LEARNED, async (p) => { await playing(p); }],
  '27-pause': [LEARNED, async (p) => { await playing(p); await pressKey(p, 'Escape', 'pause'); }],
  '28-pause-quit-sure': [LEARNED, async (p) => { await playing(p); await pressKey(p, 'Escape', 'pause'); await clickItem(p, 'quit'); }],
  '29-substitutions': [LEARNED, async (p) => { await playing(p); await pressKey(p, 'Escape', 'pause'); await clickItem(p, 'subs'); await p.waitForSelector('#pauseMenu'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); }],
  '30-full-time': [LEARNED, async (p) => { await toFullTime(p); await p.waitForSelector('#result.on'); }, '', 350],
  '31-result': [LEARNED, async (p) => { await toFullTime(p); await waitScreen(p, 'result'); }],
  '32-ready-match': [LEARNED, async (p) => pair(p, 1), '?mode=match&seed=1'],
  '33-ready-practice-no-code': [LEARNED, async (p) => { await p.waitForSelector('#noCode', { timeout: 20000 }); }, '?mode=practice'],
  '35-title-live-match': [null, async () => { await sleep(11500); }],
  '36-from-the-tv-into-the-match': [LEARNED, async (p) => { await pressKey(p, 'Enter', 'main'); await pair(p, 0); await sleep(600); await p.keyboard.press('Enter'); await sleep(90); }, '', 0],
  '37-lesson-done': [null, async (p) => { await open(p, 'lessonDone'); }],
  '34-big-display-and-frame-rate': [{ ...LEARNED, bigHud: true, showFps: true }, async (p) => { await playing(p); }],
};
async function toSetup(p) {
  await pressKey(p, 'Enter', 'main');
  await clickItem(p, 'exhibition');
  await waitScreen(p, 'teams');
  await p.keyboard.press('Enter');
  await pressKey(p, 'Enter', 'setup');
}
async function toTab(p, tab) {
  await pressKey(p, 'Enter', 'main');
  await clickItem(p, 'settings');
  await waitScreen(p, 'settings');
  await clickItem(p, 'tab', tab);
}
async function playing(p) {
  await pressKey(p, 'Enter', 'main');
  await pressKey(p, 'Enter', 'none');
  await p.evaluate(() => { const g = window.__game; g.manual = true; g.advance(4200, { feed: false }); g.advance(40, { draw: 8 }); });
  await sleep(300);
  await p.evaluate(() => { window.__game.manual = false; });
}
async function toFullTime(p) {
  await pressKey(p, 'Enter', 'main');
  await pressKey(p, 'Enter', 'none');
  await p.evaluate(() => { const g = window.__game; g.manual = true; g.advance(60000, { feed: false }); g.advance(1, { draw: 8 }); });
}

let failed = 0;
try {
  for (const [w, h] of sizes) {
    for (const [name, [options, act, query = '?menu=1&seed=7', settle = 700]] of Object.entries(SHOTS)) {
      if (names && !names.some((n) => name.startsWith(n))) continue;
      // SHOTS_LOCALE=ar-IQ: the browser's language, so a first visit (no remembered options) comes up in Arabic
      const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: w, height: h }, ...(process.env.SHOTS_LOCALE ? { locale: process.env.SHOTS_LOCALE } : {}) });
      if (options) await remember(ctx, options);
      await ctx.route(/peerjs\.com/, (r) => r.abort());
      await ctx.routeWebSocket(/peerjs\.com/, (ws) => ws.close());
      const page = await ctx.newPage();
      page.on('pageerror', (e) => { failed++; console.log(`[${name}] pageerror: ${e.message}`); });
      try {
        await page.goto(`https://localhost:${PORT}/${query}`);
        await page.waitForFunction(() => window.__game?.front, null, { timeout: 20000 });
        await page.evaluate(() => document.fonts.ready);
        await sleep(1300);
        await act(page);
        await sleep(settle);
        const small = await page.evaluate(() => [document.documentElement.scrollWidth > innerWidth, [...document.querySelectorAll('#menu .sc *')].filter((e) => e.children.length === 0 && e.textContent.trim() && e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).display !== 'inline').map((e) => `${e.tagName}.${e.className}: ${e.textContent.trim().slice(0, 40)}`)]);
        if (small[0] || small[1].length) console.log(`[${name} ${w}x${h}] text wider than its box:`, small[1].slice(0, 4).join(' | '));
        await page.screenshot({ path: join(OUT, `${name}-${w}x${h}.png`) });
      } catch (e) {
        failed++;
        console.log(`[${name} ${w}x${h}] FAILED: ${e.message.split('\n')[0]}`);
        await page.screenshot({ path: join(OUT, `${name}-${w}x${h}-FAILED.png`) }).catch(() => {});
      }
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  await server.close();
}
console.log(failed ? `${failed} problems` : 'all screens opened');
process.exit(failed ? 1 : 0);
