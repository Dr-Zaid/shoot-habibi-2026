/** One real pairing over the public pairing service, port 5273: join, steer, press, drop, come back. Needs internet. Exit 2: the service is down. */
import { centre, gravity, open, phone, sleep, tap, waitFor } from './harness.mjs';

const env = await open({ real: true });
let code = 0;
const check = (name, ok, detail = '') => { if (!ok) code = 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail}`); };
try {
  const host = await (await env.browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 640, height: 360 } })).newPage();
  await host.goto(`${env.base}/?mode=practice&gfx=minimum`);
  const room = await waitFor(() => host.evaluate(() => window.__game?.roomCode || ''), 30000, 'room').catch(() => '');
  if (!room) { console.log('PAIRING SERVICE NOT REACHABLE:', await host.evaluate(() => document.getElementById('banner')?.textContent)); code = 2; throw new Error('service down'); }
  const ctl = () => host.evaluate(() => window.__game.controllers()[0]);
  const state = (p) => p.page.evaluate(() => window.__pad.state);
  const pcs = () => {
    window.__pcs = [];
    window.RTCPeerConnection = class extends window.RTCPeerConnection { constructor(...a) { super(...a); window.__pcs.push(this); } };
  };
  let p = await phone(env, { room, token: 'real', init: pcs });
  await gravity(p.page, 30);
  let t0 = Date.now();
  await tap(p.page, '#connectBtn');
  await waitFor(() => p.page.evaluate(() => document.body.dataset.screen === 'calibrate'), 25000, 'joined');
  check('joined', true, `${Date.now() - t0} ms`);
  await waitFor(async () => (await state(p)).calibrated, 8000, 'calibrated by itself');
  await p.fingers.down(0, 200, 250);
  await p.fingers.move(0, 260, 250);
  const b = await centre(p.page, '#bPass');
  await p.fingers.down(1, b.x, b.y);
  await sleep(1500);
  const c = await ctl();
  check('stick and Pass arrive on the fast channel', c.channel === 'unreliable' && c.state.stickX === 127 && (c.state.buttons & 1) === 1, `${c.packetsPerSecond.toFixed(0)} a second, lost ${c.lostPercent.toFixed(1)}%`);
  await p.fingers.up(1);
  await p.fingers.up(0);
  check('the hud message arrives', await p.page.evaluate(() => document.getElementById('link').dataset.bars > 0 && document.getElementById('stamina').classList.contains('on')));
  // the link dies under the phone without a word: the phone notices, and finds its own seat again
  await waitFor(() => p.page.evaluate(() => window.__pad.state.join === 'live'), 5000, 'live');
  t0 = Date.now();
  await p.page.evaluate(() => { for (const c of window.__pcs.splice(0)) c.close(); });
  await waitFor(() => p.page.evaluate(() => window.__pcs.length > 0 && window.__pad.state.join === 'live'), 40000, 'back by itself');
  await waitFor(async () => (await ctl()).connected && (await ctl()).state !== null, 5000, 'the computer hears it again');
  check('a dead link is replaced by itself, same seat, still on the play screen', (await state(p)).player === 0 && (await p.page.evaluate(() => document.body.dataset.screen)) === 'play', `${Date.now() - t0} ms`);
  await p.ctx.close();
  await waitFor(async () => !(await ctl()).connected, 15000, 'the drop');
  p = await phone(env, { room, token: 'real' });
  await gravity(p.page, 30);
  t0 = Date.now();
  await tap(p.page, '#connectBtn');
  await waitFor(async () => (await ctl()).connected && (await state(p)).linkOpen, 25000, 'back');
  check('the same phone is back in its seat', (await state(p)).player === 0, `${Date.now() - t0} ms`);
  // a code that is not there
  const w = await phone(env, { room: 'ZZZZ', token: 'lost' });
  await tap(w.page, '#connectBtn');
  await waitFor(() => w.page.evaluate(() => document.getElementById('connectBtn').textContent === 'Try again'), 25000, 'the friendly message');
  check('a room that is not there says so', true, await w.page.evaluate(() => document.getElementById('connectMsg').textContent));
} catch (e) { if (!code) code = 1; console.log('ERROR', e.message); } finally { await env.close(); }
process.exit(code);
