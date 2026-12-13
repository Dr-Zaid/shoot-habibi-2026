/**
 * Plays every team of the eight against every other, on both sides of the pitch (56 pairings), with the full game as the host page plays
 * it (computer brains, 5-minute halves, Normal difficulty, added time and substitutions), and prints a points table.
 *
 *   node tools/teams-balance.mjs --seeds 12            12 matches per ordered pairing (672 in all)
 *   node tools/teams-balance.mjs --seeds 12 --workers 4   how many threads (default: cores - 2, at most 6)
 *   node tools/teams-balance.mjs --seeds 20 --write docs/plans/balance-teams.md    also writes the table to a file
 *
 * Bundles tools/teams-balance-lib.ts with vite into a throw-away folder in the OS temp directory (removed at the end) and runs the
 * matches in worker threads. The simulation uses no clock and no random numbers of its own, so the same seeds give the same table.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');

if (!isMainThread) {
  const { lib, jobs } = workerData;
  const { playPair } = await import(pathToFileURL(lib).href);
  for (const [home, away, seed] of jobs) parentPort.postMessage(playPair(home, away, seed));
  parentPort.postMessage('done');
}

async function main() {
  const args = process.argv.slice(2);
  const arg = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : fallback;
  };
  const seeds = Number(arg('seeds', '12'));
  const workers = Number(arg('workers', String(Math.max(1, Math.min(cpus().length - 2, 6)))));
  const write = arg('write', null);
  const only = arg('teams', null)?.split(',') ?? null;

  const tmp = mkdtempSync(join(tmpdir(), 'teams-balance-'));
  const results = [];
  const t0 = Date.now();
  try {
    const { build } = await import('vite');
    await build({
      root,
      configFile: false,
      logLevel: 'error',
      build: { ssr: join(root, 'tools/teams-balance-lib.ts'), outDir: tmp, emptyOutDir: true, minify: false, target: 'node24', rollupOptions: { output: { entryFileNames: 'lib.mjs', format: 'es' } } },
      ssr: { noExternal: true },
    });
    const lib = join(tmp, 'lib.mjs');
    const { TEAM_IDS } = await import(pathToFileURL(lib).href);
    const ids = only ?? TEAM_IDS;
    const jobs = [];
    for (let s = 1; s <= seeds; s++) for (const h of ids) for (const a of ids) if (h !== a) jobs.push([h, a, s]);
    const chunks = Array.from({ length: workers }, () => []);
    jobs.forEach((j, i) => chunks[i % workers].push(j));
    await Promise.all(
      chunks.map(
        (jobsOfWorker) =>
          new Promise((resolveWorker, reject) => {
            const w = new Worker(new URL(import.meta.url), { workerData: { lib, jobs: jobsOfWorker } });
            w.on('message', (msg) => {
              if (msg === 'done') resolveWorker();
              else {
                results.push(msg);
                if (results.length % 25 === 0) process.stderr.write(`  ${results.length}/${jobs.length} matches\r`);
              }
            });
            w.on('error', reject);
            w.on('exit', (code) => code !== 0 && reject(new Error(`worker exited with ${code}`)));
          }),
      ),
    );
    const text = table(ids, results, seeds, (Date.now() - t0) / 1000);
    process.stdout.write(`\n${text}\n`);
    if (write) writeFileSync(resolve(root, write), `${text}\n`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function table(ids, results, seeds, seconds) {
  const row = Object.fromEntries(ids.map((id) => [id, { id, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 }]));
  const bad = results.filter((r) => r.crash || !r.finished);
  for (const r of results.filter((x) => !x.crash && x.finished)) {
    const h = row[r.home];
    const a = row[r.away];
    h.p++; a.p++;
    h.gf += r.score[0]; h.ga += r.score[1];
    a.gf += r.score[1]; a.ga += r.score[0];
    if (r.score[0] > r.score[1]) { h.w++; a.l++; h.pts += 3; }
    else if (r.score[0] < r.score[1]) { a.w++; h.l++; a.pts += 3; }
    else { h.d++; a.d++; h.pts++; a.pts++; }
  }
  const rows = Object.values(row).sort((x, y) => y.pts - x.pts || y.gf - y.ga - (x.gf - x.ga));
  const pct = (x, n) => `${((100 * x) / n).toFixed(0)}%`;
  const out = [];
  out.push(`Teams balance: every ordered pairing, ${seeds} matches each (${results.length} matches), Normal difficulty, 5-minute halves, the full game; ${seconds.toFixed(0)} s.`);
  out.push('');
  out.push('| Team | P | W | D | L | GF | GA | Pts | Win % | Draw % | Loss % | Pts per match | Goals per match |');
  out.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const r of rows) out.push(`| ${r.id} | ${r.p} | ${r.w} | ${r.d} | ${r.l} | ${r.gf} | ${r.ga} | ${r.pts} | ${pct(r.w, r.p)} | ${pct(r.d, r.p)} | ${pct(r.l, r.p)} | ${(r.pts / r.p).toFixed(2)} | ${((r.gf + r.ga) / r.p).toFixed(2)} |`);
  out.push('');
  const worst = Math.max(...rows.map((r) => r.w / r.p));
  out.push(`Highest win share: ${(100 * worst).toFixed(1)} % (the bar is about 60 %). Crashes or matches that did not finish: ${bad.length}${bad.length ? ` (${bad.slice(0, 3).map((r) => `${r.home}-${r.away} seed ${r.seed}: ${r.crash || 'unfinished'}`).join('; ')})` : ''}.`);
  const goals = results.reduce((s, r) => s + r.score[0] + r.score[1], 0) / Math.max(1, results.length);
  out.push(`Goals per match, all teams: ${goals.toFixed(2)}.`);
  return out.join('\n');
}

if (isMainThread) await main();
