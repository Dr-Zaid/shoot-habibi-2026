// Headless screenshots of the lobby, the phone pages and the running pitch.
// Usage: node tools/shots.mjs <output folder> [practice|match] [name tag for the match pictures]
//   practice (the default): the practice game, as before. Starts its own dev server on port 5193, pairs a simulated iPhone 11
//     (896 x 414), saves numbered PNGs, stops the server.
//   match (Milestone 3, step 7): the match page, with no phone: the start card (the menus have their own tool: tools/menu-shots.mjs), the kick-off, open play, the controlled
//     player's marker, a shot (the scripted keyboard counter-attack of tests/e2e/match-scenario.mjs), a goal with the score display,
//     a goalkeeper's dive, his time on the ground and his hold, half time, full time and the debug panel with the motion time. The
//     page is put in manual mode and moved with `__game.advance`, so full time is reached by stepping the simulation (no drawing,
//     no solvers) and everything else step for step. A file that already exists is never overwritten.
//   rules (Milestone 4 drawing): the match page, no phone, stepped with `__game.advance`: the pass-target mark before a pass, the stamina ring
//     after a sprint, a slide tackle, a player knocked down, the foul caption, a throw-in being taken (held behind the head, and the
//     throw). Each waits for the state it shoots (a slide active, a player knocked, a caption on, a set piece ready), never a step count.
//   graphics: after vite build, capture Auto timings, debug overlay and each level at the same match frame.
//     Uses the production preview. Set SHOTS_DIST if the build used a custom --outDir.
// The frame rate shown in these pictures is from a browser with no graphics card. It is not the real frame rate.
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import { readdirSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { keySet, playCounterAttack } from '../tests/e2e/match-scenario.mjs';

const PROJECT = join(import.meta.dirname, "..");
const OUT = process.argv[2];
const PART = process.argv[3] ?? 'practice';
/** An optional fourth argument is put before the extension of every match picture (a second run never overwrites the first). */
const TAG = process.argv[4] ?? '';
if (!OUT || !['practice', 'match', 'rules', 'graphics'].includes(PART)) { console.error("usage: node tools/shots.mjs <output folder> [practice|match|rules|graphics]"); process.exit(2); }
const PORT = Number(process.env.SHOTS_PORT || 5193); // another agent can take its own port: SHOTS_PORT=5293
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

const preview = PART === 'graphics' ? ['preview', '--host', 'localhost', '--outDir', process.env.SHOTS_DIST || 'dist'] : [];
const server = spawn('npx', ['vite', ...preview, '--port', String(PORT), '--strictPort'], { cwd: PROJECT, stdio: ['ignore', 'pipe', 'pipe'] });
let browser;
try {
  await waitFor(async () => { try { const r = await fetch(`http://localhost:${PORT}`).catch(() => null); return true; } catch { return false; } }, 3000, 'boot').catch(() => {});
  await sleep(2500);
  browser = await chromium.launch({ executablePath: findChromium(), headless: true,
    args: [
      '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
      ...(PART === 'graphics'
        ? ['--single-process', '--in-process-gpu', '--disable-gpu-compositing', '--disable-gpu-rasterization']
        : ['--disable-features=WebRtcHideLocalIpsWithMdns']),
    ] });

  if (PART === 'graphics') {
    const page = await browser.newPage({ ignoreHTTPSErrors: true, viewport: { width: 1120, height: 630 }, deviceScaleFactor: 2 });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && /WebGL|SHADER/.test(m.text())) errors.push(m.text()); });
    // Observe the scene only in this capture, so the game never needs a test camera or a renderer hook.
    await page.addInitScript(() => {
      window.__THREE_DEVTOOLS__ = new EventTarget();
      window.__THREE_DEVTOOLS__.addEventListener('observe', ({ detail }) => {
        if (!detail.isWebGLRenderer) return;
        const render = detail.render.bind(detail);
        detail.render = (scene, camera) => {
          if (scene.isScene && camera.isPerspectiveCamera) {
            window.capture = { scene, camera };
            if (window.view) {
              camera = camera.clone();
              camera.position.set(...window.view.eye);
              camera.lookAt(...window.view.target);
            }
          }
          render(scene, camera);
        };
      });
    });
    await page.goto(`${BASE}/?seed=1&kickoff=0&difficulty=easy`);
    await page.waitForFunction(() => !!window.__game?.match);
    console.log(await page.evaluate(() => {
      if (window.__game.stageError) throw Error(window.__game.stageError);
      const gl = document.querySelector('#scene').getContext('webgl2');
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
    }));
    const shot = async name => {
      const path = join(OUT, name + '.png');
      if (existsSync(path)) throw Error('already exists: ' + path);
      await page.screenshot({ path });
    };
    await page.waitForFunction(() => document.querySelector('#overlay').dataset.graphics?.includes('Auto →'), null, { timeout: 140000 });
    const timing = await page.locator('#overlay').getAttribute('data-graphics');
    // Auto stops probing at the first level that is too slow, so a slow machine (headless software rendering) lists only some timings.
    if (!timing) throw Error('missing graphics timing');
    console.log(timing);
    await page.evaluate(() => { window.__game.manual = true; });
    await shot('01-lobby');
    await page.keyboard.press('Backquote');
    await page.waitForSelector('#overlay:not(.hidden)');
    await shot('02-frame-times');
    await page.keyboard.press('Backquote');
    await page.keyboard.down('KeyD');
    await page.evaluate(() => { window.__game.kickOff(); window.__game.advance(48); });
    await page.keyboard.up('KeyD');
    for (const [i, level] of ['Low', 'Medium', 'High', 'Ultra'].entries()) {
      const state = await page.evaluate(level => {
        window.view = null;
        document.querySelector('#graphicsSeg [value=' + level + ']').click();
        window.__game.advance(0, { draw: 1 });
        const scene = window.capture.scene;
        return {
          width: document.querySelector('#scene').width,
          shadows: scene.getObjectByName('Player shadows').geometry.instanceCount,
          lights: scene.children.filter(o => o.isPointLight).length,
        };
      }, level);
      console.log(level, state);
      if (state.width !== [1008, 1260, 1680, 2240][i] || state.lights !== 4 || state.shadows !== [22, 44, 88, 88][i])
        throw Error('unexpected resolution or lighting');
      await shot('0' + (3 + i) + '-match-' + level);
      await page.evaluate(() => {
        window.view = { eye: [0, 175, 175], target: [0, 10, 0] };
        window.__game.advance(0, { draw: 1 });
      });
      await shot(String(7 + i).padStart(2, '0') + '-wide-' + level);
    }
    await page.evaluate(() => {
      window.view = { eye: [5, 1.05, 5], target: [1, 1.15, 0] };
      window.__game.advance(0, { draw: 1 });
    });
    await shot('11-pitch-level');
    await page.evaluate(() => {
      window.view = { eye: [37, 5, 10], target: [50, 1, 0] };
      window.__game.advance(0, { draw: 1 });
    });
    await shot('12-goalmouth');
    if (process.env.SHOTS_DETAIL === 'crowd') {
      // Inspect a home section through an attack and an actual simulated finish.
      const stand = async (name, phase) => {
        const result = await page.evaluate(phase => {
          const game = window.__game;
          const w = game.world;
          window.view = { eye: [-24, 4, -29], target: [-24, 4.6, -46] };
          if (phase === 'attack') w.placeBall(47, -2.3);
          if (phase === 'goal') {
            w.placeBall(51.86, -2.3);
            Object.assign(w.ball, { z: .92, vx: 26, vz: 2 });
          }
          game.advance(phase === 'goal' ? 9 : 0, { draw: 1 });
          const fans = window.capture.scene.getObjectByName('Supporters');
          return { fans: fans.geometry.instanceCount, energy: fans.material.uniforms.noise.value.x, goals: w.goals };
        }, phase);
        console.log(phase, result);
        await shot(name);
        return result;
      };
      const rest = await stand('13-supporters', 'rest');
      const attack = await stand('14-attack', 'attack');
      const goal = await stand('15-goal', 'goal');
      if (rest.fans < 10000 || !(rest.energy < attack.energy && attack.energy < goal.energy && goal.goals === 1))
        throw Error('supporter response missing');
    }
    if (process.env.SHOTS_DETAIL === 'boards') {
      await page.evaluate(() => {
        window.view = { eye: [0, 2.4, -24], target: [0, 1.7, -38] };
        window.__game.advance(0, { draw: 1 });
      });
      await shot('13-ribbon');
      await page.evaluate(() => window.__game.advance(162, { draw: 1 }));
      await shot('14-ribbon-later');
    }
    if (process.env.SHOTS_DETAIL === 'net') {
      const depths = [];
      for (const [frame, advance] of [0, 8, 5, 12, 28, 52].entries()) {
        const shift = await page.evaluate(n => {
          window.view = { eye: [47.5, 2.9, 7.5], target: [53.5, 1.25, 0] };
          const game = window.__game;
          if (!n) {
            game.world.placeBall(51.86, -2.3);
            Object.assign(game.world.ball, { z: .92, vx: 26, vz: 2 });
          }
          game.advance(n, { draw: 1 });
          const net = window.capture.scene.getObjectsByProperty('name', 'net').find(m => m.parent.position.x > 0);
          const p = net.geometry.attributes.position;
          let max = 0;
          for (let i=0; i<p.count; i++) max = Math.max(max,p.getX(i));
          return max - 2;
        }, advance);
        depths.push(shift);
        await shot((frame + 13) + '-net');
      }
      console.log('net displacement in m', depths);
      if (depths[0] !== 0 || Math.max(...depths) < .2 || Math.abs(depths.at(-1)) > .09) throw Error('net response');
    }
    if (process.env.SHOTS_DETAIL === 'players') {
      await page.goto(BASE + '/review.html');
      await page.waitForFunction(() => !!window.__review);
      for (const [name, frames, cols, cellW, cellH] of [
        ['13-lineup', [0, 1], 1, 1600, 620],
        ['14-faces', [2, 3, 4, 5, 6, 7], 6, 360, 440],
      ]) {
        const path = join(OUT, name + '.png');
        if (existsSync(path)) throw Error('already exists: ' + path);
        const url = await page.evaluate(async spec => {
          await window.__review.sheet({ action: 'lineup', speed: 0, camera: 'close', mode: 'body', ...spec });
          return window.__review.sheetDataUrl();
        }, { frames, cols, cellW, cellH });
        writeFileSync(path, Buffer.from(url.split(',')[1], 'base64'));
      }
    }
    if (errors.length) throw Error(errors.join('\n'));
  }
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
    // (the phone confirms its neutral by itself once held still: Ready is only pressed if it is still on show)
    if (await pad.evaluate(() => document.getElementById('calibrate').classList.contains('on'))) await pad.click('#setBtn');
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
  if (PART === 'rules') {
    const mctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 810 }, deviceScaleFactor: 2 });
    const mh = await mctx.newPage();
    mh.on('pageerror', (e) => console.log('[host] pageerror', e.message));
    const target = (name) => { const f = join(OUT, TAG ? name.replace(/\.png$/, `${TAG}.png`) : name); if (existsSync(f)) { console.log('exists, skipped:', name); return null; } return f; };
    const shot = async (name) => { const f = target(name); if (f) { await mh.screenshot({ path: f }); console.log('saved', name); } };
    const g = (fn, arg) => mh.evaluate(fn, arg);
    const draw = (n = 8) => g((k) => window.__game.advance(0, { draw: k }), n);
    const cropShot = async (name, px, py, w = 420, h = 260) => {
      const f = target(name);
      if (!f) return;
      const url = await g(() => { window.__game.advance(0, { draw: 1 }); return document.getElementById('scene').toDataURL('image/png'); });
      writeFileSync(f, Buffer.from(url.split(',')[1], 'base64'));
      const vp = mh.viewportSize();
      const x = Math.max(0, Math.min(vp.width - w, px - w / 2));
      const y = Math.max(0, Math.min(vp.height - h, py - h / 2));
      execFileSync('sips', ['-c', String(h * 2), String(w * 2), '--cropOffset', String(Math.round(y * 2)), String(Math.round(x * 2)), f], { stdio: 'ignore' });
      console.log('saved', name);
    };
    const playerScreen = async (i) => (await g(() => window.__game.screen())).players[i];
    const keys = keySet(mh);
    const fresh = async (seed) => {
      await mh.goto(`${BASE}/?seed=${seed}&kickoff=0&difficulty=easy`);
      await waitFor(() => mh.evaluate(() => !!window.__game?.match && window.__game.roomCode !== undefined), 20000, 'match page');
      await sleep(1500);
      await g(() => { window.__game.manual = true; });
      await g(() => window.__game.kickOff());
    };

    // 1. the pass-target mark: the scripted counter-attack's start (home 9 with the ball, his partner 10 ahead), waited for until the page drew it
    await fresh(1);
    await g(() => {
      const gm = window.__game;
      const m = gm.match;
      const A = m.controlled(0);
      m.world.placePlayer(A, 16, -10, 0);
      m.world.placeBall(16.4, -10);
      m.world.placePlayer(10, 27, 2.5, 0);
      m.control.refocus(m);
    });
    let marked = false;
    for (let i = 0; i < 40 && !marked; i++) {
      await g(() => window.__game.advance(3, { feed: true, draw: 1 }));
      marked = await g(() => window.__game.markers().some((k) => k.visible));
    }
    console.log('pass mark drawn:', marked, JSON.stringify(await g(() => window.__game.markers().filter((k) => k.visible))));
    await draw(6);
    await shot('01-pass-target-marker-before-a-pass.png');
    const mk = await g(() => window.__game.markers().find((k) => k.visible));
    if (mk) {
      const mkScreen = await playerScreen(mk.player);
      await cropShot('01b-pass-target-marker-closeup.png', mkScreen.x, mkScreen.y, 560, 330);
    }

    // 2. the stamina ring: a sprint (shift + D) until a good share of it is spent
    await keys.hold('KeyD', 'ShiftLeft');
    for (let i = 0; i < 400; i++) {
      await g(() => window.__game.advance(5, { feed: true }));
      const st = await g(() => { const gm = window.__game; return gm.match.world.players[gm.match.controlled(0)].stamina; });
      if (st < 0.55) break;
    }
    await draw(6);
    await shot('02-stamina-ring-after-a-sprint.png');
    const ctl = await g(() => window.__game.match.controlled(0));
    const cs = await playerScreen(ctl);
    await cropShot('02b-stamina-ring-closeup.png', cs.x, cs.y, 460, 280);
    await keys.release();

    // 3 to 5. a slide tackle from behind: an away player holds the ball in the home half, the human runs at him and slides (the Tackle button)
    await fresh(3);
    await g(() => {
      const gm = window.__game;
      const m = gm.match;
      const A = m.controlled(0);
      m.world.placePlayer(A, -26, 0, 0);
      m.world.placePlayer(16, -22, 0, 0);
      m.world.placeBall(-21.5, 0);
      m.control.refocus(m);
    });
    const want = { slide: false, knocked: false, foul: false };
    let pressed = false;
    for (let s = 0; s < 500 && !(want.slide && want.knocked && want.foul); s++) {
      const st = await g(() => {
        const gm = window.__game;
        const m = gm.match;
        const w = m.world;
        const A = m.controlled(0);
        const a = w.players[A];
        const b = w.players[16];
        return { A, ax: a.x, ay: a.y, bx: b.x, by: b.y, owner: w.ball.owner, sliding: a.slide.active, slideStep: a.slide.step, knockedBy: w.players.findIndex((p, i) => i !== A && p.knocked > 0.3 && p.knocked < 0.45), refs: m.refEvents.length, cap: document.getElementById('hudCaption').textContent };
      });
      const dx = st.bx - st.ax;
      const dy = st.by - st.ay;
      const near = Math.hypot(dx, dy) < 1.6 && s > 40;
      const held = [];
      if (!st.sliding) {
        if (dx > 0.3) held.push('KeyD'); else if (dx < -0.3) held.push('KeyA');
        if (dy > 0.3) held.push('KeyW'); else if (dy < -0.3) held.push('KeyS');
        if (Math.hypot(dx, dy) > 3) held.push('ShiftLeft');
      }
      if (near && !pressed && !st.sliding) { held.push('KeyK'); pressed = true; }
      await keys.hold(...held);
      await g(() => window.__game.advance(1, { feed: true }));
      if (st.sliding && st.slideStep >= 14 && !want.slide) { want.slide = true; await draw(4); await shot('03-slide-tackle.png'); const ps = await playerScreen(st.A); await cropShot('03b-slide-tackle-closeup.png', ps.x, ps.y - 10, 520, 300); }
      if (st.knockedBy >= 0 && !want.knocked) { want.knocked = true; await draw(4); await shot('04-player-knocked-down.png'); const ps = await playerScreen(st.knockedBy); await cropShot('04b-player-knocked-down-closeup.png', ps.x, ps.y - 10, 520, 300); }
      if (st.cap && /Foul|card|Advantage/.test(st.cap) && !want.foul) { want.foul = true; await draw(4); await shot('05-foul-caption.png'); }
    }
    await keys.release();
    console.log('slide scene:', JSON.stringify(want), 'caption now:', await g(() => document.getElementById('hudCaption').textContent));

    // 4 and 5 again, from a computer match: run (no drawing, no solvers) until a slide brings a man down, then switch the solvers on and
    // shoot the slider, the man on the ground and the foul caption (the ground time is 0.7 s: the pictures are taken a quarter second in)
    for (const seed of [4, 5, 6, 7, 8, 9, 10, 11, 12]) {
      if (want.knocked && want.foul) break;
      await fresh(seed);
      const hit = await g(() => {
        const gm = window.__game;
        for (let n = 0; n < 30000; n++) {
          gm.advance(1, { feed: false });
          const w = gm.match.world;
          const v = w.players.findIndex((p) => p.knocked > 0.65);
          if (v >= 0) {
            const t = w.players.findIndex((p, i) => i !== v && p.slide.active);
            if (t >= 0) return { victim: v, tackler: t, step: gm.match.steps };
          }
        }
        return null;
      });
      console.log('seed', seed, 'a man brought down by a slide:', JSON.stringify(hit));
      if (!hit) continue;
      for (let k = 0; k < 40; k++) {
        await g(() => window.__game.advance(1, { feed: true }));
        const st = await g((h) => ({ cap: document.getElementById('hudCaption').textContent, kn: window.__game.match.world.players[h.victim].knocked, sl: window.__game.match.world.players[h.tackler].slide.step }), hit);
        if (!want.foul && /Foul|card|Advantage/.test(st.cap)) {
          want.foul = true;
          // (one frame only: the caption lasts about two seconds of real time and a frame takes about one in this browser)
          await draw(1);
          await shot('05-foul-caption.png');
          const cap = await mh.locator('#hud').boundingBox();
          console.log('caption box', JSON.stringify(cap), 'text', st.cap);
        }
        if (k >= 16 && !want.knocked && st.kn > 0.1) {
          want.knocked = true;
          await draw(3);
          await shot('04-player-knocked-down.png');
          const vs = await playerScreen(hit.victim);
          await cropShot('04b-player-knocked-down-closeup.png', vs.x, vs.y - 10, 520, 300);
          const ts = await playerScreen(hit.tackler);
          await cropShot('03c-slide-tackle-into-a-man-closeup.png', ts.x, ts.y - 10, 520, 300);
        }
        if (want.knocked && want.foul) break;
      }
    }
    console.log('foul scene:', JSON.stringify(want));

    // 6. a throw-in: a computer match run (no drawing) until a throw-in is set, then step with the solvers until the taker holds the ball, then until he throws
    await fresh(2);
    const found = await g(() => {
      const gm = window.__game;
      for (let n = 0; n < 40000; n++) {
        gm.advance(1, { feed: false });
        const sp = gm.match.setPiece;
        if (sp && sp.kind === 'throwIn' && sp.startStep >= gm.match.steps - 2) return { step: gm.match.steps, taker: sp.taker };
      }
      return null;
    });
    console.log('throw-in set up:', JSON.stringify(found));
    if (found) {
      const ready = await g(() => {
        const gm = window.__game;
        for (let n = 0; n < 1500; n++) {
          gm.advance(1, { feed: true });
          const sp = gm.match.setPiece;
          if (sp && sp.readyStep >= 0 && gm.match.steps - sp.readyStep >= 40) return { step: gm.match.steps, taker: sp.taker };
          if (!sp) return null;
        }
        return null;
      });
      console.log('throw-in ready:', JSON.stringify(ready));
      if (ready) {
        await draw(4);
        await shot('06-throw-in-held-behind-the-head.png');
        const ts = await playerScreen(ready.taker);
        await cropShot('06b-throw-in-held-closeup.png', ts.x, ts.y - 30, 440, 300);
        const thrown = await g(() => {
          const gm = window.__game;
          for (let n = 0; n < 700; n++) {
            gm.advance(1, { feed: true });
            const w = gm.match.world;
            const t = w.players[gm.match.setPiece?.taker ?? -1];
            if (t && t.kick.active && t.kick.throw && t.kick.stepsLeft <= 3) return true;
            if (!gm.match.setPiece) return false;
          }
          return false;
        });
        console.log('throw under way:', thrown);
        if (thrown) {
          await draw(3);
          await shot('07-throw-in-the-throw.png');
          const ts2 = await playerScreen(ready.taker);
          await cropShot('07b-throw-in-the-throw-closeup.png', ts2.x, ts2.y - 30, 440, 300);
        }
      }
    }
  }
  console.log('SHOTS DONE');
} catch (e) {
  console.log('SHOTS FAILED', e.message);
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } catch {}
  server.kill('SIGTERM');
}
