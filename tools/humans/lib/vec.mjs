/** Small vector helpers on plain [x, y, z] arrays. */
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const mad = (a, b, k) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a) => {
  const l = len(a);
  return l < 1e-12 ? [0, 0, 1] : [a[0] / l, a[1] / l, a[2] / l];
};
export const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const smooth = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Turn v about a unit axis. */
export function spin(v, axis, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const k = dot(axis, v) * (1 - c);
  const x = cross(axis, v);
  return [v[0] * c + x[0] * s + axis[0] * k, v[1] * c + x[1] * s + axis[1] * k, v[2] * c + x[2] * s + axis[2] * k];
}
/** The shortest turn that carries unit a onto unit b, as { axis, angle }. */
export function swingTo(a, b) {
  const c = cross(a, b);
  return { axis: norm(c), angle: Math.atan2(len(c), dot(a, b)) };
}
export const at = (pos, i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
export const put = (pos, i, p) => {
  pos[i * 3] = p[0];
  pos[i * 3 + 1] = p[1];
  pos[i * 3 + 2] = p[2];
};
/** Smooth vertex normals (area weighted) for a triangle list. `same` optionally maps a vertex to its welded twin. */
export function normals(pos, idx, same) {
  const n = new Float64Array(pos.length);
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]];
    const p = at(pos, a);
    const g = cross(sub(at(pos, b), p), sub(at(pos, c), p));
    for (const v of [a, b, c]) {
      const w = same ? same[v] : v;
      for (let k = 0; k < 3; k++) n[w * 3 + k] += g[k];
    }
  }
  const out = new Float64Array(pos.length);
  for (let i = 0; i < pos.length / 3; i++) put(out, i, norm(at(n, same ? same[i] : i)));
  return out;
}
/** A repeatable random source (mulberry32). */
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
