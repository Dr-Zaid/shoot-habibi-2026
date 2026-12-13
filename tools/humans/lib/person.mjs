/** The reference man every body and head is measured from: MakeHuman's mesh shaped by people/first.json and fitted to our skeleton. */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { jointCentres, readObj, readWeights, shapePerson, toSim } from './source.mjs';
import { curlFingers, makeFit, shapeNeck, topFour } from './fit.mjs';
import { TriTree, triangles } from './mesh.mjs';
import { at, norm, normals, put } from './vec.mjs';
import { loadTs } from './ts.mjs';

export const ROOT = resolve(import.meta.dirname, '../../..');
export const OUT = join(ROOT, 'public/assets/humans');

/** What each point of a player is, as the game's shaders know it (src/render/human/cast.ts has the same list; a test compares them). */
export const PART = { limb: 0, head: 1, eye: 2, shirt: 3, sleeve: 4, shorts: 5, sock: 6, boot: 7, arm: 8, lining: 9 };

/** One picture for all the skin: the head at full size on the left, hands and limbs at half size on the right (pixels). */
export const SKIN = { w: 1136, h: 1384 };
export const REGIONS = {
  head: { from: [0.638, 0.996, 0.146, 0.821], to: [0, 736, 0, 1384] },
  hands: { from: [0.358, 0.766, 0.008, 0.2], to: [742, 1136, 0, 232] },
  limbs: { from: [0.006, 0.755, 0.135, 0.977], to: [742, 1136, 238, 896] },
};
/** Flat spots on that picture: the rim inside the eyelids, and the dark behind the lips. */
export const RIM = [1000, 1000];
export const MOUTH = [1000, 1200];

/** MakeHuman's picture position to ours (0..1, up is up). */
export function onSheet(r, u, v) {
  const a = (u - r.from[0]) / (r.from[1] - r.from[0]);
  const b = (v - r.from[2]) / (r.from[3] - r.from[2]);
  return [(r.to[0] + a * (r.to[1] - r.to[0])) / SKIN.w, 1 - (r.to[3] - b * (r.to[3] - r.to[2])) / SKIN.h];
}

export async function reference(data) {
  const M = await loadTs('src/motion/index.ts');
  const R = await loadTs('src/render/human/rig.ts');
  const person = JSON.parse(readFileSync(join(ROOT, 'tools/humans/people/first.json'), 'utf8'));
  const { J } = M;
  const skel = M.makeSkeleton(person.height, person.build);
  const base = readObj(join(data, '3dobjs/base.obj'));
  const weights = readWeights(data, base.pos.length / 3);
  const bodyFaces = base.faces.filter((f) => f.group === 'body');
  const isBody = new Uint8Array(base.pos.length / 3);
  for (const f of bodyFaces) for (const v of f.v) isBody[v] = 1;

  /** Shape somebody and fit him to the skeleton. */
  const build = (who) => {
    const mh = shapePerson(base, data, who);
    const centres = jointCentres(base, mh);
    curlFingers(mh, centres, weights);
    const src = new Float64Array(mh.length);
    for (let i = 0; i < src.length / 3; i++) put(src, i, toSim(at(mh, i)));
    let [top, ground, chin] = [-9, 9, 9];
    for (let i = 0; i < isBody.length; i++) {
      if (!isBody[i]) continue;
      const p = at(src, i);
      top = Math.max(top, p[2]);
      ground = Math.min(ground, p[2]);
    }
    for (let i = 0; i < isBody.length; i++) {
      const p = at(src, i);
      if (isBody[i] && Math.abs(p[1]) < 0.01 && p[0] > 0.1 && p[2] > top - 0.31) chin = Math.min(chin, p[2]);
    }
    const fit = makeFit(M, R, skel, mh, centres, weights, { top, ground, chin, headCentre: (top + chin) / 2, soleHeight: 0.02, footLength: 1, headScale: who.head?.scale ?? 1 });
    return { mh, src, fit, top, chin };
  };
  const me = build(person);
  const { fit, src } = me;
  const headCentre = fit.restAt(J.head);
  const skinIdx = triangles(bodyFaces);
  const bodyPos = new Float64Array(src.length);
  const bodyRows = [];
  for (let i = 0; i < src.length / 3; i++) {
    const sh = fit.sharesOf([i, i, i], [1, 0, 0]);
    const p = shapeNeck(fit.place(at(src, i), sh), headCentre);
    put(bodyPos, i, p);
    bodyRows.push(isBody[i] ? fit.weigh(p, sh) : null);
  }
  const bodyNrm = normals(bodyPos, skinIdx);
  const body = new TriTree(bodyPos, skinIdx);
  body.smoothNormal = (h) => norm([0, 1, 2].map((a) => [0, 1, 2].reduce((q, k) => q + h.b[k] * bodyNrm[skinIdx[h.t * 3 + k] * 3 + a], 0)));

  // the pieces of MakeHuman's picture, biggest first: trunk and limbs, head, two hands, two feet, mouth lining, two eye sockets
  const parent = Int32Array.from({ length: base.uv.length / 2 }, (_, i) => i);
  const find = (x) => { while (parent[x] !== x) x = parent[x] = parent[parent[x]]; return x; };
  for (const f of bodyFaces) for (const t of f.t) parent[find(t)] = find(f.t[0]);
  const by = new Map();
  for (const f of bodyFaces) { const r = find(f.t[0]); (by.get(r) ?? by.set(r, []).get(r)).push(f); }
  const boxes = [...by.values()].sort((a, b) => b.length - a.length);
  const [trunkF, headF, handA, handB] = boxes;
  return {
    ...me, M, R, J, person, skel, base, build, bodyFaces, isBody, skinIdx, bodyPos, bodyRows, bodyNrm, body, headCentre, topFour,
    faces: { trunk: trunkF, head: headF, hands: [...handA, ...handB], mouth: boxes[6], sockets: boxes.slice(7, 9).flat() },
  };
}
