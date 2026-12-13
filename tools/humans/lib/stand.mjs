/** Sets the body up for dressing: standing with his arms a little off his sides, with what the cloth falls on and reads from. */
import { at, norm, normals, sub } from './vec.mjs';
import { triangles, TriTree } from './mesh.mjs';
import { topFour } from './fit.mjs';

export function standing({ M, R, F, fit, skel, mh, packs, srcPos, bodyPos, bodySkin, bodyFaces, isBody, shares }) {
  const { J } = M;
  const skinIdx = triangles(bodyFaces);
  const tree = (pos, idx) => {
    const t = new TriTree(pos, idx);
    const n = normals(pos, idx);
    t.smoothNormal = (h) => norm([0, 1, 2].map((a) => [0, 1, 2].reduce((q, k) => q + h.b[k] * n[idx[h.t * 3 + k] * 3 + a], 0)));
    return t;
  };
  // arms 13 degrees off his sides, elbows a little bent, feet apart, so the cloth between his thighs has room to hang
  const pose = M.restPose(skel);
  const turn = (j, x, y, z, deg) => M.quatFromAxisAngle(pose.local, j * 4, x, y, z, (deg * Math.PI) / 180);
  turn(J.shoulderL, 1, 0, 0, 13);
  turn(J.shoulderR, 1, 0, 0, -13);
  turn(J.elbowL, 0, 1, 0, -12);
  turn(J.elbowR, 0, 1, 0, -12);
  turn(J.hipL, 1, 0, 0, 8);
  turn(J.hipR, 1, 0, 0, -8);
  const drapePos = F.skinPoints(M, R, skel, fit.bind, pose, bodyPos, bodySkin.si, bodySkin.sw);
  const w = R.boneWorld(skel, pose, fit.bind.local);
  const D = {};
  for (const [side, o] of [['l', 0], ['r', J.hipR - J.hipL]]) {
    const p = (j) => at(w.pos, j + o);
    const line = (a, b) => norm(sub(p(b), p(a)));
    D[side] = { S: p(J.shoulderL), H: p(J.hipL), up: line(J.shoulderL, J.elbowL), thigh: line(J.hipL, J.kneeL) };
  }
  // the hips and legs without the arms, for the shorts
  const legFaces = bodyFaces.filter((f) => f.v.every((v) => { const s = shares(v); return s.al + s.ar < 0.4; }));
  const legsIdx = triangles(legFaces);
  // for the shirt: everything but the forearms and hands, which would catch its hem
  const elbow = w.pos[J.elbowL * 3 + 2] - 0.01;
  const shirtFaces = bodyFaces.filter((f) => !f.v.some((v) => { const s = shares(v); return s.al + s.ar > 0.5 && drapePos[v * 3 + 2] < elbow; }));
  const legsBody = tree(drapePos, legsIdx);
  const bindTree = tree(bodyPos, skinIdx);
  const move = (f) => (pos, rows) => { const t = topFour(rows); return f(M, R, skel, fit.bind, pose, pos, t.si, t.sw); };
  return {
    fit, J, skel, mh, packs, skinIdx, isBody, pose, D, drapePos, legsBody, legsTree: legsBody, bindTree, body: tree(drapePos, triangles(shirtFaces)),
    srcTree: new TriTree(srcPos, skinIdx), helper: R.helper, boneCount: R.BONE_COUNT, neckZ: fit.restAt(J.neck)[2],
    toDrape: move(F.skinPoints), fromDrape: move(F.unskinPoints),
    opts: { shirtHem: 0.885, sleeveLonger: 0.3, waist: 1.02, fork: 0.83, shortsHem: 0.65, studs: 0.013 },
  };
}
