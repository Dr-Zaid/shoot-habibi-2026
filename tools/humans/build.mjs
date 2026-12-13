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
import { curlFingers, makeFit, topFour } from './lib/fit.mjs';
import { openness, splitByUv, triangles, TriTree } from './lib/mesh.mjs';
import { buildBoots, buildShirt, buildShorts, buildSocks, weighCloth } from './lib/kit.mjs';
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
const fit = makeFit(M, R, skel, mh, centres, mhWeights, { top, ground, chin, headCentre: (top + chin) / 2, soleHeight: 0.02, footLength: 1 });

const skinIdx = triangles(bodyFaces);
const bodyPos = new Float64Array(src.length);
const bodyRows = [];
for (let i = 0; i < src.length / 3; i++) {
  const sh = fit.sharesOf([i, i, i], [1, 0, 0]);
  const p = fit.place(at(src, i), sh);
  put(bodyPos, i, p);
  bodyRows.push(isBody[i] ? fit.weigh(p, sh) : null);
}
const bodyNrm = normals(bodyPos, skinIdx);
const body = new TriTree(bodyPos, skinIdx);
body.smoothNormal = (h) => norm([0, 1, 2].map((a) => [0, 1, 2].reduce((q, k) => q + h.b[k] * bodyNrm[skinIdx[h.t * 3 + k] * 3 + a], 0)));
const headCentre = fit.restAt(J.head);
say(`body shaped: ${isBody.reduce((a, b) => a + b, 0)} vertices, scale ${fit.scale.toFixed(4)}`);

// ------------------------------------------------------------------------------------------------ the kit
const ctx = { fit, J, skel, mh, packs, skinIdx, srcTree: new TriTree(src, skinIdx), bindTree: body, body, neckZ: fit.restAt(J.neck)[2], opts: { shirtHem: 0.875, sleeveLonger: 0.32, shortsHem: 0.66, studs: 0.013 } };
const shorts = buildShorts(ctx);
const shirt = buildShirt(ctx, shorts);
const socks = buildSocks(ctx);
const boots = buildBoots(ctx);
say(`kit draped: shirt ${shirt.faces.length * 2}, shorts ${shorts.faces.length * 2} triangles`);
const only = (side) => ({ al: 0, ar: 0, ll: side === 'l' ? 1 : 0, lr: side === 'r' ? 1 : 0, cl: 0, cr: 0 });
const weighAll = (m, shares, o) => Array.from({ length: m.pos.length / 3 }, (_, i) => fit.weigh(at(m.pos, i), shares, o));
shirt.rows = weighCloth(ctx, shirt, 8);
shorts.rows = weighCloth(ctx, shorts, 8);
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
const SHORTS = [0.005, 0.8, 0.31, 0.59];
const BOOT = [0.005, 0.295, 0.01, 0.3];
const SOCK = { l: [0.31, 0.64, 0.01, 0.3], r: [0.65, 0.98, 0.01, 0.3] };
shirt.uv2 = place(shirt.uv, SHIRT);
shirt.fine.uv2 = place(shirt.fine.uv, SHIRT);
shorts.uv2 = place(shorts.uv, SHORTS);
shorts.fine.uv2 = place(shorts.fine.uv, SHORTS);
for (const s of socks) s.uv2 = place(s.uv, SOCK[s.side]);
for (const b of boots) b.uv2 = b.kind === 'boot' ? place(b.uv, BOOT) : new Float64Array([0.9, 0.45]);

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
const kitParts = [shirt, shorts, ...socks, ...boots];
const merged = { pos: [], idx: [] };
const addSolid = (pos, idx) => {
  const b = merged.pos.length / 3;
  for (const v of pos) merged.pos.push(v);
  for (const v of idx) merged.idx.push(v + b);
};
addSolid(bodyPos, skinIdx);
for (const p of kitParts) addSolid(p.pos, triangles(p.faces));
const scene = new TriTree(Float64Array.from(merged.pos), merged.idx);
for (const p of kitParts) {
  p.idx = triangles(p.faces);
  p.nrm = normals(p.pos, p.idx);
  p.open = openness(scene, p.pos, p.nrm, { rays: 40, reach: 0.2, lift: 0.003 });
}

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
  for (const [g, id] of [[shirt, 1], [shorts, 2]]) {
    const idx = [];
    const uv = [];
    const vert = [];
    const split = splitByUv(g.uv2, g.faces);
    const fineSplit = splitByUv(g.fine.uv2, g.fine.faces);
    const pick = (a, s, n = 3) => { const o = new Float64Array(s.length * n); s.forEach((v, i) => { for (let k = 0; k < n; k++) o[i * n + k] = a[v * n + k]; }); return o; };
    const fineN = normals(g.fine.pos, triangles(g.fine.faces));
    const fn = pick(fineN, fineSplit.src);
    const fp = pick(g.fine.pos, fineSplit.src);
    const cn = pick(g.nrm, split.src);
    const cp = pick(g.pos, split.src);
    const co = pick(g.open, split.src, 1);
    void idx; void uv; void vert;
    // each coarse triangle's own frame on the picture
    const frames = [];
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
    raster(fineSplit.uv, fineSplit.idx, KIT, KIT, (i, t, b) => { mixAt(fn, 3, fineSplit.idx, t, b, buf); fineN2.set(buf, i * 3); mixAt(fp, 3, fineSplit.idx, t, b, buf); fineP2.set(buf, i * 3); });
    raster(split.uv, split.idx, KIT, KIT, (i, t, b) => {
      owner[i] = id;
      const n = norm(mixAt(cn, 3, split.idx, t, b, []));
      const f = norm([fineN2[i * 3], fineN2[i * 3 + 1], fineN2[i * 3 + 2]]);
      const T = norm(mad(frames[t][0], n, -dot(frames[t][0], n)));
      const B = norm(mad(frames[t][1], n, -dot(frames[t][1], n)));
      const z = Math.max(0.3, dot(f, n));
      slopeX[i] = dot(f, T) / z;
      slopeY[i] = dot(f, B) / z;
      const p = [fineP2[i * 3], fineP2[i * 3 + 1], fineP2[i * 3 + 2]];
      let sh = 0.35 + 0.65 * mixAt(co, 1, split.idx, t, b, [])[0];
      let trim = 0;
      let tone = 0;
      if (id === 1) {
        const dc = loopDist(p, collar);
        const du = Math.min(...cuffs.map((l) => loopDist(p, l)));
        const dh = loopDist(p, hem);
        trim = Math.max(smooth(0.0185, 0.0175, dc), smooth(0.0165, 0.0155, du));
        // sewn edges: a ridge, then the stitch line
        for (const [d, e] of [[dc, 0.018], [du, 0.016], [dh, 0.017]]) {
          height[i] += 0.5 * smooth(e + 0.0012, e - 0.0012, d);
          sh *= 1 - 0.28 * smooth(0.0014, 0.0, Math.abs(d - e));
        }
        // a quiet pattern of its own: slanting bands a shade darker, fading out downwards
        const s = (p[2] * 0.86 + Math.abs(p[1]) * 0.5) / 0.062;
        const w = Math.abs(s - Math.floor(s) - 0.5);
        tone = smooth(0.055, 0.03, w) * smooth(0.95, 1.3, p[2]);
      } else {
        const dl = Math.min(...legHems.map((l) => loopDist(p, l)));
        height[i] += 0.5 * smooth(0.019, 0.017, dl);
        sh *= 1 - 0.25 * smooth(0.0014, 0, Math.abs(dl - 0.018));
        const l = fit.limbs[p[1] >= 0 ? 'l' : 'r'];
        const H = fit.bindAt(J.hipL + l.o);
        const r = sub(p, mad(H, l.thigh, dot(sub(p, H), l.thigh)));
        const out = Math.atan2(r[0] + 0.005, Math.abs(p[1]) >= Math.abs(H[1]) - 0.01 ? Math.abs(r[1]) : -Math.abs(r[1]));
        trim = smooth(0.021, 0.0195, Math.abs(out) * 0.085) * (Math.abs(out) < 1 ? 1 : 0);
      }
      shade[i] = sh;
      zones[i * 3] = Math.round(trim * 255);
      zones[i * 3 + 1] = Math.round(tone * 255);
    });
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
      zones[i * 3] = Math.round(255 * Math.max(smooth(0.088, 0.092, d) * smooth(0.112, 0.108, d), smooth(0.13, 0.134, d) * smooth(0.154, 0.15, d)));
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
  const tree = new TriTree(shirt.pos, shirt.idx);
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
const lining = faceBoxes[6];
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
    return thighCut(p, l) > 0.25 && shinCut(p, l) < 0.12;
  }
  return p[2] > collarLow - 0.05 && Math.hypot(p[0] + 0.01, p[1]) < 0.15;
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
const lipX = Math.max(...lining.flatMap((f) => f.v.map((v) => bodyPos[v * 3])));
const mouthZ = lining.flatMap((f) => f.v).filter((v) => bodyPos[v * 3] > lipX - 0.004).reduce((q, v, _, l) => q + bodyPos[v * 3 + 2] / l.length, 0);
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
const skin = splitByUv(uvOut, keptFaces);
const gather = (a, s, n = 3) => { const o = new Float64Array(s.length * n); s.forEach((v, i) => { for (let k = 0; k < n; k++) o[i * n + k] = a[v * n + k]; }); return o; };
skin.pos = gather(bodyPos, skin.src);
skin.nrm = gather(bodyNrm, skin.src);
// the thigh narrows where it goes up into the shorts, so its cut edge can never come through the cloth
for (let i = 0; i < skin.src.length; i++) {
  const p = at(skin.pos, i);
  if (p[2] > 0.9 || Math.abs(p[1]) > 0.3) continue;
  const l = fit.limbs[p[1] > 0 ? 'l' : 'r'];
  const t = thighCut(p, l);
  const axis = mad(fit.bindAt(J.hipL + l.o), l.thigh, t);
  put(skin.pos, i, mad(p, sub(p, axis), -0.24 * smooth(0.3, 0.25, t)));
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
  const c = mad(eyeC[s], [1, 0, 0], person.eyes.forward);
  // the gaze turns in a touch, as eyes looking at something near do
  const fwd = norm([1, s === 'l' ? -0.035 : 0.035, -0.01]);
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
await sharp(eyePicture(512, { span: SPAN, irisAngle: 0.455, pupil: 0.4, iris: person.eyes.iris, irisLight: person.eyes.irisLight }), { raw: { width: 512, height: 512, channels: 3 } }).webp({ quality: 90, effort: 6 }).toFile(join(OUT, `${name}-eye.webp`));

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
    skin.col.push(clamp(0.16 + 0.95 * open[i], 0, 1) * (1 - 0.88 * covered), 0.5 + 0.5 * oil * (1 - covered), thin);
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
    const inside = insideHairline(p) + (n2 - 0.5) * 0.007;
    const top2 = topness(p);
    // faded at the sides and nape: almost skin at the edge, dark where the long hair starts
    const fade = smooth(-0.004, 0.062, inside) * 0.86 + 0.08 * smooth(-0.002, 0.012, inside);
    const cover = Math.max(fade, smooth(0.0, 0.012, inside) * top2 * 0.95) * (1 - ear);
    const strand = 0.72 + 0.5 * n1;
    const k = clamp(cover * strand * 1.12, 0, 0.97);
    for (let q = 0; q < 3; q++) c[q] = c[q] * (1 - k) + hairRGB[q] * k;
    // shaved beard: cooler and darker where it grows, in fine dots
    const lip = person.skin.beard ? smooth(0.0, 0.1, (c[0] - c[1]) / 255 - 0.2) * smooth(0.03, 0.024, Math.abs(p[1])) * smooth(0.02, 0.014, Math.abs(p[2] + 0.071)) : 1;
    const line = [[0, -0.051], [0.28, -0.053], [0.45, -0.072], [0.65, -0.068], [0.9, -0.052], [1.15, -0.03], [1.3, -0.008], [1.5, 0.0], [3.2, 0.0]];
    let bz = 0;
    for (let q = 1; q < line.length; q++) if (th >= line[q - 1][0] && th <= line[q][0]) bz = line[q - 1][1] + ((th - line[q - 1][0]) / (line[q][0] - line[q - 1][0])) * (line[q][1] - line[q - 1][1]);
    const beard = person.skin.beard * smooth(0.004, -0.012, p[2] - bz + (n2 - 0.5) * 0.012) * smooth(-0.142, -0.118, p[2]) * smooth(1.62, 1.42, th) * (1 - lip) * (1 - ear);
    const dots = 0.5 + 0.95 * smooth(0.5, 0.78, n1);
    const bk = clamp(beard * dots, 0, 0.8);
    c[0] *= 1 - 0.62 * bk;
    c[1] *= 1 - 0.58 * bk;
    c[2] *= 1 - 0.5 * bk;
    // blood near the surface: nose, cheeks, ears
    const flush = 0.05 * smooth(0.1, 0.125, p[0]) * smooth(0.03, 0.0, Math.abs(p[2] + 0.035)) + 0.035 * smooth(0.02, 0.0, Math.abs(Math.abs(p[1]) - 0.045) - 0.008) * smooth(0.025, 0.0, Math.abs(p[2] + 0.03)) * smooth(0.03, 0.06, p[0]) + 0.05 * ear;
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
    f[(y * S + x) * 3 + q] = [150, 92, 78][q];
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
const PART = { shirt: [1, 0, 0], shorts: [0, 1, 0], sock: [0, 0, 1], boot: [0, 0, 0], stud: [0, 0, 0] };
for (const p of kitParts) {
  // the part of the shorts that is always under the shirt goes
  const faces = p.kind === 'shorts' ? p.faces.filter((f) => f.v.some((v) => p.pos[v * 3 + 2] < 0.965)) : p.faces;
  const sp = splitByUv(p.uv2, faces);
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
