// Headless screenshots of the lobby, the phone pages and the running pitch.
// Usage: node tools/shots.mjs <output folder> [practice|match] [name tag for the match pictures]
//   practice (the default): the practice game, as before. Starts its own dev server on port 5193, pairs a simulated iPhone 11
//     (896 x 414), saves numbered PNGs, stops the server.
//   match (Milestone 3, step 7): the match page, with no phone: the lobby with the mode choice, the kick-off, open play, the controlled
//     player's marker, a shot (the scripted keyboard counter-attack of tests/e2e/match-scenario.mjs), a goal with the score display,
//     a goalkeeper's dive, his time on the ground and his hold, half time, full time and the debug panel with the motion time. The
//     page is put in manual mode and moved with `__game.advance`, so full time is reached by stepping the simulation (no drawing,
//     no solvers) and everything else step for step. A file that already exists is never overwritten.
// The frame rate shown in these pictures is from a browser with no graphics card. It is not the real frame rate.
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import { readdirSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { playCounterAttack } from '../tests/e2e/match-scenario.mjs';

const PROJECT = join(import.meta.dirname, "..");
const OUT = process.argv[2];
const PART = process.argv[3] ?? 'practice';
/** An optional fourth argument is put before the extension of every match picture (a second run never overwrites the first). */
const TAG = process.argv[4] ?? '';
if (!OUT || !['practice', 'match'].includes(PART)) { console.error("usage: node tools/shots.mjs <output folder> [practice|match]"); process.exit(2); }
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

  if (PART === 'practice') {
    const hostCtx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 810 }, deviceScaleFactor: 2 });
    const host = await hostCtx.newPage();
    host.on('pageerror', (e) => console.log('[host] pageerror', e.message));
    await host.goto(`${BASE}/?mode=practice`);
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
  }
  if (PART === 'match') {
    const mctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 810 }, deviceScaleFactor: 2 });
    const mh = await mctx.newPage();
    mh.on('pageerror', (e) => console.log('[host] pageerror', e.message));
    // a file that exists is never overwritten
    const target = (name) => { const f = join(OUT, TAG ? name.replace(/\.png$/, `${TAG}.png`) : name); if (existsSync(f)) { console.log('exists, skipped:', name); return null; } return f; };
    const shot = async (name) => { const f = target(name); if (f) { await mh.screenshot({ path: f }); console.log('saved', name); } };
    const g = (fn, arg) => mh.evaluate(fn, arg);
    const draw = (n = 10) => g((k) => window.__game.advance(0, { draw: k }), n);
    // a crop of the 3D canvas round a screen point, read in the same task that draws the frame
    const cropShot = async (name, px, py, w = 420, h = 260) => {
      const f = target(name);
      if (!f) return;
      const url = await g(() => { window.__game.advance(0, { draw: 1 }); return document.getElementById('scene').toDataURL('image/png'); });
      writeFileSync(f, Buffer.from(url.split(',')[1], 'base64'));
      const vp = mh.viewportSize();
      const x = Math.max(0, Math.min(vp.width - w, px - w / 2));
      const y = Math.max(0, Math.min(vp.height - h, py - h / 2));
      // the canvas is in device pixels (2 per point)
      execFileSync('sips', ['-c', String(h * 2), String(w * 2), '--cropOffset', String(Math.round(y * 2)), String(Math.round(x * 2)), f], { stdio: 'ignore' });
      console.log('saved', name);
    };
    const playerScreen = async (i) => (await g(() => window.__game.screen())).players[i];

    // 1. the lobby with the mode choice
    await mh.goto(`${BASE}/?seed=1&kickoff=0&difficulty=easy`);
    await waitFor(() => mh.evaluate(() => !!window.__game?.match && window.__game.roomCode !== undefined), 20000, 'match page');
    await sleep(2500);
    await g(() => { window.__game.manual = true; });
    await draw(8);
    await shot('01-match-lobby-mode-choice.png');

    // 2. the kick-off
    await g(() => window.__game.kickOff());
    await draw(12);
    await shot('02-match-kickoff.png');

    // 3. open play: a computer-run first minute, then a look
    await g(() => window.__game.advance(3000, { feed: true }));
    await draw(14);
    await shot('03-match-open-play.png');
    const sm = await g(() => window.__game.summary());
    console.log('open play', JSON.stringify({ steps: sm.steps, clock: sm.clock, score: sm.score, controlled: sm.controlled }));
    const cp = await playerScreen(sm.controlled[0]);
    await cropShot('04-match-controlled-player-marker-closeup.png', cp.x, cp.y - 30);

    // 5, 6. a shot and a goal, from the scripted keyboard counter-attack
    await g(() => window.__game.restart(1));
    await g(() => window.__game.kickOff());
    const result = await playCounterAttack(mh, {
      afterStep: async (phase, k, s) => {
        if (phase === 'shoot' && k === 30) { await draw(3); await shot('05-match-shot-power-ring.png'); }
        if (phase === 'shoot' && k === 46) {
          await draw(2);
          await shot('06-match-shot-in-flight.png');
          const sp = await playerScreen(s.controlled[0]);
          await cropShot('07-match-shot-closeup-shooter.png', sp.x, sp.y - 30);
        }
        if (phase === 'run' && k === 40) { await draw(4); await shot('05a-match-running-with-the-ball.png'); }
      },
    });
    console.log('counter-attack', JSON.stringify({ scored: result.scored, switchStep: result.switchStep, shotFrom: result.shotFrom }));
    if (!result.scored) throw new Error('the scripted counter-attack did not score');
    await g(() => window.__game.advance(45, { feed: true }));
    await draw(12);
    await shot('08-match-goal-score-display.png');
    const sc = await g(() => window.__game.summary());
    const scorer = await playerScreen(sc.ball.owner >= 0 ? sc.ball.owner : sc.controlled[0]);
    await g(() => { window.__game.advance(10, { feed: true }); });
    await cropShot('09-match-goal-celebration-closeup.png', scorer.x, scorer.y - 30);

    // 10 to 12. the goalkeeper: a dive, on the ground, and holding the ball (a computer match; stepped until it happens)
    const findKeeper = (what, from) => g(({ what, from }) => {
      const gm = window.__game;
      for (let n = 0; n < 60000; n++) {
        gm.advance(1, { feed: true });
        const w = gm.match.world;
        for (const i of [0, 11]) {
          const k = w.players[i].keeper;
          if (what === 'dive' && k.mode === 'diving' && k.diveStep >= Math.floor(k.diveSteps * 0.5)) return { i, step: gm.match.steps };
          if (what === 'down' && k.mode === 'down' && k.downLeft < k.downSteps - 25 && k.downLeft > 40) return { i, step: gm.match.steps };
          if (what === 'hold' && k.holding && k.mode === 'ready') return { i, step: gm.match.steps };
        }
      }
      return null;
    }, { what, from });
    await g(() => { window.__game.restart(5); window.__game.kickOff(); });
    for (const [what, name] of [['hold', '12-match-keeper-holding-the-ball'], ['dive', '10-match-keeper-dive'], ['down', '11-match-keeper-on-the-ground']]) {
      const f = await findKeeper(what);
      if (!f) { console.log('no keeper', what, 'found'); continue; }
      // the arms take about 25 steps to come up to a held ball
      if (what === 'hold') await g(() => window.__game.advance(25, { feed: true }));
      await draw(14);
      await shot(`${name}.png`);
      const kp = await playerScreen(f.i);
      console.log(what, JSON.stringify(f), 'keeper on screen at', Math.round(kp.x), Math.round(kp.y), JSON.stringify(await g((i) => { const w = window.__game.match.world; return { ballZ: w.ball.z, owner: w.ball.owner, holding: w.players[i].keeper.holding, mode: w.players[i].keeper.mode }; }, f.i)));
      await cropShot(`${name}-closeup.png`, kp.x, kp.y - 25, 480, 300);
    }

    // 13. half time (a short computer match: the half-time caption)
    await g(() => { window.__game.restart(2); window.__game.kickOff(); });
    await g(() => window.__game.advance(18000 - 1, { feed: false }));
    await g(() => window.__game.advance(1, { feed: true }));
    await draw(10);
    await shot('13-match-half-time-caption.png');

    // 14. full time
    await g(() => { window.__game.advance(18000 - 5, { feed: false }); window.__game.advance(5, { feed: true }); });
    await draw(10);
    await shot('14-match-full-time-result.png');
    console.log('full time', JSON.stringify(await g(() => window.__game.summary())));

    // 15. the debug panel with the motion time for 22 players (the backtick key shows it)
    await g(() => { window.__game.restart(4); window.__game.kickOff(); });
    await g(() => window.__game.advance(1200, { feed: true }));
    const motion = [];
    for (let i = 0; i < 40; i++) {
      await g(() => window.__game.advance(1, { feed: true, draw: 1 }));
      const m = await g(() => window.__game.motion());
      motion.push(m.last);
    }
    await mh.keyboard.press('Backquote');
    await sleep(500);
    await shot('15-match-debug-overlay-motion-time.png');
    const mm = await g(() => window.__game.motion());
    const sorted = [...motion].sort((a, b) => a - b);
    console.log('motion ms for 22 players (headless, software 3D): avg', mm.avg.toFixed(2), 'median of 40 frames', sorted[20].toFixed(2), 'highest', Math.max(...motion).toFixed(2));
  }
  console.log('SHOTS DONE');
} catch (e) {
  console.log('SHOTS FAILED', e.message);
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } catch {}
  server.kill('SIGTERM');
}
