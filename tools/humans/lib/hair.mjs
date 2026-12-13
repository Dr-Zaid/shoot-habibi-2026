/**
 * Hair made here: strips of drawn strands ("cards") rooted on the scalp, combed from the crown, long on top and short at
 * the sides, plus the hairline that the skin painter uses to darken the scalp under them. Same seed, same haircut.
 */
import { add, at, clamp, cross, dot, len, mad, mul, norm, rng, smooth, sub } from './vec.mjs';

/** Hairlines: the height (from the head's centre, metres) at each angle round the head, from the middle of the forehead to the nape. */
const NAPE = [[1.22, 0.014], [1.35, 0.0], [1.55, -0.004], [1.75, -0.006], [2.0, -0.02], [2.3, -0.042], [2.7, -0.054], [3.15, -0.057]];
export const LINES = {
  usual: [[0, 0.0665], [0.2, 0.067], [0.42, 0.0715], [0.62, 0.0755], [0.8, 0.0715], [0.95, 0.054], [1.08, 0.036], ...NAPE],
  sharp: [[0, 0.063], [0.25, 0.0632], [0.45, 0.0645], [0.62, 0.0655], [0.7, 0.062], [0.78, 0.047], [0.95, 0.041], [1.08, 0.034], ...NAPE],
  receding: [[0, 0.078], [0.14, 0.081], [0.3, 0.093], [0.5, 0.1], [0.7, 0.098], [0.86, 0.081], [0.98, 0.056], [1.1, 0.036], ...NAPE],
};

/** How far a point of the head (measured from the head's centre) is inside a hairline, in metres; below 0 is bare skin. */
export function insideHairline(q, line = LINES.usual) {
  const th = Math.atan2(Math.abs(q[1]), q[0] + 0.012);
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
/** 1 on the ears, which no hair grows on. */
export const earness = (q) => smooth(0.0835, 0.0865, Math.abs(q[1])) * smooth(0.04, 0.034, q[2]) * smooth(-0.05, -0.04, q[2]);
/** Where hair tied back is gathered, from the head's centre. */
export const KNOT = [-0.098, 0, 0.052];

/**
 * The haircuts. `cover`: how dark the scalp is under the hair, 0 to 1 (painted). `lift`: how far the hair stands off the scalp, in
 * metres: the whole of the haircut from a distance, and how deep its layers go close up. `cards`: the drawn strips of
 * straight hair, for the cuts that have them.
 */
const fadeCover = (q, line) => {
  const i = insideHairline(q, line);
  return Math.max(smooth(-0.004, 0.062, i) * 0.86 + 0.08 * smooth(-0.006, 0.012, i), smooth(-0.006, 0.016, i) * topness(q) * 0.97);
};
const inAt = (q, line, a = 0, b = 0.008) => smooth(a, b, insideHairline(q, line));
export const CUTS = {
  bald: { cover: (q) => 0.13 * inAt(q, LINES.receding, 0, 0.03), lift: () => 0 },
  buzz: { cover: (q) => 0.9 * smooth(-0.003, 0.02, insideHairline(q, LINES.sharp)), lift: (q) => 0.0035 * smooth(0, 0.02, insideHairline(q, LINES.sharp)) },
  receding: { cover: (q) => 0.82 * smooth(-0.002, 0.03, insideHairline(q, LINES.receding)), lift: (q) => 0.006 * smooth(0, 0.02, insideHairline(q, LINES.receding)) },
  crop: {
    cover: (q) => fadeCover(q, LINES.usual), lift: (q) => inAt(q, LINES.usual) * (0.001 + 0.019 * smooth(0.15, 0.8, topness(q))),
    cards: { seed: 11, line: 'usual', topLength: 0.034, sideLength: 0.01, cardWidth: 0.0135, density: 21000 },
  },
  swept: {
    cover: (q) => 0.97 * inAt(q, LINES.usual, -0.002, 0.012), lift: (q) => inAt(q, LINES.usual) * (0.009 + 0.019 * topness(q)),
    cards: { seed: 23, line: 'usual', topLength: 0.062, sideLength: 0.024, cardWidth: 0.017, density: 15500, all: 0.42, part: 1 },
  },
  tied: {
    cover: (q) => 0.97 * inAt(q, LINES.usual, -0.002, 0.01), lift: (q) => inAt(q, LINES.usual) * 0.006 + 0.034 * smooth(0.034, 0.012, len(sub(q, KNOT))),
    cards: { seed: 31, line: 'usual', topLength: 0.07, sideLength: 0.06, cardWidth: 0.015, density: 11500, all: 1, knot: 1 },
  },
  curls: { cover: (q) => fadeCover(q, LINES.usual), lift: (q) => inAt(q, LINES.usual, -0.004, 0.032) * (0.0015 + 0.03 * smooth(0.05, 0.85, topness(q))), curly: 1 },
  // a round outline: the hair reaches out to a ball round the head, so it is deeper where the skull falls away
  afro: { cover: (q) => 0.95 * inAt(q, LINES.sharp, -0.01, 0.018), lift: (q) => inAt(q, LINES.sharp, -0.004, 0.04) * (0.02 + 0.6 * Math.max(0, 0.1 - len(sub(q, [-0.012, 0, 0.012])))), curly: 1 },
};

/** Beards: the same two numbers on the jaw. `lip`: 1 on the lips, which stay bare. */
const JAW = [[0, -0.051], [0.28, -0.053], [0.45, -0.07], [0.65, -0.067], [0.9, -0.056], [1.15, -0.038], [1.3, -0.02], [1.5, -0.01], [3.2, -0.01]];
function jaw(q, soft = 0.03) {
  const th = Math.atan2(Math.abs(q[1]), q[0]);
  let z = 0;
  for (let i = 1; i < JAW.length; i++) if (th >= JAW[i - 1][0] && th <= JAW[i][0]) z = JAW[i - 1][1] + ((th - JAW[i - 1][0]) / (JAW[i][0] - JAW[i - 1][0])) * (JAW[i][1] - JAW[i - 1][1]);
  // thins out up the cheek, down the neck and towards the ear: no beard has a drawn edge
  return smooth(0.01, 0.01 - soft, q[2] - z) * smooth(-0.158, -0.116, q[2]) * smooth(1.56, 1.02, th);
}
/** Moustache, the lines beside the mouth and the chin, each fading out over a centimetre or two. */
const goatee = (q) => {
  const y = Math.abs(q[1]);
  if (q[0] < 0.035) return 0;
  const moustache = smooth(0.04, 0.026, y) * smooth(-0.044, -0.053, q[2]) * smooth(-0.075, -0.064, q[2]);
  const sides = smooth(0.042, 0.03, y) * smooth(0.014, 0.027, y) * smooth(-0.048, -0.058, q[2]) * smooth(-0.116, -0.098, q[2]);
  const chin = smooth(0.04, 0.02, y) * smooth(-0.078, -0.092, q[2]) * smooth(-0.146, -0.122, q[2]);
  return Math.max(moustache, sides, chin);
};
/** Where a beard grows thickest: moustache and chin. */
const dense = (q) => 0.78 + 0.22 * goatee(q);
export const BEARDS = {
  stubble: { cover: (q) => 0.55 * jaw(q, 0.03), lift: () => 0 },
  goatee: { cover: (q) => Math.max(0.8 * goatee(q), 0.2 * jaw(q, 0.03)), lift: (q) => 0.0016 * goatee(q) },
  trimmed: { cover: (q) => 0.74 * jaw(q, 0.026) * dense(q), lift: (q) => 0.0014 * jaw(q, 0.026) },
  // thin by the lips and up the cheeks, deep on the chin
  full: { cover: (q) => 0.9 * jaw(q, 0.03) * dense(q), lift: (q) => jaw(q, 0.03) * (0.002 + 0.004 * smooth(-0.078, -0.112, q[2])) },
};

export function growHair(ctx, head, o) {
  const { pos, nrm, idx, centre } = head;
  const rand = rng(o.seed);
  const line = LINES[o.line];
  const topAt = (q) => Math.max(topness(q), o.all ?? 0);
  const out = { pos: [], nrm: [], uv: [], col: [], idx: [], tri: [], bary: [], off: [] };
  // pick roots evenly over the scalp's area
  const area = [];
  let total = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = at(pos, idx[t]);
    const A = len(cross(sub(at(pos, idx[t + 1]), a), sub(at(pos, idx[t + 2]), a))) / 2;
    const c = sub(mul(add(add(a, at(pos, idx[t + 1])), at(pos, idx[t + 2])), 1 / 3), centre);
    const inside = insideHairline(c, line);
    const ear = Math.abs(c[1]) > 0.086 && c[2] < 0.04;
    const top = topAt(c);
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
    const inside = insideHairline(q, line) + ragged;
    if (inside < rand() * 0.005) continue;
    const top = topAt(q);
    if (top < 0.06 + 0.3 * rand()) continue; // below this the sides are cropped to stubble, which is painted
    // brushed up and back off the forehead and a little to his left, then down the back and the sides
    const front = smooth(-0.04, 0.05, q[0]);
    let flow = [-0.9, 0.42 * front, 0.15 * front];
    flow = add(flow, mul(norm([-0.5, Math.sign(q[1]) * 0.2, -1]), 2.2 * (1 - top) ** 1.5 + 1.2 * smooth(-0.04, -0.09, q[0])));
    flow = add(flow, [(rand() - 0.5) * 0.55, (rand() - 0.5) * 0.55, (rand() - 0.5) * 0.3]);
    if (o.part) { // parted on his left: across and back from the parting, the sides combed down and back
      const t = topness(q);
      const over = clamp((q[1] - 0.03) / 0.012, -1, 1); // no hard line at the parting: the two sides cross there
      flow = add(mul([-0.75, 0.75 * (over + (rand() - 0.5) * 1.1), 0.1], t), mul([-0.75, 0, -0.85], 1 - t));
      flow = add(flow, [(rand() - 0.5) * 0.4, (rand() - 0.5) * 0.4, (rand() - 0.5) * 0.25]);
    }
    if (o.knot) flow = add(norm(sub(KNOT, q)), [(rand() - 0.5) * 0.16, (rand() - 0.5) * 0.16, (rand() - 0.5) * 0.16]);
    const d = norm(mad(flow, N, -dot(flow, N)));
    const edge = smooth(0, 0.014, inside);
    const thin = rand() > 0.1 + 0.9 * Math.min(smooth(0.004, 0.02, inside), smooth(0.35, 0.8, top)); // a few fine hairs at every edge
    const L = (o.sideLength + (o.topLength - o.sideLength) * top ** 1.5) * (0.7 + 0.5 * rand()) * (0.5 + 0.5 * edge);
    const fringe = smooth(0.03, 0.08, q[0]) * top;
    const lift = (o.knot ? 0.05 : (0.1 + 0.28 * top + 0.5 * fringe)) * (0.7 + 0.6 * rand());
    const width = o.cardWidth * (0.45 + 0.55 * top) * (0.8 + 0.4 * rand()) * (thin ? 0.8 : 1);
    const side = norm(cross(N, d));
    const segs = top > 0.6 ? 3 : 2;
    const strip = Math.floor(rand() * 3) + (thin ? 3 : 0);
    const shade = 0.8 + 0.4 * rand();
    let p = mad(P, N, -0.001);
    let dir = norm(mad(d, N, lift));
    const base = out.pos.length / 3;
    const root = [idx[t], idx[t + 1], idx[t + 2]];
    for (let k = 0; k <= segs; k++) {
      const f = k / segs;
      const ww = width * (k === 0 ? 0.8 : 1) * 0.5;
      const nn = norm(mad(N, dir, 0.3)); // lit like the head it grows on, so the mass reads as one
      for (const e of [-1, 1]) {
        const at2 = mad(p, side, e * ww);
        out.pos.push(...at2);
        out.tri.push(...root);
        out.bary.push(w[0], w[1]);
        out.off.push(...sub(at2, P));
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
  if (o.knot) {
    // the knot itself: strips wound round a small ball behind the crown, held to the scalp under it
    const c = add(centre, [KNOT[0] - 0.016, 0, KNOT[2] + 0.006]);
    const hit = ctx.body.nearest(c);
    const root = [0, 1, 2].map((k) => ctx.bodyIdx[hit.t * 3 + k]);
    for (let n = 0; n < 130; n++) {
      const tilt = [(rand() - 0.5) * 1.1, (rand() - 0.5) * 1.1, (rand() - 0.5) * 1.1];
      const ax = norm(add([-0.8, 0, 0.55], tilt));
      const a = norm(cross(ax, [0.3, 1, 0.2]));
      const b = cross(ax, a);
      const from = rand() * 6.283;
      const r = 0.027 * (0.82 + 0.22 * rand());
      const off = (rand() - 0.5) * 0.03;
      const strip = Math.floor(rand() * 3);
      const shade = 0.75 + 0.4 * rand();
      const base = out.pos.length / 3;
      const ring = Math.sqrt(Math.max(0.1, 1 - (off / r) ** 2));
      for (let k = 0; k <= 5; k++) {
        const an = from + (k / 5) * 2.1;
        const u = add(mul(a, Math.cos(an)), mul(b, Math.sin(an)));
        const n2 = norm(add(mul(u, ring), mul(ax, off / r)));
        const p = add(add(c, mul(u, r * ring)), mul(ax, off));
        for (const e of [-1, 1]) {
          const q = mad(p, ax, e * 0.006);
          out.pos.push(...q);
          out.tri.push(...root);
          out.bary.push(hit.b[0], hit.b[1]);
          out.off.push(...sub(q, hit.p));
          out.nrm.push(...n2);
          out.uv.push((strip + (e < 0 ? 0.04 : 0.96)) / 6, 0.12 + 0.5 * (k / 5));
          out.col.push(shade, shade, shade);
        }
        if (k < 5) { const q = base + k * 2; out.idx.push(q, q + 1, q + 3, q, q + 3, q + 2); }
      }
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
