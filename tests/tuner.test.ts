import { describe, expect, it } from 'vitest';
import { guessLevel } from '../src/ui/chip';
import { SCALES, Tuner } from '../src/ui/tuner';

/** What a full-size picture costs the chip at each level, for a chip of strength 1 (ms), and how wide it is. */
const COST = [3, 4, 6, 14, 24];
const WIDTH = [1008, 1296, 1620, 2160, 2880];
/** A fence opens this much later than the chip gets there (on the test Mac a single fence read 13.6 ms for a picture its timer puts at 4 to 6). */
const FENCE_LATE = 9;

interface Machine {
  /** The chip is this many times slower (a number, or it changes with time in seconds). */
  slow: number | ((t: number) => number);
  hz?: number;
  /** Time the page itself needs a frame (ms), and whether a fence can be read at all. */
  page?: number;
  fence?: boolean;
  level?: number;
  locked?: boolean;
  hiccup?: (frame: number) => number;
}

/** Plays a machine: the chip draws pictures one after another, the screen shows at its own beat, the page may be two pictures ahead. */
function play(m: Machine, seconds: number) {
  const level = m.level ?? 4;
  const tuner = new Tuner({ levels: 5, level, width: l => WIDTH[l]!, floor: l => (l ? 0.5 : 0.69), ...(m.locked ? { lowest: level, highest: level } : {}) });
  const beat = 1000 / (m.hz ?? 60);
  const changes: { t: number; level: number; step: number; up: boolean }[] = [];
  const log: { t: number; ms: number; level: number; step: number; busy: number }[] = [];
  let now = 0;
  let chipFree = 0;
  const done: number[] = [];
  const reports: { at: number; ms: number; waited: number }[] = [];
  for (let i = 0; now < seconds * 1000; i++) {
    const t = now / 1000;
    for (const r of reports.filter(r => r.at <= now)) tuner.chip(r.ms, r.waited);
    reports.splice(0, reports.length, ...reports.filter(r => r.at > now));
    const was = { level: tuner.level, step: tuner.step };
    if (tuner.frame(now)) changes.push({ t, level: tuner.level, step: tuner.step, up: tuner.level > was.level || (tuner.level === was.level && tuner.step < was.step) });
    const cost = COST[tuner.level]! * tuner.scale ** 2 * (typeof m.slow === 'number' ? m.slow : m.slow(t));
    const ready = now + (m.page ?? 1);
    const starts = Math.max(chipFree, ready);
    chipFree = starts + cost;
    done.push(chipFree);
    // two fences, before and after the picture, each opening late: the gap is the work, the first one's lateness the line
    if (m.fence !== false && i % 3 === 0) reports.push({ at: chipFree + FENCE_LATE, ms: cost, waited: starts - ready + FENCE_LATE });
    // the next frame: at a beat, once the page is done and no more than two pictures wait
    const waits = Math.max(ready, done[done.length - 3] ?? 0) + (m.hiccup?.(i) ?? 0);
    const next = Math.max(now + beat, Math.ceil(waits / beat - 1e-6) * beat);
    log.push({ t, ms: next - now, level: tuner.level, step: tuner.step, busy: chipFree - now });
    now = next;
  }
  const fps = (from: number, to: number) => {
    const part = log.filter(r => r.t >= from && r.t < to);
    return (1000 * part.length) / part.reduce((a, r) => a + r.ms, 0);
  };
  return { tuner, changes, log, fps };
}

describe('the tuner', () => {
  it('leaves a fast machine alone', () => {
    const r = play({ slow: 0.3 }, 60);
    expect(r.changes).toEqual([]);
    expect([r.tuner.level, r.tuner.step]).toEqual([4, 0]);
  });

  it('keeps 60 on a slower chip with fewer pixels and the same level, within two seconds', () => {
    const r = play({ slow: t => (t < 5 ? 0.5 : 1.6) }, 40);
    expect(r.tuner.level).toBe(4);
    expect(r.tuner.scale).toBeLessThan(0.75);
    expect(r.fps(7, 40)).toBeGreaterThan(58.5);
  });

  it('gives the pixels back when there is room again, one small step at a time', () => {
    const r = play({ slow: t => (t > 5 && t < 15 ? 2 : 0.3) }, 60);
    expect(r.tuner.step).toBe(0);
    for (const [i, c] of r.changes.entries()) if (c.up) expect((r.changes[i - 1]?.step ?? 0) - c.step).toBeLessThanOrEqual(2);
    expect(r.fps(18, 60)).toBeGreaterThan(59);
  });

  it('does not pump: a chip at its limit settles', () => {
    for (const slow of [0.75, 0.85, 1, 1.15, 1.3, 1.7]) for (const fence of [true, false]) {
      const r = play({ slow, fence }, 240);
      const late = r.changes.filter(c => c.t > 120);
      expect(late.length, `slow ${slow}, fence ${fence}: ${JSON.stringify(late)}`).toBeLessThanOrEqual(4);
      expect(r.fps(10, 240)).toBeGreaterThan(57);
    }
  });

  it('drops a level only at the smallest size, and lands on about as many pixels', () => {
    const r = play({ slow: 8 }, 40);
    expect(r.tuner.level).toBeLessThan(4);
    let last = { level: 4, step: 0 };
    for (const c of r.changes) {
      if (c.level < last.level) {
        expect(WIDTH[last.level]! * SCALES[last.step]!).toBeLessThanOrEqual(WIDTH[last.level]! * 0.501);
        expect(WIDTH[c.level]! * SCALES[c.step]!).toBeLessThanOrEqual(WIDTH[last.level]! * SCALES[last.step]! * 1.04);
      }
      last = c;
    }
    expect(r.fps(15, 40)).toBeGreaterThan(55);
  });

  it('climbs from a guess that was too low, within seconds', () => {
    const r = play({ slow: 0.15, level: 1 }, 40);
    expect([r.tuner.level, r.tuner.step]).toEqual([4, 0]);
    expect(r.changes[0]!.t).toBeLessThan(4);
  });

  it('is not fooled by a battery saver at 30 a second, a 50 Hz screen or a busy page', () => {
    for (const m of [{ slow: 0.4, hz: 30 }, { slow: 0.55, hz: 30 }, { slow: 0.4, hz: 50 }, { slow: 0.15, page: 25 }] as Machine[]) expect(play(m, 60).changes).toEqual([]);
  });

  it('aims at 60, not at more, on quick screens', () => {
    for (const hz of [75, 120, 144, 240]) {
      const r = play({ slow: 0.55, hz }, 40);
      expect(r.tuner.level).toBe(4);
      expect(r.tuner.step).toBeLessThanOrEqual(1);
      const weak = play({ slow: 1.6, hz }, 60);
      expect(weak.tuner.level).toBe(4);
      expect(weak.fps(10, 60)).toBeGreaterThan(57);
    }
  });

  it('keeps the level a person picked', () => {
    const r = play({ slow: 12, locked: true }, 30);
    expect(r.tuner.level).toBe(4);
    expect(r.tuner.scale).toBe(0.5);
  });

  it('ignores single hiccups, and a hidden tab', () => {
    expect(play({ slow: 0.5, hiccup: i => (i % 90 === 50 ? 45 : 0) }, 60).changes).toEqual([]);
    expect(play({ slow: 0.5, hiccup: i => (i % 200 === 150 ? 4000 : 0) }, 60).changes).toEqual([]);
  });

  it('starts counting again after a pause without changing anything', () => {
    const r = play({ slow: 1.6 }, 20);
    const { level, step } = r.tuner;
    r.tuner.pause();
    for (let i = 0; i < 10; i++) r.tuner.frame(1e6 + i * 90);
    r.tuner.pause();
    expect([r.tuner.level, r.tuner.step]).toEqual([level, step]);
  });
});

/** Feeds frames straight to a tuner: `gaps` gives the time to the next frame (ms) for each frame, `chip` what a fence read for it (null: none came back). */
function feed(tuner: Tuner, from: number, seconds: number, gap: (i: number) => number, chip: (i: number) => number | null = () => null) {
  let now = from;
  const levels: { t: number; level: number; step: number }[] = [];
  for (let i = 0; now < from + seconds * 1000; i++) {
    const reading = chip(i);
    if (reading !== null) tuner.chip(reading, 10);
    const before = `${tuner.level}/${tuner.step}`;
    tuner.frame(now);
    if (`${tuner.level}/${tuner.step}` !== before) levels.push({ t: (now - from) / 1000, level: tuner.level, step: tuner.step });
    now += gap(i);
  }
  return { now, levels };
}
const fresh = (levelAt = 4) => new Tuner({ levels: 5, level: levelAt, width: l => WIDTH[l]!, floor: l => (l ? 0.5 : 0.69) });
/** A frame time that sits on the edge of the stall limit: 250.1, 249.9 as the browser reports them. */
const edge = (i: number): number => (i % 2 ? 249.9 : 250.1);
/** A healthy second at 60 a second, with the chip reading 4.6 ms every third frame. */
const healthy = (tuner: Tuner, seconds = 3) => feed(tuner, 0, seconds, () => 1000 / 60, i => (i % 3 === 0 ? 4.6 : null));

describe('a sustained stall', () => {
  it('lowers a quiet-looking chip reading that is stale: 4 a second, no new fence, Ultra goes down to Minimum', () => {
    const tuner = fresh();
    const warm = healthy(tuner);
    expect(tuner.busy).toBeLessThan(6);
    const stall = feed(tuner, warm.now, 14, edge);
    expect(tuner.level).toBe(0);
    expect(stall.levels.at(-1)!.t).toBeLessThan(9);
    expect(tuner.busy).toBeNull();
  });

  it('lowers it though the fences keep saying the chip needs 4.6 ms', () => {
    const tuner = fresh();
    const warm = healthy(tuner);
    const stall = feed(tuner, warm.now, 14, edge, i => (i % 3 === 0 ? 4.6 : null));
    expect(tuner.level).toBe(0);
    expect(stall.levels.at(-1)!.t).toBeLessThan(9);
  });

  it('counts frames of exactly the edge of the gap limit, not as hidden tabs that never add up', () => {
    const tuner = fresh();
    healthy(tuner);
    const stall = feed(tuner, 3000, 8, i => (i % 2 ? 249.9 : 250.1));
    expect(stall.levels.length).toBeGreaterThan(0);
    expect(tuner.step).toBeGreaterThan(0);
  });

  it('forgets a chip reading no fence has renewed', () => {
    const tuner = fresh();
    const warm = healthy(tuner);
    expect(tuner.busy).not.toBeNull();
    feed(tuner, warm.now, 2, () => 1000 / 60);
    expect(tuner.busy).toBeNull();
    expect(tuner.queue).toBeNull();
  });

  it('keeps the level a person picked, and moves only the pixels', () => {
    const tuner = new Tuner({ levels: 5, level: 4, lowest: 4, highest: 4, width: l => WIDTH[l]!, floor: l => (l ? 0.5 : 0.69) });
    const warm = healthy(tuner);
    feed(tuner, warm.now, 14, edge);
    expect(tuner.level).toBe(4);
    expect(tuner.scale).toBe(0.5);
  });

  it('stops dropping once the picture plays again, and climbs back when the stall is over', () => {
    const tuner = fresh();
    const warm = healthy(tuner);
    const stall = feed(tuner, warm.now, 12, edge);
    const down = tuner.level;
    expect(down).toBe(0);
    const calm = feed(tuner, stall.now, 60, () => 1000 / 60, i => (i % 3 === 0 ? 3 : null));
    expect(tuner.level).toBeGreaterThan(down);
    // no more than one climb at a time, never a fall again
    for (let i = 1; i < calm.levels.length; i++) expect(calm.levels[i]!.level).toBeGreaterThanOrEqual(calm.levels[i - 1]!.level);
  });

  it('does not take a slow frame, a garbage collection or a short burst for a stall', () => {
    const cases: [string, (i: number) => number][] = [
      ['one 250 ms frame', i => (i === 400 ? 250 : 1000 / 60)],
      ['one 900 ms frame', i => (i === 400 ? 900 : 1000 / 60)],
      ['a 120 ms frame every two seconds', i => (i % 120 === 60 ? 120 : 1000 / 60)],
      ['three 150 ms frames in a row, once', i => (i >= 400 && i < 403 ? 150 : 1000 / 60)],
    ];
    for (const [name, gap] of cases) {
      const tuner = fresh();
      const r = feed(tuner, 0, 30, gap, i => (i % 3 === 0 ? 4.6 : null));
      expect(r.levels, name).toEqual([]);
      expect([tuner.level, tuner.step], name).toEqual([4, 0]);
    }
  });

  it('still excuses slow frames with an idle chip when it is a saver or a slow screen, even for a long time', () => {
    for (const ms of [33.4, 40]) {
      const tuner = fresh();
      const r = feed(tuner, 0, 60, () => ms, i => (i % 3 === 0 ? 4.6 : null));
      expect(r.levels, `${ms} ms`).toEqual([]);
    }
  });
});

describe('the first guess', () => {
  it.each([
    ['ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Max, Unspecified Version)', 4],
    ['ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)', 3],
    ['Apple GPU', 3],
    ['ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Laptop GPU (0x00002520) Direct3D11 vs_5_0 ps_5_0, D3D11)', 4],
    ['ANGLE (NVIDIA, NVIDIA GeForce RTX 5070 Ti (0x00002C05) Direct3D11 vs_5_0 ps_5_0, D3D11)', 4],
    ['ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 (0x00002507) Direct3D11 vs_5_0 ps_5_0, D3D11)', 3],
    ['ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 (0x00001F82) Direct3D11 vs_5_0 ps_5_0, D3D11)', 3],
    ['NVIDIA GeForce GTX 980, or similar', 3],
    ['ANGLE (NVIDIA, NVIDIA GeForce MX250 (0x00001D13) Direct3D11 vs_5_0 ps_5_0, D3D11)', 2],
    ['ANGLE (AMD, AMD Radeon RX 6600 (0x000073FF) Direct3D11 vs_5_0 ps_5_0, D3D11)', 4],
    ['ANGLE (AMD, AMD Radeon RX 580 2048SP (0x00006FDF) Direct3D11 vs_5_0 ps_5_0, D3D11)', 3],
    ['ANGLE (AMD, AMD Radeon 780M Graphics (0x000015BF) Direct3D11 vs_5_0 ps_5_0, D3D11)', 3],
    ['ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001638) Direct3D11 vs_5_0 ps_5_0, D3D11)', 2],
    ['ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x000046A6) Direct3D11 vs_5_0 ps_5_0, D3D11)', 2],
    ['ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00003EA0) Direct3D11 vs_5_0 ps_5_0, D3D11)', 1],
    ['ANGLE (Intel, Intel(R) HD Graphics 4600 (0x00000416) Direct3D11 vs_5_0 ps_5_0, D3D11)', 0],
    ['ANGLE (Intel, Intel(R) Arc(TM) Graphics (0x00007D55) Direct3D11 vs_5_0 ps_5_0, D3D11)', 3],
    ['ANGLE (Intel, Intel(R) Arc(TM) B580 Graphics (0x0000E20B) Direct3D11 vs_5_0 ps_5_0, D3D11)', 4],
    ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)', 0],
    ['something nobody has heard of', 2],
  ])('%s', (name, level) => expect(guessLevel(name, 8)).toBe(level));
});
