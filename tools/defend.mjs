/**
 * How the computer defends against a person, by difficulty (see tools/defend-lib.ts).
 *
 *   node tools/defend.mjs                        the carrier table and the whole matches
 *   node tools/defend.mjs --only carriers --trials 60
 *   node tools/defend.mjs --only matches --seeds 40 [--person tap|press|idle|none]
 *   node tools/defend.mjs --only teams --seeds 4 [--levels normal]     how each of the eight teams plays (every ordered pairing)
 *   node tools/defend.mjs --only test --seeds 40                        the same numbers for the two test teams against each other
 *   node tools/defend.mjs --levels normal,hard --tune '{"press.standOff":1.2}'
 *   node tools/defend.mjs --only sprints --trials 40                    a sprint from halfway at goal, middle and wing, a person defending (idle, chasing) or not
 *   node tools/defend.mjs --only lanes --trials 40                      a person's sprint through midfield: teammates offering a clear pass lane
 *
 * Bundles tools/defend-lib.ts with vite into a throw-away folder in the OS temp directory (removed at the end) and runs in worker threads.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');

if (!isMainThread) {
  const { lib, jobs, tune } = workerData;
  const L = await import(pathToFileURL(lib).href);
  for (const [path, value] of Object.entries(tune ?? {})) {
    const keys = path.split('.');
    let o = L[keys[0]] ?? L.AI;
    if (L[keys[0]]) keys.shift();
    for (const k of keys.slice(0, -1)) o = o[k];
    o[keys[keys.length - 1]] = value;
  }
  for (const j of jobs.filter((x) => x.kind === 'team')) for (const r of L.teamMatch(j.home, j.away, j.seed, j.level)) parentPort.postMessage({ kind: 'team', r: { ...r, level: j.level } });
  for (const j of jobs.filter((x) => x.kind === 'sprint')) parentPort.postMessage({ kind: 'sprint', r: L.sprintTrial(j.defender, j.lane, j.level, j.seed) });
  for (const j of jobs.filter((x) => x.kind === 'lane')) parentPort.postMessage({ kind: 'lane', r: L.laneTrial(j.level, j.seed) });
  for (const j of jobs.filter((x) => x.kind === 'carrier' || x.kind === 'match')) parentPort.postMessage(j.kind === 'carrier' ? { kind: j.kind, r: L.carrierTrial(j.carrier, j.level, j.seed) } : { kind: j.kind, r: L.humanMatch(j.level, j.seed, j.person) });
  parentPort.postMessage('done');
}

const median = (a) => {
  const s = a.map((v) => (Number.isNaN(v) ? Infinity : v)).sort((x, y) => x - y);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN;
};
const f = (v) => (Number.isFinite(v) ? v.toFixed(1) : '>15');
const pct = (n, d) => `${((100 * n) / Math.max(1, d)).toFixed(0)}%`;

async function main() {
  const args = process.argv.slice(2);
  const arg = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : fallback;
  };
  const only = arg('only', 'all');
  const levels = arg('levels', 'easy,normal,hard,legend').split(',');
  const trials = Number(arg('trials', '60'));
  const seeds = Number(arg('seeds', '40'));
  const person = arg('person', 'tap');
  const tune = arg('tune', null) ? JSON.parse(arg('tune')) : null;
  const workers = Number(arg('workers', String(Math.max(1, Math.min(cpus().length - 2, 8)))));
  const tmp = mkdtempSync(join(tmpdir(), 'defend-'));
  const out = [];
  try {
    const { build } = await import('vite');
    await build({
      root,
      configFile: false,
      logLevel: 'error',
      build: { ssr: join(root, 'tools/defend-lib.ts'), outDir: tmp, emptyOutDir: true, minify: false, target: 'node24', rollupOptions: { output: { entryFileNames: 'lib.mjs', format: 'es' } } },
      ssr: { noExternal: true },
    });
    const lib = join(tmp, 'lib.mjs');
    const { CARRIERS, TEAM_IDS, SPRINT_DEFENDERS, SPRINT_LANES } = await import(pathToFileURL(lib).href);
    const jobs = [];
    for (const level of levels) {
      if (only === 'sprints') for (const defender of SPRINT_DEFENDERS) for (const lane of SPRINT_LANES) for (let seed = 1; seed <= trials; seed++) jobs.push({ kind: 'sprint', defender, lane, level, seed });
      if (only === 'lanes') for (let seed = 1; seed <= trials; seed++) jobs.push({ kind: 'lane', level, seed });
      if (only === 'sprints' || only === 'lanes') continue;
      if (only === 'teams') for (let seed = 1; seed <= seeds; seed++) for (const home of TEAM_IDS) for (const away of TEAM_IDS) if (home !== away) jobs.push({ kind: 'team', home, away, seed, level });
      if (only === 'test') for (let seed = 1; seed <= seeds; seed++) jobs.push({ kind: 'team', home: 'home-test', away: 'away-test', seed, level });
      if (only === 'teams' || only === 'test') continue;
      if (only !== 'matches') for (const carrier of CARRIERS) for (let seed = 1; seed <= trials; seed++) jobs.push({ kind: 'carrier', carrier, level, seed });
      if (only !== 'carriers') for (let seed = 1; seed <= seeds; seed++) jobs.push({ kind: 'match', level, seed, person });
    }
    jobs.sort((a, b) => a.seed - b.seed);
    const chunks = Array.from({ length: workers }, () => []);
    jobs.filter((j) => j.kind === 'team').forEach((j, i) => chunks[i % workers].push(j));
    jobs.filter((j) => j.kind === 'match').forEach((j, i) => chunks[i % workers].push(j));
    jobs.filter((j) => j.kind === 'carrier').forEach((j, i) => chunks[i % workers].push(j));
    jobs.filter((j) => j.kind === 'sprint' || j.kind === 'lane').forEach((j, i) => chunks[i % workers].push(j));
    await Promise.all(
      chunks.map(
        (c) =>
          new Promise((res, reject) => {
            const w = new Worker(new URL(import.meta.url), { workerData: { lib, jobs: c, tune } });
            w.on('message', (msg) => (msg === 'done' ? res() : out.push(msg)));
            w.on('error', reject);
            w.on('exit', (code) => code !== 0 && reject(new Error(`worker exited with ${code}`)));
          }),
      ),
    );
    if (only === 'sprints') {
      const rs = out.filter((x) => x.kind === 'sprint').map((x) => x.r);
      const kinds = ['box', 'tackled', 'loose', 'foul', 'stopped', 'timeout'];
      console.log(`\nA sprint from halfway straight at goal, ${trials} trials a row, at most 15 s: how many carried the ball into the box, and how the others ended.\n`);
      console.log('| Level | Lane | Defending | Reached the box | Tackled | Loose | Foul | Stopped | Timeout |');
      console.log('| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |');
      for (const level of levels) {
        for (const lane of SPRINT_LANES)
          for (const defender of SPRINT_DEFENDERS) {
            const r = rs.filter((x) => x.difficulty === level && x.lane === lane && x.defender === defender);
            console.log(`| ${level} | ${lane} | ${defender} | ${kinds.map((k) => `${r.filter((x) => x.outcome === k).length}`).join(' | ')} |`);
          }
        const r = rs.filter((x) => x.difficulty === level);
        console.log(`| ${level} | all | all | ${pct(r.filter((x) => x.outcome === 'box').length, r.length)} | | | | | |`);
      }
      return;
    }
    if (only === 'lanes') {
      const rs = out.filter((x) => x.kind === 'lane').map((x) => x.r);
      console.log(`\nA person's sprint through midfield, ${trials} trials a level: teammates 8 to 25 m away with a clear lane (no opponent within 2.5 m of the line), every 0.25 s.\n`);
      console.log('| Level | Samples | Open lanes, mean | Samples with 2 or more | A teammate running forward ahead of him | An overlap |');
      console.log('| --- | ---: | ---: | ---: | ---: | ---: |');
      for (const level of levels) {
        const r = rs.filter((x) => x.difficulty === level);
        const n = r.reduce((s, x) => s + x.samples, 0);
        console.log(`| ${level} | ${n} | ${(r.reduce((s, x) => s + x.open, 0) / Math.max(1, n)).toFixed(2)} | ${pct(r.reduce((s, x) => s + (x.two ?? 0), 0), n)} | ${pct(r.reduce((s, x) => s + x.beyond, 0), n)} | ${pct(r.reduce((s, x) => s + x.overlap, 0), n)} |`);
      }
      return;
    }
    if (only === 'teams' || only === 'test') {
      const rs = out.filter((x) => x.kind === 'team').map((x) => x.r);
      console.log(`\nHow each team plays (computer against computer, per team and match).\n`);
      console.log('| Team | Level | Matches | Points | Goals | Against | Shots | Line (m from own goal) | Width with the ball | Passes | Passes a spell | Long balls | Metres forward a pass | Spell (s) | Won the ball: own third, middle, far third | PPDA | Tackles won, loose, kept, blocked, man, missed | Slides | Cut out or picked up | Fouls |');
      console.log(`|${' --- |'.repeat(20)}`);
      for (const level of levels)
        for (const id of [...new Set(rs.map((x) => x.team))].sort()) {
          const r = rs.filter((x) => x.team === id && x.level === level);
          const sum = (g) => r.reduce((s, x) => s + g(x), 0);
          const n = r.length;
          const pts = sum((x) => (x.goals > x.against ? 3 : x.goals === x.against ? 1 : 0)) / n;
          const won = [0, 1, 2].map((k) => (sum((x) => x.won[k]) / n).toFixed(1)).join(', ');
          const st = ['won', 'loose', 'kept', 'blocked', 'man', 'miss'].map((k) => (sum((x) => x.stands[k] ?? 0) / n).toFixed(1)).join(', ');
          console.log(`| ${id} | ${level} | ${n} | ${pts.toFixed(2)} | ${(sum((x) => x.goals) / n).toFixed(2)} | ${(sum((x) => x.against) / n).toFixed(2)} | ${(sum((x) => x.shots) / n).toFixed(1)} | ${(sum((x) => x.line) / sum((x) => x.lineN)).toFixed(1)} | ${(sum((x) => x.width) / sum((x) => x.widthN)).toFixed(1)} | ${(sum((x) => x.passes) / n).toFixed(0)} | ${(sum((x) => x.passes) / sum((x) => x.spells)).toFixed(2)} | ${pct(sum((x) => x.longs), sum((x) => x.passes))} | ${(sum((x) => x.forward) / sum((x) => x.passes)).toFixed(1)} | ${(sum((x) => x.spellSeconds) / sum((x) => x.spells)).toFixed(1)} | ${won} | ${(sum((x) => x.oppPasses) / sum((x) => x.actions)).toFixed(1)} | ${st} | ${(sum((x) => x.slides) / n).toFixed(1)} | ${(sum((x) => x.cut) / n).toFixed(1)} | ${(sum((x) => x.fouls) / n).toFixed(1)} |`);
        }
      return;
    }
    if (only !== 'matches') {
      const rs = out.filter((x) => x.kind === 'carrier').map((x) => x.r);
      console.log(`\nA person's player with the ball near the middle, ${trials} trials a row, at most 15 s. Medians in seconds.\n`);
      console.log('| Carrier | Level | Defender within 2 m | First challenge | Ball lost | Lost within 5 s | Lost at all | Reached the box | Fouled |');
      console.log('| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
      for (const carrier of CARRIERS)
        for (const level of levels) {
          const r = rs.filter((x) => x.carrier === carrier && x.difficulty === level);
          console.log(`| ${carrier} | ${level} | ${f(median(r.map((x) => x.near)))} | ${f(median(r.map((x) => x.challenge)))} | ${f(median(r.map((x) => x.lost)))} | ${pct(r.filter((x) => x.lost <= 5).length, r.length)} | ${pct(r.filter((x) => !Number.isNaN(x.lost)).length, r.length)} | ${pct(r.filter((x) => x.box).length, r.length)} | ${pct(r.filter((x) => x.foul).length, r.length)} |`);
        }
    }
    if (only !== 'carriers') {
      const rs = out.filter((x) => x.kind === 'match').map((x) => x.r);
      console.log(`\nWhole matches: the scripted person (${person}) against the computer, ${seeds} a level.\n`);
      console.log('| Level | Won | Drawn | Lost | Goals for | Goals against | Shots for | Shots against | Possession | Won the ball (person : computer) | Fouls (person : computer) |');
      console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |');
      const notes = [];
      for (const level of levels) {
        const r = rs.filter((x) => x.difficulty === level);
        const avg = (g) => (r.reduce((s, x) => s + g(x), 0) / Math.max(1, r.length));
        const taps = ['won', 'loose', 'kept', 'blocked', 'man', 'miss'].map((k) => `${k} ${avg((x) => x.taps?.[k] ?? 0).toFixed(1)}`).join(', ');
        notes.push(`${level}: the person's standing tackles a match: ${taps}; his challenges on the man (front, side, behind): ${[0, 1, 2].map((k) => avg((x) => x.foulFrom?.[k] ?? 0).toFixed(2)).join(', ')}`);
        console.log(`| ${level} | ${pct(r.filter((x) => x.score[0] > x.score[1]).length, r.length)} | ${pct(r.filter((x) => x.score[0] === x.score[1]).length, r.length)} | ${pct(r.filter((x) => x.score[0] < x.score[1]).length, r.length)} | ${avg((x) => x.score[0]).toFixed(2)} | ${avg((x) => x.score[1]).toFixed(2)} | ${avg((x) => x.shots[0]).toFixed(1)} | ${avg((x) => x.shots[1]).toFixed(1)} | ${(100 * avg((x) => x.possession)).toFixed(0)}% | ${avg((x) => x.wins[0]).toFixed(1)} : ${avg((x) => x.wins[1]).toFixed(1)} | ${avg((x) => x.fouls[0]).toFixed(1)} : ${avg((x) => x.fouls[1]).toFixed(1)} |`);
      }
      console.log('');
      for (const n of notes) console.log(n);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (isMainThread) await main();
