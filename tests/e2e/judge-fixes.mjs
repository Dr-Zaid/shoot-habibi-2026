/**
 * Headless checks of the judge's findings, reproduced the way the judge found them, with real pages: the computer page and simulated phones.
 *
 *   1a  a phone that reconnects during the other player's pause does not resume it; a phone that dropped holds the match until it is back on
 *       its play screen, then a 3, 2, 1; the phone's settings panel pauses and closing it resumes.
 *   1b  a linked phone that never tapped Ready is not seated at Let's play: the computer plays that side, and both screens say so.
 *   2   a reload of the computer page keeps its room code, and the phones come back by themselves with their own numbers; a computer page
 *       that is gone is called gone on the phone after a while, which then joins a typed new code.
 *   4   the kick-off of a human's team waits for him (the clock stays at 0:00), with a prompt on both screens; after 6 s the computer takes it.
 *   5   half time is a card that waits; Continue starts the second half.
 *   11  a hidden tab pauses.
 *
 * Needs the public PeerJS broker; if it cannot be reached the test says so and exits with code 2. Browsers through tests/e2e/launch.mjs only.
 * Hooks read on the computer page: `__game.summary()`, `__game.paused`, `__game.holds`, `__game.roomCode`, `__game.match`, `__game.front.state`;
 * set: `__game.manual` and `__game.advance(n)` once, to run the first half close to its end without waiting three minutes. On the phones:
 * `__pad.state` is read; the phones are driven only by taps and mouse presses.
 *
 *   E2E_PORT=5363 node tests/e2e/judge-fixes.mjs
 */
import { launch } from './launch.mjs';
import { createServer } from 'vite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { remember, screenOf, waitScreen } from './menu-nav.mjs';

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

let server;
let browser;
let exitCode = 0;
const hard = setTimeout(async () => {
  console.error('HARD TIMEOUT: the test took too long, shutting down');
  try { await browser?.close(); } catch {}
  try { await server?.close(); } catch {}
  process.exit(3);
}, 420_000);

try {
  server = await createServer({ root: ROOT, logLevel: 'silent', server: { port: PORT, strictPort: true, host: true } });
  await server.listen();
  browser = await launch();
  const shot = async (page, name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); } };

  const openHost = async (address, ctx) => {
    const c = ctx ?? (await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } }));
    const page = await c.newPage();
    page.on('pageerror', (e) => { results.push(false); console.log(`FAIL  [host] pageerror: ${e.message}`); });
    await page.goto(`${BASE}/${address}`);
    await page.waitForFunction(() => !!window.__game?.front, null, { timeout: 30000 });
    return page;
  };
  const codeOf = async (host) => {
    try {
      return await waitFor(() => host.evaluate(() => window.__game.roomCode), 30000, 'a room code');
    } catch {
      console.log('BROKER NOT REACHABLE: no room code in 30 seconds. No pass is claimed.');
      exitCode = 2;
      throw new Error('broker unreachable');
    }
  };
  /** A phone with no motion sensor (so it never readies itself): it links, and taps Ready only when told. */
  const newPhone = async (token, code) => {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 844, height: 390 }, hasTouch: true });
    await ctx.addInitScript((t) => { try { localStorage.setItem('shoothabibi-token', t); } catch {} }, token);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => { results.push(false); console.log(`FAIL  [phone ${token}] pageerror: ${e.message}`); });
    await page.goto(`${BASE}/pad/?room=${code}`);
    await page.tap('#connectBtn');
    await waitFor(() => page.evaluate(() => document.getElementById('calibrate').classList.contains('on')), 30000, `phone ${token} linked`);
    const at = async (sel) => { const b = await (await page.$(sel)).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
    return {
      page,
      ctx,
      state: () => page.evaluate(() => window.__pad.state),
      async ready() {
        await page.tap('#setBtn');
        await waitFor(() => page.evaluate(() => document.getElementById('play').classList.contains('on')), 5000, `phone ${token} play screen`);
      },
      async tap(sel) { await page.tap(sel); await sleep(250); },
      async stick(x, y, ms = 400) {
        await page.mouse.move(150, 250);
        await page.mouse.down();
        await page.mouse.move(150 + 58 * x, 250 - 58 * y, { steps: 3 });
        await sleep(ms);
        await page.mouse.up();
      },
    };
  };
  const g = (host, fn, arg) => host.evaluate(fn, arg);
  const steps = (host) => g(host, () => window.__game.summary()?.steps ?? 0);
  const notice = (host) => g(host, () => { const e = document.getElementById('notice'); return e.classList.contains('on') ? e.textContent : ''; });

  // ================================================================ the second judge: the reminder at a penalty; a cup waiting after a reload
  {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } });
    await remember(ctx, { learned: true, lastInput: 'keyboard', half: 3, difficulty: 'normal' });
    const host = await openHost('?kickoff=0&half=3&difficulty=normal&gfx=low&seed=3', ctx);
    const coach = () => g(host, () => { const e = document.getElementById('coach'); return e.classList.contains('on') ? e.textContent : ''; });
    // a penalty for the home team (the keyboard's): the reminder says aim and shoot, not the defending words
    const stage = (team) => host.evaluate((tm) => {
      const g = window.__game;
      g.restart(3);
      g.advance(260, { feed: true });
      g.match.awardPenalty(tm);
      g.manual = false;
      g.kickOff();
    }, team);
    await stage(0);
    await waitFor(async () => /Aim/.test(await coach()), 8000, 'the taker\'s reminder').catch(() => {});
    const taker = await coach();
    check('2nd judge 1: at his penalty the corner reminder says aim and shoot, not Switch, Help, Press, Tackle', /Aim/.test(taker) && /Hold Shoot/.test(taker) && !/Switch|Help|Press|Tackle/.test(taker), taker);
    await shot(host, 'j2-1-penalty-taker');
    await stage(1);
    await waitFor(async () => /[Dd]ive/.test(await coach()), 8000, 'the keeper\'s reminder').catch(() => {});
    const keeper = await coach();
    check('2nd judge 1: as the keeper facing one it says dive', /Dive as he strikes/.test(keeper) && !/Switch|Press|Tackle/.test(keeper), keeper);
    await shot(host, 'j2-1-penalty-keeper');
    await host.evaluate(() => { window.__game.manual = true; });
    // a cup in progress, then a reload: the main menu shows it and the focus is on it
    await host.evaluate(async () => {
      const mod = await import('/src/ui/menu/cup-model.ts');
      const ids = (await import('/src/ui/menu/teams.ts')).allTeams().map((x) => x.id);
      let c = mod.newCup(ids, ids[0], 7);
      c = mod.withYourResult(c, [2, 0], null, false, true, []);
      new mod.CupStore(localStorage, ids).save(c);
    });
    await host.goto(`${BASE}/?menu=1&gfx=low`);
    await waitScreen(host, 'title', 30000);
    await host.keyboard.press('Enter');
    await waitScreen(host, 'main');
    await sleep(500);
    const poster = await g(host, () => document.querySelector('#menu .poster.cup')?.textContent ?? '');
    const focus = await g(host, () => window.__game.front.state.focus);
    check('2nd judge 3: after a reload mid-cup the Cup poster says "Cup in progress: semi-final"', /Cup in progress: semi-final/.test(poster), poster);
    check('2nd judge 3: and the focus is on it', focus === 'cup', focus);
    await shot(host, 'j2-3-main-cup-waiting');
    await host.keyboard.press('Enter');
    await waitScreen(host, 'cup');
    check('2nd judge 3: Enter goes straight to the cup', true);
    await ctx.close();
  }

  // ================================================================ 1b and 4: an unready Player 2 at Let's play; the kick-off waits
  {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } });
    await remember(ctx, { learned: true, lastInput: 'phone', half: 3, difficulty: 'easy' });
    const host = await openHost('?menu=1&gfx=minimum&kickoff=0&seed=4', ctx);
    const code = await codeOf(host);
    await host.keyboard.press('Enter');
    await waitScreen(host, 'connect');
    const one = await newPhone('judge-one', code);
    const two = await newPhone('judge-two', code);
    await one.ready();
    await waitFor(async () => /Tap Ready/.test(await g(host, () => document.getElementById('pill1').textContent)), 5000, 'slot 2 says tap Ready');
    check('1b: the connect screen tells Player 2 what is left: tap Ready (the phone\'s button says Ready)', true, await g(host, () => document.getElementById('pill1').textContent));
    const addr = await g(host, () => document.getElementById('padAddress')?.textContent ?? '');
    check('8: the connect screen shows the address to type, short (no https, no ?room=)', /localhost|\d+\.\d+\.\d+\.\d+/.test(addr) && /\/pad\b/.test(addr) && !/https?:|\?room/.test(addr), addr);
    await shot(host, '1b-connect');
    // Player 1 presses Let's play (OK on his phone), then Quick match
    await host.keyboard.press('Enter'); // Let's play
    await waitScreen(host, 'main');
    await host.keyboard.press('Enter'); // Quick match
    await waitScreen(host, 'none');
    const seats = await g(host, () => window.__game.match.control.seats.length);
    check('1b: the unready Player 2 is not seated: one human, the computer plays the other side', seats === 1, `seats ${seats}`);
    check('1b: the big screen says so', /did not tap Ready/.test(await notice(host)), await notice(host));
    await waitFor(async () => /started without you/.test((await two.state()).note), 4000, 'the note on phone 2').catch(() => {});
    check('1b: and so does Player 2\'s phone', /started without you/.test((await two.state()).note), (await two.state()).note);
    await shot(two.page, '1b-phone2-left-out');

    // 4: the kick-off is Player 1's team's: the match waits for him
    await sleep(1800);
    const s0 = await steps(host);
    const prompt = await g(host, () => { const e = document.getElementById('kickPrompt'); return e?.classList.contains('on') ? e.textContent : ''; });
    check('4: the kick-off waits for its human: no step, the clock at 00:00', s0 === 0 && (await g(host, () => document.getElementById('hudClock').textContent)) === '00:00', `steps ${s0}`);
    check('4: the big screen prompts him', /Pass/.test(prompt) && /kick off/.test(prompt), prompt);
    check('4: his phone prompts him too', /Tap Pass to kick off/.test((await one.state()).note), (await one.state()).note);
    await shot(host, '4-kickoff-prompt');
    await shot(one.page, '4-phone-kickoff-note');
    // nobody touches anything: after about 6 s the computer takes it for him
    await waitFor(async () => (await steps(host)) > 30, 9000, 'the computer took the kick-off');
    const ball = await g(host, () => { const b = window.__game.match.world.ball; return Math.hypot(b.x, b.y); });
    await sleep(800);
    const ball2 = await g(host, () => { const b = window.__game.match.world.ball; return Math.hypot(b.x, b.y); });
    check('4: after the wait the computer takes it: the match runs and the ball leaves the centre spot', ball > 0.3 || ball2 > 2, `ball ${ball.toFixed(2)} then ${ball2.toFixed(2)} m from the spot`);
    check('4: the prompts go away', !(await g(host, () => document.getElementById('kickPrompt').classList.contains('on'))) && (await one.state()).note === '');
    // the second judge, 2: the phone's Help button says that holding it brings the keeper out
    await waitFor(async () => (await one.state()).words.includes('Help'), 30000, 'the defending buttons').catch(() => {});
    const hint = await one.page.evaluate(() => document.getElementById('bLong').dataset.hint ?? '');
    check('2nd judge 2: the phone\'s Help button says "hold: keeper comes out"', /keeper comes out/.test(hint), hint || (await one.state()).words.join());
    await shot(one.page, 'j2-2-phone-help');
    // Player 2 taps Ready now: he plays from the next match
    await two.ready();
    await sleep(500);
    check('1b: Player 2 tapping Ready during the match is told he plays from the next one; the seats stay', /next match/.test(await notice(host)) && (await g(host, () => window.__game.match.control.seats.length)) === 1, await notice(host));
    // a phone that is not in this match may open its settings without stopping the others
    await two.tap('#gearBtn');
    await sleep(500);
    check('10: the settings of a phone left out of the match do not pause it', !(await g(host, () => window.__game.paused)));
    await two.tap('#closeSettings');

    // 11: a hidden tab pauses
    await host.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await sleep(300);
    const h = await g(host, () => window.__game.holds);
    check('11: a hidden tab pauses the match (and the pause screen is there)', (await g(host, () => window.__game.paused)) && h.reasons.some((r) => r.kind === 'hidden') && (await screenOf(host)) === 'pause', JSON.stringify(h.reasons));
    await host.evaluate(() => { delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange')); });
    const a = await steps(host);
    await sleep(700);
    check('11: it stays paused when the tab comes back, until somebody resumes', (await steps(host)) === a && (await g(host, () => window.__game.paused)));
    await host.keyboard.press('Escape');
    await waitFor(async () => !(await g(host, () => window.__game.paused)), 3000, 'resumed by Escape');
    check('11: Escape on the computer resumes', true);

    // 10: the phone's settings pause, closing them resumes after a count-in
    await one.tap('#gearBtn');
    await waitFor(() => g(host, () => window.__game.paused), 3000, 'paused by the gear').catch(() => {});
    check('10: opening the settings on the phone pauses the match', await g(host, () => window.__game.paused && window.__game.holds.reasons.some((r) => r.kind === 'gear')));
    await shot(host, '10-gear-paused');
    const tilt = await one.page.evaluate(() => ({ on: document.querySelector('#tiltSeg button[data-v="on"]').disabled, shown: document.querySelector('#tiltSeg button.on')?.dataset.v, why: document.getElementById('tiltWhy').textContent }));
    check('10: on a phone with no tilt, "Sprint by: Tilt" is greyed with a reason and Button is shown', tilt.on && tilt.shown === 'off' && /no tilt|not allowed/.test(tilt.why), JSON.stringify(tilt));
    await shot(one.page, '10-phone-settings-no-tilt');
    await one.tap('#closeSettings');
    await waitFor(() => g(host, () => window.__game.holds.count > 0), 3000, 'the count-in').catch(() => {});
    const count = await g(host, () => document.getElementById('countIn')?.textContent ?? '');
    check('10: closing them counts in 3, 2, 1 on the big screen', /^[123]$/.test(count), count);
    await shot(host, '10-count-in');
    await waitFor(async () => !(await g(host, () => window.__game.paused)), 5000, 'running after the count-in');
    check('10: then the match runs again', true);
    // the phone's top bar and its note on smaller phones
    for (const [w, hgt] of [[667, 375], [800, 340]]) {
      await one.page.setViewportSize({ width: w, height: hgt });
      await sleep(300);
      await shot(one.page, `phone-play-${w}x${hgt}`);
    }
    await ctx.close();
    await one.ctx.close();
    await two.ctx.close();
  }

  // ================================================================ 1a: two players; a reconnect during the other's pause; a drop
  {
    const host = await openHost('?mode=match&seed=2&kickoff=1&difficulty=easy&half=3&gfx=minimum');
    const code = await codeOf(host);
    const one = await newPhone('judge-a', code);
    const two = await newPhone('judge-b', code);
    await one.ready();
    await two.ready();
    await waitFor(() => g(host, () => window.__game.match.control.seats.length === 2), 5000, 'two seats');
    await host.keyboard.press('Enter');
    await waitFor(() => g(host, () => window.__game.started), 5000, 'kick-off');
    await two.stick(1, 0, 300); // Player 2's team kicks off: he takes it
    await waitFor(async () => (await steps(host)) > 20, 10000, 'play');
    // the judge's case 1: B pauses, A's page is reloaded, A comes back
    await two.tap('#pauseBtn');
    await waitFor(() => g(host, () => window.__game.paused), 3000, 'B paused');
    await one.page.reload();
    await one.page.tap('#connectBtn');
    await waitFor(() => one.page.evaluate(() => window.__pad.state.linkOpen && document.getElementById('calibrate').classList.contains('on')), 30000, 'A back on its ready screen');
    await sleep(800);
    const s1 = await steps(host);
    await sleep(800);
    check('1a: A reconnects during B\'s pause, on its ready screen: the match stays paused', (await g(host, () => window.__game.paused)) && (await steps(host)) === s1);
    check('1a: the big screen asks A to tap Ready, and does not say he is in', /tap Ready/.test(await notice(host)) && !/is in/.test(await notice(host)), await notice(host));
    await shot(host, '1a-host-after-reconnect');
    await one.ready();
    await sleep(600);
    check('1a: A taps Ready: still B\'s pause', await g(host, () => window.__game.paused && window.__game.holds.reasons.some((r) => r.kind === 'person' && r.by === 1)));
    check('1a: A\'s phone says whose pause it is', /Player 2 paused/.test((await one.state()).overlayLine), (await one.state()).overlayLine);
    await shot(one.page, '1a-phoneA-player2-paused');
    await one.tap('#pauseBtn');
    await sleep(400);
    check('1a: A\'s Pause button does not end B\'s pause', await g(host, () => window.__game.paused));
    await two.tap('#pauseBtn');
    await waitFor(async () => !(await g(host, () => window.__game.paused)), 3000, 'B resumed');
    const r0 = await steps(host);
    await sleep(600);
    check('1a: B resumes his own pause and the match runs', (await steps(host)) > r0);
    // a drop with nobody paused: held until the phone is back on its play screen, then 3, 2, 1
    await one.page.reload();
    await waitFor(() => g(host, () => window.__game.paused), 10000, 'held for the drop');
    await one.page.tap('#connectBtn');
    await waitFor(() => one.page.evaluate(() => window.__pad.state.linkOpen), 30000, 'A linked again');
    await sleep(1200);
    check('1a: the phone is linked again but on its ready screen: the match is still held', (await g(host, () => window.__game.paused && window.__game.holds.reasons.some((r) => r.kind === 'drop'))));
    await one.ready();
    await waitFor(() => g(host, () => window.__game.holds.count > 0), 3000, 'the count-in').catch(() => {});
    check('1a: once he taps Ready the count-in runs (3, 2, 1)', /^[123]$/.test(await g(host, () => document.getElementById('countIn').textContent)));
    await waitFor(async () => !(await g(host, () => window.__game.paused)), 5000, 'running again');
    check('1a: and then the match runs', true);

    // 5: half time is a card that waits; Continue starts the second half
    await g(host, () => { window.__game.manual = true; window.__game.advance(10800 - 240, { feed: false }); window.__game.manual = false; });
    await waitScreen(host, 'halftime', 20000);
    const card = await g(host, () => document.querySelector('#menu .breakCard')?.textContent ?? '');
    check('5: half time opens a card with the score, the numbers, Second half and Substitutions', /Half time/.test(card) && /Second half/.test(card) && /Substitutions/.test(card) && /Possession/.test(card), card.slice(0, 120));
    const h0 = await steps(host);
    await sleep(1500);
    check('5: the match waits behind the card', (await steps(host)) === h0 && (await g(host, () => window.__game.match.half)) === 2);
    check('5: the phones are menus on the card', (await one.state()).menu && (await two.state()).menu);
    await shot(host, '5-halftime-card');
    await host.keyboard.press('Enter'); // Second half (focused first)
    await waitScreen(host, 'none');
    // the second half is Player 1's team's kick-off (team 0): he takes it
    await one.stick(1, 0, 300);
    await waitFor(async () => (await steps(host)) > h0 + 20, 10000, 'the second half runs');
    check('5: Continue starts the second half', true);
    await host.context().close();
    await one.ctx.close();
    await two.ctx.close();
  }

  // ================================================================ 2: the computer page is reloaded, then closed
  {
    const host = await openHost('?mode=match&seed=3&kickoff=0&gfx=minimum');
    const code = await codeOf(host);
    const one = await newPhone('judge-x', code);
    const two = await newPhone('judge-y', code);
    await one.ready();
    await two.ready();
    await host.reload();
    await host.waitForFunction(() => !!window.__game?.front, null, { timeout: 30000 });
    const again = await waitFor(() => host.evaluate(() => window.__game.roomCode), 40000, 'a room code after the reload');
    check('2: after a reload the computer page has the same room code', again === code, `${code} -> ${again}`);
    await waitFor(() => g(host, () => window.__game.controllers().every((c) => c.connected && c.calibrated)), 30000, 'both phones back, ready').catch(() => {});
    const ctl = await g(host, () => window.__game.controllers().map((c) => `${c.connected}/${c.calibrated}`));
    const ps = [await one.state(), await two.state()];
    check('2: both phones come back by themselves, each with his own number, straight to play', ctl.join() === 'true/true,true/true' && ps[0].player === 0 && ps[1].player === 1 && ps.every((p) => p.linkOpen), `${ctl.join()} players ${ps.map((p) => p.player)}`);
    // the computer page is closed for good: after a while the phone says the truth and takes a new code
    await host.context().close();
    await waitFor(async () => (await one.state()).lost === 'gone', 40000, 'the phone says the game is gone').catch(() => {});
    const card = await one.page.evaluate(() => ({ on: document.getElementById('lostCard').classList.contains('on'), head: document.getElementById('lostHead').textContent, input: getComputedStyle(document.getElementById('newRoomRow')).display !== 'none', join: window.__pad.state.join, lost: window.__pad.state.lost, why: window.__pad.state.lastError }));
    check('2: after a while the phone says the computer started a new game, and offers to type the new code', card.on && /new game/.test(card.head) && card.input, JSON.stringify(card));
    await shot(one.page, '2-phone-new-game');
    const host2 = await openHost('?mode=match&seed=3&kickoff=0&gfx=minimum');
    const code2 = await codeOf(host2);
    await one.page.fill('#newRoomInput', code2);
    await one.page.tap('#retryBtn');
    await waitFor(() => one.page.evaluate(() => window.__pad.state.linkOpen && window.__pad.state.room), 30000, 'joined the new code').catch(() => {});
    const st = await one.state();
    check('2: the typed new code joins the new game', st.linkOpen && st.room === code2 && (await g(host2, () => window.__game.controllers()[0].connected)), `${st.room} ${st.linkOpen}`);
    await host2.context().close();
    await one.ctx.close();
    await two.ctx.close();
  }
} catch (e) {
  if (exitCode !== 2) {
    exitCode = 1;
    console.log(`JUDGE E2E ERROR: ${e.stack ?? e.message}`);
  }
} finally {
  clearTimeout(hard);
  try { await browser?.close(); } catch {}
  try { await server?.close(); } catch {}
}
const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
if (exitCode === 0 && failed > 0) exitCode = 1;
console.log(exitCode === 0 ? 'JUDGE E2E PASS' : exitCode === 2 ? 'JUDGE E2E INCOMPLETE: broker unreachable (exit 2)' : 'JUDGE E2E FAIL');
process.exit(exitCode);
