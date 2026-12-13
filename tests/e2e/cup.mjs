/**
 * Headless test of Cup mode (src/ui/menu/cup-mode.ts): a visitor with a keyboard plays cups until he has gone out once and lifted the
 * trophy once. The menus are walked with the keys (title, main menu, Cup, the team, Kick off, the result, back to the cup, Try again); each
 * match is the page's own knockout match at Easy, stepped to full time without drawing (`__game.manual` and `__game.advance`, as in
 * match-keyboard.mjs). Until the first loss nobody touches the keys (the home side plays with one man standing still); after it the
 * person's man is played on the keyboard by a simple player (see `playToEnd`). The results are the simulation's, nothing is set by hand.
 * Along the way: a match left in the middle (pause, Quit) keeps the cup at that round and is played again; the page is reloaded in the
 * middle of a cup and the cup comes back as it was; the other matches are worked out in a worker and stored; the trophy screen shows the
 * trophy, the crest, confetti and the top scorer.
 *
 * Every run is the same: the page's Math.random is seeded (CUP_SEED), so the draws and the cup's seeds repeat, and every match has its
 * tie's seed. If the simulation changes, the cups go differently and the test plays more of them (up to CUP_MAX), so it may take longer,
 * but it still has to reach a loss and a trophy for real.
 *
 *   E2E_PORT=5323 node tests/e2e/cup.mjs      (E2E_SHOTS=<folder> saves pictures; CUP_SEED, CUP_MAX)
 *
 * The menus are walked with Playwright's real key presses. In a match the keyboard player is a script inside the page that reads the match
 * (whose man is controlled, where the ball and the goal are) and dispatches synthetic keydown and keyup events on the window, which the page's
 * keyboard controller reads as it reads a person's keys; the page is moved with `__game.advance(4)` between its looks.
 *
 * Hooks used (window.__game, src/host/main.ts): read: `front.state`, `cup.state`, `cup.ready`, `cup.inWorker`, `match` (the keyboard player
 * reads its world, ball, `controlled(0)` and `attackDir`); driven: `manual`, `advance(n)`. Nothing in the cup or the match is set by hand.
 */
import { launch } from './launch.mjs';
import { createServer } from 'vite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clickItem, screenOf, waitScreen } from './menu-nav.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.E2E_PORT ?? 5323);
const BASE = `https://localhost:${PORT}`;
const SHOTS = process.env.E2E_SHOTS ?? '';
const CUP_SEED = Number(process.env.CUP_SEED ?? 7);
const CUP_MAX = Number(process.env.CUP_MAX ?? 40);
const HARD_TIMEOUT_MS = Number(process.env.CUP_TIMEOUT_MS ?? 1_500_000);
const results = [];
const started = Date.now();
const check = (name, ok, detail = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  return !!ok;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(page, fn, arg, ms, label) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.evaluate(fn, arg).catch(() => false)) return true;
    await sleep(100);
  }
  throw new Error(`timeout waiting for ${label}`);
}

let server;
let browser;
const hard = setTimeout(async () => {
  console.error('HARD TIMEOUT: the cup test took too long, shutting down');
  try { await browser?.close(); } catch {}
  try { await server?.close(); } catch {}
  process.exit(3);
}, HARD_TIMEOUT_MS);

const cupState = (page) => page.evaluate(() => window.__game.cup.state);
const stored = (page) => page.evaluate(() => localStorage.getItem('shoot-habibi.cup'));
const focus = (page) => page.evaluate(() => window.__game.front.state.focus);
let shotN = 0;
const shot = async (page, name) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${String(++shotN).padStart(2, '0')}-${name}.png`) });
};

/** From the title to the Cup screen, with the keys only. */
async function toCup(page) {
  await waitScreen(page, 'title', 30000);
  await page.waitForFunction(() => !!window.__game?.cup, null, { timeout: 20000 });
  await page.keyboard.press('Enter');
  await waitScreen(page, 'main');
  // with a cup waiting (a reload in the middle of one) the focus starts on the Cup poster; otherwise on Quick match, two to its left
  const waiting = await page.evaluate(() => !!document.querySelector('#menu .poster.cup .inCup'));
  if (!waiting) {
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
  }
  if ((await focus(page)) !== 'cup') throw new Error(`the main menu's focus is ${await focus(page)}, not the Cup poster`);
  await page.keyboard.press('Enter');
  await waitScreen(page, 'cup');
}

/** On the team screen: the first team (the focus starts on it), confirmed with Enter. Returns the new cup. */
async function pickTeam(page) {
  await waitFor(page, () => document.querySelectorAll('#menu .cupHalves ~ .strip .pick').length === 8, null, 5000, 'the eight crests');
  const before = (await cupState(page))?.seed ?? null;
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await waitFor(page, (b) => window.__game.cup.state !== null && window.__game.cup.state.seed !== b && !!document.querySelector('#menu .bkt'), before, 5000, 'the drawn bracket');
  return cupState(page);
}

/** Kicks off the next match from the bracket (Enter on Kick off), once its opponent is known. */
async function kickOff(page) {
  await waitFor(page, () => window.__game.cup.ready, null, 120000, 'the other results (the opponent)');
  if ((await focus(page)) !== 'cupPlay') {
    // the focus starts on Kick off; it moves there with the arrows otherwise
    await page.keyboard.press('ArrowUp');
  }
  await page.keyboard.press('Enter');
  await waitScreen(page, 'none', 20000);
  await page.waitForFunction(() => !!window.__game.match?.knockout && window.__game.match.control?.seats.length === 1, null, { timeout: 10000 });
}

/**
 * Plays the match to full time without drawing, on the keyboard: synthetic keydown and keyup events on the page (the page's keyboard
 * controller reads them as it reads a person's keys) from a simple player who looks at the pitch every few steps. With the ball he runs
 * at goal (arrows and Shift) and shoots from about 20 m (K held, then let go); when the other side has it he presses (J) towards the ball;
 * a loose ball he chases. The page moves on with `__game.advance`, which reads the keys once and runs the steps.
 */
async function playToEnd(page, idle) {
  await page.evaluate(() => { window.__game.manual = true; });
  for (let i = 0; i < 400; i++) {
    const done = await page.evaluate((idle) => {
      const g = window.__game;
      const held = (window.__cupKeys ??= new Set());
      const send = (want) => {
        for (const c of [...held]) if (!want.has(c)) { held.delete(c); window.dispatchEvent(new KeyboardEvent('keyup', { code: c, key: c })); }
        for (const c of want) if (!held.has(c)) { held.add(c); window.dispatchEvent(new KeyboardEvent('keydown', { code: c, key: c })); }
      };
      let shootHold = window.__cupShoot ?? 0;
      for (let n = 0; n < 300 && !g.match.finished; n++) {
        const m = g.match;
        const w = m.world;
        const b = w.ball;
        const me = m.controlled(0);
        const want = new Set();
        if (!idle && me >= 0 && m.state === 'play') {
          const p = w.players[me];
          const steer = (dx, dy) => {
            if (dx > 0.8) want.add('KeyD');
            if (dx < -0.8) want.add('KeyA');
            if (dy > 0.8) want.add('KeyW');
            if (dy < -0.8) want.add('KeyS');
          };
          const goalX = m.attackDir[0] * 52.5;
          const ownerTeam = b.owner < 0 ? -1 : b.owner < 11 ? 0 : 1;
          if (b.owner === me) {
            steer(goalX - p.x, -p.y * 0.6);
            want.add('ShiftLeft');
            if (Math.hypot(goalX - p.x, p.y) < 21) {
              shootHold++;
              if (shootHold < 16) want.add('KeyK');
              else if (shootHold > 22) shootHold = 0;
            } else shootHold = 0;
          } else if (ownerTeam === 1) {
            shootHold = 0;
            want.add('KeyJ');
            steer(b.x - p.x, b.y - p.y);
          } else if (ownerTeam === -1) {
            shootHold = 0;
            steer(b.x - p.x, b.y - p.y);
            want.add('ShiftLeft');
          }
        } else shootHold = 0;
        send(want);
        g.advance(4, { feed: false });
      }
      window.__cupShoot = shootHold;
      if (g.match.finished) send(new Set());
      return g.match.finished;
    }, idle);
    if (done) break;
  }
  const m = await page.evaluate(() => {
    const g = window.__game;
    const k = g.match.knockout;
    return { score: [g.match.score[0], g.match.score[1]], period: k.period, pens: k.penalties ? [...k.penalties] : null, winner: k.winner(g.match), decided: k.decidedIn };
  });
  await waitScreen(page, 'result', 15000);
  return m;
}
async function backToCup(page) {
  if ((await focus(page)) !== 'toCup') throw new Error(`the result screen's focus is ${await focus(page)}`);
  await page.keyboard.press('Enter');
  await waitScreen(page, 'cup');
}

try {
  server = await createServer({ root: ROOT, logLevel: 'silent', server: { port: PORT, strictPort: true, host: true } });
  await server.listen();
  browser = await launch();
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } });
  await ctx.route(/peerjs\.com/, (r) => r.abort());
  await ctx.routeWebSocket(/peerjs\.com/, (ws) => ws.close());
  await ctx.addInitScript((seed) => {
    // the page's random choices repeat on every run: the cup's draw, its seed (the match seeds come from it)
    let s = seed >>> 0;
    Math.random = () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    if (!localStorage.getItem('shoot-habibi.options')) localStorage.setItem('shoot-habibi.options', JSON.stringify({ learned: true, lastInput: 'keyboard', half: 3, difficulty: 'easy' }));
  }, CUP_SEED);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}/?menu=1&gfx=minimum`);

  // ---- a new cup
  await toCup(page);
  check('the Cup screen opens on the team select when there is no cup', !!(await page.$('#menu .cupHalves')));
  await shot(page, 'pick');
  let cup = await pickTeam(page);
  check('choosing a team draws a cup and stores it', cup && cup.order.length === 8 && JSON.parse(await stored(page)).v === 1, cup && `you: ${cup.you}`);
  await shot(page, 'drawn');

  // ---- leaving a match in the middle keeps the cup at that round
  await kickOff(page);
  await page.evaluate(() => { window.__game.manual = true; window.__game.advance(2400, { feed: false }); });
  check('a cup match is a knockout match for one player', await page.evaluate(() => !!window.__game.match.knockout && window.__game.match.control.seats.length === 1));
  check('kicking off marks the match as unfinished in the save', JSON.parse(await stored(page)).left === true);
  await page.keyboard.press('Escape');
  await waitScreen(page, 'pause');
  await clickItem(page, 'quit');
  await clickItem(page, 'quit');
  await waitScreen(page, 'main');
  const poster = await page.evaluate(() => document.querySelector('#menu .poster.cup .inCup')?.textContent ?? '');
  check('back in the main menu the Cup poster says the cup is in progress, and has the focus', /Cup in progress: quarter-final/.test(poster) && (await focus(page)) === 'cup', `${poster} / focus ${await focus(page)}`);
  await page.keyboard.press('Enter');
  await waitScreen(page, 'cup');
  const left = await cupState(page);
  // his quarter-final (the other ties may have been worked out meanwhile) has no result, and the card says so
  const mine = Math.floor(left.order.indexOf(left.you) / 2);
  check('after leaving, the cup is at the same round with no result, and says the match is waiting', left.left === true && left.seed === cup.seed && left.results[0][mine] === null && left.results[1].every((x) => x === null) && !!(await page.$('#menu .nextCard .cupNote')));
  await shot(page, 'left');

  // ---- cups until one loss and one trophy
  let losses = 0;
  let trophies = 0;
  let reloaded = false;
  let sawWorker = false;
  let matches = 0;
  let pens = 0;
  let extra = 0;
  let cups = 1;
  while ((losses < 1 || trophies < 1) && cups <= CUP_MAX) {
    await kickOff(page);
    const before = await cupState(page);
    // until the first loss nobody touches the keys (the home side plays with one man standing, and loses); after it, the keyboard player plays
    const idle = losses === 0;
    const m = await playToEnd(page, idle);
    (sawWorker ||= await page.evaluate(() => window.__game.cup.inWorker)), matches++;
    if (m.pens) pens++;
    if (m.period > 0) extra++;
    await backToCup(page);
    const after = await cupState(page);
    const recorded = after.left === false && after.results.flat().filter(Boolean).length > before.results.flat().filter(Boolean).length;
    if (!check(`match ${matches} (cup ${cups}, ${idle ? 'nobody on the keys' : 'played on the keys'}): ${m.score.join('-')}${m.pens ? `, ${m.pens.join('-')} pens` : m.period ? ' a.e.t.' : ''}, ${m.winner === 0 ? 'won' : 'lost'}; recorded in the save`, recorded && (m.winner === 0 || m.winner === 1))) break;
    if (m.pens) check('a shoot-out decided it: its score is in the save', JSON.stringify(after.results).includes(`[${m.pens[0]},${m.pens[1]}]`) || JSON.stringify(after.results).includes(`[${m.pens[1]},${m.pens[0]}]`));

    if (!reloaded && (await page.$('#menu .bkt'))) {
      // ---- close the tab in the middle of the cup (a reload): it comes back as it was
      reloaded = true;
      const saved = await stored(page);
      await page.reload();
      await toCup(page);
      check('after a reload the cup is back exactly as it was, on the bracket', (await stored(page)) === saved && !!(await page.$('#menu .bkt')) && JSON.stringify(await cupState(page)) === saved);
      await shot(page, 'reloaded');
    }

    if (await page.$('#menu .cupOut')) {
      losses++;
      check('going out shows the elimination screen with Try again', (await focus(page)) === 'cupAgain' && !!(await page.$('#menu .outPot')));
      if (losses === 1) await shot(page, 'out');
      await page.keyboard.press('Enter');
      await waitFor(page, () => !!document.querySelector('#menu .cupHalves'), null, 5000, 'the team select again');
      cup = await pickTeam(page);
      cups++;
    } else if (await page.$('#menu .champ')) {
      trophies++;
      const parts = await page.evaluate(() => ({
        trophy: !!document.querySelector('#menu .champ .bigPot img, #menu .champ .bigPot svg'),
        crest: !!document.querySelector('#menu .champ .podium .crestBox'),
        confetti: document.querySelectorAll('#menu .confetti i').length,
        road: document.querySelectorAll('#menu .road li').length,
        top: !!document.querySelector('#menu .topMan'),
      }));
      check('winning the final shows the trophy screen: trophy, crest, confetti, the road of three matches and the top scorer', parts.trophy && parts.crest && parts.confetti > 20 && parts.road === 3 && parts.top, JSON.stringify(parts));
      await shot(page, 'champion');
      if (losses < 1) {
        await page.keyboard.press('Enter');
        await waitFor(page, () => !!document.querySelector('#menu .cupHalves'), null, 5000, 'the team select again');
        cup = await pickTeam(page);
        cups++;
      }
    } else {
      check('after a win the bracket shows the next match', !!(await page.$('#menu .nextCard')));
    }
  }
  check(`a loss and a trophy were both reached (${cups} cups, ${matches} matches, ${extra} into extra time, ${pens} on penalties)`, losses >= 1 && trophies >= 1);
  check('the page was reloaded in the middle of a cup', reloaded);
  check('the other matches were worked out in a worker (seen at some point of the run: after a reload late in a cup a new page may have nothing left for one)', sawWorker || (await page.evaluate(() => window.__game.cup.inWorker)));
  check('no errors on the page', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  check('the cup test ran to the end', false, e instanceof Error ? e.message : String(e));
} finally {
  clearTimeout(hard);
  try { await browser?.close(); } catch {}
  try { await server?.close(); } catch {}
}
const failed = results.filter((x) => !x).length;
console.log(`${failed === 0 ? '\nCUP TEST PASSED (' : `\nCUP TEST FAILED (${failed} of `}${results.length} checks) in ${Math.round((Date.now() - started) / 1000)} s`);
process.exit(failed === 0 ? 0 : 1);
