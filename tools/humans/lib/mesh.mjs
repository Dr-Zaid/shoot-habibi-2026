/** Mesh work for the build: pieces, welding by uv, subdivision, a triangle tree (closest point and rays), smoothing. */
import { MeshoptSimplifier } from 'meshoptimizer';
import { at, cross, dot, len, mix, norm, sub } from './vec.mjs';

/** Split faces into connected pieces (by shared vertex), biggest first. */
export function pieces(faces, count) {
  const p = Int32Array.from({ length: count }, (_, i) => i);
  const find = (x) => {
    while (p[x] !== x) x = p[x] = p[p[x]];
    return x;
  };
  for (const f of faces) for (const v of f.v) p[find(v)] = find(f.v[0]);
  const by = new Map();
  for (const f of faces) {
    const r = find(f.v[0]);
    if (!by.has(r)) by.set(r, []);
    by.get(r).push(f);
  }
  return [...by.values()].sort((a, b) => b.length - a.length);
}

/** Keep only the vertices these faces use. Returns faces with new numbers and the old number of each new vertex. */
export function compact(faces) {
  const map = new Map();
  const from = [];
  const out = faces.map((f) => ({
    ...f,
    v: f.v.map((v) => {
      if (!map.has(v)) {
        map.set(v, from.length);
        from.push(v);
      }
      return map.get(v);
    }),
  }));
  return { faces: out, from };
}

/** One vertex for every (position, uv) pair: what a graphics card needs. */
export function splitByUv(uv, faces) {
  const key = new Map();
  const src = [];
  const outUv = [];
  const idx = [];
  const get = (v, t) => {
    const k = `${v}/${t}`;
    let i = key.get(k);
    if (i === undefined) {
      i = src.length;
      key.set(k, i);
      src.push(v);
      outUv.push(uv[t * 2], uv[t * 2 + 1]);
    }
    return i;
  };
  for (const f of faces) {
    const c = f.v.map((v, k) => get(v, f.t[k]));
    for (let k = 2; k < c.length; k++) idx.push(c[0], c[k - 1], c[k]);
  }
  return { src, uv: outUv, idx };
}

export const triangles = (faces) => {
  const o = [];
  for (const f of faces) for (let k = 2; k < f.v.length; k++) o.push(f.v[0], f.v[k - 1], f.v[k]);
  return o;
};

/**
 * Split every face into four (a triangle into three), positions and uvs alike, rounding the shape off a little
 * (Catmull-Clark positions; borders stay borders). The first vertices keep their numbers.
 */
export function subdivide(mesh) {
  const { pos, uv, faces } = mesh;
  const nv = pos.length / 3;
  const P = [...pos];
  const from = Array.from({ length: nv }, (_, i) => [i]); // which corners each new point came from
  const T = [...uv];
  const edge = new Map();
  const tEdge = new Map();
  const ek = (a, b) => (a < b ? a * 1e6 + b : b * 1e6 + a);
  const fc = faces.map((f) => {
    const c = [0, 0, 0];
    for (const v of f.v) for (let a = 0; a < 3; a++) c[a] += pos[v * 3 + a] / f.v.length;
    return c;
  });
  faces.forEach((f, i) => {
    for (let k = 0; k < f.v.length; k++) {
      const e = ek(f.v[k], f.v[(k + 1) % f.v.length]);
      if (!edge.has(e)) edge.set(e, { a: f.v[k], b: f.v[(k + 1) % f.v.length], f: [] });
      edge.get(e).f.push(i);
    }
  });
  // moved corners
  const fSum = new Float64Array(nv * 3);
  const eSum = new Float64Array(nv * 3);
  const bSum = new Float64Array(nv * 3);
  const val = new Float64Array(nv);
  const eCount = new Float64Array(nv);
  const bCount = new Float64Array(nv);
  faces.forEach((f, i) => {
    for (const v of f.v) {
      val[v]++;
      for (let a = 0; a < 3; a++) fSum[v * 3 + a] += fc[i][a];
    }
  });
  for (const e of edge.values()) {
    const m = mix(at(pos, e.a), at(pos, e.b), 0.5);
    for (const v of [e.a, e.b]) {
      eCount[v]++;
      for (let a = 0; a < 3; a++) eSum[v * 3 + a] += m[a];
      if (e.f.length < 2) {
        bCount[v]++;
        for (let a = 0; a < 3; a++) bSum[v * 3 + a] += m[a];
      }
    }
  }
  for (let v = 0; v < nv; v++)
    for (let a = 0; a < 3; a++) {
      const p = pos[v * 3 + a];
      if (bCount[v] === 2) P[v * 3 + a] = 0.5 * p + 0.25 * bSum[v * 3 + a];
      else if (!bCount[v] && val[v] > 2) {
        const n = val[v];
        P[v * 3 + a] = (fSum[v * 3 + a] / n + (2 * eSum[v * 3 + a]) / eCount[v] + (n - 3) * p) / n;
      }
    }
  // new points on edges and in faces
  for (const e of edge.values()) {
    e.id = P.length / 3;
    from.push([e.a, e.b]);
    const m = mix(at(pos, e.a), at(pos, e.b), 0.5);
    if (e.f.length === 2) {
      const g = mix(fc[e.f[0]], fc[e.f[1]], 0.5);
      P.push(...mix(m, g, 0.5));
    } else P.push(...m);
  }
  const out = [];
  faces.forEach((f, i) => {
    const n = f.v.length;
    const c = P.length / 3;
    P.push(...fc[i]);
    from.push([...f.v]);
    const tc = T.length / 2;
    let u = 0;
    let w = 0;
    for (const t of f.t) {
      u += uv[t * 2] / n;
      w += uv[t * 2 + 1] / n;
    }
    T.push(u, w);
    const te = f.t.map((t, k) => {
      const t2 = f.t[(k + 1) % n];
      const kk = ek(t, t2);
      if (!tEdge.has(kk)) {
        tEdge.set(kk, T.length / 2);
        T.push((uv[t * 2] + uv[t2 * 2]) / 2, (uv[t * 2 + 1] + uv[t2 * 2 + 1]) / 2);
      }
      return tEdge.get(kk);
    });
    for (let k = 0; k < n; k++) {
      const e0 = edge.get(ek(f.v[k], f.v[(k + 1) % n])).id;
      const e1 = edge.get(ek(f.v[(k + n - 1) % n], f.v[k])).id;
      out.push({ group: f.group, v: [f.v[k], e0, c, e1], t: [f.t[k], te[k], tc, te[(k + n - 1) % n]] });
    }
  });
  return { pos: Float64Array.from(P), uv: Float64Array.from(T), faces: out, from };
}

/** Vertex neighbours along face edges. */
export function neighbours(faces, count) {
  const s = Array.from({ length: count }, () => new Set());
  for (const f of faces)
    for (let k = 0; k < f.v.length; k++) {
      const a = f.v[k];
      const b = f.v[(k + 1) % f.v.length];
      s[a].add(b);
      s[b].add(a);
    }
  return s.map((x) => [...x]);
}

/** Average each vertex's row of numbers with its neighbours', `times` over. */
export function smoothRows(rows, near, times, amount = 0.5) {
  let cur = rows;
  for (let t = 0; t < times; t++)
    cur = cur.map((r, i) => {
      const n = near[i];
      if (!n.length) return r;
      return r.map((v, k) => v + amount * (n.reduce((q, j) => q + cur[j][k], 0) / n.length - v));
    });
  return cur;
}

/** A tree over triangles: nearest surface point, and whether a ray is blocked. */
export class TriTree {
  constructor(pos, idx) {
    this.pos = pos;
    this.idx = idx;
    const n = idx.length / 3;
    this.order = Int32Array.from({ length: n }, (_, i) => i);
    const cen = new Float64Array(n * 3);
    for (let t = 0; t < n; t++) for (let a = 0; a < 3; a++) cen[t * 3 + a] = (pos[idx[t * 3] * 3 + a] + pos[idx[t * 3 + 1] * 3 + a] + pos[idx[t * 3 + 2] * 3 + a]) / 3;
    this.nodes = [];
    const build = (lo, hi) => {
      const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      for (let i = lo; i < hi; i++)
        for (let c = 0; c < 3; c++)
          for (let a = 0; a < 3; a++) {
            const v = pos[idx[this.order[i] * 3 + c] * 3 + a];
            if (v < box[a]) box[a] = v;
            if (v > box[a + 3]) box[a + 3] = v;
          }
      const node = { box, lo, hi, l: -1, r: -1 };
      const id = this.nodes.push(node) - 1;
      if (hi - lo > 4) {
        const d = [box[3] - box[0], box[4] - box[1], box[5] - box[2]];
        const ax = d.indexOf(Math.max(...d));
        const part = Array.from(this.order.subarray(lo, hi)).sort((p, q) => cen[p * 3 + ax] - cen[q * 3 + ax] || p - q);
        this.order.set(part, lo);
        const mid = (lo + hi) >> 1;
        node.l = build(lo, mid);
        node.r = build(mid, hi);
      }
      return id;
    };
    build(0, n);
  }

  /** Nearest point on the surface within `max`: { d, t (triangle), b (barycentric), p } or null. */
  nearest(p, max = Infinity) {
    let best = max * max;
    let hit = null;
    const boxD = (b) => {
      let d = 0;
      for (let a = 0; a < 3; a++) {
        const v = p[a] < b[a] ? b[a] - p[a] : p[a] > b[a + 3] ? p[a] - b[a + 3] : 0;
        d += v * v;
      }
      return d;
    };
    const stack = [0];
    while (stack.length) {
      const nd = this.nodes[stack.pop()];
      if (boxD(nd.box) >= best) continue;
      if (nd.l >= 0) {
        const dl = boxD(this.nodes[nd.l].box);
        const dr = boxD(this.nodes[nd.r].box);
        if (dl < dr) stack.push(nd.r, nd.l);
        else stack.push(nd.l, nd.r);
        continue;
      }
      for (let i = nd.lo; i < nd.hi; i++) {
        const t = this.order[i];
        const A = at(this.pos, this.idx[t * 3]);
        const B = at(this.pos, this.idx[t * 3 + 1]);
        const C = at(this.pos, this.idx[t * 3 + 2]);
        const b = closestBary(p, A, B, C);
        const q = [0, 1, 2].map((a) => A[a] * b[0] + B[a] * b[1] + C[a] * b[2]);
        const e = sub(p, q);
        const d = dot(e, e);
        if (d < best) {
          best = d;
          hit = { t, b, p: q };
        }
      }
    }
    if (hit) hit.d = Math.sqrt(best);
    return hit;
  }

  /** Distance along a ray to the first triangle, or Infinity. */
  ray(o, dir, max = Infinity, firstOnly = false) {
    let best = max;
    const inv = [1 / dir[0], 1 / dir[1], 1 / dir[2]];
    const stack = [0];
    let found = Infinity;
    while (stack.length) {
      const nd = this.nodes[stack.pop()];
      let t0 = 0;
      let t1 = best;
      for (let a = 0; a < 3; a++) {
        let x = (nd.box[a] - o[a]) * inv[a];
        let y = (nd.box[a + 3] - o[a]) * inv[a];
        if (x > y) [x, y] = [y, x];
        if (x > t0) t0 = x;
        if (y < t1) t1 = y;
      }
      if (!(t0 <= t1)) continue;
      if (nd.l >= 0) {
        stack.push(nd.l, nd.r);
        continue;
      }
      for (let i = nd.lo; i < nd.hi; i++) {
        const t = this.order[i];
        const A = at(this.pos, this.idx[t * 3]);
        const e1 = sub(at(this.pos, this.idx[t * 3 + 1]), A);
        const e2 = sub(at(this.pos, this.idx[t * 3 + 2]), A);
        const pv = cross(dir, e2);
        const det = dot(e1, pv);
        if (Math.abs(det) < 1e-14) continue;
        const tv = sub(o, A);
        const u = dot(tv, pv) / det;
        if (u < 0 || u > 1) continue;
        const qv = cross(tv, e1);
        const v = dot(dir, qv) / det;
        if (v < 0 || u + v > 1) continue;
        const d = dot(e2, qv) / det;
        if (d > 1e-6 && d < best) {
          best = d;
          found = d;
          if (firstOnly) return d;
        }
      }
    }
    return found;
  }

  faceNormal(t) {
    const A = at(this.pos, this.idx[t * 3]);
    return norm(cross(sub(at(this.pos, this.idx[t * 3 + 1]), A), sub(at(this.pos, this.idx[t * 3 + 2]), A)));
  }
}

function closestBary(p, a, b, c) {
  const ab = sub(b, a);
  const ac = sub(c, a);
  const ap = sub(p, a);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return [1, 0, 0];
  const bp = sub(p, b);
  const d3 = dot(ab, bp);
  const d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return [0, 1, 0];
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return [1 - v, v, 0];
  }
  const cp = sub(p, c);
  const d5 = dot(ab, cp);
  const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return [0, 0, 1];
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return [1 - w, 0, w];
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return [0, 1 - w, w];
  }
  const den = 1 / (va + vb + vc);
  return [1 - vb * den - vc * den, vb * den, vc * den];
}

/**
 * How open each point is to the sky and the surroundings, 0 to 1: rays over the half sphere round its normal, blocked
 * within `reach`. Rays are the same fixed spiral for every point, so the result never changes between builds.
 */
export function openness(tree, pos, nrm, { rays = 48, reach = 0.25, lift = 0.0015 } = {}) {
  const out = new Float32Array(pos.length / 3);
  const dirs = [];
  for (let i = 0; i < rays; i++) {
    const r = Math.sqrt((i + 0.5) / rays);
    const a = i * 2.399963;
    dirs.push([r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)]);
  }
  for (let i = 0; i < out.length; i++) {
    const n = at(nrm, i);
    const t = norm(Math.abs(n[2]) < 0.9 ? cross([0, 0, 1], n) : cross([1, 0, 0], n));
    const b = cross(n, t);
    const o = at(pos, i).map((v, a) => v + n[a] * lift);
    let open = 0;
    for (const d of dirs) {
      const w = [0, 1, 2].map((a) => t[a] * d[0] + b[a] * d[1] + n[a] * d[2]);
      const hit = tree.ray(o, w, reach, false);
      open += hit === Infinity ? 1 : (hit / reach) ** 1.5 * 0.8;
    }
    out[i] = open / rays;
  }
  return out;
}
export { len };

/** Rows of numbers for a subdivided mesh: each new point takes the average of the corners it came from. */
export const spread = (rows, from) => from.map((c) => rows[0].map((_, k) => c.reduce((q, v) => q + rows[v][k], 0) / c.length));

/**
 * Fewer triangles for the same shape: meshoptimizer's simplifier, which keeps outlines and picture seams. Takes and gives a
 * { src, uv, idx } list as splitByUv makes it, with positions and normals by source vertex.
 */
export async function lighten(split, pos, nrm, target, { lock = () => false, uvWeight = 1, nrmWeight = 0.35, error = 0.03, edges = false } = {}) {
  await MeshoptSimplifier.ready;
  const n = split.src.length;
  const p = new Float32Array(n * 3);
  const a = new Float32Array(n * 5);
  const locks = new Uint8Array(n);
  split.src.forEach((v, i) => {
    for (let k = 0; k < 3; k++) { p[i * 3 + k] = pos[v * 3 + k]; a[i * 5 + k] = nrm[v * 3 + k]; }
    a[i * 5 + 3] = split.uv[i * 2];
    a[i * 5 + 4] = split.uv[i * 2 + 1];
    locks[i] = lock(v, i) ? 1 : 0;
  });
  const [idx] = MeshoptSimplifier.simplifyWithAttributes(Uint32Array.from(split.idx), p, 3, a, 5, [nrmWeight, nrmWeight, nrmWeight, uvWeight, uvWeight], locks, target * 3, error, edges ? ['LockBorder'] : []);
  const map = new Map();
  const out = { src: [], uv: [], idx: [] };
  for (const i of idx) {
    if (!map.has(i)) { map.set(i, out.src.length); out.src.push(split.src[i]); out.uv.push(split.uv[i * 2], split.uv[i * 2 + 1]); }
    out.idx.push(map.get(i));
  }
  return out;
}

/**
 * A lighter triangle list over the very same points (meshoptimizer's simplifier only ever drops points, it makes none), so every
 * distance version of a body shares its points, its bones' shares and its pictures. All lists are per drawn point.
 */
export async function fewer(idx, pos, nrm, uv, target, { lock = () => false, uvWeight = 0.5, nrmWeight = 0.35, error = 0.05, flags = [], keepApart = null } = {}) {
  await MeshoptSimplifier.ready;
  const n = pos.length / 3;
  const W = keepApart ? 6 : 5; // `keepApart`: a number a point; points with different ones are never merged (a sleeve and the chest)
  const a = new Float32Array(n * W);
  const locks = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) a[i * W + k] = nrm[i * 3 + k];
    a[i * W + 3] = uv[i * 2];
    a[i * W + 4] = uv[i * 2 + 1];
    if (keepApart) a[i * W + 5] = keepApart[i];
    locks[i] = lock(i) ? 1 : 0;
  }
  const [out] = MeshoptSimplifier.simplifyWithAttributes(Uint32Array.from(idx), Float32Array.from(pos), 3, a, W, [nrmWeight, nrmWeight, nrmWeight, uvWeight, uvWeight, ...(keepApart ? [4] : [])], locks, target * 3, error, flags);
  return [...out];
}
/** The same list with points renumbered into drawing order (unused ones last, or dropped), for the packer. */
export function useOrder(lists, count) {
  const map = new Int32Array(count).fill(-1);
  const from = [];
  for (const l of lists) for (const v of l) if (map[v] < 0) { map[v] = from.length; from.push(v); }
  return { map, from };
}
