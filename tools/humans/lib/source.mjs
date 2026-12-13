/**
 * Reads the MakeHuman DATA files (CC0): the base mesh, the shape targets, the bone weights and the fitted pieces
 * (.mhclo: hair, eyes, brows, lashes). Written from the file formats; no MakeHuman program code is used or copied.
 *
 * MakeHuman space: decimetres, y up, z forward, x to his left. `toSim` turns that into the game's: metres, x forward,
 * y left, z up (a pure rotation, so nothing is mirrored).
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const toSim = (p) => [p[2] * 0.1, p[0] * 0.1, p[1] * 0.1];

/** Wavefront text: positions (flat), uvs, and faces with their group. Corner = [position index, uv index]. */
export function readObj(path) {
  const pos = [];
  const uv = [];
  const faces = [];
  let group = '';
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const p = line.trim().split(/\s+/);
    if (p[0] === 'v') pos.push(+p[1], +p[2], +p[3]);
    else if (p[0] === 'vt') uv.push(+p[1], +p[2]);
    else if (p[0] === 'g' || p[0] === 'o') group = p[1] ?? '';
    else if (p[0] === 'f') {
      const c = p.slice(1).map((t) => t.split('/').map((n) => (n ? parseInt(n, 10) - 1 : -1)));
      faces.push({ group, v: c.map((t) => t[0]), t: c.map((t) => t[1] ?? -1) });
    }
  }
  return { pos: Float64Array.from(pos), uv: Float64Array.from(uv), faces };
}

/** Add `weight` times a shape target to the positions. */
export function addTarget(pos, path, weight) {
  if (!weight) return;
  if (!existsSync(path)) throw new Error(`no such target: ${path}`);
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line || line[0] === '#') continue;
    const p = line.trim().split(/\s+/);
    if (p.length < 4) continue;
    const i = +p[0] * 3;
    pos[i] += weight * +p[1];
    pos[i + 1] += weight * +p[2];
    pos[i + 2] += weight * +p[3];
  }
}

/** Split 0..1 into [min, average, max] shares: 0.5 is all average. */
const thirds = (v, names) => [
  [names[0], Math.max(0, 1 - 2 * v)],
  [names[1], 1 - Math.abs(2 * v - 1)],
  [names[2], Math.max(0, 2 * v - 1)],
];

/**
 * The whole shape of a person, from his data file: a young man's body (muscle, weight, height, proportions), a mix of
 * the three face families ("african", or "african/old" for an older face), then single details. Details with a side are written once: "eyes/*-eye-scale-incr" does both.
 */
export function shapePerson(base, dataDir, person) {
  const pos = Float64Array.from(base.pos);
  const T = join(dataDir, 'targets');
  const b = person.body;
  const total = Object.values(person.families).reduce((s, v) => s + v, 0);
  for (const [f, v] of Object.entries(person.families)) {
    const [family, age = 'young'] = f.split('/');
    addTarget(pos, join(T, `macrodetails/${family}-male-${age}.target`), v / total);
  }
  for (const [m, mw] of thirds(b.muscle, ['minmuscle', 'averagemuscle', 'maxmuscle']))
    for (const [w, ww] of thirds(b.weight, ['minweight', 'averageweight', 'maxweight'])) {
      const k = mw * ww;
      if (!k) continue;
      addTarget(pos, join(T, `macrodetails/universal-male-young-${m}-${w}.target`), k);
      const h = b.tall - 0.5;
      addTarget(pos, join(T, `macrodetails/height/male-young-${m}-${w}-${h >= 0 ? 'max' : 'min'}height.target`), k * Math.abs(h) * 2);
      const p = b.proportions - 0.5;
      addTarget(pos, join(T, `macrodetails/proportions/male-young-${m}-${w}-${p >= 0 ? 'ideal' : 'uncommon'}proportions.target`), k * Math.abs(p) * 2);
    }
  for (const [name, v] of Object.entries(person.details ?? {})) {
    if (name.includes('/*-')) for (const s of ['l', 'r']) addTarget(pos, join(T, `${name.replace('*', s)}.target`), v);
    else addTarget(pos, join(T, `${name}.target`), v);
  }
  return pos;
}

/** Centre of each `joint-*` marker cube: name to [x, y, z], MakeHuman space. */
export function jointCentres(base, pos) {
  const sets = {};
  for (const f of base.faces) if (f.group.startsWith('joint-')) for (const v of f.v) (sets[f.group.slice(6)] ??= new Set()).add(v);
  const out = {};
  for (const [k, s] of Object.entries(sets)) {
    const c = [0, 0, 0];
    for (const i of s) for (let a = 0; a < 3; a++) c[a] += pos[i * 3 + a] / s.size;
    out[k] = c;
  }
  return out;
}

/** Bone weights: bone name to Float32Array (one value a vertex). */
export function readWeights(dataDir, count) {
  const j = JSON.parse(readFileSync(join(dataDir, 'rigs/default_weights.mhw'), 'utf8'));
  const out = {};
  for (const [bone, list] of Object.entries(j.weights)) {
    const a = new Float32Array(count);
    for (const [v, w] of list) a[v] = w;
    out[bone] = a;
  }
  return out;
}

/**
 * A fitted piece: its own mesh, each vertex held to three body vertices by weights and an offset. Returns positions on
 * the shaped body, uvs, faces, and the three body vertices and weights of every vertex (to borrow bone weights from).
 */
export function fitPiece(dir, bodyPos, objName) {
  const clo = readdirSync(dir).find((f) => f.endsWith('.mhclo'));
  const lines = readFileSync(join(dir, clo), 'utf8').split('\n');
  const scale = [1, 1, 1];
  let obj = objName;
  const verts = [];
  let inVerts = false;
  for (const line of lines) {
    const p = line.trim().split(/\s+/);
    if (p[0] === 'obj_file') obj ??= p[1];
    const a = ['x_scale', 'y_scale', 'z_scale'].indexOf(p[0]);
    if (a >= 0) scale[a] = Math.abs(bodyPos[+p[1] * 3 + a] - bodyPos[+p[2] * 3 + a]) / +p[3];
    if (p[0] === 'verts') { inVerts = true; continue; }
    if (p[0] === 'delete_verts') inVerts = false;
    if (inVerts && /^\d+$/.test(p[0] ?? '')) verts.push(p.map(Number));
  }
  const mesh = readObj(join(dir, obj));
  const n = verts.length;
  if (n * 3 !== mesh.pos.length) throw new Error(`${clo}: ${n} fitted vertices for ${mesh.pos.length / 3}`);
  const pos = new Float64Array(n * 3);
  const refs = [];
  const refW = [];
  for (let i = 0; i < n; i++) {
    const r = verts[i];
    const idx = r.length >= 9 ? [r[0], r[1], r[2]] : [r[0], r[0], r[0]];
    const w = r.length >= 9 ? [r[3], r[4], r[5]] : [1, 0, 0];
    const d = r.length >= 9 ? [r[6], r[7], r[8]] : [0, 0, 0];
    for (let a = 0; a < 3; a++) pos[i * 3 + a] = w[0] * bodyPos[idx[0] * 3 + a] + w[1] * bodyPos[idx[1] * 3 + a] + w[2] * bodyPos[idx[2] * 3 + a] + d[a] * scale[a];
    refs.push(idx);
    refW.push(w);
  }
  return { pos, uv: mesh.uv, faces: mesh.faces, refs, refW };
}

/** A BVH-free quick reader of a piece's licence header, for the notes. */
export function licenceLines(path) {
  return readFileSync(path, 'utf8').split('\n').slice(0, 40).filter((l) => /licen|cc0|copyright|author/i.test(l));
}
