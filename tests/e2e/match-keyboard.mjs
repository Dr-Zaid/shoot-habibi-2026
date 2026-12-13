/**
 * Headless browser test of the match (Milestone 3, step 7). It runs after the pairing walk-through in `npm run verify`
 * (`node tests/e2e/match-keyboard.mjs`), on its own dev server and headless Chromium.
 *
 * Part A needs no network: the host page in match mode at Easy with a fixed seed, driven only by keyboard events.
 *   - an address with parameters shows no menus, only the start card; nothing runs behind it (the clock counts every step); Enter kicks off;
 *   - the menus (src/ui/menu/, `?menu=1` beside the other parameters) are walked with the keyboard and the mouse as a visitor would: title,
 *     connect, the offer of the lesson, main menu, Practice and back, teams, match settings (half length and difficulty), Kick off;
 *   - in real time, holding a key moves the home team's controlled player and the clock and the page's score display run;
 *   - the scripted counter-attack (tests/e2e/match-scenario.mjs: pass to a teammate, control moves to him, run, shoot) is played in
 *     bounded attempts (seeds 1 to 10, one page, `__game.restart(seed)` between them) against the computer at Easy; it must pass to
 *     a teammate, shoot and score, and the score on the page's display (#hudScore) must read 1 - 0 for the home team;
 *   - the match page is played to full time (stepping the simulation without drawing), where the small card with the score appears, then
 *     the result screen with the same score, and its Rematch starts a new match at 0 - 0.
 * Part B needs the public PeerJS broker (exit code 2 if it cannot be reached, as in the pairing test; part A is reported either way):
 *   - a simulated phone (the pairing test's pad, touch and a faked motion sensor) becomes Player 1, the home team's human; its stick
 *     closes the start card and kicks off and moves a home player; with a second phone joining before kick-off, that one is Player 2, the
 *     away team's human, and moves an away player.
 *
 * Hooks into the host page, listed so nothing is hidden (all in window.__game, src/host/main.ts): `manual` (stop the page stepping and
 * drawing by itself: a headless browser is slower than real time), `advance(n)` (read the keyboard once, run n 60 Hz steps), `restart(seed)`,
 * `summary()`, `match`, and the placing calls named in tests/e2e/match-scenario.mjs. The address takes ?seed= ?kickoff=0 ?difficulty=.
 */
import { launch } from './launch.mjs';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { readdirSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keySet, playCounterAttack } from './match-scenario.mjs';
import { choiceText, clickItem, menusClosed, pressKey, screenOf, waitScreen } from './menu-nav.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.E2E_PORT ?? 5183);
const BASE = `https://localhost:${PORT}`;
const HARD_TIMEOUT_MS = 300_000;
const MAX_ATTEMPTS = 10;

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
}
function findChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  const names = readdirSync(cache).filter((n) => n.startsWith('chromium_headless_shell-')).sort().reverse();
  for (const n of names) {
    const dir = join(cache, n);
    for (const sub of readdirSync(dir)) {
      for (const bin of ['chrome-headless-shell', 'headless_shell']) {
        const p = join(dir, sub, bin);
        if (existsSync(p)) return p;
      }
    }
  }
  throw new Error('No Chromium found under ~/Library/Caches/ms-playwright');
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeoutMs, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {}
    await sleep(100);
  }
  throw new Error(`timeout waiting for ${label}`);
}

let server;
let browser;
let exitCode = 0;
const hard = setTimeout(async () => {
  console.error('HARD TIMEOUT: the match test took too long, shutting down');
  try { await browser?.close(); } catch {}
  try { await server?.close(); } catch {}
  process.exit(3);
}, HARD_TIMEOUT_MS);

try {
  server = await createServer({ root: ROOT, logLevel: 'error', server: { port: PORT, strictPort: true, host: true } });
  await server.listen();
  console.log(`dev server on ${BASE}`);
  const executablePath = findChromium();
  browser = await launch();

  // ================================================================ part A: the keyboard
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } });
  const host = await ctx.newPage();
  host.on('pageerror', (e) => console.log(`[host] pageerror: ${e.message}`));
  // `gfx=minimum` (here and in the two other host pages below): test setup only; this test checks play and pairing, not graphics.
  await host.goto(`${BASE}/?seed=1&kickoff=0&difficulty=easy&gfx=minimum`); // no mode in the address: Match is the default
  await waitFor(() => host.evaluate(() => !!window.__game?.match), 20000, 'the match page');
  const g = (fn, arg) => host.evaluate(fn, arg);
  const sum = () => g(() => window.__game.summary());

  check('the host page opens in Match mode by default', (await g(() => window.__game.mode)) === 'match');
  check('3D scene started (WebGL)', (await g(() => window.__game.stageError)) === '', await g(() => window.__game.stageError));
  check('an address with parameters shows only the start card, not the menus', (await screenOf(host)) === 'ready' && (await host.isVisible('#menu button[data-f="start"]')), await screenOf(host));
  await sleep(1200);
  check('nothing runs behind the start card: the clock has not moved', (await sum()).steps === 0);

  // ---- the menus, on their own page: the way of a first visit, with the keyboard and the mouse
  {
    const menu = await (await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } })).newPage();
    menu.on('pageerror', (e) => console.log(`[menu] pageerror: ${e.message}`));
    await menu.goto(`${BASE}/?menu=1&seed=1&kickoff=0&gfx=minimum`);
    await waitScreen(menu, 'title', 20000);
    const m = (fn, arg) => menu.evaluate(fn, arg);
    check('the menus open on the title, over a match of the computer against itself', await m(() => window.__game.match !== null && window.__game.match.control === null && !window.__game.started));
    await pressKey(menu, 'Enter', 'connect');
    check('a first visit goes on to connecting a phone, with the keyboard offered', (await menu.textContent('#menu button[data-f="play"]')).includes('Play with the keyboard'));
    await pressKey(menu, 'Enter', 'welcome');
    await clickItem(menu, 'skip');
    await waitScreen(menu, 'main');
    const modes = await m(() => ['quick', 'exhibition', 'cup', 'practice'].map((id) => document.querySelector(`#menu button[data-f="${id}"]`)?.querySelector('b')?.textContent));
    check('the main menu offers Quick match, Exhibition, Cup and Practice', modes.join() === 'Quick match,Exhibition,Cup,Practice', modes.join());
    const focused = await m(() => [document.querySelector('#menu button.f')?.dataset.f ?? 'none', window.__game.front.state.focus].join(' / '));
    check('and the focus is on Quick match', focused.startsWith('quick'), focused);
    await clickItem(menu, 'practice');
    await waitScreen(menu, 'none');
    check('Practice switches to the practice game (the empty pitch, two bodies)', (await m(() => window.__game.mode === 'practice' && window.__game.match === null && window.__game.world.players.length)) === 2);
    await pressKey(menu, 'Escape', 'pause');
    check('Escape pauses it', await m(() => window.__game.paused));
    await clickItem(menu, 'quit');
    await waitScreen(menu, 'main');
    check('Quit to menu goes back to the main menu, with the computer\'s match behind it again (22 players)', (await m(() => window.__game.mode === 'match' && !window.__game.paused && window.__game.world.players.length)) === 22);
    await clickItem(menu, 'exhibition');
    await waitScreen(menu, 'teams');
    await menu.keyboard.press('Enter');
    await pressKey(menu, 'Enter', 'setup');
    const halves = await choiceText(menu, 'half');
    check('the match settings offer 3, 5 (selected) and 8 minute halves', halves === '3 min,5 min*,8 min', halves);
    const diffs = await choiceText(menu, 'difficulty');
    check('and Easy (selected for a new player), Normal, Hard and Legend', diffs === 'Easy*,Normal,Hard,Legend', diffs);
    await clickItem(menu, 'half', '3');
    await clickItem(menu, 'difficulty', 'hard');
    await clickItem(menu, 'kickOff');
    await waitScreen(menu, 'none');
    const made = await m(() => ({ half: window.__game.match.halfMinutes, diff: window.__game.match.difficulty, started: window.__game.started, humans: window.__game.match.control.seats.length, players: window.__game.world.players.length }));
    check('Kick off starts a match with those choices (3 minute halves, Hard, one human, 22 players)', made.half === 3 && made.diff === 'hard' && made.started && made.humans === 1 && made.players === 22, JSON.stringify(made));
    check('and the menus are gone', await menusClosed(menu));
    await menu.context().close();
  }

  // a fresh match with the address's seed, for the real-time smoke check
  await g(() => { window.__game.restart(1); window.__game.manual = false; });

  // Enter kicks off; then, in real time, holding D moves the home team's controlled player to the right
  await host.keyboard.press('Enter');
  await waitFor(() => g(() => window.__game.started), 3000, 'kick-off by Enter');
  check('Enter kicks off and the start card closes', await menusClosed(host));
  // (Round 7: a real kick-off; nobody moves until the ball is played, by the person or, 8 s after the whistle, the computer for him)
  await waitFor(() => g(() => !window.__game.match.kickoffSetup), 20000, 'the kick-off taken');
  const s0 = await sum();
  const x0 = await g((i) => window.__game.match.world.players[i].x, s0.controlled[0]);
  check('the keyboard is the home team\'s human: he controls a home player (index below 11)', s0.controlled.length === 1 && s0.controlled[0] < 11, JSON.stringify(s0.controlled));
  await host.keyboard.down('KeyD');
  await host.keyboard.down('ShiftLeft');
  await waitFor(async () => (await sum()).steps > 150, 60000, '150 steps in real time');
  await host.keyboard.up('ShiftLeft');
  await host.keyboard.up('KeyD');
  const s1 = await sum();
  const x1 = await g((i) => window.__game.match.world.players[i].x, s1.controlled[0]);
  check('in real time the controlled player runs right while D is held', x1 - x0 > 1.5, `${(x1 - x0).toFixed(2)} m`);
  const clockText = await g(() => document.getElementById('hudClock').textContent);
  check('the display clock runs (not 00:00 any more)', clockText !== '00:00', clockText);
  const hudNames = await g(() => `${document.getElementById('hudHome').textContent}/${document.getElementById('hudAway').textContent}`);
  check('the display shows the two short names from the team files', hudNames === 'HOM/AWY', hudNames);
  const hudBox = await g(() => { const r = document.getElementById('hud').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  check('the display is small and in the top left corner (under 320 x 90 px, at the corner)', hudBox.x < 20 && hudBox.y < 20 && hudBox.w < 320 && hudBox.h < 90, JSON.stringify(hudBox));

  // ---- the scripted counter-attack, in bounded attempts
  let won = null;
  let tried = 0;
  for (let seed = 1; seed <= MAX_ATTEMPTS && !won; seed++) {
    tried++;
    await g((sd) => window.__game.restart(sd), seed);
    const r = await playCounterAttack(host);
    console.log(`  attempt ${tried} (seed ${seed}): passed to the teammate ${r.passedToMate} (step ${r.switchStep}), shot from ${r.shotFrom ? `${r.shotFrom.x.toFixed(1)}, ${r.shotFrom.y.toFixed(1)}` : 'no shot'}, scored ${r.scored}`);
    if (r.scored) won = { ...r, seed };
  }
  check('keyboard only: it scored within the bounded attempts', !!won, `${tried} of ${MAX_ATTEMPTS} attempts`);
  if (won) {
    check('it passed to a teammate first (control moved to player 10 by the assisted pass)', won.passedToMate && won.shooter === 10 && (await g(() => window.__game.match.control.assistedToMate)) >= 1);
    check('it ran at goal and shot with Shoot (shot from the opponent\'s half, x above 30)', won.shotFrom.x > 30, `x=${won.shotFrom.x.toFixed(1)}`);
    check('the match says home 1, away 0', JSON.stringify(won.summary.score) === '[1,0]', JSON.stringify(won.summary.score));
    const shown = await g(() => document.getElementById('hudScore').textContent);
    check('the page\'s score display reads "1 - 0"', shown === '1 - 0', shown);
    const cap = await g(() => document.getElementById('hudCaption').textContent);
    check('the caption says Goal HOM', cap === 'Goal HOM', cap);
  }

  // ---- the pass-target mark (Milestone 4 drawing): while the human holds the ball, the page draws a mark under the teammate the
  // simulation's `passPreview` names; it is read back from what the stage drew (`__game.markers()`), not from what it was told
  await g((sd) => window.__game.restart(sd), 1);
  await g(() => {
    const gm = window.__game;
    gm.manual = true;
    const m = gm.match;
    const A = m.controlled(0);
    m.world.placePlayer(A, 16, -10, 0);
    m.world.placeBall(16.4, -10);
    m.world.placePlayer(10, 27, 2.5, 0);
    m.control.refocus(m);
  });
  let mark = null;
  let named = -1;
  for (let i = 0; i < 40 && !mark; i++) {
    await g(() => window.__game.advance(3, { feed: true, draw: 1 }));
    const st = await g(() => {
      const gm = window.__game;
      const pv = gm.match.passPreview(0);
      return { pv, owner: gm.match.world.ball.owner, ctrl: gm.match.controlled(0), marks: gm.markers() };
    });
    named = st.pv.pass;
    const vis = st.marks?.filter((k) => k.human === 0 && k.kind === 'pass' && k.visible) ?? [];
    if (st.owner === st.ctrl && named >= 0 && vis.length === 1) mark = { ...vis[0], pv: st.pv };
  }
  check('while the human holds the ball, the page draws a pass-target mark', !!mark, mark ? `under player ${mark.player}` : 'no mark was drawn');
  if (mark) {
    check('the mark names the same player as passPreview (' + named + ')', mark.player === named, `mark ${mark.player}, passPreview ${named}`);
    const at = await g((i) => { const p = window.__game.match.world.players[i]; return { x: p.x, y: p.y }; }, named);
    check('the mark sits on that player (within 0.5 m on the pitch)', Math.hypot(mark.x - at.x, mark.y - at.y) < 0.5, `mark ${mark.x.toFixed(2)}, ${mark.y.toFixed(2)} player ${at.x.toFixed(2)}, ${at.y.toFixed(2)}`);
    const other = await g(() => window.__game.markers().filter((k) => k.human === 1 && k.visible).length);
    check('there is no second human, so there is no second set of marks', other === 0);
    // the ball leaves him: the mark goes
    await g(() => { const m = window.__game.match; m.world.placeBall(-30, 20); });
    await g(() => window.__game.advance(6, { feed: true, draw: 1 }));
    const gone = await g(() => window.__game.markers().filter((k) => k.visible).length);
    check('when he no longer holds the ball the mark is gone', gone === 0, `${gone} marks still drawn`);
  }

  // ---- to full time, without drawing: the result card and Play again
  await g(() => window.__game.restart(3));
  // to full time: a person who does nothing makes the match longer (his team's free kicks wait for him before the computer takes them)
  for (let i = 0; i < 6 && !(await g(() => window.__game.match.finished)); i++) await g(() => window.__game.advance(20000, { feed: false }));
  const fin = await sum();
  check('the match reaches full time (state fullTime, 90:00 on the clock)', fin.finished && fin.state === 'fullTime' && fin.clock.minute === 90, JSON.stringify(fin.clock));
  await g(() => window.__game.advance(1, { draw: 2 }));
  const card = await g(() => ({ on: document.getElementById('result').classList.contains('on') && getComputedStyle(document.getElementById('result')).display !== 'none', text: document.getElementById('resultScore').textContent, top: document.getElementById('result').getBoundingClientRect().bottom }));
  check('full time shows the result card with the score', card.on && /^HOM \d+ - \d+ AWY$/.test(card.text), card.text);
  check('the result card stays in the top third of the screen (the near side stays clear)', card.top > 0 && card.top < 720 / 3 + 40, `bottom at ${card.top.toFixed(0)} px of 720`);
  await waitScreen(host, 'result', 8000);
  const final = await g(() => ({ score: document.getElementById('finalScore').textContent, stats: [...document.querySelectorAll('#menu .stat span')].map((e) => e.textContent).join() }));
  check('a moment later the result screen opens with the same score and the numbers of the match', card.text.includes(final.score) && final.stats === 'Shots,On target,Possession,Passes completed,Cards', `${final.score} ${final.stats}`);
  await clickItem(host, 'rematch');
  const again = await sum();
  const same = await g(() => ({ teams: window.__game.match.teams.map((t) => t.shortName).join(), diff: window.__game.match.difficulty }));
  check('Rematch is the same match again: the same teams and difficulty', same.teams === 'HOM,AWY' && same.diff === 'easy', JSON.stringify(same));
  check('Rematch starts a new match at 0 - 0 with the clock at 00:00', again.started && !again.finished && again.score.join('-') === '0-0' && again.steps === 0, JSON.stringify(again.score));
  await g(() => { window.__game.manual = true; });

  // ================================================================ part B: a phone
  const ctxB = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } });
  const hostB = await ctxB.newPage();
  hostB.on('pageerror', (e) => console.log(`[host B] pageerror: ${e.message}`));
  await hostB.goto(`${BASE}/?mode=match&seed=1&kickoff=0&difficulty=easy&gfx=minimum`);
  let code = '';
  try {
    code = await waitFor(() => hostB.evaluate(() => window.__game?.roomCode || ''), 25000, 'a room code from the broker');
  } catch {
    console.log('');
    console.log('BROKER NOT REACHABLE: the host page did not get a room code in 25 seconds.');
    console.log('Part A (the keyboard) is reported above. The phone check needs internet access to the public PeerJS broker (0.peerjs.com). No pass is claimed for it.');
    exitCode = 2;
    throw new Error('broker unreachable');
  }
  const newPad = async (token) => {
    const c = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 844, height: 390 }, hasTouch: true });
    await c.addInitScript((t) => {
      try { localStorage.setItem('shoothabibi-token', t); } catch {}
      if (window.DeviceMotionEvent) window.DeviceMotionEvent.requestPermission = () => Promise.resolve('granted');
    }, token);
    const page = await c.newPage();
    page.on('pageerror', (e) => console.log(`[pad ${token}] pageerror: ${e.message}`));
    return page;
  };
  const tapSel = async (page, sel) => {
    const b = await (await page.$(sel)).boundingBox();
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  };
  const setGravity = (page, flatDeg) =>
    page.evaluate((f) => {
      const gr = 9.81, fl = (f * Math.PI) / 180;
      window.__fakeG = { x: gr * Math.cos(fl), y: 0, z: gr * Math.sin(fl) };
      if (!window.__fakeTimer) window.__fakeTimer = setInterval(() => window.dispatchEvent(new DeviceMotionEvent('devicemotion', { accelerationIncludingGravity: window.__fakeG })), 16);
    }, flatDeg);
  const connect = async (token) => {
    const page = await newPad(token);
    await page.goto(`${BASE}/pad/?room=${code}`);
    await setGravity(page, 30);
    await tapSel(page, '#connectBtn');
    await waitFor(() => page.evaluate(() => window.__pad.state.linkOpen && document.getElementById('calibrate').classList.contains('on')), 25000, 'a phone connected');
    await sleep(400);
    await tapSel(page, '#setBtn');
    await waitFor(() => page.evaluate(() => document.getElementById('play').classList.contains('on')), 5000, 'the phone\'s play screen');
    return page;
  };
  const sumB = () => hostB.evaluate(() => window.__game.summary());

  const pad1 = await connect('tok-match-1');
  const pill = await waitFor(() => hostB.evaluate(() => { const x = document.getElementById('pill0').textContent; return x.includes('You are in!') && x; }), 5000, 'the phone shown as ready');
  check('phone 1 is Player 1, shown for the home team on the start card', pill.includes('Player 1 (HOM)') && pill.includes('You are in!'), pill);
  check('with one phone the match has one human (the computer plays the away team)', (await hostB.evaluate(() => window.__game.match.control.seats.length)) === 1);
  check('nothing has started yet (the phone waiting at the start card does not kick off)', !(await sumB()).started);
  // the stick: up and right; it closes the start card and kicks off
  const before = await hostB.evaluate(() => { const m = window.__game.match; const p = m.world.players[m.controlled(0)]; return { i: m.controlled(0), x: p.x, y: p.y }; });
  await pad1.mouse.move(150, 250);
  await pad1.mouse.down();
  await pad1.mouse.move(185, 215, { steps: 4 });
  await waitFor(async () => (await sumB()).started, 5000, 'kick-off by the phone\'s stick');
  check('the phone\'s stick closes the start card and kicks off', await menusClosed(hostB));
  // (Round 7: a real kick-off; the stick moves the man once the ball has been played)
  await waitFor(() => hostB.evaluate(() => !window.__game.match.kickoffSetup), 20000, 'the kick-off taken');
  const from = await hostB.evaluate(() => { const m = window.__game.match; const i = m.controlled(0); const p = m.world.players[i]; return { i, x: p.x, y: p.y, steps: m.steps, team: m.teamOf(i), human: m.control.humanOf(i) }; });
  before.i = from.i;
  before.x = from.x;
  before.y = from.y;
  await waitFor(async () => (await hostB.evaluate(() => window.__game.match.steps)) > from.steps + 120, 60000, 'steps after the kick-off');
  const after = await hostB.evaluate((i) => { const p = window.__game.match.world.players[i]; return { x: p.x, y: p.y, team: window.__game.match.teamOf(i), human: window.__game.match.control.humanOf(i) }; }, before.i);
  await pad1.mouse.up();
  // (who he was when the run began: control may pass to a teammate during it, the receiver switch of Round 7)
  check('the phone moves a HOME player (team 0, human 1)', from.team === 0 && from.human === 0 && Math.hypot(after.x - before.x, after.y - before.y) > 1.5, `moved ${Math.hypot(after.x - before.x, after.y - before.y).toFixed(2)} m`);
  const away = await hostB.evaluate(() => window.__game.match.control.seats.map((s) => s.team).join());
  check('the only human is on the home team', away === '0', away);

  // ---- two phones: before kick-off the second phone takes the away team
  const hostC = await (await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } })).newPage();
  hostC.on('pageerror', (e) => console.log(`[host C] pageerror: ${e.message}`));
  await hostC.goto(`${BASE}/?mode=match&seed=1&kickoff=0&difficulty=easy&gfx=minimum`);
  code = await waitFor(() => hostC.evaluate(() => window.__game?.roomCode || ''), 25000, 'a second room code');
  const padA = await connect('tok-match-2a');
  const padB = await connect('tok-match-2b');
  const seats = await hostC.evaluate(() => window.__game.match.control.seats.map((s) => s.team).join());
  check('a second phone adds a second human on the away team (seats: home, away)', seats === '0,1', seats);
  const ctl = await hostC.evaluate(() => window.__game.match.control.snapshot());
  check('the two humans control a home player and an away player', ctl[0] < 11 && ctl[1] >= 11, JSON.stringify(ctl));
  const posB = await hostC.evaluate((i) => { const p = window.__game.match.world.players[i]; return { x: p.x, y: p.y }; }, ctl[1]);
  await padB.mouse.move(150, 250);
  await padB.mouse.down();
  await padB.mouse.move(185, 215, { steps: 4 });
  await waitFor(() => hostC.evaluate(() => window.__game.summary().steps > 100), 60000, 'steps with two phones');
  const posB2 = await hostC.evaluate((i) => { const p = window.__game.match.world.players[i]; return { x: p.x, y: p.y }; }, ctl[1]);
  await padB.mouse.up();
  check('the second phone moves the away team\'s player', Math.hypot(posB2.x - posB.x, posB2.y - posB.y) > 1.5, `${Math.hypot(posB2.x - posB.x, posB2.y - posB.y).toFixed(2)} m`);
  void padA;
} catch (e) {
  if (exitCode !== 2) {
    exitCode = exitCode || 1;
    console.log(`E2E ERROR: ${e.stack || e.message}`);
  }
} finally {
  clearTimeout(hard);
  try { await browser?.close(); } catch {}
  try { await server?.close(); } catch {}
}

const failed = results.filter((r) => !r.ok);
console.log('');
console.log(`${results.length - failed.length} passed, ${failed.length} failed`);
if (exitCode === 0 && failed.length > 0) exitCode = 1;
if (exitCode === 0) console.log('MATCH E2E PASS');
else if (exitCode === 2) console.log('MATCH E2E INCOMPLETE: broker unreachable (exit 2)');
else console.log('MATCH E2E FAIL');
process.exit(exitCode);
