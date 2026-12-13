/**
 * Pictures of every state of the phone page on five phones, and one sheet per phone. Run: node tests/pad/shots.mjs <folder> [phone ...]
 * Sizes are what the browser leaves of the screen in landscape; `safe` fakes the notch and the home bar.
 */
import sharp from 'sharp';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { centre, gravity, join2play, open, phone, sleep, tap, waitFor } from './harness.mjs';

const out = process.argv[2];
if (!out) throw new Error('usage: node tests/pad/shots.mjs <folder> [phone ...]');
const PHONES = {
  'iphone-se': { width: 667, height: 331, safe: [0, 0, 0, 0] },
  'iphone-11': { width: 896, height: 364, safe: [0, 44, 21, 44] },
  'iphone-16-pro-max': { width: 956, height: 390, safe: [0, 62, 21, 62], scale: 3 },
  'android-small': { width: 640, height: 300, safe: [0, 0, 0, 0] },
  'android-large': { width: 915, height: 412, safe: [0, 0, 0, 32], scale: 2.625 },
};
const only = process.argv.slice(3);
const env = await open();
const problems = [];
try {
  for (const [name, dev] of Object.entries(PHONES)) {
    if (only.length && !only.includes(name)) continue;
    const dir = join(out, name);
    mkdirSync(dir, { recursive: true });
    const files = [];
    let n = 0;
    const shot = async (p, what) => {
      const f = join(dir, `${String(++n).padStart(2, '0')}-${what}.png`);
      await p.page.screenshot({ path: f });
      files.push(f);
    };
    const hud = (p, m) => p.page.evaluate((x) => window.__stub.say({ t: 'hud', ...x }), m);
    const say = (p, m) => p.page.evaluate((x) => window.__stub.say(x), m);
    const turned = { ...dev, width: dev.height + 90, height: dev.width + 40, safe: [0, 0, 0, 0] };

    let p = await phone(env, { ...turned, token: 'up' });
    await p.page.waitForFunction(() => document.fonts.status === 'loaded');
    await sleep(150);
    await shot(p, 'portrait-play');
    await gravity(p.page, 30);
    await tap(p.page, '#connectBtn');
    await sleep(700);
    await shot(p, 'portrait-turn');
    await p.ctx.close();

    p = await phone(env, dev);
    await p.page.evaluate(() => document.fonts.load('20px Lalezar').then(() => document.fonts.load('500 20px Rubik')));
    await sleep(150);
    await shot(p, 'play');
    await p.page.evaluate(() => { window.__stub.answer = 'broker'; window.__stub.delay = 500; });
    await tap(p.page, '#connectBtn');
    await sleep(250);
    await shot(p, 'looking');
    await sleep(500);
    await shot(p, 'service-down');
    await p.page.evaluate(() => { window.__stub.answer = 'ok'; window.__stub.delay = 30; });
    await tap(p.page, '#connectBtn');
    await sleep(500);
    await gravity(p.page, 30);
    await sleep(1100);
    await shot(p, 'hold-still');
    await waitFor(() => p.page.evaluate(() => window.__pad.state.calibrated), 5000, 'neutral by itself');
    await sleep(900);
    await shot(p, 'tilt-picture');
    await sleep(2600);
    await hud(p, { colour: '#f7c600', number: 10, name: 'Falafelinho', stamina: 80, link: 3, menu: false });
    await sleep(80);
    await shot(p, 'attack');
    const c = await p.page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
    const stick = { x: c.w * 0.27, y: c.h * 0.62 };
    await p.fingers.down(0, stick.x, stick.y);
    await p.fingers.move(0, stick.x + 38, stick.y - 40);
    await gravity(p.page, 50);
    const shoot = await centre(p.page, '#bShoot');
    await p.fingers.down(1, shoot.x, shoot.y);
    await waitFor(() => p.page.evaluate(() => document.getElementById('bShoot').dataset.zone === 'sweet'), 3000, 'the sweet zone');
    await shot(p, 'run-and-charge');
    await p.fingers.up(1);
    await p.fingers.up(0);
    await gravity(p.page, 30);
    await say(p, { t: 'possession', v: 'defence' });
    await hud(p, { stamina: 20, link: 1, number: 4, name: 'Abu Corner' });
    await sleep(500);
    await shot(p, 'defence');
    await p.fingers.down(1, shoot.x, shoot.y);
    await sleep(170);
    await shot(p, 'tackle-filling');
    await sleep(250);
    await shot(p, 'slide');
    await p.fingers.up(1);
    await hud(p, { menu: true });
    await sleep(100);
    await shot(p, 'menu');
    const a = await centre(p.page, '#arrows');
    await p.fingers.down(0, a.x + 70, a.y);
    const ok = await centre(p.page, '#bPass');
    await p.fingers.down(1, ok.x, ok.y);
    await sleep(80);
    await shot(p, 'menu-pressed');
    await p.fingers.up(1);
    await p.fingers.up(0);
    await hud(p, { menu: false, moment: 'goal', line: '2 : 1' });
    await sleep(700);
    await shot(p, 'goal');
    await hud(p, { moment: 'yellow', line: 'Number 4' });
    await sleep(700);
    await shot(p, 'yellow-card');
    await hud(p, { moment: 'half', line: '2 : 1' });
    await sleep(700);
    await shot(p, 'half-time');
    await sleep(2000);
    await say(p, { t: 'pause', paused: true });
    await sleep(100);
    await shot(p, 'paused');
    await say(p, { t: 'pause', paused: false });
    await sleep(60);
    await p.page.evaluate(() => { window.__stub.answer = 'broker'; window.__stub.drop(); });
    await sleep(400);
    await shot(p, 'reconnecting');
    await sleep(6100);
    await shot(p, 'lost');
    await p.page.evaluate(() => { window.__stub.answer = 'ok'; });
    await tap(p.page, '#retryBtn');
    await waitFor(() => p.page.evaluate(() => window.__pad.state.linkOpen), 4000, 'back again');
    await sleep(100);
    await tap(p.page, '#gearBtn');
    await sleep(80);
    await shot(p, 'settings');
    await p.ctx.close();

    p = await phone(env, { ...dev, token: 'lefty', settings: { stickSide: 'right', buttonSize: 'large' } });
    await join2play(p);
    await sleep(3300);
    await hud(p, { colour: '#ffffff', number: 9, name: 'Shawarmaldinho', stamina: 65, link: 2 });
    await sleep(80);
    await shot(p, 'left-handed-large');
    await p.ctx.close();

    p = await phone(env, { ...dev, token: 'notilt', motion: false });
    await join2play(p, { flat: null });
    await sleep(200);
    await shot(p, 'sprint-button');
    await p.ctx.close();

    p = await phone(env, { ...dev, token: 'third' });
    await p.page.evaluate(() => window.__stub.fill());
    await tap(p.page, '#connectBtn');
    await waitFor(() => p.page.evaluate(() => document.getElementById('full').classList.contains('on')), 4000, 'full');
    await shot(p, 'full');
    problems.push(...p.errors);
    await p.ctx.close();

    // the sheet: three across
    const W = 620;
    const H = Math.round((W * dev.height) / dev.width);
    const land = files.slice(2);
    const rows = Math.ceil(land.length / 3);
    const tiles = await Promise.all(land.map(async (f, i) => ({ input: await sharp(f).resize(W, H).toBuffer(), left: (i % 3) * (W + 8), top: Math.floor(i / 3) * (H + 8) })));
    await sharp({ create: { width: 3 * W + 16, height: rows * (H + 8), channels: 3, background: '#888' } }).composite(tiles).png().toFile(join(out, `${name}.png`));
    console.log(`${name}: ${files.length} pictures`);
  }
  if (problems.length) { console.log('page errors:', problems); process.exitCode = 1; }
} finally {
  await env.close();
}
