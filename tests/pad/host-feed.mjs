/** The computer's page really tells a phone about its player: a match, a pause with its menu, a goal, half time. No internet. Run: node tests/pad/host-feed.mjs */
import { open, sleep, waitFor } from './harness.mjs';

const env = await open();
let failed = 0;
const check = (name, ok, detail) => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${JSON.stringify(detail)}`); };
try {
  const page = await (await env.browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 640, height: 360 } })).newPage();
  page.on('pageerror', (e) => check('no page error', false, e.message));
  await page.goto(`${env.base}/?seed=3&kickoff=0&gfx=minimum`);
  await waitFor(() => page.evaluate(() => !!window.__join && !!window.__game?.match), 30000, 'the match page');
  await page.evaluate(() => { window.__p = window.__join(); });
  const huds = () => page.evaluate(() => window.__p.got.filter((m) => m.t === 'hud'));
  const merged = async () => Object.assign({}, ...(await huds()));
  await waitFor(async () => (await huds()).length > 0, 8000, 'the first hud message');
  const m = await merged();
  check('colour, number, name, stamina, link and menu', /^#[0-9a-f]{6}$/i.test(m.colour) && m.number > 0 && m.name.length > 0 && m.stamina === 100 && m.link === 3 && m.menu === false, m);
  // play a little with the stick pushed and full sprint, then pause from the phone
  await page.evaluate(() => { window.__t = setInterval(() => window.__p.state({ stickX: 127, tilt: 127 }), 16); });
  await sleep(4000);
  check('stamina falls in a sprint', (await merged()).stamina < 100, (await merged()).stamina);
  await page.evaluate(() => { clearInterval(window.__t); window.__t = setInterval(() => window.__p.state({}), 16); window.__p.say({ t: 'pause' }); });
  await waitFor(async () => (await merged()).menu === true, 4000, 'menu on');
  check('Pause on the phone opens the menu state', true, 'menu: true');
  await page.evaluate(() => window.__p.say({ t: 'pause' }));
  await waitFor(async () => (await merged()).menu === false, 4000, 'menu off');
  check('and closes it', true, 'menu: false');
  await page.evaluate(() => { window.__game.match.score[0]++; });
  await waitFor(async () => (await huds()).some((x) => x.moment === 'goal'), 4000, 'the goal');
  check('a goal', true, (await huds()).find((x) => x.moment === 'goal'));
  await page.evaluate(() => { window.__game.match.half = 2; });
  await waitFor(async () => (await huds()).some((x) => x.moment === 'half'), 4000, 'half time');
  check('half time', true, (await huds()).find((x) => x.moment === 'half'));
  const n = (await huds()).length;
  await sleep(2000);
  check('quiet when nothing changes (under 5 messages a second)', (await huds()).length - n < 10, (await huds()).length - n);
} catch (e) { failed++; console.log('ERROR', e); } finally { await env.close(); }
process.exit(failed ? 1 : 0);
