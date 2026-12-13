/**
 * Round 7, builder C, in a real (headless) browser and with no internet: full screen, the phone that remembers its game, the Home Screen
 * tip, the error for a phone that cannot reach the computer, and a game controller that joins, drives the menus and plays.
 * The link is the stand-in of tests/pad/stub-transport.ts (phone page) and stub-host.ts (computer page).
 * Run: SHOTS_PORT=5223 node tests/pad/controllers.mjs <folder for the pictures>   (PART=phone or PART=computer runs one half; the computer's page is slow to load in a cold dev server)
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { open, phone, sleep, tap, waitFor } from './harness.mjs';

const OUT = process.argv[2];
const PART = process.env.PART ?? 'all';
if (OUT) mkdirSync(OUT, { recursive: true });
const shot = async (page, name) => OUT && (await page.screenshot({ path: join(OUT, name) }));
const env = await open();
let failed = 0;
const check = (name, ok, detail) => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${JSON.stringify(detail)}`);
};
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
/** An iPhone's Safari has no Fullscreen API for pages (docs/research.md); headless Chromium has one, so it is taken away. */
const noFullscreenApi = () => Object.defineProperty(document, 'fullscreenEnabled', { value: false });
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';

/** A fake controller on the computer's page: the browser's own list, edited from the test. */
const fakePadScript = () => {
  const pads = [null, null, null, null];
  const make = (index, id) => ({ index, id, connected: true, mapping: 'standard', timestamp: 0, buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })), axes: [0, 0, 0, 0] });
  navigator.getGamepads = () => pads;
  window.__pad = {
    plug(index = 0, id = 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)') {
      pads[index] = make(index, id);
      const ev = new Event('gamepadconnected');
      ev.gamepad = pads[index];
      window.dispatchEvent(ev);
    },
    unplug(index = 0) {
      const p = pads[index];
      if (!p) return;
      pads[index] = null;
      const ev = new Event('gamepaddisconnected');
      ev.gamepad = { ...p, connected: false };
      window.dispatchEvent(ev);
    },
    press(index, n, on = true, value) { pads[index].buttons[n] = { pressed: on, touched: on, value: value ?? (on ? 1 : 0) }; },
    axes(index, ...a) { a.forEach((v, i) => (pads[index].axes[i] = v)); },
  };
};

try {
  // ------------------------------------------------------------------ the phone
  if (PART !== 'computer') {
  {
    // an iPhone in Safari, first visit: nothing remembered, so it asks for the letters, and gives the Home Screen tip
    const p = await phone(env, { ua: IPHONE, room: '', init: noFullscreenApi });
    await sleep(300);
    const st = await p.page.evaluate(() => window.__pad.state);
    check('iPhone Safari offers the Home Screen tip, no button', st.fullscreenOffer === 'tip' && !(await p.page.locator('#installTip').isHidden()) && (await p.page.locator('#fsConnect').isHidden()), st.fullscreenOffer);
    check('with nothing remembered it asks for the letters', await p.page.locator('#roomRow').isVisible(), '');
    await shot(p.page, 'c1-iphone-first-visit-tip.png');
    await p.page.click('#tipClose');
    await p.page.reload();
    await sleep(300);
    check('the tip stays away once dismissed', await p.page.locator('#installTip').isHidden(), '');
    await p.ctx.close();
  }
  {
    // the Home Screen app: no tip, because it is full already
    const p = await phone(env, { ua: IPHONE, room: '', init: () => { Object.defineProperty(document, 'fullscreenEnabled', { value: false }); Object.defineProperty(navigator, 'standalone', { value: true }); } });
    await sleep(300);
    check('opened from the Home Screen: no tip', (await p.page.evaluate(() => window.__pad.state.fullscreenOffer)) === 'none' && (await p.page.locator('#installTip').isHidden()), '');
    await p.ctx.close();
  }
  {
    // a phone that remembers its game joins it by itself; the motion question waits for a tap (iOS), then it is the first screen
    const p = await phone(env, { ua: IPHONE, room: '', init: () => { Object.defineProperty(document, 'fullscreenEnabled', { value: false }); localStorage.setItem('shoothabibi-pad-room', 'ABCD'); } });
    await waitFor(() => p.page.evaluate(() => window.__pad.state.linkOpen), 8000, 'joined by itself');
    const st = await p.page.evaluate(() => window.__pad.state);
    check('remembered room: it joined by itself, with no tap and no scan', st.roomRemembered && st.linkOpen && st.room === 'ABCD', { room: st.room, remembered: st.roomRemembered });
    await waitFor(() => p.page.evaluate(() => window.__pad.state.waitingForStart), 5000, 'waiting for the start tap');
    check('on iOS the motion question was not asked without a tap', (await p.page.evaluate(() => window.__permissionCalls)) === 0, '');
    check('the button says Start', (await p.page.locator('#connectBtn').textContent()) === 'Start', await p.page.locator('#connectBtn').textContent());
    await shot(p.page, 'c2-remembered-game-start.png');
    await tap(p.page, '#connectBtn');
    await waitFor(() => p.page.evaluate(() => document.getElementById('calibrate').classList.contains('on')), 8000, 'the calibrate screen');
    const calls = await p.page.evaluate(() => ({ n: window.__permissionCalls, stack: window.__permissionStack }));
    check('the tap asked for motion, once, inside the tap handler', calls.n === 1 && /onConnectTap/.test(calls.stack), { n: calls.n });
    await p.ctx.close();
  }
  {
    // Android Chrome: no motion question to wait for, so it goes straight to the first screen; and a real full screen button
    const p = await phone(env, { ua: ANDROID, room: '', init: () => { localStorage.setItem('shoothabibi-pad-room', 'ABCD'); delete window.DeviceMotionEvent.requestPermission; } });
    await waitFor(() => p.page.evaluate(() => document.getElementById('calibrate').classList.contains('on')), 8000, 'straight to the first screen');
    check('Android: joined and on the first screen with no tap', true, '');
    const st = await p.page.evaluate(() => window.__pad.state);
    check('Android offers a real full screen button', st.fullscreenOffer === 'button' && (await p.page.locator('#fsPlay').isVisible().catch(() => false)) === false, st.fullscreenOffer);
    await p.ctx.close();
    const q = await phone(env, { ua: ANDROID, room: 'ABCD' });
    await sleep(300);
    check('the full screen button is on the first screen', await q.page.locator('#fsConnect').isVisible(), '');
    await shot(q.page, 'c3-android-fullscreen-button.png');
    await q.page.evaluate(() => document.getElementById('fsConnect').click());
    await sleep(400);
    const fsOn = await q.page.evaluate(() => !!document.fullscreenElement);
    check('and it goes full screen (the real API)', fsOn, fsOn);
    await q.ctx.close();
  }
  {
    // a remembered game that is not there any more: the letters are asked for, in plain words
    const q = await env.browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 896, height: 414 }, hasTouch: true, isMobile: true, userAgent: ANDROID });
    await q.addInitScript(() => {
      localStorage.setItem('shoothabibi-pad-room', 'ZZZZ');
      delete window.DeviceMotionEvent.requestPermission;
      window.__stubAnswer = 'room'; // the stand-in answers "no such room", as the pairing service does for a code nobody has
    });
    const page = await q.newPage();
    await page.goto(`${env.base}/pad/`); // it joins by itself and is told so at once
    await waitFor(() => page.evaluate(() => /not open any more/.test(document.getElementById('connectMsg').textContent)), 8000, 'the room is gone message');
    check('a room that is gone: says so, asks for the letters', await page.locator('#roomRow').isVisible(), await page.locator('#connectMsg').textContent());
    await shot(page, 'c4-remembered-room-gone.png');
    await q.close();
  }
  {
    // the phone cannot reach the computer (different networks): plain words with the fix, and it keeps trying until it gets through
    const q = await env.browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 896, height: 414 }, hasTouch: true, isMobile: true, userAgent: ANDROID });
    const page = await q.newPage();
    await page.addInitScript(() => { delete window.DeviceMotionEvent.requestPermission; window.__stubAnswer = 'network'; });
    await page.goto(`${env.base}/pad/?room=ABCD`);
    await page.evaluate(() => document.getElementById('connectBtn').click());
    await waitFor(() => page.evaluate(() => /same Wi-Fi as the computer/.test(document.getElementById('connectMsg').textContent)), 8000, 'the different-networks message');
    const msg = await page.locator('#connectMsg').textContent();
    check('different networks: the message says what to do', /Put the phone on the same Wi-Fi as the computer/.test(msg), msg);
    await shot(page, 'c5-different-networks-error.png');
    const n0 = await page.evaluate(() => window.__stub.connects);
    await sleep(3600);
    const n1 = await page.evaluate(() => window.__stub.connects);
    check('and it tries again by itself', n1 > n0, { n0, n1 });
    // the phone is moved to the right Wi-Fi: the next try gets through, with no tap
    await page.evaluate(() => (window.__stub.answer = 'ok'));
    await waitFor(() => page.evaluate(() => document.getElementById('calibrate').classList.contains('on')), 14000, 'joined by itself once it can');
    check('once the network is right it joins with no tap', true, '');
    await q.close();
  }

  }

  // ------------------------------------------------------------------ the computer
  if (PART !== 'phone') {
    const ctx = await env.browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } });
    await ctx.addInitScript(fakePadScript);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${env.base}/?menu=1&gfx=minimum`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await waitFor(() => page.evaluate(() => !!window.__game?.front), 120000, 'the menus');
    await page.evaluate(() => window.__game.front.show('main'));
    await sleep(1200);
    check('the main menu has a Full screen button', (await page.locator('[data-f="fullscreen"]').count()) === 1, await page.locator('[data-f="fullscreen"]').allTextContents());
    await shot(page, 'c6-main-menu-fullscreen-button.png');

    // F toggles full screen (the real API in headless Chromium, which is slow to answer while the pitch draws in software); the button's words follow
    const isFull = () => page.evaluate(() => !!document.fullscreenElement);
    const becomes = async (want, what) => waitFor(async () => (await isFull()) === want, 15000, what).then(() => true, () => false);
    await page.keyboard.press('KeyF');
    check('F goes full screen', await becomes(true, 'full screen on'), await isFull());
    await sleep(400);
    check('and the button says Exit full screen', /Exit full screen/.test(await page.locator('[data-f="fullscreen"]').textContent()), await page.locator('[data-f="fullscreen"]').textContent());
    await page.keyboard.press('KeyF');
    check('F again leaves it', await becomes(false, 'full screen off'), await isFull());
    // the button itself, pressed with the mouse
    await page.click('[data-f="fullscreen"]');
    check('the button goes full screen too', await becomes(true, 'full screen by button'), await isFull());
    await page.keyboard.press('KeyF');
    await becomes(false, 'out again');

    // the Controls page, and its game controller page
    await page.evaluate(() => window.__game.front.show('controls'));
    await sleep(900);
    await shot(page, 'c7-help-controls-with-controller-button.png');
    await page.evaluate(() => window.__game.front.send({ t: 'press', id: 'gamepad' }));
    await sleep(900);
    check('Help has a game controller page', (await page.locator('.gpad').count()) === 1 && /Right stick/.test(await page.locator('.gpad').textContent()), '');
    await shot(page, 'c8-help-game-controller-page.png');

    // a controller is plugged in: it takes seat 1 and says so
    await page.evaluate(() => window.__game.front.show('main'));
    await page.evaluate(() => window.__pad.plug(0));
    await sleep(500);
    const slot = await page.evaluate(() => window.__game.controllers().map((c) => ({ connected: c.connected, calibrated: c.calibrated })));
    check('a controller takes seat 1 and is ready', slot[0].connected && slot[0].calibrated, slot);
    check('and the screen says so', /PlayStation controller: Player 1 is in/.test(await page.locator('#notice').textContent()), await page.locator('#notice').textContent());
    await shot(page, 'c9-controller-joined.png');

    // it drives the menus: let go of the joining press, then d-pad down moves the focus, Cross presses
    await page.evaluate(() => window.__pad.press(0, 14, false));
    await sleep(120);
    const f0 = await page.evaluate(() => window.__game.front.state.focus);
    await page.evaluate(() => window.__pad.press(0, 13, true)); // d-pad down
    await sleep(100);
    await page.evaluate(() => window.__pad.press(0, 13, false));
    await sleep(100);
    const f1 = await page.evaluate(() => window.__game.front.state.focus);
    check('the d-pad moves the focus in a menu', f0 !== f1, { f0, f1 });
    await page.evaluate(() => window.__pad.press(0, 0, true)); // Cross
    await sleep(100);
    await page.evaluate(() => window.__pad.press(0, 0, false));
    await sleep(300);
    const after = await page.evaluate(() => window.__game.front.state.screen);
    check('Cross is OK: it opened what the focus was on', after !== 'main', after);

    // a match: the controller plays. Circle is Back in a menu; here the menus are closed.
    await page.evaluate(() => window.__game.front.show('none'));
    await page.evaluate(() => window.__game.front.send({ t: 'open', screen: 'main' }));
    await page.evaluate(() => window.__game.front.send({ t: 'press', id: 'quick' }));
    await waitFor(() => page.evaluate(() => window.__game.started && window.__game.front.closed), 15000, 'a match started');
    await page.evaluate(() => { window.__game.manual = true; });
    const before = await page.evaluate(() => ({ ...window.__game.world.players[window.__game.match.controlled(0) ?? 0] }));
    await page.evaluate(() => { window.__pad.axes(0, 1, 0); window.__pad.press(0, 7, true, 1); }); // left stick right, R2 fully
    await page.evaluate(() => window.__game.advance(120, { feed: false }));
    const afterMove = await page.evaluate(() => ({ ...window.__game.world.players[window.__game.match.controlled(0) ?? 0] }));
    check('the controller runs the player (left stick right, R2 sprint)', afterMove.x - before.x > 3, { dx: afterMove.x - before.x });
    await page.evaluate(() => { window.__pad.axes(0, 0, 0); window.__pad.press(0, 7, false, 0); });

    // the pause menu with the Full screen button, and the foot line that names a controller's buttons
    await page.evaluate(() => window.__game.front.show('pause'));
    await sleep(900);
    check('the pause menu has the Full screen button', (await page.locator('[data-f="fullscreen"]').count()) === 1, await page.locator('.pauseBox .list').textContent());
    check('its foot line names the controller\'s buttons', /Cross \/ A chooses/.test(await page.locator('.help').textContent()), await page.locator('.help').textContent());
    await shot(page, 'c10-pause-menu-fullscreen-button.png');
    await page.evaluate(() => window.__game.front.show('none'));

    // unplugging it: the seat is held and the screen says so
    await page.evaluate(() => window.__pad.unplug(0));
    await sleep(200);
    check('unplugging says so and frees the seat to be held', /PlayStation controller unplugged \(Player 1\)/.test(await page.locator('#notice').textContent()), await page.locator('#notice').textContent());
    await page.evaluate(() => window.__pad.plug(0));
    await sleep(300);
    check('plugging it back is the same seat, "is back"', /is back/.test(await page.locator('#notice').textContent()), await page.locator('#notice').textContent());
    check('no page errors on the computer', errors.length === 0, errors);
    await ctx.close();
  }
} catch (e) {
  failed++;
  console.log('ERROR', e);
} finally {
  await env.close();
}
process.exit(failed ? 1 : 0);
