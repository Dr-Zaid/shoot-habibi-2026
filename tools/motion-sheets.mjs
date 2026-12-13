// Headless frame sheets of the movement review page.
// Usage: node tools/motion-sheets.mjs <output folder> [prefix] [actions] [cameras]
//   actions: a comma list (e.g. walk,jog,sprint); all actions when left out.
//   cameras: a comma list (side, side34, match) to draw only those; every camera of each action when left out.
// Starts its own dev server on port 5193 (the same port as tools/shots.mjs: never run both at once), opens /review.html,
// and for each action and camera saves one PNG named <prefix>-<action>-<camera>.png.
// Gait actions (walk, jog, sprint) get 12 frames over one stride of a settled gait, starting at a left landing, in the
// pure side view, the three-quarter view (both legs visible: left blue, right red) and the match camera.
// Step 6 actions (celebrateRun, celebrateJump, standLook) get 16 frames over the whole of the celebration or the point.
// Transitions (start, stop, circle, turn180, stand), the dribble (12 frames over one stride, one push in it) and the kicks (pass, shot: from the last stride before the release,
// through contact, to the follow-through and landing) get frames spread over the whole change (`span: n`).
// Step 7: turnaround (the body at rest, 8 views round it, close camera) and lineup (six looks side by side: front, back,
// heads). Every sheet draws the body; set SHEET_MODE=stick for the old stick figure.
// Milestone 4 drawing: slide, slideJog, knockedDown, throwIn (16 frames over the whole of each).
// The realistic player (src/render/human/): SHEET_BODIES=both (the default: he and the first body side by side), human, old.
// `faces` draws close-ups of his head (cameras faceFront, face34, faceSide).
// Frames are asked for by number (window.__review.sheet), never taken by waiting on the clock.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { readdirSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const PROJECT = join(import.meta.dirname, '..');
const OUT = process.argv[2];
const PREFIX = process.argv[3] || 'sheet';
const ONLY = process.argv[4] ? process.argv[4].split(',').map((s) => s.trim()).filter(Boolean) : null;
const CAMS = process.argv[5] ? process.argv[5].split(',').map((s) => s.trim()).filter(Boolean) : null;
if (!OUT) { console.error('usage: node tools/motion-sheets.mjs <output folder> [prefix] [actions]'); process.exit(2); }
const PORT = Number(process.env.SHOTS_PORT || 5193); // another agent can take its own port: SHOTS_PORT=5293
const BASE = `https://localhost:${PORT}`;
const require = createRequire(join(PROJECT, 'package.json'));
const { chromium } = require('playwright-core');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * What to draw. Later steps add rows here. `stride: n` asks the page for n frames over one settled stride;
 * `span: n` asks for n frames spread over the whole of a transition.
 */
const MODE = process.env.SHEET_MODE === 'stick' ? 'stick' : 'body';
const BODIES = process.env.SHEET_BODIES || 'both';
const JOBS = [
  ...['chip', 'finesse', 'outside'].map(action => ({ action, speed: 4.5, span: 16, cols: 8, cameras: ['side34', 'match'] })),
  ...Object.entries({ official: 4, flag: 0, quick: 6, longStride: 6, receive: 1, loss: 2, tired: 4, away: 0, tiredStop: 4, idle: 0 }).map(([action, speed]) => ({
    action, speed, frames: Array.from({ length: 12 }, (_, i) => i * (action === 'away' || action === 'idle' ? 18 : action === 'tiredStop' ? 12 : 5)), cols: 6,
    cameras: action === 'official' || action === 'flag' ? ['side34'] : ['side34', 'match'],
  })),
  { action: 'turnaround', speed: 0, frames: [0, 45, 90, 135, 180, 225, 270, 315], cols: 4, cameras: ['close'] },
  { action: 'rest', name: 'faces', speed: 0, frames: [0], cols: 1, cameras: ['faceFront', 'face34', 'faceSide'], cellW: 1000, cellH: 1120 },
  { action: 'lineup', speed: 0, frames: [0, 1], cols: 1, cameras: ['close'], cellW: 1600, cellH: 620 },
  { action: 'lineup', tag: 'Faces', speed: 0, frames: [2, 3, 4, 5, 6, 7], cols: 6, cameras: ['close'], cellW: 360, cellH: 440 },
  { action: 'rest', speed: 0, frames: [0, 1, 2, 3, 4, 5, 6, 7], cols: 4, cameras: ['side', 'match'] },
  { action: 'walk', speed: 1.4, stride: 12, cols: 6, cameras: ['side', 'side34', 'match'] },
  { action: 'jog', speed: 4.5, stride: 12, cols: 6, cameras: ['side', 'side34', 'match'] },
  { action: 'sprint', speed: 8.5, stride: 12, cols: 6, cameras: ['side', 'side34', 'match'] },
  { action: 'start', speed: 8.5, span: 16, cols: 8, cameras: ['side', 'side34', 'match'] },
  { action: 'stop', speed: 8.5, span: 16, cols: 8, cameras: ['side', 'side34', 'match'] },
  { action: 'circle', speed: 4.5, span: 12, cols: 6, cameras: ['side34', 'match'] },
  { action: 'turn180', speed: 8.5, span: 16, cols: 8, cameras: ['side34', 'match'] },
  { action: 'stand', speed: 0, span: 8, cols: 4, cameras: ['side34', 'match'] },
  { action: 'celebrateRun', speed: 6, span: 16, cols: 8, cameras: ['side34', 'match'] },
  { action: 'celebrateJump', speed: 0, span: 16, cols: 8, cameras: ['side', 'side34', 'match'] },
  { action: 'standLook', speed: 0, span: 16, cols: 8, cameras: ['side34', 'match'] },
  { action: 'dribble', speed: 4.5, span: 12, cols: 6, cameras: ['side34', 'match'] },
  { action: 'dribbleSprint', speed: 8.5, span: 12, cols: 6, cameras: ['side34', 'match'] },
  { action: 'pass', speed: 4.5, span: 16, cols: 8, cameras: ['side', 'side34', 'match'] },
  { action: 'shot', speed: 4.5, span: 16, cols: 8, cameras: ['side', 'side34', 'match'] },
  { action: 'shotLow', speed: 4.5, span: 16, cols: 8, cameras: ['side', 'side34'] },
  { action: 'shotSprint', speed: 8.5, span: 16, cols: 8, cameras: ['side', 'side34'] },
  // Milestone 4 drawing: the slide tackle, being knocked down, the throw-in (the action names are the review page's)
  { action: 'slide', speed: 8.5, span: 16, cols: 8, cameras: ['side', 'side34', 'match'] },
  { action: 'slideJog', speed: 4.5, span: 16, cols: 8, cameras: ['side34', 'match'] },
  { action: 'knockedDown', speed: 0, span: 16, cols: 8, cameras: ['side', 'side34', 'match'] },
  { action: 'throwIn', speed: 0, span: 16, cols: 8, cameras: ['side', 'side34', 'match'] },
  // the goalkeeper (src/review/keeper-scenes.ts): 16 frames over each save, from his side and from in front
  ...['Set', 'Low', 'High', 'Tips', 'Held', 'Miss', 'Catch', 'Over', 'Punch', 'Block', 'Scoop', 'Spread', 'Roll', 'RollMove', 'RollQuick', 'Punt', 'MatchPenalty'].map((n) => ({ action: `keeper${n}`, speed: 0, span: 16, cols: 4, cameras: ['close', 'side34', 'match'], cellW: 480, cellH: 300 })),
].filter((j) => !ONLY || ONLY.includes(j.name ?? j.action));
if (JOBS.length === 0) { console.error('no such action: ' + ONLY.join(',')); process.exit(2); }

function findChromium() {
  const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  if (process.env.SHEET_METAL) {
    for (const n of readdirSync(cache).filter(n => /^chromium-\d+$/.test(n)).sort().reverse()) {
      const exe = join(cache, n, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing');
      if (existsSync(exe)) return exe;
    }
    throw Error('Metal capture needs full Chromium');
  }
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

const server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: PROJECT, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
const stopServer = () => { try { process.kill(-server.pid, 'SIGTERM'); } catch { try { server.kill('SIGTERM'); } catch {} } };
let browser;
try {
  browser = await chromium.launch({ executablePath: findChromium(), headless: true,
    args: process.env.SHEET_METAL ? ['--headless=new', '--mute-audio', '--use-angle=metal'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 810 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('[review] pageerror', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('[review] console.error', m.text()); });
  await waitFor(async () => { await page.goto(`${BASE}/review.html`, { timeout: 30000 }); return true; }, 90000, 'review page');
  await waitFor(() => page.evaluate(() => !!window.__review), 60000, 'window.__review');

  for (const job of JOBS) for (const camera of job.cameras.filter((c) => !CAMS || CAMS.includes(c))) {
    const frames = job.stride
      ? await page.evaluate((j) => window.__review.strideFrames({ action: j.action, speed: j.speed, count: j.stride }), job)
      : job.span
        ? await page.evaluate((j) => window.__review.actionFrames({ action: j.action, count: j.span }), job)
        : job.frames;
    const size = await page.evaluate((j) => window.__review.sheet(j), { action: job.action, speed: job.speed, frames, cols: job.cols, camera, mode: MODE, bodies: BODIES, cellW: job.cellW, cellH: job.cellH });
    const url = await page.evaluate(() => window.__review.sheetDataUrl());
    const file = join(OUT, `${PREFIX}-${job.name ?? job.action}${job.tag ?? ''}-${camera}.png`);
    writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
    console.log('saved', file, `${size.width}x${size.height}`);
  }
  console.log('SHEETS DONE');
} catch (e) {
  console.log('SHEETS FAILED', e.message);
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } catch {}
  stopServer();
}
