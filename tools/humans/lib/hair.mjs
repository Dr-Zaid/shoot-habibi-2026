/**
 * Hair made here: strips of drawn strands ("cards") rooted on the scalp, combed from the crown, long on top and short at
 * the sides, plus the hairline that the skin painter uses to darken the scalp under them. Same seed, same haircut.
 */
import { add, at, clamp, cross, dot, len, mad, mul, norm, rng, smooth, sub } from './vec.mjs';

/** How far a point of the head (measured from the head's centre) is inside the hairline, in metres; below 0 is bare skin. */
export function insideHairline(q) {
  const th = Math.atan2(Math.abs(q[1]), q[0] + 0.012);
  const line = [
    [0, 0.0665], [0.2, 0.067], [0.42, 0.0715], [0.62, 0.0755], [0.8, 0.0715], [0.95, 0.054], [1.08, 0.036], [1.22, 0.014], [1.35, 0.0], [1.55, -0.004],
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
export const topness = (q) => smooth(0.044, 0.092, q[2] + 0.35 * clamp(Math.abs(q[0] + 0.005) - 0.04, 0, 0.05));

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
    const want = inside > -0.004 && !ear ? A * o.density * smooth(0.05, 0.4, top) : 0;
    total += want;
    area.push(total);
  }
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
    const ragged = 0.0045 * Math.sin(q[1] * 210) * Math.sin(q[1] * 83 + 1); // no hairline is a clean line
    const inside = insideHairline(q) + ragged;
    if (inside < rand() * 0.005) continue;
    const top = topness(q);
    if (top < 0.06 + 0.3 * rand()) continue; // below this the sides are cropped to stubble, which is painted
    // brushed up and back off the forehead and a little to his left, then down the back and the sides
    const front = smooth(-0.04, 0.05, q[0]);
    let flow = [-0.9, 0.42 * front, 0.15 * front];
    flow = add(flow, mul(norm([-0.5, Math.sign(q[1]) * 0.2, -1]), 2.2 * (1 - top) ** 1.5 + 1.2 * smooth(-0.04, -0.09, q[0])));
    flow = add(flow, [(rand() - 0.5) * 0.55, (rand() - 0.5) * 0.55, (rand() - 0.5) * 0.3]);
    const d = norm(mad(flow, N, -dot(flow, N)));
    const edge = smooth(0, 0.014, inside);
    const thin = rand() > 0.1 + 0.9 * Math.min(smooth(0.004, 0.02, inside), smooth(0.35, 0.8, top)); // a few fine hairs at every edge
    const L = (o.sideLength + (o.topLength - o.sideLength) * top ** 1.5) * (0.7 + 0.5 * rand()) * (0.5 + 0.5 * edge);
    const fringe = smooth(0.03, 0.08, q[0]) * top;
    const lift = (0.1 + 0.28 * top + 0.5 * fringe) * (0.7 + 0.6 * rand());
    const width = o.cardWidth * (0.45 + 0.55 * top) * (0.8 + 0.4 * rand()) * (thin ? 0.8 : 1);
    const side = norm(cross(N, d));
    const segs = top > 0.6 ? 3 : 2;
    const strip = Math.floor(rand() * 3) + (thin ? 3 : 0);
    const shade = 0.8 + 0.4 * rand();
    let p = mad(P, N, -0.001);
    let dir = norm(mad(d, N, lift));
    const base = out.pos.length / 3;
    for (let k = 0; k <= segs; k++) {
      const f = k / segs;
      const ww = width * (k === 0 ? 0.8 : 1) * 0.5;
      const nn = norm(mad(N, dir, 0.3)); // lit like the head it grows on, so the mass reads as one
      for (const e of [-1, 1]) {
        out.pos.push(...mad(p, side, e * ww));
        out.nrm.push(...norm(mad(nn, side, e * 0.3)));
        out.uv.push((strip + (e < 0 ? 0.04 : 0.96)) / 6, f);
        out.col.push(shade * (0.5 + 0.5 * smooth(0, 0.45, f)), shade, shade);
      }
      if (k < segs) {
        p = mad(p, dir, L / segs);
        const c = sub(p, centre);
        const n2 = norm([c[0] / 0.0098, c[1] / 0.0062, c[2] / 0.0135]);
        dir = norm(add(dir, mad(mul(d, 0.45), n2, -0.2 * top)));
        const hit = ctx.body.nearest(p, 0.02);
        if (hit) {
          const hn = ctx.body.smoothNormal(hit);
          const h = dot(sub(p, hit.p), hn);
          const min = 0.0008 + 0.004 * f * top;
          if (h < min) p = mad(p, hn, min - h);
        }
      }
    }
    for (let k = 0; k < segs; k++) {
      const b = base + k * 2;
      out.idx.push(b, b + 1, b + 3, b, b + 3, b + 2);
    }
  }
  return out;
}

/** The strand picture: three strips of thick hair and three of thin, root at the bottom. Returns light and cover for each pixel. */
export function drawStrands(W, H, seed) {
  const rand = rng(seed);
  const px = new Float32Array(W * H * 2);
  const strip = W / 6;
  for (let s = 0; s < 6; s++) {
    const hairs = s < 3 ? 44 + s * 5 : 11 + (s - 3) * 3;
    for (let h = 0; h < hairs; h++) {
      const x0 = (s + 0.09 + 0.82 * rand()) * strip;
      const bend = (rand() - 0.5) * strip * 0.36;
      const wob = (rand() - 0.5) * strip * 0.07;
      const start = s < 3 ? rand() ** 1.5 * 0.4 : rand() * 0.12; // roots at uneven places: a lock has no straight edge
      const end = 0.5 + 0.5 * Math.sqrt(rand());
      const light = 0.5 + 0.5 * rand();
      const thick = W * (0.0013 + 0.0013 * rand());
      const ph = rand() * 6;
      for (let y = 0; y < H; y++) {
        const f = y / H;
        if (f < start || f > end) continue;
        const g = (f - start) / (end - start);
        const x = x0 + bend * g * g + wob * Math.sin(ph + g * 5);
        const r = thick * (1 - 0.85 * g ** 1.8);
        const fade = smooth(1, 0.7, g) * smooth(0, 0.08, g); // each hair ends in nothing
        const row = H - 1 - y;
        for (let i = Math.floor(x - r - 1); i <= x + r + 1; i++) {
          if (i < s * strip + 1 || i >= (s + 1) * strip - 1) continue;
          const c = clamp(r + 0.5 - Math.abs(i - x), 0, 1) * fade;
          const k = (row * W + i) * 2;
          if (c > 0) {
            const across = 1 - 0.35 * ((i - x) / (r + 0.5)) ** 2;
            px[k] = px[k] * (1 - c) + light * across * c;
            px[k + 1] = 1 - (1 - px[k + 1]) * (1 - c);
          }
        }
      }
    }
  }
  return px;
}
