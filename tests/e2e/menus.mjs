/**
 * Headless test of the menus as a visitor with a phone meets them (src/ui/menu/): the whole way from the title to a match, driven by a
 * simulated phone's stick and buttons, then two phones choosing their teams, then the page without the pairing service.
 *
 * Part A needs no network: the pairing service is blocked, so the page must say so in plain words, offer Retry and the keyboard, and the
 * keyboard must reach a match. Part B needs the public PeerJS broker; if it cannot be reached the test says so and exits with code 2.
 *
 *   node tests/e2e/menus.mjs        (port: E2E_PORT, default 5183; E2E_SHOTS=<folder> saves pictures)
 *
 * Hooks used: `__game.front.state`, `__game.front.lesson` and `__game.summary()` are read, nothing is set.
 */
import { launch } from './launch.mjs';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { menusClosed, pressKey, screenOf, waitScreen } from './menu-nav.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.E2E_PORT ?? 5183);
const BASE = `https://localhost:${PORT}`;
const SHOTS = process.env.E2E_SHOTS ?? '';
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms, label) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {}
    await sleep(80);
  }
  throw new Error(`timeout waiting for ${label}`);
}
function findChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  for (const n of readdirSync(cache).filter((x) => x.startsWith('chromium_headless_shell-')).sort().reverse())
    for (const sub of readdirSync(join(cache, n)))
      for (const bin of ['chrome-headless-shell', 'headless_shell']) if (existsSync(join(cache, n, sub, bin))) return join(cache, n, sub, bin);
  throw new Error('No Chromium found under ~/Library/Caches/ms-playwright');
}

let server;
let browser;
let exitCode = 0;
const hard = setTimeout(async () => {
  console.error('HARD TIMEOUT: the menu test took too long, shutting down');
  try { await browser?.close(); } catch {}
  try { await server?.close(); } catch {}
  process.exit(3);
}, 240_000);

try {
  server = await createServer({ root: ROOT, logLevel: 'silent', server: { port: PORT, strictPort: true, host: true } });
  await server.listen();
  browser = await launch();
  const shot = async (page, name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); } };
  const openHost = async (blocked) => {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } });
    if (blocked) {
      await ctx.route(/peerjs\.com/, (r) => r.abort());
      await ctx.routeWebSocket(/peerjs\.com/, (ws) => ws.close());
    }
    const page = await ctx.newPage();
    page.on('pageerror', (e) => { results.push(false); console.log(`FAIL  [host] pageerror: ${e.message}`); });
    await page.goto(`${BASE}/?menu=1&gfx=minimum`);
    await waitScreen(page, 'title', 20000);
    await page.waitForFunction(() => !!window.__game?.front, null, { timeout: 20000 });
    return page;
  };

  // ================================================================ part A: no pairing service
  {
    const host = await openHost(true);
    await pressKey(host, 'Space', 'connect');
    const t0 = Date.now();
    await host.waitForSelector('#noCode', { timeout: 12000 });
    check('without the pairing service the page says so within a few seconds', Date.now() - t0 < 10000, `${((Date.now() - t0) / 1000).toFixed(1)} s`);
    const words = await host.textContent('#noCode');
    check('in plain words, with a Retry button and the keyboard offered', /No room code yet/.test(words) && /keyboard works/.test(words) && (await host.isVisible('#menu button[data-f="retry"]')) && (await host.isVisible('#menu button[data-f="play"]')), words);
    await host.click('#menu button[data-f="retry"]');
    await host.waitForSelector('#noCode', { timeout: 12000 });
    check('after Retry it comes back to the same words, never an endless wait', true);
    await host.click('#menu button[data-f="play"]');
    await waitScreen(host, 'welcome');
    await pressKey(host, 'Escape', 'main');
    await pressKey(host, 'Enter', 'none');
    check('with the keyboard a first-time visitor who skips the lesson is in a match', await host.evaluate(() => window.__game.started && window.__game.match.control.seats.length === 1));
    await host.context().close();
  }

  // ================================================================ part B: phones
  const host = await openHost(false);
  let code;
  try {
    code = await waitFor(() => host.evaluate(() => window.__game.roomCode), 25000, 'a room code');
  } catch {
    console.log('BROKER NOT REACHABLE: no room code in 25 seconds. Part A is reported above; no pass is claimed for the phones.');
    exitCode = 2;
    throw new Error('broker unreachable');
  }
  const newPhone = async (token) => {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 844, height: 390 }, hasTouch: true });
    await ctx.addInitScript((t) => { try { localStorage.setItem('shoothabibi-token', t); } catch {} }, token);
    const page = await ctx.newPage();
    await page.goto(`${BASE}/pad/?room=${code}`);
    await page.tap('#connectBtn');
    await waitFor(() => page.evaluate(() => document.getElementById('calibrate').classList.contains('on')), 25000, 'the phone linked');
    const at = async (sel) => { const b = await (await page.$(sel)).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
    return {
      page,
      at,
      async set() {
        await page.tap('#setBtn');
        await waitFor(() => page.evaluate(() => document.getElementById('play').classList.contains('on')), 5000, 'the phone\'s play screen');
      },
      /** Pushes the stick one way and lets go: one step of the focus. */
      async stick(x, y) {
        // in a menu the phone shows arrows: press their middle and slide to one; in play, the stick
        const box = await page.evaluate(() => (document.body.classList.contains('menu') ? (({ x, y, width, height }) => ({ x, y, width, height }))(document.getElementById('arrows').getBoundingClientRect()) : null));
        const [cx, cy, reach] = box ? [box.x + box.width / 2, box.y + box.height / 2, box.width * 0.4] : [150, 250, 58];
        await page.mouse.move(cx, cy);
        await page.mouse.down();
        await page.mouse.move(cx + reach * x, cy - reach * y, { steps: 3 });
        await sleep(200);
        await page.mouse.up();
        await sleep(250);
      },
      async button(sel) {
        await page.mouse.move(...(await at(sel)));
        await page.mouse.down();
        await sleep(200);
        await page.mouse.up();
        await sleep(250);
      },
      labels: () => page.evaluate(() => ['bPass', 'bShoot'].map((id) => (document.querySelector(`#${id} .word`) ?? document.getElementById(id)).textContent).join()),
    };
  };
  const focus = () => host.evaluate(() => window.__game.front.state.focus);
  const slot = (i) => host.evaluate((n) => document.getElementById(`pill${n}`)?.textContent ?? '', i);
  const pick = () => host.evaluate(() => window.__game.front.state.pick);

  await pressKey(host, 'Enter', 'connect');
  check('the code to scan is on screen', (await host.isVisible('#qr svg')) && (await host.textContent('#roomCode')) === code, code);
  const one = await newPhone('tok-menu-1');
  await waitFor(async () => /Tap Ready/.test(await slot(0)), 5000, 'slot 1 filled');
  check('a phone that links fills the first place and is told what is left to do', /Player 1/.test(await slot(0)), await slot(0));
  await one.set();
  await waitFor(async () => /You are in!/.test(await slot(0)), 5000, 'slot 1 ready');
  check('after Set it says "You are in!"', true);
  await waitFor(async () => (await one.labels()) === 'OK,Back', 3000, 'OK and Back on the phone').catch(() => {});
  check('the phone\'s buttons say OK and Back', (await one.labels()) === 'OK,Back', await one.labels());
  await shot(host, 'menus-connected');
  await shot(one.page, 'menus-phone');
  await one.button('#bPass');
  await waitScreen(host, 'welcome');
  await one.button('#bPass');
  await waitScreen(host, 'lesson');
  await waitFor(async () => (await one.labels()) === 'Pass,Shoot', 3000, 'the play labels');
  check('OK goes on to the lesson, where the buttons are the game\'s again', true);
  await one.stick(1, 0);
  await waitFor(() => host.evaluate(() => window.__game.world.players[0].x > 8.05), 8000, 'the learner runs');
  check('the stick runs there', true);
  await one.button('#pauseBtn');
  await waitScreen(host, 'main');
  check('Pause on the phone skips the lesson', true);
  await waitFor(() => one.page.evaluate(() => document.body.classList.contains('menu')), 3000, 'the phone back in its menu state');
  await one.stick(1, 0);
  check('one push of the stick moves the focus by one', (await focus()) === 'exhibition', await focus());
  await one.button('#bPass');
  await waitScreen(host, 'teams');
  await one.button('#bShoot');
  await waitScreen(host, 'main');
  check('Shoot goes back, to where the focus was', (await focus()) === 'exhibition', await focus());

  const two = await newPhone('tok-menu-2');
  await two.set();
  await waitFor(async () => /You are in!/.test(await slot(1)), 5000, 'slot 2 ready');
  await one.button('#bPass');
  await waitScreen(host, 'teams');
  const before = await pick();
  await two.stick(1, 0);
  const moved = await pick();
  check('with two phones each moves only his own mark', moved.cursor[0] === before.cursor[0] && moved.cursor[1] !== before.cursor[1], JSON.stringify(moved));
  await two.button('#bPass');
  check('Player 2 is ready, Player 1 still chooses', JSON.stringify((await pick()).ready) === '[false,true]' && (await screenOf(host)) === 'teams');
  await shot(host, 'menus-two-phones-teams');
  await one.button('#bPass');
  await waitScreen(host, 'setup');
  // OK held down through the kick-off: it must not become a pass
  await one.page.mouse.move(...(await one.at('#bPass')));
  await one.page.mouse.down();
  await waitScreen(host, 'none');
  check('OK on Kick off starts the match, with a human on each side', await host.evaluate(() => window.__game.started && window.__game.match.control.seats.map((s) => s.team).join() === '0,1'));
  await waitFor(() => host.evaluate(() => window.__game.summary().steps > 30), 60000, 'half a second of play');
  const held = await host.evaluate(() => window.__game.world.players[window.__game.match.controlled(0)].power);
  check('the press that chose Kick off does not charge a kick', held === 0, `power ${held}`);
  await one.page.mouse.up();
  await two.button('#pauseBtn');
  await waitScreen(host, 'pause');
  check('Pause on the second phone pauses for both', await host.evaluate(() => window.__game.paused));
  await two.stick(0, -1);
  await two.button('#bPass');
  await waitFor(() => host.evaluate(() => !!document.querySelector('#pauseMenu')), 4000, 'the substitutions');
  const names = await host.evaluate(() => [document.querySelector('#pauseMenu .man .name').textContent, window.__game.match.teams[1].players[0].name]);
  check('and opens the substitutions of his own team', names[0] === names[1], names.join(' / '));
  await two.button('#bShoot');
  await waitFor(() => host.evaluate(() => !document.querySelector('#pauseMenu')), 4000, 'the list closed');
  check('Back closes them and the pause screen is still there', (await screenOf(host)) === 'pause');
  // a pause made by a person stays until that person resumes it (finding 1a): Player 1's Back does not end Player 2's pause
  await one.button('#bShoot');
  await sleep(400);
  check('Back on the pause screen from the other player does not resume (the pause is Player 2\'s)', (await screenOf(host)) === 'pause' && (await host.evaluate(() => window.__game.paused)));
  await two.button('#bShoot');
  await waitScreen(host, 'none');
  check('Back on the pause screen from the player who paused resumes', (await menusClosed(host)) && (await host.evaluate(() => !window.__game.paused)));
} catch (e) {
  if (exitCode !== 2) {
    exitCode = 1;
    console.log(`MENU E2E ERROR: ${e.stack ?? e.message}`);
  }
} finally {
  clearTimeout(hard);
  try { await browser?.close(); } catch {}
  try { await server?.close(); } catch {}
}
const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
if (exitCode === 0 && failed > 0) exitCode = 1;
console.log(exitCode === 0 ? 'MENU E2E PASS' : exitCode === 2 ? 'MENU E2E INCOMPLETE: broker unreachable (exit 2)' : 'MENU E2E FAIL');
process.exit(exitCode);
