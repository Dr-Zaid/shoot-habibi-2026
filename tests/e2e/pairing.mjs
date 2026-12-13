/**
 * Headless pairing and whole-game test. Starts the dev server, opens the host page and pad pages in
 * headless Chromium, and checks the whole path: pairing, the unreliable input channel,
 * stick, tilt, buttons, twist, real touch (taps and two fingers), the zoom guard, a second player,
 * then a whole game (dribble, sprint, pass, collect, shoot, goal and reset, tackle) with the camera
 * checked on every frame, then a full room and a reconnect.
 *
 * The pads are driven only through touch and mouse on the pad pages. Hooks into the host page and pad page,
 * all listed here so nothing is hidden:
 *   - `__game.world.resetKickoff()` is called three times: before the stick test, before the whole-game walk-through,
 *     and after the edge-arrow check, to put both players back at their starts (the goal reset itself is checked
 *     without any hook, it happens by itself 2 s after the goal).
 *   - `__game.world.step` is wrapped (not changed) to record ownership changes, the carry distance and the goal and reset times.
 *   - The edge-arrow check freezes the simulation and places players outside the pitch, because the arrow never
 *     appears in reachable play at 16:9 (both far corners stayed on screen at the widest view).
 *   - On the pad pages `visualViewport.scale` is stubbed to stand in for a zoomed Safari (headless Chromium cannot pinch-zoom),
 *     and `DeviceMotionEvent.requestPermission` and `devicemotion` events are faked, as before.
 *
 * Needs internet: pairing goes through the public PeerJS broker. If the broker cannot be
 * reached the test says so and exits with code 2. It never fakes a pass.
 *
 *   npm run test:e2e
 */
import { launch } from './launch.mjs';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { readdirSync, existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { menusClosed } from './menu-nav.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.E2E_PORT ?? 5183);
const BASE = `https://localhost:${PORT}`;
const SHOTS = process.env.E2E_SHOTS ?? '';
const HARD_TIMEOUT_MS = 420_000;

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
  let last;
  while (Date.now() - t0 < timeoutMs) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e;
    }
    await sleep(100);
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
}, HARD_TIMEOUT_MS);

try {
  server = await createServer({ root: ROOT, logLevel: 'error', server: { port: PORT, strictPort: true, host: true } });
  await server.listen();
  console.log(`dev server on ${BASE}`);

  const executablePath = findChromium();
  console.log(`chromium: ${executablePath}`);
  browser = await launch();

  const newPad = async (token, extraInit) => {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 844, height: 390 }, hasTouch: true });
    await ctx.addInitScript((t) => {
      try { localStorage.setItem('shoothabibi-token', t); } catch {}
      // Behave like iOS Safari: a permission function that must be called from a tap.
      window.__permissionCalls = 0;
      window.__permissionStack = '';
      if (window.DeviceMotionEvent) {
        window.DeviceMotionEvent.requestPermission = () => {
          window.__permissionCalls++;
          window.__permissionStack = new Error().stack || '';
          return Promise.resolve('granted');
        };
      }
      // Record every touchstart as the page's own handlers left it (a window listener runs after the document ones).
      window.__touchLog = [];
      window.addEventListener('touchstart', (e) => window.__touchLog.push({ n: e.touches.length, prevented: e.defaultPrevented }), { passive: true });
      // A stand-in for a zoomed Safari: visualViewport.scale can be forced from the test.
      try {
        const d = Object.getOwnPropertyDescriptor(VisualViewport.prototype, 'scale');
        Object.defineProperty(window.visualViewport, 'scale', { configurable: true, get() { return window.__fakeScale ?? d.get.call(this); } });
      } catch {}
    }, token);
    if (extraInit) await ctx.addInitScript(extraInit);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.log(`[pad ${token}] pageerror: ${e.message}`));
    return { ctx, page };
  };

  /** A real touch tap in the middle of an element (CDP touch events, so pointer events fire and click only if touchstart was not cancelled). */
  const tapSel = async (page, sel) => {
    const el = await page.$(sel);
    if (!el) throw new Error(`no element ${sel}`);
    const b = await el.boundingBox();
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  };

  /** Several fingers at once. Each finger has an id; release one without lifting the others. */
  const makeRig = async (ctx, page) => {
    const cdp = await ctx.newCDPSession(page);
    const pts = new Map();
    const send = (type, list) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: list });
    return {
      has: (id) => pts.has(id),
      async down(id, x, y) { pts.set(id, { x, y, id }); await send('touchStart', [...pts.values()]); },
      async move(id, x, y) { const p = pts.get(id); if (!p) return; p.x = x; p.y = y; await send('touchMove', [...pts.values()]); },
      async up(id) { const p = pts.get(id); if (!p) return; await send('touchEnd', [p]); pts.delete(id); },
    };
  };

  // ---------------------------------------------------------------- host
  const hostCtx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } });
  const host = await hostCtx.newPage();
  host.on('pageerror', (e) => console.log(`[host] pageerror: ${e.message}`));
  // The host page opens in match mode by default; this walk-through is the practice game (the empty pitch, two controllers), so it asks for it.
  // `gfx=minimum`: test setup only. This test checks pairing and play, not graphics, and software rendering would otherwise make the host slow.
  await host.goto(`${BASE}/?mode=practice&gfx=minimum`);
  let code = '';
  try {
    code = await waitFor(() => host.evaluate(() => window.__game?.roomCode || ''), 25000, 'a room code from the broker');
  } catch {
    const banner = await host.evaluate(() => document.getElementById('noCode')?.textContent ?? '');
    console.log('');
    console.log('BROKER NOT REACHABLE: the host page did not get a room code in 25 seconds.');
    console.log(`Page says: ${banner || '(nothing)'}`);
    console.log('This test needs internet access to the public PeerJS broker (0.peerjs.com). No pass is claimed.');
    exitCode = 2;
    throw new Error('broker unreachable');
  }
  check('host got a room code from the broker', /^[A-HJ-NP-Z]{4}$/.test(code), code);

  const padUrl = await host.evaluate(() => window.__game.padUrl);
  check('QR address has the room and the /pad/ path', padUrl.endsWith(`/pad/?room=${code}`), padUrl);
  const qrOk = await host.evaluate(() => !!document.querySelector('#qr svg'));
  check('QR code is drawn', qrOk);
  const stageError = await host.evaluate(() => window.__game.stageError);
  check('3D scene started (WebGL)', stageError === '', stageError || 'ok');

  const sim = () => host.evaluate(() => window.__game.sim);
  const ctl = (i) => host.evaluate((n) => window.__game.controllers()[n], i);

  // A per-step and per-frame monitor inside the host page: who holds the ball, and is everybody on screen on every frame.
  await host.evaluate(() => {
    const g = window.__game;
    const w = g.world;
    const mon = (window.__mon = { frames: 0, offFrames: 0, offLog: [], maxZoom: 1, owners: [], goalAt: null, resetAt: null, maxGap: [0, 0], steps: 0 });
    let prevOwner = w.ball.owner;
    let prevGoals = w.goals;
    let prevNet = w.ball.inNet;
    const orig = w.step.bind(w);
    w.step = (inputs) => {
      orig(inputs);
      mon.steps++;
      const o = w.ball.owner;
      if (o !== prevOwner) { mon.owners.push({ t: w.time, from: prevOwner, to: o }); prevOwner = o; }
      if (o >= 0) {
        const p = w.players[o];
        mon.maxGap[o] = Math.max(mon.maxGap[o], Math.hypot(w.ball.x - p.x, w.ball.y - p.y));
      }
      if (w.goals !== prevGoals) { mon.goalAt = w.time; prevGoals = w.goals; }
      if (prevNet !== 0 && w.ball.inNet === 0) mon.resetAt = w.time;
      prevNet = w.ball.inNet;
    };
    const tick = () => {
      const s = g.screen();
      if (s) {
        mon.frames++;
        mon.maxZoom = Math.max(mon.maxZoom, s.zoom);
        const bad = !s.ball.onScreen || s.players.some((p) => p.active && !p.onScreen);
        if (bad) { mon.offFrames++; if (mon.offLog.length < 3) mon.offLog.push(JSON.stringify(s)); }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const shot = async (name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await host.screenshot({ path: join(SHOTS, `${name}.png`) }); } };
  const monitor = () => host.evaluate(() => JSON.parse(JSON.stringify(window.__mon)));
  const resetMonitor = () => host.evaluate(() => { const m = window.__mon; m.frames = 0; m.offFrames = 0; m.offLog = []; m.maxZoom = 1; m.owners = []; m.goalAt = null; m.resetAt = null; m.maxGap = [0, 0]; });

  // ---------------------------------------------------------------- pad 1
  const { ctx: ctx1, page: pad1 } = await newPad('tok-one');
  await pad1.goto(`${BASE}/pad/?room=${code}`);
  // Fake gravity: phone held at 30 degrees flatness (neutral), same on both axes the plan names.
  const setGravity = (page, flatDeg, rollDeg = 0) =>
    page.evaluate(([f, r]) => {
      const g = 9.81;
      const fl = (f * Math.PI) / 180;
      const rl = (r * Math.PI) / 180;
      const planar = g * Math.cos(fl);
      window.__fakeG = { x: planar * Math.cos(rl), y: planar * Math.sin(rl), z: g * Math.sin(fl) };
      if (!window.__fakeTimer) {
        window.__fakeTimer = setInterval(() => {
          window.dispatchEvent(new DeviceMotionEvent('devicemotion', { accelerationIncludingGravity: window.__fakeG }));
        }, 16);
      }
    }, [flatDeg, rollDeg]);

  await setGravity(pad1, 30);
  // Connect and Set are tapped with a real touch (CDP touch events), like a thumb on the phone.
  await tapSel(pad1, '#connectBtn');
  await waitFor(() => pad1.evaluate(() => window.__pad.state.linkOpen && document.getElementById('calibrate').classList.contains('on')), 25000, 'pad 1 link and calibrate screen');
  check('pad 1 connected (touch tap on Connect) and shows the calibrate screen', true);
  const st1 = await pad1.evaluate(() => window.__pad.state);
  check('pad 1 is Player 1', st1.player === 0);
  check('pad 1 motion state is granted (iOS-style permission stub + synthetic gravity)', st1.motion === 'granted', st1.motion);
  check('the permission function was called once, from the Connect tap handler itself (before any await)',
    (await pad1.evaluate(() => window.__permissionCalls)) === 1 && (await pad1.evaluate(() => window.__permissionStack)).includes('onConnectTap') && !(await pad1.evaluate(() => window.__permissionStack)).includes('connectFlow'));

  await sleep(400);
  await tapSel(pad1, '#setBtn');
  await waitFor(() => pad1.evaluate(() => document.getElementById('play').classList.contains('on')), 5000, 'play screen');
  check('Set (touch tap on the calibrate screen) opened the play screen', true);
  const neutral = await pad1.evaluate(() => window.__pad.state.neutral);
  check('Set stored neutral near 30 degrees', Math.abs(neutral - 30) < 1.5, neutral.toFixed(2));
  await waitFor(async () => (await ctl(0)).calibrated, 5000, 'host sees calibrated');
  check('host received "calibrated" for Player 1', true);

  await waitFor(async () => (await ctl(0)).packetsPerSecond > 20, 8000, 'packets per second');
  await sleep(1500);
  let c0 = await ctl(0);
  check('input packets arrive (packets/s > 40)', c0.packetsPerSecond > 40, `${c0.packetsPerSecond.toFixed(1)}/s`);
  check('input arrives on the UNRELIABLE channel (not the fallback)', c0.channel === 'unreliable', c0.channel);
  check('pad also reports the unreliable channel', (await pad1.evaluate(() => window.__pad.state.channel)) === 'unreliable');
  check('lost packets under 5 percent', c0.lostPercent < 5, `${c0.lostPercent.toFixed(2)}%`);
  check('connection path type is reported', ['host', 'srflx', 'prflx', 'relay'].includes(c0.candidate), c0.candidate);
  check('network delay is measured', c0.delayMs !== null && c0.delayMs >= 0, c0.delayMs === null ? 'null' : `${c0.delayMs.toFixed(1)} ms (round trip / 2)`);
  const overlayText = await host.evaluate(() => document.getElementById('overlay').textContent);
  check('overlay shows the unreliable channel and the delay label', overlayText.includes('unreliable') && overlayText.includes('network only, round trip / 2'));

  // ---------------------------------------------------------------- the stick (Fix 4)
  {
    const box = async (sel) => (await (await pad1.$(sel)).boundingBox());
    const centre = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
    const base0 = centre(await box('#stickBase'));
    check('the stick is always drawn, at home (30 percent across, 62 percent down)', Math.abs(base0.x - 0.3 * 844) < 3 && Math.abs(base0.y - 0.62 * 390) < 3, `${base0.x.toFixed(0)},${base0.y.toFixed(0)}`);
    await pad1.mouse.move(150, 250);
    await pad1.mouse.down();
    await pad1.mouse.move(180, 250, { steps: 3 });
    await sleep(100);
    const base1 = centre(await box('#stickBase'));
    const knob1 = centre(await box('#stickKnob'));
    check('touching the left half moves the base under the thumb; the knob follows the offset', Math.abs(base1.x - 150) < 3 && Math.abs(base1.y - 250) < 3 && Math.abs(knob1.x - 180) < 3, `base ${base1.x.toFixed(0)},${base1.y.toFixed(0)} knob ${knob1.x.toFixed(0)}`);
    await pad1.mouse.up();
    await sleep(500);
    const base2 = centre(await box('#stickBase'));
    const knob2 = centre(await box('#stickKnob'));
    check('on release the knob springs to centre and the base returns home', Math.abs(base2.x - 0.3 * 844) < 3 && Math.abs(base2.y - 0.62 * 390) < 3 && Math.abs(knob2.x - base2.x) < 2 && Math.abs(knob2.y - base2.y) < 2);
  }

  // ---------------------------------------------------------------- stick moves Player 1
  await host.evaluate(() => window.__game.world.resetKickoff());
  const before = (await sim()).players[0];
  await pad1.mouse.move(150, 250);
  await pad1.mouse.down();
  await pad1.mouse.move(150, 190, { steps: 4 }); // 60 px up = full stick up
  await sleep(1500);
  const afterStick = (await sim()).players[0];
  const hostSeesStick = (await ctl(0)).state;
  check('stick up is received by the host (stickY near +127)', hostSeesStick && hostSeesStick.stickY > 100, hostSeesStick ? `stickY=${hostSeesStick.stickY}` : 'no state');
  check('stick up moves Player 1 up the screen (+y) in window.__game', afterStick.y - before.y > 2, `dy=${(afterStick.y - before.y).toFixed(2)} m, dx=${(afterStick.x - before.x).toFixed(2)} m`);
  check('the start card closed on the first stick movement', await menusClosed(host));
  const jogSpeed = (await sim()).players[0].speed;
  check('neutral tilt = jog speed (about 4.5 m/s)', jogSpeed > 4.0 && jogSpeed < 5.0, jogSpeed.toFixed(2));

  // a gentle push is a walk: 29 px = 48 percent raw = 45 percent shaped = 2.5 m/s
  await pad1.mouse.move(150, 221);
  await sleep(1500);
  const walkSpeed = (await sim()).players[0].speed;
  check('a gentle push on the stick (about half) is a walk, about 2.5 m/s', walkSpeed > 2.2 && walkSpeed < 2.9, walkSpeed.toFixed(2));
  await pad1.mouse.move(150, 190);

  // ---------------------------------------------------------------- tilt: sprint, and lift (Fix 4 and 5)
  await setGravity(pad1, 55); // 25 degrees flatter than neutral = full sprint at "normal"
  await sleep(2600);
  const sprint = (await sim()).players[0];
  const sprintState = (await ctl(0)).state;
  check('laying the phone flatter gives sprint tilt value near 127', sprintState.tilt > 120, `tilt=${sprintState.tilt}, raw=${sprintState.rawTilt} deg`);
  check('sprint raises speed towards 8.5 m/s', sprint.speed > 7.5, sprint.speed.toFixed(2));

  await setGravity(pad1, 5); // 25 degrees upright of neutral
  await sleep(2200);
  const lifted = (await sim()).players[0];
  const liftedState = (await ctl(0)).state;
  check('lifting the phone sends 0 with "Lift for close control" off (the default)', liftedState.tilt === 0 && (await pad1.evaluate(() => window.__pad.state.tilt)) === 0, `tilt=${liftedState.tilt}`);
  check('and the player jogs on at full stick (no close control from the gesture)', lifted.speed > 4.0 && lifted.speed < 5.0, lifted.speed.toFixed(2));
  const tiltFillW = await pad1.evaluate(() => document.getElementById('tiltFill').style.width);
  check('the tilt bar shows sprint only (nothing when lifted)', parseFloat(tiltFillW) === 0, tiltFillW);

  await pad1.mouse.up();
  // turn "Lift for close control" on in the settings, with real taps
  await tapSel(pad1, '#gearBtn');
  await tapSel(pad1, '#liftSeg button[data-v="on"]');
  await tapSel(pad1, '#closeSettings');
  check('Lift for close control: On (set by touch taps in the settings panel)', await pad1.evaluate(() => window.__pad.state.liftClose === true));
  await pad1.mouse.move(150, 250);
  await pad1.mouse.down();
  await pad1.mouse.move(150, 190, { steps: 4 });
  await sleep(2200);
  const close = (await sim()).players[0];
  const closeState = (await ctl(0)).state;
  check('with Lift on, lifting the phone gives close control (negative tilt)', closeState.tilt < -100, `tilt=${closeState.tilt}`);
  check('close control slows to about 2.5 m/s', close.speed < 3.0 && close.speed > 2.0, close.speed.toFixed(2));
  await pad1.mouse.up();
  await tapSel(pad1, '#gearBtn');
  await tapSel(pad1, '#liftSeg button[data-v="off"]');
  await tapSel(pad1, '#closeSettings');
  await setGravity(pad1, 30);
  await sleep(1200);
  const idle = (await sim()).players[0];
  check('releasing the stick stops the player', idle.speed < 0.2, idle.speed.toFixed(2));

  // ---------------------------------------------------------------- buttons, held by a real touch
  const rig1 = await makeRig(ctx1, pad1);
  {
    const box = await (await pad1.$('#bShoot')).boundingBox();
    await rig1.down(1, box.x + box.width / 2, box.y + box.height / 2);
    await sleep(500);
    const held = await ctl(0);
    const mid = (await sim()).players[0];
    check('holding Shoot (touch) sets the shoot bit on the host', held.state && (held.state.buttons & 2) === 2, held.state ? `buttons=${held.state.buttons}` : '');
    check('holding Shoot fills the power ring (> 0.3)', mid.power > 0.3, mid.power.toFixed(2));
    await rig1.up(1);
  }

  // ---------------------------------------------------------------- twist (feint)
  const p0 = (await sim()).players[0];
  await setGravity(pad1, 30, 0);
  await sleep(300);
  // 45 degrees of roll over about 150 ms
  for (let r = 0; r <= 45; r += 5) {
    await setGravity(pad1, 30, r);
    await sleep(16);
  }
  await sleep(500);
  const p1 = (await sim()).players[0];
  const moved = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  check('a quick twist makes a feint sidestep of about 1 metre', moved > 0.7 && moved < 1.4, `${moved.toFixed(2)} m`);
  await setGravity(pad1, 30, 0);
  await sleep(1500); // the roll bends the smoothed gravity for a moment: let it settle before anything recalibrates

  // ---------------------------------------------------------------- Fix 3: touch controls and the zoom guard
  await pad1.evaluate(() => { window.__touchLog = []; });
  await tapSel(pad1, '#pauseBtn');
  await waitFor(() => host.evaluate(() => window.__game.paused), 5000, 'host paused');
  check('Pause works with a real touch tap (no click is made on the play screen)', true);
  await waitFor(() => pad1.evaluate(() => document.getElementById('overlayMsg').textContent === 'Paused'), 3000, 'Paused overlay on the phone');
  check('the phone shows "Paused"', true);
  await waitFor(() => pad1.evaluate(() => window.__pad.state.menu && document.getElementById('bPass').textContent === 'OK' && document.getElementById('bShoot').textContent === 'Back'), 3000, 'OK and Back on the phone');
  check('and its buttons say OK and Back while the pause screen is open', true);
  await tapSel(pad1, '#pauseBtn'); // the button must stay tappable under the overlay
  await waitFor(async () => !(await host.evaluate(() => window.__game.paused)), 5000, 'host resumed');
  check('tapping Pause again resumes', true);
  await waitFor(() => pad1.evaluate(() => document.getElementById('overlayMsg').textContent === ''), 3000, 'Paused overlay cleared');
  check('the phone clears its Paused overlay', true);
  await waitFor(() => pad1.evaluate(() => !window.__pad.state.menu && document.getElementById('bPass').textContent === 'Pass' && document.getElementById('bShoot').textContent === 'Shoot'), 3000, 'Pass and Shoot on the phone');
  check('and its buttons are Pass and Shoot again', true);
  const taps = await pad1.evaluate(() => window.__touchLog);
  check('on the play screen every touchstart is cancelled (so the page can never zoom)', taps.length >= 2 && taps.every((t) => t.prevented), JSON.stringify(taps.slice(0, 3)));

  // Set (top bar) goes back to calibrate, and Set there returns to play: both by touch
  await tapSel(pad1, '#recalBtn');
  await waitFor(() => pad1.evaluate(() => document.getElementById('calibrate').classList.contains('on')), 3000, 'calibrate screen after the top-bar Set');
  check('the top-bar Set works with a touch tap', true);
  await tapSel(pad1, '#setBtn');
  await waitFor(() => pad1.evaluate(() => document.getElementById('play').classList.contains('on')), 3000, 'play screen again');
  check('Set on the calibrate screen works with a touch tap right after', true);

  // two fingers on the play screen: stick finger plus a second finger, then both spreading apart
  {
    const scaleBefore = await pad1.evaluate(() => window.visualViewport.scale);
    await pad1.evaluate(() => { window.__touchLog = []; });
    await rig1.down(0, 200, 250);
    await rig1.down(1, 600, 250);
    for (let i = 1; i <= 8; i++) {
      await rig1.move(0, 200 - i * 8, 250);
      await rig1.move(1, 600 + i * 8, 250);
      await sleep(16);
    }
    const log = await pad1.evaluate(() => window.__touchLog);
    const scaleDuring = await pad1.evaluate(() => window.visualViewport.scale);
    await rig1.up(1);
    await rig1.up(0);
    check('two fingers on the play screen do not change the page scale', scaleBefore === 1 && scaleDuring === 1, `${scaleBefore} -> ${scaleDuring}`);
    check('the two-finger touchstart was cancelled', log.some((t) => t.n === 2 && t.prevented), JSON.stringify(log));
    const msg = await pad1.evaluate(() => window.__pad.state.zoomMessage);
    check('no zoom message after two fingers', msg === false);
  }

  // the settings panel: opens, changes a value, closes (all by touch); fits a short landscape screen
  await pad1.setViewportSize({ width: 800, height: 340 });
  await tapSel(pad1, '#gearBtn');
  await waitFor(() => pad1.evaluate(() => document.getElementById('settings').classList.contains('on')), 3000, 'settings open');
  check('the gear opens the settings panel with a touch tap', true);
  const done = await (await pad1.$('#closeSettings')).boundingBox();
  const segBottoms = await pad1.evaluate(() => [...document.querySelectorAll('#settings .seg')].map((e) => e.getBoundingClientRect().bottom));
  const lowest = Math.max(...segBottoms);
  const rowCount = segBottoms.length;
  check('settings: all seven settings and the Done button fit on an 800 x 340 screen', rowCount === 7 && done.y >= 0 && done.y + done.height <= 340 && lowest <= 340, `rows ${rowCount}, done bottom ${Math.round(done.y + done.height)}, lowest row bottom ${Math.round(lowest)}`);
  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await pad1.screenshot({ path: join(SHOTS, 'settings.png') }); }
  await tapSel(pad1, '#sensSeg button[data-v="high"]');
  const sensNow = await pad1.evaluate(() => JSON.parse(localStorage.getItem('shoothabibi-pad-settings')).sensitivity);
  check('a settings button changes its value with a touch tap (sensitivity: high)', sensNow === 'high', sensNow);
  await tapSel(pad1, '#sensSeg button[data-v="normal"]');
  // turn tilt off: the Sprint button must show on the right side, not under the stick thumb
  await tapSel(pad1, '#tiltSeg button[data-v="off"]');
  await tapSel(pad1, '#closeSettings');
  check('Done closes the settings panel with a touch tap', await pad1.evaluate(() => !document.getElementById('settings').classList.contains('on')));
  const sb = await (await pad1.$('#sprintBtn')).boundingBox();
  check('Sprint button (tilt off) sits on the right half, away from the stick', sb && sb.x >= 800 / 2 - 2 && sb.width > 80, sb ? `x=${Math.round(sb.x)} w=${Math.round(sb.width)}` : 'not shown');
  await rig1.down(1, sb.x + sb.width / 2, sb.y + sb.height / 2);
  await sleep(300);
  check('Sprint button sets the sprint bit', ((await ctl(0)).state?.buttons & 16) === 16);
  await rig1.up(1);
  await tapSel(pad1, '#gearBtn');
  await tapSel(pad1, '#tiltSeg button[data-v="on"]');
  await tapSel(pad1, '#closeSettings');
  await pad1.setViewportSize({ width: 844, height: 390 });
  await sleep(200);

  // the zoom self-heal: pretend Safari is zoomed
  {
    await pad1.evaluate(() => {
      window.__metaLog = [];
      const meta = document.querySelector('meta[name="viewport"]');
      new MutationObserver(() => window.__metaLog.push(meta.content)).observe(meta, { attributes: true, attributeFilter: ['content'] });
      window.__fakeScale = 2;
      window.visualViewport.dispatchEvent(new Event('resize'));
    });
    await waitFor(() => pad1.evaluate(() => window.__pad.state.zoomMessage), 2000, 'zoom message');
    const shown = await pad1.evaluate(() => getComputedStyle(document.getElementById('zoomMsg')).display === 'flex' && document.getElementById('zoomMsg').textContent);
    check('a zoomed screen (scale 2) shows the "pinch with two fingers" message', typeof shown === 'string' && shown.includes('The screen is zoomed. Pinch with two fingers to zoom back out.'), String(shown));
    const metaLog = await pad1.evaluate(() => window.__metaLog);
    check('and the viewport meta was rewritten (maximum-scale=1 variant, then restored)', metaLog.length >= 2 && !metaLog[0].includes('user-scalable') && metaLog[metaLog.length - 1].includes('minimum-scale=1') && metaLog[metaLog.length - 1].includes('user-scalable=no'), JSON.stringify(metaLog.slice(0, 2)));
    await pad1.evaluate(() => { window.__fakeScale = 1; window.visualViewport.dispatchEvent(new Event('resize')); });
    await waitFor(() => pad1.evaluate(() => !window.__pad.state.zoomMessage), 2000, 'zoom message hidden');
    check('the message disappears when the scale returns to 1', true);
    await pad1.evaluate(() => { window.__fakeScale = undefined; });
    // the play screen still works after the heal
    await tapSel(pad1, '#pauseBtn');
    await waitFor(() => host.evaluate(() => window.__game.paused), 5000, 'host paused after heal');
    await tapSel(pad1, '#pauseBtn');
    await waitFor(async () => !(await host.evaluate(() => window.__game.paused)), 5000, 'host resumed after heal');
    check('controls still work after the zoom heal', true);
  }

  // ---------------------------------------------------------------- pad 2
  const { ctx: ctx2, page: pad2 } = await newPad('tok-two');
  await pad2.goto(`${BASE}/pad/?room=${code}`);
  await tapSel(pad2, '#connectBtn');
  await waitFor(() => pad2.evaluate(() => window.__pad.state.linkOpen && document.getElementById('calibrate').classList.contains('on')), 25000, 'pad 2 link');
  const st2 = await pad2.evaluate(() => window.__pad.state);
  check('second pad becomes Player 2', st2.player === 1, `player=${st2.player}`);
  await tapSel(pad2, '#setBtn');
  await sleep(1500);
  const c1 = await ctl(1);
  check('Player 2 packets arrive on the unreliable channel', c1.connected && c1.channel === 'unreliable' && c1.packetsPerSecond > 40, `${c1.channel} ${c1.packetsPerSecond.toFixed(1)}/s`);
  await pad2.mouse.move(150, 250);
  await pad2.mouse.down();
  await pad2.mouse.move(250, 250, { steps: 4 }); // right
  await sleep(1200);
  await pad2.mouse.up();
  const s2 = (await sim()).players[1];
  check('Player 2 stick right moves Player 2 to the right (+x)', s2.x > 10 + 1, `x=${s2.x.toFixed(2)}`);
  check('Player 2 is shown active, Player 1 unchanged id', s2.active);

  // ================================================================ the whole game
  const rig2 = await makeRig(ctx2, pad2);
  const SX = 200;
  const SY = 250;
  const aim = async (rig, angle, mag = 1) => {
    const x = SX + Math.cos(angle) * 60 * mag;
    const y = SY - Math.sin(angle) * 60 * mag; // up on the screen is +y
    // the stick measures from where the thumb first touched, so touch down at the anchor, then move
    if (!rig.has(0)) await rig.down(0, SX, SY);
    await rig.move(0, x, y);
  };
  const releaseStick = async (rig) => { await rig.up(0); };
  const press = async (rig, page, sel) => {
    const b = await (await page.$(sel)).boundingBox();
    await rig.down(1, b.x + b.width / 2, b.y + b.height / 2);
  };
  const goTo = async (rig, who, target, { until, tol = 1.2, timeout = 20000, mag = 1, label }) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const s = await sim();
      const p = s.players[who];
      const tg = typeof target === 'function' ? target(s) : target;
      if (until ? until(s) : Math.hypot(tg.x - p.x, tg.y - p.y) < tol) return s;
      await aim(rig, Math.atan2(tg.y - p.y, tg.x - p.x), mag);
      await sleep(40);
    }
    const s = await sim();
    const padState = await (who === 0 ? pad1 : pad2).evaluate(() => ({ ...window.__pad.state, playOn: document.getElementById('play').classList.contains('on'), settingsOn: document.getElementById('settings').classList.contains('on') }));
    throw new Error(`timeout: ${label} (pad ${JSON.stringify(padState)} player ${who}: ${JSON.stringify(s.players[who])}, ball ${JSON.stringify(s.ball)})`);
  };
  const ownersSince = async (n) => (await monitor()).owners.slice(n);
  const ownerCount = async () => (await monitor()).owners.length;

  await setGravity(pad1, 30, 0);
  await sleep(600);
  {
    // the twist test rolled the phone, which briefly bends the smoothed flatness; make sure neutral really is 30 again
    const ps = await pad1.evaluate(() => window.__pad.state);
    check('before the walk-through the phone is calibrated at neutral 30 and reads 0 degrees past it', Math.abs(ps.neutral - 30) < 0.5 && Math.abs(ps.rawTilt) <= 0, `neutral ${ps.neutral.toFixed(2)}, raw ${ps.rawTilt}, tilt ${ps.tilt}`);
  }
  await host.evaluate(() => window.__game.world.resetKickoff());
  await sleep(300);
  await resetMonitor();

  // Player 2 steps out of the way (up the screen), so the ball paths stay clear
  await goTo(rig2, 1, { x: 10, y: -22 }, { tol: 2, label: 'Player 2 parks' });
  await releaseStick(rig2);
  await shot('walk-1-player-2-parked');

  // 1. Player 1 gets the ball
  await goTo(rig1, 0, (s) => s.ball, { until: (s) => s.ball.owner === 0, label: 'Player 1 gets the ball' });
  await shot('walk-2-has-the-ball');
  check('Player 1 runs onto the loose ball and holds it', (await sim()).ball.owner === 0);

  // 2. a full circle at a jog, the ball stays his
  {
    const n0 = await ownerCount();
    const s0 = await sim();
    let head = s0.players[0].heading;
    let unwrapped = 0;
    let lost = false;
    const a0 = head;
    const t0 = Date.now();
    let minSpeed = 99;
    while (Date.now() - t0 < 4800) {
      const el = (Date.now() - t0) / 1000;
      await aim(rig1, a0 + 1.5 * el + 0.3);
      const s = await sim();
      const h = s.players[0].heading;
      unwrapped += Math.atan2(Math.sin(h - head), Math.cos(h - head));
      head = h;
      if (s.ball.owner !== 0) lost = true;
      if (el > 1) minSpeed = Math.min(minSpeed, s.players[0].speed);
      await sleep(30);
    }
    const ch = await ownersSince(n0);
    const m = await monitor();
    check('dribble in a full circle: the ball stays with the player the whole way round', !lost && ch.length === 0 && unwrapped > 2 * Math.PI * 0.95, `turned ${(unwrapped * 180 / Math.PI).toFixed(0)} deg, ownership changes ${ch.length}`);
    check('during the circle the ball stays within about a metre of his feet', m.maxGap[0] < 1.0 && minSpeed > 3.5, `max gap ${m.maxGap[0].toFixed(2)} m, min speed ${minSpeed.toFixed(2)} m/s`);
  }

  // 3. five seconds of full sprint in a straight line, from the far west so the run is not cut short
  await goTo(rig1, 0, { x: -36, y: 0 }, { tol: 2, label: 'Player 1 jogs to the far west with the ball' });
  {
    const n0 = await ownerCount();
    await setGravity(pad1, 55);
    const t0 = Date.now();
    let lost = false;
    let maxSpeed = 0;
    let last = await sim();
    const startX = last.players[0].x;
    while (Date.now() - t0 < 5000) {
      const s = await sim();
      const p = s.players[0];
      await aim(rig1, Math.atan2(0 - p.y, 45 - p.x));
      if (s.ball.owner !== 0) lost = true;
      maxSpeed = Math.max(maxSpeed, p.speed);
      last = s;
      await sleep(30);
    }
    const elapsed = (Date.now() - t0) / 1000;
    const ch = await ownersSince(n0);
    check('5 s sprint: the ball is still the player\'s the whole time', !lost && ch.length === 0 && last.ball.owner === 0 && elapsed >= 5, `${elapsed.toFixed(1)} s, top speed ${maxSpeed.toFixed(2)} m/s, ran ${(last.players[0].x - startX).toFixed(1)} m (x ${startX.toFixed(1)} to ${last.players[0].x.toFixed(1)}), ownership changes ${ch.length}`);
    // (Round 7: with the ball at his feet a full sprint is 0.90 of his top at dribbling 75, 7.65 m/s for the 8.5 m/s man; 8.4 before)
    check('the sprint really was a full sprint with the ball (7.5 m/s or more)', maxSpeed >= 7.5, maxSpeed.toFixed(2));
  }

  // 4. pass: the ball leaves, rolls, and is loose
  {
    const n0 = await ownerCount();
    await setGravity(pad1, 30);
    await aim(rig1, Math.PI / 2); // up the screen
    await sleep(120);
    await press(rig1, pad1, '#bPass');
    await sleep(160);
    await rig1.up(1);
    await sleep(250);
    const s1 = await sim();
    const speed1 = Math.hypot(s1.ball.vx, s1.ball.vy);
    check('pass: the ball leaves him at speed and is loose', s1.ball.owner === -1 && speed1 > 9, `owner ${s1.ball.owner}, ball ${speed1.toFixed(1)} m/s`);
    await releaseStick(rig1);
    await sleep(600);
    const s2 = await sim();
    check('pass: it rolls away from him (and nobody has it)', s2.ball.owner === -1 && Math.hypot(s2.ball.x - s2.players[0].x, s2.ball.y - s2.players[0].y) > 4, `gap ${Math.hypot(s2.ball.x - s2.players[0].x, s2.ball.y - s2.players[0].y).toFixed(1)} m`);
    const ch = await ownersSince(n0);
    check('pass: exactly one change of owner (player 0 to nobody)', ch.length === 1 && ch[0].from === 0 && ch[0].to === -1, JSON.stringify(ch));
  }

  // 5. collect it again
  await goTo(rig1, 0, (s) => s.ball, { until: (s) => s.ball.owner === 0, label: 'Player 1 collects the pass' });
  check('Player 1 runs onto the ball again and holds it', (await sim()).ball.owner === 0);

  // 6. get to a shooting position and shoot into the goal
  await goTo(rig1, 0, { x: 38, y: 8 }, { tol: 1.5, mag: 1, label: 'Player 1 to the shooting spot' });
  check('he still has the ball at the shooting spot', (await sim()).ball.owner === 0);
  {
    const s = await sim();
    const p = s.players[0];
    const ang = Math.atan2(0 - p.y, 52.5 - p.x);
    await aim(rig1, ang, 0.6);
    await sleep(100);
    await press(rig1, pad1, '#bShoot');
    await sleep(500);
    await rig1.up(1);
    await sleep(80);
    await releaseStick(rig1);
  }
  await sleep(300);
  await shot('walk-3-shot-in-flight');
  await waitFor(async () => (await sim()).goals >= 1, 5000, 'the shot scores');
  await shot('walk-4-goal');
  const atGoal = await sim();
  check('the shot is a goal and it counts', atGoal.goals === 1 && atGoal.ball.inNet !== 0, `goals ${atGoal.goals}`);
  await sleep(800);
  check('the goal stays on show for a moment (ball still in the net)', (await sim()).ball.inNet !== 0);
  await waitFor(async () => (await sim()).ball.inNet === 0, 4000, 'the reset after the goal');
  const screenAfter = await host.evaluate(() => window.__game.screen());
  await shot('walk-5-after-reset');
  const afterGoal = await sim();
  const mm = await monitor();
  check('the goal is shown for 2 s, then the reset (simulation time)', mm.resetAt - mm.goalAt > 1.9 && mm.resetAt - mm.goalAt < 2.2, `${(mm.resetAt - mm.goalAt).toFixed(2)} s`);
  check('after the goal: the ball is back on the centre spot', Math.hypot(afterGoal.ball.x, afterGoal.ball.y) < 0.5 && afterGoal.ball.owner === -1, `${afterGoal.ball.x.toFixed(2)}, ${afterGoal.ball.y.toFixed(2)}`);
  check('after the goal: both players are back at their starts, facing the centre', Math.hypot(afterGoal.players[0].x + 10, afterGoal.players[0].y) < 1.5 && Math.hypot(afterGoal.players[1].x - 10, afterGoal.players[1].y) < 1.5 && Math.abs(afterGoal.players[0].heading) < 0.6 && Math.abs(Math.abs(afterGoal.players[1].heading) - Math.PI) < 0.6,
    `P1 ${afterGoal.players[0].x.toFixed(1)},${afterGoal.players[0].y.toFixed(1)}  P2 ${afterGoal.players[1].x.toFixed(1)},${afterGoal.players[1].y.toFixed(1)}`);
  check('after the goal: stamina is full again', afterGoal.players[0].stamina > 0.97 && afterGoal.players[1].stamina > 0.97, `${afterGoal.players[0].stamina.toFixed(2)}`);
  check('after the goal: the ball and both players are inside the screen', screenAfter && screenAfter.ball.onScreen && screenAfter.players.every((p) => !p.active || p.onScreen), JSON.stringify(screenAfter && { ball: screenAfter.ball, players: screenAfter.players }));

  // 7. Player 1 gets the ball again and dribbles; Player 2 runs straight at the ball with no button. He does not get it.
  await goTo(rig1, 0, (s) => s.ball, { until: (s) => s.ball.owner === 0, label: 'Player 1 gets the kick-off ball' });
  {
    const n0 = await ownerCount();
    let minGap = 99;
    const t0 = Date.now();
    let s = await sim();
    while (Date.now() - t0 < 12000 && s.players[0].x < 18) {
      const p1 = s.players[0];
      const p2 = s.players[1];
      await aim(rig1, Math.atan2(0 - p1.y, 22 - p1.x));
      await aim(rig2, Math.atan2(s.ball.y - p2.y, s.ball.x - p2.x));
      minGap = Math.min(minGap, Math.hypot(s.ball.x - p2.x, s.ball.y - p2.y));
      await sleep(30);
      s = await sim();
    }
    await releaseStick(rig2);
    const ch = await ownersSince(n0);
    check('Player 2 ran at the ball with no button and got within reach of it, but a moving owner keeps it', minGap < 0.9 && s.ball.owner === 0 && ch.length === 0, `closest ${minGap.toFixed(2)} m, owner ${s.ball.owner}, ownership changes ${ch.length}, P1 x ${s.players[0].x.toFixed(1)}, P2 x ${s.players[1].x.toFixed(1)}`);
  }
  // 8. Player 2 stands and holds Tackle; Player 1 runs at him with the ball: Player 2 takes it from the front
  {
    await sleep(500);
    await press(rig2, pad2, '#bShoot');
    await goTo(rig1, 0, (s) => s.players[1], { until: (s) => s.ball.owner === 1, timeout: 15000, label: 'Player 2 tackles' });
    const s = await sim();
    check('Player 2 tackles from the front with the Tackle button and gets the ball', s.ball.owner === 1, `owner ${s.ball.owner}`);
    await releaseStick(rig1);
    await rig2.up(1);
    await sleep(400);
    const s2 = await sim();
    check('letting go of Tackle does not fire a shot: he keeps it', s2.ball.owner === 1 && Math.hypot(s2.ball.vx, s2.ball.vy) < 8, `owner ${s2.ball.owner}, ball ${Math.hypot(s2.ball.vx, s2.ball.vy).toFixed(1)} m/s`);
  }

  // the camera: everything on screen on every frame of the walk-through
  {
    const m = await monitor();
    check('throughout the walk-through the ball and every active player were on screen on every frame', m.frames > 100 && m.offFrames === 0, `${m.frames} frames, ${m.offFrames} off screen, widest pull-back x${m.maxZoom.toFixed(2)}${m.offLog[0] ? ' ' + m.offLog[0] : ''}`);
    check('the camera pulled back when the players were far apart', m.maxZoom > 1.15, `x${m.maxZoom.toFixed(2)}`);
  }
  // a player so far out that even the widest view cannot show him gets an arrow at the screen edge
  // (the simulation is frozen for this check, because it clamps players to the pitch plus 6 m)
  {
    await host.evaluate(() => {
      const w = window.__game.world;
      window.__stepNow = w.step;
      w.step = () => {};
      w.players[0].x = -58.5;
      w.players[0].y = 40;
      w.players[1].x = 160;
      w.players[1].y = -90;
    });
    await sleep(1800);
    await shot('walk-6-edge-arrow');
    const r = await host.evaluate(() => {
      const w = window.__game.world;
      const s = window.__game.screen();
      const markers = [...document.querySelectorAll('[data-edge-marker]')].map((e) => ({ shown: e.style.display === 'block', left: parseFloat(e.style.left), top: parseFloat(e.style.top), rot: e.style.transform }));
      w.step = window.__stepNow;
      w.resetKickoff();
      return { s, markers };
    });
    const okEach = r.s.players.every((p, i) => p.onScreen || (r.markers[i].shown && r.markers[i].left >= 0 && r.markers[i].left <= r.s.width && r.markers[i].top >= 0 && r.markers[i].top <= r.s.height));
    check('the widest view shows the far corner, and an edge arrow in his colour points to the player it cannot show', okEach && r.markers[1].shown && !r.s.players[1].onScreen, `zoom x${r.s.zoom.toFixed(2)} (limit x${r.s.zoomMax.toFixed(2)}), on screen ${r.s.players.map((p) => p.onScreen)}, arrow ${JSON.stringify(r.markers[1])}`);
    await sleep(300);
  }
  await setGravity(pad1, 30);

  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await host.screenshot({ path: join(SHOTS, 'host.png') });
    await pad1.screenshot({ path: join(SHOTS, 'pad1.png') });
  }

  // ---------------------------------------------------------------- third phone: room is full
  const { ctx: ctx3, page: pad3 } = await newPad('tok-three');
  await pad3.goto(`${BASE}/pad/?room=${code}`);
  await pad3.click('#connectBtn'); // a plain mouse click still works too
  await waitFor(() => pad3.evaluate(() => document.getElementById('full').classList.contains('on')), 25000, 'full screen on pad 3');
  check('a third phone gets the "room is full" screen', true);
  await ctx3.close();

  // ---------------------------------------------------------------- drop and reconnect
  await ctx1.close();
  const dropT0 = Date.now();
  await waitFor(async () => !(await ctl(0)).connected, 15000, 'host notices pad 1 dropped');
  check('host notices a dropped controller', true, `${((Date.now() - dropT0) / 1000).toFixed(1)} s`);
  const dropText = await host.evaluate(() => { const e = document.getElementById('notice'); return getComputedStyle(e).display === 'none' ? '(nothing shown)' : e.textContent; });
  check('the screen says which player dropped', /player 1 dropped/i.test(dropText), dropText);
  const stopped = (await sim()).players[0].speed;
  check('the dropped controller\'s player stops', stopped < 0.2, stopped.toFixed(2));

  const { ctx: ctx1b, page: pad1b } = await newPad('tok-one');
  await pad1b.goto(`${BASE}/pad/?room=${code}`);
  await tapSel(pad1b, '#connectBtn');
  await waitFor(() => pad1b.evaluate(() => window.__pad.state.linkOpen && window.__pad.state.player === 0), 25000, 'pad 1 reconnect');
  check('the same phone reconnects and gets Player 1 back', true);
  await waitFor(async () => (await ctl(0)).connected, 5000, 'host sees reconnect');

  // ---------------------------------------------------------------- pad page without a room, with motion denied, and a zoomed load
  {
    const { ctx, page } = await newPad('tok-denied');
    await page.addInitScript(() => {
      window.DeviceMotionEvent.requestPermission = () => Promise.resolve('denied');
    });
    await page.goto(`${BASE}/pad/`);
    check('pad without ?room= shows the 4-letter input', await page.evaluate(() => document.getElementById('roomRow').style.display === 'block'));
    // on the connect screen one finger is left alone (so Connect and the room input work) and two fingers are cancelled
    const rigD = await makeRig(ctx, page);
    await page.evaluate(() => { window.__touchLog = []; });
    await rigD.down(0, 300, 100);
    await rigD.down(1, 500, 100);
    await rigD.up(1);
    await rigD.up(0);
    const dlog = await page.evaluate(() => window.__touchLog);
    check('on the connect screen one finger is not cancelled, two fingers are', dlog.length >= 2 && dlog[0].n === 1 && dlog[0].prevented === false && dlog.some((t) => t.n === 2 && t.prevented), JSON.stringify(dlog));
    await page.fill('#roomInput', code);
    await page.click('#connectBtn');
    await waitFor(() => page.evaluate(() => window.__pad.state.motion === 'denied'), 25000, 'denied motion');
    check('with motion denied the page says why and offers a Sprint button', await page.evaluate(() => document.getElementById('motionHelp').textContent.includes('Safari') && document.getElementById('sprintBtn').classList.contains('show')));
    await ctx.close();
  }
  {
    // Safari restores an old zoom after a refresh: the check also runs on load
    const { ctx, page } = await newPad('tok-zoomed', () => { window.__fakeScale = 2; });
    await page.goto(`${BASE}/pad/?room=${code}`);
    await waitFor(() => page.evaluate(() => window.__pad.state.zoomMessage), 3000, 'zoom message on load');
    check('a page that loads zoomed shows the message (the check runs on load)', true);
    await page.evaluate(() => { window.__fakeScale = 1; window.visualViewport.dispatchEvent(new Event('resize')); });
    await waitFor(() => page.evaluate(() => !window.__pad.state.zoomMessage), 2000, 'message hidden');
    check('and it goes away when the scale is 1 again', true);
    await ctx.close();
  }

  await ctx1b.close();
  await ctx2.close();
  await hostCtx.close();
} catch (err) {
  if (exitCode === 0) exitCode = 1;
  console.log(`ERROR: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
} finally {
  clearTimeout(hard);
  try { await browser?.close(); } catch {}
  try { await server?.close(); } catch {}
}

const failed = results.filter((r) => !r.ok);
console.log('');
console.log(`${results.length - failed.length} passed, ${failed.length} failed`);
if (failed.length > 0 && exitCode === 0) exitCode = 1;
if (exitCode === 0) console.log('E2E PASS');
process.exit(exitCode);
