/**
 * Builds every head, haircut, beard and skin: node tools/humans/build-heads.mjs <makehuman data folder> <asset packs folder> [--fast]
 *
 * In:  MakeHuman's CC0 data and asset packs (tools/humans/sources.json), people/cast.json (the invented people) and body.bin (the
 *      shirt's collar: run build-body.mjs first).
 * Out: public/assets/humans/heads.bin and skin-*.webp, masks.webp, strands.webp, eye.webp, hairtile.webp.
 *
 * All heads share MakeHuman's points and picture, so the file holds one list of triangles for each distance, one set of beard and
 * hairline pictures and one set of haircuts, and for each person only where his points are. The game puts them together.
 * --fast leaves the skin pictures alone. Same inputs, same files.
 */
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';
import { fewer, openness, splitByUv, TriTree, triangles, useOrder } from './lib/mesh.mjs';
import { fitPiece, toSim } from './lib/source.mjs';
import { shapeNeck, topFour } from './lib/fit.mjs';
import { BEARDS, CUTS, drawStrands, earness, growHair, insideHairline, LINES, topness } from './lib/hair.mjs';
import { eyePicture, hairTile, mixAt, noise, raster } from './lib/paint.mjs';
import { index, whole, writePack } from './lib/pack.mjs';
import { MOUTH, onSheet, OUT, reference, REGIONS, RIM, ROOT, SKIN } from './lib/person.mjs';
import { add, at, clamp, cross, dot, len, mad, mix, mul, norm, normals, put, smooth, sub } from './lib/vec.mjs';
import { loadTs } from './lib/ts.mjs';

const [data, packs, ...flags] = process.argv.slice(2);
if (!data || !packs) {
  console.error('usage: node tools/humans/build-heads.mjs <makehuman data folder> <asset packs folder> [--fast]');
  process.exit(2);
}
const started = performance.now();
const say = (...a) => console.log(`${((performance.now() - started) / 1000).toFixed(1).padStart(6)} s `, ...a);
const ref = await reference(data);
const { person, base, build, headCentre, faces, skinIdx, fit, bodyPos, bodyRows } = ref;
const cast = JSON.parse(readFileSync(join(ROOT, 'tools/humans/people/cast.json'), 'utf8')).heads;
const { Pack } = await loadTs('src/render/human/pack.ts');
await MeshoptDecoder.ready;
const bodyFile = new Pack(new Uint8Array(readFileSync(join(OUT, 'body.bin'))), MeshoptDecoder);
const collar = bodyFile.meta.collar;
const collarLow = Math.min(...collar.map((p) => p[2]));
const none = { al: 0, ar: 0, ll: 0, lr: 0, cl: 0, cr: 0 };

// ------------------------------------------------------------------------------------------------ the points every head has
/** How far a point near the neck is below the collar's edge, on its own side of the neck. */
const belowCollar = (p) => {
  const a = Math.atan2(p[1], p[0] + 0.012);
  let best = 9;
  let z = 0;
  for (const c of collar) {
    const e = Math.atan2(c[1], c[0] + 0.012) - a;
    const d = Math.abs(Math.atan2(Math.sin(e), Math.cos(e)));
    if (d < best) { best = d; z = c[2]; }
  }
  return z - p[2];
};
const neckShows = (v) => {
  const p = at(bodyPos, v);
  const s = fit.sharesOf([v, v, v], [1, 0, 0]);
  if (s.al + s.ar > 0.5 || s.ll + s.lr > 0.5) return false;
  return p[2] > collarLow - 0.06 && Math.hypot(p[0] + 0.01, p[1]) < 0.15 && belowCollar(p) < 0.035;
};
const neckF = faces.trunk.filter((f) => f.v.some(neckShows));
const eyeOf = (pos, place) => {
  const out = {};
  for (const s of ['l', 'r']) {
    const vs = new Set();
    for (const f of base.faces) if (f.group === `helper-${s}-eye`) for (const v of f.v) vs.add(v);
    const lo = [9, 9, 9];
    const hi = [-9, -9, -9];
    for (const v of vs) { const p = place(v); for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], p[a]); hi[a] = Math.max(hi[a], p[a]); } }
    out[s] = { c: mul(add(lo, hi), 0.5), r: (hi[1] - lo[1] + hi[2] - lo[2]) / 4 };
  }
  return out;
};
const refEyes = eyeOf(bodyPos, (v) => fit.place(at(ref.src, v), none));
// the rim of the eye sockets: only what can be seen between the lids
const rimF = faces.sockets.filter((f) => f.v.every((v) => { const p = at(bodyPos, v); const e = refEyes[p[1] > 0 ? 'l' : 'r']; return p[0] > e.c[0] + e.r * 0.45; }));
const uvs = [];
const uvKey = new Map();
const flat = ([x, y]) => [x / SKIN.w, 1 - y / SKIN.h];
const ours = (f, name) => ({ v: f.v, t: f.t.map((t) => {
  const k = name === 'rim' ? 'rim' : `${t}/${name}`;
  if (!uvKey.has(k)) { uvKey.set(k, uvs.length / 2); uvs.push(...(name === 'rim' ? flat(RIM) : onSheet(REGIONS[name], base.uv[t * 2], base.uv[t * 2 + 1]))); }
  return uvKey.get(k);
}) });
const split = splitByUv(uvs, [...faces.head.map((f) => ours(f, 'head')), ...rimF.map((f) => ours(f, 'rim')), ...neckF.map((f) => ours(f, 'limbs'))]);
const N0 = split.src.length;
const onHead = new Uint8Array(N0); // 1 where the head's own picture is
{ const h = new Set(faces.head.flatMap((f) => f.v)); const u1 = REGIONS.head.to[1] / SKIN.w + 0.001; split.src.forEach((v, i) => { onHead[i] = h.has(v) && split.uv[i * 2] < u1 ? 1 : 0; }); }
const ACROSS = 8; // the dark patch behind the lips, two rows of points
const mouthUv = flat(MOUTH);
for (let i = 0; i <= ACROSS; i++) for (let k = 0; k < 2; k++) split.uv.push(...mouthUv);
const mouthIdx = [];
for (let i = 0; i < ACROSS; i++) { const q = N0 + i * 2; mouthIdx.push(q, q + 2, q + 3, q, q + 3, q + 1); }
const N = N0 + (ACROSS + 1) * 2;
const lipV = [...new Set(faces.mouth.flatMap((f) => f.v))];

/** Somebody's points in our space, with the neck of the one body everybody has. */
function headPoints(who) {
  const me = who ? build({ ...person, families: who.families, details: { ...Object.fromEntries(Object.entries(person.details).filter(([k]) => /^(neck|armslegs|torso|pelvis|stomach)/.test(k))), 'expression/units/caucasian/eye-left-slit': who.lids ?? 0.16, 'expression/units/caucasian/eye-right-slit': (who.lids ?? 0.16) + 0.03, 'expression/units/caucasian/mouth-corner-puller': who.lids === 0 ? 0 : 0.1, ...who.details }, head: who.head ?? person.head }) : ref;
  const put1 = (v) => shapeNeck(me.fit.place(at(me.src, v), me.fit.sharesOf([v, v, v], [1, 0, 0])), headCentre);
  const pos = new Float64Array(N * 3);
  for (let i = 0; i < N0; i++) {
    const v = split.src[i];
    const was = at(bodyPos, v);
    let p = who ? put1(v) : was;
    const up = -belowCollar(was); // above the collar
    if (who) p = mix(was, p, Math.abs(was[1]) < 0.18 ? smooth(0.0, 0.05, up) : 0);
    // the neck narrows where it goes down into the collar, so raised shoulders never push it through the shirt
    p = mad(p, sub(p, [-0.012, 0, p[2]]), -0.2 * smooth(0.004, 0.035, -up));
    put(pos, i, p);
  }
  const lipAt = lipV.map((v) => (who ? put1(v) : at(bodyPos, v)));
  const lipX = Math.max(...lipAt.map((p) => p[0]));
  const front = lipAt.filter((p) => p[0] > lipX - 0.004);
  const mz = front.reduce((q, p) => q + p[2] / front.length, 0);
  for (let i = 0; i <= ACROSS; i++) {
    // deep enough below that an open mouth (a shout, a grimace) shows dark, never the grass behind
    const y = ((i / ACROSS) * 2 - 1) * 0.031;
    [-0.04, 0.016].forEach((z, k) => put(pos, N0 + i * 2 + k, [lipX - 0.0095 - 22 * y * y - (k ? 0 : 0.008), y, mz + z]));
  }
  const eyes = eyeOf(null, (v) => me.fit.place(at(me.src, v), none));
  return { me, pos, eyes };
}
const weld = new Int32Array(N); // points in the same place share a normal
{ const first = new Map(); for (let i = 0; i < N0; i++) { const v = split.src[i]; if (!first.has(v)) first.set(v, i); weld[i] = first.get(v); } for (let i = N0; i < N; i++) weld[i] = i; }
const skinNormals = (pos) => { const n = normals(pos, split.idx, weld); for (let i = N0; i < N; i++) put(n, i, [1, 0, 0]); return n; };

const R0 = headPoints(null);
const nrm0 = skinNormals(R0.pos);
const q0 = Array.from({ length: N }, (_, i) => sub(at(R0.pos, i), headCentre));

// ------------------------------------------------------------------------------------------------ the far versions of a head
// lids, lips and nose hold their shape at a medium distance; from the match camera a head is a dozen pixels
const careful = (i) => { const q = q0[i]; return q[0] > 0.05 && ((Math.abs(Math.abs(q[1]) - 0.031) < 0.02 && Math.abs(q[2] - 0.004) < 0.011) || (Math.abs(q[1]) < 0.026 && Math.abs(q[2] + 0.07) < 0.012)); };
const level = [[...split.idx, ...mouthIdx]];
{
  const uv = split.uv.map((v) => v);
  let idx = await fewer(split.idx, R0.pos, nrm0, uv, 1900, { lock: (i) => careful(i) && i % 2 === 0, uvWeight: 0.3, nrmWeight: 0.35, error: 0.2 });
  level.push([...idx, ...mouthIdx]);
  idx = await fewer(idx, R0.pos, nrm0, uv, 560, { uvWeight: 0.15, nrmWeight: 0.25, error: 0.4, flags: ['Permissive'] });
  level.push([...idx, mouthIdx[0], mouthIdx[mouthIdx.length - 5], mouthIdx[mouthIdx.length - 4], mouthIdx[0], mouthIdx[mouthIdx.length - 4], mouthIdx[0] + 1]);
  idx = await fewer(idx, R0.pos, nrm0, uv, 210, { uvWeight: 0.08, nrmWeight: 0.15, error: 1, flags: ['Permissive'] });
  level.push(idx);
}
const { map, from } = useOrder([level[3], level[2], level[1], level[0]], N);
const order = (a, n) => { const o = new Float64Array(from.length * n); from.forEach((v, i) => { for (let k = 0; k < n; k++) o[i * n + k] = a[v * n + k]; }); return o; };
say(`head: ${level.map((l) => l.length / 3)} triangles, ${level.map((l) => new Set(l).size)} points`);

const headRow = fit.weigh(headCentre, none);
const rows = Array.from({ length: N }, (_, i) => (i < N0 ? bodyRows[split.src[i]] : headRow));
const top4 = topFour(rows);
const toBytes = (w) => { const o = new Uint8Array(w.length); for (let i = 0; i < w.length; i += 4) { let t = 0; for (let k = 0; k < 4; k++) t += o[i + k] = Math.round(w[i + k] * 255); o[i] += 255 - t; } return o; };
const STEP = 1 / 32768;
const lists = {
  uv: whole('u16', order(split.uv, 2).map((v) => clamp(v, 0, 1)), 2, 1 / 65535),
  bones: whole('u8', order(top4.si, 4), 4),
  shares: whole('u8', order(toBytes(top4.sw), 4), 4),
  weld: whole('u16', from.map((v) => map[weld[v]] < 0 ? map[v] : map[weld[v]]), 1),
  level0: index(level[0].map((v) => map[v])), level1: index(level[1].map((v) => map[v])), level2: index(level[2].map((v) => map[v])), level3: index(level[3].map((v) => map[v])),
};
{
  // oilier skin shines more (forehead, nose, chin); thin skin lets light through (ears, the edge of the nose)
  const oil = new Float64Array(N);
  const thin = new Float64Array(N);
  for (let i = 0; i < N0; i++) {
    const p = q0[i];
    if (!onHead[i]) { oil[i] = 0.3; continue; }
    oil[i] = 0.5 + 0.5 * smooth(0.045, 0.01, Math.abs(p[1])) * smooth(0.06, 0.1, p[0]) - 0.4 * smooth(-0.095, -0.125, p[2]);
    const ear = smooth(0.078, 0.088, Math.abs(p[1])) * smooth(0.05, 0.04, Math.abs(p[2])) * smooth(0.03, 0.0, p[0]);
    thin[i] = clamp(Math.max(ear, 0.5 * smooth(0.108, 0.125, p[0]) * smooth(0.012, 0.0, Math.abs(p[2] + 0.034) - 0.012)), 0, 1);
  }
  lists.oil = whole('u8', order(oil, 1), 1, 1 / 255);
  lists.thin = whole('u8', order(thin, 1), 1, 1 / 255);
}
for (const [group, all] of [['cut', CUTS], ['beard', BEARDS]]) for (const [name, s] of Object.entries(all)) {
  const l = Array.from({ length: N }, (_, i) => (i < N0 && onHead[i] ? s.lift(q0[i]) * (1 - earness(q0[i])) : 0));
  if (Math.max(...l) > 0) lists[`${group}-${name}`] = whole('u8', order(l, 1), 1, 0.0002);
}

// ------------------------------------------------------------------------------------------------ the eyes: one, used for all
const SPAN = 1.75; // half angle covered by the picture
const RINGS = 14;
const ROUND = 24;
const eye = { dir: [], uv: [], idx: [] };
for (let i = 0; i <= RINGS; i++) {
  const a = SPAN * (i / RINGS) ** 1.25;
  const bulge = 1 + 0.055 * smooth(0.5, 0.0, a); // the clear dome over the iris
  for (let j = 0; j < ROUND; j++) {
    const q = (j / ROUND) * Math.PI * 2;
    eye.dir.push(Math.cos(a) * bulge, -Math.sin(a) * Math.cos(q) * bulge, Math.sin(a) * Math.sin(q) * bulge); // ahead, to his left, up
    const k = (a / SPAN) * 0.5;
    eye.uv.push(0.5 + k * Math.cos(q), 0.5 + k * Math.sin(q));
  }
}
for (let i = 0; i < RINGS; i++) for (let j = 0; j < ROUND; j++) {
  const k = (j + 1) % ROUND;
  const [p, q, t, w] = [i * ROUND + j, (i + 1) * ROUND + j, (i + 1) * ROUND + k, i * ROUND + k];
  if (i > 0) eye.idx.push(p, t, w);
  eye.idx.push(p, q, t);
}
{ const a = at(eye.dir, eye.idx[60]); const n = cross(sub(at(eye.dir, eye.idx[61]), a), sub(at(eye.dir, eye.idx[62]), a)); if (dot(n, a) < 0) for (let i = 0; i < eye.idx.length; i += 3) [eye.idx[i + 1], eye.idx[i + 2]] = [eye.idx[i + 2], eye.idx[i + 1]]; }
/** An eye with few triangles, from the same points: some of its rings, some points of each. */
const plainEye = (rings, step) => {
  const o = [];
  for (let r = 1; r < rings.length; r++) for (let j = 0; j < ROUND; j += step) {
    const k = (j + step) % ROUND;
    const [a, b] = [rings[r - 1] * ROUND, rings[r] * ROUND];
    const tri = rings[r - 1] === 0 ? [[a, b + j, b + k]] : [[a + j, b + j, b + k], [a + j, b + k, a + k]];
    for (const t of tri) { const n = cross(sub(at(eye.dir, t[1]), at(eye.dir, t[0])), sub(at(eye.dir, t[2]), at(eye.dir, t[0]))); if (dot(n, at(eye.dir, t[0])) < 0) [t[1], t[2]] = [t[2], t[1]]; o.push(...t); }
  }
  return o;
};
// out to the last ring, like the full eye: a smaller one leaves a gap in the socket that the background shows through
const eyeLevel = [eye.idx, plainEye([0, 4, 7, 10, 14], 3), plainEye([0, 7, 14], 4), plainEye([0, 9, 14], 6)];
const eo = useOrder([eyeLevel[3], eyeLevel[2], eyeLevel[1], eyeLevel[0]], eye.dir.length / 3);
const eyeOrder = (a, n) => eo.from.flatMap((v) => a.slice(v * n, v * n + n));
lists['eye-dir'] = whole('i16', eyeOrder(eye.dir, 3), 3, 1 / 16384);
lists['eye-uv'] = whole('u16', eyeOrder(eye.uv, 2), 2, 1 / 65535);
eyeLevel.forEach((l, k) => { lists[`eye-level${k}`] = index(l.map((v) => eo.map[v])); });

// ------------------------------------------------------------------------------------------------ each head
const BROWS = [...new Set(cast.map((h) => h.brow))].sort();
const FINE = { brow: (b) => [0.755, 0.995, 1 - (BROWS.indexOf(b) + 1) / 6 + 0.005, 1 - BROWS.indexOf(b) / 6 - 0.005], lash: [0.755, 0.995, 0.005, 1 / 6 - 0.005] };
const bounds = (uv) => [0, 1].flatMap((a) => { let lo = 9; let hi = -9; for (let i = a; i < uv.length; i += 2) { lo = Math.min(lo, uv[i]); hi = Math.max(hi, uv[i]); } return [lo, hi]; });
const onFace = (me, dir, box, lift) => {
  const g = fitPiece(join(packs, dir), me.mh);
  const sp = splitByUv(g.uv, g.faces);
  const b = bounds(sp.uv);
  const pos = sp.src.flatMap((v) => mad(me.fit.place(toSim(at(g.pos, v)), none), [1, 0, 0], lift));
  const uv = sp.uv.map((v, i) => (i % 2 ? box[2] + ((v - b[2]) / (b[3] - b[2])) * (box[3] - box[2]) : box[0] + ((v - b[0]) / (b[1] - b[0])) * (box[1] - box[0])));
  return { pos, uv, idx: sp.idx, from: b, raw: sp.uv };
};
const metaHeads = [];
const pieces = {}; // what the pictures need: one brow of each kind and the lashes, on the reference head
for (const b of BROWS) pieces[b] = onFace(ref, `sys/x/eyebrows/eyebrow${b}`, FINE.brow(b), 0.0006);
pieces.lash = onFace(ref, person.lashes.from, FINE.lash, 0);
for (const who of cast) {
  const h = headPoints(who);
  const n = skinNormals(h.pos);
  const eyes = ['l', 'r'].map((s) => {
    const e = h.eyes[s];
    const r = e.r * person.eyes.size;
    // the front of the eye stays where the lids expect it; the middle moves out to the middle of the lids' opening
    return { c: add(e.c, [e.r - r + person.eyes.forward, (s === 'l' ? 1 : -1) * (who.eyesApart ?? person.eyes.apart), 0]), r };
  });
  const ep = [];
  const ei = [];
  for (const e of eyes) { const b = ep.length / 3; for (let i = 0; i < eye.dir.length / 3; i++) ep.push(...mad(e.c, at(eye.dir, i), e.r)); ei.push(...eye.idx.map((v) => v + b)); }
  const solid = new TriTree(Float64Array.from([...h.pos, ...ep]), [...split.idx, ...ei.map((v) => v + N)]);
  const open = openness(solid, h.pos, n, { rays: 48, reach: 0.12, lift: 0.0012 });
  const lit = Array.from(open, (v, i) => {
    if (i >= N0) return 0.2;
    const p = q0[i];
    const lids = onHead[i] && p[0] > 0.04 ? smooth(1.3, 0.8, Math.hypot((Math.abs(p[1]) - 0.031) / 0.026, (p[2] - 0.004) / 0.018)) : 0;
    const shirt = smooth(0.03, -0.005, -belowCollar(at(R0.pos, i))) * (onHead[i] ? 0 : 1);
    return clamp(0.16 + 0.16 * lids + 0.95 * v, 0, 1) * (1 - 0.4 * shirt);
  });
  const en = ep.map((v, i) => (v - eyes[i < ep.length / 2 ? 0 : 1].c[i % 3]) / eyes[0].r);
  const eyeOpen = openness(solid, Float64Array.from(ep), Float64Array.from(en), { rays: 32, reach: 0.04, lift: 0.0006 });
  const brow = onFace(h.me, `sys/x/eyebrows/eyebrow${who.brow}`, FINE.brow(who.brow), 0.0006);
  const lash = onFace(h.me, person.lashes.from, FINE.lash, 0);
  const id = who.id;
  // kept as the step from the reference head: small numbers pack small
  lists[`pos-${id}`] = whole('i16', order(h.pos.map((v, i) => v - R0.pos[i]), 3), 3, STEP);
  lists[`open-${id}`] = whole('u8', order(lit, 1), 1, 1 / 255);
  const per = eye.dir.length / 3;
  lists[`eyeopen-${id}`] = whole('u8', [0, 1].flatMap((s) => eo.from.map((v) => clamp(0.2 + 0.95 * eyeOpen[s * per + v], 0, 1))), 1, 1 / 255);
  const bn = brow.pos.length / 3;
  lists[`fine-${id}`] = whole('i16', [...brow.pos, ...lash.pos].map((v, i) => v - headCentre[i % 3]), 3, 1 / 65536);
  lists[`fineuv-${id}`] = whole('u16', [...brow.uv, ...lash.uv], 2, 1 / 65535);
  lists[`finetone-${id}`] = whole('u8', [...Array(bn).fill(who.browStrength), ...lash.uv.filter((_, i) => i % 2).map((v) => (v > 1 / 12 ? person.lashes.upper : person.lashes.lower))], 1, 1 / 255);
  lists[`fineidx-${id}`] = index([...brow.idx, ...lash.idx.map((v) => v + bn)]);
  // brows and lashes ride on the skin under them, so they follow a blink or a frown
  {
    const tree = new TriTree(h.pos, split.idx);
    const fp = [...brow.pos, ...lash.pos];
    const tri = [];
    const bary = [];
    for (let i = 0; i < fp.length / 3; i++) {
      const hit = tree.nearest(at(fp, i));
      tri.push(...[0, 1, 2].map((k) => map[split.idx[hit.t * 3 + k]]));
      bary.push(hit.b[0], hit.b[1]);
    }
    lists[`finetri-${id}`] = whole('u16', tri, 3);
    lists[`finebary-${id}`] = whole('u8', bary.map((v) => clamp(v, 0, 1)), 2, 1 / 255);
  }
  metaHeads.push({ id, tones: who.tones, skin: who.skin, brow: BROWS.indexOf(who.brow), browStrength: who.browStrength, age: who.age, lashFrom: bn, eyes: eyes.map((e) => ({ c: e.c.map((v) => +v.toFixed(5)), r: +e.r.toFixed(5) })) });
}
lists.base = whole('i16', order(R0.pos.map((v, i) => v - headCentre[i % 3]), 3), 3, STEP * 4);
// what rounding took from the reference head is put back in each person's own step
for (const who of cast) {
  const l = lists[`pos-${who.id}`];
  for (let i = 0; i < from.length; i++) for (let a = 0; a < 3; a++) {
    const exact = R0.pos[from[i] * 3 + a] - headCentre[a];
    l.data[i * 3 + a] += Math.round((exact - lists.base.data[i * 3 + a] * STEP * 4) / STEP);
  }
}
say(`${cast.length} heads shaped`);

// ------------------------------------------------------------------------------------------------ faces that move
/**
 * MakeHuman's expression units (CC0), measured on the reference head as steps from his face at rest. They are shared: on another
 * head the same step is the same movement. Close up the game mixes them: a blink, joy, effort, pain, anger.
 */
const U = 'expression/units/caucasian/';
const both = (unit, v) => ({ [`${U}${unit.replace('*', 'left')}`]: v, [`${U}${unit.replace('*', 'right')}`]: v });
const FACES = {
  blink: both('eye-*-closure', 1),
  joy: { ...both('eye-*-slit', 0.35), [`${U}mouth-corner-puller`]: 1, [`${U}mouth-open`]: 0.22, [`${U}mouth-elevation`]: 0.15, [`${U}mouth-parling`]: 0.2, ...both('eyebrows-*-up', 0.35) },
  effort: { ...both('eye-*-slit', 0.85), [`${U}mouth-compression`]: 0.9, [`${U}mouth-retraction`]: 0.7, ...both('eyebrows-*-down', 0.9), [`${U}nose-compression`]: 0.55, ...both('nose-*-elevation', 0.4) },
  pain: { ...both('eye-*-closure', 0.55), ...both('eyebrows-*-inner-up', 0.9), [`${U}mouth-depression-retraction`]: 0.6, [`${U}mouth-open`]: 0.12 },
  anger: { ...both('eyebrows-*-down', 1), [`${U}nose-compression`]: 0.85, [`${U}mouth-compression`]: 0.7, [`${U}mouth-depression`]: 0.35, ...both('eye-*-slit', 0.45), ...both('nose-*-dilatation', 0.6) },
};
{
  const plain = headPoints({ families: person.families, details: person.details, lids: 0 }).pos;
  for (const [name, units] of Object.entries(FACES)) {
    const moved = headPoints({ families: person.families, details: { ...person.details, ...units }, lids: 0 }).pos;
    lists[`face-${name}`] = whole('i16', order(moved.map((v, i) => (i < N0 * 3 ? v - plain[i] : 0)), 3), 3, STEP);
  }
  say(`faces: ${Object.keys(FACES).join(', ')}`);
}

// ------------------------------------------------------------------------------------------------ straight hair, held to the scalp
const index0 = new Map();
for (let i = N0 - 1; i >= 0; i--) if (onHead[i]) index0.set(split.src[i], i);
const cardMeta = {};
for (const [name, s] of Object.entries(CUTS)) {
  if (!s.cards) continue;
  const g = growHair({ body: ref.body, bodyIdx: skinIdx }, { pos: bodyPos, nrm: ref.bodyNrm, idx: triangles(faces.head), centre: headCentre }, s.cards);
  lists[`cards-${name}-tri`] = whole('u16', g.tri.map((v) => map[index0.get(v)]), 3);
  lists[`cards-${name}-bary`] = whole('u8', g.bary.map((v) => clamp(v, 0, 1)), 2, 1 / 255);
  // the step from the root as rounding leaves it
  const off = g.off.map((v, i) => v);
  lists[`cards-${name}-off`] = whole('i16', off, 3, 1 / 65536 * 4);
  lists[`cards-${name}-nrm`] = whole('i8', g.nrm, 3, 1 / 127);
  lists[`cards-${name}-uv`] = whole('u16', g.uv.map((v, i) => (i % 2 ? clamp(v, 0, 1) : v * 0.75)), 2, 1 / 65535);
  lists[`cards-${name}-tone`] = whole('u8', g.col.filter((_, i) => i % 3 < 2).map((v) => clamp(v / 1.3, 0, 1)), 2, 1 / 255);
  lists[`cards-${name}-idx`] = index(g.idx);
  cardMeta[name] = g.idx.length / 3;
}
say(`cards: ${JSON.stringify(cardMeta)} triangles`);

// ------------------------------------------------------------------------------------------------ pictures
const save = async (picture, file) => { await picture.toFile(join(OUT, file)); say(`${file}: ${(statSync(join(OUT, file)).size / 1024).toFixed(0)} kB`); };
const headW = REGIONS.head.to[1];
const uvList = split.uv.slice(0, N0 * 2);
const light = join(packs, 'sys/x/skins');
const SOURCE = {
  youngA: [['young_caucasian_male/young_lightskinned_male_diffuse.png', 1]],
  youngB: [['young_caucasian_male2/young_lightskinned_male_diffuse2.png', 1]],
  oldA: [['middleage_caucasian_male/middleage_lightskinned_male_diffuse.png', 0.45], ['old_caucasian_male/old_lightskinned_male_diffuse.png', 0.55]],
  darkA: [['young_african_male/young_darkskinned_male_diffuse.png', 1]],
  darkB: [['middleage_african_male/middleage_darkskinned_male_diffuse.png', 1]],
};
/** The parts of one of MakeHuman's skins we use, laid out on our sheet. */
async function sheetOf(file) {
  const px = new Float32Array(SKIN.w * SKIN.h * 3);
  const meta = await sharp(join(light, file)).metadata();
  for (const r of Object.values(REGIONS)) {
    const [u0, u1, v0, v1] = r.from;
    const [w, h] = [r.to[1] - r.to[0], r.to[3] - r.to[2]];
    const crop = await sharp(join(light, file)).removeAlpha().extract({ left: Math.round(u0 * meta.width), top: Math.round((1 - v1) * meta.height), width: Math.round((u1 - u0) * meta.width), height: Math.round((v1 - v0) * meta.height) }).resize(w, h, { fit: 'fill', kernel: 'lanczos3' }).raw().toBuffer();
    for (let y = 0; y < h; y++) for (let x = 0; x < w * 3; x++) px[((y + r.to[2]) * SKIN.w + r.to[0]) * 3 + x] = crop[y * w * 3 + x];
  }
  return px;
}
// where each pixel of the head's picture is on the reference head
const spot = new Float32Array(SKIN.w * SKIN.h * 3).fill(9);
raster(uvList, split.idx, SKIN.w, SKIN.h, (i, t, b) => { if (i % SKIN.w < headW + 3) { const p = mixAt(R0.pos, 3, split.idx, t, b, []); for (let a = 0; a < 3; a++) spot[i * 3 + a] = p[a] - headCentre[a]; } });
const hasSpot = (i) => spot[i * 3] < 5;
const here = (i) => [spot[i * 3], spot[i * 3 + 1], spot[i * 3 + 2]];
const lipMask = new Float32Array(SKIN.w * SKIN.h);
{
  const px = await sheetOf(SOURCE.youngA[0][0]);
  for (let i = 0; i < lipMask.length; i++) {
    if (!hasSpot(i)) continue;
    const p = here(i);
    if (p[0] < 0.06) continue;
    lipMask[i] = smooth(0.05, 0.15, (px[i * 3] - px[i * 3 + 1]) / 255 - 0.2 + 0.02) * smooth(0.032, 0.026, Math.abs(p[1])) * smooth(0.023, 0.016, Math.abs(p[2] + 0.071));
  }
}
// only skin that is drawn goes into the files
const drawn = new Uint8Array(SKIN.w * SKIN.h);
{
  const limbUv = bodyFile.real('uv');
  for (const [uv, idx] of [[uvList, split.idx], [limbUv, bodyFile.whole('limb0')]]) { const { own } = raster(uv, idx, SKIN.w, SKIN.h); for (let i = 0; i < drawn.length; i++) if (own[i] >= 0) drawn[i] = 1; }
}
if (!flags.includes('--fast')) {
  for (const [name, list] of Object.entries(SOURCE)) {
    const dark = name.startsWith('dark');
    const f = new Float32Array(SKIN.w * SKIN.h * 3);
    for (const [file, share] of list) { const px = await sheetOf(file); for (let i = 0; i < f.length; i++) f[i] += px[i] * share; }
    // everything is kept as a share of the colour of his cheek, so any tone can be given to it
    const mean = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < SKIN.w * SKIN.h; i++) {
      if (!hasSpot(i)) continue;
      const p = here(i);
      if (p[0] > 0.05 && Math.abs(Math.abs(p[1]) - 0.042) < 0.012 && p[2] < -0.02 && p[2] > -0.05) { for (let q = 0; q < 3; q++) mean[q] += f[i * 3 + q]; n++; }
    }
    for (let q = 0; q < 3; q++) mean[q] /= n;
    const limbMean = [0, 0, 0];
    n = 0;
    for (let y = 300; y < 880; y += 3) for (let x = 760; x < 1120; x += 3) { for (let q = 0; q < 3; q++) limbMean[q] += f[(y * SKIN.w + x) * 3 + q]; n++; }
    for (let q = 0; q < 3; q++) limbMean[q] /= n;
    const out = Buffer.alloc(SKIN.w * SKIN.h * 3, 140);
    for (let i = 0; i < SKIN.w * SKIN.h; i++) {
      const c = [0, 1, 2].map((q) => f[i * 3 + q] / (i % SKIN.w > headW + 3 ? limbMean[q] : mean[q]));
      if (hasSpot(i)) {
        const p = here(i);
        const ear = earness(p);
        // the hair painted on the source's scalp goes: ours is drawn by the game
        const wide = dark ? 0.03 : 0.012;
        const nape = 0.034 * smooth(0.02, -0.03, p[0]); // the source's hair grows further down the neck than ours
        const scalp = smooth(-wide - nape, (-wide - nape) * 0.4, insideHairline(p, LINES.usual)) * (1 - ear);
        const big = noise(p[0] * 55 + 9, p[1] * 55, p[2] * 55) - 0.5;
        const mid = noise(p[0] * 170, p[1] * 170 + 5, p[2] * 170) - 0.5;
        const lips = lipMask[i];
        let lum = (c[0] + c[1] + c[2]) / 3;
        if (dark && lum > 1) { const k = (1 + 0.35 * (lum - 1)) / lum; for (let q = 0; q < 3; q++) c[q] *= k; lum *= k; }
        // sore eyelids and patches of odd colour are brought back to the colour of his cheek, at their own lightness
        const ey = Math.hypot((Math.abs(p[1]) - 0.031) / 0.03, (p[2] - 0.004) / 0.021);
        const calm = Math.max(0.75 * smooth(1.15, 0.55, ey) * (p[0] > 0.04 ? 1 : 0), dark ? 0.6 : 0.25) * (1 - lips);
        for (let q = 0; q < 3; q++) c[q] += (lum - c[q]) * calm;
        for (let q = 0; q < 3; q++) c[q] = c[q] * (1 - scalp) + scalp * 0.97;
        // the skin itself: patches a little redder or paler, pores, blood near the surface at nose, cheeks and ears
        const even = 1 + 0.07 * big + 0.05 * mid;
        const blood = 0.07 * (noise(p[0] * 90 + 3, p[1] * 90, p[2] * 90 + 7) - 0.45);
        const face = smooth(0.0, 0.05, p[0]);
        const oily = clamp(smooth(0.05, 0.0, Math.abs(p[1])) * smooth(-0.06, -0.03, p[2]) + 0.6 * smooth(0.07, 0.04, Math.abs(p[1])), 0, 1) * face;
        const pore = smooth(0.62, 0.86, noise(p[0] * 1500, p[1] * 1500, p[2] * 1500));
        const flush = 0.05 * smooth(0.1, 0.125, p[0]) * smooth(0.03, 0.0, Math.abs(p[2] + 0.035)) + 0.045 * smooth(0.024, 0.0, Math.abs(Math.abs(p[1]) - 0.045) - 0.006) * smooth(0.028, 0.0, Math.abs(p[2] + 0.034)) * smooth(0.03, 0.06, p[0]) + 0.05 * ear;
        for (let q = 0; q < 3; q++) c[q] *= even * (1 - 0.12 * pore * oily);
        c[1] *= 1 - (blood + flush * 1.6) * (1 - lips);
        c[2] *= 1 - (blood * 1.3 + flush * 1.8) * (1 - lips);
        // lips: on light skin less pink than the source; on dark skin browner, a little rose in the lower one
        lum = (c[0] + c[1] + c[2]) / 3;
        const lower = smooth(-0.07, -0.076, p[2]);
        const want = dark ? [lum * (1.02 + 0.06 * lower), lum * 0.86, lum * (0.86 + 0.05 * lower)] : [lum * 1.07, lum * 0.84, lum * 0.83];
        for (let q = 0; q < 3; q++) c[q] = c[q] * (1 - 0.75 * lips) + want[q] * 0.75 * lips;
      }
      else if (dark) { // palms are lighter than the back of a dark hand, but not white
        const lum = (c[0] + c[1] + c[2]) / 3;
        if (lum > 1) for (let q = 0; q < 3; q++) c[q] *= (1 + 0.42 * (lum - 1)) / lum;
      }
      for (let q = 0; q < 3; q++) out[i * 3 + q] = clamp(Math.round(c[q] * 140), 0, 255);
    }
    // flat spots: only what is drawn goes into the file
    for (let i = 0; i < SKIN.w * SKIN.h; i++) if (!drawn[i]) out.fill(138, i * 3, i * 3 + 3);
    const block = ([x, y], rgb) => { for (let j = y - 24; j < y + 24; j++) for (let i = x - 24; i < x + 24; i++) for (let q = 0; q < 3; q++) out[(j * SKIN.w + i) * 3 + q] = rgb[q]; };
    block(RIM, dark ? [140, 108, 102] : [134, 112, 112]);
    block(MOUTH, dark ? [40, 20, 20] : [30, 13, 14]);
    await save(sharp(out, { raw: { width: SKIN.w, height: SKIN.h, channels: 3 } }).webp({ quality: 93, effort: 6, smartSubsample: true }), `skin-${name}.webp`);
  }
}

// beards, hairlines, brows and lips, one grey picture each, at half the head picture's size, side by side in one file
const MW = headW / 2;
const MH = SKIN.h / 2;
const MASKS = [...Object.keys(CUTS).map((k) => `cut-${k}`), ...Object.keys(BEARDS).map((k) => `beard-${k}`), ...BROWS.map((k) => `brow-${k}`), 'lips'];
const COLS = 6;
{
  const rowsN = Math.ceil(MASKS.length / COLS);
  const sheet = Buffer.alloc(MW * COLS * MH * rowsN);
  for (const [m, name] of MASKS.entries()) {
    const [kind, id] = name.split('-');
    let get;
    if (kind === 'brow') {
      const b = pieces[id];
      const tree = new TriTree(Float64Array.from(b.pos), b.idx);
      const pic = await sharp(join(packs, `sys/x/eyebrows/eyebrow${id}/eyebrow${id}.png`)).ensureAlpha().blur(1.6).raw().toBuffer({ resolveWithObject: true });
      get = (p) => {
        if (p[0] < 0.04 || Math.abs(p[2] - 0.025) > 0.035) return 0;
        const hit = tree.nearest(add(p, headCentre), 0.006);
        if (!hit) return 0;
        const uv = mixAt(b.raw, 2, b.idx, hit.t, hit.b, []);
        return pic.data[(clamp(Math.floor((1 - uv[1]) * pic.info.height), 0, pic.info.height - 1) * pic.info.width + clamp(Math.floor(uv[0] * pic.info.width), 0, pic.info.width - 1)) * 4 + 3] / 255;
      };
    } else if (kind === 'cut') get = (p) => {
      const j = [p[0] + 0.006 * (noise(p[0] * 300, p[1] * 300, p[2] * 300) - 0.5), p[1], p[2] + 0.007 * (noise(p[1] * 130, p[2] * 130, 3) - 0.5) + 0.006 * (noise(p[0] * 900 + 40, p[1] * 900, p[2] * 900) - 0.5)];
      return CUTS[id].cover(j) * (1 - earness(p));
    };
    else if (kind === 'beard') get = (p) => BEARDS[id].cover([p[0], p[1], p[2] + 0.009 * (noise(p[0] * 500, p[1] * 500, p[2] * 500) - 0.5)]) * (1 - earness(p));
    for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) {
      const i = y * 2 * SKIN.w + x * 2;
      const j = [i, i + 1, i + SKIN.w, i + SKIN.w + 1].find(hasSpot);
      if (j === undefined) continue;
      const lips = lipMask[j];
      const v = kind === 'lips' ? lips : get(here(j)) * (kind === 'beard' ? 1 - lips : 1);
      sheet[(Math.floor(m / COLS) * MH + y) * MW * COLS + (m % COLS) * MW + x] = Math.round(clamp(v, 0, 1) * 255);
    }
  }
  await save(sharp(sheet, { raw: { width: MW * COLS, height: MH * rowsN, channels: 1 } }).webp({ quality: 80, effort: 6 }), 'masks.webp');
}
// strands on the left three quarters, brows and lashes in the strip on the right
{
  const HW = 1024;
  const HH = 768;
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
  for (const [piece, file, box] of [...BROWS.map((b) => [pieces[b], `sys/x/eyebrows/eyebrow${b}/eyebrow${b}.png`, FINE.brow(b)]), [pieces.lash, person.lashes.picture, FINE.lash]]) {
    const meta = await sharp(join(packs, file)).metadata();
    const b = piece.from;
    const [x0, x1, y0, y1] = [Math.round(box[0] * HW), Math.round(box[1] * HW), Math.round((1 - box[3]) * HH), Math.round((1 - box[2]) * HH)];
    const crop = await sharp(join(packs, file)).ensureAlpha().extract({ left: Math.max(0, Math.floor(b[0] * meta.width)), top: Math.max(0, Math.floor((1 - b[3]) * meta.height)), width: Math.min(meta.width, Math.ceil((b[1] - b[0]) * meta.width)), height: Math.min(meta.height - 1, Math.ceil((b[3] - b[2]) * meta.height)) }).toBuffer();
    const small = await sharp(crop).resize(x1 - x0, y1 - y0, { fit: 'fill' }).raw().toBuffer();
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * HW + x) * 4; px[i] = px[i + 1] = px[i + 2] = 130; px[i + 3] = small[((y - y0) * (x1 - x0) + x - x0) * 4 + 3]; }
  }
  await save(sharp(px, { raw: { width: HW, height: HH, channels: 4 } }).webp({ quality: 80, alphaQuality: 85, effort: 6 }), 'strands.webp');
}
const irisAngle = Math.asin(0.0059 / (refEyes.l.r * person.eyes.size));
await save(sharp(eyePicture(384, { span: SPAN, irisAngle, pupil: 0.37, iris: [74, 74, 74], irisLight: [150, 150, 150] }), { raw: { width: 384, height: 384, channels: 3 } }).webp({ quality: 88, effort: 6 }), 'eye.webp');
await save(sharp(hairTile(256, 5), { raw: { width: 256, height: 256, channels: 3 } }).webp({ quality: 86, effort: 6 }), 'hairtile.webp');

const meta = {
  centre: headCentre, heads: metaHeads, skins: Object.keys(SOURCE), masks: { names: MASKS, cols: COLS, w: MW, h: MH },
  near: [1, 2, 3].map((k) => new Set(level[k]).size), iris: (irisAngle / SPAN) * 0.5,
  faces: Object.keys(FACES),
  cuts: Object.fromEntries(Object.entries(CUTS).map(([k, s]) => [k, { cards: !!s.cards, curly: !!s.curly }])), beards: Object.keys(BEARDS), bones: [...topFour([headRow]).si], shares: [...topFour([headRow]).sw],
};
const bytes = await writePack(join(OUT, 'heads.bin'), meta, lists);
say(`heads.bin: ${(bytes / 1024).toFixed(0)} kB`);
