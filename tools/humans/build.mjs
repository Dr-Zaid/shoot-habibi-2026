/**
 * Builds one realistic player: node tools/humans/build.mjs <makehuman data folder> <asset packs folder> [person] [--preview folder]
 *
 * In:  MakeHuman's CC0 data files and CC0 asset packs (where from, and their checksums: tools/humans/sources.json), and
 *      tools/humans/people/<person>.json: the mix of shapes, the haircut, the colours. A new person is a new file.
 * Out: public/assets/humans/<person>.glb and the pictures beside it.
 * The same inputs always give the same files: no clock, no unseeded random numbers.
 */
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { fitPiece, jointCentres, readObj, readWeights, shapePerson, toSim } from './lib/source.mjs';
import * as F from './lib/fit.mjs';
import { lighten, openness, splitByUv, triangles, TriTree } from './lib/mesh.mjs';
import { borrowedFolds, buildBoots, buildLining, buildShirt, buildShorts, buildSocks } from './lib/kit.mjs';
import { standing } from './lib/stand.mjs';
import { drawStrands, growHair, insideHairline, topness } from './lib/hair.mjs';
import { clothTile, eyePicture, heightToNormal, mixAt, noise, poreTile, raster } from './lib/paint.mjs';
import { add, at, clamp, cross, dot, len, mad, mul, norm, normals, put, smooth, sub } from './lib/vec.mjs';
import { loadTs } from './lib/ts.mjs';
import { writeGlb } from './lib/glb.mjs';

const ROOT = resolve(import.meta.dirname, '../..');
const [data, packs, name = 'first'] = process.argv.slice(2);
if (!data || !packs) {
  console.error('usage: node tools/humans/build.mjs <makehuman data folder> <asset packs folder> [person]');
  process.exit(2);
}
const OUT = join(ROOT, 'public/assets/humans');
mkdirSync(OUT, { recursive: true });
const person = JSON.parse(readFileSync(join(import.meta.dirname, `people/${name}.json`), 'utf8'));
const started = performance.now();
const say = (...a) => console.log(`${((performance.now() - started) / 1000).toFixed(1).padStart(6)} s `, ...a);

const M = await loadTs('src/motion/index.ts');
const R = await loadTs('src/render/human/rig.ts');
const { J } = M;
const { curlFingers, makeFit, shapeNeck, topFour } = F;
const skel = M.makeSkeleton(person.height, person.build);

// ------------------------------------------------------------------------------------------------ the shaped body
const base = readObj(join(data, '3dobjs/base.obj'));
const mhWeights = readWeights(data, base.pos.length / 3);
const mh = shapePerson(base, data, person);
const centres = jointCentres(base, mh);
curlFingers(mh, centres, mhWeights);
const bodyFaces = base.faces.filter((f) => f.group === 'body');
const isBody = new Uint8Array(mh.length / 3);
for (const f of bodyFaces) for (const v of f.v) isBody[v] = 1;
const src = new Float64Array(mh.length);
for (let i = 0; i < src.length / 3; i++) put(src, i, toSim(at(mh, i)));
let top = -9;
let ground = 9;
let chin = 9;
for (let i = 0; i < isBody.length; i++) {
  if (!isBody[i]) continue;
  const p = at(src, i);
  top = Math.max(top, p[2]);
  ground = Math.min(ground, p[2]);
}
for (let i = 0; i < isBody.length; i++) {
  const p = at(src, i);
  if (isBody[i] && Math.abs(p[1]) < 0.01 && p[0] > 0.1 && p[2] > top - 0.31) chin = Math.min(chin, p[2]);
}
const fit = makeFit(M, R, skel, mh, centres, mhWeights, { top, ground, chin, headCentre: (top + chin) / 2, soleHeight: 0.02, footLength: 1, headScale: person.head?.scale ?? 1 });

const skinIdx = triangles(bodyFaces);
const bodyPos = new Float64Array(src.length);
const bodyRows = [];
const headCentre = fit.restAt(J.head);
for (let i = 0; i < src.length / 3; i++) {
  const sh = fit.sharesOf([i, i, i], [1, 0, 0]);
  const p = shapeNeck(fit.place(at(src, i), sh), headCentre);
  put(bodyPos, i, p);
  bodyRows.push(isBody[i] ? fit.weigh(p, sh) : null);
}
const bodyNrm = normals(bodyPos, skinIdx);
const body = new TriTree(bodyPos, skinIdx);
body.smoothNormal = (h) => norm([0, 1, 2].map((a) => [0, 1, 2].reduce((q, k) => q + h.b[k] * bodyNrm[skinIdx[h.t * 3 + k] * 3 + a], 0)));
say(`body shaped: ${isBody.reduce((a, b) => a + b, 0)} vertices, scale ${fit.scale.toFixed(4)}`);

// ------------------------------------------------------------------------------------------------ the kit
const bodySkin = topFour(bodyRows.map((r) => r ?? Float64Array.from({ length: R.BONE_COUNT }, (_, j) => (j === 0 ? 1 : 0))));
const ctx = standing({ M, R, F, fit, skel, mh, packs, srcPos: src, bodyPos, bodySkin, bodyFaces, isBody, shares: (i) => fit.sharesOf([i, i, i], [1, 0, 0]) });
const shorts = buildShorts(ctx);
const lining = buildLining(ctx, shorts);
const shirt = buildShirt(ctx, shorts);
const reliefFile = join(packs, 'sys/x/clothes/male_casualsuit06/male_casualsuit06_normal.png');
const readRelief = async (picture) => { const r = await picture.removeAlpha().raw().toBuffer({ resolveWithObject: true }); return { data: r.data, width: r.info.width, height: r.info.height }; };
const folds = borrowedFolds(ctx, { shirt: await readRelief(sharp(reliefFile)), shorts: await readRelief(sharp(reliefFile).blur(11)) });
const socks = buildSocks(ctx);
const boots = buildBoots(ctx);
say(`kit draped: shirt ${shirt.faces.length * 2}, shorts ${shorts.faces.length * 2} triangles`);
const only = (side) => ({ al: 0, ar: 0, ll: side === 'l' ? 1 : 0, lr: side === 'r' ? 1 : 0, cl: 0, cr: 0 });
const weighAll = (m, shares, o) => Array.from({ length: m.pos.length / 3 }, (_, i) => fit.weigh(at(m.pos, i), shares, o));
for (const s of socks) s.rows = weighAll(s, only(s.side));
for (const b of boots) b.rows = weighAll(b, only(b.side), { boot: true });

// the kit's one picture: shirt pieces along the top, shorts under them, boots and socks along the bottom
const bounds = (uv) => [0, 1].flatMap((a) => {
  let lo = 9;
  let hi = -9;
  for (let i = a; i < uv.length; i += 2) { lo = Math.min(lo, uv[i]); hi = Math.max(hi, uv[i]); }
  return [lo, hi];
});
const place = (uv, box) => {
  const b = bounds(uv);
  const o = new Float64Array(uv.length);
  for (let i = 0; i < uv.length; i += 2) {
    o[i] = box[0] + ((uv[i] - b[0]) / (b[1] - b[0])) * (box[1] - box[0]);
    o[i + 1] = box[2] + ((uv[i + 1] - b[2]) / (b[3] - b[2])) * (box[3] - box[2]);
  }
  return o;
};
const SHIRT = [0.005, 0.995, 0.6, 0.995];
const SHORTS = [0.005, 0.86, 0.31, 0.59];
const BOOT = [0.005, 0.295, 0.01, 0.3];
const SOCK = { l: [0.31, 0.64, 0.01, 0.3], r: [0.65, 0.98, 0.01, 0.3] };
shirt.uv2 = place(shirt.uv, SHIRT);
shirt.fine.uv2 = place(shirt.fine.uv, SHIRT);
shorts.uv2 = place(shorts.uv, SHORTS);
shorts.fine.uv2 = place(shorts.fine.uv, SHORTS);
for (const s of socks) s.uv2 = place(s.uv, SOCK[s.side]);
for (const b of boots) b.uv2 = b.kind === 'boot' ? place(b.uv, BOOT) : new Float64Array([0.95, 0.4]);
lining.uv2 = new Float64Array([0.95, 0.5]);

/** The edges where a garment ends, as loops of points. */
function borders(mesh) {
  const c = new Map();
  for (const f of mesh.faces) for (let k = 0; k < f.v.length; k++) {
    const [a, b] = [f.v[k], f.v[(k + 1) % f.v.length]];
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    c.set(key, (c.get(key) ?? 0) + 1);
  }
  const next = new Map();
  for (const [k, n] of c) if (n === 1) {
    const [a, b] = k.split(',').map(Number);
    (next.get(a) ?? next.set(a, []).get(a)).push(b);
    (next.get(b) ?? next.set(b, []).get(b)).push(a);
  }
  const seen = new Set();
  const loops = [];
  for (const s of next.keys()) {
    if (seen.has(s)) continue;
    const loop = [];
    const todo = [s];
    while (todo.length) {
      const v = todo.pop();
      if (seen.has(v)) continue;
      seen.add(v);
      loop.push(v);
      for (const q of next.get(v)) if (!seen.has(q)) todo.push(q);
    }
    loops.push({ points: loop.map((v) => at(mesh.pos, v)), segs: loop.flatMap((v) => next.get(v).filter((q) => q > v).map((q) => [at(mesh.pos, v), at(mesh.pos, q)])) });
  }
  return loops;
}
const toSeg = (p, [a, b]) => {
  const d = sub(b, a);
  const t = clamp(dot(sub(p, a), d) / (dot(d, d) || 1), 0, 1);
  return len(sub(p, mad(a, d, t)));
};
const loopDist = (p, loop) => loop.segs.reduce((q, s) => Math.min(q, toSeg(p, s)), 9);
const mean = (l) => l.points.reduce((q, p) => add(q, mul(p, 1 / l.points.length)), [0, 0, 0]);
const shirtLoops = borders(shirt).filter((l) => l.points.length > 10);
const collar = shirtLoops.reduce((a, b) => (mean(a)[2] > mean(b)[2] ? a : b));
const hem = shirtLoops.reduce((a, b) => (mean(a)[2] < mean(b)[2] ? a : b));
const cuffs = shirtLoops.filter((l) => l !== collar && l !== hem);
const shortLoops = borders(shorts).filter((l) => l.points.length > 10);
const waist = shortLoops.reduce((a, b) => (mean(a)[2] > mean(b)[2] ? a : b));
const legHems = shortLoops.filter((l) => l !== waist);
say(`shirt edges: collar ${collar.points.length}, hem ${hem.points.length}, cuffs ${cuffs.map((c) => c.points.length)}`);

// how open every kit point is: the light that reaches it
const kitParts = [shirt, shorts, lining, ...socks, ...boots];
const merged = { pos: [], idx: [] };
const addSolid = (pos, idx) => {
  const b = merged.pos.length / 3;
  for (const v of pos) merged.pos.push(v);
  for (const v of idx) merged.idx.push(v + b);
};
addSolid(bodyPos, skinIdx);
for (const p of kitParts) addSolid(p.pos, triangles(p.faces));
const scene = new TriTree(Float64Array.from(merged.pos), merged.idx);
const hemNow = Math.min(...Array.from({ length: shirt.standing.length / 3 }, (_, i) => shirt.standing[i * 3 + 2]));
for (const p of kitParts) {
  p.idx = triangles(p.faces);
  p.nrm = normals(p.pos, p.idx);
  p.open = openness(scene, p.pos, p.nrm, { rays: 40, reach: 0.2, lift: 0.003 });
  p.split = splitByUv(p.uv2, p.kind === 'shorts' ? p.faces.filter((f) => f.v.some((v) => p.standing[v * 3 + 2] < hemNow + 0.03)) : p.faces);
}
// the cloth is drawn with fewer triangles than it fell with; its folds are in the picture
const before = [shirt, shorts].map((g) => g.split.idx.length / 3);
for (const [g, n] of [[shirt, 3500], [shorts, 1900]]) {
  g.standNrm = normals(g.standing, g.idx);
  // the edges of the cloth stay as they are: an uneven hem is the first thing an eye finds
  const count = new Map();
  for (const f of g.faces) for (let k = 0; k < f.v.length; k++) { const [a, b] = [f.v[k], f.v[(k + 1) % f.v.length]]; const e = a < b ? `${a},${b}` : `${b},${a}`; count.set(e, (count.get(e) ?? 0) + 1); }
  const rim = new Set([...count].filter(([, c]) => c === 1).flatMap(([e]) => e.split(',').map(Number)));
  // nor does the coloured band beside a cuff or the collar
  const band = new Set();
  if (g === shirt) {
    const rings = borders({ pos: g.cut, faces: g.faces }).filter((l) => l.points.length > 10).sort((a, b) => mean(a)[2] - mean(b)[2]).slice(1);
    for (let v = 0; v < g.cut.length / 3; v++) if (rings.some((l) => loopDist(at(g.cut, v), l) < 0.026)) band.add(v);
  }
  g.split = await lighten(g.split, g.standing, g.standNrm, n, { uvWeight: 0.6, nrmWeight: 0.25, lock: (v) => rim.has(v) || band.has(v) });
}
for (const b of boots) if (b.kind === 'boot') b.split = await lighten(b.split, b.pos, b.nrm, 900, { uvWeight: 0.5 });
// under the shirt the shorts draw in a little, so two layers of cloth are never in the same place
for (let v = 0; v < shorts.pos.length / 3; v++) {
  const k = smooth(hemNow - 0.002, hemNow + 0.016, shorts.standing[v * 3 + 2]);
  if (k) put(shorts.pos, v, mad(at(shorts.pos, v), at(shorts.nrm, v), -0.022 * k));
}
say(`cloth lightened: ${before} to ${[shirt, shorts].map((g) => g.split.idx.length / 3)} triangles`);

const KIT = person.textures?.kit ?? 2048;
{
  const form = Buffer.alloc(KIT * KIT * 3, 128);
  for (let i = 0; i < KIT * KIT; i++) { form[i * 3 + 2] = 255; }
  const zones = Buffer.alloc(KIT * KIT * 3);
  const height = new Float32Array(KIT * KIT); // sewn and laced relief, turned into slope at the end
  const shade = new Float32Array(KIT * KIT).fill(1);
  const owner = new Uint8Array(KIT * KIT);
  const slopeX = new Float32Array(KIT * KIT);
  const slopeY = new Float32Array(KIT * KIT);
  const buf = [];
  const edge = (d) => clamp(0.5 + d / 0.012, 0, 1); // an edge is kept as a slope 12 mm wide and cut sharp when drawn
  const pick = (arr, list, n = 3) => { const o = new Float64Array(list.length * n); list.forEach((v, i) => { for (let k = 0; k < n; k++) o[i * n + k] = arr[v * n + k]; }); return o; };
  const ring = (g) => borders({ pos: g.cut, faces: g.faces }).filter((l) => l.points.length > 10);
  const shirtRings = ring(shirt);
  const [sCollar, sHem] = [shirtRings.reduce((a, b) => (mean(a)[2] > mean(b)[2] ? a : b)), shirtRings.reduce((a, b) => (mean(a)[2] < mean(b)[2] ? a : b))];
  const sCuffs = shirtRings.filter((l) => l !== sCollar && l !== sHem);
  for (const [g, id] of [[shirt, 1], [shorts, 2]]) {
    // everything here is measured on him standing, the pose the cloth fell in
    const fine = splitByUv(g.fine.uv2, g.fine.faces);
    const fineN = normals(g.fine.standing, triangles(g.fine.faces));
    const fn = pick(fineN, fine.src);
    const fp = pick(g.fine.standing, fine.src);
    const fc = pick(g.fine.cut, fine.src);
    const split = g.split;
    const cn = pick(g.standNrm, split.src);
    const cp = pick(g.standing, split.src);
    const co = pick(g.open, split.src, 1);
    const frames = []; // each drawn triangle's own right and up on the picture
    for (let t = 0; t < split.idx.length; t += 3) {
      const [a, b, c] = [split.idx[t], split.idx[t + 1], split.idx[t + 2]];
      const e1 = sub(at(cp, b), at(cp, a));
      const e2 = sub(at(cp, c), at(cp, a));
      const [u1, v1, u2, v2] = [split.uv[b * 2] - split.uv[a * 2], split.uv[b * 2 + 1] - split.uv[a * 2 + 1], split.uv[c * 2] - split.uv[a * 2], split.uv[c * 2 + 1] - split.uv[a * 2 + 1]];
      const det = u1 * v2 - u2 * v1 || 1e-12;
      frames.push([mul(mad(mul(e1, v2), e2, -v1), 1 / det), mul(mad(mul(e2, u1), e1, -u2), 1 / det)]);
    }
    const fineN2 = new Float32Array(KIT * KIT * 3);
    const fineP2 = new Float32Array(KIT * KIT * 3);
    const fineC2 = new Float32Array(KIT * KIT * 3);
    raster(fine.uv, fine.idx, KIT, KIT, (i, t, b) => { mixAt(fn, 3, fine.idx, t, b, buf); fineN2.set(buf, i * 3); mixAt(fp, 3, fine.idx, t, b, buf); fineP2.set(buf, i * 3); mixAt(fc, 3, fine.idx, t, b, buf); fineC2.set(buf, i * 3); });
    raster(split.uv, split.idx, KIT, KIT, (i, t, b) => {
      owner[i] = id;
      const n = norm(mixAt(cn, 3, split.idx, t, b, []));
      const p = [fineP2[i * 3], fineP2[i * 3 + 1], fineP2[i * 3 + 2]];
      const q = [fineC2[i * 3], fineC2[i * 3 + 1], fineC2[i * 3 + 2]];
      // our cloth's own lean, and the borrowed creases on top (the source shirt is shorter: its lower half is stretched to fit)
      const ask = id === 1 && p[2] < 1.2 ? [p[0], p[1], 1.2 - ((1.2 - p[2]) * (1.2 - folds.low)) / (1.2 - ctx.opts.shirtHem)] : p;
      const lean = folds.ask(ask, id === 1 ? 'shirt' : 'shorts');
      const f = norm(mad(norm([fineN2[i * 3], fineN2[i * 3 + 1], fineN2[i * 3 + 2]]), lean, id === 1 ? person.kit.creases : person.kit.shortsCreases));
      const T = norm(mad(frames[t][0], n, -dot(frames[t][0], n)));
      const B = norm(mad(frames[t][1], n, -dot(frames[t][1], n)));
      const z = Math.max(0.35, dot(f, n));
      slopeX[i] = clamp(dot(f, T) / z, -1.6, 1.6);
      slopeY[i] = clamp(dot(f, B) / z, -1.6, 1.6);
      let sh = 0.35 + 0.65 * mixAt(co, 1, split.idx, t, b, [])[0];
      let trim = 0;
      let tone = 0;
      if (id === 1) {
        const dc = loopDist(q, sCollar);
        const du = Math.min(...sCuffs.map((l) => loopDist(q, l)));
        const dh = loopDist(q, sHem);
        trim = Math.max(edge(0.018 - dc), edge(0.016 - du));
        // sewn edges: a ridge, then the stitch line
        for (const [d, e] of [[dc, 0.018], [du, 0.016], [dh, 0.017]]) {
          height[i] += 0.5 * smooth(e + 0.0012, e - 0.0012, d);
          sh *= 1 - 0.28 * smooth(0.0014, 0.0, Math.abs(d - e));
        }
        // a quiet pattern of its own: slanting lines a shade lighter, fading out downwards
        const s = (p[2] * 0.86 + Math.abs(p[1]) * 0.5) / 0.062;
        const w = Math.abs(s - Math.floor(s) - 0.5);
        tone = smooth(0.055, 0.03, w) * smooth(0.95, 1.3, p[2]);
      } else {
        const dl = q[2] - ctx.opts.shortsHem;
        height[i] += 0.5 * smooth(0.0192, 0.0172, dl);
        sh *= 1 - 0.25 * smooth(0.0014, 0, Math.abs(dl - 0.018));
        // the side stripe runs straight down the outside of the pattern
        const u = (i % KIT) / KIT;
        const mid = [0, 1].map((h) => SHORTS[0] + (h * 0.5 + 0.48 * (9 / 24)) * ((SHORTS[1] - SHORTS[0]) / 0.98));
        const across = Math.min(...mid.map((m) => Math.abs(u - m))) / ((SHORTS[1] - SHORTS[0]) / 0.98) / 0.48 * 24 * 0.03;
        trim = edge(0.011 - across);
      }
      shade[i] = sh;
      zones[i * 3] = Math.round(trim * 255);
      zones[i * 3 + 1] = Math.round(tone * 255);
    });
  }
  // dips are darker and ridges lighter: light that the slopes alone do not show, so folds still read from far away
  {
    const S = KIT / 4;
    const h = new Float32Array(S * S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const i = y * 4 * KIT + x * 4;
      if (!owner[i] || owner[i] > 2) continue;
      // how the slope spreads round this point: opening out over a ridge, closing in over a dip
      const o = 10;
      const s = (dx, dy) => { const k = clamp(y * 4 + dy, 0, KIT - 1) * KIT + clamp(x * 4 + dx, 0, KIT - 1); return owner[k] === owner[i] ? [slopeX[k], slopeY[k]] : [slopeX[i], slopeY[i]]; };
      h[y * S + x] = s(o, 0)[0] - s(-o, 0)[0] + s(0, -o)[1] - s(0, o)[1];
    }
    for (let i = 0; i < KIT * KIT; i++) {
      if (!owner[i] || owner[i] > 2) continue;
      const x = Math.min(S - 2, ((i % KIT) - 1.5) / 4);
      const y = Math.min(S - 2, (Math.floor(i / KIT) - 1.5) / 4);
      const [x0, y0] = [Math.max(0, Math.floor(x)), Math.max(0, Math.floor(y))];
      const [fx, fy] = [clamp(x - x0, 0, 1), clamp(y - y0, 0, 1)];
      const v = (h[y0 * S + x0] * (1 - fx) + h[y0 * S + x0 + 1] * fx) * (1 - fy) + (h[(y0 + 1) * S + x0] * (1 - fx) + h[(y0 + 1) * S + x0 + 1] * fx) * fy;
      shade[i] *= clamp(0.92 + v * person.kit.cavity * (owner[i] === 1 ? 1 : 0.35), 0.55, 1.06);
    }
  }
  // socks: ribs, two hoops at the cuff
  for (const s of socks) {
    const sp = splitByUv(s.uv2, s.faces);
    const box = SOCK[s.side];
    raster(sp.uv, sp.idx, KIT, KIT, (i, t, b) => {
      owner[i] = 3;
      const [u, v] = mixAt(sp.uv, 2, sp.idx, t, b, []);
      const a = (u - box[0]) / (box[1] - box[0]);
      const d = 1 - (v - box[2]) / (box[3] - box[2]);
      height[i] = 0.16 * Math.sin(a * Math.PI * 2 * 46);
      const o = sp.src;
      shade[i] = 0.4 + 0.6 * (s.open[o[sp.idx[t * 3]]] * b[0] + s.open[o[sp.idx[t * 3 + 1]]] * b[1] + s.open[o[sp.idx[t * 3 + 2]]] * b[2]);
      zones[i * 3] = Math.round(255 * clamp(0.5 + (0.011 - Math.min(Math.abs(d - 0.1), Math.abs(d - 0.142))) / 0.014, 0, 1));
    });
  }
  // boots: plate, panels, stitching, tongue and laces, drawn by where they are on the foot
  {
    const bt = boots.find((b) => b.kind === 'boot' && b.side === 'l');
    const A = fit.bindAt(J.ankleL);
    const sp = splitByUv(bt.uv2, bt.faces);
    raster(sp.uv, sp.idx, KIT, KIT, (i, t, b) => {
      owner[i] = 4;
      const g = (arr, n) => [0, 1, 2].slice(0, n).map((a) => [0, 1, 2].reduce((q, k) => q + b[k] * arr[sp.src[sp.idx[t * 3 + k]] * n + a], 0));
      const p = sub(g(bt.pos, 3), A);
      const n = norm(g(bt.nrm, 3));
      const open = g(bt.open, 1)[0];
      const z = p[2] + fit.restAt(J.ankleL)[2]; // height above the grass
      const plate = smooth(0.024, 0.0222, z - 0.006 * smooth(0.1, 0.2, p[0]));
      const mid = p[1] + 0.004; // the laces' centre line
      const onTop = smooth(0.35, 0.6, n[2]) * (1 - plate);
      const lx = (p[0] - 0.052) / 0.0115;
      const inLace = onTop * smooth(0.045, 0.05, p[0]) * smooth(0.128, 0.122, p[0]);
      const wide = 0.0165 - 0.03 * (p[0] - 0.05);
      const tongue = inLace * smooth(wide, wide - 0.0015, Math.abs(mid));
      const zig = Math.abs(((lx + (mid / wide) * 0.42) % 1 + 1) % 1 - 0.5);
      const zag = Math.abs(((lx - (mid / wide) * 0.42) % 1 + 1) % 1 - 0.5);
      const lace = inLace * smooth(wide + 0.0045, wide + 0.003, Math.abs(mid)) * Math.max(smooth(0.19, 0.13, zig), smooth(0.19, 0.13, zag));
      const hole = inLace * smooth(0.0022, 0.0014, Math.hypot((((lx % 1) + 1) % 1 - 0.5) * 0.0115, Math.abs(mid) - wide - 0.0042));
      // sewn panels: heel counter, toe cap, a long sweep down each side
      const lines = [p[0] + 0.012 + 0.35 * (z - 0.05), p[0] - 0.142 - 0.25 * Math.abs(mid), (z - 0.032) - 0.22 * (0.14 - p[0]) * smooth(0.14, 0.0, p[0])];
      let st = 0;
      for (const d of lines) st = Math.max(st, smooth(0.0011, 0.0003, Math.abs(Math.abs(d) - 0.0016)) * (1 - plate) * (1 - inLace));
      height[i] = 0.7 * lace - 0.45 * tongue * (1 - lace) - 0.25 * st + 0.5 * plate - 0.5 * hole + 0.05 * noise(p[0] * 900, p[1] * 900, z * 900) * (1 - plate);
      shade[i] = (0.4 + 0.6 * open) * (1 - 0.4 * st) * (1 - 0.5 * tongue * (1 - lace)) * (1 - 0.6 * hole);
      const collarIn = smooth(0.4, 0.2, open) * smooth(0.06, 0.07, z);
      const heelTab = smooth(-0.0, -0.004, lines[0]) * (1 - plate);
      zones[i * 3] = Math.round(255 * clamp(Math.max(lace, plate * 0.9, heelTab * (1 - st)) * (1 - collarIn), 0, 1));
    });
  }
  // the lining's dark spot
  for (let y = Math.round(0.47 * KIT); y < 0.53 * KIT; y++) for (let x = Math.round(0.92 * KIT); x < 0.98 * KIT; x++) form[(y * KIT + x) * 3 + 2] = 84;
  // sewn relief into slope
  const rel = 0.9 * (KIT / 2048);
  for (let y = 1; y < KIT - 1; y++) for (let x = 1; x < KIT - 1; x++) {
    const i = y * KIT + x;
    if (!owner[i]) continue;
    const h = (j) => (owner[j] === owner[i] ? height[j] : height[i]);
    const sx = slopeX[i] - (h(i + 1) - h(i - 1)) * rel;
    const sy = slopeY[i] - (h(i - KIT) - h(i + KIT)) * rel;
    const l = Math.hypot(sx, sy, 1);
    form[i * 3] = Math.round((sx / l) * 127.5 + 127.5);
    form[i * 3 + 1] = Math.round((sy / l) * 127.5 + 127.5);
    form[i * 3 + 2] = Math.round(clamp(shade[i], 0, 1) * 255);
  }
  await sharp(form, { raw: { width: KIT, height: KIT, channels: 3 } }).webp({ quality: 88, smartSubsample: true, effort: 6 }).toFile(join(OUT, `${name}-kit-form.webp`));
  await sharp(zones, { raw: { width: KIT, height: KIT, channels: 3 } }).resize(1024, 1024).webp({ lossless: true, effort: 6 }).toFile(join(OUT, `${name}-kit-zones.webp`));
  say('kit pictures drawn');
}
/** Where a number goes on the shirt: the picture spot and size of a 1 metre square held flat against the back or chest. */
function numberSpot(facing, z) {
  const sp = splitByUv(shirt.uv2, shirt.faces);
  const tree = new TriTree(shirt.standing, shirt.idx);
  const uvAt = (y, h) => {
    const o = [facing * 0.5, y, h];
    const d = tree.ray(o, [-facing, 0, 0], 1);
    const p = [o[0] - facing * d, y, h];
    const hit = tree.nearest(p);
    return mixAt(sp.uv, 2, sp.idx, hit.t, hit.b, []);
  };
  const [l, r] = [uvAt(-0.08, z), uvAt(0.08, z)];
  const [dn, up] = [uvAt(0, z - 0.08), uvAt(0, z + 0.08)];
  return { at: [(l[0] + r[0]) / 2, (dn[1] + up[1]) / 2], right: [((r[0] - l[0]) / 0.16) * facing, ((r[1] - l[1]) / 0.16) * facing], up: [(up[0] - dn[0]) / 0.16, (up[1] - dn[1]) / 0.16] };
}
const spots = { back: numberSpot(-1, 1.27), front: numberSpot(1, 1.27) };

// ------------------------------------------------------------------------------------------------ the skin that shows
const islandOf = (f) => { // by where the piece sits on MakeHuman's picture
  let u = 0;
  let v = 0;
  for (const t of f.t) { u += base.uv[t * 2] / f.t.length; v += base.uv[t * 2 + 1] / f.t.length; }
  return [u, v];
};
const shinCut = (p, l) => dot(sub(p, fit.bindAt(J.kneeL + l.o)), l.shin);
const thighCut = (p, l) => dot(sub(p, fit.bindAt(J.hipL + l.o)), l.thigh);
const cuffAt = { l: 0, r: 0 };
for (const c of cuffs) {
  const m = mean(c);
  const s = m[1] > 0 ? 'l' : 'r';
  cuffAt[s] = dot(sub(m, fit.bindAt(J.shoulderL + fit.limbs[s].o)), fit.limbs[s].up);
}
const collarLow = Math.min(...collar.points.map((p) => p[2]));
const faceBoxes = piecesByUv(bodyFaces);
function piecesByUv(faces) {
  const p = Int32Array.from({ length: base.uv.length / 2 }, (_, i) => i);
  const find = (x) => { while (p[x] !== x) x = p[x] = p[p[x]]; return x; };
  for (const f of faces) for (const t of f.t) p[find(t)] = find(f.t[0]);
  const m = new Map();
  for (const f of faces) { const r = find(f.t[0]); (m.get(r) ?? m.set(r, []).get(r)).push(f); }
  return [...m.values()].sort((a, b) => b.length - a.length);
}
// biggest first: trunk and limbs, head, two hands, two feet, mouth lining, two eye sockets
const [trunkF, headF, handA, handB] = faceBoxes;
const sockets = faceBoxes.slice(7, 9).flat();
const mouthLining = faceBoxes[6];
/** How far a point near the neck is below the collar's edge, on its own side of the neck. */
const belowCollar = (p) => {
  const a = Math.atan2(p[1], p[0] + 0.012);
  let best = 9;
  let z = 0;
  for (const c of collar.points) {
    const d = Math.abs(Math.atan2(Math.sin(Math.atan2(c[1], c[0] + 0.012) - a), Math.cos(Math.atan2(c[1], c[0] + 0.012) - a)));
    if (d < best) { best = d; z = c[2]; }
  }
  return z - p[2];
};
const shows = (v) => {
  const p = at(bodyPos, v);
  const s = fit.sharesOf([v, v, v], [1, 0, 0]);
  if (s.al + s.ar > 0.5) {
    const side = s.al > s.ar ? 'l' : 'r';
    const l = fit.limbs[side];
    return dot(sub(p, fit.bindAt(J.shoulderL + l.o)), l.up) > cuffAt[side] - 0.075 || dot(sub(p, fit.bindAt(J.elbowL + l.o)), l.fore) > -0.02;
  }
  if (s.ll + s.lr > 0.5) {
    const l = fit.limbs[s.ll > s.lr ? 'l' : 'r'];
    return thighCut(p, l) > 0.262 && shinCut(p, l) < 0.12;
  }
  return p[2] > collarLow - 0.06 && Math.hypot(p[0] + 0.01, p[1]) < 0.15 && belowCollar(p) < 0.035;
};
const keep = [...trunkF.filter((f) => f.v.some(shows)), ...headF, ...handA, ...handB];
// the rim of the eye sockets: only what can be seen between the lids
const eyeC = { l: null, r: null };
const eyeR = {};
for (const s of ['l', 'r']) {
  const vs = new Set();
  for (const f of base.faces) if (f.group === `helper-${s}-eye`) for (const v of f.v) vs.add(v);
  const lo = [9, 9, 9];
  const hi = [-9, -9, -9];
  for (const v of vs) { const p = fit.place(at(src, v), { al: 0, ar: 0, ll: 0, lr: 0, cl: 0, cr: 0 }); for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], p[a]); hi[a] = Math.max(hi[a], p[a]); } }
  eyeC[s] = mul(add(lo, hi), 0.5);
  eyeR[s] = (hi[1] - lo[1] + hi[2] - lo[2]) / 4;
}
for (const f of sockets) if (f.v.every((v) => { const p = at(bodyPos, v); const s = p[1] > 0 ? 'l' : 'r'; return p[0] > eyeC[s][0] + eyeR[s] * 0.45; })) keep.push(f);
// the mouth is shut; just behind the lips a dark patch stops the gap from showing daylight
const lipX = Math.max(...mouthLining.flatMap((f) => f.v.map((v) => bodyPos[v * 3])));
const mouthZ = mouthLining.flatMap((f) => f.v).filter((v) => bodyPos[v * 3] > lipX - 0.004).reduce((q, v, _, l) => q + bodyPos[v * 3 + 2] / l.length, 0);
say(`eyes: radius ${(eyeR.l * 1000).toFixed(1)} mm at ${sub(eyeC.l, headCentre).map((v) => (v * 1000).toFixed(1))}`);

// one picture for all the skin: head at full size on the left, hands and limbs on the right
const SKIN = 2048;
const REGIONS = {
  head: { from: [0.638, 0.996, 0.146, 0.821], to: [0, 1086, 0, 2048] },
  hands: { from: [0.358, 0.766, 0.008, 0.2], to: [1092, 2048, 0, 450] },
  limbs: { from: [0.006, 0.755, 0.135, 0.977], to: [1092, 2048, 456, 1530] },
};
const regionOf = (f) => (headF.includes(f) ? REGIONS.head : handA.includes(f) || handB.includes(f) ? REGIONS.hands : REGIONS.limbs);
const headSet = new Set(headF);
const handSet = new Set([...handA, ...handB]);
const uvOut = [];
const uvKey = new Map();
const keptFaces = keep.map((f) => {
  const r = sockets.includes(f) ? null : headSet.has(f) ? REGIONS.head : handSet.has(f) ? REGIONS.hands : REGIONS.limbs;
  return {
    group: r === null ? 'socket' : headSet.has(f) ? 'head' : handSet.has(f) ? 'hand' : 'limb',
    v: f.v,
    t: f.t.map((t) => {
      const k = `${t}/${r ? r.to[0] + r.to[2] : 's'}`;
      if (!uvKey.has(k)) {
        uvKey.set(k, uvOut.length / 2);
        if (!r) uvOut.push(1600 / SKIN, 1 - 1800 / SKIN);
        else {
          const u = (base.uv[t * 2] - r.from[0]) / (r.from[1] - r.from[0]);
          const v = (base.uv[t * 2 + 1] - r.from[2]) / (r.from[3] - r.from[2]);
          uvOut.push((r.to[0] + u * (r.to[1] - r.to[0])) / SKIN, 1 - (r.to[3] - v * (r.to[3] - r.to[2])) / SKIN);
        }
      }
      return uvKey.get(k);
    }),
  };
});
const skin = { src: [], uv: [], idx: [] };
for (const [group, target] of [['head', 0], ['socket', 0], ['hand', person.detail.hands], ['limb', person.detail.limbs]]) {
  let part = splitByUv(uvOut, keptFaces.filter((f) => f.group === group));
  // the face keeps every triangle; hands and limbs do not need theirs. Where two parts meet, nothing moves.
  if (target && part.idx.length > target * 3) part = await lighten(part, bodyPos, bodyNrm, target, { uvWeight: 0.4, nrmWeight: 0.5, edges: true });
  const b = skin.src.length;
  for (const v of part.src) skin.src.push(v);
  for (const v of part.uv) skin.uv.push(v);
  for (const v of part.idx) skin.idx.push(v + b);
}
const gather = (a, s, n = 3) => { const o = new Float64Array(s.length * n); s.forEach((v, i) => { for (let k = 0; k < n; k++) o[i * n + k] = a[v * n + k]; }); return o; };
skin.pos = gather(bodyPos, skin.src);
skin.nrm = gather(bodyNrm, skin.src);
// the thigh narrows where it goes up into the shorts, so its cut edge can never come through the cloth
for (let i = 0; i < skin.src.length; i++) {
  const p = at(skin.pos, i);
  const side = p[1] > 0 ? 'l' : 'r';
  if (p[2] > 1.1 && Math.abs(p[1]) > 0.2) {
    // the same for the arm where it goes up into the sleeve
    const S = fit.bindAt(J.shoulderL + fit.limbs[side].o);
    const up = fit.limbs[side].up;
    const d = dot(sub(p, S), up) - cuffAt[side];
    if (d < 0) put(skin.pos, i, mad(p, sub(p, mad(S, up, d + cuffAt[side])), -0.2 * smooth(-0.005, -0.05, d)));
    continue;
  }
  if (p[2] > 1.4 && p[2] < 1.6 && Math.abs(p[1]) < 0.18) {
    // and for the neck where it goes down into the collar: raised shoulders must not push it through the shirt
    const c = [-0.012, 0, p[2]];
    put(skin.pos, i, mad(p, sub(p, c), -0.2 * smooth(0.004, 0.035, belowCollar(p))));
    continue;
  }
  if (p[2] > 0.9 || Math.abs(p[1]) > 0.3) continue;
  const l = fit.limbs[p[1] > 0 ? 'l' : 'r'];
  const t = thighCut(p, l);
  const axis = mad(fit.bindAt(J.hipL + l.o), l.thigh, t);
  put(skin.pos, i, mad(p, sub(p, axis), -0.26 * smooth(0.318, 0.262, t)));
  // and the calf narrows where it goes down into the sock
  const s = shinCut(p, l);
  if (s > 0.06) put(skin.pos, i, mad(p, sub(p, mad(fit.bindAt(J.kneeL + l.o), l.shin, s)), -0.14 * smooth(0.078, 0.105, s)));
}
skin.rows = skin.src.map((v) => bodyRows[v]);
{
  // the dark behind the lips
  const b = skin.src.length;
  const row = fit.weigh(headCentre, { al: 0, ar: 0, ll: 0, lr: 0, cl: 0, cr: 0 });
  const extra = [];
  const across = 8;
  for (let i = 0; i <= across; i++) {
    const y = ((i / across) * 2 - 1) * 0.027;
    for (const z of [-0.012, 0.016]) extra.push([lipX - 0.0075 - 22 * y * y, y, mouthZ + z]);
  }
  skin.pos = Float64Array.from([...skin.pos, ...extra.flat()]);
  skin.nrm = Float64Array.from([...skin.nrm, ...extra.flatMap(() => [1, 0, 0])]);
  for (let i = 0; i < extra.length; i++) { skin.src.push(-1); skin.uv.push(1800 / SKIN, 1 - 1800 / SKIN); skin.rows.push(row); }
  for (let i = 0; i < across; i++) { const q = b + i * 2; skin.idx.push(q, q + 2, q + 3, q, q + 3, q + 1); }
}

// ------------------------------------------------------------------------------------------------ hair, brows, lashes
const headTri = triangles(headF);
const hair = growHair(ctx, { pos: bodyPos, nrm: bodyNrm, idx: headTri, centre: headCentre }, person.hair);
const headRow = fit.weigh(headCentre, { al: 0, ar: 0, ll: 0, lr: 0, cl: 0, cr: 0 });
/** Hair, brows and lashes share a picture: strands on the left three quarters, the rest in the strip on the right. */
const HW = 1024;
const HH = 512;
const noLimb = { al: 0, ar: 0, ll: 0, lr: 0, cl: 0, cr: 0 };
const pieceOnFace = (dir, box, lift) => {
  const g = fitPiece(join(packs, dir), mh);
  const sp = splitByUv(g.uv, g.faces);
  const b = bounds(sp.uv);
  const pos = [];
  for (const v of sp.src) pos.push(...mad(fit.place(toSim(at(g.pos, v)), noLimb), [1, 0, 0], lift));
  const n = normals(Float64Array.from(pos), sp.idx);
  const uv = sp.uv.map((v, i) => (i % 2 ? box[2] + ((v - b[2]) / (b[3] - b[2])) * (box[3] - box[2]) : box[0] + ((v - b[0]) / (b[1] - b[0])) * (box[1] - box[0])));
  return { pos, nrm: [...n], uv, idx: sp.idx, from: b };
};
const brows = pieceOnFace(person.brows.from, [0.755, 0.995, 0.52, 0.99], 0.0006);
const lashes = pieceOnFace(person.lashes.from, [0.755, 0.995, 0.02, 0.48], 0);
{
  const strands = drawStrands(768, HH, 7);
  const px = Buffer.alloc(HW * HH * 4);
  for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++) {
    const i = (y * HW + x) * 4;
    if (x < 768) {
      const k = (y * 768 + x) * 2;
      px[i] = px[i + 1] = px[i + 2] = Math.round(255 * (strands[k + 1] > 0.02 ? strands[k] : 0.7));
      px[i + 3] = Math.round(255 * strands[k + 1]);
    } else px[i] = px[i + 1] = px[i + 2] = 150;
  }
  for (const [piece, file, y0, y1] of [[brows, person.brows.picture, 5, 246], [lashes, person.lashes.picture, 266, 502]]) {
    const meta = await sharp(join(packs, file)).metadata();
    const b = piece.from;
    const crop = await sharp(join(packs, file)).ensureAlpha().extract({ left: Math.max(0, Math.floor(b[0] * meta.width)), top: Math.max(0, Math.floor((1 - b[3]) * meta.height)), width: Math.min(meta.width, Math.ceil((b[1] - b[0]) * meta.width)), height: Math.min(meta.height - 1, Math.ceil((b[3] - b[2]) * meta.height)) }).toBuffer();
    const x0 = Math.round(0.755 * HW);
    const x1 = Math.round(0.995 * HW);
    const small = await sharp(crop).resize(x1 - x0, y1 - y0, { fit: 'fill' }).raw().toBuffer();
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const k = ((y - y0) * (x1 - x0) + x - x0) * 4;
      const i = (y * HW + x) * 4;
      px[i] = px[i + 1] = px[i + 2] = 130;
      px[i + 3] = small[k + 3];
    }
  }
  await sharp(px, { raw: { width: HW, height: HH, channels: 4 } }).webp({ quality: 82, alphaQuality: 88, effort: 6 }).toFile(join(OUT, `${name}-hair.webp`));
}
const hairMesh = { pos: [], nrm: [], uv: [], col: [], idx: [], rows: [] };
const fineMesh = { pos: [], nrm: [], uv: [], col: [], idx: [], rows: [] };
for (const [p, kind] of [[hair, 1], [brows, 0], [lashes, 0]]) {
  const out = kind ? hairMesh : fineMesh;
  const b = out.pos.length / 3;
  const n = p.pos.length / 3;
  for (const v of p.pos) out.pos.push(v);
  for (const v of p.nrm) out.nrm.push(v);
  for (let i = 0; i < n; i++) {
    out.uv.push(kind ? p.uv[i * 2] * 0.75 : p.uv[i * 2], p.uv[i * 2 + 1]);
    if (kind) out.col.push(p.col[i * 3], p.col[i * 3 + 1], 1);
    else out.col.push(p === lashes ? 0.3 : 1, p === lashes ? (p.uv[i * 2 + 1] > 0.25 ? person.lashes.upper : person.lashes.lower) : person.brows.strength, 0);
    out.rows.push(headRow);
  }
  for (const v of p.idx) out.idx.push(v + b);
}
say(`hair: ${hair.idx.length / 3} triangles, brows ${brows.idx.length / 3}, lashes ${lashes.idx.length / 3}`);

// ------------------------------------------------------------------------------------------------ eyes
const eyes = { pos: [], nrm: [], uv: [], idx: [], rows: [] };
const SPAN = 1.75; // half angle covered by the picture
for (const s of ['l', 'r']) {
  const r = eyeR[s] * person.eyes.size;
  // the front of the eye stays where the lids expect it; the middle moves out to the middle of the lids' opening
  const c = add(eyeC[s], [eyeR[s] - r + person.eyes.forward, (s === 'l' ? 1 : -1) * person.eyes.apart, 0]);
  // both look at one point, six metres ahead and level
  const fwd = norm(sub([headCentre[0] + 6, 0, eyeC[s][2]], c));
  const side = norm(cross([0, 0, 1], fwd));
  const up = cross(fwd, side);
  const b0 = eyes.pos.length / 3;
  const rings = 14;
  const N = 24;
  for (let i = 0; i <= rings; i++) {
    const a = SPAN * (i / rings) ** 1.25;
    const bulge = 1 + 0.055 * smooth(0.5, 0.0, a); // the clear dome over the iris
    for (let j = 0; j < N; j++) {
      const q = (j / N) * Math.PI * 2;
      const d = add(add(mul(fwd, Math.cos(a)), mul(side, -Math.sin(a) * Math.cos(q))), mul(up, Math.sin(a) * Math.sin(q)));
      eyes.pos.push(...mad(c, d, r * bulge));
      eyes.nrm.push(...d);
      const k = (a / SPAN) * 0.5;
      eyes.uv.push(0.5 + k * Math.cos(q), 0.5 + k * Math.sin(q));
      eyes.rows.push(headRow);
    }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < N; j++) {
    const k = (j + 1) % N;
    const [p, q, t, w] = [b0 + i * N + j, b0 + (i + 1) * N + j, b0 + (i + 1) * N + k, b0 + i * N + k];
    if (i > 0) eyes.idx.push(p, w, t);
    eyes.idx.push(p, t, q);
  }
}
eyes.nrm = [...normals(Float64Array.from(eyes.pos), eyes.idx)];
// outward check (the build fails rather than ships an inside-out eye)
if (dot(at(eyes.nrm, 30), [1, 0, 0]) < 0) for (let i = 0; i < eyes.idx.length; i += 3) [eyes.idx[i + 1], eyes.idx[i + 2]] = [eyes.idx[i + 2], eyes.idx[i + 1]];
eyes.nrm = [...normals(Float64Array.from(eyes.pos), eyes.idx)];
await sharp(eyePicture(512, { span: SPAN, irisAngle: Math.asin(0.0059 / (eyeR.l * person.eyes.size)), pupil: 0.37, iris: person.eyes.iris, irisLight: person.eyes.irisLight }), { raw: { width: 512, height: 512, channels: 3 } }).webp({ quality: 90, effort: 6 }).toFile(join(OUT, `${name}-eye.webp`));

// ------------------------------------------------------------------------------------------------ light and skin values for each point
const withEyes = new TriTree(Float64Array.from([...merged.pos, ...eyes.pos]), [...merged.idx, ...eyes.idx.map((v) => v + merged.pos.length / 3)]);
{
  const open = openness(withEyes, skin.pos, skin.nrm, { rays: 64, reach: 0.12, lift: 0.0012 });
  const ears = ['l', 'r'].map((s) => { void s; return 0; });
  void ears;
  skin.col = [];
  for (let i = 0; i < skin.src.length; i++) {
    const p = sub(at(skin.pos, i), headCentre);
    const onHead = p[2] > -0.16 && Math.hypot(p[0], p[1]) < 0.13;
    const ear = onHead ? smooth(0.078, 0.088, Math.abs(p[1])) * smooth(0.05, 0.04, Math.abs(p[2] - 0.0)) * smooth(0.03, 0.0, p[0]) : 0;
    const nose = onHead ? smooth(0.108, 0.125, p[0]) * smooth(0.012, 0.0, Math.abs(p[2] + 0.034) - 0.012) : 0;
    const thin = clamp(Math.max(ear, nose * 0.5), 0, 1);
    // oilier skin shines more: forehead, nose, chin
    const oil = onHead ? smooth(0.045, 0.01, Math.abs(p[1])) * smooth(0.06, 0.1, p[0]) : 0;
    // under the long hair the scalp is in the dark
    const covered = onHead ? smooth(0.0, 0.014, insideHairline(p)) * smooth(0.1, 0.5, topness(p)) : 0;
    const lids = onHead && p[0] > 0.04 ? smooth(1.3, 0.8, Math.hypot((Math.abs(p[1]) - 0.031) / 0.026, (p[2] - 0.004) / 0.018)) : 0;
    skin.col.push(clamp(0.16 + 0.16 * lids + 0.95 * open[i], 0, 1) * (1 - 0.88 * covered), 0.5 + 0.5 * oil * (1 - covered) - (onHead ? 0.4 * smooth(-0.095, -0.125, p[2]) : 0), thin); // below a half: the pores fade, where the picture is stretched
  }
  const eo = openness(withEyes, Float64Array.from(eyes.pos), Float64Array.from(eyes.nrm), { rays: 48, reach: 0.04, lift: 0.0006 });
  eyes.col = [];
  for (let i = 0; i < eo.length; i++) eyes.col.push(clamp(0.2 + 0.95 * eo[i], 0, 1), 1, 1);
  say('light baked');
}

// ------------------------------------------------------------------------------------------------ the skin picture
{
  const S = SKIN;
  const file = join(packs, person.skin.picture);
  const meta = await sharp(file).metadata();
  const px = Buffer.alloc(S * S * 3);
  for (const r of Object.values(REGIONS)) {
    const [u0, u1, v0, v1] = r.from;
    const w = r.to[1] - r.to[0];
    const h = r.to[3] - r.to[2];
    const crop = await sharp(file).removeAlpha().extract({ left: Math.round(u0 * meta.width), top: Math.round((1 - v1) * meta.height), width: Math.round((u1 - u0) * meta.width), height: Math.round((v1 - v0) * meta.height) }).resize(w, h, { fit: 'fill', kernel: 'lanczos3' }).raw().toBuffer();
    for (let y = 0; y < h; y++) crop.copy(px, ((y + r.to[2]) * S + r.to[0]) * 3, y * w * 3, (y + 1) * w * 3);
  }
  const tone = person.skin.tone;
  const gamma = person.skin.depth;
  const hairRGB = person.hair.scalp;
  const f = new Float32Array(S * S * 3);
  for (let i = 0; i < S * S * 3; i += 3) {
    const c = [0, 1, 2].map((q) => 255 * (px[i + q] / 255) ** gamma * tone[q]);
    const grey = (c[0] + c[1] + c[2]) / 3;
    for (let q = 0; q < 3; q++) f[i + q] = grey + (c[q] - grey) * person.skin.colour;
  }
  raster(skin.uv, skin.idx, S, S, (i, t, b) => {
    const p = sub(mixAt(skin.pos, 3, skin.idx, t, b, []), headCentre);
    const onHead = p[2] > -0.2 && Math.hypot(p[0], p[1]) < 0.14;
    const x = i % S;
    if (!onHead || x > REGIONS.head.to[1] + 4) return;
    const c = [f[i * 3], f[i * 3 + 1], f[i * 3 + 2]];
    const th = Math.atan2(Math.abs(p[1]), p[0]);
    const ear = smooth(0.0835, 0.0865, Math.abs(p[1])) * smooth(0.04, 0.034, p[2]) * smooth(-0.05, -0.04, p[2]);
    // the source scalp is ginger stubble: calm it down to skin, then shade our own hairline in
    const n1 = noise(p[0] * 2100, p[1] * 2100, p[2] * 700);
    const n2 = noise(p[0] * 900 + 40, p[1] * 900, p[2] * 900);
    const inside = insideHairline(p) + (n2 - 0.5) * 0.009 + (noise(p[1] * 130, p[2] * 130, 3) - 0.5) * 0.007;
    const top2 = topness(p);
    // faded at the sides and nape: almost skin at the edge, dark where the long hair starts
    const fade = smooth(-0.004, 0.062, inside) * 0.86 + 0.08 * smooth(-0.002, 0.012, inside);
    const cover = Math.max(fade, smooth(0.0, 0.012, inside) * top2 * 0.95) * (1 - ear);
    const strand = 0.6 + 0.72 * n1;
    const k = clamp(cover * strand * 1.12, 0, 0.97);
    for (let q = 0; q < 3; q++) c[q] = c[q] * (1 - k) + hairRGB[q] * k;
    // the skin itself: patches a little redder or paler, darker specks at the pores, a few moles
    const face = smooth(0.0, 0.05, p[0]);
    const big = noise(p[0] * 55 + 9, p[1] * 55, p[2] * 55) - 0.5;
    const mid = noise(p[0] * 170, p[1] * 170 + 5, p[2] * 170) - 0.5;
    const even = 1 + 0.07 * big + 0.05 * mid;
    const blood = 0.07 * (noise(p[0] * 90 + 3, p[1] * 90, p[2] * 90 + 7) - 0.45);
    c[0] *= even;
    c[1] *= even * (1 - blood);
    c[2] *= even * (1 - blood * 1.3);
    const oily = clamp(smooth(0.05, 0.0, Math.abs(p[1])) * smooth(-0.06, -0.03, p[2]) + 0.6 * smooth(0.07, 0.04, Math.abs(p[1])), 0, 1) * face;
    const pore = smooth(0.62, 0.86, noise(p[0] * 1500, p[1] * 1500, p[2] * 1500));
    for (let q = 0; q < 3; q++) c[q] *= 1 - 0.13 * pore * oily;
    for (const [my, mz, mr] of person.skin.moles) {
      const m = smooth(mr, mr * 0.4, Math.hypot(p[1] - my, p[2] - mz)) * (p[0] > 0.03 ? 1 : 0);
      c[0] *= 1 - 0.42 * m;
      c[1] *= 1 - 0.5 * m;
      c[2] *= 1 - 0.5 * m;
    }
    // round the eyes the source is sore and red: bring it back to the colour of the cheek, at its own lightness
    const ey = Math.hypot((Math.abs(p[1]) - 0.031) / 0.03, (p[2] - 0.004) / 0.021);
    const calm = 0.75 * smooth(1.15, 0.55, ey) * (p[0] > 0.04 ? 1 : 0);
    const lum = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
    const cheek = [1.235, 0.935, 0.715];
    for (let q = 0; q < 3; q++) c[q] = c[q] * (1 - calm) + cheek[q] * lum * 1.05 * calm;
    // shaved beard: cooler and darker where it grows, a soft shadow with short fine stubble in it
    const lip = person.skin.beard ? smooth(0.0, 0.1, (c[0] - c[1]) / 255 - 0.2) * smooth(0.03, 0.024, Math.abs(p[1])) * smooth(0.02, 0.014, Math.abs(p[2] + 0.071)) : 1;
    const line = [[0, -0.051], [0.28, -0.053], [0.45, -0.07], [0.65, -0.067], [0.9, -0.056], [1.15, -0.038], [1.3, -0.02], [1.5, -0.01], [3.2, -0.01]];
    let bz = 0;
    for (let q = 1; q < line.length; q++) if (th >= line[q - 1][0] && th <= line[q][0]) bz = line[q - 1][1] + ((th - line[q - 1][0]) / (line[q][0] - line[q - 1][0])) * (line[q][1] - line[q - 1][1]);
    const beard = person.skin.beard * smooth(0.008, -0.022, p[2] - bz + (n2 - 0.5) * 0.014) * smooth(-0.142, -0.112, p[2]) * smooth(1.52, 1.05, th) * (1 - lip) * (1 - ear);
    const hairs = smooth(0.48, 0.8, noise(p[0] * 2300, p[1] * 2300, p[2] * 1700));
    const bk = clamp(beard * (0.5 + 0.62 * hairs), 0, 0.8);
    c[0] *= 1 - 0.6 * bk;
    c[1] *= 1 - 0.55 * bk;
    c[2] *= 1 - 0.46 * bk;
    // blood near the surface: nose, cheeks, ears
    const flush = 0.045 * smooth(0.1, 0.125, p[0]) * smooth(0.03, 0.0, Math.abs(p[2] + 0.035)) + 0.045 * smooth(0.024, 0.0, Math.abs(Math.abs(p[1]) - 0.045) - 0.006) * smooth(0.028, 0.0, Math.abs(p[2] + 0.034)) * smooth(0.03, 0.06, p[0]) + 0.04 * ear;
    c[1] *= 1 - flush * 1.6;
    c[2] *= 1 - flush * 1.8;
    // the lips: less pink than the source, more like the skin round them
    const l2 = smooth(0.0, 0.12, (c[0] - c[1]) / 255 - 0.2) * smooth(0.032, 0.025, Math.abs(p[1])) * smooth(0.024, 0.016, Math.abs(p[2] + 0.071)) * (p[0] > 0.06 ? 1 : 0);
    const g = (c[0] + c[1] + c[2]) / 3;
    const L = person.skin.lips;
    for (let q = 0; q < 3; q++) c[q] = c[q] * (1 - 0.6 * l2) + 0.6 * l2 * g * L[q];
    for (let q = 0; q < 3; q++) f[i * 3 + q] = c[q];
  });
  // only the skin that is drawn goes into the file: everything else on the source picture becomes one flat tone
  const { own } = raster(skin.uv, skin.idx, S, S);
  for (let i = 0; i < S * S; i++) if (own[i] < 0) for (let q = 0; q < 3; q++) f[i * 3 + q] = [176, 126, 92][q];
  // the rim inside the eyelids
  for (let y = 1760; y < 1840; y++) for (let x = 1560; x < 1640; x++) for (let q = 0; q < 3; q++) {
    f[(y * S + x) * 3 + q] = [164, 116, 98][q];
    f[(y * S + x + 200) * 3 + q] = [42, 16, 14][q];
  }
  const out = Buffer.alloc(S * S * 3);
  for (let i = 0; i < out.length; i++) out[i] = clamp(Math.round(f[i]), 0, 255);
  await sharp(out, { raw: { width: S, height: S, channels: 3 } }).webp({ quality: 84, effort: 6, smartSubsample: true }).toFile(join(OUT, `${name}-skin.webp`));
}
await sharp(heightToNormal(poreTile(256, 3), 256, 256, 0.45), { raw: { width: 256, height: 256, channels: 3 } }).webp({ lossless: true, effort: 6 }).toFile(join(OUT, 'pores.webp'));
await sharp(heightToNormal(clothTile(256), 256, 256, 0.8), { raw: { width: 256, height: 256, channels: 3 } }).webp({ lossless: true, effort: 6 }).toFile(join(OUT, 'knit.webp'));
say('pictures written');

// ------------------------------------------------------------------------------------------------ one mesh for the kit
const kit = { pos: [], nrm: [], uv: [], col: [], idx: [], rows: [] };
const PART = { shirt: [1, 0, 0], shorts: [0, 1, 0], sock: [0, 0, 1], lining: [0, 1, 0], boot: [0, 0, 0], stud: [0, 0, 0] };
for (const p of kitParts) {
  const sp = p.split;
  const b = kit.pos.length / 3;
  for (const v of sp.src) {
    kit.pos.push(...at(p.pos, v));
    kit.nrm.push(...at(p.nrm, v));
    kit.col.push(...PART[p.kind]);
    kit.rows.push(p.rows[v]);
  }
  for (const v of sp.uv) kit.uv.push(v);
  for (const v of sp.idx) kit.idx.push(v + b);
}

const bindList = Array.from(fit.bind.local);
// MakeHuman's own joint markers, carried over like flesh: the tests check where they land against our skeleton
const marks = [];
for (const [side, o] of [['l', 0], ['r', J.hipR - J.hipL]])
  for (const [mark, j, limb] of [['upper-leg', J.hipL, 'l'], ['knee', J.kneeL, 'l'], ['ankle', J.ankleL, 'l'], ['shoulder', J.shoulderL, 'a'], ['elbow', J.elbowL, 'a'], ['hand', J.wristL, 'a']]) {
    const sh = { al: 0, ar: 0, ll: 0, lr: 0, cl: 0, cr: 0, [limb + side]: 1 };
    const p = fit.place(fit.jc[`${side}-${mark}`], sh);
    marks.push({ joint: j + o, at: p, w: topFour([fit.weigh(p, sh)]) });
  }
marks.push({ joint: J.head, at: fit.place([fit.headSource[0], 0, (top + chin) / 2], noLimb), w: topFour([headRow]) });
for (const m of marks) {
  m.at = m.at.map((v) => +v.toFixed(5));
  m.w = { bones: [...m.w.si], shares: [...m.w.sw].map((v) => +v.toFixed(5)) };
}
const meshes = { skin, eyes, hair: hairMesh, fine: fineMesh, kit };
for (const m of Object.values(meshes)) Object.assign(m, topFour(m.rows));
const extras = { person: person.id, height: person.height, build: person.build, bind: bindList, hair: person.hair.colour, numberSpots: spots, marks };
await writeGlb(join(OUT, `${name}.glb`), meshes, extras);
for (const [k, m] of Object.entries(meshes)) say(`${k}: ${m.idx.length / 3} triangles, ${m.pos.length / 3} vertices`);
let bytes = 0;
for (const f of [`${name}.glb`, `${name}-skin.webp`, `${name}-eye.webp`, `${name}-hair.webp`, `${name}-kit-form.webp`, `${name}-kit-zones.webp`, 'pores.webp', 'knit.webp']) {
  const n = statSync(join(OUT, f)).size;
  bytes += n;
  say(`${f}: ${(n / 1024).toFixed(0)} kB`);
}
say(`all: ${Object.values(meshes).reduce((q, m) => q + m.idx.length / 3, 0)} triangles, ${(bytes / 1048576).toFixed(2)} MB`);
