/**
 * The sounds made in code: the ball being struck, the light touch of a dribble, the goal frame and the net. Each function returns plain
 * samples (mono, -1..1) and draws its small differences from a seeded generator, so there are several takes of each and they are the same on
 * every machine. Pure: no browser. They are made once, when the sound starts (a few milliseconds), so they cost no download.
 */

function noise(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

/** One-pole low pass, the cheapest filter there is: good enough to shade noise. */
function dull(cut: number, rate: number): (v: number) => number {
  const k = 1 - Math.exp((-2 * Math.PI * cut) / rate);
  let y = 0;
  return (v) => (y += (v - y) * k);
}

function finish(out: Float32Array, rate: number, peak = 0.9): Float32Array {
  let top = 1e-9;
  for (const v of out) top = Math.max(top, Math.abs(v));
  const fade = Math.min(out.length, Math.round(0.01 * rate));
  for (let i = 0; i < out.length; i++) {
    const left = out.length - 1 - i;
    out[i] = ((out[i] as number) * peak * Math.min(1, left / fade)) / top;
  }
  return out;
}

/**
 * A boot through a ball: the ball's skin gives and springs back (a low thump that drops in pitch), the leather slaps (a very short burst of
 * shaded noise), and the air inside rings for a moment. `slap` 0..1 is how much boot there is in it: more for a shot.
 */
export function makeKick(rate: number, take: number, slap: number): Float32Array {
  const rnd = noise(1000 + take * 77);
  const out = new Float32Array(Math.round(0.2 * rate));
  // laptop speakers give nothing below about 200 Hz, so the weight of the kick sits just above it, not in the sub-bass
  const low = 120 + rnd() * 9;
  const high = 300 + rnd() * 30;
  const air = 430 + rnd() * 45;
  const shade = dull(2600 + 1800 * slap + rnd() * 300, rate);
  const body = dull(700, rate);
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    phase += (2 * Math.PI * (low + (high - low) * Math.exp(-t / 0.018))) / rate;
    const n = rnd();
    const attack = Math.min(1, t / 0.0012);
    out[i] =
      attack *
      (Math.sin(phase) * Math.exp(-t / 0.042) +
        0.45 * Math.sin(2 * Math.PI * air * t) * Math.exp(-t / 0.026) +
        (0.35 + 0.75 * slap) * shade(n) * Math.exp(-t / (0.005 + 0.004 * slap)) +
        0.9 * body(n) * Math.exp(-t / 0.028));
  }
  return finish(out, rate);
}

/** A dribble touch: the inside of the boot nudging the ball on. Short, round, no slap. */
export function makeTap(rate: number, take: number): Float32Array {
  const rnd = noise(2000 + take * 91);
  const out = new Float32Array(Math.round(0.09 * rate));
  const f = 215 + rnd() * 24;
  const shade = dull(900 + rnd() * 150, rate);
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    phase += (2 * Math.PI * f * (1 + 0.5 * Math.exp(-t / 0.01))) / rate;
    const attack = Math.min(1, t / 0.003);
    out[i] = attack * (Math.sin(phase) * Math.exp(-t / 0.018) + 0.9 * shade(rnd()) * Math.exp(-t / 0.012));
  }
  return finish(out, rate);
}

/**
 * The goal frame struck by the ball: a hollow metal tube. Its tones are those of a free bar (1 : 2.76 : 5.40 : 8.93, so never a musical
 * chord), each split into two that beat slowly, the high ones gone first; under them the thud of the ball and the bolts shaking. The bar
 * is longer and held at both ends, so it sounds lower and rings on.
 */
export function makeFrame(rate: number, take: number, part: 'post' | 'bar'): Float32Array {
  const rnd = noise((part === 'bar' ? 4000 : 3000) + take * 53);
  const out = new Float32Array(Math.round((part === 'bar' ? 1.5 : 1.15) * rate));
  const base = (part === 'bar' ? 206 : 262) * (1 + rnd() * 0.03);
  const ring = part === 'bar' ? 1.25 : 1;
  const tones = [
    [1, 0.75, 0.34],
    [2.756, 1, 0.3],
    [4.12, 0.32, 0.16],
    [5.404, 0.62, 0.2],
    [8.933, 0.34, 0.11],
    [13.34, 0.16, 0.06],
  ].map(([ratio, level, life]) => ({
    w: 2 * Math.PI * base * (ratio as number) * (1 + rnd() * 0.006),
    beat: 2 * Math.PI * (1.5 + Math.abs(rnd()) * 4),
    a: (level as number) * (1 + rnd() * 0.3),
    life: (life as number) * ring,
    p: rnd() * Math.PI,
  }));
  const shade = dull(5200, rate);
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    const attack = Math.min(1, t / 0.0008);
    let v = 0;
    for (const k of tones) v += k.a * Math.sin(k.w * t + k.p) * (0.78 + 0.22 * Math.cos(k.beat * t)) * Math.exp(-t / k.life);
    phase += (2 * Math.PI * (85 + 90 * Math.exp(-t / 0.012))) / rate;
    const n = rnd();
    out[i] = attack * (v + 1.1 * Math.sin(phase) * Math.exp(-t / 0.035) + 1.5 * shade(n) * Math.exp(-t / 0.004));
  }
  return finish(out, rate);
}

/**
 * The net catching the ball: cords running through each other, a rush that swells in two hundredths of a second, slides down in
 * brightness while the net stretches, and a small second swish as it falls back.
 */
export function makeNet(rate: number, take: number): Float32Array {
  const rnd = noise(5000 + take * 37);
  const out = new Float32Array(Math.round(0.75 * rate));
  const back = 0.2 + rnd() * 0.03;
  let lo = 0;
  let band = 0;
  let grain = 1;
  let want = 1;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    // a band of noise whose middle slides from about 3.6 kHz to 1.1 kHz (a state-variable filter)
    const f = 1100 + 2500 * Math.exp(-t / 0.11) + (t > back ? 900 * Math.exp(-(t - back) / 0.1) : 0);
    const k = 2 * Math.sin((Math.PI * Math.min(f, rate / 7)) / rate);
    const n = rnd();
    lo += k * band;
    const hi = n - lo - 1.1 * band;
    band += k * hi;
    // the knots catch one by one, so the rush is a little rough
    if (i % Math.round(rate / 190) === 0) want = 0.62 + 0.38 * Math.abs(rnd());
    grain += (want - grain) * 0.02;
    const first = (1 - Math.exp(-t / 0.014)) * Math.exp(-t / 0.1);
    const second = t > back ? 0.3 * (1 - Math.exp(-(t - back) / 0.03)) * Math.exp(-(t - back) / 0.12) : 0;
    out[i] = (band + 0.25 * lo) * grain * (first + second);
  }
  return finish(out, rate);
}

/** The three sounds of the menus. They are made here like the ball's, so they cost no download, and are soft: a menu is used all the time. */
export type UiSound = 'move' | 'ok' | 'back';

/** A soft bell note: a sine with a quick attack, one octave of overtone and a short fall. */
function chime(out: Float32Array, rate: number, at: number, freq: number, level: number, fall: number): void {
  const start = Math.round(at * rate);
  for (let i = start; i < out.length; i++) {
    const t = (i - start) / rate;
    const attack = Math.min(1, t / 0.004);
    const w = 2 * Math.PI * freq * t;
    (out[i] as number) += level * attack * Math.exp(-t / fall) * (Math.sin(w) + 0.22 * Math.sin(2 * w));
  }
}

/**
 * A move: one very short, round tick (a wooden bead set down on a table), a little higher than a keyboard's click so it reads as a choice
 * and not a typing mistake. An OK: two notes going up, a fifth apart. A Back: two notes going down, closer together and a little duller,
 * so a player can tell by ear which way he went.
 */
export function makeUi(rate: number, kind: UiSound): Float32Array {
  if (kind === 'move') {
    const out = new Float32Array(Math.round(0.07 * rate));
    chime(out, rate, 0, 1180, 1, 0.012);
    const rnd = noise(7000);
    const shade = dull(2400, rate);
    for (let i = 0; i < out.length; i++) (out[i] as number) += 0.18 * shade(rnd()) * Math.exp(-(i / rate) / 0.004);
    return finish(out, rate, 0.8);
  }
  const out = new Float32Array(Math.round((kind === 'ok' ? 0.2 : 0.17) * rate));
  if (kind === 'ok') {
    chime(out, rate, 0, 660, 0.8, 0.05);
    chime(out, rate, 0.075, 990, 1, 0.07);
  } else {
    chime(out, rate, 0, 560, 0.9, 0.045);
    chime(out, rate, 0.07, 420, 0.8, 0.06);
  }
  return finish(out, rate, 0.8);
}
