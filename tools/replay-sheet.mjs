// Headless pictures of the goal moment: the celebration, every shot of the replay, the wipes and the return to play.
// Usage: node tools/replay-sheet.mjs <output folder> [cases] [levels]
//   cases   comma list of: left, right, wide, long (default all). Each is a real goal of a fixed match: seeds are played (no drawing)
//           until one fits, so it keeps working when the simulation changes. `long` is set up: a man is put 24 m out with the ball and
//           a held Shoot key scores (several spots are tried).
//           `flow` takes no pictures: it plays the goal moment through and checks the rules of it (skipping, pausing, a goal as the half or the
//           match ends, the match being the same as one that never stopped). It prints PASS or FAIL lines and fails the run on a FAIL.
//   levels  comma list of: low, medium, high, ultra (default high,ultra)
// The page runs its own frame loop, the one a visitor gets, on a clock this tool turns by hand (performance.now and requestAnimationFrame are
// replaced before the page loads), so a slow browser shows exactly what a fast one would. Frames nobody looks at are not drawn.
// Every picture is 1600 x 900. For each goal and level there is one sheet (sheet-*.png) and the full frames beside it.
// It needs its own port: SHOTS_PORT (default 5233).
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { readdirSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const PROJECT = join(import.meta.dirname, '..');
const OUT = process.argv[2];
if (!OUT) {
  console.error('usage: node tools/replay-sheet.mjs <output folder> [left,right,wide,long] [high,ultra]');
  process.exit(2);
}
const CASES = (process.argv[3] ?? 'left,right,wide,long').split(',');
const LEVELS = (process.argv[4] ?? 'high,ultra').split(',');
const PORT = Number(process.env.SHOTS_PORT || 5233);
const require = createRequire(join(PROJECT, 'package.json'));
const { chromium } = require('playwright-core');
mkdirSync(OUT, { recursive: true });

function findChromium() {
  const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  const names = readdirSync(cache).filter((n) => n.startsWith('chromium_headless_shell-')).sort().reverse();
  for (const n of names) for (const sub of readdirSync(join(cache, n))) for (const bin of ['chrome-headless-shell', 'headless_shell']) {
    const p = join(cache, n, sub, bin);
    if (existsSync(p)) return p;
  }
  throw new Error('no chromium');
}

/** Runs in the page before anything else: a clock turned by hand, and a switch that leaves out the drawing. */
function handClock() {
  let now = 1000;
  let due = [];
  performance.now = () => now;
  window.requestAnimationFrame = (f) => due.push(f);
  window.pump = (ms, draw) => {
    now += ms;
    window.drawing = draw;
    const run = due;
    due = [];
    for (const f of run) f(now);
  };
  window.__THREE_DEVTOOLS__ = new EventTarget();
  window.__THREE_DEVTOOLS__.addEventListener('observe', ({ detail }) => {
    if (!detail.isWebGLRenderer) return;
    const render = detail.render.bind(detail);
    detail.render = (scene, camera) => {
      if (window.drawing) render(scene, camera);
      else scene.updateMatrixWorld();
    };
  });
}

/** Plays seeds without drawing until a goal fits the case. Returns the seed and the step of the goal. */
function findGoal(kind) {
  const g = window.__game;
  for (let seed = 1; seed < 400; seed++) {
    g.restart(seed);
    while (!g.match.finished) {
      g.advance(1, { feed: false });
      const m = g.match;
      if (m.lastEvents.goal < 0) continue;
      const k = m.world.lastKick;
      const side = m.world.ball.inNet;
      const d = Math.hypot(52.5 - side * k.x, k.y);
      const ok = kind === 'left' ? side === -1 && d < 13 : kind === 'right' ? side === 1 && d < 11 && Math.abs(k.y) < 4 : kind === 'wide' ? side === 1 && Math.abs(k.y) > 8 : false;
      if (ok) return { seed, step: m.steps, d: +d.toFixed(1), y: +k.y.toFixed(1), side, kick: k.kind };
    }
  }
  return null;
}

const server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: PROJECT, stdio: 'ignore', detached: true });
let browser;
try {
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (await fetch(`https://localhost:${PORT}`).then(() => true, (e) => /certificate|self.signed/i.test(String(e.cause ?? e)))) break;
  }
  browser = await chromium.launch({ executablePath: findChromium(), headless: true, args: (process.env.SHOTS_GPU ?? '--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist').split(' ') });
  for (const level of LEVELS) {
    for (const kind of CASES) {
      const page = await browser.newPage({ ignoreHTTPSErrors: true, viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
      page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
      page.on('console', (m) => m.type() === 'error' && /WebGL|SHADER|THREE/i.test(m.text()) && console.log('CONSOLE', m.text().slice(0, 1500)));
      await page.addInitScript(handClock);
      await page.goto(`https://localhost:${PORT}/?kickoff=0&half=3&difficulty=normal&gfx=${level}`);
      await page.waitForFunction(() => !!window.__game?.match);
      // (the pairing broker is not what these pictures are about, and it is not always there)
      await page.addStyleTag({ content: '#banner { display: none !important }' });
      if (kind === 'flow') {
        await flow(page);
        await page.close();
        continue;
      }
      const goal = kind === 'long' ? await longShot(page) : await page.evaluate(findGoal, kind);
      console.log(level, kind, JSON.stringify(goal));
      if (!goal) continue;
      if (kind !== 'long') {
        await page.evaluate(({ seed, step }) => {
          const g = window.__game;
          g.restart(seed);
          g.advance(Math.max(1, step - 460), { feed: false });
          g.manual = false;
        }, goal);
      }
      await sheet(page, `${kind}-${level}`);
      await page.close();
    }
  }
  console.log('REPLAY SHEETS DONE');
} catch (e) {
  console.log('REPLAY SHEETS FAILED', e.stack);
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } catch {}
  try { process.kill(-server.pid, 'SIGTERM'); } catch {}
}

/** A man 24 m out with the ball, and a held Shoot key: the spots are tried in turn until one goes in. Leaves the page just before the shot. */
async function longShot(page) {
  for (const [x, y, hold] of [[28, 6, 40], [29, -7, 38], [30, 3, 34], [27, -3, 42], [31, 9, 36], [30, -10, 40], [29, 0, 30], [33, 5, 30], [33, -8, 34], [32, 1, 26]]) {
    for (const seed of [3, 4, 5]) {
      const set = async () => {
        await page.evaluate(({ x, y, seed }) => {
          const g = window.__game;
          g.restart(seed);
          g.advance(1);
          const m = g.match;
          const a = m.controlled(0);
          m.world.placePlayer(a, x, y, Math.atan2(-y, 52.5 - x));
          m.world.placeBall(x + 0.4, y);
          m.control.refocus(m);
        }, { x, y, seed });
      };
      const run = async (live) => {
        await page.keyboard.down('KeyD');
        const step = (n) => page.evaluate(({ n, live }) => { for (let i = 0; i < n; i++) live ? window.pump(1000 / 60 + 1e-6, false) : window.__game.advance(1, { feed: false }); return window.__game.match.lastEvents.goal; }, { n, live });
        await step(40);
        await page.keyboard.down('KeyK');
        await step(hold);
        await page.keyboard.up('KeyK');
        let in_ = false;
        for (let i = 0; i < (live ? 20 : 130) && !in_; i++) in_ = (await step(1)) >= 0;
        await page.keyboard.up('KeyD');
        return in_;
      };
      await set();
      if (!(await run(false))) continue;
      const k = await page.evaluate(() => ({ ...window.__game.match.world.lastKick }));
      await set();
      await page.evaluate(() => { window.__game.manual = false; });
      await run(true);
      return { seed, x: +k.x.toFixed(1), y: +k.y.toFixed(1), hold };
    }
  }
  return null;
}

/** Runs the page's own loop from before the goal to after the kick-off, and takes the pictures on the way. */
async function sheet(page, name) {
  const shots = [];
  const tick = (ms = 1000 / 60 + 1e-6, draw = false) => page.evaluate(([ms, draw]) => { window.pump(ms, draw); return { ...window.__game.replay(), state: window.__game.match.state }; }, [ms, draw]);
  const take = async (label) => {
    await tick(0, true);
    const path = join(OUT, `${name}-${String(shots.length + 1).padStart(2, '0')}-${label}.png`);
    await page.screenshot({ path });
    shots.push({ path, label });
  };
  let s;
  for (let i = 0; i < 900; i++) if ((s = await tick()).phase !== 'idle') break;
  if (s.phase === 'idle') return console.log(name, 'no goal seen');
  const marks = { goal: [0.3], celebrate: [0.15, 1.1, 1.9], wipeIn: false, back: [0.12, 0.6] };
  let last = '';
  let done = 0;
  const t0 = Date.now();
  let seconds = 0;
  for (let i = 0; i < 1500; i++) {
    s = await tick();
    seconds += 1 / 60;
    const at = s.phase === 'replay' ? `shot${s.shot.index}` : s.phase;
    if (at !== last) {
      if (s.phase === 'replay' && s.shot.index === 0) console.log(name, 'cut:', s.shots.map((x) => `${x.kind} ${x.duration.toFixed(2)}s cost ${x.cost.toFixed(2)}`).join(', '), '| total', s.length.toFixed(2), 's | memory', (s.bytes / 1e6).toFixed(1), 'MB | starts', seconds.toFixed(2), 's after the goal');
      last = at;
      done = 0;
    }
    const u = s.phase === 'replay' ? s.shot.u : s.t;
    // (a goalmouth shot: the third picture is the net at its fullest)
    const list = s.phase === 'replay' ? [0.2, 0.45, s.hit > 0 ? s.hit / s.shot.duration : 0.64, 0.9].map((k) => k * s.shot.duration) : (marks[s.phase] ?? []);
    if (!marks.wipeIn && s.phase === 'celebrate' && s.wipe > -0.6) {
      marks.wipeIn = true;
      await take('wipe-in');
    } else if (done < list.length && u >= list[done]) {
      done++;
      await take(s.phase === 'replay' ? `${s.shot.kind}-${done}` : s.phase);
    }
    if (s.phase === 'idle' && last === 'idle') break;
  }
  for (let i = 0; i < 20; i++) await tick();
  await take('play');
  console.log(name, shots.length, 'pictures in', ((Date.now() - t0) / 1000).toFixed(0), 's; the whole moment lasts', seconds.toFixed(2), 's');
  const board = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const cells = shots.map((x) => `<figure><img src="data:image/png;base64,${readFileSync(x.path).toString('base64')}"><figcaption>${x.label}</figcaption></figure>`).join('');
  await board.setContent(`<style>body{margin:0;background:#111;color:#ddd;font:13px sans-serif;display:grid;grid-template-columns:repeat(4,1fr);gap:4px}figure{margin:0}img{width:100%;display:block}</style>${cells}`);
  await board.screenshot({ path: join(OUT, `sheet-${name}.png`), fullPage: true });
  await board.close();
}

/** The rules of the goal moment, on the page's own loop. */
async function flow(page) {
  const check = (name, ok, extra = '') => {
    console.log(ok ? 'PASS' : 'FAIL', name, extra);
    if (!ok) process.exitCode = 1;
  };
  const goal = await page.evaluate(findGoal, 'left');
  const state = () => page.evaluate(() => {
    const g = window.__game, m = g.match, c = m.controlled(0), p = m.world.players[c];
    return { ...g.replay(), state: m.state, steps: m.steps, half: m.half, finished: m.finished, paused: g.paused, minute: m.matchSeconds, power: p ? Math.max(p.hold.pass, p.hold.shoot) : 0, kick: !!p?.kick.active,
      caption: document.getElementById('hudCaption').textContent, card: document.getElementById('result').classList.contains('on'), hud: getComputedStyle(document.getElementById('hud')).visibility, menu: !!document.getElementById('pauseMenu') };
  });
  const run = async (n = 1) => {
    await page.evaluate((n) => { for (let i = 0; i < n; i++) window.pump(1000 / 60 + 1e-6, false); }, n);
    return state();
  };
  /** A fresh run of the same goal, `before` steps ahead of it. */
  const start = async (before = 60) => {
    await page.evaluate(({ seed, step, before }) => {
      const g = window.__game;
      g.restart(seed);
      g.advance(step - before, { feed: false });
      g.manual = false;
    }, { ...goal, before });
  };
  const until = async (f, max = 1500) => {
    let s = await state();
    for (let i = 0; i < max && !f(s); i++) s = await run();
    return s;
  };

  // straight through, and the same match afterwards as one that never stopped
  await start();
  let s = await until((x) => x.phase === 'goal');
  const steps0 = s.steps;
  s = await until((x) => x.phase === 'replay');
  check('the replay starts behind a shut wipe, at the kick-off line-up', s.wipe === 0 && s.state === 'play' && s.hud === 'hidden', `wipe ${s.wipe} after ${s.steps - steps0} steps`);
  const held = s.steps;
  const clock = s.minute;
  s = await run(200);
  check('the match and its clock stand still during the replay', s.phase === 'replay' && s.steps === held && s.minute === clock);
  s = await until((x) => x.phase === 'back');
  check('it ends behind a shut wipe too', s.wipe === 0 && s.steps - held <= 1, `steps on: ${s.steps - held}`);
  s = await until((x) => x.phase === 'idle');
  s = await run(120);
  const same = await page.evaluate(({ seed }) => {
    const g = window.__game;
    const a = JSON.stringify(g.sim);
    const n = g.match.steps;
    g.restart(seed);
    g.advance(n, { feed: false });
    return { same: a === JSON.stringify(g.sim), n };
  }, goal);
  check('two seconds later it is the very match that never stopped', same.same, `step ${same.n}`);

  // skipping
  await start();
  await page.keyboard.down('KeyK');
  await until((x) => x.phase === 'replay');
  s = await run(60);
  check('a button held since before the goal does not skip', s.phase === 'replay');
  await page.keyboard.up('KeyK');
  await run(3);
  await page.keyboard.down('KeyK');
  s = await run(1);
  check('a fresh press skips at once', s.phase === 'back' && s.wipe === 0);
  s = await run(40);
  check('and does not become a kick while it is still held', s.power === 0 && !s.kick);
  await page.keyboard.up('KeyK');
  s = await run(30);
  check('nor when it is let go', s.power === 0 && !s.kick);
  await start();
  await until((x) => x.phase === 'celebrate');
  await run(8);
  const t = (await state()).steps;
  await page.keyboard.press('Space');
  s = await until((x) => x.phase === 'back', 10);
  check('Space during the celebration goes to the kick-off, with no replay', s.phase === 'back' && s.state === 'play', `${s.steps - t} steps run through`);
  await start();
  await until((x) => x.phase === 'replay');
  await page.keyboard.press('Enter');
  s = await run(1);
  check('Enter skips the replay', s.phase === 'back');

  // pausing
  await start();
  await until((x) => x.phase === 'replay');
  await run(50);
  await page.keyboard.press('Escape');
  const a = await run(1);
  await page.keyboard.press('Enter'); // chooses in the pause menu, does not skip
  const b = await run(120);
  check('Escape pauses the replay where it is, with the menu', a.paused && a.menu && b.phase === 'replay' && Math.abs(a.t - b.t) < 1e-9);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  s = await run(30);
  check('and it goes on from there', !s.paused && s.phase === 'replay' && s.t > b.t);

  // the half, and the match, ending around a goal
  for (const [name, half, at] of [['half time in the celebration', 1, 40], ['half time on the step of the goal', 1, 0], ['full time in the celebration', 2, 40], ['full time on the step of the goal', 2, 0]]) {
    await start(30);
    if (at > 0) await until((x) => x.phase !== 'idle');
    else await page.evaluate((step) => { while (window.__game.match.steps < step - 1) window.pump(1000 / 60 + 1e-6, false); }, goal.step);
    if (at > 0) await run(at);
    await page.evaluate((half) => { const m = window.__game.match; m.half = half; m.stepInHalf = 1e8; }, half);
    s = await until((x) => x.phase === 'replay', 10);
    const during = await run(30);
    check(`${name}: the replay still shows`, during.phase === 'replay' && during.wipe !== 0 && !during.card && !/time/i.test(during.caption), `${during.shots.map((x) => x.kind).join(', ')} ${during.length.toFixed(1)} s`);
    s = await until((x) => x.phase === 'idle');
    if (half === 1) check(`${name}: then the break`, s.half === 2 && /Half time/.test(s.caption) && !s.finished, s.caption);
    else check(`${name}: then the result`, s.finished && s.card);
  }
}
