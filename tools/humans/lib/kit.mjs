/**
 * The kit as real clothing: a shirt cut from a MakeHuman CC0 garment (shape and uv only, none of its pictures), recut for
 * football; shorts from a pattern of our own; both draped on this body as he stands with his arms down, which is how cloth
 * is mostly seen, then carried back to the pose he was modelled in. Socks and studs are made here; the boots are a CC0 shoe
 * shape, slimmed.
 */
import { join } from 'node:path';
import { add, at, clamp, cross, dot, len, mad, mix, mul, norm, normals, put, smooth, sub } from './vec.mjs';
import { compact, neighbours, pieces, smoothRows, splitByUv, spread, subdivide, triangles, TriTree } from './mesh.mjs';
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
  const level = subdivide(m).pos;
  // the garment as it was cut, before it fell: hems and cuffs are measured there, where they are clean circles
  fine.cut = Float64Array.from(level);
  fine.pos = drape(fine, ctx.body, { iterations: 14, gravity: 1.2, ...o, level, steps: 60, ease: 1 + (o.ease - 1) * 0.8 });
  // the drawn cloth: the fine cloth's own points at the coarse cloth's corners
  return { kind, pos: fine.pos.slice(0, m.pos.length), uv: m.uv, faces: m.faces, shares: m.shares, cut: m.pos, fine };
}

export function buildShirt(ctx0, shorts) {
  // the shirt hangs over the shorts, so it falls on them as well as on the body
  const ctx = { ...ctx0, body: withShorts(ctx0, shorts) };
  const { J, D } = ctx;
  const g = garment(ctx, join(ctx.packs, 'sys/x/clothes/male_casualsuit04'), (ps, pos) => ps.find((p) => p.some((f) => f.v.some((v) => pos[v * 3 + 2] > 0.5))));
  // into the standing pose, with the arms down
  g.pos = ctx.toDrape(g.pos, g.rows.map((r, i) => ctx.fit.weigh(at(g.pos, i), asShares(r))));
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
      p[0] = 0.02 + (p[0] - 0.02) * (1 - (p[0] > 0.02 ? 0.22 : 0.02) * t);
    }
    for (const [k, side] of [[0, 'l'], [1, 'r']]) {
      const A = D[side];
      const d = dot(sub(p, A.S), A.up);
      if (g.rows[i][k] > 0.3 && d > 0.03) {
        const q = mad(p, A.up, (d - 0.03) * ctx.opts.sleeveLonger);
        const axis = mad(A.S, A.up, dot(sub(q, A.S), A.up));
        p.splice(0, 3, ...mad(q, sub(q, axis), 0.12 * smooth(0.03, 0.2, d)));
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
    put(g.pos, i, [c[0] + (p[0] - c[0]) * k, c[1] + (p[1] - c[1]) * k, p[2] + 0.06 * (1 - k)]);
  }
  const m = subdivide(g);
  // which limb each point of cloth follows was read while his arms were held out, where an arm and a flank cannot be confused
  m.shares = spread(g.rows, m.from);
  const near = neighbours(m.faces, m.pos.length / 3);
  const neckZ = ctx.neckZ;
  const centre = (p) => Math.hypot(p[0] + 0.012, p[1]);
  m.pos = inflate(m, ctx.body, near, (p) => {
    const collar = smooth(0.13, 0.085, centre(p)) * smooth(neckZ - 0.07, neckZ - 0.03, p[2]);
    const shoulder = smooth(1.34, 1.43, p[2]);
    const low = smooth(1.3, 1.0, p[2]);
    return 0.003 + (1 - collar) * (0.007 * (1 - shoulder) + 0.004 * low);
  }, 8);
  const collarHold = (p) => smooth(0.125, 0.09, centre(p)) * smooth(neckZ - 0.075, neckZ - 0.03, p[2]);
  const out = settle(ctx, m, { hold: collarHold, gap: 0.0035, ease: 1.035, bend: 0.07, squeeze: 0.3, sag: 0.046 }, 'shirt');
  // where the shirt lies over the shorts it goes wherever they go, so the one can never come through the other
  const under = new TriTree(shorts.standing, triangles(shorts.faces));
  const idx = triangles(shorts.faces);
  const ride = (w, p) => {
    const k = smooth(1.03, 0.95, p[2]);
    if (!k) return;
    const hit = under.nearest(p);
    const on = [0, 1, 2].map((c) => shorts.rows[idx[hit.t * 3 + c]]);
    for (let j = 0; j < w.length; j++) w[j] = w[j] * (1 - k) + k * (on[0][j] * hit.b[0] + on[1][j] * hit.b[1] + on[2][j] * hit.b[2]);
  };
  return dress(ctx, out, 4, ride);
}

/** Give a draped garment its weights and take it back to the modelled pose. */
function dress(ctx, g, times, cloth) {
  g.shares = smoothRows(g.shares, neighbours(g.faces, g.pos.length / 3), times);
  g.standing = g.pos;
  const weigh = (m, rows) => rows.map((r, i) => {
    const w = ctx.fit.weigh(at(m.posed, i), asShares(r));
    if (cloth) cloth(w, at(m.pos, i));
    return w;
  });
  // weights are read off the modelled pose, which needs the weights: twice round is enough to agree
  const settleRows = (m, rows) => {
    m.posed = m.pos;
    let w;
    for (let k = 0; k < 3; k++) {
      w = weigh(m, rows);
      m.posed = ctx.fromDrape(m.pos, w);
    }
    return w;
  };
  g.rows = settleRows(g, g.shares);
  g.fine.rows = settleRows(g.fine, spread(g.shares, g.fine.from));
  g.fine.standing = g.fine.pos;
  g.pos = g.posed;
  g.fine.pos = g.fine.posed;
  return g;
}

/**
 * Shorts, from our own pattern: one ring of cloth round the hips that parts into two legs at the crotch, each leg a half of
 * the ring closed by a short seam between the thighs. Every row runs level, so the hems are clean.
 */
export function buildShorts(ctx) {
  const { D } = ctx;
  const half = 18; // points from the middle of the front to the middle of the back
  const seam = 5; // points of the seam under the crotch
  const waistZ = ctx.opts.waist;
  const forkZ = ctx.opts.fork;
  const hemZ = ctx.opts.shortsHem;
  const rowsUp = 7;
  const rowsDown = 10;
  const pos = [];
  const add3 = (p) => pos.push(...p) / 3 - 1;
  const hips = ctx.legsTree;
  const reach = (c, dir, far) => {
    const hit = hips.ray(mad(c, dir, far), mul(dir, -1), far);
    return hit === Infinity ? 0.05 : far - hit;
  };
  // from a bone outwards to its own skin: the other thigh is never in the way
  const own = (c, dir) => Math.min(0.12, hips.ray(c, dir, 0.16));
  const ring = []; // ring[row][i], i round the whole hips, 0 front, half back on his left, 2 half = front again
  for (let r = 0; r <= rowsUp; r++) {
    const z = waistZ + ((forkZ - waistZ) * r) / rowsUp;
    const c = [0.012, 0, z];
    const rad = [];
    for (let i = 0; i < half * 2; i++) {
      const a = (i / half) * Math.PI;
      rad.push(reach(c, [Math.cos(a), Math.sin(a), 0], 0.3));
    }
    for (let k = 0; k < 10; k++) for (let i = 0; i < rad.length; i++) rad[i] = Math.max(rad[i], 0.5 * (rad[(i + 1) % rad.length] + rad[(i + rad.length - 1) % rad.length]) * 0.996);
    const room = 0.005 + 0.012 * smooth(0, rowsUp, r);
    ring.push(rad.map((q, i) => {
      const a = (i / half) * Math.PI;
      return add3(mad(c, [Math.cos(a), Math.sin(a), 0], q + room));
    }));
  }
  const fork = ring[rowsUp];
  const F = at(pos, fork[0]);
  const B = at(pos, fork[half]);
  // under the crotch, front to back, hanging a little below the skin
  let low = 9;
  for (let i = 0; i < ctx.drapePos.length / 3; i++) { const p = at(ctx.drapePos, i); if (ctx.isBody[i] && Math.abs(p[1]) < 0.012 && p[2] > 0.7) low = Math.min(low, p[2]); }
  const under = [];
  for (let k = 1; k <= seam; k++) {
    const t = k / (seam + 1);
    under.push(add3([F[0] + (B[0] - F[0]) * t, 0, Math.min(F[2], low - 0.032)]));
  }
  const faces = [];
  const uv = [];
  const round = half + 1 + seam;
  const halves = [];
  const total = waistZ - hemZ;
  for (const side of [0, 1]) {
    const pick = (row, i) => ring[row][side === 0 ? i : (half * 2 - i) % (half * 2)];
    const A = D[side === 0 ? 'l' : 'r'];
    const grid = [];
    for (let r = 0; r <= rowsUp; r++) grid.push(Array.from({ length: half + 1 }, (_, i) => pick(r, i)));
    // the leg's loop: round the outside from front to back, then home along the seam under the crotch
    const loop = [...grid[rowsUp], ...[...under].reverse()];
    const legs = [loop];
    for (let r = 1; r <= rowsDown; r++) {
      const t = r / rowsDown;
      const row = [];
      const z = forkZ + (hemZ - forkZ) * t;
      const c = mad(A.H, A.thigh, (A.H[2] - z) / -A.thigh[2]);
      for (let i = 0; i < round; i++) {
        const p0 = at(pos, loop[i]);
        const start = norm([p0[0] - c[0], p0[1] - c[1], 0]);
        const a0 = Math.atan2(start[1], start[0]);
        const dir = [Math.cos(a0), Math.sin(a0), 0];
        const skin = own(c, dir);
        const tube = Math.max(skin + 0.008 + 0.009 * t, 0.08 + 0.01 * t);
        const from0 = len([p0[0] - c[0], p0[1] - c[1], 0]);
        const q = from0 + (tube - from0) * smooth(0, 0.55, t);
        const p = [c[0] + dir[0] * q, c[1] + dir[1] * q, z];
        const keepOut = 0.004 + 0.006 * t;
        if ((side === 0 ? p[1] : -p[1]) < keepOut) p[1] = side === 0 ? keepOut : -keepOut;
        const zLine = p0[2] + (hemZ - p0[2]) * t;
        row.push(add3([p[0], p[1], zLine]));
      }
      legs.push(row);
    }
    halves.push({ grid, legs });
    const u0 = side * 0.5;
    const cell = (a, b, c, d, i, r0, r1, flip) => {
      const U = (k) => u0 + 0.01 + 0.48 * (k / round);
      const V = (z) => (z - hemZ) / total;
      const t = [];
      for (const [k, v] of [[i, r0], [i, r1], [i + 1, r1], [i + 1, r0]]) { t.push(uv.length / 2); uv.push(U(k), V(v)); }
      const v = [a, b, c, d];
      faces.push(flip ? { group: 'shorts', v: [v[0], v[3], v[2], v[1]], t: [t[0], t[3], t[2], t[1]] } : { group: 'shorts', v, t });
    };
    const zUp = (r) => waistZ + ((forkZ - waistZ) * r) / rowsUp;
    const zDown = (r) => forkZ + ((hemZ - forkZ) * r) / rowsDown;
    for (let r = 0; r < rowsUp; r++) for (let i = 0; i < half; i++) cell(grid[r][i], grid[r + 1][i], grid[r + 1][i + 1], grid[r][i + 1], i, zUp(r), zUp(r + 1), side === 1);
    for (let r = 0; r < rowsDown; r++) for (let i = 0; i < round; i++) { const j = (i + 1) % round; cell(legs[r][i], legs[r + 1][i], legs[r + 1][j], legs[r][j], i, zDown(r), zDown(r + 1), side === 1); }
  }
  // join the uv corners that are the same point of the pattern
  const seen = new Map();
  const uv2 = [];
  for (const f of faces) f.t = f.t.map((t) => {
    const k = `${uv[t * 2].toFixed(5)},${uv[t * 2 + 1].toFixed(5)}`;
    if (!seen.has(k)) { seen.set(k, uv2.length / 2); uv2.push(uv[t * 2], uv[t * 2 + 1]); }
    return seen.get(k);
  });
  // which leg each point belongs to: by the half of the pattern it is in (points on the middle line belong to both)
  const belongs = Array.from({ length: pos.length / 3 }, () => [0, 0]);
  faces.forEach((f) => { const side = uv2[f.t[0] * 2] + uv2[f.t[2] * 2] > 1 ? 1 : 0; for (const v of f.v) belongs[v][side] = 1; });
  const legShare = (p) => smooth(forkZ + 0.12, forkZ - 0.035, p[2]);
  const rows0 = belongs.map(([l, r], i) => { const q = legShare(at(pos, i)) / (l + r); return [0, 0, l * q, r * q, 0, 0]; });
  let m = subdivide({ pos: Float64Array.from(pos), uv: Float64Array.from(uv2), faces });
  m.shares = spread(rows0, m.from);
  const near = neighbours(m.faces, m.pos.length / 3);
  const ctx2 = { ...ctx, body: ctx.legsBody };
  m.pos = inflate(m, ctx2.body, near, (p) => 0.004 + 0.012 * smooth(forkZ, hemZ, p[2]), 5);
  const out = settle(ctx2, m, { hold: (p) => smooth(waistZ - 0.04, waistZ - 0.01, p[2]), gap: 0.004, ease: 1.012, bend: 0.14, squeeze: 0.45, steps: 120, sag: 0.03 }, 'shorts');
  const H = ctx.helper;
  const cloth = (w, p) => {
    for (const left of [true, false]) {
      const j = left ? ctx.J.hipL : ctx.J.hipR;
      const f = smooth(forkZ + 0.01, hemZ + 0.1, p[2]);
      w[H(6, left)] += w[j] * f;
      w[j] *= 1 - f;
    }
  };
  const done = dress(ctx, out, 1, cloth);
  done.hemZ = hemZ;
  return done;
}

/** A dark lining a little way up each leg of the shorts, from the cloth to the thigh, so nobody sees into an empty tube. */
export function buildLining(ctx, shorts) {
  const { D } = ctx;
  const N = 20;
  const tree = new TriTree(shorts.standing, triangles(shorts.faces));
  const pos = [];
  const rows = [];
  const faces = [];
  for (const side of ['l', 'r']) {
    const A = D[side];
    const z = shorts.hemZ + 0.035;
    const c = mad(A.H, A.thigh, (A.H[2] - z) / -A.thigh[2]);
    const b = pos.length / 3;
    // the hem sits higher between the legs: go up until there is cloth all round
    const lift = Array.from({ length: N }, (_, i) => {
      const a = (i / N) * Math.PI * 2;
      for (let up = 0; up < 0.1; up += 0.005) {
        const d = tree.ray([c[0], c[1], z + up - 0.018], [Math.cos(a), Math.sin(a), 0], 0.17);
        if (d !== Infinity) return up;
      }
      return 0.1;
    });
    for (let r = 0; r < 4; r++) for (let i = 0; i < N; i++) lift[i] = Math.max(lift[i], (lift[(i + 1) % N] + lift[(i + N - 1) % N]) / 2);
    for (let k = 0; k < 2; k++)
      for (let i = 0; i < N; i++) {
        const a = (i / N) * Math.PI * 2;
        const dir = [Math.cos(a), Math.sin(a), 0];
        let q;
        if (k === 0) {
          const at0 = [c[0], c[1], z + lift[i]];
          const d = tree.ray(at0, dir, 0.17);
          q = mad(at0, dir, Math.max(0.03, (d === Infinity ? 0.075 : d) - 0.013));
        } else {
          q = mad([c[0], c[1], z + lift[i] + 0.02], dir, Math.min(0.1, ctx.legsTree.ray(c, dir, 0.16)) - 0.004);
        }
        pos.push(...q);
        const w = new Float64Array(ctx.boneCount);
        const j = side === 'l' ? ctx.J.hipL : ctx.J.hipR;
        w[k === 0 ? ctx.helper(6, side === 'l') : j] = 1;
        rows.push(w);
      }
    for (let i = 0; i < N; i++) { const j = (i + 1) % N; faces.push({ group: 'lining', v: [b + i, b + N + i, b + N + j, b + j], t: [0, 0, 0, 0] }); }
  }
  return { kind: 'lining', pos: ctx.fromDrape(Float64Array.from(pos), rows), faces, rows, uv: new Float64Array([0.5, 0.5]) };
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
    const N = 22;
    const rows = [];
    // [share of the shin from the knee, extra thickness]
    const spec = [[0.185, -0.001], [0.178, 0.0035], [0.183, 0.0062], [0.2, 0.0066], [0.235, 0.0064], [0.243, 0.0044]];
    for (let i = 1; i <= 11; i++) spec.push([0.243 + (i / 11) * 0.79, 0.0042]);
    for (const [u, off] of spec) {
      const c = mad(K, l.shin, u * L);
      const ring = [];
      for (let j = 0; j < N; j++) {
        const a = (j / N) * Math.PI * 2;
        const dir = add(mul(front, Math.cos(a)), mul(left, Math.sin(a)));
        // from outside in: the first skin met is the outside of this leg
        const hit = ctx.bindTree.ray(mad(c, dir, 0.11), mul(dir, -1), 0.11);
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


/**
 * Sculpted folds to borrow: MakeHuman's CC0 shirt and trousers (male_casualsuit06) carry a hand-made relief of creases. The
 * garment is put on the same body in the same standing pose; `ask(p, part)` gives the lean of the relief nearest a point, as
 * a vector, to add to our own cloth's. `pictures` is that relief's pixels, sharp for the shirt and softened for the shorts
 * (the trousers are jeans: their folds are wanted, their seams and pockets are not): { data, width, height }, three bytes each.
 */
export function borrowedFolds(ctx, pictures) {
  const dir = join(ctx.packs, 'sys/x/clothes/male_casualsuit06');
  const part = (top) => {
    const g = garment(ctx, dir, (ps, pos) => ps.find((p) => p.some((f) => f.v.some((v) => pos[v * 3 + 2] > 0.5)) === top));
    const pos = ctx.toDrape(g.pos, g.rows.map((r, i) => ctx.fit.weigh(at(g.pos, i), asShares(r))));
    const sp = splitByUv(g.uv, g.faces);
    const P = new Float64Array(sp.src.length * 3);
    sp.src.forEach((v, i) => put(P, i, at(pos, v)));
    const low = Math.min(...Array.from({ length: P.length / 3 }, (_, i) => P[i * 3 + 2]));
    return { sp, P, tree: new TriTree(P, sp.idx), low };
  };
  const parts = { shirt: part(true), shorts: part(false) };
  const { width, height } = pictures.shirt;
  const px = (picture, x, y, c) => picture.data[(clamp(y, 0, picture.height - 1) * picture.width + clamp(x, 0, picture.width - 1)) * 3 + c] / 127.5 - 1;
  return {
    low: parts.shirt.low,
    ask(p, kind) {
      const g = parts[kind];
      const hit = g.tree.nearest(p, 0.08);
      if (!hit) return [0, 0, 0];
      const [a, b, c] = [0, 1, 2].map((k) => g.sp.idx[hit.t * 3 + k]);
      const uv = [0, 1].map((k) => g.sp.uv[a * 2 + k] * hit.b[0] + g.sp.uv[b * 2 + k] * hit.b[1] + g.sp.uv[c * 2 + k] * hit.b[2]);
      const [x, y] = [uv[0] * width - 0.5, (1 - uv[1]) * height - 0.5];
      const [x0, y0] = [Math.floor(x), Math.floor(y)];
      const [fx, fy] = [x - x0, y - y0];
      const pic = pictures[kind];
      const get = (ch) => (px(pic, x0, y0, ch) * (1 - fx) + px(pic, x0 + 1, y0, ch) * fx) * (1 - fy) + (px(pic, x0, y0 + 1, ch) * (1 - fx) + px(pic, x0 + 1, y0 + 1, ch) * fx) * fy;
      const e1 = sub(at(g.P, b), at(g.P, a));
      const e2 = sub(at(g.P, c), at(g.P, a));
      const [u1, v1, u2, v2] = [g.sp.uv[b * 2] - g.sp.uv[a * 2], g.sp.uv[b * 2 + 1] - g.sp.uv[a * 2 + 1], g.sp.uv[c * 2] - g.sp.uv[a * 2], g.sp.uv[c * 2 + 1] - g.sp.uv[a * 2 + 1]];
      const det = u1 * v2 - u2 * v1 || 1e-12;
      const T = norm(mul(mad(mul(e1, v2), e2, -v1), 1 / det));
      const B = norm(mul(mad(mul(e2, u1), e1, -u2), 1 / det));
      const z = Math.max(0.35, get(2));
      return add(mul(T, get(0) / z), mul(B, get(1) / z));
    },
  };
}
