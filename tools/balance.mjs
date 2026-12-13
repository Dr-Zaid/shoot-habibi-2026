/**
 * `npm run balance`: 200 whole computer-against-computer matches at Normal difficulty and the default half length, seeds
 * 1 to 200, in Node (no browser), spread over the machine's cores. Prints the balance table and writes it to
 * docs/plans/balance-m4.md (everything before "## Tuning log" is overwritten, the log below it is kept). Takes minutes, so it
 * is not part of `verify`; `tests/match-fast.test.ts` is the quick version.
 *
 *   node tools/balance.mjs                     all 200 seeds, writes the report
 *   node tools/balance.mjs --seeds 1-40        a quick look (does not write the report)
 *   node tools/balance.mjs --tune '{"ball.passRadius":5}'   overrides AI tuning values (or DEFENCE.* and STYLE.*) for this run only (does not write the report)
 *   node tools/balance.mjs --difficulty hard   another difficulty (does not write the report)
 *
 * Bundles tools/balance-lib.ts with vite (a throw-away folder in the OS temp directory, removed at the end) and runs the
 * seeds in worker threads. No random numbers or clocks are used by the simulation itself; the clock here only times the run.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');

if (!isMainThread) {
  // ---- worker: play the seeds it is given and send each report back
  const { lib, seeds, tune, difficulty } = workerData;
  const L = await import(pathToFileURL(lib).href);
  const { playBalanced } = L;
  if (tune) {
    for (const [path, value] of Object.entries(tune)) {
      const keys = path.split('.');
      // 'DEFENCE.normal.react' or 'STYLE.line' reach those tables; anything else is under AI
      let o = keys[0] === 'DEFENCE' || keys[0] === 'STYLE' ? L[keys.shift()] : L.AI;
      for (const k of keys.slice(0, -1)) o = o[k];
      o[keys[keys.length - 1]] = value;
    }
  }
  // the full game, as the host page plays it: added time and the computer's substitutions are on (Milestone 4, steps 5 and 6)
  for (const seed of seeds) parentPort.postMessage(playBalanced(seed, { addedTime: true, computerSubs: true, ...(difficulty ? { difficulty } : {}) }));
  parentPort.postMessage('done');
}

async function main() {
  const args = process.argv.slice(2);
  const arg = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : fallback;
  };
  const [from, to] = arg('seeds', '1-200').split('-').map(Number);
  const tune = arg('tune', null) ? JSON.parse(arg('tune')) : null;
  const difficulty = arg('difficulty', null);
  const full = from === 1 && to === 200 && !tune && !difficulty;
  const seeds = [];
  for (let s = from; s <= to; s++) seeds.push(s);

  const t0 = Date.now();
  const tmp = mkdtempSync(join(tmpdir(), 'balance-'));
  let reports = [];
  try {
    const { build } = await import('vite');
    await build({
      root,
      configFile: false,
      logLevel: 'error',
      build: {
        ssr: join(root, 'tools/balance-lib.ts'),
        outDir: tmp,
        emptyOutDir: true,
        minify: false,
        target: 'node24',
        rollupOptions: { output: { entryFileNames: 'balance-lib.mjs', format: 'es' } },
      },
      ssr: { noExternal: true },
    });
    const lib = join(tmp, 'balance-lib.mjs'); // the bundle re-exports AI, so a --tune override reaches the object the match reads
    const workers = Math.max(1, Math.min(cpus().length - 1, seeds.length));
    const chunks = Array.from({ length: workers }, () => []);
    seeds.forEach((s, i) => chunks[i % workers].push(s));
    await Promise.all(
      chunks.map(
        (chunk) =>
          new Promise((resolveWorker, reject) => {
            const w = new Worker(new URL(import.meta.url), { workerData: { lib, seeds: chunk, tune, difficulty } });
            w.on('message', (msg) => {
              if (msg === 'done') resolveWorker();
              else {
                reports.push(msg);
                if (reports.length % 20 === 0) process.stderr.write(`  ${reports.length}/${seeds.length} matches\r`);
              }
            });
            w.on('error', reject);
            w.on('exit', (code) => code !== 0 && reject(new Error(`worker exited with ${code}`)));
          }),
      ),
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  reports.sort((a, b) => a.seed - b.seed);
  const seconds = (Date.now() - t0) / 1000;

  const table = summarise(reports);
  const text = render(table, reports, seconds, { from, to, tune, difficulty });
  process.stdout.write(`\n${text}\n`);
  if (full) {
    const file = join(root, 'docs/plans/balance-m4.md');
    let tail = '';
    if (existsSync(file)) {
      const old = readFileSync(file, 'utf8');
      const at = old.indexOf('## Tuning log');
      if (at >= 0) tail = old.slice(at);
    }
    writeFileSync(file, `${text}\n${tail ? `\n${tail}` : ''}`);
    process.stdout.write(`\nWritten to docs/plans/balance-m4.md (${tail ? 'tuning log kept' : 'no tuning log yet'})\n`);
  } else process.stdout.write('\n(partial or tuned run: the report file was not written)\n');
  const bad = reports.filter((r) => r.crash || !r.finished);
  // the card proportions are a bar (Milestone 4, step 5): yellows 10 to 25 % of fouls and straight reds at most 2 % over the 200 matches; a full run fails without them
  const cardBars = table.filter((r) => r.name.startsWith('yellows (first and second)') || r.name.startsWith('straight reds as %'));
  const cardsOut = cardBars.filter((r) => !(r.mean >= r.target[0] && r.mean <= r.target[1]));
  if (full && cardsOut.length) process.stderr.write(`CARD PROPORTION BAR NOT MET: ${cardsOut.map((r) => `${r.name} = ${r.mean.toFixed(1)}`).join('; ')}\n`);
  process.exitCode = bad.length || (full && cardsOut.length) ? 1 : 0;
}

// ------------------------------------------------------------------ the numbers

const sum = (a) => a.reduce((x, y) => x + y, 0);
const mean = (a) => (a.length ? sum(a) / a.length : NaN);
function pct(a, p) {
  const s = [...a].sort((x, y) => x - y);
  if (!s.length) return NaN;
  const i = (s.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
}
const ratio = (a, b) => (b > 0 ? a / b : 0);

/** One row: the pooled mean (or the plain mean) and the 10th and 90th percentile of the per-match values. */
function row(name, per, pooled, target, fmt = (v) => v.toFixed(2), judge = 'mean') {
  return { name, mean: pooled ?? mean(per), p10: pct(per, 0.1), p90: pct(per, 0.9), max: Math.max(...per), target, fmt, judge };
}

function summarise(rs) {
  const ok = rs.filter((r) => !r.crash);
  const share = (r, k, phase) => {
    const b = phase === 'in' ? r.shapeIn : r.shapeOut;
    return ratio(b[k], b.samples) * 100;
  };
  const pool = (k, phase) => ratio(sum(ok.map((r) => (phase === 'in' ? r.shapeIn : r.shapeOut)[k])), sum(ok.map((r) => (phase === 'in' ? r.shapeIn : r.shapeOut).samples))) * 100;
  const f1 = (v) => v.toFixed(1);
  return [
    row('goals per match (both teams)', ok.map((r) => r.goals), null, [2, 4]),
    row('shots per match', ok.map((r) => r.shots), null, [14, 22], f1),
    row('shots on target %', ok.map((r) => ratio(r.onTarget, r.shots) * 100), ratio(sum(ok.map((r) => r.onTarget)), sum(ok.map((r) => r.shots))) * 100, [35, 50], f1),
    row('shots that score % (conversion)', ok.map((r) => ratio(r.goals, r.shots) * 100), ratio(sum(ok.map((r) => r.goals)), sum(ok.map((r) => r.shots))) * 100, [12, 22], f1),
    row('passes per match (clearances left out)', ok.map((r) => r.passes), null, null, f1),
    row('passes completed %', ok.map((r) => ratio(r.passesDone, r.passes) * 100), ratio(sum(ok.map((r) => r.passesDone)), sum(ok.map((r) => r.passes))) * 100, [70, 90], f1),
    row('passes per real minute of live play', ok.map((r) => ratio(r.passes, r.possessionSeconds / 60)), ratio(sum(ok.map((r) => r.passes)), sum(ok.map((r) => r.possessionSeconds)) / 60), [15, Infinity], f1),
    row('lofted passes to a teammate per match', ok.map((r) => r.lofted), null, [1, Infinity], f1),
    row('lofted passes arriving %', ok.map((r) => ratio(r.loftedDone, r.lofted) * 100), ratio(sum(ok.map((r) => r.loftedDone)), sum(ok.map((r) => r.lofted))) * 100, null, f1),
    row('clearances per match', ok.map((r) => r.clearances), null, null, f1),
    row('average possession spell (s)', ok.map((r) => ratio(r.spellSeconds, r.spells)), ratio(sum(ok.map((r) => r.spellSeconds)), sum(ok.map((r) => r.spells))), null, f1),
    row('fouls per match', ok.map((r) => r.fouls), null, [2, 6], f1),
    row('yellow cards per match (first cautions; research 11.10: 0.71)', ok.map((r) => r.yellows), null, null),
    row('second yellows per match (shown as a red)', ok.map((r) => r.secondYellows), null, null),
    row('straight red cards per match (research 11.10: 0.03)', ok.map((r) => r.reds), null, null),
    row('offsides per match (research 11.10: about 4 in 90 real minutes, 0 to 3 expected here)', ok.map((r) => r.offsides), null, null, f1),
    row('yellows (first and second) as % of fouls (research 11.9: 17; bar 10 to 25)', ok.map((r) => ratio(r.yellows + r.secondYellows, r.fouls) * 100), ratio(sum(ok.map((r) => r.yellows + r.secondYellows)), sum(ok.map((r) => r.fouls))) * 100, [10, 25], f1),
    row('straight reds as % of fouls (research 11.9: 0.8; bar at most 2)', ok.map((r) => ratio(r.reds, r.fouls) * 100), ratio(sum(ok.map((r) => r.reds)), sum(ok.map((r) => r.fouls))) * 100, [0, 2], f1),
    row('sendings-off per match (a straight red or a second yellow)', ok.map((r) => r.sentOff), null, null),
    row('substitutions per match (both teams)', ok.map((r) => r.subs), null, null, f1),
    row('added time, first half (match minutes as shown; research 11.7: 3.2 to 4.1)', ok.map((r) => r.addedMinutes[0]), null, [3.2, 4.1], f1),
    row('added time, second half (match minutes as shown; research 11.7: 6.5 to 7.5)', ok.map((r) => r.addedMinutes[1]), null, [6.5, 7.5], f1),
    row('added time lost, first half (match minutes, before rounding)', ok.map((r) => r.addedSeconds[0] / 60), null, null, f1),
    row('added time lost, second half (match minutes, before rounding)', ok.map((r) => r.addedSeconds[1] / 60), null, null, f1),
    row('fouls where advantage was played, per match', ok.map((r) => r.advPlayed), null, null),
    row('  of them kept', ok.map((r) => r.advKept), null, null),
    row('  of them called back', ok.map((r) => r.advCalledBack), null, null),
    row('slide tackles per match', ok.map((r) => r.slides), null, null, f1),
    row('fair challenges per match (ball-first slides, standing tackles)', ok.map((r) => r.clean), null, null, f1),
    row('throw-ins per match (research 11.10: 5 to 8)', ok.map((r) => r.throwIns), null, null, f1),
    row('goal kicks per match (research 11.10: 3 to 6)', ok.map((r) => r.goalKicks), null, null, f1),
    row('corners per match (research 11.10: 2 to 5)', ok.map((r) => r.corners), null, null, f1),
    // the ball in the air (Track P, mechanics step 1): research 10.9 has the real figures; per-match basis like the goals and shots
    row('crosses per match (corners included; research 10.9: 23 to 34 in 90 real minutes)', ok.map((r) => r.crosses), null, null, f1),
    row('headers per match (both teams, every header that was a kick)', ok.map((r) => r.headers), null, null, f1),
    row('  headed shots per match', ok.map((r) => r.headerShots), null, null, f1),
    row('  headed goals per match', ok.map((r) => r.headedGoals), null, null),
    row('headed goals as % of goals (research 10.9: 13 to 21)', ok.map((r) => ratio(r.headedGoals, r.goals) * 100), ratio(sum(ok.map((r) => r.headedGoals)), sum(ok.map((r) => r.goals))) * 100, null, f1),
    row('volleys per match (of them shots, goals)', ok.map((r) => r.volleys), null, null, f1),
    row('  volleyed shots per match', ok.map((r) => r.volleyShots), null, null, f1),
    row('  volleyed goals per match', ok.map((r) => r.volleyGoals), null, null),
    row('chest controls per match', ok.map((r) => r.chests), null, null, f1),
    row('thigh controls per match', ok.map((r) => r.thighs), null, null, f1),
    row('duels in the air per match', ok.map((r) => r.airDuels), null, null, f1),
    row('fouls in the air per match', ok.map((r) => r.airFouls), null, null),
    row('  of them from a keeper holding the ball over 8 s', ok.map((r) => r.keeperHoldCorners), null, null),
    row('dropped balls per match', ok.map((r) => r.droppedBalls), null, null),
    row('free kicks per match (from fouls, and indirect from offsides; research 11.10 scaled: about 4)', ok.map((r) => r.freeKicks), null, null, f1),
    row('  of them with a wall (direct, within 30 m of goal)', ok.map((r) => r.freeKickWalls), null, null, f1),
    row('  of them taken quickly (out of range, nobody within 9.15 m)', ok.map((r) => r.freeKickQuick), null, null, f1),
    row('penalties per match (research 11.10: 0.3 real, in 90 minutes)', ok.map((r) => r.penalties), null, null),
    row('penalties scored % (research 11.10: about 80)', ok.map((r) => ratio(r.penaltyGoals, r.penalties) * 100), ratio(sum(ok.map((r) => r.penaltyGoals)), sum(ok.map((r) => r.penalties))) * 100, null, f1),
    row('restarts that went to the opponents (the countdown ran out)', ok.map((r) => r.lateRestarts), null, null),
    row('restarts abandoned (the taker never got the ball: play went on from the spot)', ok.map((r) => r.abandoned), null, null),
    row('goals taken back (a goal directly from a throw-in, or into the taker\'s own goal)', ok.map((r) => r.noDirectGoals), null, null),
    row('restarts where somebody was still too near when the taker was let go', ok.map((r) => r.illegalAtGo), null, null),
    row('seconds from the ball going out to a restart being taken (mean per restart)', ok.map((r) => ratio(r.setupSeconds, r.setupsTaken)), ratio(sum(ok.map((r) => r.setupSeconds)), sum(ok.map((r) => r.setupsTaken))), null),
    row('dead-ball time per match (s)', ok.map((r) => r.deadSeconds), null, null, f1),
    row('longest stuck state (s, per match; Met = the worst match)', ok.map((r) => r.longestStuck), null, [0, 10], f1, 'max'),
    row('longest loose ball at rest (s, per match)', ok.map((r) => r.longestLoose), null, null, f1),
    row('shape in possession: length ok %', ok.map((r) => share(r, 'lengthOk', 'in')), pool('lengthOk', 'in'), [90, 100], f1),
    row('shape in possession: width ok %', ok.map((r) => share(r, 'widthOk', 'in')), pool('widthOk', 'in'), [90, 100], f1),
    row('shape in possession: both ok %', ok.map((r) => share(r, 'bothOk', 'in')), pool('bothOk', 'in'), [90, 100], f1),
    row('shape out of possession: length ok %', ok.map((r) => share(r, 'lengthOk', 'out')), pool('lengthOk', 'out'), [90, 100], f1),
    row('shape out of possession: width ok %', ok.map((r) => share(r, 'widthOk', 'out')), pool('widthOk', 'out'), [90, 100], f1),
    row('shape out of possession: both ok %', ok.map((r) => share(r, 'bothOk', 'out')), pool('bothOk', 'out'), [90, 100], f1),
  ];
}

function render(table, reports, seconds, o) {
  const crashes = reports.filter((r) => r.crash);
  const unfinished = reports.filter((r) => !r.crash && !r.finished);
  const date = new Date().toISOString().slice(0, 10);
  const inTarget = (r) => {
    const v = r.judge === 'max' ? r.max : r.mean;
    return !r.target || (v >= r.target[0] && v <= r.target[1]);
  };
  const range = (t) => (t ? (t[1] === Infinity ? `at least ${t[0]}` : `${t[0]} to ${t[1]}`) : '');
  const lines = [];
  lines.push('# Balance over computer-against-computer matches (Milestone 4)');
  lines.push('');
  lines.push(`Run on ${date} with \`npm run balance\`: ${reports.length} full matches (seeds ${o.from} to ${o.to}), Normal difficulty${o.difficulty ? ` (overridden: ${o.difficulty})` : ''}, 5-minute halves, the full game (brains, ball play, real keepers, added time and the computer's substitutions), in Node, ${seconds.toFixed(0)} s on this machine.${o.tune ? ` Tuning overrides for this run only: ${JSON.stringify(o.tune)}.` : ''}`);
  lines.push('');
  lines.push('"Mean" is the pooled figure for every match (for the percentages, all goals over all shots and so on); 10th and 90th are the percentiles of the 200 per-match values. Both teams are added together in each match. Passes leave out clearances (a clearance is a lofted kick the carrier chose as a clearance); "arrived" means a teammate owned the ball next. Shape: one sample a second with a carrier, the ten outfield players of each team, inside the researched range plus or minus 5 m (research 10.6).');
  lines.push('');
  lines.push('| Measure | Mean | 10th | 90th | Target | Met |');
  lines.push('| --- | ---: | ---: | ---: | --- | --- |');
  for (const r of table) lines.push(`| ${r.name} | ${r.fmt(r.mean)} | ${r.fmt(r.p10)} | ${r.fmt(r.p90)} | ${range(r.target)} | ${r.target ? (inTarget(r) ? 'yes' : 'NO') : ''} |`);
  lines.push('');
  const worst = reports.reduce((a, b) => (b.longestStuck > a.longestStuck ? b : a), reports[0]);
  const stuck = worst.longestStuck;
  lines.push(`Crashes: ${crashes.length}${crashes.length ? ` (${crashes.map((r) => `seed ${r.seed}: ${r.crash}`).join('; ')})` : ''}. Matches that did not reach full time: ${unfinished.length}${unfinished.length ? ` (seeds ${unfinished.map((r) => r.seed).join(', ')})` : ''}. Longest stuck state in any match: ${stuck.toFixed(1)} s, seed ${worst.seed} (bar 10 s). Fouls: called by the referee since Milestone 4, step 1; restarts for a ball out of play (throw-ins, goal kicks, corners, the countdowns and the keeper's 8 seconds) since step 2; free kicks and penalties since step 3 (a foul in the offender's own penalty area is a penalty, any other a direct free kick, with a wall within 30 m of goal); offside since step 4 (an indirect free kick where the man became involved); cards with sending off, added time and substitutions since steps 5 and 6.`);
  const totalGoals = reports.map((r) => r.score[0] + r.score[1]);
  lines.push(`Goal count per match, all 200: ${[0, 1, 2, 3, 4, 5, 6, 7].map((g) => `${g}${g === 7 ? '+' : ''}: ${totalGoals.filter((x) => (g === 7 ? x >= 7 : x === g)).length}`).join(', ')}.`);
  lines.push(`Choices by the carriers over the 200 matches (decisions, both teams): ${JSON.stringify(Object.fromEntries(Object.keys(reports[0]?.chosen ?? {}).map((k) => [k, sum(reports.map((r) => r.chosen[k] ?? 0))])))}.`);
  return lines.join('\n');
}

if (isMainThread) await main();
