/**
 * The numbers of the speed test (src/host/bench.ts) and the plain-text report. Pure: no browser, no three.js, so the tests run in Node.
 * Nothing here collects or sends anything; the text it makes is only shown on the page and copied when the person presses Copy.
 */

/**
 * The fixed match of the speed test: this seed, and the steps played before the measured part (25 seconds of play, no drawing). It must be in
 * open play for the whole measured part, so a change of the simulation can need a new seed: tests/bench-match.test.ts says when.
 */
export const BENCH_SEED = 8; // 8, was 3 then 7 (2026-12-13, Track P: the headers and crosses changed the match; seed 3 is now at a restart in the measured part; Round 7: the ball costs the carrier speed, seed 7 stops in the measured part)
export const PREROLL_STEPS = 1500;

/** The time one frame has at 60 frames a second, in milliseconds. */
export const BUDGET_MS = 1000 / 60;

export interface FrameStats {
  frames: number;
  /** Total time the frames covered, in seconds. */
  seconds: number;
  /** Frames divided by time (not the mean of per-frame rates). */
  avgFps: number;
  avgMs: number;
  medianMs: number;
  /** The 99th percentile frame time: 99 in 100 frames were faster than this. */
  p99Ms: number;
  /** The mean time of the slowest 1 percent of frames (at least one frame), and the same as a rate. */
  slowestPercentMs: number;
  slowestPercentFps: number;
  maxMs: number;
  /** Frames that missed 60 Hz by more than a third of a frame (over 22 ms) and frames over 33.4 ms (below 30 a second). */
  over22: number;
  over33: number;
}

export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[i]!;
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Statistics of a list of frame intervals in milliseconds. An empty list gives zeros. */
export function summarizeFrames(intervalsMs: readonly number[]): FrameStats {
  const n = intervalsMs.length;
  if (n === 0) {
    return { frames: 0, seconds: 0, avgFps: 0, avgMs: 0, medianMs: 0, p99Ms: 0, slowestPercentMs: 0, slowestPercentFps: 0, maxMs: 0, over22: 0, over33: 0 };
  }
  const sorted = intervalsMs.slice().sort((a, b) => a - b);
  let total = 0;
  let over22 = 0;
  let over33 = 0;
  for (const v of sorted) {
    total += v;
    if (v > 22) over22++;
    if (v > 33.4) over33++;
  }
  const worst = Math.max(1, Math.ceil(n * 0.01));
  let tail = 0;
  for (let i = n - worst; i < n; i++) tail += sorted[i]!;
  const tailMs = tail / worst;
  return {
    frames: n,
    seconds: total / 1000,
    avgFps: total > 0 ? (n * 1000) / total : 0,
    avgMs: total / n,
    medianMs: median(sorted),
    p99Ms: percentile(sorted, 0.99),
    slowestPercentMs: tailMs,
    slowestPercentFps: tailMs > 0 ? 1000 / tailMs : 0,
    maxMs: sorted[n - 1]!,
    over22,
    over33,
  };
}

/** Software drawing (no graphics chip): its numbers say nothing about a real machine. */
export function isSoftwareRenderer(name: string): boolean {
  return /swiftshader|llvmpipe|softpipe|software|basic render|mesa offscreen|microsoft basic|virtualbox|vmware|apple software/i.test(name);
}

/** A short browser name and major version from the user agent text. */
export function browserName(ua: string): string {
  const pick = (re: RegExp, name: string): string | null => {
    const m = re.exec(ua);
    return m ? `${name} ${m[1]}` : null;
  };
  return (
    pick(/Edg\/(\d+)/, 'Edge') ??
    pick(/OPR\/(\d+)/, 'Opera') ??
    pick(/Firefox\/(\d+)/, 'Firefox') ??
    pick(/HeadlessChrome\/(\d+)/, 'Chrome (headless)') ??
    pick(/Chrome\/(\d+)/, 'Chrome') ??
    pick(/Version\/(\d+)[\d.]*.*Safari/, 'Safari') ??
    ua.slice(0, 40)
  );
}

/**
 * Time spent in each part, in milliseconds. The match and the movement are given for one simulation step, which is one frame at 60 a
 * second (a faster display runs fewer steps per frame, so a per-frame figure would shrink for no reason); drawing is for one frame.
 */
export interface CostBreakdown {
  /** The match logic (every player's decision, the ball), per step. */
  simMs: number;
  /** The movement solvers and pose copies for the 22 players, per step. */
  moveMs: number;
  /** Everything the page does to draw: camera, crowd, shadows, and handing the scene to the graphics chip. */
  drawMs: number;
}

export interface GpuCost {
  /** False when the browser does not let a page time the graphics chip. */
  available: boolean;
  /** Milliseconds per frame on the graphics chip, in total and for each pass (the scene, the glow, the final picture). Empty when unavailable. */
  totalMs: number;
  passMs: number[];
  /** How many frames were timed. */
  samples: number;
}

export interface SceneCost {
  drawCalls: number;
  triangles: number;
  programs: number;
  textures: number;
  geometries: number;
  textureMB: number;
  geometryMB: number;
  /** Drawing surface and the glow and depth targets, a rough estimate. */
  targetMB: number;
  /** The biggest textures, largest first, as "name or kind WxH about N MB". */
  biggestTextures?: string[];
  /** The drawing surface in pixels, and the pixel ratio the game chose for this level. */
  width: number;
  height: number;
  pixelRatio: number;
}

export interface RunResult {
  level: string;
  /** 'Auto' when the game's own Auto picked the level for this run, 'fixed' when the level was asked for. */
  chosenBy: 'Auto' | 'fixed';
  /** Switches that were off for this run (the cost experiments); empty for a normal run. */
  off: readonly string[];
  frame: FrameStats;
  cpu: CostBreakdown;
  gpu: GpuCost;
  /** Only in a run that waited for the chip after every frame: the milliseconds a frame the page spent waiting for it. */
  waitMs?: number;
  /** Every measured frame's time, only when asked for (to find where a slow frame came from). */
  frameList?: number[];
  scene: SceneCost;
  /** The tab was hidden or the page was left during the run: the numbers cannot be trusted. */
  interrupted: boolean;
  /** Auto's own timings from before the run (milliseconds a frame per level), for the text report. */
  probe?: Partial<Record<string, number>>;
  notes?: readonly string[];
}

export interface Environment {
  chip: string;
  browser: string;
  screen: { width: number; height: number };
  /** The size of the page and its pixel ratio. */
  viewport: { width: number; height: number; dpr: number };
  cores?: number;
  memoryGB?: number;
  software: boolean;
  /** The kind of measurement: a normal run on the visible page. */
  when: string;
}

const f1 = (v: number): string => v.toFixed(1);
const f2 = (v: number): string => v.toFixed(2);

/** Total milliseconds of work per frame on the page's own thread. */
export function cpuTotal(c: CostBreakdown): number {
  return c.simMs + c.moveMs + c.drawMs;
}

/**
 * The busier of the two sides in milliseconds a frame: the page's thread, or the graphics chip when it can be timed. A frame cannot
 * come faster than this, whatever the display's own limit shows.
 */
export function frameCost(r: Pick<RunResult, 'cpu' | 'gpu'>): number {
  return Math.max(cpuTotal(r.cpu), r.gpu.available ? r.gpu.totalMs : 0);
}

/** The share of a 60 frames a second budget (16.7 ms) that is still free, 0 to 100. Below zero is clamped: that level cannot hold 60. */
export function budgetLeftPercent(costMs: number): number {
  return Math.max(0, Math.min(100, Math.round((1 - costMs / BUDGET_MS) * 100)));
}

/** One plain sentence on how it went, from the average and the slowest 1 percent. */
export function verdict(frame: FrameStats): string {
  if (frame.frames === 0) return 'No frames were measured.';
  if (frame.avgFps >= 55 && frame.slowestPercentFps >= 40) return 'Smooth. This level held about 60 frames a second.';
  if (frame.avgFps >= 55) return 'Mostly smooth, with a few slow frames.';
  if (frame.avgFps >= 30) return 'Playable, but not smooth. Frames came slower than 60 a second.';
  return 'Too slow at this level.';
}

/** One paragraph of plain text for one run. */
function runLines(r: RunResult): string[] {
  const out: string[] = [];
  const fr = r.frame;
  out.push(`Level: ${r.level}${r.chosenBy === 'Auto' ? ' (chosen by the game’s Auto setting)' : ''}${r.off.length ? `   switched off: ${r.off.join(', ')}` : ''}`);
  out.push(`Average: ${f1(fr.avgFps)} frames a second (${f2(fr.avgMs)} ms a frame, ${fr.frames} frames in ${f1(fr.seconds)} s)`);
  out.push(`Slowest 1% of frames: ${f1(fr.slowestPercentMs)} ms (${f1(fr.slowestPercentFps)} a second)`);
  out.push(`Longest single frame: ${f1(fr.maxMs)} ms`);
  out.push(`Frames over 22 ms: ${fr.over22}   over 33 ms: ${fr.over33}`);
  out.push(
    `Work per 60 Hz frame, page thread: ${f2(cpuTotal(r.cpu))} ms (match ${f2(r.cpu.simMs)}, players moving ${f2(r.cpu.moveMs)}, drawing ${f2(r.cpu.drawMs)})`,
  );
  out.push(
    r.gpu.available
      ? `Work per frame, graphics chip: ${f2(r.gpu.totalMs)} ms (passes: ${r.gpu.passMs.map(f2).join(' / ')})`
      : 'Work per frame, graphics chip: not measurable in this browser',
  );
  const cost = frameCost(r);
  out.push(`Busiest side: ${f2(cost)} ms of the ${f1(BUDGET_MS)} ms a 60-a-second frame allows (${budgetLeftPercent(cost)}% left)`);
  const s = r.scene;
  out.push(
    `Scene: ${s.drawCalls} draw calls, ${Math.round(s.triangles / 1000)}k triangles, ${s.programs} programs, ${s.textures} textures (about ${f1(s.textureMB)} MB), drawing surface ${s.width}x${s.height} (pixel ratio ${f2(s.pixelRatio)})`,
  );
  if (r.interrupted) out.push('WARNING: the tab was hidden during this run, so these numbers are not reliable. Run it again and keep this tab in front.');
  if (r.notes?.length) for (const n of r.notes) out.push(`Note: ${n}`);
  return out;
}

/** The whole report as plain text, to show and to copy. One run, or one block per level. */
export function formatReport(env: Environment, runs: readonly RunResult[], title = 'Shoot Habibi 2026 speed test'): string {
  const lines: string[] = [title, ''];
  lines.push(`Graphics chip: ${env.chip}${env.software ? '  (SOFTWARE DRAWING: no graphics chip is being used, so these numbers are far lower than a normal machine)' : ''}`);
  lines.push(`Browser: ${env.browser}`);
  lines.push(`Screen: ${env.screen.width} x ${env.screen.height}; page ${env.viewport.width} x ${env.viewport.height} at pixel ratio ${env.viewport.dpr}`);
  if (env.cores || env.memoryGB) lines.push(`Computer: ${env.cores ? `${env.cores} cores` : ''}${env.cores && env.memoryGB ? ', ' : ''}${env.memoryGB ? `${env.memoryGB} GB memory (as the browser reports it)` : ''}`);
  lines.push('');
  runs.forEach((r, i) => {
    if (runs.length > 1) lines.push(`--- ${r.level} ---`);
    lines.push(...runLines(r));
    if (r.probe && Object.keys(r.probe).length > 0) {
      lines.push(`Auto's own test before the run (ms a frame): ${Object.entries(r.probe).map(([k, v]) => `${k} ${f2(v ?? 0)}`).join(', ')}`);
    }
    if (i < runs.length - 1) lines.push('');
  });
  if (runs.length === 1 && runs[0]) lines.push('', verdict(runs[0].frame));
  lines.push('', 'Nothing was collected or sent anywhere. These numbers stay on this page unless you copy and send them yourself.');
  return lines.join('\n');
}
