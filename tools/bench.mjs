// Real speed numbers: runs the speed test page (src/host/bench.ts) in headless Chromium on this Mac's real graphics chip.
//
//   npx vite build                      (the test measures the production build in dist/)
//   node tools/bench.mjs card           the ?bench=1 page as a friend sees it: 20 s at Auto's level, saves a picture of the card
//   node tools/bench.mjs levels         every level, one size                           (--size 1440x810 --dpr 1)
//   node tools/bench.mjs matrix         levels x sizes x pixel ratios, repeated, medians (--sizes 1440x810,1920x1080 --dprs 1,2)
//   node tools/bench.mjs switches       what each part of the scene costs, one switched off at a time (--levels Medium,High,Ultra)
//
// Options (all modes):  --port 5203 (or SHOTS_PORT)   --dist dist   --vsync on|off|both (default both)   --repeats 3
//   --sync (wait for the chip after every frame; always on when vsync is off, because an uncapped page does not wait for the chip by itself)   --seconds 6   --warm 1.5   --levels Minimum,Low,Medium,High,Ultra   --out results.json   --shot card.png (card mode)
//
// It uses the full Chromium in ~/Library/Caches/ms-playwright (new headless mode, ANGLE on Metal), never the headless shell and
// never SwiftShader, never a visible window, never the owner's own Chrome. It prints the graphics renderer the page itself reports
// and REFUSES to report numbers when that names a software renderer. With --vsync off (or both) it also runs with the display's
// frame limit switched off, so frame times show the real headroom instead of the 60 Hz cap.
// BENCH_QUERY adds to the page's address, e.g. BENCH_QUERY='&players=classic'.
// Every run is interleaved (A B C, A B C), logs the machine's load, and the table shows medians. A run during which the tab was
// hidden is thrown away and repeated.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { connect } from 'node:net';
import { homedir, loadavg } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const PROJECT = join(import.meta.dirname, '..');
const require = createRequire(join(PROJECT, 'package.json'));
const { chromium } = require('playwright-core');

// ------------------------------------------------------------------ arguments

const argv = process.argv.slice(2);
const mode = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'card';
const opt = (name, fallback) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : fallback;
};
const PORT = Number(opt('port', process.env.SHOTS_PORT || 5203));
const DIST = resolve(PROJECT, opt('dist', 'dist'));
const VSYNC = opt('vsync', 'both');
const REPEATS = Number(opt('repeats', 3));
const SECONDS = Number(opt('seconds', mode === 'switches' ? 4 : 6));
const WARM = Number(opt('warm', 1.5));
const ALL_LEVELS = ['Minimum', 'Low', 'Medium', 'High', 'Ultra'];
const LEVELS = opt('levels', ALL_LEVELS.join(',')).split(',').map(s => s.trim()).filter(Boolean);
const SIZES = (opt('sizes', opt('size', '1440x810'))).split(',').map(s => s.split('x').map(Number));
const DPRS = opt('dprs', opt('dpr', '1')).split(',').map(Number);
const OUT = opt('out', '');
const SYNC = argv.includes('--sync');
const SHOT = opt('shot', '');
const BASE = `https://localhost:${PORT}`;
if (!['card', 'levels', 'matrix', 'switches'].includes(mode)) {
  console.error('usage: node tools/bench.mjs card|levels|matrix|switches [options] (see the top of the file)');
  process.exit(2);
}
if (!existsSync(join(DIST, 'index.html'))) {
  console.error(`no build in ${DIST}: run  npx vite build  first`);
  process.exit(2);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const median = a => {
  const s = a.filter(v => Number.isFinite(v)).sort((x, y) => x - y);
  if (!s.length) return NaN;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const f = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : 'n/a');

// ------------------------------------------------------------------ the browser

function findChromium() {
  const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  const names = readdirSync(cache).filter(n => /^chromium-\d+$/.test(n)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const n of names) {
    const exe = join(cache, n, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing');
    if (existsSync(exe)) return exe;
  }
  throw new Error('the full Chromium is not in ' + cache + ' (the headless shell is not used on purpose)');
}

const children = [];
const browsers = [];
/** Stops the server by its process id and closes every browser this tool opened (Playwright ends their processes). */
async function killAll() {
  for (const b of browsers.splice(0)) await b.close().catch(() => undefined);
  for (const c of children.splice(0)) {
    try { process.kill(c.pid, 'SIGTERM'); } catch { /* already gone */ }
  }
}
process.on('SIGINT', () => killAll().finally(() => process.exit(130)));
process.on('SIGTERM', () => killAll().finally(() => process.exit(143)));

async function startServer() {
  const server = spawn('npx', ['vite', 'preview', '--host', 'localhost', '--port', String(PORT), '--strictPort', '--outDir', DIST], { cwd: PROJECT, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(server);
  let log = '';
  server.stdout.on('data', d => (log += d));
  server.stderr.on('data', d => (log += d));
  const end = Date.now() + 30000;
  for (;;) {
    const up = await new Promise(res => {
      const s = connect(PORT, 'localhost');
      s.once('connect', () => { s.destroy(); res(true); });
      s.once('error', () => res(false));
    });
    if (up) break;
    if (server.exitCode !== null || Date.now() > end) throw new Error('the preview server did not start:\n' + log);
    await sleep(250);
  }
  return server;
}

const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render|mesa offscreen|microsoft basic|virtualbox|vmware/i;

async function launch(vsyncOff) {
  const args = [
    '--headless=new', '--use-angle=metal', '--ignore-gpu-blocklist',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    ...(vsyncOff ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : []),
  ];
  const browser = await chromium.launch({ executablePath: findChromium(), headless: true, args });
  browsers.push(browser);
  return browser;
}

/** Opens the test page in the API mode and checks the renderer. Throws (the numbers are refused) when it is a software renderer. */
async function openPage(browser, [w, h], dpr, query) {
  const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, ignoreHTTPSErrors: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`${BASE}/?bench=${query}${process.env.BENCH_QUERY ?? ''}`);
  await page.waitForFunction(() => !!window.__bench, null, { timeout: 60000 }).catch(() => { throw new Error('the speed test page did not start: ' + errors.join('; ')); });
  const env = await page.evaluate(() => window.__bench.env());
  if (SOFTWARE.test(env.chip)) throw new Error(`REFUSED: the page is drawing with a software renderer ("${env.chip}"). No numbers are reported.`);
  return { context, page, env };
}

async function measure(page, config) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const load = loadavg()[0];
    const r = await page.evaluate(c => window.__bench.run(c), config);
    if (!r.interrupted) return { ...r, load };
    console.log('  (run interrupted, repeating)');
  }
  throw new Error('the page keeps being interrupted: is it visible?');
}

// ------------------------------------------------------------------ tables

const row = cells => '| ' + cells.join(' | ') + ' |';
const table = (head, rows) => [row(head), row(head.map(() => '---')), ...rows.map(row)].join('\n');

function cell(runs) {
  const m = key => median(runs.map(key));
  return {
    n: runs.length,
    fps: m(r => r.frame.avgFps), frameMs: m(r => r.frame.avgMs), p1: m(r => r.frame.slowestPercentMs), max: m(r => r.frame.maxMs),
    sim: m(r => r.cpu.simMs), move: m(r => r.cpu.moveMs), draw: m(r => r.cpu.drawMs), cpu: m(r => r.cpu.simMs + r.cpu.moveMs + r.cpu.drawMs),
    gpu: m(r => (r.gpu.available ? r.gpu.totalMs : NaN)),
    wait: m(r => (r.waitMs ?? NaN)),
    gpuPass: [0, 1, 2].map(i => m(r => (r.gpu.available ? r.gpu.passMs[i] : NaN))),
    calls: m(r => r.scene.drawCalls), tris: m(r => r.scene.triangles), programs: m(r => r.scene.programs), textures: m(r => r.scene.textures),
    texMB: m(r => r.scene.textureMB), geoMB: m(r => r.scene.geometryMB), targetMB: m(r => r.scene.targetMB),
    w: runs[0].scene.width, h: runs[0].scene.height, ratio: runs[0].scene.pixelRatio, load: m(r => r.load),
  };
}

function levelsTable(cells) {
  return table(
    ['Level', 'Pixels', 'Frames/s', 'Frame ms', 'Slowest 1% ms', 'Longest ms', 'Page ms (match/move/draw)', 'Chip ms', 'Wait ms', 'Draw calls', 'Triangles', 'Programs', 'Textures', 'Tex MB', 'Targets MB'],
    cells.map(([level, c]) => [
      level, `${c.w}x${c.h}`, f(c.fps, 1), f(c.frameMs), f(c.p1, 1), f(c.max, 1), `${f(c.cpu)} (${f(c.sim)}/${f(c.move)}/${f(c.draw)})`, f(c.gpu), f(c.wait),
      f(c.calls, 0), `${f(c.tris / 1000, 0)}k`, f(c.programs, 0), f(c.textures, 0), f(c.texMB, 1), f(c.targetMB, 0),
    ]),
  );
}

// ------------------------------------------------------------------ the modes

const report = { when: new Date().toISOString(), mode, args: argv, runs: [] };

async function runLevels(browser, size, dpr, vsyncLabel, levels, sync) {
  const { context, page, env } = await openPage(browser, size, dpr, 'api');
  report.env = env;
  const byLevel = new Map(levels.map(l => [l, []]));
  for (let rep = 0; rep < REPEATS; rep++) {
    for (const level of levels) {
      const r = await measure(page, { level, seconds: SECONDS, warm: WARM, sync });
      byLevel.get(level).push(r);
      report.runs.push({ size, dpr, vsync: vsyncLabel, rep, ...r });
      console.log(`  ${vsyncLabel} ${size.join('x')}@${dpr} ${level} rep ${rep + 1}: ${f(r.frame.avgFps, 1)} fps, frame ${f(r.frame.avgMs)} ms, chip ${r.gpu.available ? f(r.gpu.totalMs) : 'n/a'} ms, page ${f(r.cpu.simMs + r.cpu.moveMs + r.cpu.drawMs)} ms, load ${f(r.load, 1)}`);
    }
  }
  await context.close();
  return levels.map(l => [l, cell(byLevel.get(l))]);
}

const SWITCH_PLAN = {
  // what exists at each level (a switch for a part the level already leaves out is skipped)
  crowd: l => l !== 'Minimum',
  shadows: l => l !== 'Minimum',
  grass: l => l === 'High' || l === 'Ultra',
  players: () => true, net: () => true, boards: () => true,
  shafts: l => l !== 'Minimum' && l !== 'Low',
  floodlights: () => true, lamps: () => true, bowl: () => true, sky: () => true, pitch: () => true, goals: () => true,
  bloom: l => l === 'High' || l === 'Ultra', ao: l => l === 'High' || l === 'Ultra', haze: l => l === 'High' || l === 'Ultra',
  scene: () => true,
};

async function runSwitches(browser, size, dpr, vsyncLabel, levels, sync) {
  const out = [];
  const { context, page, env } = await openPage(browser, size, dpr, 'api');
  report.env = env;
  for (const level of levels) {
    const names = Object.keys(SWITCH_PLAN).filter(k => SWITCH_PLAN[k](level));
    const configs = [['(all on)', []], ...names.map(n => [n, [n]])];
    const results = new Map(configs.map(([n]) => [n, []]));
    for (let rep = 0; rep < REPEATS; rep++) {
      for (const [name, off] of configs) {
        const r = await measure(page, { level, seconds: SECONDS, warm: WARM, off, sync });
        results.get(name).push(r);
        report.runs.push({ size, dpr, vsync: vsyncLabel, rep, switch: name, ...r });
        if (r.notes?.length) console.log('  note: ' + r.notes.join('; '));
      }
      console.log(`  ${vsyncLabel} ${level} repeat ${rep + 1} of ${REPEATS} done, load ${f(loadavg()[0], 1)}`);
    }
    const cells = configs.map(([n]) => [n, cell(results.get(n))]);
    out.push([level, cells]);
  }
  await context.close();
  return out;
}

function switchesTable(level, cells) {
  const base = cells[0][1];
  const rows = cells.map(([name, c], i) => [
    name,
    f(c.frameMs), i === 0 ? '' : f(base.frameMs - c.frameMs),
    f(c.gpu), i === 0 ? '' : f(base.gpu - c.gpu),
    f(c.draw), i === 0 ? '' : f(base.draw - c.draw),
    f(c.calls, 0), f(c.tris / 1000, 0) + 'k',
  ]);
  return `### ${level}  (${base.w}x${base.h})\n\n` + table(['Switched off', 'Frame ms', 'Saves frame ms', 'Chip ms', 'Saves chip ms', 'Draw (CPU) ms', 'Saves draw ms', 'Draw calls', 'Triangles'], rows);
}

async function main() {
  const server = await startServer();
  console.log(`server pid ${server.pid}, port ${PORT}, serving ${DIST}`);
  const vsyncModes = VSYNC === 'both' ? [false, true] : [VSYNC === 'off'];
  try {
    if (mode === 'card') {
      const browser = await launch(vsyncModes[vsyncModes.length - 1] && VSYNC === 'off');
      console.log('Chromium', browser.version());
      const page = await (async () => {
        const context = await browser.newContext({ viewport: { width: SIZES[0][0], height: SIZES[0][1] }, deviceScaleFactor: DPRS[0], ignoreHTTPSErrors: true });
        return context.newPage();
      })();
      await page.goto(`${BASE}/?bench=${opt('bench', '1')}`);
      await page.waitForFunction(() => !!window.__benchResult || !!document.querySelector('#benchWrap .bad'), null, { timeout: 180000 });
      const result = await page.evaluate(() => window.__benchResult);
      if (!result) throw new Error('the page showed an error instead of a result');
      if (SOFTWARE.test(result.env.chip)) throw new Error(`REFUSED: software renderer "${result.env.chip}"`);
      console.log('renderer:', result.env.chip);
      console.log(await page.evaluate(() => window.__benchText));
      if (SHOT) {
        mkdirSync(dirname(resolve(SHOT)), { recursive: true });
        await page.screenshot({ path: resolve(SHOT) });
        console.log('picture:', resolve(SHOT));
      }
      report.env = result.env;
      report.runs = result.runs;
      await browser.close();
    } else {
      for (const vsyncOff of vsyncModes) {
        const label = vsyncOff ? 'vsync off, waiting for the chip' : SYNC ? 'vsync on, waiting for the chip' : 'vsync on';
        const browser = await launch(vsyncOff);
        console.log(`\n=== ${label}: Chromium ${browser.version()}`);
        const combos = mode === 'levels' ? [[SIZES[0], DPRS[0]]] : SIZES.flatMap(s => DPRS.map(d => [s, d]));
        for (const [size, dpr] of combos) {
          if (mode === 'switches') {
            const results = await runSwitches(browser, size, dpr, label, LEVELS, vsyncOff || SYNC);
            console.log(`\n## ${label}, page ${size.join('x')}, device pixel ratio ${dpr}, renderer: ${report.env.chip}\n`);
            for (const [level, cells] of results) console.log(switchesTable(level, cells) + '\n');
          } else {
            const cells = await runLevels(browser, size, dpr, label, LEVELS, vsyncOff || SYNC);
            console.log(`\n## ${label}, page ${size.join('x')}, device pixel ratio ${dpr}, renderer: ${report.env.chip}, ${REPEATS} runs, medians\n`);
            console.log(levelsTable(cells) + '\n');
            const top = report.runs.at(-1)?.scene?.biggestTextures;
            if (top) console.log('Biggest textures (estimate): ' + top.join('; ') + '\n');
          }
        }
        await browser.close();
      }
    }
    if (OUT) {
      mkdirSync(dirname(resolve(OUT)), { recursive: true });
      writeFileSync(resolve(OUT), JSON.stringify(report, null, 1));
      console.log('raw numbers:', resolve(OUT));
    }
  } finally {
    await killAll();
  }
}

main().catch(async err => {
  console.error(String(err.message ?? err));
  await killAll();
  process.exit(1);
});
