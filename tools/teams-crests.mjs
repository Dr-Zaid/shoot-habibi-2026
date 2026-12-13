// Draws the eight crests (public/assets/crests/<id>.svg) as plain vector code. Nothing is traced or copied: every shape is made here.
//   node tools/teams-crests.mjs
// Each crest carries its team's joke and has its own silhouette, so the eight read apart at 32 px:
//   brazil              a falafel that is a football, on a scalloped sun
//   italy               a locked door (arch) with a padlock that is a football, on a vine leaf
//   spain               a tea glass with a football floating in it, in a rounded square
//   argentina           a coffee cup seen from above, a football pressed into the foam, on a diamond
//   prompt-united       a chat bubble: a prompt ">" and a ball where the cursor goes
//   hallucination-fc    an eye whose iris is a football, a third eye above it, on a wobbling blob
//   deep-learning-rovers three stacked layers of nodes on a chip, the top node a football
//   sporting-tokens     a coin: a hexagon with a ridged edge and a football embossed
// No letters or live text anywhere (nothing depends on a font), no star over a shield, no real emblem.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const OUT = join(import.meta.dirname, '..', 'public', 'assets', 'crests');
mkdirSync(OUT, { recursive: true });

const f = (n) => Math.round(n * 100) / 100;
const pts = (list) => list.map(([x, y]) => `${f(x)},${f(y)}`).join(' ');
const polar = (cx, cy, r, deg) => [cx + r * Math.cos((deg * Math.PI) / 180), cy + r * Math.sin((deg * Math.PI) / 180)];
const svg = (id, body, defs = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300" width="300" height="300" role="img" aria-label="${id} crest">\n<defs>${defs}</defs>\n${body}\n</svg>\n`;

/** A football: white ball, dark middle pentagon with spokes, and five dark patches at the edge, clipped to the ball. */
function ball(id, cx, cy, r, { fill = '#ffffff', ink = '#1b1d24', rim = ink, rimW = 0.06, shade = true } = {}) {
  const pent = (rr, a0) => pts(Array.from({ length: 5 }, (_, i) => polar(0, 0, rr, a0 + i * 72)));
  const spokes = Array.from({ length: 5 }, (_, i) => {
    const [x1, y1] = polar(0, 0, 0.34, -90 + i * 72);
    const [x2, y2] = polar(0, 0, 0.64, -90 + i * 72);
    return `<line x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}"/>`;
  }).join('');
  const patches = Array.from({ length: 5 }, (_, i) => {
    const [px, py] = polar(0, 0, 1.0, -54 + i * 72);
    return `<g transform="translate(${f(px)} ${f(py)}) rotate(${f(-54 + i * 72 + 90)})"><polygon points="${pent(0.4, -90)}"/></g>`;
  }).join('');
  return `<g transform="translate(${f(cx)} ${f(cy)}) scale(${f(r)})">
<clipPath id="${id}-ball"><circle r="1"/></clipPath>
<circle r="1" fill="${fill}"/>
<g clip-path="url(#${id}-ball)" fill="${ink}" stroke="${ink}" stroke-width="0.05" stroke-linejoin="round"><polygon points="${pent(0.3, -90)}"/>${patches}<g fill="none" stroke-linecap="round" stroke-width="0.06">${spokes}</g>${shade ? '<circle r="1" fill="none" stroke="#000" stroke-opacity="0.14" stroke-width="0.5" transform="translate(0.12 0.12)"/>' : ''}</g>
<circle r="1" fill="none" stroke="${rim}" stroke-width="${rimW}"/>
</g>`;
}

const crests = {};

// ---------------------------------------------------------------- Brazil: a falafel that is a football, on a sun
{
  const rays = Array.from({ length: 24 }, (_, i) => {
    const a = i * 15;
    const [x1, y1] = polar(150, 150, 70, a - 4.5);
    const [x2, y2] = polar(150, 150, 124, a);
    const [x3, y3] = polar(150, 150, 70, a + 4.5);
    return `<polygon points="${pts([[x1, y1], [x2, y2], [x3, y3]])}" fill="${i % 2 ? '#fff3a8' : '#ffe14a'}"/>`;
  }).join('');
  const scallops = Array.from({ length: 20 }, (_, i) => {
    const [x, y] = polar(150, 150, 130, i * 18);
    return `<circle cx="${f(x)}" cy="${f(y)}" r="14.5" fill="#0b8a3c"/>`;
  }).join('');
  const seeds = [[-32, -40], [8, -48], [38, -22], [-50, -4], [-12, -18], [26, 6], [-34, 28], [10, 36], [44, 30], [-8, 8], [52, -6], [-52, 24]]
    .map(([dx, dy], i) => `<ellipse cx="${150 + dx}" cy="${150 + dy}" rx="3.6" ry="2.1" fill="#ffe9c0" transform="rotate(${(i * 47) % 180} ${150 + dx} ${150 + dy})"/>`).join('');
  const herbs = [[-20, -30], [22, -36], [-44, 12], [34, 18], [-4, 44], [50, -20]]
    .map(([dx, dy], i) => `<ellipse cx="${150 + dx}" cy="${150 + dy}" rx="3" ry="1.6" fill="#2f8a2f" transform="rotate(${(i * 71) % 180} ${150 + dx} ${150 + dy})"/>`).join('');
  crests.brazil = svg(
    'brazil',
    `${scallops}
<circle cx="150" cy="150" r="132" fill="#0b8a3c"/>
<circle cx="150" cy="150" r="124" fill="#f6c400"/>
${rays}
<circle cx="150" cy="150" r="70" fill="#7a3b14"/>
<circle cx="150" cy="150" r="66" fill="url(#bra-fal)"/>
<g clip-path="url(#bra-clip)">
<g fill="#34150a" stroke="#34150a" stroke-width="3" stroke-linejoin="round">
<polygon points="${pts(Array.from({ length: 5 }, (_, i) => polar(150, 150, 24, -90 + i * 72)))}"/>
${Array.from({ length: 5 }, (_, i) => { const [x, y] = polar(150, 150, 70, -54 + i * 72); return `<polygon points="${pts(Array.from({ length: 5 }, (_, k) => polar(x, y, 26, -90 + i * 72 + 90 + k * 72)))}"/>`; }).join('')}
<g fill="none" stroke-linecap="round" stroke-width="3.4">${Array.from({ length: 5 }, (_, i) => { const [x1, y1] = polar(150, 150, 24, -90 + i * 72); const [x2, y2] = polar(150, 150, 46, -90 + i * 72); return `<line x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}"/>`; }).join('')}</g>
</g>
${seeds}${herbs}
</g>
<circle cx="150" cy="150" r="66" fill="none" stroke="#3a1606" stroke-width="3"/>
<path d="M104 112 Q125 86 158 84" fill="none" stroke="#ffd9a0" stroke-opacity="0.55" stroke-width="5" stroke-linecap="round"/>`,
    `<radialGradient id="bra-fal" cx="0.38" cy="0.34" r="0.8"><stop offset="0" stop-color="#e7a255"/><stop offset="0.6" stop-color="#c0722d"/><stop offset="1" stop-color="#8a4616"/></radialGradient><clipPath id="bra-clip"><circle cx="150" cy="150" r="66"/></clipPath>`,
  );
}

// ---------------------------------------------------------------- Italy: a locked door, the padlock a football, on a vine leaf
{
  const door = 'M44 282 L44 132 A106 106 0 0 1 256 132 L256 282 Z';
  const leaf = 'M150 66 C168 80 176 96 192 100 C190 118 204 126 214 140 C204 150 202 164 208 180 C192 180 182 188 176 204 C164 196 156 198 150 210 C144 198 136 196 124 204 C118 188 108 180 92 180 C98 164 96 150 86 140 C96 126 110 118 108 100 C124 96 132 80 150 66 Z';
  const veins = [[150, 78, 150, 232], [150, 120, 118, 104], [150, 120, 182, 104], [150, 152, 104, 138], [150, 152, 196, 138], [150, 184, 118, 178], [150, 184, 182, 178]]
    .map(([a, b, c, d]) => `<line x1="${a}" y1="${b}" x2="${c}" y2="${d}"/>`).join('');
  crests.italy = svg(
    'italy',
    `<path d="${door}" fill="#c8202f"/>
<path d="${door}" fill="none" stroke="#ffffff" stroke-width="10" transform="translate(150 190) scale(0.94) translate(-150 -190)"/>
<path d="${door}" fill="#13904a" transform="translate(150 190) scale(0.9) translate(-150 -190)"/>
<path d="${leaf}" fill="#46c27c" transform="translate(150 164) scale(1.18) translate(-150 -146)"/>
<g stroke="#13904a" stroke-width="3" stroke-linecap="round" transform="translate(150 164) scale(1.18) translate(-150 -146)">${veins}</g>
<path d="M100 150 L100 118 A50 50 0 0 1 200 118 L200 150" fill="none" stroke="#f1f1ea" stroke-width="20" stroke-linecap="round"/>
<path d="M100 150 L100 118 A50 50 0 0 1 200 118 L200 150" fill="none" stroke="#9aa0aa" stroke-width="4" stroke-linecap="round" stroke-opacity="0.5"/>
${ball('ita', 150, 190, 58, { fill: '#fbfbf6', ink: '#16181d', rim: '#16181d', rimW: 0.07 })}
<circle cx="150" cy="186" r="9" fill="#f6d43a" stroke="#16181d" stroke-width="2"/>
<path d="M146 190 L154 190 L157 208 L143 208 Z" fill="#f6d43a" stroke="#16181d" stroke-width="2" stroke-linejoin="round"/>`,
  );
}

// ---------------------------------------------------------------- Spain: a tea glass with a football floating in it
{
  const glass = 'M86 66 L214 66 C217 66 217 71 216 76 C208 106 190 120 190 144 C190 162 206 178 206 204 C206 230 184 244 150 244 C116 244 94 230 94 204 C94 178 110 162 110 144 C110 120 92 106 84 76 C83 71 83 66 86 66 Z';
  crests.spain = svg(
    'spain',
    `<rect x="14" y="14" width="272" height="272" rx="74" fill="#d9262c"/>
<rect x="30" y="30" width="240" height="240" rx="62" fill="#f6c400"/>
<rect x="42" y="42" width="216" height="216" rx="52" fill="#d9262c"/>
<g stroke="#ffe27a" stroke-width="7" stroke-linecap="round" fill="none" stroke-opacity="0.9"><path d="M126 40 C112 28 140 20 128 6" transform="translate(0 28)"/><path d="M152 40 C138 28 166 20 154 6" transform="translate(0 28)"/><path d="M178 40 C164 28 192 20 180 6" transform="translate(0 28)"/></g>
<ellipse cx="150" cy="262" rx="82" ry="10" fill="#7a1015" opacity="0.5"/>
<path d="${glass}" fill="#fff6e6" fill-opacity="0.9" stroke="#fff6e6" stroke-width="6" stroke-linejoin="round"/>
<clipPath id="spa-tea"><path d="${glass}"/></clipPath>
<g clip-path="url(#spa-tea)">
<rect x="70" y="96" width="160" height="160" fill="url(#spa-tea-g)"/>
<ellipse cx="150" cy="96" rx="68" ry="9" fill="#e9923a"/>
<path d="M110 200 C124 206 138 194 150 200 C164 206 178 194 192 200" fill="none" stroke="#f6c168" stroke-width="5" stroke-linecap="round" stroke-opacity="0.8"/>
</g>
${ball('spa', 150, 100, 36, { fill: '#ffffff', ink: '#1b1d24', rimW: 0.07 })}
<path d="M102 82 C100 106 118 124 118 150" fill="none" stroke="#ffffff" stroke-width="5" stroke-linecap="round" stroke-opacity="0.55"/>
<path d="${glass}" fill="none" stroke="#fff6e6" stroke-width="6" stroke-linejoin="round"/>
<path d="M100 96 L200 96" stroke="#d9262c" stroke-width="2" opacity="0"/>`,
    `<linearGradient id="spa-tea-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f3a548"/><stop offset="1" stop-color="#a8501a"/></linearGradient>`,
  );
}

// ---------------------------------------------------------------- Argentina: a coffee cup from above, a football in the foam, on a diamond
{
  const diamond = (r, rr) => {
    const c = Math.SQRT1_2;
    return `M150 ${150 - r} L${150 + r} 150 L150 ${150 + r} L${150 - r} 150 Z`;
  };
  const saucer = Array.from({ length: 36 }, (_, i) => { const [x, y] = polar(150, 156, 94, i * 10); return `${i ? 'L' : 'M'}${f(x)} ${f(y)}`; }).join('');
  crests.argentina = svg(
    'argentina',
    `<path d="${diamond(142)}" fill="#6cb4ee" stroke="#6cb4ee" stroke-width="10" stroke-linejoin="round"/>
<path d="${diamond(120)}" fill="#ffffff" stroke="#ffffff" stroke-width="8" stroke-linejoin="round"/>
<path d="${diamond(106)}" fill="#6cb4ee" stroke="#6cb4ee" stroke-width="6" stroke-linejoin="round"/>
<circle cx="150" cy="164" r="78" fill="#2d6ea6" opacity="0.35"/>
<circle cx="150" cy="158" r="78" fill="#ffffff"/>
<circle cx="150" cy="158" r="78" fill="none" stroke="#c9d9e6" stroke-width="4"/>
<circle cx="150" cy="158" r="56" fill="#f4f8fc" stroke="#aebfce" stroke-width="3"/>
<path d="M205 150 C230 140 242 164 222 178 C214 184 206 180 206 172" fill="none" stroke="#ffffff" stroke-width="11" stroke-linecap="round"/>
<circle cx="150" cy="158" r="48" fill="#3d1e0f"/>
<circle cx="150" cy="158" r="43" fill="#6a3a1c"/>
${ball('arg', 150, 158, 31, { fill: '#f7e6c8', ink: '#6b3d1a', rim: '#6b3d1a', rimW: 0.08, shade: false })}
<g stroke="#ffffff" stroke-width="5" stroke-linecap="round" fill="none" stroke-opacity="0.9"><path d="M122 84 C112 70 134 66 124 52"/><path d="M150 82 C140 68 162 64 152 50"/><path d="M178 84 C168 70 190 66 180 52"/></g>`,
  );
}

// ---------------------------------------------------------------- Prompt United: a chat bubble, a prompt and a ball
{
  const bubble = 'M62 40 H238 A40 40 0 0 1 278 80 V176 A40 40 0 0 1 238 216 H168 L112 270 V216 H62 A40 40 0 0 1 22 176 V80 A40 40 0 0 1 62 40 Z';
  crests['prompt-united'] = svg(
    'prompt-united',
    `<path d="${bubble}" fill="#2a1370" transform="translate(5 7)" opacity="0.55"/>
<path d="${bubble}" fill="url(#pru-g)"/>
<path d="${bubble}" fill="none" stroke="#3ee8b8" stroke-width="8" stroke-linejoin="round" transform="translate(150 148) scale(0.93) translate(-150 -148)"/>
<path d="M74 96 L118 130 L74 164" fill="none" stroke="#3ee8b8" stroke-width="26" stroke-linecap="round" stroke-linejoin="round"/>
${ball('pru', 198, 130, 40, { fill: '#ffffff', ink: '#2a1370', rim: '#2a1370', rimW: 0.08 })}
<rect x="130" y="176" width="54" height="12" rx="6" fill="#3ee8b8"/>`,
    `<linearGradient id="pru-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7a4dff"/><stop offset="1" stop-color="#4a1fc4"/></linearGradient>`,
  );
}

// ---------------------------------------------------------------- Hallucination FC: an eye whose iris is a football, on a wobbling blob
{
  const blob = Array.from({ length: 120 }, (_, i) => {
    const a = (i / 120) * Math.PI * 2;
    const r = 132 + 9 * Math.sin(a * 7) + 6 * Math.sin(a * 3 + 1);
    return `${i ? 'L' : 'M'}${f(150 + r * Math.cos(a))} ${f(150 + r * Math.sin(a))}`;
  }).join('') + 'Z';
  const lashes = Array.from({ length: 7 }, (_, i) => {
    const t = (i - 3) / 3;
    const x = 150 + t * 78;
    const y = 128 - 60 * (1 - t * t) * 0.78 + 6;
    return `<line x1="${f(x)}" y1="${f(y)}" x2="${f(150 + t * 104)}" y2="${f(y - 30 + 8 * Math.abs(t))}"/>`;
  }).join('');
  crests['hallucination-fc'] = svg(
    'hallucination-fc',
    `<path d="${blob}" fill="#ffffff" opacity="0.0"/>
<path d="${blob}" fill="url(#hal-g)"/>
<path d="${blob}" fill="none" stroke="#16181d" stroke-width="7" stroke-linejoin="round"/>
<g stroke="#ffd15a" stroke-width="7" stroke-linecap="round" opacity="0.9">${lashes}</g>
<path d="M44 168 Q150 70 256 168 Q150 266 44 168 Z" fill="#ffffff" stroke="#16181d" stroke-width="7" stroke-linejoin="round"/>
${ball('hal', 150, 168, 46, { fill: '#ffd15a', ink: '#16181d', rim: '#16181d', rimW: 0.08 })}
<circle cx="150" cy="168" r="14" fill="#16181d"/>
<circle cx="142" cy="160" r="5" fill="#ffffff"/>
<g transform="translate(150 66)"><path d="M-30 0 Q0 -22 30 0 Q0 22 -30 0 Z" fill="#ffffff" stroke="#16181d" stroke-width="5" stroke-linejoin="round"/><circle r="9" fill="#d4189a" stroke="#16181d" stroke-width="3"/><circle r="3.5" fill="#16181d"/></g>
<g fill="#ffffff" stroke="#16181d" stroke-width="3"><circle cx="58" cy="82" r="8"/><circle cx="244" cy="86" r="6"/><circle cx="226" cy="250" r="7"/></g>`,
    `<linearGradient id="hal-g" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0" stop-color="#ff9a1f"/><stop offset="0.55" stop-color="#ff5a3c"/><stop offset="1" stop-color="#d4189a"/></linearGradient>`,
  );
}

// ---------------------------------------------------------------- Deep Learning Rovers: layers of nodes on a chip
{
  const pins = [];
  for (let i = 0; i < 5; i++) {
    const p = 62 + i * 44;
    pins.push(`<rect x="${p - 6}" y="6" width="12" height="26" rx="3"/>`, `<rect x="${p - 6}" y="268" width="12" height="26" rx="3"/>`, `<rect x="6" y="${p - 6}" width="26" height="12" rx="3"/>`, `<rect x="268" y="${p - 6}" width="26" height="12" rx="3"/>`);
  }
  const layer = (cy, fill, edge) => `<polygon points="${pts([[150, cy - 36], [248, cy], [150, cy + 36], [52, cy]])}" fill="${fill}" stroke="${edge}" stroke-width="5" stroke-linejoin="round"/>`;
  const nodes = (cy, n) => Array.from({ length: n }, (_, i) => [150 + (i - (n - 1) / 2) * 52, cy + (i % 2 ? 6 : -6) * 0]);
  const L = [{ y: 220, n: 3 }, { y: 160, n: 3 }, { y: 100, n: 1 }];
  const lines = [];
  const a = nodes(220, 3);
  const b = nodes(160, 3);
  const c = nodes(100, 1);
  for (const [i, p] of a.entries()) for (const [j, q] of b.entries()) if (Math.abs(i - j) <= 1) lines.push(`<line x1="${f(p[0])}" y1="${f(p[1])}" x2="${f(q[0])}" y2="${f(q[1])}"/>`);
  for (const p of b) for (const q of c) lines.push(`<line x1="${f(p[0])}" y1="${f(p[1])}" x2="${f(q[0])}" y2="${f(q[1])}"/>`);
  crests['deep-learning-rovers'] = svg(
    'deep-learning-rovers',
    `<g fill="#18c8e6">${pins.join('')}</g>
<rect x="30" y="30" width="240" height="240" rx="40" fill="#0c1d58"/>
<rect x="42" y="42" width="216" height="216" rx="30" fill="#122a7a" stroke="#18c8e6" stroke-width="6"/>
${layer(220, '#1a3a9a', '#18c8e6')}
${layer(160, '#2149b8', '#7fe3f5')}
${layer(100, '#2c5fe0', '#d9f6fc')}
<g stroke="#bff3fb" stroke-width="3.5" stroke-linecap="round" opacity="0.85">${lines.join('')}</g>
<g fill="#18c8e6" stroke="#0c1d58" stroke-width="3">${a.map(([x, y]) => `<circle cx="${f(x)}" cy="${f(y)}" r="9"/>`).join('')}${b.map(([x, y]) => `<circle cx="${f(x)}" cy="${f(y)}" r="9" fill="#7fe3f5"/>`).join('')}</g>
${ball('dlr', 150, 98, 30, { fill: '#ffffff', ink: '#0c1d58', rim: '#0c1d58', rimW: 0.09 })}`,
  );
}

// ---------------------------------------------------------------- Sporting Tokens: a coin with a football embossed
{
  const hex = (r) => pts(Array.from({ length: 6 }, (_, i) => polar(150, 150, r, -90 + i * 60)));
  const ridges = Array.from({ length: 60 }, (_, i) => {
    const [x1, y1] = polar(150, 150, 126, i * 6);
    const [x2, y2] = polar(150, 150, 136, i * 6);
    return `<line x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}"/>`;
  }).join('');
  crests['sporting-tokens'] = svg(
    'sporting-tokens',
    `<polygon points="${hex(146)}" fill="#1c1f26" stroke="#1c1f26" stroke-width="12" stroke-linejoin="round" transform="translate(4 6)" opacity="0.45"/>
<polygon points="${hex(146)}" fill="url(#spt-g)" stroke="#8a5d00" stroke-width="6" stroke-linejoin="round"/>
<g stroke="#8a5d00" stroke-width="3.5" stroke-linecap="round" opacity="0.7" clip-path="url(#spt-clip)">${ridges}</g>
<polygon points="${hex(116)}" fill="#f9d44a" stroke="#8a5d00" stroke-width="5" stroke-linejoin="round"/>
<polygon points="${hex(100)}" fill="#e9a90c" stroke="#8a5d00" stroke-width="3"/>
<circle cx="150" cy="150" r="76" fill="#1c1f26"/>
<circle cx="150" cy="150" r="76" fill="none" stroke="#f9d44a" stroke-width="5"/>
${ball('spt', 150, 150, 58, { fill: '#fff0a8', ink: '#1c1f26', rim: '#f9d44a', rimW: 0.07 })}
<path d="M78 74 L120 40" stroke="#fff3b0" stroke-width="9" stroke-linecap="round" opacity="0.7"/>`,
    `<linearGradient id="spt-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe074"/><stop offset="0.5" stop-color="#f2b705"/><stop offset="1" stop-color="#b87a00"/></linearGradient><clipPath id="spt-clip"><polygon points="${hex(140)}"/></clipPath>`,
  );
}

for (const [id, text] of Object.entries(crests)) writeFileSync(join(OUT, `${id}.svg`), text);
console.log(`wrote ${Object.keys(crests).length} crests to ${OUT}`);
