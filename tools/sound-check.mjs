// Renders the match sound to files, without playing anything, and measures it.
// Usage: node tools/sound-check.mjs [output folder, default sound-check/] [folder with other sound files to try]     Its own port: SHOTS_PORT (default 5243). Needs ffmpeg.
//
// It writes, through the very desk the game uses (src/audio/mixer.ts in an OfflineAudioContext, in headless Chromium, muted):
//   match-60s.wav + .png   one fixed minute of a real match (seed 62, the last 50 s of the first half and the start of the second): an "ooh",
//                          a goal, the kick-off, a shot against the post, a foul, a goal in off the bar, half time, the kick-off. The shot
//                          against the post is staged (the ball is put at a player's feet and struck); everything else is the match's own play.
//   events.wav + .png      every sound one after the other, for listening: the list with times is printed.
// and it prints peaks, loudness, the roar against the bed, and a search for clicks where the crowd loops join.
// Exit code 1 if a peak goes above -1 dBFS, a loop join clicks, or the roar does not stand out.
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';

const PROJECT = join(import.meta.dirname, '..');
const OUT = resolve(process.argv[2] ?? join(PROJECT, 'sound-check'));
const PORT = Number(process.env.SHOTS_PORT || 5243);
const BASE = `https://localhost:${PORT}`;
const { chromium } = createRequire(join(PROJECT, 'package.json'))('playwright-core');
mkdirSync(OUT, { recursive: true });

function findChromium() {
  const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  for (const n of readdirSync(cache).filter((x) => x.startsWith('chromium_headless_shell-')).sort().reverse())
    for (const sub of readdirSync(join(cache, n)))
      for (const bin of ['chrome-headless-shell', 'headless_shell']) if (existsSync(join(cache, n, sub, bin))) return join(cache, n, sub, bin);
  throw new Error('no chromium');
}

/** Runs in the page. Everything it needs comes through the dev server, so it is the game's own code. */
async function render() {
  const [{ Match }, { HOME_TEST, AWAY_TEST }, { MatchEar }, { Mixer, closeLoop }, { Mood, whileHeld }, { FILES, LOOP_FROM, soundUrl }, { DEFAULTS }] = await Promise.all(
    ['/src/sim/match.ts', '/src/data/teams/index.ts', '/src/audio/ear.ts', '/src/audio/mixer.ts', '/src/audio/excitement.ts', '/src/audio/files.ts', '/src/audio/settings.ts'].map((p) => import(p)),
  );
  const SR = 44100;
  const seeded = (a) => () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const raw = {};
  for (const f of FILES) raw[f.name] = await (await fetch(soundUrl(f.name, '/'))).arrayBuffer();
  const wav = (buf) => {
    const n = buf.length;
    const d = new DataView(new ArrayBuffer(44 + n * 4));
    const s = (o, t) => [...t].forEach((c, i) => d.setUint8(o + i, c.charCodeAt(0)));
    s(0, 'RIFF'); d.setUint32(4, 36 + n * 4, true); s(8, 'WAVEfmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 2, true);
    d.setUint32(24, SR, true); d.setUint32(28, SR * 4, true); d.setUint16(32, 4, true); d.setUint16(34, 16, true); s(36, 'data'); d.setUint32(40, n * 4, true);
    const L = buf.getChannelData(0), R = buf.getChannelData(1);
    for (let i = 0; i < n; i++) { d.setInt16(44 + 4 * i, Math.round(L[i] * 32767), true); d.setInt16(46 + 4 * i, Math.round(R[i] * 32767), true); }
    let out = '';
    const b = new Uint8Array(d.buffer);
    for (let i = 0; i < b.length; i += 32768) out += String.fromCharCode(...b.subarray(i, i + 32768));
    return btoa(out);
  };
  const peakOf = (buf) => Math.max(...[0, 1].map((c) => buf.getChannelData(c).reduce((m, v) => Math.max(m, Math.abs(v)), 0)));
  const desk = async (seconds, volumes = DEFAULTS, seed = 5) => {
    const ctx = new OfflineAudioContext(2, Math.round(seconds * SR), SR);
    const mixer = new Mixer(ctx, seeded(seed));
    for (const f of FILES) mixer.addBuffer(f.name, await ctx.decodeAudioData(raw[f.name].slice(0)));
    mixer.setVolumes(volumes.crowd, volumes.match, false, 0);
    return { ctx, mixer };
  };

  // ---- one fixed minute of a match
  const FROM = 146 * 60, SECONDS = 60, POST_AT = 10060;
  const m = new Match(HOME_TEST, AWAY_TEST, { seed: 62, halfMinutes: 3, addedTime: true, computerSubs: true });
  const ear = new MatchEar(m);
  while (m.steps < FROM) { m.step(); ear.observe(m); }
  const script = [];
  const mood = new Mood();
  let hold = 0, held = 0;
  for (let f = 0; f < SECONDS * 60; f++) {
    const t = f / 60;
    if (hold > 0) { hold--; held++; } else {
      held = 0;
      if (m.steps === POST_AT) {
        const w = m.world, x = 40.5, y = -1.464, d = Math.hypot(12, 2.196);
        Object.assign(w.ball, { owner: -1, x, y, z: 0.11, vx: (12 / d) * 25, vy: (-2.196 / d) * 25, vz: 4.2, lastTouch: 9, lastContact: 9, protect: 0 });
        Object.assign(w.lastKick, { step: w.steps, player: 9, kind: 'shoot', x, y, z: 0.11 });
      }
      m.step();
      const b = m.world.ball;
      for (const c of ear.observe(m)) script.push({ t, c, place: { pan: Math.max(-0.5, Math.min(0.5, b.x / 105)), far: 0.5 + b.y / 80 } });
      if (m.lastEvents.halfTime) hold = 150; // the host holds the match for 2.5 s
    }
    script.push({ t, mood: mood.tick(whileHeld(ear.target, held / 60), 1 / 60) });
  }
  const play = async (volumes, only, seed) => {
    const { ctx, mixer } = await desk(SECONDS, volumes, seed);
    mixer.setScene('live', 0);
    for (const e of script) {
      if (e.mood !== undefined) mixer.setMood(e.mood, e.t);
      else if (!only || only(e.c)) mixer.cue(e.c, e.place, e.t);
    }
    return ctx.startRendering();
  };
  const full = await play(DEFAULTS);
  const bedOnly = await play(DEFAULTS, () => false);
  const loud = await play({ crowd: 1, match: 1 });
  const matchOnly = await play({ crowd: 0, match: DEFAULTS.match });

  // ---- every sound, one after the other
  const list = [];
  let at = 1;
  const next = (label, gap, c, place = { pan: 0, far: 0.3 }) => { list.push({ t: at, label, c, place }); at += gap; };
  for (const [call, gap] of [['kickOff', 2], ['foul', 2], ['card', 2.5], ['penalty', 2.5], ['halfTime', 2.5], ['fullTime', 4.5]]) next(`whistle: ${call}`, gap, { kind: 'whistle', call });
  for (const s of [4, 8, 12, 18]) next(`pass ${s} m/s`, 0.8, { kind: 'kick', style: 'pass', speed: s });
  for (const s of [16, 22, 28]) next(`shot ${s} m/s`, 0.9, { kind: 'kick', style: 'strike', speed: s });
  for (let i = 0; i < 4; i++) next('dribble touch', 0.45, { kind: 'tap', speed: 6 });
  for (const s of [3, 10, 20]) next(`post ${s} m/s`, 1.7, { kind: 'frame', part: 'post', speed: s });
  for (const s of [6, 20]) next(`bar ${s} m/s`, 1.9, { kind: 'frame', part: 'bar', speed: s });
  for (const s of [6, 15, 26]) next(`net ${s} m/s`, 1.2, { kind: 'net', speed: s });
  for (const [r, s, gap] of [['ooh', 1, 4], ['ooh', 0.5, 4], ['ooh', 1, 4], ['protest', 1, 5.5], ['protest', 0.65, 5.5], ['applause', 1, 10], ['goalAway', 1, 6.5], ['goalHome', 1, 10.5], ['goalHome', 1, 10.5], ['goalHome', 1, 10.5]])
    next(`crowd: ${r} (${s})`, gap, { kind: 'crowd', reaction: r, strength: s, delay: 0 });
  const board = await desk(at, DEFAULTS, 9);
  board.mixer.setScene('live', 0);
  board.mixer.setMood(-1, 0);
  for (const e of list) board.mixer.cue(e.c, e.place, e.t);
  const events = await board.ctx.startRendering();

  // ---- everything at once, at full volume: the ceiling must hold
  const all = await desk(4, { crowd: 1, match: 1 });
  all.mixer.setScene('live', 0);
  all.mixer.setMood(1, 0);
  for (let i = 0; i < 12; i++) for (const e of list) all.mixer.cue(e.c, e.place, 1 + i * 0.05);
  const worst = peakOf(await all.ctx.startRendering());

  // ---- the loop joins: the biggest jump between neighbouring samples around each join, against the biggest anywhere else in the loop
  const joins = [];
  for (const f of FILES.filter((x) => x.loop)) {
    const c = new OfflineAudioContext(2, Math.round((f.loop * 2 + 1) * SR), SR);
    const src = c.createBufferSource();
    src.buffer = await c.decodeAudioData(raw[f.name].slice(0));
    closeLoop(src.buffer, f.loop);
    src.loop = true; src.loopStart = LOOP_FROM; src.loopEnd = LOOP_FROM + f.loop;
    src.connect(c.destination);
    src.start(0, LOOP_FROM);
    const r = await c.startRendering();
    let join = 0, other = 0, before = 0, after = 0;
    const all = [];
    const J = [Math.round(f.loop * SR), Math.round(2 * f.loop * SR)];
    for (let ch = 0; ch < 2; ch++) {
      const x = r.getChannelData(ch);
      for (let i = 2; i < 2 * f.loop * SR + SR / 2; i++) {
        const bend = Math.abs(x[i] - 2 * x[i - 1] + x[i - 2]);
        if (J.some((j) => Math.abs(i - j) < 12)) join = Math.max(join, bend); else other = Math.max(other, bend);
        if (i % 7 === 0) all.push(bend);
      }
      for (let i = 0; i < 0.1 * SR; i++) { before += x[J[0] - 1 - i] ** 2; after += x[J[0] + i] ** 2; }
    }
    all.sort((a, b) => a - b);
    joins.push({ name: f.name, usual: all[Math.floor(all.length * 0.999)], seconds: f.loop, fileSeconds: src.buffer.duration, join, other, stepDb: 10 * Math.log10(after / before) });
  }

  return {
    match: wav(full), bed: wav(bedOnly), loud: wav(loud), matchOnly: wav(matchOnly), events: wav(events), worst, joins,
    peaks: { match: peakOf(full), loud: peakOf(loud), events: peakOf(events) },
    cues: script.filter((e) => e.c && e.c.kind !== 'tap').map((e) => ({ t: e.t, ...e.c })),
    taps: script.filter((e) => e.c?.kind === 'tap').length,
    moods: script.filter((e) => e.mood !== undefined).map((e) => e.mood),
    list: list.map(({ t, label }) => ({ t, label })),
  };
}

const server = spawn(process.execPath, [join(PROJECT, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: PROJECT, stdio: 'ignore' });
let browser;
let bad = 0;
try {
  browser = await chromium.launch({ executablePath: findChromium(), headless: true, args: ['--mute-audio'] });
  const page = await browser.newPage({ ignoreHTTPSErrors: true });
  page.on('console', (x) => x.type() === 'error' && console.log('page:', x.text()));
  // an empty page of our own on the dev server's address, so nothing of the game runs beside the render
  await page.route('**/sound-check-blank', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>sound check</title>' }));
  if (process.argv[3]) await page.route('**/assets/sound/*.mp3', (r) => r.fulfill({ contentType: 'audio/mpeg', body: readFileSync(join(resolve(process.argv[3]), basename(new URL(r.request().url()).pathname))) }));
  for (let i = 0; ; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const up = await fetch(`http://localhost:${PORT}`).then(() => true, (e) => e?.cause?.code !== 'ECONNREFUSED');
    if (up) break;
    if (i > 60) throw new Error('the dev server did not start');
  }
  await page.goto(`${BASE}/sound-check-blank`);
  const r = await page.evaluate(render).catch(async (e) => {
    // the first visit may make vite reload the page while it prepares its modules
    if (!/context was destroyed|navigation/i.test(String(e))) throw e;
    await page.goto(`${BASE}/sound-check-blank`);
    return page.evaluate(render);
  });

  const dB = (v) => (20 * Math.log10(v)).toFixed(2);
  const save = (name, b64) => { const p = join(OUT, name); writeFileSync(p, Buffer.from(b64, 'base64')); return p; };
  const files = { match: save('match-60s.wav', r.match), events: save('events.wav', r.events) };
  const tmp = { bed: save('part-bed-only.wav', r.bed), loud: save('part-full-volume.wav', r.loud), matchOnly: save('part-match-sounds-only.wav', r.matchOnly) };
  /** Loudness: the whole (LUFS) and each 0.1 s reading of the 400 ms window. */
  const loudness = (p) => {
    const e = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', p, '-af', 'ebur128=peak=true', '-f', 'null', '-']).stderr.toString();
    return {
      whole: Number(/I:\s+(-?[\d.]+) LUFS\s+Threshold/.exec(e)[1]), truePeak: Number([...e.matchAll(/Peak:\s+(-?[\d.]+) dBFS/g)].at(-1)[1]),
      at: [...e.matchAll(/ t:\s*([\d.]+).*? M:\s*(-?[\d.]+)/g)].map((x) => [Number(x[1]), Number(x[2])]),
    };
  };
  const L = { match: loudness(files.match), bed: loudness(tmp.bed), loud: loudness(tmp.loud), matchOnly: loudness(tmp.matchOnly), events: loudness(files.events) };
  const top = (l, a, b) => Math.max(...l.at.filter(([t]) => t > a && t <= b).map(([, v]) => v));
  const mean = (l, a, b) => { const v = l.at.filter(([t]) => t > a && t <= b).map(([, x]) => 10 ** (x / 10)); return 10 * Math.log10(v.reduce((s, x) => s + x, 0) / v.length); };

  console.log('\nONE MINUTE OF MATCH', files.match);
  for (const c of r.cues) if (c.kind !== 'kick' || c.style === 'strike') console.log(`  ${c.t.toFixed(2).padStart(5)} s  ${[c.kind, c.call ?? c.reaction ?? c.part ?? c.style ?? ''].join(' ').padEnd(20)} ${c.speed ? c.speed.toFixed(1) + ' m/s' : ''}${c.delay !== undefined ? `heard from ${(c.t + c.delay).toFixed(2)} s` : ''}`);
  console.log(`  and ${r.cues.filter((c) => c.kind === 'kick' && c.style === 'pass').length} passes, ${r.taps} dribble touches`);
  console.log(`  mood: lowest ${Math.min(...r.moods).toFixed(2)}, highest ${Math.max(...r.moods).toFixed(2)}`);
  console.log(`  sample peak ${dB(r.peaks.match)} dBFS, true peak ${L.match.truePeak} dBTP, loudness ${L.match.whole} LUFS (the bed alone ${L.bed.whole}, match sounds alone ${L.matchOnly.whole})`);
  console.log(`  both volumes at full: sample peak ${dB(r.peaks.loud)} dBFS, loudness ${L.loud.whole} LUFS`);
  console.log(`  everything at once, twelve times over, at full volume: sample peak ${dB(r.worst)} dBFS`);
  for (const g of r.cues.filter((c) => c.kind === 'crowd' && c.reaction === 'goalHome')) {
    const roar = top(L.match, g.t, g.t + 3);
    const calm = mean(L.match, g.t - 6, g.t - 1.5);
    console.log(`  roar at ${(g.t + g.delay).toFixed(2)} s: ${roar.toFixed(1)} LUFS, the six seconds before it ${calm.toFixed(1)}: ${(roar - calm).toFixed(1)} LU above`);
    if (roar - calm < 8) bad++;
  }
  const strict = [r.peaks.match, r.peaks.loud, r.peaks.events, r.worst];
  if (strict.some((p) => p > 10 ** (-1 / 20) + 1e-4)) { console.log('  TOO LOUD: a peak is above -1 dBFS'); bad++; }
  console.log('\nLOOP JOINS (sharpest bend in the wave at the join, against the sharpest anywhere else; change of level over the join)');
  for (const j of r.joins) {
    console.log(`  ${j.name.padEnd(12)} every ${j.seconds} s (file ${j.fileSeconds.toFixed(2)} s): ${dB(j.join)} dB against ${dB(j.other)} dB, level ${j.stepDb.toFixed(2)} dB; the usual peaks ${dB(j.usual)} dB`);
    // a click anywhere in the loop, not only at the join, comes round again and again
    if (j.other > j.usual * 4 || j.join > j.usual * 2 || Math.abs(j.stepDb) > 3) { console.log('    CLICK'); bad++; }
  }
  // what a small laptop speaker gives back starts near 250 Hz: the kicks must stand out of the bed up there
  const small = join(OUT, 'part-laptop.wav');
  const laptop = (from) => { spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', from, '-af', 'highpass=f=250:p=2,highpass=f=250:p=2', small]); const b = readFileSync(small).subarray(78); return new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~1))); };
  const ev = laptop(files.events);
  const peakAt = (t, len) => { let p = 0; for (let i = Math.round(t * 88200); i < (t + len) * 88200; i++) p = Math.max(p, Math.abs(ev[i])); return 20 * Math.log10(p / 32768); };
  const bedPeak = peakAt(16, 0.8);
  console.log('\nON A SMALL SPEAKER (above 250 Hz), peaks over the calm bed:');
  for (const e of r.list.filter((x) => /pass|shot|dribble|post|bar|net/.test(x.label))) console.log(`  ${e.label.padEnd(16)} ${(peakAt(e.t, 0.12) - bedPeak).toFixed(1)} dB`);
  console.log('\nEVERY SOUND', files.events);
  for (const e of r.list) console.log(`  ${e.t.toFixed(1).padStart(5)} s  ${e.label.padEnd(24)} loudest ${top(L.events, e.t, e.t + 1.5).toFixed(1)} LUFS`);
  for (const [name, p, len] of [['match-60s', files.match, 60], ['events', files.events, r.list.at(-1).t + 10]]) {
    const w = 1500;
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', p, '-ac', '1', '-filter_complex', `[0:a]asplit[a][b];[a]showwavespic=s=${w}x180:colors=0x5ee08a:scale=sqrt,format=rgb24[w];[b]showspectrumpic=s=${w}x520:legend=0:scale=log:stop=9000:drange=80,format=rgb24[s];[w][s]vstack`, '-frames:v', '1', join(OUT, `${name}.png`)]);
    console.log(`picture ${join(OUT, `${name}.png`)} (${(w / len).toFixed(1)} px per second)`);
  }
  for (const p of [...Object.values(tmp), small]) unlinkSync(p); // only there to be measured
  console.log(bad ? `\nSOUND CHECK FAILED (${bad})` : '\nSOUND CHECK OK');
} finally {
  await browser?.close();
  server.kill();
}
process.exit(bad ? 1 : 0);
