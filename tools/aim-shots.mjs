// Headless pictures of penalties and free kicks near goal: the low camera, the aim mark, the strike and the way back, at both ends.
// Usage: node tools/aim-shots.mjs <output folder> [cases] [levels]
//   cases   comma list of: pen-right, pen-left, free-right, free-left, keys, keeper, two (default all). "right" and "left" are the ends of the pitch; the left end
//           is the same team after half-time. `keys` aims with the keyboard, `keeper` is a person in goal against the computer, `two` two people.
//   levels  comma list of: low, medium, high, ultra (default high)
// The page runs its own loop on a clock this tool turns by hand (as tools/replay-sheet.mjs does). A phone's tilt is put into the match's inputs.
// It also checks, at both ends, that tilting right moves the mark right on the screen, and prints PASS or FAIL. Port: SHOTS_PORT (default 5243).
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { readdirSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const PROJECT = join(import.meta.dirname, '..');
const OUT = process.argv[2];
if (!OUT) {
  console.error('usage: node tools/aim-shots.mjs <output folder> [cases] [levels]');
  process.exit(2);
}
const CASES = (process.argv[3] ?? 'pen-right,pen-left,free-right,free-left,keys,keeper,two').split(',');
const LEVELS = (process.argv[4] ?? 'high').split(',');
const PORT = Number(process.env.SHOTS_PORT || 5243);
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

/** In the page: a match just before a penalty or a free kick, with a hand on the inputs (`window.hand`: x, y, twist in degrees, shoot). */
async function setUp({ kind, half, taking, seats, tilt, seed }) {
  const g = window.__game;
  g.restart(seed);
  const m = g.match;
  if (seats === 2) {
    m.control = new (await import('/src/sim/human.ts')).HumanControl([{ team: 0 }, { team: 1 }], seed);
    m.control.refocus(m);
  }
  window.hand = [{ x: 0, y: 0, twist: 0, shoot: false }, { x: 0, y: 0, twist: 0, shoot: false }];
  const step = m.step.bind(m);
  m.step = (a, humans) => step(a, (seats === 2 ? [0, 1] : [0]).map((h) => {
    const t = window.hand[h];
    const base = humans[h] ?? { x: 0, y: 0, pass: false, shoot: false, through: false, long: false, sprint: 0, close: 0 };
    return tilt ? { ...base, shoot: t.shoot, aim: { x: t.x, y: t.y, twist: t.twist } } : base;
  }));
  g.advance(60, { feed: true });
  if (half === 2) {
    m.stepInHalf = 1e8;
    g.advance(30, { feed: true });
  }
  g.advance(200, { feed: true });
  const dir = m.attackDir[taking];
  if (kind === 'penalty') m.awardPenalty(taking);
  else m.awardFreeKick(taking, dir * 32, 7);
  g.manual = false;
  return { dir, taker: m.setPiece.taker, kind: m.setPiece.kind };
}

const server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: PROJECT, stdio: 'ignore', detached: true });
let browser;
try {
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (await fetch(`https://localhost:${PORT}`).then(() => true, (e) => /certificate|self.signed/i.test(String(e.cause ?? e)))) break;
  }
  browser = await chromium.launch({ executablePath: findChromium(), headless: true, args: ['--mute-audio', ...(process.env.SHOTS_GPU ?? '--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist').split(' ')] });
  for (const level of LEVELS) for (const name of CASES) {
    const page = await browser.newPage({ ignoreHTTPSErrors: true, viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
    page.setDefaultTimeout(90000);
    page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
    page.on('console', (m) => m.type() === 'error' && /WebGL|SHADER|THREE/i.test(m.text()) && console.log('CONSOLE', m.text().slice(0, 900)));
    await page.addInitScript(handClock);
    await page.goto(`https://localhost:${PORT}/?kickoff=0&half=3&difficulty=normal&gfx=${level}`, { timeout: 90000 });
    await page.waitForFunction(() => !!window.__game?.match);
    await page.addStyleTag({ content: '#banner { display: none !important }' });
    await scene(page, name, level);
    await page.close();
  }
  console.log('AIM SHOTS DONE');
} catch (e) {
  console.log('AIM SHOTS FAILED', e.stack);
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } catch {}
  try { process.kill(-server.pid, 'SIGTERM'); } catch {}
}

async function scene(page, name, level) {
  const free = name.startsWith('free') || name === 'keys';
  const o = { kind: free ? 'freeKick' : 'penalty', half: name.endsWith('left') ? 2 : 1, taking: name === 'keeper' ? 1 : 0, seats: name === 'two' ? 2 : 1, tilt: name !== 'keys', seed: 3 };
  console.log(level, name, JSON.stringify(await page.evaluate(setUp, o)));
  const shots = [];
  const state = () => page.evaluate(() => {
    const g = window.__game, m = g.match, sp = m.setPiece, t = sp ? m.world.players[sp.taker] : null;
    return { ...g.setPiece(), ready: !!sp && sp.goStep >= 0, on: !!sp, striking: !!t?.kick.active, aim: m.aim ? { l: m.aim.lateral, z: m.aim.z } : null, s: g.screen(), save: m.world.lastSave.step >= m.world.steps - 1 };
  });
  const run = async (n, until) => {
    let s;
    for (let i = 0; i < n; i++) {
      await page.evaluate(() => window.pump(1000 / 60 + 1e-6, false));
      if (i % 2 === 0 || until) s = await state();
      if (!s.s.ball.onScreen) console.log('FAIL', name, 'the ball left the picture');
      if (until && until(s)) return s;
    }
    return state();
  };
  const take = async (label) => {
    await page.evaluate(() => window.pump(0, true));
    const path = join(OUT, `${name}-${level}-${String(shots.length + 1).padStart(2, '0')}-${label}.png`);
    await page.screenshot({ path });
    shots.push({ path, label });
  };
  const hand = (v, h = 0) => page.evaluate(({ v, h }) => Object.assign(window.hand[h], v), { v, h });
  await run(34);
  await take('going-down');
  await run(1500, (x) => x.ready);
  if (name === 'keeper') {
    await take('reading');
    await run(400, (x) => x.striking || !x.on);
    await hand({ x: 18, y: 4 });
    await take('struck');
    await run(16);
    await take('dive');
    await run(22);
    await take('after');
  } else if (name === 'keys') {
    await take('middle');
    await page.keyboard.down('ArrowRight');
    await page.keyboard.down('ArrowUp');
    await run(34);
    await page.keyboard.up('ArrowUp');
    await page.keyboard.up('ArrowRight');
    await run(8);
    await page.keyboard.down('KeyK');
    await run(22);
    await take('keys-power');
    await page.keyboard.up('KeyK');
    await run(26);
    await take('flying');
  } else {
    await run(10);
    const mid = await state();
    await take('middle');
    await hand({ x: 15, y: 9 });
    await run(40);
    const right = await state();
    await take('tilt-right-up');
    await hand({ x: -19, y: -6 });
    await run(40);
    const left = await state();
    await take('tilt-left-down');
    if (name !== 'two') console.log(right.mark.x > mid.mark.x + 60 && left.mark.x < mid.mark.x - 60 && right.mark.y < mid.mark.y && left.mark.y > mid.mark.y ? 'PASS' : 'FAIL', name, `right and forward is right and up on the screen: ${left.mark.x.toFixed(0)} < ${mid.mark.x.toFixed(0)} < ${right.mark.x.toFixed(0)}`);
    await hand(free ? { x: 11, y: 12, shoot: true } : { x: -14, y: 8, shoot: true });
    await run(26);
    await hand({ twist: free ? 420 : 0 });
    await run(3);
    await take(name === 'two' ? 'secret' : 'power');
    await hand({ shoot: false });
    await run(1);
    await hand({ twist: 0 });
    if (name === 'two') await hand({ x: 20, y: 6 }, 1);
    await run(9);
    await take('strike');
    await run(free ? 24 : 14);
    await take('flying');
    await run(24);
    await take('saved-or-not');
    await run(40);
    await take('coming-back');
    const s = await run(60);
    console.log(s.weight === 0 ? 'PASS' : 'FAIL', name, 'the match camera is back');
  }
  const board = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const cells = shots.map((x) => `<figure><img src="data:image/png;base64,${readFileSync(x.path).toString('base64')}"><figcaption>${x.label}</figcaption></figure>`).join('');
  await board.setContent(`<style>body{margin:0;background:#111;color:#ddd;font:13px sans-serif;display:grid;grid-template-columns:repeat(3,1fr);gap:4px}figure{margin:0}img{width:100%;display:block}</style>${cells}`);
  await board.screenshot({ path: join(OUT, `sheet-${name}-${level}.png`), fullPage: true });
  await board.close();
}
