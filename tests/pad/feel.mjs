/**
 * "Touch to packet" runs from the browser's own stamp on the touch; "of it ours" runs from the moment the page is handed the event.
 * Measures the phone page: the time from a touch to the packet that carries it, packets a second, quick taps the computer never sees,
 * and layout work while playing. Run: node tests/pad/feel.mjs [cpu slowdown, default 4]
 */
import { centre, join2play, open, phone, sleep } from './harness.mjs';

const slow = Number(process.argv[2] || 4);
const env = await open();
const stats = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? NaN;
  return `n ${s.length}  mean ${(s.reduce((x, y) => x + y, 0) / s.length).toFixed(1)}  median ${q(0.5).toFixed(1)}  95% ${q(0.95).toFixed(1)}  worst ${q(0.9999).toFixed(1)} ms`;
};
try {
  const p = await phone(env, {});
  await p.page.evaluate(() => {
    window.__ev = [];
    for (const n of ['pointerdown', 'pointermove', 'pointerup']) window.addEventListener(n, (e) => window.__ev.push({ n, t: e.timeStamp, at: performance.now(), x: e.clientX, y: e.clientY }), { capture: true, passive: true });
    // two computers reading the newest input: one at 60 pictures a second, one at 30, counting the presses they notice
    window.__seen = { 16: 0, 33: 0 };
    for (const ms of [16, 33]) {
      let was = 0;
      setInterval(() => {
        const b = (window.__stub.room.getInput(0)?.buttons ?? 0) & 1;
        if (b && !was) window.__seen[ms]++;
        was = b;
      }, ms);
    }
  });
  await join2play(p);
  await p.cdp.send('Emulation.setCPUThrottlingRate', { rate: slow });
  await sleep(3500);
  const f = p.fingers;
  const b = await centre(p.page, '#bPass');
  const clear = () => p.page.evaluate(() => { window.__ev.length = 0; window.__stub.sent.length = 0; });
  const read = () => p.page.evaluate(() => ({ ev: window.__ev.slice(), sent: window.__stub.sent.map((x) => ({ t: x.t, b: x.s.buttons, x: x.s.stickX, y: x.s.stickY })) }));
  console.log(`cpu slowed ${slow} times`);

  // 1. button edges
  await clear();
  for (let i = 0; i < 80; i++) { await f.down(1, b.x, b.y); await sleep(70 + (i * 7) % 23); await f.up(1); await sleep(60 + (i * 11) % 29); }
  {
    const { ev, sent } = await read();
    const lat = (name, want, from = 't') => ev.filter((e) => e.n === name).map((e) => { const s = sent.find((q) => q.t >= e.t && ((q.b & 1) !== 0) === want); return s ? s.t - e[from] : NaN; }).filter((v) => !Number.isNaN(v));
    console.log('button down to packet  ', stats(lat('pointerdown', true)));
    console.log('button up to packet    ', stats(lat('pointerup', false)));
    console.log('  of it ours, down     ', stats(lat('pointerdown', true, 'at')));
    console.log('  of it ours, up       ', stats(lat('pointerup', false, 'at')));
  }
  // 2. the stick
  await clear();
  await f.down(0, 200, 240);
  const cpu0 = (await p.cdp.send('Performance.enable'), (await p.cdp.send('Performance.getMetrics')).metrics);
  const t0 = Date.now();
  for (let i = 0; i < 240; i++) { const a = i / 9; await f.move(0, 200 + Math.cos(a) * (30 + (i % 20)), 240 + Math.sin(a) * (30 + (i % 20))); await sleep(9); }
  const secs = (Date.now() - t0) / 1000;
  const cpu1 = (await p.cdp.send('Performance.getMetrics')).metrics;
  await f.up(0);
  {
    const { ev, sent } = await read();
    const lats = [];
    const ours = [];
    for (const e of ev.filter((q) => q.n === 'pointermove')) {
      const before = sent.filter((q) => q.t < e.t).at(-1);
      const s = sent.find((q) => q.t >= e.t && (!before || q.x !== before.x || q.y !== before.y));
      if (s) { lats.push(s.t - e.t); ours.push(Math.max(0, s.t - e.at)); /* 0: already sent, from the earlier pointerrawupdate */ }
    }
    console.log('stick move to packet   ', stats(lats));
    console.log('  of it ours           ', stats(ours));
    console.log(`packets a second, stick moving: ${(sent.length / secs).toFixed(0)}`);
    const d = (n) => cpu1.find((m) => m.name === n).value - cpu0.find((m) => m.name === n).value;
    console.log(`layouts ${(d('LayoutCount') / secs).toFixed(0)} a second, ${((d('LayoutDuration') * 1000) / secs).toFixed(1)} ms; style ${((d('RecalcStyleDuration') * 1000) / secs).toFixed(1)} ms; script ${((d('ScriptDuration') * 1000) / secs).toFixed(1)} ms a second`);
  }
  await sleep(300);
  await clear();
  await sleep(2000);
  console.log(`packets a second, hands still: ${((await read()).sent.length / 2).toFixed(0)}`);
  // 3. quick taps
  for (const hold of [0, 10, 20, 35]) {
    await p.page.evaluate(() => { window.__seen[16] = 0; window.__seen[33] = 0; window.__ev.length = 0; });
    for (let i = 0; i < 60; i++) { await f.down(1, b.x, b.y); if (hold) await sleep(hold); await f.up(1); await sleep(130 + (i * 13) % 17); }
    const r = await p.page.evaluate(() => { const d = window.__ev.filter((e) => e.n === 'pointerdown'); const u = window.__ev.filter((e) => e.n === 'pointerup'); return { s: { ...window.__seen }, held: u.reduce((a, e, i) => a + e.t - d[i].t, 0) / u.length }; });
    console.log(`60 taps of about ${r.held.toFixed(0)} ms: noticed at 60 pictures a second ${r.s[16]}, at 30 ${r.s[33]}`);
  }
  if (p.errors.length) console.log('page errors:', p.errors);
} finally {
  await env.close();
}
