// Headless screenshots of the lobby, the phone pages and the running pitch.
// Usage: node tools/shots.mjs <output folder>
// Starts its own dev server on port 5193, pairs a simulated iPhone 11 (896 x 414), saves numbered PNGs, stops the server.
// The frame rate shown in these pictures is from a browser with no graphics card. It is not the real frame rate.
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import { readdirSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const PROJECT = join(import.meta.dirname, "..");
const OUT = process.argv[2];
if (!OUT) { console.error("usage: node tools/shots.mjs <output folder>"); process.exit(2); }
const PORT = 5193;
const BASE = `https://localhost:${PORT}`;
const require = createRequire(join(PROJECT, 'package.json'));
const { chromium } = require('playwright-core');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChromium() {
  const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  const names = readdirSync(cache).filter((n) => n.startsWith('chromium_headless_shell-')).sort().reverse();
  for (const n of names) for (const sub of readdirSync(join(cache, n))) for (const bin of ['chrome-headless-shell', 'headless_shell']) {
    const p = join(cache, n, sub, bin); if (existsSync(p)) return p;
  }
  throw new Error('no chromium');
}
async function waitFor(fn, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  throw new Error('timeout: ' + what);
}

const server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: PROJECT, stdio: ['ignore', 'pipe', 'pipe'] });
let browser;
try {
  await waitFor(async () => { try { const r = await fetch(`http://localhost:${PORT}`).catch(() => null); return true; } catch { return false; } }, 3000, 'boot').catch(() => {});
  await sleep(2500);
  browser = await chromium.launch({ executablePath: findChromium(), headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-features=WebRtcHideLocalIpsWithMdns'] });

  const hostCtx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 810 }, deviceScaleFactor: 2 });
  const host = await hostCtx.newPage();
  host.on('pageerror', (e) => console.log('[host] pageerror', e.message));
  await host.goto(`${BASE}/`);
  const code = await waitFor(() => host.evaluate(() => window.__game?.roomCode || ''), 25000, 'room code');
  console.log('room', code);
  await sleep(800);
  await host.screenshot({ path: join(OUT, '01-lobby-qr-code.png') });

  // iPhone 11 in landscape: 896 x 414 points, 2x pixels.
  const padCtx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 896, height: 414 }, deviceScaleFactor: 2, hasTouch: false });
  await padCtx.addInitScript(() => {
    if (window.DeviceMotionEvent) window.DeviceMotionEvent.requestPermission = () => Promise.resolve('granted');
  });
  const pad = await padCtx.newPage();
  pad.on('pageerror', (e) => console.log('[pad] pageerror', e.message));
  await pad.goto(`${BASE}/pad/?room=${code}`);
  await sleep(600);
  await pad.screenshot({ path: join(OUT, '02-phone-connect.png') });

  const setGravity = (flatDeg) => pad.evaluate((f) => {
    const g = 9.81, r = (f * Math.PI) / 180;
    window.__fakeG = { x: g * Math.cos(r), y: 0, z: -g * Math.sin(r) };
    if (!window.__fakeTimer) window.__fakeTimer = setInterval(() => {
      window.dispatchEvent(new DeviceMotionEvent('devicemotion', { accelerationIncludingGravity: window.__fakeG }));
    }, 16);
  }, flatDeg);
  await setGravity(35);
  await pad.click('#connectBtn');
  await waitFor(() => pad.evaluate(() => document.getElementById('calibrate').classList.contains('on')), 25000, 'calibrate screen');
  await sleep(500);
  await pad.screenshot({ path: join(OUT, '03-phone-set-neutral.png') });
  await host.screenshot({ path: join(OUT, '04-lobby-player-1-connected.png') });
  await pad.click('#setBtn');
  await sleep(700);
  await pad.screenshot({ path: join(OUT, '05-phone-controller.png') });

  // Run: stick up-right, then lay the phone flatter to sprint.
  await pad.mouse.move(160, 260);
  await pad.mouse.down();
  await pad.mouse.move(205, 215, { steps: 4 });
  await sleep(1200);
  await host.screenshot({ path: join(OUT, '06-pitch-jogging.png') });
  await setGravity(62);
  await sleep(1500);
  await pad.screenshot({ path: join(OUT, '07-phone-sprinting-tilt-bar.png') });
  await host.screenshot({ path: join(OUT, '08-pitch-sprinting-with-overlay.png') });
  await pad.mouse.up();
  await setGravity(35);
  await sleep(300);

  // Hold Shoot to show the power ring, then let it fly.
  const sb = await pad.locator('#bShoot').boundingBox();
  await pad.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
  await pad.mouse.down();
  await sleep(450);
  await host.screenshot({ path: join(OUT, '09-pitch-power-ring.png') });
  await pad.mouse.up();
  await sleep(500);
  await host.screenshot({ path: join(OUT, '10-pitch-shot-in-flight.png') });

  // ---- both players on the pitch (Milestone 2, step 8): Player 1 on the phone, Player 2 on the host's keyboard (the free slot).
  // the headless renderer is slow: let two new frames be drawn first, so the picture shows the state the numbers describe
  const freshFrame = () => host.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
  // The 3D canvas of the very frame the game has just drawn (read in a frame callback that runs after the game's own).
  const canvasShot = async (file) => {
    const url = await host.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(document.getElementById('scene').toDataURL('image/png')))));
    writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
  };
  // A clipped screenshot can come from an older frame in this slow browser, so a crop is a whole-page picture cut down with sips (macOS).
  const crop = async (name, px, py, w = 420, h = 236) => {
    const vp = host.viewportSize();
    const x = Math.max(0, Math.min(vp.width - w, px - w / 2));
    const y = Math.max(0, Math.min(vp.height - h, py - h / 2));
    const file = join(OUT, name);
    await canvasShot(file);
    execFileSync('sips', ['-c', String(h * 2), String(w * 2), '--cropOffset', String(Math.round(y * 2)), String(Math.round(x * 2)), file], { stdio: 'ignore' });
  };
  const screen = () => host.evaluate(() => window.__game.screen());
  await host.evaluate(() => {
    const g = window.__game;
    g.world.resetKickoff();
    const [a, b] = g.world.players;
    a.x = -7; a.y = -3; a.heading = 0.3;
    b.x = 9; b.y = 4; b.heading = Math.PI;
    g.world.ball.x = a.x + 1.0; g.world.ball.y = a.y + 0.3;
  });
  await host.keyboard.down('ArrowLeft'); // Player 2 jogs towards the ball
  await pad.mouse.move(160, 260);
  await pad.mouse.down();
  await pad.mouse.move(200, 225, { steps: 4 }); // Player 1 dribbles up-right
  await sleep(1300);
  await freshFrame();
  await host.screenshot({ path: join(OUT, '12-game-both-players-dribbling.png') });
  const sc = await screen();
  await crop('13-closeup-player-1-dribbling-blue.png', sc.players[0].x, sc.players[0].y - 20);
  await crop('14-closeup-player-2-jogging-red.png', sc.players[1].x, sc.players[1].y - 20);
  console.log('screen', JSON.stringify(sc.players.map((p) => [Math.round(p.x), Math.round(p.y)])), 'ball', Math.round(sc.ball.x), Math.round(sc.ball.y));
  await host.keyboard.up('ArrowLeft');
  await pad.mouse.up();

  // a goal: Player 1 shoots from 14 m, then celebrates with the arms wide
  await host.evaluate(() => {
    const g = window.__game;
    g.world.resetKickoff();
    const [a, b] = g.world.players;
    a.x = 38; a.y = 0; a.heading = 0;
    b.x = 8; b.y = -6; b.heading = Math.PI;
    g.world.ball.x = a.x + 0.8; g.world.ball.y = 0;
  });
  // keep the sim's kick-off reset from cutting the celebration short while the slow headless browser takes its pictures
  await host.evaluate(() => { window.__game.world.resetKickoff = () => {}; });
  const goalsBefore = await host.evaluate(() => window.__game.sim.goals);
  await pad.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
  await pad.mouse.down();
  await sleep(700);
  await pad.mouse.up();
  await waitFor(async () => (await host.evaluate(() => window.__game.sim.goals)) > goalsBefore, 8000, 'a goal');
  // the arms go out once the shot's follow-through is over: wait until they are part of the way out, then until fully out
  const armsOut = (w) => waitFor(() => host.evaluate((x) => window.__game.celebration(0) >= x, w), 6000, `arms ${w} out`);
  const celebrating = await armsOut(0.5).then(() => true, () => false);
  console.log('celebration reached half way:', celebrating);
  await freshFrame();
  console.log('after goal:', JSON.stringify(await host.evaluate(() => { const g = window.__game; const w = g.world; return { goals: w.goals, t: w.time, ball: [w.ball.x, w.ball.y, w.ball.inNet], p0: [w.players[0].x, w.players[0].y, w.players[0].speed], cel: g.celebration(0) }; })));
  await host.screenshot({ path: join(OUT, '15-goal-celebration-arms-wide-early.png') });
  const gs = await screen();
  await crop('16-closeup-goal-celebration.png', gs.players[0].x, gs.players[0].y - 20);
  await armsOut(0.95).catch(() => {});
  await sleep(600);
  console.log('weight before crop 17:', await host.evaluate(() => window.__game.celebration(0)), 'sim t', await host.evaluate(() => window.__game.world.time));
  await crop('17-closeup-goal-celebration-later.png', (await screen()).players[0].x, (await screen()).players[0].y - 20);

  await pad.click('#gearBtn');
  await sleep(300);
  await pad.screenshot({ path: join(OUT, '11-phone-settings.png') });
  console.log('SHOTS DONE');
} catch (e) {
  console.log('SHOTS FAILED', e.message);
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } catch {}
  server.kill('SIGTERM');
}
