/**
 * Builds the one body and kit every player wears: node tools/humans/build-body.mjs <makehuman data folder> <asset packs folder>
 *
 * In:  MakeHuman's CC0 data and asset packs (where from, and their checksums: tools/humans/sources.json) and people/first.json.
 * Out: public/assets/humans/body.bin (arms, hands, knees, shirt, shorts, socks, boots: one list of points, four distance
 *      versions over it, and where a pattern and a number go on the shirt), kit-form.webp, kit-zones.webp, knit.webp, pores.webp.
 * Heights and builds are made in the game by scaling the bones (src/render/human/rig.ts), so one body fits everybody.
 * The same inputs always give the same files: no clock, no unseeded random numbers. Run this before build-heads.mjs.
 */
import { mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { fewer, lighten, openness, splitByUv, triangles, TriTree, useOrder } from './lib/mesh.mjs';
import * as F from './lib/fit.mjs';
import { borrowedFolds, buildBoots, buildLining, buildShirt, buildShorts, buildSocks } from './lib/kit.mjs';
import { standing } from './lib/stand.mjs';
import { clothTile, heightToNormal, mixAt, noise, poreTile, raster } from './lib/paint.mjs';
import { index, whole, writePack } from './lib/pack.mjs';
import { onSheet, OUT, PART, reference, REGIONS } from './lib/person.mjs';
import { add, at, clamp, dot, len, mad, mul, norm, normals, put, smooth, sub } from './lib/vec.mjs';

const [data, packs] = process.argv.slice(2);
if (!data || !packs) {
  console.error('usage: node tools/humans/build-body.mjs <makehuman data folder> <asset packs folder>');
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });
const started = performance.now();
const say = (...a) => console.log(`${((performance.now() - started) / 1000).toFixed(1).padStart(6)} s `, ...a);
const ref = await reference(data);
const { M, R, J, person, skel, base, mh, src, fit, bodyFaces, isBody, skinIdx, bodyPos, bodyRows, bodyNrm, faces: pieces } = ref;
const { topFour } = F;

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
  await sharp(form, { raw: { width: KIT, height: KIT, channels: 3 } }).webp({ quality: 88, smartSubsample: true, effort: 6 }).toFile(join(OUT, 'kit-form.webp'));
  await sharp(zones, { raw: { width: KIT, height: KIT, channels: 3 } }).resize(1024, 1024).webp({ lossless: true, effort: 6 }).toFile(join(OUT, 'kit-zones.webp'));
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

// ------------------------------------------------------------------------------------------------ where a pattern goes on the shirt
/**
 * For every drawn point of the shirt, in the cloth as it was cut: how far round the chest (0 the middle of the front, 0.5 the
 * middle of the back, as shares; a piece of cloth never jumps from 1 to 0) and how high above the hem, on the 0.48 m shirt the
 * patterns are drawn for (src/render/kits.ts). A sleeve counts round the arm and up from its cuff.
 */
function patternSpots(split) {
  const n = split.src.length;
  const p = Array.from({ length: n }, (_, i) => at(shirt.cut, split.src[i]));
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (x) => { while (parent[x] !== x) x = parent[x] = parent[parent[x]]; return x; };
  for (let t = 0; t < split.idx.length; t += 3) for (const v of [split.idx[t + 1], split.idx[t + 2]]) parent[find(v)] = find(split.idx[t]);
  const groups = new Map();
  for (let i = 0; i < n; i++) { const r = find(i); (groups.get(r) ?? groups.set(r, []).get(r)).push(i); }
  const out = new Float64Array(n * 2);
  const sleeve = new Uint8Array(n);
  for (const g of groups.values()) {
    const c = g.reduce((q, i) => add(q, mul(p[i], 1 / g.length)), [0, 0, 0]);
    if (Math.abs(c[1]) > 0.12) {
      const A = ctx.D[c[1] > 0 ? 'l' : 'r'];
      const low = Math.max(...g.map((i) => dot(sub(p[i], A.S), A.up)));
      for (const i of g) {
        const d = dot(sub(p[i], A.S), A.up);
        const q = sub(p[i], mad(A.S, A.up, d));
        let a = Math.atan2(q[1] * Math.sign(c[1]), q[0]) / (Math.PI * 2); // 0 in front, 0.25 outside
        if (a < -0.25) a += 1;
        // his right sleeve in the first half of the picture, his left in the second
        out[i * 2] = (c[1] > 0 ? 0.5 : 0) + 0.01 + (a + 0.25) * 0.48;
        out[i * 2 + 1] = low - d;
        sleeve[i] = 1;
      }
      continue;
    }
    // front and back are flat panels on the pattern: metres across and up, read straight off it
    let d3 = 0;
    let d2 = 0;
    const mine = new Set(g);
    for (let t = 0; t < split.idx.length; t += 3) {
      const [i, j] = [split.idx[t], split.idx[t + 1]];
      if (!mine.has(i)) continue;
      d3 += len(sub(p[i], p[j]));
      d2 += Math.hypot(split.uv[i * 2] - split.uv[j * 2], split.uv[i * 2 + 1] - split.uv[j * 2 + 1]);
    }
    const back = c[0] < 0.01;
    const middle = g.filter((i) => Math.abs(p[i][1]) < 0.02);
    const u0 = middle.reduce((q, i) => q + split.uv[i * 2] / middle.length, 0);
    const way = Math.sign(g.reduce((q, i) => q + (split.uv[i * 2] - u0) * p[i][1], 0)); // the picture's right is his left, or not
    const hemV = Math.min(...middle.map((i) => split.uv[i * 2 + 1]));
    const topV = Math.max(...g.map((i) => split.uv[i * 2 + 1]));
    for (const i of g) {
      const across = ((split.uv[i * 2] - u0) * way * d3) / d2 / 1.08; // his left is positive; the shirt is 1.08 m round
      out[i * 2] = back ? 0.5 - across : across;
      out[i * 2 + 1] = ((split.uv[i * 2 + 1] - hemV) / (topV - hemV)) * 0.48;
    }
  }
  return { spots: out, sleeve, pieces: [...groups.values()].map((g) => g.length) };
}
const pattern = patternSpots(shirt.split);
say(`shirt pieces ${pattern.pieces}`);

// ------------------------------------------------------------------------------------------------ the arms, hands and knees that show
const shinCut = (p, l) => dot(sub(p, fit.bindAt(J.kneeL + l.o)), l.shin);
const thighCut = (p, l) => dot(sub(p, fit.bindAt(J.hipL + l.o)), l.thigh);
const cuffAt = { l: 0, r: 0 };
for (const c of cuffs) {
  const m = mean(c);
  const s = m[1] > 0 ? 'l' : 'r';
  cuffAt[s] = dot(sub(m, fit.bindAt(J.shoulderL + fit.limbs[s].o)), fit.limbs[s].up);
}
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
  return false;
};
const uvOut = [];
const uvKey = new Map();
const onOurs = (f, r) => ({ v: f.v, t: f.t.map((t) => {
  const k = `${t}/${r.to[2]}`;
  if (!uvKey.has(k)) { uvKey.set(k, uvOut.length / 2); uvOut.push(...onSheet(r, base.uv[t * 2], base.uv[t * 2 + 1])); }
  return uvKey.get(k);
}) });
const limb = { src: [], uv: [], idx: [] };
for (const [faces, target] of [[pieces.hands.map((f) => onOurs(f, REGIONS.hands)), person.detail.hands], [pieces.trunk.filter((f) => f.v.some(shows)).map((f) => onOurs(f, REGIONS.limbs)), person.detail.limbs]]) {
  let part = splitByUv(uvOut, faces);
  if (part.idx.length > target * 3) part = await lighten(part, bodyPos, bodyNrm, target, { uvWeight: 0.4, nrmWeight: 0.5, edges: true });
  const b = limb.src.length;
  limb.src.push(...part.src);
  limb.uv.push(...part.uv);
  for (const v of part.idx) limb.idx.push(v + b);
}
const gather = (a, s, n = 3) => { const o = new Float64Array(s.length * n); s.forEach((v, i) => { for (let k = 0; k < n; k++) o[i * n + k] = a[v * n + k]; }); return o; };
limb.pos = gather(bodyPos, limb.src);
limb.nrm = gather(bodyNrm, limb.src);
// cut edges draw in where they go under the cloth, so they can never come through it
const handish = new Float64Array(limb.src.length);
const downArm = new Float64Array(limb.src.length).fill(-1);
const pastCuff = new Float64Array(limb.src.length);
for (let i = 0; i < limb.src.length; i++) {
  const p = at(limb.pos, i);
  const s = fit.sharesOf([limb.src[i], limb.src[i], limb.src[i]], [1, 0, 0]);
  const side = p[1] > 0 ? 'l' : 'r';
  const l = fit.limbs[side];
  if (s.al + s.ar > 0.5) {
    const S = fit.bindAt(J.shoulderL + l.o);
    const d = dot(sub(p, S), l.up) - cuffAt[side];
    const E = fit.bindAt(J.elbowL + l.o);
    const W = fit.bindAt(J.wristL + l.o);
    const u = dot(sub(p, E), l.fore) / len(sub(W, E));
    downArm[i] = Math.max(0, u);
    handish[i] = smooth(0.93, 0.96, u);
    pastCuff[i] = u > 0 ? 1 : d;
    if (d < 0) put(limb.pos, i, mad(p, sub(p, mad(S, l.up, d + cuffAt[side])), -0.2 * smooth(-0.005, -0.05, d)));
    continue;
  }
  const t = thighCut(p, l);
  put(limb.pos, i, mad(p, sub(p, mad(fit.bindAt(J.hipL + l.o), l.thigh, t)), -0.26 * smooth(0.318, 0.262, t)));
  const q = shinCut(p, l);
  if (q > 0.06) put(limb.pos, i, mad(p, sub(p, mad(fit.bindAt(J.kneeL + l.o), l.shin, q)), -0.14 * smooth(0.078, 0.105, q)));
}
limb.rows = limb.src.map((v) => bodyRows[v]);
limb.open = openness(scene, limb.pos, limb.nrm, { rays: 64, reach: 0.12, lift: 0.0012 });
// the goalkeeper: the same arms, thicker: a long sleeve down to the wrist, then gloves
limb.worn = limb.pos.map((v, i) => {
  const k = Math.floor(i / 3);
  if (downArm[k] < 0) return v;
  const fold = 0.0022 * Math.sin(downArm[k] * 46 + 3 * noise(limb.pos[k * 3] * 30, limb.pos[k * 3 + 1] * 30, 2));
  const cuff = 0.005 * smooth(0.82, 0.86, downArm[k]) * (1 - handish[k]);
  // it comes out from inside the short sleeve, so it starts thin
  const out1 = smooth(-0.015, 0.05, pastCuff[k]);
  return v + limb.nrm[i] * ((0.0015 + (0.006 + fold) * out1) * (1 - handish[k]) + 0.0055 * handish[k] - cuff);
});

// ------------------------------------------------------------------------------------------------ one list of points, four distances
const all = { pos: [], worn: [], nrm: [], uv: [], spot: [], part: [], wornPart: [], open: [], rows: [] };
const lists = [{ limb: [], kit: [] }, [], [], []];
const pieceOf = []; // what each drawn piece is, so the far versions can treat them differently
const addPiece = (kind, n, get, idx) => {
  const b = all.pos.length / 3;
  for (let i = 0; i < n; i++) {
    const g = get(i);
    all.pos.push(...g.pos);
    all.worn.push(...(g.worn ?? g.pos));
    all.nrm.push(...g.nrm);
    all.uv.push(...g.uv);
    all.spot.push(...(g.spot ?? [0.5, 0]));
    all.part.push(PART[g.part]);
    all.wornPart.push(PART[g.wornPart ?? g.part]);
    all.open.push(g.open);
    all.rows.push(g.row);
  }
  pieceOf.push({ kind, from: b, to: b + n, idx: idx.map((v) => v + b) });
};
const limbParts = [limb.idx.filter((_, k) => downArm[limb.idx[k - (k % 3)]] >= 0), limb.idx.filter((_, k) => downArm[limb.idx[k - (k % 3)]] < 0)]; // arms and hands, then knees
addPiece('limb', limb.src.length, (i) => ({
  pos: at(limb.pos, i), worn: at(limb.worn, i), nrm: at(limb.nrm, i), uv: [limb.uv[i * 2], limb.uv[i * 2 + 1]], part: 'limb',
  wornPart: downArm[i] < 0 ? 'limb' : 'arm', spot: [Math.max(0, Math.min(1.9, downArm[i])) / 2, 0] /* how far down the forearm, halved */, open: limb.open[i], row: limb.rows[i],
}), limbParts[0]);
pieceOf.push({ kind: 'knee', from: 0, to: limb.src.length, idx: limbParts[1] });
for (const p of kitParts) addPiece(p.kind, p.split.src.length, (i) => {
  const v = p.split.src[i];
  const s = p.kind === 'shirt' && pattern.sleeve[i];
  return { pos: at(p.pos, v), nrm: at(p.nrm, v), uv: [p.split.uv[i * 2], p.split.uv[i * 2 + 1]], part: p.kind === 'stud' ? 'boot' : s ? 'sleeve' : p.kind, spot: p.kind === 'shirt' ? [pattern.spots[i * 2], pattern.spots[i * 2 + 1]] : undefined, open: p.open[v], row: p.rows[v] };
}, p.split.idx);

// how many triangles each piece keeps, by distance: a medium close view, the match camera, far away
const KEEP = { limb: [1250, 440, 150], knee: [420, 170, 72], shirt: [1500, 560, 170], shorts: [800, 300, 110], lining: [40, 40, 0], sock: [260, 130, 48], boot: [330, 130, 46], stud: [0, 0, 0] };
for (const piece of pieceOf) {
  lists[0][piece.kind === 'limb' || piece.kind === 'knee' ? 'limb' : 'kit'].push(...piece.idx);
  let idx = piece.idx;
  const rimOf = () => { const c = new Map(); for (let t = 0; t < piece.idx.length; t += 3) for (let k = 0; k < 3; k++) { const [a, b] = [piece.idx[t + k], piece.idx[t + (k + 1) % 3]]; const e = a < b ? `${a},${b}` : `${b},${a}`; c.set(e, (c.get(e) ?? 0) + 1); } return new Set([...c].filter(([, n]) => n === 1).flatMap(([e]) => e.split(',').map(Number))); };
  const rim = rimOf();
  for (const [k, target] of KEEP[piece.kind].entries()) {
    if (!target) idx = [];
    else if (idx.length > target * 3) idx = await fewer(idx, all.pos, all.nrm, all.uv, target, { lock: k === 0 && piece.kind === 'shirt' ? (i) => rim.has(i) && i % 2 === 0 : undefined, uvWeight: k ? 0.12 : 0.35, nrmWeight: k ? 0.15 : 0.3, error: k ? 0.4 : 0.1, flags: k ? ['Permissive'] : [], keepApart: piece.kind === 'shirt' ? all.part : null });
    lists[k + 1].push(...idx);
  }
}
const { map, from } = useOrder([lists[3], lists[2], lists[1], lists[0].limb, lists[0].kit], all.part.length);
const order = (a, n) => { const o = new Float64Array(from.length * n); from.forEach((v, i) => { for (let k = 0; k < n; k++) o[i * n + k] = a[v * n + k]; }); return o; };
const { si, sw } = topFour(all.rows);
const toBytes = (w) => { // shares as bytes that add up to 255 exactly
  const o = new Uint8Array(w.length);
  for (let i = 0; i < w.length; i += 4) { let t = 0; for (let k = 0; k < 4; k++) t += o[i + k] = Math.round(w[i + k] * 255); o[i] += 255 - t; }
  return o;
};
const uses = (l) => new Set(l).size;
const meta = {
  height: person.height, build: person.build, bind: Array.from(fit.bind.local), numberSpots: spots,
  collar: collar.points.map((p) => p.map((v) => +v.toFixed(4))), near: uses([...lists[1]]),
};
// MakeHuman's own joint markers, carried over like flesh: the tests check where they land against our skeleton
const marks = [];
const noLimb = { al: 0, ar: 0, ll: 0, lr: 0, cl: 0, cr: 0 };
for (const [side, o] of [['l', 0], ['r', J.hipR - J.hipL]])
  for (const [mark, j, l] of [['upper-leg', J.hipL, 'l'], ['knee', J.kneeL, 'l'], ['ankle', J.ankleL, 'l'], ['shoulder', J.shoulderL, 'a'], ['elbow', J.elbowL, 'a'], ['hand', J.wristL, 'a']]) {
    const sh = { ...noLimb, [l + side]: 1 };
    const p = fit.place(fit.jc[`${side}-${mark}`], sh);
    marks.push({ joint: j + o, at: p, w: topFour([fit.weigh(p, sh)]) });
  }
meta.marks = marks.map((m) => ({ joint: m.joint, at: m.at.map((v) => +v.toFixed(5)), bones: [...m.w.si], shares: [...m.w.sw].map((v) => +v.toFixed(5)) }));
const STEP = 1 / 16384; // a sixteenth of a millimetre
const bytes = await writePack(join(OUT, 'body.bin'), meta, {
  pos: whole('i16', order(all.pos, 3), 3, STEP),
  worn: whole('i16', order(all.worn.map((v, i) => v - all.pos[i]), 3), 3, STEP),
  nrm: whole('i8', order(all.nrm, 3), 3, 1 / 127),
  uv: whole('u16', order(all.uv, 2).map((v) => clamp(v, 0, 1)), 2, 1 / 65535),
  spot: whole('i16', order(all.spot, 2), 2, 1 / 16384),
  part: whole('u8', order(all.part, 1), 1),
  wornPart: whole('u8', order(all.wornPart, 1), 1),
  open: whole('u8', order(all.open, 1).map((v) => clamp(v, 0, 1)), 1, 1 / 255),
  bones: whole('u8', order(si, 4), 4),
  shares: whole('u8', order(toBytes(sw), 4), 4),
  limb0: index(lists[0].limb.map((v) => map[v])),
  kit0: index(lists[0].kit.map((v) => map[v])),
  level1: index(lists[1].map((v) => map[v])),
  level2: index(lists[2].map((v) => map[v])),
  level3: index(lists[3].map((v) => map[v])),
});
await sharp(heightToNormal(poreTile(256, 3), 256, 256, 0.45), { raw: { width: 256, height: 256, channels: 3 } }).webp({ lossless: true, effort: 6 }).toFile(join(OUT, 'pores.webp'));
await sharp(heightToNormal(clothTile(256), 256, 256, 0.8), { raw: { width: 256, height: 256, channels: 3 } }).webp({ lossless: true, effort: 6 }).toFile(join(OUT, 'knit.webp'));
say(`body.bin ${(bytes / 1024).toFixed(0)} kB, ${from.length} points; triangles: close ${(lists[0].limb.length + lists[0].kit.length) / 3}, then ${[1, 2, 3].map((k) => `${lists[k].length / 3} (${uses(lists[k])} points)`).join(', ')}`);
for (const f of ['kit-form.webp', 'kit-zones.webp', 'pores.webp', 'knit.webp']) say(`${f}: ${(statSync(join(OUT, f)).size / 1024).toFixed(0)} kB`);
