/** Pictures made by the build: drawing triangles into a uv picture, noise, normal maps, and the painters that use them. */
import { clamp, rng, smooth } from './vec.mjs';

/** For every pixel a triangle covers (and a margin round it), call fn(pixel index, triangle, bary). uv v runs up. */
export function raster(uv, idx, W, H, fn) {
  const own = new Int32Array(W * H).fill(-1);
  const bary = new Float32Array(W * H * 3);
  const near = new Float32Array(W * H).fill(1e9);
  const M = 10; // margin in pixels, so nothing bleeds in at the seams
  for (let t = 0; t < idx.length / 3; t++) {
    const p = [0, 1, 2].map((k) => [uv[idx[t * 3 + k] * 2] * W - 0.5, (1 - uv[idx[t * 3 + k] * 2 + 1]) * H - 0.5]);
    const det = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
    if (Math.abs(det) < 1e-9) continue;
    const x0 = Math.max(0, Math.floor(Math.min(p[0][0], p[1][0], p[2][0]) - M));
    const x1 = Math.min(W - 1, Math.ceil(Math.max(p[0][0], p[1][0], p[2][0]) + M));
    const y0 = Math.max(0, Math.floor(Math.min(p[0][1], p[1][1], p[2][1]) - M));
    const y1 = Math.min(H - 1, Math.ceil(Math.max(p[0][1], p[1][1], p[2][1]) + M));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const a = ((p[1][0] - x) * (p[2][1] - y) - (p[2][0] - x) * (p[1][1] - y)) / det;
        const b = ((p[2][0] - x) * (p[0][1] - y) - (p[0][0] - x) * (p[2][1] - y)) / det;
        let q = [a, b, 1 - a - b];
        let d = 0;
        if (q[0] < 0 || q[1] < 0 || q[2] < 0) {
          // outside: the nearest point of the triangle, if close
          const c = q.map((v) => Math.max(0, v));
          const s = c[0] + c[1] + c[2];
          q = c.map((v) => v / s);
          d = Math.hypot(x - (p[0][0] * q[0] + p[1][0] * q[1] + p[2][0] * q[2]), y - (p[0][1] * q[0] + p[1][1] * q[1] + p[2][1] * q[2]));
          if (d > M) continue;
        }
        const i = y * W + x;
        if (d < near[i]) {
          near[i] = d;
          own[i] = t;
          bary.set(q, i * 3);
        }
      }
  }
  if (fn) for (let i = 0; i < W * H; i++) if (own[i] >= 0) fn(i, own[i], [bary[i * 3], bary[i * 3 + 1], bary[i * 3 + 2]]);
  return { own, bary };
}

/** Value at a pixel's point: a vertex row mixed by the triangle's corners. */
export const mixAt = (a, n, idx, t, b, out = []) => {
  for (let k = 0; k < n; k++) out[k] = a[idx[t * 3] * n + k] * b[0] + a[idx[t * 3 + 1] * n + k] * b[1] + a[idx[t * 3 + 2] * n + k] * b[2];
  return out;
};

const hash = (x, y, z) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
/** Smooth 3D noise, 0 to 1. */
export function noise(x, y, z) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const s = (t) => t * t * (3 - 2 * t);
  const fx = s(x - xi);
  const fy = s(y - yi);
  const fz = s(z - zi);
  let v = 0;
  for (let i = 0; i < 8; i++) {
    const a = i & 1;
    const b = (i >> 1) & 1;
    const c = i >> 2;
    v += hash(xi + a, yi + b, zi + c) * (a ? fx : 1 - fx) * (b ? fy : 1 - fy) * (c ? fz : 1 - fz);
  }
  return v;
}

/** A tiling height picture to a normal map (RG normal, B height 0..1), RGB bytes. */
export function heightToNormal(h, W, H, strength, wrap = true) {
  const out = Buffer.alloc(W * H * 3);
  const g = (x, y) => (wrap ? h[((y + H) % H) * W + ((x + W) % W)] : h[clamp(y, 0, H - 1) * W + clamp(x, 0, W - 1)]);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const dx = (g(x + 1, y) - g(x - 1, y)) * strength;
      const dy = (g(x, y - 1) - g(x, y + 1)) * strength;
      const l = Math.hypot(dx, dy, 1);
      const i = (y * W + x) * 3;
      out[i] = Math.round((-dx / l) * 127.5 + 127.5);
      out[i + 1] = Math.round((-dy / l) * 127.5 + 127.5);
      out[i + 2] = Math.round(clamp(g(x, y), 0, 1) * 255);
    }
  return out;
}

/** Skin pores, as a tile: small pits at uneven spacing with fine lines between. */
export function poreTile(S, seed) {
  const r = rng(seed);
  const cells = 22;
  const pts = [];
  for (let y = 0; y < cells; y++) for (let x = 0; x < cells; x++) pts.push([(x + 0.1 + 0.8 * r()) / cells, (y + 0.1 + 0.8 * r()) / cells, 0.45 + 0.55 * r()]);
  const h = new Float32Array(S * S);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const v = y / S;
      const cx = Math.floor(u * cells);
      const cy = Math.floor(v * cells);
      let d1 = 9;
      let d2 = 9;
      let k = 1;
      for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
        const q = pts[((cy + j + cells) % cells) * cells + ((cx + i + cells) % cells)];
        let dx = Math.abs(q[0] - u);
        let dy = Math.abs(q[1] - v);
        if (dx > 0.5) dx = 1 - dx;
        if (dy > 0.5) dy = 1 - dy;
        const d = Math.hypot(dx, dy) * cells;
        if (d < d1) { d2 = d1; d1 = d; k = q[2]; } else if (d < d2) d2 = d;
      }
      const pit = smooth(0.42, 0.05, d1) * k;
      const line = smooth(0.22, 0.0, d2 - d1) * 0.5;
      h[y * S + x] = 0.75 - 0.5 * pit - 0.22 * line;
    }
  return h;
}

/** Football shirt cloth, as a tile: a fine knit with small open holes. */
export function clothTile(S) {
  const h = new Float32Array(S * S);
  const n = 16;
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const u = (x / S) * n;
      const v = (y / S) * n;
      const row = Math.floor(v * 1);
      const uu = u + (row % 2 ? 0.5 : 0);
      const dx = uu - Math.floor(uu) - 0.5;
      const dy = v - Math.floor(v) - 0.5;
      const hole = smooth(0.3, 0.12, Math.hypot(dx, dy * 0.85));
      const yarn = 0.5 + 0.5 * Math.sin(u * Math.PI * 6) * Math.cos(v * Math.PI * 4);
      h[y * S + x] = 0.8 - 0.62 * hole + 0.16 * yarn * (1 - hole);
    }
  return h;
}

/** An eye, seen straight on: the picture is the front of the eyeball, flattened by angle. RGB bytes. `span` is the half angle. */
export function eyePicture(S, o) {
  const out = Buffer.alloc(S * S * 3);
  const iris = o.irisAngle / o.span;
  const pupil = iris * o.pupil;
  const mixc = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const dx = ((x + 0.5) / S) * 2 - 1;
      const dy = 1 - ((y + 0.5) / S) * 2;
      const r = Math.hypot(dx, dy);
      const a = Math.atan2(dy, dx);
      // the white: warm, pinker towards the corners, with faint veins
      let c = mixc([214, 207, 199], [196, 152, 138], smooth(iris * 1.7, 1.0, r) * 0.7);
      const vein = Math.abs(noise(Math.cos(a) * 5 + r * 2, Math.sin(a) * 5, r * 5 + 3) - 0.5);
      c = mixc(c, [188, 96, 84], smooth(0.035, 0.0, vein) * smooth(iris * 1.35, 0.95, r) * 0.28);
      // iris: fibres running out from the pupil, a lighter ring round it, a dark rim
      const k = clamp((r - pupil) / (iris - pupil), 0, 1);
      const fib = noise(Math.cos(a) * 15, Math.sin(a) * 15, k * 2.2) * 0.6 + noise(Math.cos(a) * 38, Math.sin(a) * 38, k * 3) * 0.4;
      let ir = mixc(o.iris, o.irisLight, clamp((fib - 0.3) * 1.5, 0, 1) * (0.9 - 0.5 * k));
      ir = mixc(ir, o.irisLight, smooth(0.42, 0.1, k) * 0.35);
      ir = ir.map((v) => v * (1 - 0.72 * smooth(0.72, 1.0, k)) * (0.62 + 0.38 * smooth(0, 0.12, k)));
      ir = mixc([9, 7, 7], ir, smooth(-0.06, 0.05, (r - pupil) / (iris - pupil)));
      c = mixc(ir, c, smooth(iris * 0.93, iris * 1.09, r));
      // the upper lid's shadow
      c = c.map((v) => v * (1 - 0.42 * smooth(0.02, 0.36, dy - 0.02 + 0.1 * dx * dx)));
      const i = (y * S + x) * 3;
      for (let q = 0; q < 3; q++) out[i + q] = clamp(Math.round(c[q]), 0, 255);
    }
  return out;
}

/**
 * Short hair seen from above, as a tile: red, how tall the hair is at each point (a hair is a small cone, so higher layers keep
 * only its middle); green, the same for tight curls, whose coils leave dark gaps; blue, the shade of each hair.
 */
export function hairTile(S, seed) {
  const r = rng(seed);
  const out = Buffer.alloc(S * S * 3);
  const straight = new Float32Array(S * S);
  const curly = new Float32Array(S * S);
  const shade = new Float32Array(S * S).fill(0.6);
  const stamp = (arr, x, y, rad, tall, tone) => {
    for (let j = Math.floor(y - rad); j <= y + rad; j++) for (let i = Math.floor(x - rad); i <= x + rad; i++) {
      const k = (((j % S) + S) % S) * S + (((i % S) + S) % S);
      const v = tall * Math.sqrt(Math.max(0, 1 - Math.hypot(i - x, j - y) / rad));
      if (v > arr[k]) { arr[k] = v; if (tone !== undefined) shade[k] = tone; }
    }
  };
  for (let n = 0; n < S * S / 22; n++) stamp(straight, r() * S, r() * S, S * (0.008 + 0.006 * r()), 0.55 + 0.45 * r(), 0.45 + 0.55 * r());
  // coils: small open rings lying every way
  for (let n = 0; n < S * S / 120; n++) {
    const [x, y, R, from, long, tall] = [r() * S, r() * S, S * (0.016 + 0.018 * r()), r() * 6.28, 3.4 + 2.6 * r(), 0.5 + 0.5 * r()];
    const squash = 0.55 + 0.45 * r();
    const turn = r() * 3.14;
    for (let a = 0; a < long; a += 0.12) {
      const [u, v] = [Math.cos(from + a) * R, Math.sin(from + a) * R * squash];
      stamp(curly, x + u * Math.cos(turn) - v * Math.sin(turn), y + u * Math.sin(turn) + v * Math.cos(turn), S * 0.0075, tall * (0.75 + 0.25 * Math.sin(a * 2)));
    }
  }
  for (let i = 0; i < S * S; i++) {
    out[i * 3] = Math.round(straight[i] * 255);
    out[i * 3 + 1] = Math.round(curly[i] * 255);
    out[i * 3 + 2] = Math.round(shade[i] * 255);
  }
  return out;
}
