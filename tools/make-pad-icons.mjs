// Draws the phone pad's Home Screen icons in code (no artwork files) and writes them into public/pad/. Run once, or after changing the drawing:
//   node tools/make-pad-icons.mjs
// Headless browser only (tests/e2e/launch.mjs finds it); nothing is opened on screen.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../tests/e2e/launch.mjs';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'pad');
mkdirSync(out, { recursive: true });

/** The palette of the menus and the phone pad (src/pad/pad.css). */
const C = { night: '#1C0712', kohl: '#2A0B1C', wine: '#6B0A22', red: '#B4122E', saffron: '#FFB51F', milk: '#FFF6E4' };

/** One icon as SVG. `pad` is how much of the square is kept clear around the picture (a maskable icon keeps its middle 80% safe). */
function svg(size, pad) {
  const r = (size / 2) * (1 - pad) * 0.62; // the ball
  const c = size / 2;
  const rays = Array.from({ length: 20 }, (_, i) => {
    const a0 = (i * 18 * Math.PI) / 180;
    const a1 = ((i * 18 + 9) * Math.PI) / 180;
    const R = size * 1.2;
    const p = (a) => `${(c + Math.cos(a) * R).toFixed(1)},${(c + Math.sin(a) * R).toFixed(1)}`;
    return `<path d="M${c},${c} L${p(a0)} L${p(a1)} Z" fill="${C.wine}"/>`;
  }).join('');
  // five dark patches on the ball, one in the middle and four round it, as a plain drawing of a football
  const patch = (x, y, s, rot) => {
    const pts = Array.from({ length: 5 }, (_, i) => {
      const a = ((rot + i * 72 - 90) * Math.PI) / 180;
      return `${(x + Math.cos(a) * s).toFixed(1)},${(y + Math.sin(a) * s).toFixed(1)}`;
    }).join(' ');
    return `<polygon points="${pts}" fill="${C.kohl}" stroke="${C.kohl}" stroke-width="${size * 0.006}" stroke-linejoin="round"/>`;
  };
  const by = c;
  const patches = [patch(c, by, r * 0.34, 0)]
    .concat([0, 72, 144, 216, 288].map((deg) => patch(c + Math.cos(((deg - 90) * Math.PI) / 180) * r * 0.98, by + Math.sin(((deg - 90) * Math.PI) / 180) * r * 0.98, r * 0.34, deg + 36)))
    .join('');
  const seams = [0, 72, 144, 216, 288]
    .map((deg) => {
      const a = ((deg - 90) * Math.PI) / 180;
      return `<line x1="${(c + Math.cos(a) * r * 0.34).toFixed(1)}" y1="${(by + Math.sin(a) * r * 0.34).toFixed(1)}" x2="${(c + Math.cos(a) * r * 0.74).toFixed(1)}" y2="${(by + Math.sin(a) * r * 0.74).toFixed(1)}" stroke="${C.kohl}" stroke-width="${size * 0.012}"/>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" fill="${C.night}"/>${rays}
<radialGradient id="g" cx="50%" cy="46%" r="60%"><stop offset="0" stop-color="${C.night}" stop-opacity="0"/><stop offset="1" stop-color="${C.night}" stop-opacity=".92"/></radialGradient><rect width="${size}" height="${size}" fill="url(#g)"/>
<circle cx="${c}" cy="${by + r * 0.07}" r="${r * 1.06}" fill="${C.kohl}" opacity=".55"/>
<circle cx="${c}" cy="${by}" r="${r * 1.07}" fill="${C.saffron}"/><circle cx="${c}" cy="${by}" r="${r}" fill="${C.milk}"/><clipPath id="ball"><circle cx="${c}" cy="${by}" r="${r}"/></clipPath><g clip-path="url(#ball)">${seams}${patches}</g>
<path d="M${c - r * 0.78},${by - r * 0.52} A${r * 0.95},${r * 0.95} 0 0 1 ${c - r * 0.2},${by - r * 0.9}" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="${size * 0.014}" stroke-linecap="round"/></svg>`;
}

const sheets = [
  { file: 'apple-touch-icon.png', size: 180, pad: 0.04 },
  { file: 'icon-192.png', size: 192, pad: 0.04 },
  { file: 'icon-512.png', size: 512, pad: 0.04 },
  // a maskable icon: the picture stays inside the middle 80%, because the phone cuts the rest to its own shape
  { file: 'icon-maskable-512.png', size: 512, pad: 0.22 },
];

const browser = await launch();
try {
  const page = await browser.newPage();
  for (const s of sheets) {
    await page.setViewportSize({ width: s.size, height: s.size });
    await page.setContent(`<html><body style="margin:0;background:#000">${svg(s.size, s.pad)}</body></html>`);
    writeFileSync(join(out, s.file), await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: s.size, height: s.size } }));
    console.log('wrote', s.file);
  }
} finally {
  await browser.close();
}
