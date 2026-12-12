/**
 * Step 7a of Milestone 2 (the speed bar of step 8, plan "Step 8", and the queue's "under 2 ms per frame for 22 players"):
 * - the median time of one 60 Hz step of the movement solver for 22 players is under 2 ms, on varied traces
 *   (walk, jog and sprint, jog circles, a sprint dribble, a jog dribble, a shot, a pass), players of 1.65, 1.80 and
 *   1.95 m, after a warm-up of 120 steps;
 * - the solver keeps nothing between steps: 22 players for 10,000 steps each, with the garbage collector run before and
 *   after, the heap is within 1 MB of where it was (so every array is reused and nothing leaks), and no collector pause
 *   (a PerformanceObserver on 'gc') is over 5 ms. The solver is NOT free of garbage: V8 boxes numbers inside its two
 *   huge functions (solvePose, the kick plan; too big for the optimising compiler), about 4 kB per player per step by
 *   the sampling heap profiler, 5 MB a second for 22 players at 60 Hz, all short-lived (the young-generation collector
 *   takes it back in well under a millisecond). Vitest cannot start node with --expose-gc, so the flag is set at run
 *   time (v8.setFlagsFromString) and the collector fetched from a fresh context.
 * The traces and the views the solver reads are built before the timer starts, so only the solver's own calls are timed.
 */
import { performance, PerformanceObserver } from 'node:perf_hooks';
import v8 from 'node:v8';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { Locomotion, makeDribbleView, makeKickView, makeSkeleton, type DribbleView, type KickView } from '../../src/motion';
import {
  SPEED,
  TRACE_1,
  TRACE_4,
  dribbleTrace,
  fillDribbleView,
  fillKickView,
  kickTrace,
  runTrace,
  type TraceDef,
  type TraceStep,
} from './traces';

const HEIGHTS = [1.65, 1.8, 1.95];
const PLAYERS = 22;
const WARM = 120;
const STEPS = 600;

interface Feed {
  def: TraceDef;
  steps: TraceStep[];
  kview: KickView[];
  dview: DribbleView[];
  height: number;
}

const BASES: TraceDef[] = [
  TRACE_1,
  dribbleTrace({ speed: SPEED.sprint, seconds: 6 }),
  TRACE_4,
  kickTrace({ kind: 'shoot', speed: SPEED.jog, power: 'full' }),
  dribbleTrace({ speed: SPEED.jog, seconds: 6 }),
  kickTrace({ kind: 'pass', speed: SPEED.sprint, power: 'full' }),
];

function feedFor(j: number): Feed {
  const height = HEIGHTS[j % HEIGHTS.length]!;
  const base = BASES[j % BASES.length]!;
  const def: TraceDef = { ...base, height };
  const steps = runTrace(def);
  return {
    def,
    steps,
    height,
    kview: steps.map((s) => fillKickView(s, makeKickView())),
    dview: steps.map((s) => fillDribbleView(s, makeDribbleView())),
  };
}

const feedCache = new Map<string, Feed>();
function players(): { loco: Locomotion; feed: Feed }[] {
  const out: { loco: Locomotion; feed: Feed }[] = [];
  for (let j = 0; j < PLAYERS; j++) {
    const key = `${j % BASES.length}@${HEIGHTS[j % HEIGHTS.length]}`;
    let feed = feedCache.get(key);
    if (!feed) {
      feed = feedFor(j);
      feedCache.set(key, feed);
    }
    out.push({ loco: new Locomotion(makeSkeleton(feed.height)), feed });
  }
  return out;
}

/** One 60 Hz step for every player: trace step `i` (wrapping, with a reset). */
function stepAll(ps: { loco: Locomotion; feed: Feed }[], i: number): void {
  for (let j = 0; j < ps.length; j++) {
    const { loco, feed } = ps[j]!;
    const k = i % feed.steps.length;
    if (k === 0) loco.reset(feed.def.startX, feed.def.startY, feed.def.startHeading);
    const s = feed.steps[k]!;
    loco.setKick(feed.kview[k]!);
    loco.setDribble(feed.dview[k]!);
    loco.step(s.x, s.y, s.heading, s.speed);
  }
}

describe('the movement budget: 22 players', () => {
  it('the median time for one step of all 22 is under 2 ms (600 steps after a 120-step warm-up)', () => {
    const ps = players();
    for (let i = 0; i < WARM; i++) stepAll(ps, i);
    const times = new Float64Array(STEPS);
    for (let i = 0; i < STEPS; i++) {
      const t0 = performance.now();
      stepAll(ps, WARM + i);
      times[i] = performance.now() - t0;
    }
    const sorted = Array.from(times).sort((a, b) => a - b);
    const median = sorted[STEPS >> 1]!;
    const p99 = sorted[Math.floor(STEPS * 0.99)]!;
    console.log(`[step7a] movement solver, 22 players, ${STEPS} steps after ${WARM}: median ${median.toFixed(3)} ms, 99th percentile ${p99.toFixed(3)} ms, worst ${sorted[STEPS - 1]!.toFixed(3)} ms (bar: median under 2 ms)`);
    expect(median).toBeLessThan(2);
  });

  it('keeps nothing between steps: after 22 players x 10,000 steps and a collection, the heap is where it was; the garbage collector pauses are short', async () => {
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc') as unknown;
    expect(typeof gc, 'gc() could not be fetched in this run').toBe('function');
    const collect = gc as () => void;
    const ps = players();
    // warm-up (compiling the code allocates): 2,000 steps, then collect
    for (let i = 0; i < 2000; i++) stepAll(ps, i);
    collect();
    const pauses: number[] = [];
    const obs = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) pauses.push(e.duration);
    });
    obs.observe({ entryTypes: ['gc'] });
    const base = process.memoryUsage().heapUsed;
    for (let i = 0; i < 10000; i++) stepAll(ps, 2000 + i);
    await new Promise((r) => setTimeout(r, 50)); // the observer's entries arrive on the event loop
    obs.disconnect();
    const runs = pauses.length; // only the collections the loop caused, not the one called below
    const worst = runs ? Math.max(...pauses) : 0;
    collect();
    const retained = process.memoryUsage().heapUsed - base;
    console.log(
      `[step7a] allocation check: 22 players x 10,000 steps (220,000 solver steps), gc() run before and after; heap retained after the run ${(retained / 1024).toFixed(0)} kB ` +
        `(bar: under 1024 kB); collector runs during the loop ${runs}, longest pause ${worst.toFixed(2)} ms (bar: under 5 ms). ` +
        `The solver does make short-lived garbage (boxed numbers in its two huge functions, about 4 kB per player per step by the sampling heap profiler); it keeps none of it.`,
    );
    expect(retained).toBeLessThan(1024 * 1024);
    expect(worst).toBeLessThan(5);
  });
});
