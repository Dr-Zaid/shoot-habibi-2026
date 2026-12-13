/**
 * Round 8: the ball in the air and runs in behind, measured (see tools/air-lib.ts).
 *
 *   node tools/air.mjs                                   every scene, 20 seeds, normal
 *   node tools/air.mjs --seeds 40 --levels easy,legend
 *   node tools/air.mjs --only scenes|duels|runs
 *
 * Bundles tools/air-lib.ts with vite into a throw-away folder in the OS temp directory (removed at the end) and runs in worker threads.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');

if (!isMainThread) {
  const { lib, jobs } = workerData;
  const L = await import(pathToFileURL(lib).href);
  for (const j of jobs) {
    const r = j.kind === 'scene' ? L.kickScene(j.scene, j.level, j.seed) : j.kind === 'duel' ? L.duelTrial(j.level, j.seed) : L.runTrial(j.level, j.seed);
    parentPort.postMessage({ kind: j.kind, level: j.level, r });
  }
  parentPort.postMessage('done');
}

const pct = (n, d) => `${((100 * n) / Math.max(1, d)).toFixed(0)}%`;

async function main() {
  const args = process.argv.slice(2);
  const arg = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : fallback;
  };
  const only = arg('only', 'all');
  const levels = arg('levels', 'normal').split(',');
  const seeds = Number(arg('seeds', '20'));
  const runs = Number(arg('runs', '8'));
  const duels = Number(arg('duels', '10'));
  const workers = Number(arg('workers', String(Math.max(1, Math.min(cpus().length - 2, 8)))));
  const tmp = mkdtempSync(join(tmpdir(), 'air-'));
  const out = [];
  try {
    const { build } = await import('vite');
    await build({
      root,
      configFile: false,
      logLevel: 'error',
      build: { ssr: join(root, 'tools/air-lib.ts'), outDir: tmp, emptyOutDir: true, minify: false, target: 'node24', rollupOptions: { output: { entryFileNames: 'lib.mjs', format: 'es' } } },
      ssr: { noExternal: true },
    });
    const lib = join(tmp, 'lib.mjs');
    const { SCENES } = await import(pathToFileURL(lib).href);
    const jobs = [];
    for (const level of levels)
      for (let seed = 1; seed <= seeds; seed++) {
        if (only === 'all' || only === 'scenes') for (const scene of SCENES) jobs.push({ kind: 'scene', scene, level, seed });
        if (only === 'all' || only === 'duels') for (let k = 0; k < duels; k++) jobs.push({ kind: 'duel', level, seed: (seed - 1) * duels + k + 1 });
        if ((only === 'all' || only === 'runs') && seed <= runs) jobs.push({ kind: 'run', level, seed });
      }
    const chunks = Array.from({ length: workers }, () => []);
    jobs.forEach((j, i) => chunks[i % workers].push(j));
    await Promise.all(
      chunks.map(
        (c) =>
          new Promise((res, reject) => {
            const w = new Worker(new URL(import.meta.url), { workerData: { lib, jobs: c } });
            w.on('message', (msg) => (msg === 'done' ? res() : out.push(msg)));
            w.on('error', reject);
            w.on('exit', (code) => code !== 0 && reject(new Error(`worker exited with ${code}`)));
          }),
      ),
    );
    for (const level of levels) {
      const sc = out.filter((x) => x.kind === 'scene' && x.level === level).map((x) => x.r);
      if (sc.length) {
        console.log(`\nLofted balls, ${level}, ${seeds} seeds a scene (valid ones counted).\n`);
        console.log('| Scene | Valid | Attacker at the spot | Touched before it bounced | First touch ours | In the air | Header | Duel | Receiver first | Kept | A man on the move to throw to |');
        console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
        for (const scene of SCENES) {
          const r = sc.filter((x) => x.scene === scene && x.valid);
          const n = r.length;
          const c = (f) => pct(r.filter(f).length, n);
          const withRecv = r.filter((x) => x.receiver >= 0);
          console.log(`| ${scene} | ${n} | ${c((x) => x.atSpot)} | ${c((x) => x.touched)} | ${c((x) => x.firstTeam === 0)} | ${c((x) => x.firstAir)} | ${c((x) => x.firstHeader)} | ${c((x) => x.duel)} | ${withRecv.length ? pct(withRecv.filter((x) => x.receiverFirst).length, withRecv.length) + ` of ${withRecv.length}` : '-'} | ${c((x) => x.kept)} | ${scene === 'pThrow' ? c((x) => x.option) : '-'} |`);
        }
      }
      const du = out.filter((x) => x.kind === 'duel' && x.level === level).map((x) => x.r);
      if (du.length) {
        const decided = du.filter((x) => x.winner >= 0);
        const byR = decided.filter((x) => x.by === 'rating');
        const byP = decided.filter((x) => x.by === 'place');
        console.log(`\nDuels, ${level}: ${du.length} trials. Both jumped ${pct(du.filter((x) => x.bothJumped).length, du.length)}; one of the two won it ${pct(decided.length, du.length)}; of those the better header won ${pct(byR.filter((x) => x.winner === x.better).length, byR.length)} (of ${byR.length}), the nearer man ${pct(byP.filter((x) => x.winner === x.better).length, byP.length)} (of ${byP.length}); the attacker won ${pct(decided.filter((x) => x.winner === 0).length, decided.length)}; nearest the two came: median ${median(du.map((x) => x.minGap)).toFixed(2)} m, smallest ${Math.min(...du.map((x) => x.minGap)).toFixed(2)} m (two bodies touch at 0.70 m), under 0.6 m: ${du.filter((x) => x.minGap < 0.6).length}.`);
      }
      const ru = out.filter((x) => x.kind === 'run' && x.level === level).map((x) => x.r);
      if (ru.length) {
        const n = ru.reduce((s, x) => s + x.samples, 0);
        const sum = (k) => ru.reduce((s, x) => s + x[k], 0);
        console.log(`\nRuns in behind, ${level}, ${ru.length} whole matches: ${n} samples with his side on the ball in their half; a runner in behind available in ${sum('runner')} (${pct(sum('runner'), n)}), a man on the shoulder (12 m of room behind the line) in ${sum('shoulder')}; ${sum('spells')} spells in their half, ${sum('spellsRun')} of them with a runner available at some sample.`);
      }
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const median = (a) => {
  const s = a.filter((v) => Number.isFinite(v)).sort((x, y) => x - y);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN;
};

if (isMainThread) await main();
