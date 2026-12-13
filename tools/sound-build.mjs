// Builds the finished crowd and whistle files in public/assets/sound/ from the raw recordings (which are not in the repository).
// Usage: node tools/sound-build.mjs <folder with the raw recordings> [output folder] [--free-only]
//   --free-only leaves out the one recording that asks for a credit (the CC BY stadium crowd), so every file is CC0 or public domain.
// The raw files and where each one comes from are listed in public/assets/sound/LICENCES.txt. Needs ffmpeg. No other dependency.
//
// The idea: nothing is used as it was recorded. A short real reaction (an "ohhh", a cheer, a roar) is layered many times over itself at
// slightly different pitches, moments and places, then put into the echo of a big open bowl. A few voices become a stand of people, and
// any single word becomes impossible to make out. The random numbers are seeded, so the same raw files give the same output.
//
// Loops: MP3 adds a little silence at the start, and each browser trims it differently. So a loop file is never looped end to start: it
// holds a signal that repeats itself exactly every `loop` seconds, plus a margin on both sides. Any stretch of that length inside the
// file is then a seamless loop, wherever the decoder starts it (src/audio/files.ts carries the same lengths).
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

const FREE_ONLY = process.argv.includes('--free-only');
const [RAW, out] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const OUT = out ?? join(import.meta.dirname, '..', 'public', 'assets', 'sound');
if (!RAW) {
  console.error('usage: node tools/sound-build.mjs <raw folder> [output folder]');
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });
const SR = 44100;

const FILES = {
  murmur: '360703_eguobyte_large_crowd_medium_distance_stereo.wav',
  stadium: 'WWS_FootballAustriavs.Sweden.ogg',
  applause: 'Sound_Effects_Applause_after_a_concert.ogg',
  ohhh: 'Ohhh_ahhh.ogg',
  hurray: 'Hurray.ogg',
  fireworks: 'Fireworks_end_of_act_applause.ogg',
  whistle: '218318_splicesound_referee_whistle_blow_gymnasium.wav',
};

// ------------------------------------------------------------------ small signal tools (a sound is [left, right], Float32Array each)

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gauss = (r) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const db = (d) => 10 ** (d / 20);
const n = (seconds) => Math.round(seconds * SR);
const silence = (seconds) => [new Float32Array(n(seconds)), new Float32Array(n(seconds))];

/** A stretch of a raw file, as stereo floats. */
function take(name, from, seconds) {
  const path = join(RAW, FILES[name]);
  if (!existsSync(path)) throw new Error(`missing raw file ${path}`);
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(from), '-t', String(seconds), '-i', path, '-f', 'f32le', '-ac', '2', '-ar', String(SR), '-'], { maxBuffer: 1 << 28 });
  const f = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
  const out = [new Float32Array(f.length / 2), new Float32Array(f.length / 2)];
  for (let i = 0; i < f.length / 2; i++) {
    out[0][i] = f[2 * i];
    out[1][i] = f[2 * i + 1];
  }
  return out;
}

/** Second-order filter (the usual cookbook forms), each channel on its own. */
function filter(s, type, freq, q = 0.707, gainDb = 0) {
  const w = (2 * Math.PI * freq) / SR;
  const c = Math.cos(w);
  const al = Math.sin(w) / (2 * q);
  const A = 10 ** (gainDb / 40);
  let b;
  let a;
  if (type === 'lp') [b, a] = [[(1 - c) / 2, 1 - c, (1 - c) / 2], [1 + al, -2 * c, 1 - al]];
  else if (type === 'hp') [b, a] = [[(1 + c) / 2, -(1 + c), (1 + c) / 2], [1 + al, -2 * c, 1 - al]];
  else [b, a] = [[1 + al * A, -2 * c, 1 - al * A], [1 + al / A, -2 * c, 1 - al / A]];
  return s.map((x) => {
    const y = new Float32Array(x.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) {
      const v = (b[0] * x[i] + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2) / a[0];
      x2 = x1; x1 = x[i]; y2 = y1; y1 = v;
      y[i] = v;
    }
    return y;
  });
}

/**
 * Adds `src` into `dst` at `at` seconds, played at `rate` (and ending at `rateEnd`, so a voice can fall), with a gain, a place from left
 * (-1) to right (1) and short fades so no copy starts or ends with a click.
 */
function add(dst, src, { at = 0, rate = 1, rateEnd = rate, gain = 1, pan = 0, fadeIn = 0.03, fadeOut = 0.12, flip = false } = {}) {
  const len = src[0].length;
  const outLen = Math.floor((len - 3) / ((rate + rateEnd) / 2));
  const gl = gain * Math.cos(((pan + 1) * Math.PI) / 4) * Math.SQRT2;
  const gr = gain * Math.sin(((pan + 1) * Math.PI) / 4) * Math.SQRT2;
  const start = n(at);
  const fi = Math.max(1, n(fadeIn));
  const fo = Math.max(1, n(fadeOut));
  const [A, B] = flip ? [src[1], src[0]] : src;
  let pos = 1;
  for (let i = 0; i < outLen; i++) {
    const k = pos | 0;
    const t = pos - k;
    pos += rate + ((rateEnd - rate) * i) / outLen;
    if (k + 2 >= len) break;
    const j = start + i;
    if (j < 0) continue;
    if (j >= dst[0].length) break;
    const w = Math.min(1, i / fi, (outLen - i) / fo);
    const e = w * w * (3 - 2 * w);
    const cub = (x) => {
      const p0 = x[k - 1], p1 = x[k], p2 = x[k + 1], p3 = x[k + 2];
      return p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
    };
    dst[0][j] += gl * e * cub(A);
    dst[1][j] += gr * e * cub(B);
  }
}

/** A stand full of people from a few: `copies` of `src`, each at its own moment, pitch and place. */
function multiply(dst, src, r, { copies, at = 0, spread = 0.06, lo = 0.8, hi = 1.2, fall = 1, gain = 1, width = 0.9, fadeIn = 0.03, fadeOut = 0.15 }) {
  const g = gain / Math.sqrt(copies);
  for (let i = 0; i < copies; i++) {
    const rate = lo * (hi / lo) ** r();
    add(dst, src, { at: Math.max(0, at + Math.abs(gauss(r)) * spread), rate, rateEnd: rate * fall, gain: g * db(gauss(r) * 2.5), pan: (r() * 2 - 1) * width, flip: r() < 0.5, fadeIn, fadeOut });
  }
}

/** In-place radix-2 FFT. */
function fft(re, im, inverse) {
  const N = re.length;
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    for (let k = 0; k < len / 2; k++) {
      const wr = Math.cos(ang * k), wi = Math.sin(ang * k);
      for (let i = k; i < N; i += len) {
        const j = i + len / 2;
        const xr = re[j] * wr - im[j] * wi, xi = re[j] * wi + im[j] * wr;
        re[j] = re[i] - xr; im[j] = im[i] - xi;
        re[i] += xr; im[i] += xi;
      }
    }
  }
  if (inverse) for (let i = 0; i < N; i++) { re[i] /= N; im[i] /= N; }
}
function convolve(x, h) {
  let N = 1;
  while (N < x.length + h.length) N <<= 1;
  const a = new Float64Array(N), b = new Float64Array(N), c = new Float64Array(N), d = new Float64Array(N);
  a.set(x); c.set(h);
  fft(a, b, false); fft(c, d, false);
  for (let i = 0; i < N; i++) {
    const r = a[i] * c[i] - b[i] * d[i];
    b[i] = a[i] * d[i] + b[i] * c[i];
    a[i] = r;
  }
  fft(a, b, true);
  return Float32Array.from(a.subarray(0, x.length));
}

/** The echo of an open bowl: noise that dies away over `seconds`, duller as it goes, different left and right. */
function bowl(seed, seconds = 1.6) {
  const r = rng(seed);
  let ir = [0, 1].map(() => {
    const h = new Float32Array(n(seconds));
    for (let i = n(0.018); i < h.length; i++) h[i] = gauss(r) * Math.exp((-5.5 * i) / h.length);
    return h;
  });
  ir = filter(filter(ir, 'lp', 3800), 'hp', 180);
  const e = Math.sqrt(ir[0].reduce((s, v) => s + v * v, 0));
  return ir.map((h) => h.map((v) => v / e));
}
const BOWL = bowl(7);
function echo(s, wet, tail = 0) {
  const x = s.map((c) => { const y = new Float32Array(c.length + n(tail)); y.set(c); return y; });
  return x.map((c, ch) => { const w = convolve(c, BOWL[ch]); return c.map((v, i) => v * (1 - wet * 0.5) + w[i] * wet); });
}

/** Multiplies by a curve through [second, level] points (smooth between them). */
function shape(s, points) {
  return s.map((x) => {
    const y = new Float32Array(x.length);
    let k = 0;
    for (let i = 0; i < x.length; i++) {
      const t = i / SR;
      while (k < points.length - 2 && t > points[k + 1][0]) k++;
      const [t0, v0] = points[k], [t1, v1] = points[k + 1];
      const u = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
      y[i] = x[i] * (v0 + (v1 - v0) * u * u * (3 - 2 * u));
    }
    return y;
  });
}

/** Evens out slow changes of loudness (a bed must not breathe by itself): divides by a smoothed level, `amount` of the way. */
function level(s, seconds, amount) {
  const len = s[0].length;
  const k = Math.exp(-1 / (seconds * SR));
  const p = new Float64Array(len);
  let m = 0;
  let total = 0;
  for (let i = 0; i < len; i++) total += s[0][i] ** 2 + s[1][i] ** 2;
  const mean = total / len;
  m = mean;
  for (let i = 0; i < len; i++) p[i] = m = m * k + (s[0][i] ** 2 + s[1][i] ** 2) * (1 - k);
  m = mean;
  for (let i = len - 1; i >= 0; i--) p[i] = m = m * k + p[i] * (1 - k);
  return s.map((x) => x.map((v, i) => v * (mean / (p[i] + mean * 0.02)) ** (amount / 2)));
}

/** Takes the edge off short spikes (a clap by the microphone, a firecracker): whatever jumps above `room` times the level around it is pulled down. */
function soften(s, room = 1.6) {
  const len = s[0].length;
  const at = (i) => Math.max(Math.abs(s[0][i]), Math.abs(s[1][i]));
  const W = n(0.12), F = n(0.002);
  const sum = new Float64Array(len + 1);
  for (let i = 0; i < len; i++) sum[i + 1] = sum[i] + at(i) ** 2;
  const rms = (i, w) => { const a = Math.max(0, i - w), b = Math.min(len, i + w + 1); return Math.sqrt((sum[b] - sum[a]) / (b - a)); };
  const g = new Float32Array(len);
  for (let i = 0; i < len; i++) g[i] = Math.min(1, (room * rms(i, W)) / (rms(i, F) + 1e-9));
  const acc = new Float64Array(len + 1);
  for (let i = 0; i < len; i++) acc[i + 1] = acc[i] + g[i];
  return s.map((x) => x.map((v, i) => { const a = Math.max(0, i - F), b = Math.min(len, i + F + 1); return (v * (acc[b] - acc[a])) / (b - a); }));
}

/** Turns the first `seconds` + `cross` of a sound into one that repeats exactly every `seconds`, with `margin` more on both sides. */
const MARGIN = 0.25;
function loopable(s, seconds, cross = 2.5) {
  const L = n(seconds), X = n(cross), M = n(MARGIN);
  if (s[0].length < L + X) throw new Error(`loop needs ${seconds + cross} s, has ${(s[0].length / SR).toFixed(1)}`);
  return s.map((x) => {
    const p = new Float32Array(L);
    for (let i = 0; i < L; i++) p[i] = i < X ? x[i] * Math.sin((Math.PI / 2) * (i / X)) + x[L + i] * Math.cos((Math.PI / 2) * (i / X)) : x[i];
    const y = new Float32Array(L + 2 * M);
    for (let i = 0; i < y.length; i++) y[i] = p[(i - M + L) % L];
    return y;
  });
}

const interleave = (s, mono) => {
  const N = s[0].length;
  const f = new Float32Array(mono ? N : 2 * N);
  for (let i = 0; i < N; i++) if (mono) f[i] = (s[0][i] + s[1][i]) / 2; else { f[2 * i] = s[0][i]; f[2 * i + 1] = s[1][i]; }
  return Buffer.from(f.buffer);
};
const pcm = (mono) => ['-f', 'f32le', '-ar', String(SR), '-ac', mono ? '1' : '2', '-i', '-'];
/** The loudest 400 ms (LUFS) and the true peak (dB). */
function loudness(s, mono) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', ...pcm(mono), '-af', 'ebur128=peak=true', '-f', 'null', '-'], { input: interleave(s, mono), maxBuffer: 1 << 28 }).stderr.toString();
  const m = [...r.matchAll(/ M:\s*(-?[\d.]+)/g)].map((x) => Number(x[1]));
  const peaks = [...r.matchAll(/Peak:\s+(-?[\d.]+) dBFS/g)].map((x) => Number(x[1]));
  return { momentary: Math.max(...m), integrated: Number(/I:\s+(-?[\d.]+) LUFS\s+Threshold/.exec(r)?.[1] ?? NaN), peak: peaks.at(-1) };
}

/** Sets the loudness (LUFS, `measure` = 'momentary' for a burst, 'integrated' for a bed), rounds off peaks above -3 dB, and writes the MP3. */
function write(name, s, target, { measure = 'momentary', kbps = 80, mono = false, source }) {
  const m = loudness(s, mono);
  const g = db(target - m[measure]);
  const ceil = db(-3);
  const y = s.map((x) => x.map((v) => { const a = Math.abs(v * g); return a < ceil * 0.7 ? v * g : Math.sign(v) * ceil * (0.7 + 0.3 * Math.tanh((a / ceil - 0.7) / 0.3)); }));
  const path = join(OUT, `${name}.mp3`);
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...pcm(mono), '-c:a', 'libmp3lame', '-b:a', `${kbps}k`, '-map_metadata', '-1', '-metadata', `comment=${source}. See LICENCES.txt`, path], { input: interleave(y, mono), maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(r.stderr.toString());
  const a = loudness(y, mono);
  console.log(`${name.padEnd(18)} ${(y[0].length / SR).toFixed(2).padStart(6)} s  ${(statSync(path).size / 1024).toFixed(0).padStart(4)} kB  loudest ${a.momentary.toFixed(1)} LUFS  peak ${a.peak} dB`);
}

// ------------------------------------------------------------------ the raw stretches

const CC0 = 'CC0 and public domain recordings, edited';
const MIX = FREE_ONLY ? CC0 : 'Includes Work With Sounds / Torsten Nilsson, CC BY 4.0, edited';

const murmur = filter(take('murmur', 1.5, 35), 'hp', 130); // ends before the one high voice at 38 s
const breath = FREE_ONLY ? filter(take('murmur', 3, 28), 'hp', 280) : filter(take('stadium', 17, 28), 'hp', 280); // the quiet stretch between chants, its low end (near voices) cut off
// the three spontaneous reactions in the stadium recording; whistling people sit at 2.6 to 3.5 kHz, the referee's own place, so they are filtered off
const dull = (s) => filter(filter(filter(s, 'hp', 160), 'lp', 2300), 'lp', 2600);
const real = (from, seconds) => dull(FREE_ONLY ? take('fireworks', 14 + (from % 5), seconds) : take('stadium', from, seconds));
const swell = real(49.3, 3.9);
const burst = real(58.75, 8.4);
const gasp = real(130.85, 3.2);
const ohhh = filter(take('ohhh', 0.1, 2.0), 'hp', 140);
const ahhh = filter(take('ohhh', 2.8, 1.5), 'hp', 140);
const hurray1 = filter(take('hurray', 0.4, 1.45), 'hp', 160);
const hurray2 = filter(take('hurray', 1.75, 1.2), 'hp', 160);
const cheer = soften(filter(take('fireworks', 13.5, 17), 'hp', 320), 1.3); // after the last bang; the crackles softened
const clap = filter(take('applause', 2, 24), 'hp', 180);

/** Sets a sound to a fixed level, so the mixes below do not depend on how loud each recording was. */
function norm(s) {
  const e = Math.sqrt(s[0].reduce((a, v, i) => a + v * v + s[1][i] ** 2, 0) / (2 * s[0].length));
  return s.map((x) => x.map((v) => (v * 0.1) / e));
}
const S = Object.fromEntries(Object.entries({ murmur, breath, swell, burst, gasp, ohhh, ahhh, hurray1, hurray2, cheer, clap }).map(([k, v]) => [k, norm(v)]));

// ------------------------------------------------------------------ the beds (three loops of different lengths: the mix repeats after hours, not seconds)

{
  // a full ground talking: the thousand-person murmur four times over itself
  const d = silence(30);
  const r = rng(11);
  for (const [from, rate, pan] of [[0, 1, -0.2], [0, 0.93, 0.35], [0, 1.08, -0.45], [0, 0.87, 0.1]]) {
    add(d, S.murmur, { at: from, rate, pan, gain: 0.6, flip: r() < 0.5, fadeIn: 0.01 });
    const tail = S.murmur[0].length / SR / rate;
    if (tail < 30) add(d, S.murmur, { at: tail - 1.5, rate, pan, gain: 0.6, fadeIn: 1.5 });
  }
  write('bed-murmur', loopable(level(echo(d, 0.5), 0.8, 0.6), 23, 3), -23, { measure: 'integrated', kbps: 72, source: CC0 });
}
{
  // the open air of a real football ground between chants, four times over so no near voice can be followed
  const d = silence(21);
  const part = (a, b) => S.breath.map((x) => x.subarray(n(a), n(b)));
  add(d, part(0, 24), { rate: 1, gain: 0.6, pan: -0.3, fadeIn: 0.01 });
  add(d, part(3, 28), { rate: 1.12, gain: 0.6, pan: 0.4, flip: true, fadeIn: 0.01 });
  add(d, part(6, 28), { rate: 0.9, gain: 0.6, pan: 0.1, fadeIn: 0.01 });
  add(d, part(1, 22), { rate: 0.82, gain: 0.5, pan: -0.5, flip: true, fadeIn: 0.01 });
  write('bed-stadium', loopable(level(echo(d, 0.8), 0.7, 0.75), 17, 3), -23, { measure: 'integrated', kbps: 72, source: MIX });
}
{
  // the ground when an attack builds: a thick, restless mass of short pieces of the real reactions and the cheering
  const d = silence(16);
  const r = rng(23);
  const pool = [S.swell, S.burst, S.gasp, S.cheer, S.cheer, S.ahhh];
  for (let t = -1; t < 15.6; t += 0.085) {
    const src = pool[Math.floor(r() * pool.length)];
    const len = 1.1 + r() * 0.9;
    const from = r() * Math.max(0.01, src[0].length / SR - len);
    const g = src.map((x) => x.subarray(n(from), n(from + len)));
    add(d, g, { at: t, rate: 0.8 + r() * 0.42, gain: 0.3 * db(gauss(r) * 2), pan: (r() * 2 - 1) * 0.9, flip: r() < 0.5, fadeIn: 0.45, fadeOut: 0.45 });
  }
  write('bed-lively', loopable(soften(filter(level(echo(d, 0.7), 0.5, 0.8), 'lp', 5200), 1.25), 13, 2.4), -20, { measure: 'integrated', kbps: 80, source: MIX });
}

// ------------------------------------------------------------------ the reactions

function roar(seed, { burstRate, cheerFrom, seconds }) {
  const r = rng(seed);
  const d = silence(seconds);
  add(d, S.burst, { at: 0.02, rate: burstRate, gain: 1.5, fadeIn: 0.05, fadeOut: 2 });
  add(d, S.burst, { at: 0.12, rate: burstRate * 0.88, gain: 0.9, pan: 0.5, flip: true, fadeIn: 0.1, fadeOut: 2 });
  // the leap out of the seats, then waves of cheering that come less and less often
  multiply(d, S.hurray1, r, { copies: 46, at: 0.02, spread: 0.2, lo: 0.74, hi: 1.22, gain: 2.0 });
  for (let w = 0.7, g = 1.5; w < seconds - 2; w += 0.45 + r() * 0.25, g *= 0.9) multiply(d, r() < 0.5 ? S.hurray2 : S.hurray1, r, { copies: 20, at: w, spread: 0.4, lo: 0.72, hi: 1.25, gain: g, fadeIn: 0.12, fadeOut: 0.4 });
  const c = S.cheer.map((x) => x.subarray(n(cheerFrom)));
  for (let i = 0; i < 4; i++) add(d, c, { at: 0.1 + r() * 0.2, rate: 0.85 + i * 0.11, gain: 0.7, pan: [-0.7, 0.6, -0.2, 0.3][i], flip: i % 2 === 1, fadeIn: 0.25 });
  for (let i = 0; i < 2; i++) add(d, S.clap, { at: 0.8, rate: 0.96 + i * 0.1, gain: 0.5, pan: i ? 0.6 : -0.6, fadeIn: 1.6 });
  return shape(echo(d, 0.75), [[0, 0.15], [0.22, 1], [2.6, 0.95], [seconds * 0.62, 0.5], [seconds - 0.01, 0]]);
}
write('roar-1', roar(101, { burstRate: 1, cheerFrom: 0, seconds: 9.5 }), -12, { kbps: 88, source: MIX });
write('roar-2', roar(202, { burstRate: 0.93, cheerFrom: 3, seconds: 9 }), -12, { kbps: 88, source: MIX });
write('roar-3', roar(303, { burstRate: 1.07, cheerFrom: 5, seconds: 9 }), -12, { kbps: 88, source: MIX });

{
  // the visitors' corner: fewer people, farther off, the main roar without its weight (public domain voices only)
  const r = rng(404);
  const d = silence(5.5);
  multiply(d, S.hurray1, r, { copies: 16, at: 0.05, spread: 0.22, lo: 0.8, hi: 1.2, gain: 1.6, width: 0.4 });
  for (let w = 0.8, g = 1.2; w < 3.6; w += 0.55, g *= 0.85) multiply(d, S.hurray2, r, { copies: 9, at: w, spread: 0.35, lo: 0.78, hi: 1.2, gain: g, width: 0.4, fadeIn: 0.1, fadeOut: 0.4 });
  add(d, S.cheer, { at: 0.2, rate: 1.05, gain: 0.5, fadeIn: 0.3 });
  write('cheer-away', shape(filter(echo(d, 0.9), 'lp', 4200), [[0, 0.2], [0.25, 1], [2.2, 0.85], [5.49, 0]]), -16, { kbps: 64, mono: true, source: CC0 });
}

function ooh(seed, real, realRate) {
  const r = rng(seed);
  const d = silence(3.1);
  multiply(d, S.ohhh, r, { copies: 48, at: 0, spread: 0.09, lo: 0.72, hi: 1.12, fall: 0.94, gain: 2.1, fadeIn: 0.04, fadeOut: 0.6 });
  multiply(d, S.ahhh, r, { copies: 16, at: 0.04, spread: 0.12, lo: 0.75, hi: 1.1, fall: 0.92, gain: 1, fadeIn: 0.05, fadeOut: 0.5 });
  add(d, real, { at: 0, rate: realRate, gain: 1.3, fadeIn: 0.05, fadeOut: 1 });
  return shape(echo(d, 0.6), [[0, 0.1], [0.16, 1], [0.9, 0.8], [3.09, 0]]);
}
const late = (s, t) => s.map((x) => x.subarray(n(t)));
write('ooh-1', ooh(501, S.gasp, 1), -15, { source: MIX });
write('ooh-2', ooh(502, late(S.swell, 1.3), 1), -15, { source: MIX });
write('ooh-3', ooh(503, S.gasp, 0.88), -15, { source: MIX });

function groan(seed, real, realRate) {
  const r = rng(seed);
  const d = silence(3.6);
  multiply(d, S.ohhh, r, { copies: 44, at: 0, spread: 0.16, lo: 0.52, hi: 0.86, fall: 0.8, gain: 2, fadeIn: 0.12, fadeOut: 0.9 });
  add(d, real, { at: 0.05, rate: realRate, rateEnd: realRate * 0.85, gain: 1, fadeIn: 0.2, fadeOut: 1.2 });
  return shape(filter(echo(d, 0.7), 'lp', 2600), [[0, 0.05], [0.4, 1], [1.2, 0.8], [3.59, 0]]);
}
write('groan-1', groan(601, late(S.swell, 1.3), 0.85), -17, { source: MIX });
write('groan-2', groan(602, S.gasp, 0.74), -17, { source: MIX });

function protest(seed, from, rate) {
  const r = rng(seed);
  const d = silence(4.6);
  const b = late(S.burst, from);
  add(d, b, { at: 0.02, rate, gain: 1.3, fadeIn: 0.25, fadeOut: 1.5 });
  add(d, b, { at: 0.2, rate: rate * 0.86, gain: 1, pan: -0.5, flip: true, fadeIn: 0.3, fadeOut: 1.5 });
  for (let w = 0; w < 2.4; w += 0.5) multiply(d, r() < 0.5 ? S.ohhh : S.ahhh, r, { copies: 14, at: w, spread: 0.3, lo: 0.5, hi: 0.85, fall: 0.88, gain: 0.9, fadeIn: 0.15, fadeOut: 0.5 });
  return shape(echo(d, 0.7), [[0, 0.05], [0.45, 1], [2, 0.8], [4.59, 0]]);
}
write('protest-1', protest(701, 0, 0.92), -18, { source: MIX });
write('protest-2', protest(702, 1.2, 1.02), -18, { source: MIX });

{
  const d = silence(9.5);
  const parts = [[0, 1, -0.6], [5, 1.06, 0.6], [9, 0.94, 0.1], [12, 1.12, -0.1]];
  for (const [from, rate, pan] of parts) add(d, late(S.clap, from), { at: 0, rate, pan, gain: 0.7, fadeIn: 0.3 });
  write('applause', shape(echo(d, 0.45), [[0, 0.1], [1.1, 1], [4.5, 0.85], [9.49, 0]]), -18, { kbps: 80, source: CC0 });
}

// ------------------------------------------------------------------ the whistle: one real short blast, its trill carried on for the longer ones

{
  const w = take('whistle', 0, 0.7)[0];
  // where the blast is (within 12 dB of its loudest 5 ms), and how fast the pea flutters (the envelope's own rhythm)
  const hop = n(0.001);
  const env = Array.from({ length: Math.floor(w.length / hop) - 5 }, (_, i) => Math.sqrt(w.subarray(i * hop, (i + 5) * hop).reduce((a, v) => a + v * v, 0) / (5 * hop)));
  const top = Math.max(...env);
  const first = env.findIndex((v) => v > top * 0.25);
  const last = env.length - 1 - [...env].reverse().findIndex((v) => v > top * 0.35);
  const mid = env.slice(first + 60, last - 30);
  const mean = mid.reduce((a, v) => a + v, 0) / mid.length;
  let best = 0, period = 0;
  for (let lag = 12; lag < 90; lag++) {
    let c = 0;
    for (let i = 0; i + lag < mid.length; i++) c += (mid[i] - mean) * (mid[i + lag] - mean);
    c /= mid.length - lag;
    if (c > best) { best = c; period = lag; }
  }
  console.log(`whistle: blast ${first} to ${last} ms, flutter every ${period} ms (${(1000 / period).toFixed(0)} Hz)`);
  const a = n((first - 8) / 1000);
  const loopFrom = n((first + 70) / 1000);
  const cycles = Math.floor((last - 25 - (first + 70)) / period);
  const loopLen = n((cycles * period) / 1000);
  const blast = (seconds, seed) => {
    const r = rng(seed);
    const out = new Float32Array(n(seconds));
    let o = 0;
    for (let i = a; i < loopFrom + loopLen && o < out.length; i++) out[o++] = w[i];
    // carry on from the same point of the flutter, a whole number of cycles back, with a short crossfade each time
    const x = n(0.006);
    while (o < out.length) {
      const back = Math.max(2, Math.floor(r() * (cycles - 1)) + 1);
      const from = loopFrom + loopLen - n((back * period) / 1000);
      for (let i = -x; i < loopLen && from + i < loopFrom + loopLen && o + i < out.length; i++) {
        const j = o + i;
        if (j < 0) continue;
        const u = i < 0 ? (i + x) / x : 1;
        out[j] = out[j] * Math.cos((Math.PI / 2) * u) + w[from + i] * Math.sin((Math.PI / 2) * u);
      }
      o += loopFrom + loopLen - from;
    }
    const fade = n(0.028);
    for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= (i / fade) ** 1.5;
    // outdoors: a little of the bowl's echo, nothing of the gymnasium's
    const t = echo([out, out], 0.16, 0.5);
    return shape(filter(t, 'hp', 700), [[0, 1], [seconds, 1], [seconds + 0.49, 0]]);
  };
  for (const [name, seconds, seed] of [['whistle-short', 0.34, 1], ['whistle-mid', 0.62, 2], ['whistle-long', 1.35, 3]]) {
    write(name, blast(seconds, seed), -14, { kbps: 64, mono: true, source: 'SpliceSound (Wikimedia Commons), CC0, edited' });
  }
}
