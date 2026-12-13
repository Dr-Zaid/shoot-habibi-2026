/**
 * The kit as real clothing: a shirt and shorts cut from MakeHuman's CC0 garment meshes (shape and uv only, none of their
 * pictures), recut for football, made roomier and draped on this body; socks and studs made here; boots from a CC0 shoe
 * shape, slimmed. Everything is in the fitted body's bind pose.
 */
import { join } from 'node:path';
import { add, at, clamp, cross, dot, len, mad, mix, mul, norm, normals, put, smooth, sub } from './vec.mjs';
import { compact, neighbours, pieces, smoothRows, subdivide, triangles, TriTree } from './mesh.mjs';
import { fitPiece, toSim } from './source.mjs';
import { drape, inflate } from './cloth.mjs';

const SHARES = ['al', 'ar', 'll', 'lr', 'cl', 'cr'];

/** Limb shares of any point near the body, from the nearest skin. */
export function sharesNear(ctx, tree, idx, pos) {
  const rows = [];
  for (let i = 0; i < pos.length / 3; i++) {
    const hit = tree.nearest(at(pos, i));
    const s = ctx.fit.sharesOf([idx[hit.t * 3], idx[hit.t * 3 + 1], idx[hit.t * 3 + 2]], hit.b);
    rows.push(SHARES.map((k) => s[k]));
  }
  return rows;
}
const asShares = (r) => Object.fromEntries(SHARES.map((k, i) => [k, r[i]]));

function garment(ctx, dir, pick) {
  const g = fitPiece(dir, ctx.mh);
  const pos = new Float64Array(g.pos.length);
  for (let i = 0; i < pos.length / 3; i++) put(pos, i, toSim(at(g.pos, i)));
  const part = pick(pieces(g.faces, pos.length / 3), pos);
  const c = compact(part);
  const p = new Float64Array(c.from.length * 3);
  c.from.forEach((v, i) => put(p, i, at(pos, v)));
  // uvs: keep only what these faces use
  const tmap = new Map();
  const uv = [];
  for (const f of c.faces) f.t = f.t.map((t) => {
    if (!tmap.has(t)) {
      tmap.set(t, uv.length / 2);
      uv.push(g.uv[t * 2], g.uv[t * 2 + 1]);
    }
    return tmap.get(t);
  });
  const rows = smoothRows(sharesNear(ctx, ctx.srcTree, ctx.skinIdx, p), neighbours(c.faces, c.from.length), 3);
  const placed = new Float64Array(p.length);
  rows.forEach((r, i) => put(placed, i, ctx.fit.place(at(p, i), asShares(r))));
  return { pos: placed, uv: Float64Array.from(uv), faces: c.faces, rows };
}

/** Rows of shares for a subdivided garment: from the body under it, smoothed so no two neighbours disagree. */
function weighCloth(ctx, mesh, times, fix = (p, r) => r) {
  let rows = sharesNear(ctx, ctx.bindTree, ctx.skinIdx, mesh.pos);
  rows = smoothRows(rows, neighbours(mesh.faces, mesh.pos.length / 3), times);
  return rows.map((r, i) => ctx.fit.weigh(at(mesh.pos, i), asShares(fix(at(mesh.pos, i), r))));
}

/** The body with the shorts on, as one surface to fall on. */
function withShorts(ctx, shorts) {
  const idx = triangles(shorts.faces);
  const tree = new TriTree(shorts.pos, idx);
  const nrm = normals(shorts.pos, idx);
  const smoothNormal = (h) => norm([0, 1, 2].map((a) => [0, 1, 2].reduce((q, k) => q + h.b[k] * nrm[idx[h.t * 3 + k] * 3 + a], 0)));
  return {
    nearest(p, max) {
      const a = ctx.body.nearest(p, max);
      const b = tree.nearest(p, max);
      // the shorts count only where they lie straight under the point: past their waistband the nearest spot is an edge
      let under = false;
      if (b) {
        const n = smoothNormal(b);
        const v = sub(p, b.p);
        const h = dot(v, n);
        under = len(mad(v, n, -h)) < 0.008 && (!a || h < dot(sub(p, a.p), ctx.body.smoothNormal(a)));
      }
      const pick = under ? b : a;
      if (pick) pick.N = pick === b ? smoothNormal(b) : ctx.body.smoothNormal(a);
      return pick;
    },
    smoothNormal: (h) => h.N,
  };
}

/**
 * Fall in two sizes: the big folds on a coarse cloth, where the pull reaches from collar to hem, then the small ones on a
 * cloth four times as fine. `coarse` keeps the faces the player is drawn with; the fine cloth is where his folds are read from.
 */
function settle(ctx, m, o, kind) {
  const rough = { ...m, pos: drape(m, ctx.body, { steps: 170, iterations: 24, gravity: 2.4, ...o }) };
  const fine = subdivide(rough);
  fine.pos = drape(fine, ctx.body, { steps: 46, iterations: 14, gravity: 1.2, ...o, ease: 1 + (o.ease - 1) * 0.5 });
  // the drawn cloth: the fine cloth's own points at the coarse cloth's corners
  return { kind, pos: fine.pos.slice(0, m.pos.length), uv: m.uv, faces: m.faces, fine };
}

export function buildShirt(ctx0, shorts) {
  // the shirt hangs over the shorts, so it falls on them as well as on the body
  const ctx = { ...ctx0, body: withShorts(ctx0, shorts) };
  const { fit, J } = ctx;
  const g = garment(ctx, join(ctx.packs, 'sys/x/clothes/male_casualsuit04'), (ps, pos) => ps.find((p) => p.some((f) => f.v.some((v) => pos[v * 3 + 2] > 0.5))));
  // longer: the hem falls to the top of the thigh; longer sleeves, to just above the elbow
  const lowZ = Math.min(...Array.from({ length: g.pos.length / 3 }, (_, i) => g.pos[i * 3 + 2]));
  const from = 1.2;
  const hem = ctx.opts.shirtHem;
  for (let i = 0; i < g.pos.length / 3; i++) {
    const p = at(g.pos, i);
    const arm = g.rows[i][0] + g.rows[i][1];
    if (p[2] < from && arm < 0.5) p[2] = from + ((p[2] - from) * (from - hem)) / (from - lowZ);
    // taken in below the chest: cloth hangs straight down from it, it does not flare like a bell
    if (arm < 0.5) {
      const t = smooth(1.3, 1.0, p[2]);
      p[0] = 0.02 + (p[0] - 0.02) * (1 - (p[0] > 0.02 ? 0.27 : 0.06) * t);
      p[1] *= 1 - 0.05 * t;
    }
    for (const [k, side] of [[0, 'l'], [1, 'r']]) {
      const l = fit.limbs[side];
      const S = fit.bindAt(J.shoulderL + l.o);
      const d = dot(sub(p, S), l.up);
      if (g.rows[i][k] > 0.3 && d > 0.03) {
        const q = mad(p, l.up, (d - 0.03) * ctx.opts.sleeveLonger);
        // wider towards the cuff: modern sleeves stand off the arm
        const axis = mad(S, l.up, dot(sub(q, S), l.up));
        const r = sub(q, axis);
        p.splice(0, 3, ...mad(q, r, 0.1 * smooth(0.03, 0.2, d)));
      }
    }
    put(g.pos, i, p);
  }
  // a closer neck: the opening is drawn in towards the neck
  for (let i = 0; i < g.pos.length / 3; i++) {
    const p = at(g.pos, i);
    const c = [-0.012, 0];
    const r = Math.hypot(p[0] - c[0], p[1] - c[1]);
    const k = 1 - 0.2 * smooth(0.17, 0.09, r) * smooth(ctx.neckZ - 0.12, ctx.neckZ - 0.04, p[2]);
    put(g.pos, i, [c[0] + (p[0] - c[0]) * k, c[1] + (p[1] - c[1]) * k, p[2] + 0.012 * (1 - k) * 5]);
  }
  let m = subdivide(g);
  const near = neighbours(m.faces, m.pos.length / 3);
  const neckZ = ctx.neckZ;
  const centre = (p) => Math.hypot(p[0], p[1]);
  m.pos = inflate(m, ctx.body, near, (p) => {
    const collar = smooth(0.13, 0.085, centre(p)) * smooth(neckZ - 0.07, neckZ - 0.03, p[2]);
    const shoulder = smooth(1.36, 1.44, p[2]);
    const low = smooth(1.3, 1.0, p[2]);
    return 0.0035 + (1 - collar) * (0.008 * (1 - shoulder) + 0.004 * low);
  }, 10);
  const collarHold = (p) => smooth(0.125, 0.09, centre(p)) * smooth(neckZ - 0.075, neckZ - 0.03, p[2]);
  return settle(ctx, m, { hold: collarHold, gap: 0.005, ease: 1.02, bend: 0.1 }, 'shirt');
}

export function buildShorts(ctx) {
  const { fit, J } = ctx;
  const g = garment(ctx, join(ctx.packs, 'sys/x/clothes/male_casualsuit04'), (ps, pos) => ps.find((p) => p.every((f) => f.v.every((v) => pos[v * 3 + 2] < 0.3))));
  // cut the legs off above the knee: whole rings go, and the last ring is set on a clean line
  const hemZ = ctx.opts.shortsHem;
  const along = (p) => {
    const l = fit.limbs[p[1] >= 0 ? 'l' : 'r'];
    return dot(sub(p, fit.bindAt(J.hipL + l.o)), l.thigh);
  };
  const cut = fit.bindAt(J.hipL)[2] - hemZ;
  const d = Array.from({ length: g.pos.length / 3 }, (_, i) => along(at(g.pos, i)));
  const kept = g.faces.filter((f) => f.v.some((v) => d[v] < cut));
  for (const f of kept) for (const v of f.v) if (d[v] > cut) {
    const p = at(g.pos, v);
    const l = fit.limbs[p[1] >= 0 ? 'l' : 'r'];
    put(g.pos, v, mad(p, l.thigh, cut - d[v]));
    d[v] = cut;
  }
  const c = compact(kept);
  const pos = new Float64Array(c.from.length * 3);
  c.from.forEach((v, i) => put(pos, i, at(g.pos, v)));
  let m = subdivide({ pos, uv: g.uv, faces: c.faces });
  const near = neighbours(m.faces, m.pos.length / 3);
  const hip = fit.bindAt(J.hipL)[2];
  // flared towards the hem, then pushed clear of the thigh
  for (let i = 0; i < m.pos.length / 3; i++) {
    const p = at(m.pos, i);
    const l = fit.limbs[p[1] >= 0 ? 'l' : 'r'];
    const H = fit.bindAt(J.hipL + l.o);
    const t = along(p);
    const axis = mad(H, l.thigh, t);
    const r = sub(p, axis);
    put(m.pos, i, mad(p, r, 0.16 * smooth(0.02, cut, t)));
  }
  const waist = Math.max(...Array.from({ length: m.pos.length / 3 }, (_, i) => m.pos[i * 3 + 2]));
  m.pos = inflate(m, ctx.body, near, (p) => 0.006 + 0.02 * smooth(hip, hemZ, p[2]) + 0.006 * smooth(waist, waist - 0.06, p[2]), 8);
  return settle(ctx, m, { hold: (p) => smooth(waist - 0.05, waist - 0.02, p[2]), gap: 0.0045, ease: 1.03, bend: 0.16 }, 'shorts');
}

/** Socks: rings round the shin, standing off the calf, with the shin pad's flat bulk in front and a turned cuff. */
export function buildSocks(ctx) {
  const { fit, J } = ctx;
  const out = [];
  for (const side of ['l', 'r']) {
    const l = fit.limbs[side];
    const K = fit.bindAt(J.kneeL + l.o);
    const A = fit.bindAt(J.ankleL + l.o);
    const L = len(sub(A, K));
    const front = norm(mad([1, 0, 0], l.shin, -l.shin[0]));
    const left = cross(mul(l.shin, -1), front);
    const N = 28;
    const rows = [];
    // [share of the shin from the knee, extra thickness]
    const spec = [[0.185, -0.001], [0.178, 0.0035], [0.183, 0.0062], [0.2, 0.0066], [0.235, 0.0064], [0.243, 0.0044]];
    for (let i = 1; i <= 15; i++) spec.push([0.243 + (i / 15) * 0.79, 0.0042]);
    for (const [u, off] of spec) {
      const c = mad(K, l.shin, u * L);
      const ring = [];
      for (let j = 0; j < N; j++) {
        const a = (j / N) * Math.PI * 2;
        const dir = add(mul(front, Math.cos(a)), mul(left, Math.sin(a)));
        // from outside in: the first skin met is the outside of this leg
        const hit = ctx.body.ray(mad(c, dir, 0.11), mul(dir, -1), 0.11);
        ring.push(hit === Infinity ? 0.04 : 0.11 - hit);
      }
      // a sock spans the hollows: each radius is at least the average of its neighbours
      for (let r = 0; r < 6; r++) for (let j = 0; j < N; j++) ring[j] = Math.max(ring[j], 0.5 * (ring[(j + 1) % N] + ring[(j + N - 1) % N]) * 0.998);
      rows.push(ring.map((r, j) => {
        const a = (j / N) * Math.PI * 2;
        const dir = add(mul(front, Math.cos(a)), mul(left, Math.sin(a)));
        const w = Math.atan2(Math.sin(a), Math.cos(a));
        const pad = 0.0075 * smooth(0.95, 0.55, Math.abs(w)) * smooth(0.25, 0.33, u) * smooth(0.86, 0.74, u);
        const slack = 0.0012 * Math.sin(u * 95 + 2 * Math.cos(a + u * 9)) * smooth(0.72, 0.95, u);
        return mad(c, dir, r + off + pad + slack);
      }));
    }
    const pos = [];
    const uv = [];
    const faces = [];
    rows.forEach((r, i) => {
      for (let j = 0; j < N; j++) pos.push(...r[j]);
      for (let j = 0; j <= N; j++) uv.push((side === 'l' ? 0 : 0.5) + (0.01 + 0.48 * (j / N)), 1 - spec[i][0] * 0.93 + (i === 0 ? 0.02 : 0));
    });
    const W = N + 1;
    for (let i = 1; i < rows.length; i++)
      for (let j = 0; j < N; j++) {
        const k = (j + 1) % N;
        faces.push({ group: 'sock', v: [(i - 1) * N + j, i * N + j, i * N + k, (i - 1) * N + k], t: [(i - 1) * W + j, i * W + j, i * W + j + 1, (i - 1) * W + j + 1] });
      }
    out.push({ pos: Float64Array.from(pos), uv: Float64Array.from(uv), faces, kind: 'sock', side });
  }
  return out;
}

/** Boots: the shoe's own shape, lower and slimmer, on a thin plate with ten studs; the lowest stud tips are at z = 0. */
export function buildBoots(ctx) {
  const { fit, J } = ctx;
  const g = fitPiece(join(ctx.packs, 'sys/x/clothes/shoes02'), ctx.mh);
  const src = new Float64Array(g.pos.length);
  for (let i = 0; i < src.length / 3; i++) put(src, i, toSim(at(g.pos, i)));
  const shoes = pieces(g.faces, src.length / 3).slice(0, 2);
  const out = [];
  for (const part of shoes) {
    const c = compact(part);
    const p0 = c.from.map((v) => at(src, v));
    const side = p0[0][1] > 0 ? 'l' : 'r';
    const l = fit.limbs[side];
    const Aj = fit.jc[`${side}-ankle`];
    const A = fit.bindAt(J.ankleL + l.o);
    const lo = Math.min(...p0.map((p) => p[2]));
    const hiX = Math.max(...p0.map((p) => p[0]));
    const loX = Math.min(...p0.map((p) => p[0]));
    const s = fit.scale;
    // he was modelled with his legs apart, so his ankles sit a little higher than they stand: the ground goes with them
    const floor = A[2] - fit.restAt(J.ankleL + l.o)[2];
    const plate = floor + ctx.opts.studs;
    const reach = ctx.skel.offset[J.toeL * 3] + 0.014; // the toe of the boot, ahead of the ankle
    const kx = reach / (hiX - Aj[0]);
    const pos = new Float64Array(c.from.length * 3);
    p0.forEach((p, i) => {
      const x = p[0] - Aj[0];
      const h = (p[2] - lo) / (Aj[2] - lo); // 0 at the sole, 1 at the ankle joint
      const toe = smooth(0.04, hiX - Aj[0], x);
      const y = (p[1] - Aj[1]) * s * (0.9 - 0.06 * toe);
      // the sole becomes a thin plate that lifts a little at the toe; the upper keeps the foot's height
      const z = plate + (A[2] - plate) * h * (h < 0.25 ? 0.82 + 0.72 * h : 1);
      const spring = 0.007 * smooth(0.1, hiX - Aj[0], x) + 0.0025 * smooth(0.02, loX - Aj[0], x);
      put(pos, i, [A[0] + x * (x > 0 ? kx : s * 0.97), A[1] + y, z + spring * (1 - clamp(h, 0, 1) * 0.4)]);
    });
    const uvIds = new Map();
    const uv = [];
    for (const f of c.faces) f.t = f.t.map((t) => {
      if (!uvIds.has(t)) {
        uvIds.set(t, uv.length / 2);
        uv.push(g.uv[t * 2], g.uv[t * 2 + 1]);
      }
      return uvIds.get(t);
    });
    out.push({ pos, uv: Float64Array.from(uv), faces: c.faces, kind: 'boot', side });
    // studs, from the plate down
    const ankle = A;
    const spots = [[0.118, 0.018], [0.118, -0.018], [0.086, 0.03], [0.086, -0.028], [0.052, 0.027], [0.052, -0.026], [0.07, 0.001], [-0.022, 0.02], [-0.022, -0.02], [-0.045, 0.0]];
    const sp = [];
    const sf = [];
    const inward = side === 'l' ? -1 : 1;
    const tree = new TriTree(pos, c.faces.flatMap((f) => (f.v.length === 4 ? [f.v[0], f.v[1], f.v[2], f.v[0], f.v[2], f.v[3]] : f.v)));
    for (const [dx, dy] of spots) {
      const o = [ankle[0] + dx * 1.02, ankle[1] + dy * inward * -1, floor - 0.05];
      const hit = tree.ray(o, [0, 0, 1], 0.2);
      if (hit === Infinity) continue;
      const top = o[2] + hit + 0.002;
      const b = sp.length / 3;
      const R = 6;
      for (const [r, z] of [[0.0068, top], [0.0046, floor + 0.0012], [0.0034, floor]]) for (let j = 0; j < R; j++) sp.push(o[0] + r * Math.cos((j / R) * 6.28318), o[1] + r * Math.sin((j / R) * 6.28318), z);
      for (let q = 0; q < 2; q++) for (let j = 0; j < R; j++) { const k = (j + 1) % R; sf.push([b + q * R + j, b + (q + 1) * R + j, b + (q + 1) * R + k], [b + q * R + j, b + (q + 1) * R + k, b + q * R + k]); }
      for (let j = 1; j < R - 1; j++) sf.push([b + 2 * R, b + 2 * R + j + 1, b + 2 * R + j]);
    }
    out.push({ pos: Float64Array.from(sp), uv: new Float64Array([0.5, 0.95]), faces: sf.map((v) => ({ group: 'stud', v, t: [0, 0, 0] })), kind: 'stud', side });
  }
  return out;
}

export { weighCloth, mix, normals };
