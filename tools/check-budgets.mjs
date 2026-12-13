// Reads dist/ after `vite build` and checks the size budgets of the player code (queue Q3, plan steps 7 and 8):
// - the `motion` chunk (everything under src/motion/, split out in vite.config.ts) must be under 100,000 bytes minified;
// - the `goalkeeper` chunk (src/motion/keeper/, the goalkeeper's movements) must be under 30,000 bytes minified;
// - the `airmoves` chunk (src/motion/air.ts, the headers, cushions, volleys and the standing tackle's poke) must be under 20,000 bytes minified;
// - the `character` chunk (src/render/character.ts, the body built in code) must be under 60,000 bytes minified.
// Fails if a chunk is missing, or if there is more than one of a kind, or if three.js has been inlined into it, or if
// it is over its budget. Prints the gzip size too (for reference, not a bar). Run: node tools/check-budgets.mjs [distFolder]
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const dist = resolve(process.argv[2] ?? 'dist');
const BUDGETS = [
  { name: 'motion', what: 'movement', budget: 100_000, with: ['motioncore'] }, // bytes, minified (the plan quotes bytes); its shared helpers (motioncore) count in it
  { name: 'goalkeeper', what: 'goalkeeper', budget: 30_000 }, // src/motion/keeper/, beside the movement code and not counted in it
  { name: 'airmoves', what: 'air movements', budget: 20_000 }, // src/motion/air.ts (Track P: headers, cushions, volleys, the standing tackle's poke), beside it too
  { name: 'character', what: 'body', budget: 60_000 },
];
// three.js has no business inside either chunk: motion is plain TypeScript, and the body imports three from its own chunk
const THREE_SIGNS = ['WebGLRenderer', 'BufferGeometry', 'Object3D', 'REVISION'];

const fail = (msg) => {
  console.error(`BUDGET FAIL: ${msg}`);
  process.exit(1);
};

let files;
try {
  files = readdirSync(join(dist, 'assets'));
} catch {
  fail(`no ${join(dist, 'assets')}: run "npm run build" first`);
}

const checked = [];
for (const { name, what, budget, with: parts = [] } of BUDGETS) {
  const re = new RegExp(`^${name}-.+\\.js$`);
  const chunks = files.filter((f) => re.test(f));
  if (chunks.length === 0) fail(`no ${name}-*.js chunk in dist/assets: the manual chunk in vite.config.ts is not producing one`);
  if (chunks.length > 1) fail(`more than one ${name} chunk: ${chunks.join(', ')}`);
  const path = join(dist, 'assets', chunks[0]);
  const buf = readFileSync(path);
  let bytes = statSync(path).size;
  for (const part of parts) {
    const extra = files.filter((f) => new RegExp(`^${part}-.+\\.js$`).test(f));
    if (extra.length !== 1) fail(`expected one ${part}-*.js chunk, found ${extra.length}`);
    bytes += statSync(join(dist, 'assets', extra[0])).size;
    checked.push(extra[0]);
  }
  const gzip = gzipSync(buf, { level: 9 }).length;
  const text = buf.toString('utf8');
  for (const sig of THREE_SIGNS) {
    if (text.includes(sig)) fail(`${chunks[0]} contains "${sig}": three.js has leaked into the ${what} chunk`);
  }
  console.log(`${what} chunk ${chunks[0]}${parts.length ? ' + ' + parts.join(', ') : ''}: ${bytes} bytes minified (budget ${budget}), ${gzip} bytes gzip`);
  if (bytes >= budget) fail(`${chunks[0]} is ${bytes} bytes, the budget is under ${budget}`);
  checked.push(chunks[0]);
}
for (const f of files.filter((x) => x.endsWith('.js') && !checked.includes(x)).sort()) {
  console.log(`  ${f}: ${statSync(join(dist, 'assets', f)).size} bytes`);
}
console.log('BUDGET OK');
