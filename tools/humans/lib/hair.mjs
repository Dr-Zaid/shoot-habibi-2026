/**
 * Hair made here: strips of drawn strands ("cards") rooted on the scalp, combed from the crown, long on top and short at
 * the sides, plus the hairline that the skin painter uses to darken the scalp under them. Same seed, same haircut.
 */
import { add, at, clamp, cross, dot, len, mad, mix, mul, norm, rng, smooth, sub } from './vec.mjs';

/** How far a point of the head (measured from the head's centre) is inside the hairline, in metres; below 0 is bare skin. */
export function insideHairline(q) {
  const th = Math.atan2(Math.abs(q[1]), q[0] + 0.012);
  const line = [
    [0, 0.0735], [0.35, 0.073], [0.62, 0.0725], [0.82, 0.065], [0.98, 0.05], [1.1, 0.033], [1.22, 0.014], [1.35, 0.0], [1.55, -0.004],
    [1.75, -0.006], [2.0, -0.02], [2.3, -0.042], [2.7, -0.054], [3.15, -0.057],
  ];
  // distance to the line itself, unrolled round the head, so the edge is equally soft wherever it turns
  const R = 0.085;
  let near = 9;
  let height = line[line.length - 1][1];
  for (let i = 1; i < line.length; i++) {
    const [a, A] = line[i - 1];
    const [b, B] = line[i];
    const d = [(b - a) * R, B - A];
    const t = clamp(((th - a) * R * d[0] + (q[2] - A) * d[1]) / (d[0] * d[0] + d[1] * d[1]), 0, 1);
    near = Math.min(near, Math.hypot((th - a) * R - t * d[0], q[2] - A - t * d[1]));
    if (th >= a && th <= b) height = A + ((th - a) / (b - a)) * (B - A);
  }
  return q[2] >= height ? near : -near;
}

/** 0 at the faded sides and nape, 1 on top. */
export const topness = (q) => smooth(0.034, 0.09, q[2] + 0.35 * clamp(Math.abs(q[0] + 0.005) - 0.04, 0, 0.05));

export function growHair(ctx, head, o) {
  const { pos, nrm, idx, centre } = head;
  const rand = rng(o.seed);
  const out = { pos: [], nrm: [], uv: [], col: [], idx: [] };
  // pick roots evenly over the scalp's area
  const area = [];
  let total = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = at(pos, idx[t]);
    const A = len(cross(sub(at(pos, idx[t + 1]), a), sub(at(pos, idx[t + 2]), a))) / 2;
    const c = sub(mul(add(add(a, at(pos, idx[t + 1])), at(pos, idx[t + 2])), 1 / 3), centre);
    const inside = insideHairline(c);
    const ear = Math.abs(c[1]) > 0.086 && c[2] < 0.04;
    const top = topness(c);
    const want = inside > -0.004 && !ear ? A * o.density * smooth(0.02, 0.4, top) : 0;
    total += want;
    area.push(total);
  }
  const whorl = [-0.052, 0.012, 0.105];
  const count = Math.round(total);
  for (let n = 0; n < count; n++) {
    const r = ((n + rand()) / count) * total;
    let lo = 0;
    let hi = area.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (area[m] < r) lo = m + 1;
      else hi = m;
    }
    const t = lo * 3;
    let u = rand();
    let v = rand();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const w = [1 - u - v, u, v];
    const P = [0, 0, 0];
    let N = [0, 0, 0];
    for (let k = 0; k < 3; k++) for (let a = 0; a < 3; a++) {
      P[a] += w[k] * pos[idx[t + k] * 3 + a];
      N[a] += w[k] * nrm[idx[t + k] * 3 + a];
    }
    N = norm(N);
    const q = sub(P, centre);
    const inside = insideHairline(q);
    if (inside < 0.001 + rand() * 0.004) continue;
    const top = topness(q);
    // comb: away from the crown, down at the sides and back, forwards and a little across on top
    const away = norm(sub(q, whorl));
    const front = smooth(-0.02, 0.06, q[0]) * top;
    let flow = add(mul(away, 1 - 0.5 * front), [0.75 * front, 0.28 * front, 0]);
    flow = add(flow, [-0.25 * (1 - top) * smooth(0.02, -0.06, q[0]), 0, -1.1 * (1 - top)]);
    flow = add(flow, [(rand() - 0.5) * 0.5, (rand() - 0.5) * 0.5, (rand() - 0.5) * 0.3]);
    let d = norm(mad(flow, N, -dot(flow, N)));
    const edge = smooth(0, 0.016, inside);
    const L = (o.sideLength + (o.topLength - o.sideLength) * top ** 1.9) * (0.72 + 0.5 * rand()) * (0.55 + 0.45 * edge);
    const fringe = smooth(0.045, 0.085, q[0]) * top; // the front stands up
    const lift = (0.04 + 0.26 * top + 0.5 * fringe) * (0.7 + 0.6 * rand());
    const width = (o.cardWidth * (0.42 + 0.58 * top)) * (0.8 + 0.4 * rand());
    const side = norm(cross(N, d));
    const segs = top > 0.6 ? 4 : top > 0.3 ? 3 : 2;
    const strip = Math.floor(rand() * 4);
    const tipOnly = 0.6 * (1 - top); // short hairs are drawn with the thin ends of the strands
    const shade = 0.78 + 0.44 * rand();
    let p = mad(P, N, -0.0012);
    let dir = norm(mad(d, N, lift));
    const base = out.pos.length / 3;
    for (let s = 0; s <= segs; s++) {
      const f = s / segs;
      const ww = width * (s === 0 ? 0.85 : 1) * 0.5;
      const nn = norm(mad(N, dir, 0.35)); // lit like the head it grows on, so the mass reads as one
      for (const e of [-1, 1]) {
        out.pos.push(...mad(p, side, e * ww));
        out.nrm.push(...norm(mad(nn, side, e * 0.35)));
        out.uv.push((strip + (e < 0 ? 0.03 : 0.97)) / 4, tipOnly + (1 - tipOnly) * f);
        out.col.push(shade * (0.62 + 0.38 * smooth(0, 0.5, f)), shade, shade);
      }
      if (s < segs) {
        const step = L / segs;
        p = mad(p, dir, step);
        // bends over towards the comb, and keeps clear of the scalp
        const c = sub(p, centre);
        const n2 = norm([c[0] / 0.0098, c[1] / 0.0062, c[2] / 0.0135]);
        dir = norm(add(mul(dir, 1), mad(mul(d, 0.34), n2, -0.16 * top + 0.02)));
        const hit = ctx.body.nearest(p, 0.02);
        if (hit) {
          const hn = ctx.body.smoothNormal(hit);
          const h = dot(sub(p, hit.p), hn);
          const min = 0.0008 + 0.0035 * f * top;
          if (h < min) p = mad(p, hn, min - h);
        }
      }
    }
    for (let s = 0; s < segs; s++) {
      const b = base + s * 2;
      out.idx.push(b, b + 1, b + 3, b, b + 3, b + 2);
    }
  }
  return out;
}

/** The strand picture: four strips of drawn hairs, root at the bottom. Returns RGBA bytes (grey hairs on nothing). */
export function drawStrands(W, H, seed) {
  const rand = rng(seed);
  const px = new Float32Array(W * H * 2); // light, cover
  const strip = W / 4;
  for (let s = 0; s < 4; s++) {
    const hairs = 58 + s * 8;
    for (let h = 0; h < hairs; h++) {
      const x0 = (s + 0.06 + 0.88 * rand()) * strip;
      const bend = (rand() - 0.5) * strip * 0.28;
      const wob = (rand() - 0.5) * strip * 0.07;
      const start = rand() * 0.06;
      const end = 0.55 + 0.45 * Math.sqrt(rand());
      const light = 0.55 + 0.45 * rand();
      const thick = W * (0.0016 + 0.0017 * rand());
      const ph = rand() * 6;
      for (let y = 0; y < H; y++) {
        const f = y / H; // 0 root
        if (f < start || f > end) continue;
        const g = (f - start) / (end - start);
        const x = x0 + bend * g * g + wob * Math.sin(ph + g * 5);
        const r = thick * (1 - 0.75 * g ** 2.2);
        const row = H - 1 - y;
        for (let i = Math.floor(x - r - 1); i <= x + r + 1; i++) {
          if (i < s * strip + 1 || i >= (s + 1) * strip - 1) continue;
          const c = clamp(r + 0.5 - Math.abs(i - x), 0, 1);
          const k = (row * W + i) * 2;
          if (c > 0) {
            const across = 1 - 0.35 * ((i - x) / (r + 0.5)) ** 2;
            px[k] = px[k] * (1 - c) + light * across * c;
            px[k + 1] = Math.max(px[k + 1], c);
          }
        }
      }
    }
  }
  return px;
}
export { mix };
