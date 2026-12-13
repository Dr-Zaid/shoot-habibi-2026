// Real speed numbers: runs the speed test page (src/host/bench.ts) in headless Chromium on this Mac's real graphics chip.
//
//   npx vite build                      (the test measures the production build in dist/)
//   node tools/bench.mjs card           the ?bench=1 page as a friend sees it: 20 s at Auto's level, saves a picture of the card
//   node tools/bench.mjs levels         every level, one size                           (--size 1440x810 --dpr 1)
//   node tools/bench.mjs matrix         levels x sizes x pixel ratios, repeated, medians (--sizes 1440x810,1920x1080 --dprs 1,2)
//   node tools/bench.mjs switches       what each part of the scene costs, one switched off at a time (--levels Medium,High,Ultra)
//   node tools/bench.mjs compare        two builds against each other, run in turn on the same port  (--dist new --against old)
//   node tools/bench.mjs pictures       the same moments from the same cameras at every level  (--out folder --levels ... --views match,low)
//   node tools/bench.mjs trace          the game on Auto while the chip is made slower for a while  (--work 200 --plan 6-20 --seconds 34 --out trace.json)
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
if (!['card', 'levels', 'matrix', 'switches', 'pictures', 'compare', 'trace'].includes(mode)) {
  console.error('usage: node tools/bench.mjs card|levels|matrix|switches|pictures|compare|trace [options] (see the top of the file)');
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

async function startServer(DIST_NOW = DIST) {
  const server = spawn('npx', ['vite', 'preview', '--host', 'localhost', '--port', String(PORT), '--strictPort', '--outDir', DIST_NOW], { cwd: PROJECT, stdio: ['ignore', 'pipe', 'pipe'] });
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
    '--headless=new', '--mute-audio', '--use-angle=metal', '--ignore-gpu-blocklist',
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

/** The cameras of `pictures`: the match camera at three moments, and the angles of the goal replay (metres, simulation axes). */
const VIEWS = {
  match: { steps: 1500, view: null },
  goal: { steps: 2300, view: null },
  wing: { steps: 3400, view: null },
  low: { steps: 1500, view: { from: [-9, -7, 0.7], to: [0, 0, 1], onBall: true, fov: 30, blur: 0.004 } },
  glare: { steps: 1500, view: { from: [16, -10, 1.1], to: [-12, 8, 0.6], onBall: true, fov: 34, blur: 0.002 } },
  close: { steps: 1500, view: { from: [2.6, -3.2, 1.3], to: [0, 0, 0.85], onBall: true, fov: 36, blur: 0.012 } },
  ball: { steps: 1500, view: { from: [1.1, -1.3, 0.35], to: [0, 0, 0.12], onBall: true, fov: 32, blur: 0.012 } },
  goalmouth: { steps: 2300, view: { from: [56.5, -8, 1.6], to: [44, 3, 0.9], fov: 38, blur: 0.004 } },
  boards: { steps: 1500, view: { from: [0, -6, 2.2], to: [-6, 38, 1.2], fov: 30, blur: 0 } },
  stand: { steps: 1500, view: { from: [-38, -24, 3], to: [30, 20, 9], fov: 55, blur: 0 } },
};

/** Frame by frame: is 60 a second kept by drawing fewer pixels, and does the size ever pump? Prints one line for every half second. */
async function trace(browser) {
  const { context, page, env } = await openPage(browser, SIZES[0], DPRS[0], 'api');
  const work = Number(opt('work', 200));
  const slow = opt('plan', '6-20').split(',').map(p => [...p.split('-').map(Number), work]);
  console.log('renderer:', env.chip, ' load', f(loadavg()[0], 1));
  const rows = await page.evaluate(c => window.__bench.trace(c), { seconds: Number(opt('seconds', 34)), slow });
  for (let t = 0; t < rows.at(-1).t; t += 0.5) {
    const part = rows.filter(r => r.t >= t && r.t < t + 0.5);
    if (!part.length) continue;
    const ms = part.map(r => r.ms);
    console.log(`${f(t, 1).padStart(5)} s  ${slow.some(([a, b]) => t >= a && t < b) ? 'SLOW' : '    '}  ${f(1000 / (ms.reduce((a, b) => a + b, 0) / ms.length), 0).padStart(4)} fps  longest ${f(Math.max(...ms), 0).padStart(3)} ms  ${part.at(-1).level} ${f(100 * part.at(-1).scale, 0)}%  chip ${part.at(-1).busy === null ? '-' : f(part.at(-1).busy, 1)}`);
  }
  let changes = 0;
  for (let i = 1; i < rows.length; i++) if (rows[i].scale !== rows[i - 1].scale || rows[i].level !== rows[i - 1].level) {
    changes++;
    const after = rows.slice(i, i + 4).map(r => r.ms);
    console.log(`change ${f(rows[i].t, 2)} s: ${rows[i - 1].level} ${f(100 * rows[i - 1].scale, 0)}% to ${rows[i].level} ${f(100 * rows[i].scale, 0)}%, frames around it ${rows.slice(Math.max(0, i - 2), i).map(r => f(r.ms, 0)).join(' ')} | ${after.map(v => f(v, 0)).join(' ')} ms`);
  }
  console.log(`${changes} changes`);
  report.env = env;
  report.runs = rows;
  if (OUT) writeFileSync(resolve(OUT), JSON.stringify(report));
  await context.close();
}

async function pictures(browser) {
  const folder = resolve(OUT || 'shots-speed');
  mkdirSync(folder, { recursive: true });
  const { context, page, env } = await openPage(browser, SIZES[0], DPRS[0], 'api');
  console.log('renderer:', env.chip);
  page.on('console', m => m.type() === 'error' && console.log('CONSOLE', m.text().slice(0, 1500)));
  page.on('pageerror', e => console.log('PAGE ERROR', e.message));
  for (const name of opt('views', Object.keys(VIEWS).join(',')).split(',')) for (const level of LEVELS) {
    const data = await page.evaluate(c => window.__bench.picture(c), { level, scale: Number(opt('scale', 1)), seed: Number(opt('seed', 3)), off: opt('off', '').split(',').filter(Boolean), ...VIEWS[name] });
    writeFileSync(join(folder, `${name}-${level.toLowerCase()}.png`), Buffer.from(data.split(',')[1], 'base64'));
  }
  console.log('pictures:', folder);
  await context.close();
}

/** Old and new in turn (A B, A B), so both see the same load. Pages wait for the chip; medians of every repeat. */
async function compare() {
  const builds = [['old', resolve(PROJECT, opt('against', ''))], ['new', DIST]];
  const runs = new Map();
  for (let rep = 0; rep < REPEATS; rep++) for (const [name, dist] of builds) {
    const server = await startServer(dist);
    const browser = await launch(VSYNC !== 'on');
    for (const size of SIZES) for (const dpr of DPRS) {
      const { context, page, env } = await openPage(browser, size, dpr, 'api');
      report.env = env;
      for (const level of LEVELS) {
        const r = await measure(page, { level, seconds: SECONDS, warm: WARM, sync: VSYNC !== 'on' });
        const key = `${size.join('x')}@${dpr} ${level}`;
        if (!runs.has(key)) runs.set(key, { old: [], new: [] });
        runs.get(key)[name].push(r);
        report.runs.push({ build: name, size, dpr, rep, ...r });
      }
      await context.close();
    }
    await browser.close();
    process.kill(server.pid, 'SIGTERM');
    await new Promise(r => (server.exitCode !== null ? r() : server.once('exit', r)));
    console.log(`  ${name} repeat ${rep + 1} of ${REPEATS}, load ${f(loadavg()[0], 1)}`);
  }
  console.log(`\nrenderer: ${report.env.chip}, ${REPEATS} runs each, medians, ${VSYNC === 'on' ? '60 Hz' : 'uncapped, waiting for the chip'}\n`);
  console.log(table(['Page', 'Pixels drawn', 'Chip ms, whole frame: old', 'new', 'change', 'Sum of passes: old', 'new', 'Frame ms old', 'new', 'Passes old', 'Passes new', 'Page ms old', 'new', 'Draw calls', 'Textures MB', 'Targets MB'], [...runs].map(([key, r]) => {
    const [a, b] = [cell(r.old), cell(r.new)];
    const sum = c => c.gpuPass.reduce((x, y) => x + y, 0);
    return [key, `${a.w}x${a.h} / ${b.w}x${b.h}`, f(a.gpu), f(b.gpu), `${f(100 * (b.gpu / a.gpu - 1), 0)}%`, f(sum(a)), f(sum(b)), f(a.frameMs), f(b.frameMs), a.gpuPass.map(v => f(v)).join('/'), b.gpuPass.map(v => f(v)).join('/'), f(a.cpu), f(b.cpu), `${f(a.calls, 0)} / ${f(b.calls, 0)}`, `${f(a.texMB, 0)} / ${f(b.texMB, 0)}`, `${f(a.targetMB, 0)} / ${f(b.targetMB, 0)}`];
  })));
}

async function main() {
  if (mode === 'compare') {
    await compare();
    if (OUT) writeFileSync(resolve(OUT), JSON.stringify(report, null, 1));
    return killAll();
  }
  const server = await startServer();
  console.log(`server pid ${server.pid}, port ${PORT}, serving ${DIST}`);
  const vsyncModes = VSYNC === 'both' ? [false, true] : [VSYNC === 'off'];
  try {
    if (mode === 'trace') {
      await trace(await launch(false));
      return;
    }
    if (mode === 'pictures') {
      await pictures(await launch(false));
      return;
    }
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
