/**
 * A small cloth drape: the garment starts a little too big round the body, then falls, folds and settles on it. Position
 * based: each step pulls every edge back to its cut length, keeps the cloth out of the body, and damps. Fixed steps and
 * fixed order, so the same garment always falls the same way.
 */
import { at, dot, len, mad, norm, put, sub } from './vec.mjs';

export function drape(mesh, body, o) {
  const n = mesh.pos.length / 3;
  const P = Float64Array.from(mesh.pos);
  const V = new Float64Array(P.length);
  const cut = o.level ?? mesh.pos;
  const edges = [];
  const seen = new Set();
  const addEdge = (a, b, stiff, k) => {
    const key = a < b ? a * 1e6 + b : b * 1e6 + a;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push([a, b, len(sub(at(o.cut ?? mesh.pos, a), at(o.cut ?? mesh.pos, b))) * k, stiff]);
  };
  const ease = o.ease ?? 1.03;
  for (const f of mesh.faces) for (let k = 0; k < f.v.length; k++) addEdge(f.v[k], f.v[(k + 1) % f.v.length], 1, ease);
  for (const f of mesh.faces) if (f.v.length === 4) { addEdge(f.v[0], f.v[2], 0.35, ease); addEdge(f.v[1], f.v[3], 0.35, ease); }
  // bending: keep points two edges apart from folding shut
  const near = Array.from({ length: n }, () => []);
  for (const [a, b, , s] of edges) if (s === 1) { near[a].push(b); near[b].push(a); }
  for (let v = 0; v < n; v++) {
    const nb = near[v];
    if (nb.length !== 4) continue;
    // the two pairs that are most nearly opposite
    const p = at(mesh.pos, v);
    const d = nb.map((q) => norm(sub(at(mesh.pos, q), p)));
    let best = [0, 1];
    let bd = 2;
    for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) { const c = dot(d[i], d[j]); if (c < bd) { bd = c; best = [i, j]; } }
    const other = [0, 1, 2, 3].filter((i) => !best.includes(i));
    addEdge(nb[best[0]], nb[best[1]], o.bend ?? 0.12, 1);
    addEdge(nb[other[0]], nb[other[1]], o.bend ?? 0.12, 1);
  }
  const hold = o.hold ?? (() => 0); // 0 free, 1 pinned
  const h = Array.from({ length: n }, (_, i) => hold(at(P, i), i));
  const gap = o.gap ?? 0.006;
  const steps = o.steps ?? 160;
  const plane = new Array(n).fill(null);
  const dt = 1 / 60;
  for (let s = 0; s < steps; s++) {
    const g = (o.gravity ?? 9.8) * dt * dt;
    const damp = s > steps * 0.6 ? 0.86 : 0.94;
    const prev = Float64Array.from(P);
    for (let i = 0; i < n; i++) {
      if (h[i] >= 1) continue;
      for (let a = 0; a < 3; a++) P[i * 3 + a] += V[i * 3 + a] * damp * (1 - h[i]);
      P[i * 3 + 2] -= g * (1 - h[i]);
    }
    if (s % 3 === 0)
      for (let i = 0; i < n; i++) {
        const p = at(P, i);
        const hit = body.nearest(p, 0.06);
        if (!hit) { plane[i] = null; continue; }
        const N = body.smoothNormal ? body.smoothNormal(hit) : body.faceNormal(hit.t);
        plane[i] = [hit.p, N];
      }
    for (let it = 0; it < (o.iterations ?? 10); it++) {
      const flip = (s + it) % 2 === 1;
      for (let e0 = 0; e0 < edges.length; e0++) {
        const e = edges[flip ? edges.length - 1 - e0 : e0];
        const [a, b, L, k] = e;
        const dx = P[b * 3] - P[a * 3];
        const dy = P[b * 3 + 1] - P[a * 3 + 1];
        const dz = P[b * 3 + 2] - P[a * 3 + 2];
        const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
        let c = ((l - L) / l) * k;
        if (l < L) c *= o.squeeze ?? 0.6; // cloth resists stretching more than squeezing: that is what makes folds
        const wa = 1 - h[a];
        const wb = 1 - h[b];
        const w = wa + wb;
        if (w <= 0) continue;
        const ka = (c * wa) / w;
        const kb = (c * wb) / w;
        P[a * 3] += dx * ka; P[a * 3 + 1] += dy * ka; P[a * 3 + 2] += dz * ka;
        P[b * 3] -= dx * kb; P[b * 3 + 1] -= dy * kb; P[b * 3 + 2] -= dz * kb;
      }
      // real cloth hardly stretches under its own weight; this quick method would let it, so no point may sink far below its cut
      if (o.sag !== undefined) for (let i = 0; i < n; i++) P[i * 3 + 2] = Math.max(P[i * 3 + 2], cut[i * 3 + 2] - o.sag);
      for (let i = 0; i < n; i++) {
        const q = plane[i];
        if (!q) continue;
        const d = (P[i * 3] - q[0][0]) * q[1][0] + (P[i * 3 + 1] - q[0][1]) * q[1][1] + (P[i * 3 + 2] - q[0][2]) * q[1][2];
        if (d < gap) {
          const m = gap - d;
          for (let a = 0; a < 3; a++) P[i * 3 + a] += q[1][a] * m;
          // rub: what touches the body mostly stays where it was
          for (let a = 0; a < 3; a++) P[i * 3 + a] += (prev[i * 3 + a] - P[i * 3 + a]) * (o.rub ?? 0.12);
        }
      }
    }
    for (let i = 0; i < P.length; i++) {
      V[i] = P[i] - prev[i];
      const m = 0.02;
      if (V[i] > m) V[i] = m;
      else if (V[i] < -m) V[i] = -m;
    }
  }
  return P;
}

/** Push a garment clear of the body before it falls: every point at least `room(p)` metres off the skin. */
export function inflate(mesh, body, near, room, rounds = 12) {
  const P = Float64Array.from(mesh.pos);
  const n = P.length / 3;
  for (let r = 0; r < rounds; r++) {
    for (let i = 0; i < n; i++) {
      const p = at(P, i);
      const hit = body.nearest(p, 0.12);
      if (!hit) continue;
      const N = body.smoothNormal ? body.smoothNormal(hit) : body.faceNormal(hit.t);
      const d = dot(sub(p, hit.p), N);
      const want = room(p);
      if (d < want) put(P, i, mad(p, N, (want - d) * 0.8));
    }
    const Q = Float64Array.from(P);
    for (let i = 0; i < n; i++) {
      const nb = near[i];
      if (nb.length < 4) continue;
      for (let a = 0; a < 3; a++) {
        let m = 0;
        for (const j of nb) m += Q[j * 3 + a];
        P[i * 3 + a] = Q[i * 3 + a] + 0.5 * (m / nb.length - Q[i * 3 + a]);
      }
    }
  }
  return P;
}
