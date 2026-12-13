// The match camera in a headless browser (Round 8, builder G; PRD section 7, "Camera"). A match on the keyboard seat is stepped with
// `__game.advance`, its human played by a simple script that runs at the ball (or with it towards goal) and passes now and then, pressing
// the keys the way the screen shows. In open play it checks, for each camera angle:
//   - the ball and the player the human controls are on screen on every frame (the hard rule), at every angle;
//   - TV (the broadcast main camera) shows 8 to 14 players in the median, Wide more than TV, TV Close fewer;
//   - Near, Normal and Far really change the distance;
//   - V turns to the next angle, says its name, and End to End turns the stick with the picture.
// Usage: node tests/e2e/camera.mjs   (port: E2E_PORT, default 5333). No internet needed.
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { launch } from './launch.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.E2E_PORT ?? 5333);
const BASE = `https://localhost:${PORT}`;
const STEPS = 2400;

const results = [];
function check(name, ok, detail = '') {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
}

let server;
let browser;
let exitCode = 0;
const hard = setTimeout(async () => {
  console.error('HARD TIMEOUT: the camera test took too long, shutting down');
  try { await browser?.close(); } catch {}
  try { await server?.close(); } catch {}
  process.exit(3);
}, 600_000);

try {
  server = await createServer({ root: ROOT, logLevel: 'error', server: { port: PORT, strictPort: true, host: 'localhost' } });
  await server.listen();
  browser = await launch();
  const page = await (await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } })).newPage();
  page.on('pageerror', (e) => console.log(`pageerror: ${e.message}`));
  // `gfx=minimum`: this test checks where the camera looks, not the graphics
  await page.goto(`${BASE}/?seed=7&kickoff=0&difficulty=normal&gfx=minimum`);
  await page.waitForFunction(() => !!window.__game?.match, null, { timeout: 60000 });
  check('3D scene started (WebGL)', (await page.evaluate(() => window.__game.stageError)) === '');
  await page.evaluate(() => {
    window.__game.manual = true;
    window.setCam = (angle, zoom) => {
      const f = window.__game.front;
      for (let i = 0; i < 6 && f.options.camera !== angle; i++) f.send({ t: 'camera' });
      if (f.options.zoom !== zoom) {
        f.send({ t: 'open', screen: 'settings' });
        f.send({ t: 'press', id: 'tab', value: 'picture' });
        f.send({ t: 'press', id: 'zoom', value: zoom });
        f.send({ t: 'open', screen: 'none' });
      }
      return f.options.camera === angle && f.options.zoom === zoom;
    };
    // `wild`: now and then he runs away from the ball, and he plays long balls: the camera has to widen for him
    window.botKeys = (step, wild) => {
      const g = window.__game, w = g.world, m = g.match;
      const c = m.controlled(0);
      const p = w.players[c];
      if (!p) return [];
      const b = w.ball;
      let dx, dy;
      if (b.owner === c) {
        const keeper = w.players.find((q) => q.team === p.team && q.keeper.side !== 0);
        const attack = keeper ? -keeper.keeper.side : 1;
        dx = attack * 52 - p.x;
        dy = -p.y * 0.5 + Math.sin(step / 90) * 8;
      } else {
        dx = b.x - p.x;
        dy = b.y - p.y;
        if (wild && step % 300 < 110) [dx, dy] = [-dx, -dy];
      }
      // the keys are the screen's directions: turn the wanted direction on the pitch into the screen's axes
      const a = g.screenAxes();
      const sx = dx * a.rightX + dy * a.rightY, sy = dx * a.upX + dy * a.upY;
      const len = Math.hypot(sx, sy);
      const keys = [];
      if (len > 0.8) {
        if (sx > 0.38 * len) keys.push('KeyD');
        if (sx < -0.38 * len) keys.push('KeyA');
        if (sy > 0.38 * len) keys.push('KeyW');
        if (sy < -0.38 * len) keys.push('KeyS');
      }
      if (b.owner === c && step % 150 === 0) keys.push('KeyJ');
      if (wild && b.owner === c && step % 90 === 40) keys.push('KeyI');
      return keys;
    };
  });
  let held = new Set();
  const press = async (keys) => {
    const want = new Set(keys);
    for (const k of held) if (!want.has(k)) await page.keyboard.up(k);
    for (const k of want) if (!held.has(k)) await page.keyboard.down(k);
    held = want;
  };
  const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

  /**
   * One stretch of play at an angle and a zoom: players on screen in open play, and how often the ball or the controlled man was off it (on
   * every frame the match camera draws, dead balls too; not under the low set-piece camera or a replay). `pressV`: V is pressed half way.
   */
  const stretch = async (angle, zoom, seed, { wild = false, pressV = false } = {}) => {
    await press([]);
    await page.evaluate((s) => window.__game.restart(s), seed);
    if (!(await page.evaluate(([a, z]) => window.setCam(a, z), [angle, zoom]))) throw new Error(`could not set the camera to ${angle} ${zoom}`);
    await page.evaluate(() => { window.__game.kickOff(); window.__game.advance(0, { draw: 6, dt: 0.1 }); });
    const counts = [], zooms = [];
    let off = 0, ballOff = 0, checked = 0;
    for (let s = 0; s < STEPS; s += 4) {
      if (pressV && s === STEPS / 2) await page.keyboard.press('KeyV');
      await press(await page.evaluate(([s, wild]) => window.botKeys(s, wild), [s, wild]));
      const r = await page.evaluate(() => {
        const g = window.__game;
        // four steps, then one frame drawn with its real time (the camera's lag is real)
        g.advance(4, { draw: 1, dt: 4 / 60 });
        const sc = g.screen();
        const sp = g.setPiece();
        const c = g.match.controlled(0);
        const own = !(sp && sp.weight > 0) && !(g.replay() && g.replay().phase !== 'idle') && g.summary().steps > 240;
        return {
          own,
          open: own && !g.world.dead && g.match.state === 'play',
          n: sc.players.filter((p) => p.active && p.onScreen).length,
          zoom: sc.zoom,
          ctl: c < 0 || sc.players[c].onScreen,
          ball: sc.ball.onScreen,
          finished: g.match.finished,
        };
      });
      if (r.finished) break;
      if (!r.own) continue;
      checked++;
      if (!r.ctl) off++;
      if (!r.ball) ballOff++;
      if (!r.open) continue;
      counts.push(r.n);
      zooms.push(r.zoom);
    }
    await press([]);
    const out = { angle, zoom, seed, wild, pressV, counts, samples: counts.length, checked, median: median(counts), mean: +mean(counts).toFixed(2), zoomMedian: +median(zooms).toFixed(3), zoomMost: +Math.max(...zooms).toFixed(2), off, ballOff };
    console.log(`      ${JSON.stringify({ ...out, counts: undefined })}`);
    return out;
  };

  const runs = {};
  for (const seed of [7, 11]) for (const [a, z] of [['tv', 'normal'], ['close', 'normal'], ['wide', 'normal']]) runs[`${a}-${z}-${seed}`] = await stretch(a, z, seed);
  for (const [a, z] of [['tv', 'near'], ['tv', 'far'], ['high', 'normal'], ['end', 'normal']]) runs[`${a}-${z}-7`] = await stretch(a, z, 7);
  // a human who runs away from the ball and plays long balls, at every angle, and V pressed in the middle of play (the camera moves while it is checked)
  for (const [a, z] of [['tv', 'normal'], ['close', 'near'], ['wide', 'far'], ['high', 'normal'], ['end', 'far']]) runs[`${a}-${z}-wild`] = await stretch(a, z, 13, { wild: true, pressV: true });
  const all = Object.values(runs);
  check('every stretch had open play to measure', all.every((r) => r.samples > 200), all.map((r) => r.samples).join(' '));
  check('the ball and the controlled player are on screen on every frame, at every angle and zoom, and while the angle changes', all.every((r) => r.off === 0 && r.ballOff === 0 && r.checked > 400), all.map((r) => `${r.angle}/${r.zoom}${r.wild ? '/wild' : ''}: ${r.off}+${r.ballOff} of ${r.checked}`).join(', '));
  const tvAll = [...runs['tv-normal-7'].counts, ...runs['tv-normal-11'].counts];
  check('TV shows 8 to 14 players in the median, over two stretches of play', median(tvAll) >= 8 && median(tvAll) <= 14, `median ${median(tvAll)} (${runs['tv-normal-7'].median} and ${runs['tv-normal-11'].median})`);
  for (const seed of [7, 11]) {
    const tv = runs[`tv-normal-${seed}`];
    const close = runs[`close-normal-${seed}`], wide = runs[`wide-normal-${seed}`];
    check(`Wide shows more players than TV, TV Close fewer (seed ${seed})`, wide.mean > tv.mean && close.mean < tv.mean, `close ${close.mean}, tv ${tv.mean}, wide ${wide.mean}`);
  }
  const near = runs['tv-near-7'], normal = runs['tv-normal-7'], far = runs['tv-far-7'];
  check('Near, Normal and Far really change the distance (at least a tenth each way)', near.zoomMedian < normal.zoomMedian * 0.9 && far.zoomMedian > normal.zoomMedian * 1.1, `${near.zoomMedian} / ${normal.zoomMedian} / ${far.zoomMedian}`);
  check('High shows (nearly) the whole team shape', runs['high-normal-7'].median >= 18, `median ${runs['high-normal-7'].median}`);

  // ---- V in play: the next angle, its name on screen, and the stick turns with the End to End picture
  await page.evaluate(() => window.setCam('tv', 'normal'));
  await page.evaluate(() => { window.__game.restart(7); window.__game.kickOff(); window.__game.advance(600, { draw: 2, dt: 0.1 }); });
  await page.keyboard.press('KeyV');
  const afterV = await page.evaluate(() => ({ camera: window.__game.front.options.camera, caption: document.getElementById('hudCaption')?.textContent ?? '' }));
  check('V turns to the next angle and says its name', afterV.camera === 'close' && /TV Close/.test(afterV.caption), JSON.stringify(afterV));
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('shoot-habibi.options') ?? '{}').camera);
  check('and the angle is remembered', stored === 'close', String(stored));
  await page.keyboard.press('KeyV');
  await page.keyboard.press('KeyV');
  // from High to End to End, in one go so no frame of the page's own comes between: the stick's axes turn a little at a time, not in one cut
  const turn = await page.evaluate(() => {
    const g = window.__game;
    g.advance(0, { draw: 12, dt: 0.1 });
    const ups = [g.screenAxes().upX];
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyV', key: 'v' }));
    for (let i = 0; i < 12; i++) {
      g.advance(0, { draw: 1, dt: 1 / 20 });
      ups.push(g.screenAxes().upX);
    }
    return { camera: g.front.options.camera, ups };
  });
  const steps = turn.ups.map((u, i) => Math.abs(u - (turn.ups[i - 1] ?? 0)));
  check('End to End is reached smoothly (no cut), and up on the stick then runs down the pitch towards the goal', turn.camera === 'end' && Math.abs(turn.ups[0]) < 0.01 && Math.abs(turn.ups.at(-1)) > 0.99 && Math.max(...steps.slice(1)) < 0.5 && turn.ups.filter((u) => Math.abs(u) > 0.02 && Math.abs(u) < 0.98).length >= 4, `${turn.camera}: ${turn.ups.map((u) => u.toFixed(2)).join(' ')}`);
  await page.keyboard.press('KeyV');
  check('and V once more is back to TV', (await page.evaluate(() => window.__game.front.options.camera)) === 'tv');
} catch (e) {
  exitCode = 1;
  console.log(`CAMERA E2E ERROR: ${e.stack ?? e.message}`);
} finally {
  clearTimeout(hard);
  try { await browser?.close(); } catch {}
  try { await server?.close(); } catch {}
}
const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
if (exitCode === 0 && failed > 0) exitCode = 1;
console.log(exitCode === 0 ? 'CAMERA E2E PASS' : 'CAMERA E2E FAIL');
process.exit(exitCode);
