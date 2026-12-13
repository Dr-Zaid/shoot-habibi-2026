// Draws the pitch-side boards: one picture with eight boards, public/assets/boards/boards.webp, which src/render/stadium/boards.ts puts round the pitch.
//
//   node tools/boards.mjs [preview.png]
//
// TO ADD OR CHANGE A BOARD: edit the list BOARDS below and run this again. That is the only place. `name` is the big line, `line` the small one.
// There are exactly eight rows; the first is the game's own name and the stadium shows it at every fourth place. Zaid's own businesses (Zaid AI
// Class, Evoslash) are not here: he has not approved wording for them yet. When he does, put them in place of any other row.
//
// Every brand here is made up for this game. Before adding one, search the web for the name: no real company, no pun on a real company's name.
// The letters are drawn with open fonts (SIL Open Font Licence 1.1) fetched from the npm registry into a temporary folder; only the picture is kept.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const PROJECT = join(import.meta.dirname, '..');
const require = createRequire(join(PROJECT, 'package.json'));
const { chromium } = require('playwright-core');
const sharp = require('sharp');

const FONTS = {
  anton: ['@fontsource/anton@5.3.1', 'anton-latin-400-normal.woff2'],
  bowlby: ['@fontsource/bowlby-one@5.3.1', 'bowlby-one-latin-400-normal.woff2'],
  rubik: ['@fontsource/rubik-mono-one@5.3.1', 'rubik-mono-one-latin-400-normal.woff2'],
  lilita: ['@fontsource/lilita-one@5.3.1', 'lilita-one-latin-400-normal.woff2'],
  archivo: ['@fontsource/archivo-black@5.3.1', 'archivo-black-latin-400-normal.woff2'],
  bungee: ['@fontsource/bungee@5.3.1', 'bungee-latin-400-normal.woff2'],
  lalezar: ['@fontsource/lalezar@5.3.1', 'lalezar-arabic-400-normal.woff2'],
};

const ball = '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="#fff"/><path fill="#0b1330" d="M50 31l18 13-7 21H39l-7-21zM50 4l12 9-12 9-12-9zM93 40l3 16-13 5-6-13zM7 40l-3 16 13 5 6-13zM75 84l-13 8-5-12 11-9zM25 84l13 8 5-12-11-9z"/></svg>';
const bowl = '<svg viewBox="0 0 100 100"><path fill="#5a2d10" d="M6 48h88c0 26-18 42-44 42S6 74 6 48z"/><ellipse cx="50" cy="47" rx="44" ry="17" fill="#fff3d6"/><path fill="none" stroke="#d99a3c" stroke-width="6" stroke-linecap="round" d="M25 47c6-11 44-12 46 0 1 8-30 9-30 1 0-5 14-5 16-1"/></svg>';
const spit = '<svg viewBox="0 0 100 100"><path stroke="#ffe9c9" stroke-width="5" d="M50 2v96"/><path fill="#ffd08a" d="M26 14h48l-5 14H31z"/><path fill="#fff" d="M31 31h38l-4 13H35z"/><path fill="#ffd08a" d="M35 47h30l-4 13H39z"/><path fill="#fff" d="M39 63h22l-4 12H43z"/><path fill="#ffe9c9" d="M28 86h44v7H28z"/></svg>';
const plane = '<svg viewBox="0 0 100 100"><path fill="#fff" d="M96 42c0-7-9-9-17-7l-20 4L30 14l-9 3 15 27-17 4-10-8-7 2 9 18c2 4 6 4 10 3l66-14c5-1 9-3 9-7z"/><path fill="none" stroke="#fff" stroke-width="5" stroke-dasharray="9 9" d="M20 82c18-4 40-9 62-13"/></svg>';
const jar = '<svg viewBox="0 0 100 100"><rect x="26" y="6" width="48" height="14" rx="4" fill="#ffe36b"/><rect x="20" y="23" width="60" height="71" rx="12" fill="#eaffd8"/><g fill="#2f8f3a"><rect x="29" y="38" width="12" height="46" rx="6"/><rect x="44" y="32" width="12" height="52" rx="6"/><rect x="59" y="40" width="12" height="44" rx="6"/></g></svg>';
const fire = '<svg viewBox="0 0 100 100"><path fill="#ff5a1f" d="M54 3c4 20 30 30 30 58 0 21-15 36-34 36S16 82 16 62c0-15 9-24 15-33 3 7 5 10 10 13 4-13 9-24 13-39z"/><path fill="#ffd23d" d="M52 46c3 12 16 17 16 32 0 11-8 18-18 18s-18-7-18-18c0-9 6-13 9-19 2 4 4 5 6 6 2-6 4-12 5-19z"/></svg>';
const tea = '<svg viewBox="0 0 100 100"><path fill="#ffb52e" d="M31 30h38c0 14-9 18-9 28s7 14 7 32H33c0-18 7-22 7-32s-9-14-9-28z"/><path fill="#ffe9c2" d="M28 22h44l-3 10H31z"/><ellipse cx="50" cy="93" rx="32" ry="5" fill="#ffe9c2"/><path fill="none" stroke="#ffe9c2" stroke-width="4" stroke-linecap="round" d="M42 15c-5-6 5-7 0-13M57 15c-5-6 5-7 0-13"/></svg>';
const tray = '<svg viewBox="0 0 100 100"><path fill="#fff1d8" d="M12 66a38 38 0 0 1 76 0z"/><rect x="4" y="70" width="92" height="9" rx="4" fill="#fff1d8"/><circle cx="50" cy="23" r="6" fill="#fff1d8"/><path fill="none" stroke="#c8251b" stroke-width="5" stroke-linecap="round" d="M28 58a24 24 0 0 1 16-16"/></svg>';

const BOARDS = [
  { name: 'SHOOT HABIBI', after: '<b style="color:#ffc23d">2026</b>', arabic: 'شوت حبيبي', icon: ball, font: 'anton', size: 116, back: 'linear-gradient(100deg,#0b1330,#1a2c74 55%,#0b1330)', ink: '#fff' },
  { name: 'LARGE LUNCH MODEL', line: 'Trained on<br>leftovers', icon: tray, font: 'bowlby', size: 80, back: '#d42a1e', ink: '#fff1d8' },
  { name: 'Artificial Hummus', line: 'SMOOTH AT<br>EVERY LAYER', icon: bowl, font: 'lilita', size: 112, back: '#f2c46d', ink: '#5a2d10' },
  { name: 'THE TURNING TEST', line: 'Real shawarma,<br>or not?', icon: spit, font: 'bungee', size: 82, back: 'linear-gradient(90deg,#e2540c,#b9260f)', ink: '#fff' },
  { name: 'HALLUCINAIR', line: 'WE ARE QUITE SURE<br>THIS FLIGHT EXISTS', icon: plane, font: 'rubik', size: 80, back: 'linear-gradient(90deg,#1286e0,#4cc0ff)', ink: '#fff' },
  { name: 'PICKLE PIPELINE', line: 'Crunching data<br>since Tuesday', icon: jar, font: 'archivo', size: 88, back: '#0d4d2b', ink: '#d9ff9e' },
  { name: 'UNCLE BATCH GRILL', line: '64 skewers<br>at a time', icon: fire, font: 'bowlby', size: 80, back: '#17110f', ink: '#ffd23d' },
  { name: 'Infinite Tea Loop', line: '<code>while (thirsty)<br>&nbsp;&nbsp;pour();</code>', icon: tea, font: 'lilita', size: 112, back: 'linear-gradient(90deg,#5b1250,#8a1f63)', ink: '#ffe9c2' },
];

// a board is 12.2 m by 1.3 m: drawn at that shape, then squeezed into its row of the picture
const W = 1504, H = 160, OUT_W = 1024, ROW = 128;
const SMALL = { bowlby: 'lilita', lilita: 'archivo', bungee: 'archivo', rubik: 'archivo', archivo: 'lilita' };

const temp = mkdtempSync(join(tmpdir(), 'boards-'));
let css = '';
for (const [name, [pack, file]] of Object.entries(FONTS)) {
  const tgz = execFileSync('npm', ['pack', pack, '--silent', '--pack-destination', temp], { cwd: temp }).toString().trim();
  execFileSync('tar', ['xzf', join(temp, tgz), '-C', temp, `package/files/${file}`]);
  css += `@font-face{font-family:${name};src:url(data:font/woff2;base64,${readFileSync(join(temp, 'package', 'files', file)).toString('base64')})}\n`;
}
const html = `<!doctype html><meta charset="utf-8"><style>${css}
*{box-sizing:border-box;margin:0} body{width:${W}px}
.b{width:${W}px;height:${H}px;display:flex;align-items:center;justify-content:center;gap:34px;white-space:nowrap;overflow:hidden;line-height:1}
.b svg{height:124px;width:124px;flex:none} .s{font-size:36px;line-height:1.12;opacity:.94} code{font:700 33px/1.2 Menlo,monospace}
.a{font-family:lalezar;font-size:98px;line-height:.9;padding-top:6px;direction:rtl}
</style>${BOARDS.map(b => `<div class="b" style="background:${b.back};color:${b.ink}">${b.icon}<span style="font-family:${b.font};font-size:${b.size}px">${b.name} ${b.after ?? ''}</span>${b.arabic ? `<span class="a" lang="ar">${b.arabic}</span>` : ''}${b.line ? `<span class="s" style="font-family:${SMALL[b.font]}">${b.line}</span>` : ''}</div>`).join('')}`;

const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
const exe = readdirSync(cache).filter(n => n.startsWith('chromium_headless_shell-')).sort().reverse()
  .flatMap(n => readdirSync(join(cache, n)).flatMap(s => ['chrome-headless-shell', 'headless_shell'].map(b => join(cache, n, s, b)))).find(p => existsSync(p));
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--mute-audio'] });
try {
  const page = await browser.newPage({ viewport: { width: W, height: H * BOARDS.length } });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  const wide = await page.evaluate(() => [...document.querySelectorAll('.b')].filter(b => b.scrollWidth > b.clientWidth || [...b.children].reduce((a, c) => a + c.getBoundingClientRect().width + 34, -34) > b.clientWidth - 40).map(b => `${b.textContent} (${[...b.children].map(c => Math.round(c.getBoundingClientRect().width)).join(' + ')} of ${b.clientWidth})`));
  if (wide.length) throw new Error('too wide for a board: ' + wide.join(' | '));
  const shot = await page.screenshot();
  if (process.argv[2]) writeFileSync(process.argv[2], shot);
  const out = join(PROJECT, 'public', 'assets', 'boards', 'boards.webp');
  const info = await sharp(shot).resize(OUT_W, ROW * BOARDS.length, { fit: 'fill', kernel: 'lanczos3' }).webp({ quality: 88 }).toFile(out);
  console.log(out, info.width + 'x' + info.height, info.size, 'bytes');
} finally {
  await browser.close();
}
