// Boots the BUILT game (dist/) in a headless browser and fails if a page does not start. The browser tests run the dev server, which
// never shows a fault in how the build splits the code: on 2026-12-13 two built chunks imported each other and the published page stayed
// black while every test passed. Run after `vite build`: node tools/check-dist.mjs [--base /shoot-habibi-2026/] [--port 5393] [--dist dist]
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { launch } from '../tests/e2e/launch.mjs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const PORT = Number(arg('--port', process.env.DIST_PORT ?? 5393));
const BASE = arg('--base', '/');
const OUT = arg('--dist', 'dist');
const ROOT = join(import.meta.dirname, '..');
const url = (path) => `https://localhost:${PORT}${BASE}${path}`;

const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--base', BASE, '--outDir', OUT], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
const stop = () => {
  try {
    process.kill(-server.pid);
  } catch {}
};
let failed = 0;
const check = (ok, name, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) failed++;
};
let browser;
try {
  await new Promise((done, fail) => {
    const t = setTimeout(() => fail(new Error('the preview server did not start')), 20000);
    server.stdout.on('data', (d) => {
      if (String(d).includes('localhost')) {
        clearTimeout(t);
        done();
      }
    });
  });
  browser = await launch();
  const open = async (path, ready, what) => {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('response', (r) => {
      if (r.status() >= 400 && !r.url().endsWith('favicon.ico')) errors.push(`${r.status()} ${r.url()}`);
    });
    await page.goto(url(path), { waitUntil: 'load' });
    let up = false;
    for (let i = 0; i < 60 && !up; i++) {
      up = await page.evaluate(ready).catch(() => false);
      if (!up) await page.waitForTimeout(250);
    }
    check(up && errors.length === 0, what, errors.slice(0, 2).join(' | '));
    await ctx.close();
  };
  await open('?menu=1', () => !!window.__game?.front, 'the built host page starts with its menus');
  await open('?mode=match&seed=1', () => !!window.__game?.match && document.querySelector('canvas') !== null, 'a built match starts');
  await open('review.html', () => document.querySelectorAll('canvas').length > 0 && !!document.querySelector('select'), 'the built review page starts');
  await open('pad/?room=ABCD', () => !!window.__pad, 'the built phone page starts');
} catch (e) {
  console.log(`DIST ERROR: ${e.message}`);
  failed++;
} finally {
  await browser?.close();
  stop();
}
console.log(failed ? `DIST CHECK FAIL (${failed})` : 'DIST CHECK OK');
process.exit(failed ? 1 : 0);
