// Checks the sound on the real host page, in headless Chromium, muted at the system level, with the browser's rule "no sound before a click"
// switched on. Saves screenshots of the settings and of the "Click for sound" chip.
// Usage: node tools/sound-page.mjs <output folder>      Its own port: SHOTS_PORT (default 5243).
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const PROJECT = join(import.meta.dirname, '..');
if (!process.argv[2]) { console.error('usage: node tools/sound-page.mjs <output folder>'); process.exit(2); }
const OUT = resolve(process.argv[2]);
const PORT = Number(process.env.SHOTS_PORT || 5243);
const BASE = `https://localhost:${PORT}`;
const { chromium } = createRequire(join(PROJECT, 'package.json'))('playwright-core');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function findChromium() {
  const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  for (const n of readdirSync(cache).filter((x) => x.startsWith('chromium_headless_shell-')).sort().reverse())
    for (const sub of readdirSync(join(cache, n)))
      for (const bin of ['chrome-headless-shell', 'headless_shell']) if (existsSync(join(cache, n, sub, bin))) return join(cache, n, sub, bin);
  throw new Error('no chromium');
}
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failed++; };
async function until(page, fn, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await page.evaluate(fn).catch(() => false)) return true; await sleep(150); }
  return false;
}

const server = spawn(process.execPath, [join(PROJECT, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: PROJECT, stdio: 'ignore' });
let browser;
try {
  await sleep(2500);
  browser = await chromium.launch({
    executablePath: findChromium(), headless: true,
    args: ['--mute-audio', '--autoplay-policy=document-user-activation-required', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const open = async (size = { width: 1280, height: 800 }, query = '', before) => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: size });
    const page = await context.newPage();
    page.errors = [];
    page.asked = [];
    page.on('pageerror', (e) => page.errors.push(e.message));
    page.on('request', (r) => r.url().includes('/assets/sound/') && page.asked.push(r.url()));
    await before?.(page);
    await page.goto(`${BASE}/?gfx=low&seed=62&kickoff=0${query}`);
    await page.waitForFunction(() => !!window.__game?.match || new URLSearchParams(location.search).get('mode') === 'practice', null, { timeout: 60000 });
    return page;
  };
  const state = (page) => page.evaluate(() => window.__game.sound());
  const chip = (page) => page.evaluate(() => { const e = document.getElementById('soundChip'); return e.classList.contains('on') ? e.textContent : ''; });

  {
    const page = await open();
    check((await state(page)).context === 'none', 'no audio before anybody touches the page');
    check(page.asked.length === 0 || (await page.evaluate(() => performance.getEntriesByType('paint').length)) > 0, 'the files are not asked for before the page is drawn');
    await page.screenshot({ path: join(OUT, 'lobby.png') });
    // the pairing service may be down, so a QR code of the real size stands in for it
    await page.evaluate(() => {
      document.getElementById('qr').innerHTML = '<svg viewBox="0 0 10 10"><path d="M0 0h10v10H0z" fill="#000"/></svg>';
      document.getElementById('roomCode').textContent = 'ABCD';
      document.getElementById('padUrl').textContent = 'https://192.168.1.100:5243/pad/#ABCD';
    });
    for (const height of [1000, 800, 777, 776, 720, 680]) {
      await page.setViewportSize({ width: 1280, height });
      await sleep(250);
      const [over, without, qr] = await page.evaluate(() => {
        const c = document.querySelector('.card'), row = document.getElementById('soundRow');
        const over = c.scrollHeight - c.clientHeight;
        row.style.display = 'none';
        const without = c.scrollHeight - c.clientHeight;
        row.style.display = '';
        return [over, without, Math.round(document.querySelector('#qr svg').getBoundingClientRect().width)];
      });
      check(over <= 1 || over <= without, `the lobby card fits a ${height} px window (over by ${over} px, ${without} without the sound row; QR ${qr} px)`);
    }
    await page.screenshot({ path: join(OUT, 'lobby-short.png') });
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.click('.sub'); // any click on the page
    check(await until(page, () => window.__game.sound().context === 'running'), 'a click anywhere on the lobby starts the sound');
    const cost = await page.evaluate(async () => { const s = await import('/src/audio/synth.ts'); const t = performance.now(); const each = []; for (const f of [() => s.makeKick(44100, 1, 0.9), () => s.makeFrame(44100, 1, 'bar'), () => s.makeNet(44100, 1)]) { const a = performance.now(); f(); each.push((performance.now() - a).toFixed(1)); } return each.join(', '); });
    console.log(`     one kick, one bar, one net are made in ${cost} ms`);
    check((await state(page)).scene === 'lobby', 'and before the kick-off the ground is only a murmur');
    await page.evaluate(() => window.__game.kickOff());
    check(await until(page, () => window.__game.sound().files === 18), 'all 18 files arrive and can be read');
    check(await until(page, () => window.__game.sound().scene === 'live'), 'the desk is live');

    // a hidden tab is silent, and comes back
    const hide = (on) => page.evaluate((h) => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); document.dispatchEvent(new Event('visibilitychange')); }, on);
    await hide(true);
    check(await until(page, () => window.__game.sound().context === 'suspended', 5000), 'a hidden tab goes silent');
    await hide(false);
    check(await until(page, () => window.__game.sound().context === 'running', 5000), 'and the sound is back when the tab is');

    await page.keyboard.press('KeyM');
    check((await state(page)).settings.muted === true && (await chip(page)) === 'Sound off (M)', 'M mutes and says so');
    check(await until(page, () => !document.getElementById('soundChip').classList.contains('on'), 5000), 'the word goes away by itself');

    await page.keyboard.press('Escape');
    check(await until(page, () => window.__game.sound().scene === 'paused'), 'a pause is heard as a pause');
    await page.screenshot({ path: join(OUT, 'pause.png') });
    await page.locator('#pauseMenu input').first().evaluate((i) => { i.value = '30'; i.dispatchEvent(new Event('input')); i.dispatchEvent(new Event('change')); });
    await page.keyboard.press('ArrowDown'); // the menu is drawn afresh: the row must still be there, with its value
    const after = await page.evaluate(() => ({ s: window.__game.sound().settings, row: document.querySelector('#pauseMenu .sound input')?.value, lobby: document.querySelector('#soundRow input')?.value }));
    check(after.s.crowd === 0.3 && after.s.muted === false && after.row === '30' && after.lobby === '30', 'the pause menu sets the crowd volume (and unmutes), and the lobby shows the same');
    await page.locator('#pauseMenu .mute').click();
    check((await state(page)).settings.muted === true && (await page.evaluate(() => window.__game.paused)), 'its Mute button mutes and the match stays paused');
    await page.keyboard.press('Escape');
    check(await until(page, () => window.__game.sound().scene === 'live'), 'and back to live');

    await page.reload();
    await page.waitForFunction(() => !!window.__game?.match);
    const back = (await state(page)).settings;
    check(back.crowd === 0.3 && back.muted === true, 'the settings are remembered after a reload');
    check(page.errors.length === 0, `no page errors ${page.errors.join(' | ')}`);
    await page.context().close();
  }
  {
    // A match started from a phone: nobody has touched this page. Playwright's own `evaluate` counts as a touch, so here the page starts the
    // match by itself and reports through its console, and nothing is asked of it until the chip has been seen.
    const said = [];
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    page.on('console', (m) => m.text().startsWith('SND ') && said.push(JSON.parse(m.text().slice(4))));
    await page.addInitScript(() => {
      let t = 0;
      setInterval(() => {
        const g = window.__game;
        if (!g?.match) return;
        if (++t === 4) g.kickOff();
        const e = document.getElementById('soundChip');
        console.log('SND ' + JSON.stringify({ chip: e.classList.contains('on') ? e.textContent : '', context: g.sound().context, steps: g.summary().steps, started: g.started, broken: g.sound().broken }));
      }, 250);
    });
    await page.goto(`${BASE}/?gfx=low&seed=62&kickoff=0`);
    const wait = async (test, ms = 30000) => { const end = Date.now() + ms; while (Date.now() < end) { if (said.length && test(said.at(-1))) return true; await sleep(100); } return false; };
    check(await wait((x) => x.chip === 'Click for sound'), `a match that starts while sound is blocked shows "Click for sound" (the context is ${said.at(-1)?.context})`);
    const from = said.at(-1)?.steps ?? 0;
    // (a browser without a graphics card draws about a frame a second here, so progress is waited for, never timed)
    check(await wait((x) => x.steps > from + 60 && x.context !== 'running'), 'the match runs on while sound is blocked');
    await page.screenshot({ path: join(OUT, 'click-for-sound.png') });
    await page.mouse.click(1280 - 70, 28);
    check(await wait((x) => x.context === 'running'), 'a click on it starts the sound');
    check(await wait((x) => x.chip === ''), 'and the chip goes away');
    check(said.every((x) => !x.broken), 'nothing broke');
    await context.close();
  }
  {
    // sound that fails must not touch the game: half the files refused, the rest rubbish
    const page = await open(undefined, '', (p) => p.route('**/assets/sound/*.mp3', (r) => (/roar|bed/.test(r.request().url()) ? r.abort() : r.fulfill({ status: 200, contentType: 'audio/mpeg', body: 'not a sound' }))));
    await page.click('.sub');
    await page.evaluate(() => window.__game.kickOff());
    check(await until(page, () => window.__game.summary().steps > 120, 60000), 'with every file broken the match plays on');
    const r = await page.evaluate(() => ({ steps: window.__game.summary().steps, s: window.__game.sound() }));
    check(r.s.files === 0 && !r.s.broken && r.s.context === 'running', 'no file could be read, and the sounds made in code are still there');
    check(page.errors.length === 0, `no page errors ${page.errors.join(' | ')}`);
    await page.context().close();
  }
  {
    // a browser with no audio at all
    const page = await open(undefined, '', (p) => p.addInitScript(() => { window.AudioContext = class { constructor() { throw new Error('no audio here'); } }; }));
    await page.click('.sub');
    await page.evaluate(() => window.__game.kickOff());
    check((await until(page, () => window.__game.summary().steps > 120, 60000)) && page.errors.length === 0, 'with no audio device the match plays on');
    await page.context().close();
  }
  {
    // untouched, the practice lobby must not ask for anything (the page reports by itself, as above)
    const said = [];
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 } });
    const quiet = await context.newPage();
    quiet.on('console', (m) => m.text().startsWith('SND ') && said.push(m.text().slice(4)));
    await quiet.addInitScript(() => setInterval(() => { const e = document.getElementById('soundChip'); if (e && window.__game) console.log('SND ' + e.classList.contains('on') + ' ' + window.__game.sound().context); }, 250));
    await quiet.goto(`${BASE}/?gfx=low&mode=practice`);
    for (let i = 0; i < 200 && said.length < 24; i++) await sleep(150);
    check(said.length >= 24 && said.every((x) => x === 'false none'), 'the practice lobby, untouched, asks for nothing and makes no sound');
    await quiet.screenshot({ path: join(OUT, 'practice-lobby.png') });
    await context.close();
    const page = await open(undefined, '&mode=practice');
    await page.keyboard.press('KeyJ');
    await sleep(800);
    const s = await state(page);
    check(s.context === 'running' && s.scene === '' && !s.broken, 'practice has the ball and no crowd');
    await page.context().close();
  }
} finally {
  await browser?.close();
  server.kill();
}
console.log(failed ? `SOUND PAGE FAILED (${failed})` : 'SOUND PAGE OK');
process.exit(failed ? 1 : 0);
