/**
 * Headless pairing test. Starts the dev server, opens the host page and pad pages in
 * headless Chromium, and checks the whole path: pairing, the unreliable input channel,
 * stick, tilt, buttons, twist, a second player, a full room, and a reconnect.
 *
 * Needs internet: pairing goes through the public PeerJS broker. If the broker cannot be
 * reached the test says so and exits with code 2. It never fakes a pass.
 *
 *   npm run test:e2e
 */
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { readdirSync, existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.E2E_PORT ?? 5183);
const BASE = `https://localhost:${PORT}`;
const SHOTS = process.env.E2E_SHOTS ?? '';
const HARD_TIMEOUT_MS = 170_000;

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
  browser = await chromium.launch({
    executablePath,
    headless: true,
    args: [
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--disable-features=WebRtcHideLocalIpsWithMdns',
    ],
  });

  const newPad = async (token) => {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 844, height: 390 } });
    await ctx.addInitScript((t) => {
      try { localStorage.setItem('shoothabibi-token', t); } catch {}
      // Behave like iOS Safari: a permission function that must be called from a tap.
      window.__permissionCalls = 0;
      if (window.DeviceMotionEvent) {
        window.DeviceMotionEvent.requestPermission = () => { window.__permissionCalls++; return Promise.resolve('granted'); };
      }
    }, token);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.log(`[pad ${token}] pageerror: ${e.message}`));
    return { ctx, page };
  };

  // ---------------------------------------------------------------- host
  const hostCtx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } });
  const host = await hostCtx.newPage();
  host.on('pageerror', (e) => console.log(`[host] pageerror: ${e.message}`));
  await host.goto(`${BASE}/`);
  let code = '';
  try {
    code = await waitFor(() => host.evaluate(() => window.__game?.roomCode || ''), 25000, 'a room code from the broker');
  } catch {
    const banner = await host.evaluate(() => document.getElementById('banner')?.textContent ?? '');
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
  await pad1.click('#connectBtn');
  await waitFor(() => pad1.evaluate(() => window.__pad.state.linkOpen && document.getElementById('calibrate').classList.contains('on')), 25000, 'pad 1 link and calibrate screen');
  check('pad 1 connected and shows the calibrate screen', true);
  const st1 = await pad1.evaluate(() => window.__pad.state);
  check('pad 1 is Player 1', st1.player === 0);
  check('pad 1 motion state is granted (iOS-style permission stub + synthetic gravity)', st1.motion === 'granted', st1.motion);
  check('the permission function was called from the Connect tap', (await pad1.evaluate(() => window.__permissionCalls)) === 1);

  await sleep(400);
  await pad1.click('#setBtn');
  await waitFor(() => pad1.evaluate(() => document.getElementById('play').classList.contains('on')), 5000, 'play screen');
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

  // ---------------------------------------------------------------- stick moves Player 1
  const before = (await sim()).players[0];
  await pad1.mouse.move(150, 250);
  await pad1.mouse.down();
  await pad1.mouse.move(150, 190, { steps: 4 }); // 60 px up = full stick up
  await sleep(1500);
  const afterStick = (await sim()).players[0];
  const hostSeesStick = (await ctl(0)).state;
  check('stick up is received by the host (stickY near +127)', hostSeesStick && hostSeesStick.stickY > 100, hostSeesStick ? `stickY=${hostSeesStick.stickY}` : 'no state');
  check('stick up moves Player 1 up the screen (+y) in window.__game', afterStick.y - before.y > 2, `dy=${(afterStick.y - before.y).toFixed(2)} m, dx=${(afterStick.x - before.x).toFixed(2)} m`);
  check('lobby hid on the first stick movement', await host.evaluate(() => window.__game.lobbyHidden));
  const jogSpeed = (await sim()).players[0].speed;
  check('neutral tilt = jog speed (about 4.5 m/s)', jogSpeed > 4.0 && jogSpeed < 5.0, jogSpeed.toFixed(2));

  // ---------------------------------------------------------------- tilt: sprint and close control
  await setGravity(pad1, 55); // 25 degrees flatter than neutral = full sprint at "normal"
  await sleep(2600);
  const sprint = (await sim()).players[0];
  const sprintState = (await ctl(0)).state;
  check('laying the phone flatter gives sprint tilt value near 127', sprintState.tilt > 120, `tilt=${sprintState.tilt}, raw=${sprintState.rawTilt} deg`);
  check('sprint raises speed towards 8.5 m/s', sprint.speed > 7.5, sprint.speed.toFixed(2));

  await setGravity(pad1, 5); // 25 degrees upright of neutral = full close control
  await sleep(2200);
  const close = (await sim()).players[0];
  const closeState = (await ctl(0)).state;
  check('lifting the phone towards you gives close control (negative tilt)', closeState.tilt < -100, `tilt=${closeState.tilt}`);
  check('close control slows to about 2.5 m/s', close.speed < 3.0 && close.speed > 2.0, close.speed.toFixed(2));

  await pad1.mouse.up();
  await setGravity(pad1, 30);
  await sleep(1200);
  const idle = (await sim()).players[0];
  check('releasing the stick stops the player', idle.speed < 0.2, idle.speed.toFixed(2));

  // ---------------------------------------------------------------- buttons
  const box = await (await pad1.$('#bShoot')).boundingBox();
  await pad1.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await pad1.mouse.down();
  await sleep(500);
  const held = await ctl(0);
  const mid = (await sim()).players[0];
  check('holding Shoot sets the shoot bit on the host', held.state && (held.state.buttons & 2) === 2, held.state ? `buttons=${held.state.buttons}` : '');
  check('holding Shoot fills the power ring (> 0.3)', mid.power > 0.3, mid.power.toFixed(2));
  await pad1.mouse.up();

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

  // ---------------------------------------------------------------- pause and resume
  await pad1.click('#pauseBtn');
  await waitFor(() => host.evaluate(() => window.__game.paused), 5000, 'host paused');
  check('Pause on the phone pauses the host', true);
  await waitFor(() => pad1.evaluate(() => document.getElementById('overlayMsg').textContent === 'Paused'), 3000, 'Paused overlay on the phone');
  check('the phone shows "Paused"', true);
  await pad1.click('#pauseBtn'); // the button must stay tappable under the overlay
  await waitFor(async () => !(await host.evaluate(() => window.__game.paused)), 5000, 'host resumed');
  check('tapping Pause again resumes', true);
  await waitFor(() => pad1.evaluate(() => document.getElementById('overlayMsg').textContent === ''), 3000, 'Paused overlay cleared');
  check('the phone clears its Paused overlay', true);

  // ---------------------------------------------------------------- settings panel fits a short landscape screen and can be closed
  await pad1.setViewportSize({ width: 800, height: 340 });
  await pad1.click('#gearBtn');
  const done = await (await pad1.$('#closeSettings')).boundingBox();
  const lastRow = await (await pad1.$('#twistSeg')).boundingBox();
  check('settings: every row and the Done button fit on an 800 x 340 screen', done.y >= 0 && done.y + done.height <= 340 && lastRow.y + lastRow.height <= 340, `done bottom ${Math.round(done.y + done.height)}, last row bottom ${Math.round(lastRow.y + lastRow.height)}`);
  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await pad1.screenshot({ path: join(SHOTS, 'settings.png') }); }
  // turn tilt off: the Sprint button must show on the right side, not under the stick thumb
  await pad1.click('#tiltSeg button[data-v="off"]');
  await pad1.click('#closeSettings');
  const sb = await (await pad1.$('#sprintBtn')).boundingBox();
  check('Sprint button (tilt off) sits on the right half, away from the stick', sb && sb.x >= 800 / 2 - 2 && sb.width > 80, sb ? `x=${Math.round(sb.x)} w=${Math.round(sb.width)}` : 'not shown');
  await pad1.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
  await pad1.mouse.down();
  await sleep(300);
  check('Sprint button sets the sprint bit', ((await ctl(0)).state?.buttons & 16) === 16);
  await pad1.mouse.up();
  await pad1.click('#gearBtn');
  await pad1.click('#tiltSeg button[data-v="on"]');
  await pad1.click('#closeSettings');
  await pad1.setViewportSize({ width: 844, height: 390 });

  // ---------------------------------------------------------------- pad 2
  const { ctx: ctx2, page: pad2 } = await newPad('tok-two');
  await pad2.goto(`${BASE}/pad/?room=${code}`);
  await pad2.click('#connectBtn');
  await waitFor(() => pad2.evaluate(() => window.__pad.state.linkOpen && document.getElementById('calibrate').classList.contains('on')), 25000, 'pad 2 link');
  const st2 = await pad2.evaluate(() => window.__pad.state);
  check('second pad becomes Player 2', st2.player === 1, `player=${st2.player}`);
  await pad2.click('#setBtn');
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

  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await host.screenshot({ path: join(SHOTS, 'host.png') });
    await pad1.screenshot({ path: join(SHOTS, 'pad1.png') });
  }

  // ---------------------------------------------------------------- third phone: room is full
  const { ctx: ctx3, page: pad3 } = await newPad('tok-three');
  await pad3.goto(`${BASE}/pad/?room=${code}`);
  await pad3.click('#connectBtn');
  await waitFor(() => pad3.evaluate(() => document.getElementById('full').classList.contains('on')), 25000, 'full screen on pad 3');
  check('a third phone gets the "room is full" screen', true);
  await ctx3.close();

  // ---------------------------------------------------------------- drop and reconnect
  await ctx1.close();
  const dropT0 = Date.now();
  await waitFor(async () => !(await ctl(0)).connected, 15000, 'host notices pad 1 dropped');
  check('host notices a dropped controller', true, `${((Date.now() - dropT0) / 1000).toFixed(1)} s`);
  const pillText = await host.evaluate(() => document.getElementById('pill0').textContent);
  check('lobby shows the drop', /dropped/i.test(pillText), pillText);
  const stopped = (await sim()).players[0].speed;
  check('the dropped controller\'s player stops', stopped < 0.2, stopped.toFixed(2));

  const { ctx: ctx1b, page: pad1b } = await newPad('tok-one');
  await pad1b.goto(`${BASE}/pad/?room=${code}`);
  await pad1b.click('#connectBtn');
  await waitFor(() => pad1b.evaluate(() => window.__pad.state.linkOpen && window.__pad.state.player === 0), 25000, 'pad 1 reconnect');
  check('the same phone reconnects and gets Player 1 back', true);
  await waitFor(async () => (await ctl(0)).connected, 5000, 'host sees reconnect');

  // ---------------------------------------------------------------- pad page without a room, and with motion denied
  {
    const { ctx, page } = await newPad('tok-denied');
    await page.addInitScript(() => {
      window.DeviceMotionEvent.requestPermission = () => Promise.resolve('denied');
    });
    await page.goto(`${BASE}/pad/`);
    check('pad without ?room= shows the 4-letter input', await page.evaluate(() => document.getElementById('roomRow').style.display === 'block'));
    await page.fill('#roomInput', code);
    await page.click('#connectBtn');
    await waitFor(() => page.evaluate(() => window.__pad.state.motion === 'denied'), 25000, 'denied motion');
    check('with motion denied the page says why and offers a Sprint button', await page.evaluate(() => document.getElementById('motionHelp').textContent.includes('Safari') && document.getElementById('sprintBtn').classList.contains('show')));
    await ctx.close();
  }

  await ctx1b.close();
  await ctx2.close();
  await hostCtx.close();
} catch (err) {
  if (exitCode === 0) exitCode = 1;
  console.log(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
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
