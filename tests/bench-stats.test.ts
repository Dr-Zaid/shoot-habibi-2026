import { describe, expect, it } from 'vitest';
import {
  BUDGET_MS,
  browserName,
  budgetLeftPercent,
  cpuTotal,
  formatReport,
  frameCost,
  isSoftwareRenderer,
  median,
  percentile,
  summarizeFrames,
  verdict,
  type Environment,
  type RunResult,
} from '../src/host/benchstats';

function run(over: Partial<RunResult> = {}): RunResult {
  return {
    level: 'Ultra',
    chosenBy: 'Auto',
    off: [],
    frame: summarizeFrames([16.7, 16.7, 16.7, 16.7, 33.4]),
    cpu: { simMs: 0.4, moveMs: 0.9, drawMs: 2.1 },
    gpu: { available: true, totalMs: 5.5, passMs: [4, 0.5, 1], samples: 100 },
    scene: { drawCalls: 190, triangles: 640_000, programs: 22, textures: 31, geometries: 80, textureMB: 24.5, geometryMB: 9, targetMB: 100, width: 2880, height: 1620, pixelRatio: 2 },
    interrupted: false,
    ...over,
  };
}

const env: Environment = {
  chip: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Max, Unspecified Version)',
  browser: 'Chrome 156',
  screen: { width: 1512, height: 982 },
  viewport: { width: 1440, height: 810, dpr: 2 },
  cores: 10,
  software: false,
  when: 'on this page',
};

describe('frame statistics', () => {
  it('summarizes a steady 60 a second run', () => {
    const s = summarizeFrames(Array.from({ length: 600 }, () => 1000 / 60));
    expect(s.frames).toBe(600);
    expect(s.avgFps).toBeCloseTo(60, 6);
    expect(s.seconds).toBeCloseTo(10, 6);
    expect(s.maxMs).toBeCloseTo(1000 / 60, 9);
    expect(s.slowestPercentMs).toBeCloseTo(1000 / 60, 9);
    expect(s.over22).toBe(0);
  });

  it('finds the slowest one percent and the longest frame', () => {
    // 200 frames of 10 ms and 2 of 100 ms: the slowest 1% of 202 frames is 3 frames (rounded up): 100, 100, 10
    const frames = [...Array.from({ length: 200 }, () => 10), 100, 100];
    const s = summarizeFrames(frames);
    expect(s.maxMs).toBe(100);
    expect(s.slowestPercentMs).toBeCloseTo((100 + 100 + 10) / 3, 9);
    expect(s.slowestPercentFps).toBeCloseTo(1000 / ((100 + 100 + 10) / 3), 9);
    expect(s.over33).toBe(2);
    // the average rate is frames over time, not the mean of the rates
    expect(s.avgFps).toBeCloseTo((202 * 1000) / (2000 + 200), 9);
  });

  it('keeps one frame as its own slowest one percent', () => {
    const s = summarizeFrames([20]);
    expect(s.slowestPercentMs).toBe(20);
    expect(s.p99Ms).toBe(20);
  });

  it('gives zeros for no frames, never NaN', () => {
    const s = summarizeFrames([]);
    expect(Object.values(s).every(v => v === 0)).toBe(true);
  });

  it('does not reorder the caller’s list', () => {
    const input = [30, 10, 20];
    summarizeFrames(input);
    expect(input).toEqual([30, 10, 20]);
  });

  it('computes percentiles and medians', () => {
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.5)).toBe(5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.99)).toBe(10);
    expect(percentile([], 0.5)).toBe(0);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBe(0);
  });
});

describe('software drawing and browser names', () => {
  it('recognises drawing without a graphics chip', () => {
    for (const name of [
      'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
      'llvmpipe (LLVM 15.0.7, 256 bits)',
      'Microsoft Basic Render Driver',
      'Google SwiftShader',
    ]) expect(isSoftwareRenderer(name), name).toBe(true);
  });

  it('does not take real chips for software', () => {
    for (const name of [
      'ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Max, Unspecified Version)',
      'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)',
      'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)',
      'Mali-G78',
    ]) expect(isSoftwareRenderer(name), name).toBe(false);
  });

  it('names the browser', () => {
    expect(browserName('Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36')).toBe('Chrome 156');
    expect(browserName('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/150.0.0.0 Safari/537.36 Edg/150.0.0.0')).toBe('Edge 150');
    expect(browserName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0')).toBe('Firefox 140');
    expect(browserName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Safari/605.1.15')).toBe('Safari 18');
    expect(browserName('Mozilla/5.0 HeadlessChrome/156.0.0.0 Safari/537.36')).toBe('Chrome (headless) 156');
  });
});

describe('cost and budget', () => {
  it('adds the page thread work and takes the busier side', () => {
    const r = run();
    expect(cpuTotal(r.cpu)).toBeCloseTo(3.4, 9);
    expect(frameCost(r)).toBeCloseTo(5.5, 9);
    expect(frameCost(run({ gpu: { available: false, totalMs: 0, passMs: [], samples: 0 } }))).toBeCloseTo(3.4, 9);
  });

  it('says how much of the 16.7 ms is left, clamped to 0..100', () => {
    expect(budgetLeftPercent(0)).toBe(100);
    expect(budgetLeftPercent(BUDGET_MS / 2)).toBe(50);
    expect(budgetLeftPercent(BUDGET_MS)).toBe(0);
    expect(budgetLeftPercent(40)).toBe(0);
  });

  it('gives a plain verdict', () => {
    expect(verdict(summarizeFrames(Array.from({ length: 100 }, () => 16.7)))).toMatch(/^Smooth/);
    expect(verdict(summarizeFrames(Array.from({ length: 100 }, () => 40)))).toMatch(/^Too slow/);
    expect(verdict(summarizeFrames(Array.from({ length: 100 }, () => 25)))).toMatch(/^Playable/);
    expect(verdict(summarizeFrames([]))).toMatch(/No frames/);
  });
});

describe('the text report', () => {
  it('has every number a friend should send back, and says nothing is sent', () => {
    const text = formatReport(env, [run()]);
    expect(text).toContain('Graphics chip: ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Max');
    expect(text).toContain('Browser: Chrome 156');
    expect(text).toContain('Screen: 1512 x 982; page 1440 x 810 at pixel ratio 2');
    expect(text).toContain('Level: Ultra (chosen by the game’s Auto setting)');
    expect(text).toMatch(/Average: \d+\.\d frames a second/);
    expect(text).toMatch(/Slowest 1% of frames: \d+\.\d ms/);
    expect(text).toMatch(/Longest single frame: 33\.4 ms/);
    expect(text).toContain('graphics chip: 5.50 ms');
    expect(text).toContain('190 draw calls, 640k triangles');
    expect(text).toContain('Nothing was collected or sent anywhere');
    expect(text).not.toMatch(/NaN|undefined|Infinity/);
  });

  it('says so when the graphics chip cannot be timed and when the tab was hidden', () => {
    const text = formatReport(env, [run({ gpu: { available: false, totalMs: 0, passMs: [], samples: 0 }, interrupted: true })]);
    expect(text).toContain('graphics chip: not measurable in this browser');
    expect(text).toContain('WARNING: the tab was hidden');
  });

  it('flags software drawing', () => {
    const text = formatReport({ ...env, chip: 'Google SwiftShader', software: true }, [run()]);
    expect(text).toContain('SOFTWARE DRAWING');
  });

  it('writes one block for each level when several ran', () => {
    const text = formatReport(env, [run({ level: 'Low' }), run({ level: 'High' })]);
    expect(text).toContain('--- Low ---');
    expect(text).toContain('--- High ---');
  });

  it('lists what was switched off and what Auto saw', () => {
    const text = formatReport(env, [run({ off: ['crowd', 'ao'], probe: { Low: 4.1, Medium: 5.2 } })]);
    expect(text).toContain('switched off: crowd, ao');
    expect(text).toContain('Auto\'s own test before the run (ms a frame): Low 4.10, Medium 5.20');
  });
});
