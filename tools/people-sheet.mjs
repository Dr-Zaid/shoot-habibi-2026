// Headless pictures of the realistic players (the line-up room, src/review/people.ts), on the Mac's real graphics chip.
// Usage: node tools/people-sheet.mjs <output folder> [names]
//   names: a comma list of the jobs below; all when left out. One more can be given as JSON: --job '{"name":"x","view":"head",...}'
// Port: SHOTS_PORT (default 5243). No window ever opens.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const PROJECT = join(import.meta.dirname, '..');
const OUT = process.argv[2];
if (!OUT) { console.error('usage: node tools/people-sheet.mjs <output folder> [names] [--job json]'); process.exit(2); }
mkdirSync(OUT, { recursive: true });
const PORT = Number(process.env.SHOTS_PORT || 5243);
const { chromium } = createRequire(join(PROJECT, 'package.json'))('playwright-core');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const JOBS = [
  { name: 'heads-front', who: 'cast', view: 'head', turn: 0, cols: 7, cell: [300, 360], light: 'portrait' },
  { name: 'heads-turned', who: 'cast', view: 'head', turn: -38, cols: 7, cell: [300, 360], light: 'portrait' },
  { name: 'heads-back', who: 'cast', view: 'head', turn: 150, cols: 7, cell: [300, 360], light: 'portrait' },
  { name: 'faces-moving', who: 'cast', pick: [0, 4, 6, 9], view: 'head', turn: -20, cols: 6, cell: [300, 360], light: 'portrait', faces: [[0, 0, 0, 0, 0], [1, 0, 0, 0, 0], [0, 1, 0, 0, 0], [0, 0, 1, 0, 0], [0, 0, 0, 1, 0], [0, 0, 0, 0, 1]] },
  { name: 'gaze', who: 'cast', pick: [1, 3], view: 'head', turn: 0, cols: 2, cell: [300, 360], light: 'portrait', ball: [3, 0.11, -4] },
  { name: 'names-back', who: { home: 'brazil', away: 'deep-learning-rovers' }, pick: [1, 4, 9, 12, 19], view: 'body', turn: 180, cell: [380, 640] },
  { name: 'lineup-brazil-prompt', who: { home: 'brazil', away: 'prompt-united' }, view: 'row', cell: [2200, 420] },
  { name: 'lineup-brazil-prompt-back', who: { home: 'brazil', away: 'prompt-united' }, view: 'row', turn: 180, cell: [2200, 420] },
  { name: 'lineup-italy-tokens', who: { home: 'italy', away: 'sporting-tokens' }, view: 'row', cell: [2200, 420] },
  { name: 'lineup-argentina-hallucination', who: { home: 'argentina', away: 'hallucination-fc' }, view: 'row', cell: [2200, 420] },
  { name: 'lineup-spain-rovers', who: { home: 'spain', away: 'deep-learning-rovers' }, view: 'row', turn: 180, cell: [2200, 420] },
  { name: 'bodies', who: { home: 'brazil', away: 'sporting-tokens' }, pick: [0, 3, 8, 11, 14, 20], view: 'body', turn: -30, cell: [380, 640] },
  { name: 'bodies-back', who: { home: 'brazil', away: 'sporting-tokens' }, pick: [0, 3, 8, 11, 14, 20], view: 'body', turn: 160, cell: [380, 640] },
  ...[0, 1, 2, 3].map((v) => ({ name: `version-${v}`, who: { home: 'brazil', away: 'sporting-tokens' }, pick: [0, 3, 8, 14, 20], view: 'body', turn: -30, version: v, cell: [380, 640] })),
  ...[0, 1, 2, 3].map((v) => ({ name: `distance-${v}`, who: { home: 'brazil', away: 'sporting-tokens' }, pick: [3, 8, 14], action: 'jog', speed: 5, frames: [4, 16], view: 'body', turn: -60, version: v, tall: [330, 125, 82, 46][v], zoom: v === 0 ? 1 : 3, cell: [[300, 420], [110, 150], [80, 110], [50, 70]][v] })),
  ...['sprint', 'shot', 'slide', 'throwIn', 'knockedDown', 'celebrateRun', 'celebrateJump'].map((a) => ({ name: `move-${a}`, who: { home: 'brazil', away: 'sporting-tokens' }, pick: [2, 14], action: a, span: 7, view: 'body', turn: -40, cols: 7, cell: [300, 400] })),
];
const names = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3].split(',') : null;
const extra = process.argv.flatMap((a, i, l) => (l[i - 1] === '--job' ? [JSON.parse(a)] : []));
const jobs = extra.length && !names ? extra : [...JOBS.filter((j) => !names || names.some((n) => j.name.startsWith(n))), ...extra];

function fullChromium() {
  const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  for (const n of readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse()) for (const sub of readdirSync(join(cache, n))) {
    for (const app of ['Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'Chromium.app/Contents/MacOS/Chromium']) if (existsSync(join(cache, n, sub, app))) return join(cache, n, sub, app);
  }
  throw new Error('no chromium');
}
const server = spawn(process.execPath, [join(PROJECT, 'node_modules/vite/bin/vite.js'), '--port', String(PORT), '--strictPort'], { cwd: PROJECT, stdio: 'ignore' });
let browser;
try {
  browser = await chromium.launch({ executablePath: fullChromium(), headless: true, args: ['--headless=new', '--use-angle=metal', '--ignore-gpu-blocklist', '--mute-audio', '--hide-scrollbars'] });
  const page = await (await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1200, height: 800 } })).newPage();
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) console.log(m.type(), m.text().slice(0, 1500)); });
  for (let i = 0; ; i++) { try { await page.goto(`https://localhost:${PORT}/review.html?people`, { timeout: 8000 }); break; } catch (e) { if (i > 30) throw e; await sleep(400); } }
  await page.waitForFunction(() => !!window.__people, null, { timeout: 30000 });
  await page.evaluate(() => window.__people.ready);
  for (const job of jobs) {
    const o = await page.evaluate(async (j) => {
      if (j.span) { const { ACTIONS } = await import('/src/review/actions.ts'); j.frames = ACTIONS[j.action].sheetFrames ? ACTIONS[j.action].sheetFrames(j.span) : Array.from({ length: j.span }, (_, k) => k * 4); }
      const r = await window.__people.shot(j);
      return { ...r, url: window.__people.url() };
    }, job);
    writeFileSync(join(OUT, `${job.name}.png`), Buffer.from(o.url.split(',')[1], 'base64'));
    console.log(`${job.name}.png ${o.width}x${o.height}`, JSON.stringify(o.cost), job.list ? o.who.join('; ') : '');
  }
} catch (e) {
  console.error('FAILED', e.message);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  server.kill('SIGTERM');
}
