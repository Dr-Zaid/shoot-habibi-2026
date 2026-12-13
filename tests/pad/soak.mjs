/**
 * The phone page under hard play, with real touch events (CDP): two thumbs for a minute, quick taps, slides, interruptions, a lost link,
 * and the steps the pairing test (tests/e2e/pairing.mjs) takes on this page. No internet. Run: node tests/pad/soak.mjs [seconds, default 60]
 */
import { centre, gravity, join2play, open, phone, sleep, tap, waitFor } from './harness.mjs';

const SECONDS = Number(process.argv[2] || 60);
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  ${detail}`}`);
};
const env = await open();
const state = (p) => p.page.evaluate(() => window.__pad.state);
/** Counts the presses two computers notice, one looking 60 times a second and one 30 times. */
const watch = (p) =>
  p.page.evaluate(() => {
    window.__seen = {};
    for (const ms of [16, 33]) {
      const n = (window.__seen[ms] = { 1: 0, 2: 0, 4: 0, 8: 0 });
      let was = 0;
      setInterval(() => {
        const b = window.__stub.room.getInput(0)?.buttons ?? 0;
        for (const bit of [1, 2, 4, 8]) if (b & ~was & bit) n[bit]++;
        was = b;
      }, ms);
    }
  });
const total = (o) => Object.values(o).reduce((a, b) => a + b, 0);

try {
  const p = await phone(env, {
    init: () => {
      for (const n of ['pointerup', 'pointercancel']) window.addEventListener(n, (e) => { if (window.__swallow) e.stopImmediatePropagation(); }, { capture: true });
    },
  });
  await watch(p);
  await join2play(p);
  const f = p.fingers;
  const at = {};
  for (const [bit, id] of [[1, '#bPass'], [2, '#bShoot'], [4, '#bThrough'], [8, '#bLong']]) at[bit] = await centre(p.page, id);

  // ---- a minute of hard play: the left thumb never rests, the right one hammers, sometimes with a second finger
  {
    const pressed = { 1: 0, 2: 0, 4: 0, 8: 0 };
    const end = Date.now() + SECONDS * 1000;
    let stickDown = false;
    let a = 0;
    let stuckStick = 0;
    const left = async () => {
      while (Date.now() < end) {
        if (!stickDown) { await f.down(0, 120 + Math.random() * 200, 180 + Math.random() * 150); stickDown = true; }
        for (let i = 0; i < 25 && Date.now() < end; i++) { a += 0.5; await f.move(0, 220 + Math.cos(a) * 90, 250 + Math.sin(a * 1.3) * 80); await sleep(12); }
        if (Math.random() < 0.25) {
          await f.up(0);
          stickDown = false;
          await sleep(60);
          const s = (await state(p)).stick;
          if (s.x || s.y) stuckStick++;
        }
      }
      if (stickDown) await f.up(0);
    };
    const right = async (id) => {
      while (Date.now() < end) {
        const bit = [1, 2, 4, 8][Math.floor(Math.random() * 4)];
        if (mine.has(bit)) { await sleep(5); continue; }
        mine.add(bit);
        await f.down(id, at[bit].x + (Math.random() - 0.5) * 90, at[bit].y + (Math.random() - 0.5) * 80);
        pressed[bit]++;
        await sleep(Math.random() < 0.7 ? Math.random() * 60 : Math.random() * 500);
        await f.up(id);
        setTimeout(() => mine.delete(bit), 110);
        await sleep(40 + Math.random() * 120);
      }
    };
    const mine = new Set();
    await Promise.all([left(), right(1), right(2)]);
    await sleep(250);
    const seen = await p.page.evaluate(() => window.__seen);
    check(`${SECONDS} s of two thumbs and a finger: every press noticed by a computer at 60 pictures a second`, JSON.stringify(seen[16]) === JSON.stringify(pressed), `${total(pressed)} pressed, ${total(seen[16])} noticed`);
    check('and at 30', JSON.stringify(seen[33]) === JSON.stringify(pressed), `${total(seen[33])} noticed`);
    const s = await state(p);
    check('nothing stuck afterwards', s.buttons === 0 && s.wire === 0 && s.fingers === 0 && s.stick.x === 0 && s.stick.y === 0 && !s.charging && stuckStick === 0, JSON.stringify({ b: s.buttons, w: s.wire, f: s.fingers }));
    const order = await p.page.evaluate(() => { const q = window.__stub.sent; let bad = 0; for (let i = 1; i < q.length; i++) if (((q[i].s.seq - q[i - 1].s.seq) & 255) !== 1) bad++; return bad; });
    check('no packet number skipped', order === 0);
    const rate = await p.page.evaluate(() => { const q = window.__stub.sent; return (q.length / (q.at(-1).t - q[0].t)) * 1000; });
    check('the wire is not flooded (under 150 packets a second)', rate < 150, rate.toFixed(0));
  }

  // ---- slides
  {
    await f.down(1, at[1].x, at[1].y);
    for (let i = 1; i <= 10; i++) await f.move(1, at[1].x + ((at[2].x - at[1].x) * i) / 10, at[1].y);
    await sleep(80);
    const s = await state(p);
    check('a thumb slid from Pass to Shoot holds Shoot, and only Shoot', s.buttons === 2 && s.wire === 2);
    await f.move(1, 100, 250); // and on to the stick's side: still the same button, and no stick
    check('a button thumb that strays over the stick moves nobody', (await state(p)).stick.x === 0);
    await f.up(1);
    await sleep(80);
    check('lifted: up', (await state(p)).wire === 0);
  }

  // ---- Slide: the word and the ring
  {
    await p.page.evaluate(() => window.__stub.say({ t: 'possession', v: 'defence' }));
    await sleep(400);
    check('without the ball: Press, Tackle, Switch, Help', (await state(p)).words.join() === 'Press,Tackle,Switch,Help');
    await f.down(1, at[2].x, at[2].y);
    await sleep(120);
    const early = (await state(p)).words[1];
    await sleep(220);
    check('Tackle turns to Slide after a quarter of a second', early === 'Tackle' && (await state(p)).words[1] === 'Slide', early);
    await f.up(1);
    await p.page.evaluate(() => window.__stub.say({ t: 'possession', v: 'attack' }));
    await sleep(700);
    check('and back: Pass, Shoot, Through, Long', (await state(p)).words.join() === 'Pass,Shoot,Through,Long');
  }

  // ---- interruptions
  const hold = async () => {
    await f.down(0, 200, 250);
    await f.move(0, 250, 250);
    await f.down(1, at[2].x, at[2].y);
    await sleep(120);
    const s = await state(p);
    if (!(s.stick.x > 0.5 && s.wire === 2 && s.charging)) throw new Error(`the hold did not take: ${JSON.stringify(s)}`);
  };
  const clean = async (what) => {
    await sleep(60);
    const s = await state(p);
    const host = await p.page.evaluate(() => window.__stub.room.getInput(0));
    check(what, s.buttons === 0 && s.wire === 0 && s.stick.x === 0 && !s.charging && host.buttons === 0 && host.stickX === 0);
  };
  await hold();
  await p.page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await clean('a call or a notification (the page loses focus): everything is let go, the computer knows');
  await f.up(1); await f.up(0);
  await hold();
  await p.page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
  await clean('another app in front: everything is let go');
  await f.up(1); await f.up(0);
  await p.page.evaluate(() => { delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange')); });
  await hold();
  await f.cancel();
  await clean('the system cancels the touches: everything is let go');
  {
    // Safari's old trick: the finger goes and no pointer event says so. Swallowed before the page can hear it.
    await hold();
    await p.page.evaluate(() => { window.__swallow = true; });
    await f.up(1);
    await sleep(60);
    const s = await state(p);
    check('a finger that goes without a pointer event is missed from the touch list and let go; the other stays', s.buttons === 0 && s.stick.x > 0.5);
    await p.page.evaluate(() => { window.__swallow = false; });
    await f.up(0);
  }

  // ---- settings hold the pad still; left hand and large buttons are remembered
  await tap(p.page, '#gearBtn');
  await tap(p.page, '#handSeg button[data-v="right"]');
  await tap(p.page, '#sizeSeg button[data-v="large"]');
  await tap(p.page, '#closeSettings');
  {
    const b = await centre(p.page, '#bPass');
    await f.down(1, b.x, b.y);
    await f.down(0, 700, 250);
    await f.move(0, 740, 250);
    await sleep(60);
    const s = await state(p);
    check('stick under the right thumb: the left side presses, the right side steers', s.wire === 1 && s.stick.x > 0.5 && b.x < 448);
    await f.up(0); await f.up(1);
    const kept = await p.page.evaluate(() => JSON.parse(localStorage.getItem('shoothabibi-pad-settings')));
    check('remembered', kept.stickSide === 'right' && kept.buttonSize === 'large');
  }
  await tap(p.page, '#gearBtn');
  await tap(p.page, '#handSeg button[data-v="left"]');
  await tap(p.page, '#sizeSeg button[data-v="normal"]');
  await tap(p.page, '#closeSettings');

  // ---- the menu state
  {
    await p.page.evaluate(() => window.__stub.say({ t: 'hud', menu: true }));
    await sleep(80);
    const c = await centre(p.page, '#arrows');
    const input = () => p.page.evaluate(() => window.__stub.room.getInput(0));
    const seen = {};
    for (const [d, x, y] of [['right', 80, 0], ['left', -80, 0], ['up', 0, -80], ['down', 0, 80]]) {
      await f.down(0, c.x + x, c.y + y);
      await sleep(50);
      const i = await input();
      seen[d] = [i.stickX, i.stickY];
      await f.up(0);
      await sleep(30);
    }
    check('menu: the arrows are full pushes of the stick', JSON.stringify(seen) === '{"right":[127,0],"left":[-127,0],"up":[0,127],"down":[0,-127]}', JSON.stringify(seen));
    const through = at[4];
    await f.down(1, through.x, through.y);
    await sleep(50);
    check('menu: the whole column is OK (the Pass bit)', (await input()).buttons === 1);
    await f.up(1);
    await f.down(1, at[8].x, at[8].y);
    await sleep(60);
    check('menu: the other column is Back (the Shoot bit)', (await input()).buttons === 2);
    await f.up(1);
    await p.page.evaluate(() => window.__stub.say({ t: 'hud', menu: false }));
    await sleep(60);
  }

  // ---- the link drops while playing
  {
    await hold();
    await p.page.evaluate(() => { window.__stub.answer = 'broker'; window.__stub.drop(); });
    await sleep(900);
    const gone = await state(p);
    await p.page.evaluate(() => { window.__stub.answer = 'ok'; });
    await waitFor(() => p.page.evaluate(() => window.__pad.state.linkOpen), 6000, 'the link again');
    await sleep(100);
    const s = await state(p);
    const ev = await p.page.evaluate(() => window.__stub.events.slice(-2));
    check('a dropped link comes back by itself into the same seat, straight to play', gone.join === 'lost' && s.player === 0 && ev[1] === 'join 0 again' && (await p.page.evaluate(() => document.getElementById('play').classList.contains('on'))), ev.join(', '));
    await f.up(1); await f.up(0);
    const before = await p.page.evaluate(() => { window.__stub.silent = true; return window.__stub.connects; });
    await waitFor(() => p.page.evaluate((n) => window.__stub.connects > n, before), 9000, 'the silence noticed');
    await p.page.evaluate(() => { window.__stub.silent = false; });
    await waitFor(async () => (await state(p)).join === 'live', 6000, 'back after the silence');
    check('a link that goes silent without a word is noticed and replaced', true);
  }
  check('no page errors', p.errors.length === 0, p.errors.join('; '));
  await p.ctx.close();

  // ---- what tests/e2e/pairing.mjs does on this page, step for step (844 x 390, mouse for the stick)
  {
    const q = await phone(env, { width: 844, height: 390, token: 'tok-one' });
    const on = (id) => q.page.evaluate((x) => document.getElementById(x).classList.contains('on'), id);
    await gravity(q.page, 30);
    await tap(q.page, '#connectBtn');
    await waitFor(() => on('calibrate'), 5000, 'calibrate');
    const stack = await q.page.evaluate(() => window.__permissionStack);
    check('e2e: motion asked once, from the tap handler itself', (await q.page.evaluate(() => window.__permissionCalls)) === 1 && stack.includes('onConnectTap') && !stack.includes('connectFlow'));
    await sleep(400);
    await tap(q.page, '#setBtn');
    await waitFor(() => on('play'), 5000, 'play');
    check('e2e: Set takes 30 degrees as neutral', Math.abs((await state(q)).neutral - 30) < 1.5);
    const box = async (sel) => centre(q.page, sel);
    await sleep(250);
    const home = await box('#stickBase');
    check('e2e: the stick is at home', Math.abs(home.x - 0.3 * 844) < 3 && Math.abs(home.y - 0.62 * 390) < 3, `${home.x.toFixed(0)},${home.y.toFixed(0)}`);
    await q.page.mouse.move(150, 250);
    await q.page.mouse.down();
    await q.page.mouse.move(180, 250, { steps: 3 });
    await sleep(100);
    const b1 = await box('#stickBase');
    const k1 = await box('#stickKnob');
    check('e2e: base under the thumb, knob at the offset', Math.abs(b1.x - 150) < 3 && Math.abs(b1.y - 250) < 3 && Math.abs(k1.x - 180) < 3);
    await q.page.mouse.up();
    await sleep(500);
    const b2 = await box('#stickBase');
    const k2 = await box('#stickKnob');
    check('e2e: both home again', Math.abs(b2.x - home.x) < 3 && Math.abs(k2.x - b2.x) < 2 && Math.abs(k2.y - b2.y) < 2);
    await q.page.mouse.move(150, 250);
    await q.page.mouse.down();
    await q.page.mouse.move(150, 190, { steps: 4 });
    await sleep(60);
    const full = await q.page.evaluate(() => window.__stub.room.getInput(0).stickY);
    await q.page.mouse.move(150, 221);
    await sleep(60);
    const walk = await q.page.evaluate(() => window.__stub.room.getInput(0).stickY / 127);
    check('e2e: 60 px up is full, 29 px is a walk of 2.2 to 2.9 m/s', full === 127 && walk > 0.42 && walk < 0.57, `${full}, ${walk.toFixed(2)}`);
    await q.page.mouse.up();
    await gravity(q.page, 55);
    await sleep(900);
    const run = await state(q);
    check('e2e: 25 degrees flatter is a full sprint', run.tilt > 120, `${run.tilt}`);
    await gravity(q.page, 5);
    await sleep(900);
    check('e2e: lifted: no tilt value, an empty bar', (await state(q)).tilt === 0 && parseFloat(await q.page.evaluate(() => document.getElementById('tiltFill').style.width)) === 0);
    await gravity(q.page, 30);
    await q.page.setViewportSize({ width: 800, height: 340 });
    await tap(q.page, '#gearBtn');
    await waitFor(() => on('settings'), 2000, 'settings');
    const bottoms = await q.page.evaluate(() => [...document.querySelectorAll('#settings .seg')].map((e) => e.getBoundingClientRect().bottom));
    check('e2e: the settings fit 800 x 340', Math.max(...bottoms) <= 340, Math.max(...bottoms).toFixed(0));
    await tap(q.page, '#tiltSeg button[data-v="off"]');
    await tap(q.page, '#closeSettings');
    const sb = await q.page.locator('#sprintBtn').boundingBox();
    const bt = await q.page.locator('#bThrough').boundingBox();
    check('e2e: the Sprint button is on the right half, clear of the four', sb.x >= 398 && sb.width > 80 && sb.x + sb.width <= bt.x, `${sb.x.toFixed(0)} to ${(sb.x + sb.width).toFixed(0)}, Through from ${bt.x.toFixed(0)}`);
    const sc = await centre(q.page, '#sprintBtn');
    await q.fingers.down(1, sc.x, sc.y);
    await sleep(60);
    check('e2e: and it sprints', (await state(q)).wire === 16);
    await q.fingers.up(1);
    await tap(q.page, '#gearBtn');
    await tap(q.page, '#tiltSeg button[data-v="on"]');
    await tap(q.page, '#closeSettings');
    await tap(q.page, '#recalBtn');
    await waitFor(() => on('calibrate'), 3000, 'calibrate again');
    await tap(q.page, '#setBtn');
    await waitFor(() => on('play'), 3000, 'play again');
    check('e2e: the top-bar Set and back', true);
    check('no page errors', q.errors.length === 0, q.errors.join('; '));
    await q.ctx.close();
  }
  // ---- by itself: nobody taps Ready
  {
    const q = await phone(env, { token: 'self' });
    await gravity(q.page, 40);
    await tap(q.page, '#connectBtn');
    await waitFor(async () => (await state(q)).calibrated, 6000, 'neutral by itself');
    await sleep(200);
    const s = await state(q);
    check('held still, the angle becomes neutral by itself', Math.abs(s.neutral - 40) < 1.5 && s.tilt === 0, s.neutral.toFixed(1));
    await q.ctx.close();
    // joined with the phone upright: nothing is taken as neutral until it is turned
    const u = await phone(env, { token: 'upright', width: 414, height: 896 });
    await gravity(u.page, 40);
    await tap(u.page, '#connectBtn');
    await sleep(3500);
    const up = (await state(u)).calibrated;
    await u.page.setViewportSize({ width: 896, height: 414 });
    await waitFor(async () => (await state(u)).calibrated, 6000, 'neutral after turning');
    check('upright, no neutral is taken; turned, it is', up === false);
    await u.ctx.close();
    // tapped Ready before the sensor said anything
    const r = await phone(env, { token: 'early' });
    await tap(r.page, '#connectBtn');
    await waitFor(() => r.page.evaluate(() => document.getElementById('calibrate').classList.contains('on')), 5000, 'calibrate');
    await tap(r.page, '#setBtn');
    await gravity(r.page, 45);
    await sleep(600);
    const e = await state(r);
    check('Ready tapped before the first motion reading: the first reading is neutral, no sprint by accident', e.tilt === 0 && Math.abs(e.neutral - 45) < 1.5, `${e.neutral.toFixed(1)}`);
    await r.ctx.close();
  }
} catch (e) {
  failed++;
  console.log('ERROR', e);
} finally {
  await env.close();
}
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exit(failed ? 1 : 0);
