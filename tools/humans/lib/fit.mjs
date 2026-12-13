/**
 * The fit: from MakeHuman's body to a body whose joints are exactly our skeleton's.
 *
 * MakeHuman models a man with his arms held out about 50 degrees, elbows bent and legs a little apart. Our rest pose has
 * the arms hanging and the legs straight. Instead of bending the flesh into our rest pose once and then bending that again
 * for every movement, the mesh is kept in the pose it was sculpted in, with our bone lengths, and that pose is written down
 * as a pose of OUR skeleton (`bind`). The skin is bound there. Our rest pose, a sprint and a throw-in are then all about
 * the same distance from the sculpted shape, which is what keeps the shoulders whole.
 */
import { add, at, clamp, cross, dot, len, mad, mix, mul, norm, smooth, spin, sub, swingTo } from './vec.mjs';
import { toSim } from './source.mjs';

/** Turn (as a function on vectors) whose columns are the given axes. */
const basisQuat = (M, x, y, z) => {
  const q = new Float64Array(4);
  M.quatFromBasis(q, 0, ...x, ...y, ...z);
  return q;
};

/** Which of our limbs a MakeHuman bone belongs to. */
const ARM = /^(shoulder01|upperarm0\d|lowerarm0\d|wrist|metacarpal\d|finger\d-\d)\.(L|R)$/;
const LEG = /^(upperleg0\d|lowerleg0\d|foot|toe\d-\d)\.(L|R)$/;
const HAND = /^(wrist|metacarpal\d|finger\d-\d)\.(L|R)$/;

/** Curl of each finger's three joints, in degrees, for the loosely closed hand a man runs with. */
const CURL = { 1: [10, 26, 30], 2: [28, 42, 24], 3: [36, 46, 24], 4: [40, 48, 26], 5: [42, 46, 28] };
/** How much of the spread between the fingers is taken out. */
const GATHER = 0.85;

/** Bend the fingers of both hands into a relaxed half curl, in the sculpted pose, with MakeHuman's own finger weights. */
export function curlFingers(pos, jc, weights) {
  for (const [side, S] of [['l', 'L'], ['r', 'R']]) {
    const J = (n) => jc[`${side}-${n}`];
    const across = norm(sub(J('finger-2-1'), J('finger-5-1')));
    const along = norm(sub(J('finger-3-1'), J('hand')));
    let palm = norm(cross(across, along)); // out of the palm or out of the back, fixed by the thumb below
    if (dot(palm, sub(J('finger-1-3'), J('finger-2-1'))) < 0) palm = mul(palm, -1);
    for (let f = 1; f <= 5; f++) {
      const joints = [1, 2, 3, 4].map((k) => J(`finger-${f}-${k}`));
      const turns = [];
      // first beside its neighbours: turned about the palm's own axis until it points the way the hand does
      const lie = norm(sub(joints[3], joints[0]));
      const flat = norm(mad(lie, palm, -dot(lie, palm)));
      const aim = f === 1 ? norm(add(mul(along, 0.86), mul(across, 0.24))) : norm(mad(along, across, (3 - f) * 0.045));
      const aimFlat = norm(mad(aim, palm, -dot(aim, palm)));
      const spread = Math.atan2(dot(cross(flat, aimFlat), palm), dot(flat, aimFlat)) * (f === 1 ? 0.7 : GATHER);
      const gather = (p) => add(joints[0], spin(sub(p, joints[0]), palm, spread));
      for (let k = 1; k < 4; k++) joints[k] = gather(joints[k]);
      for (let k = 0; k < 3; k++) {
        const dir = norm(sub(joints[k + 1], joints[k]));
        // the axis that takes the finger towards the palm
        const ax = norm(cross(dir, f === 1 ? norm(add(palm, mul(across, -0.6))) : palm));
        turns.push({ c: joints[k], ax, a: (CURL[f][k] * Math.PI) / 180 });
      }
      // carry a point through joints 0..k, the outermost first
      const through = (p0, k) => {
        let p = gather(p0);
        for (let i = k; i >= 0; i--) p = add(turns[i].c, spin(sub(p, turns[i].c), turns[i].ax, turns[i].a));
        return p;
      };
      const ws = [1, 2, 3].map((k) => weights[`finger${f}-${k}.${S}`]);
      for (let v = 0; v < pos.length / 3; v++) {
        const w = [ws[0]?.[v] ?? 0, ws[1]?.[v] ?? 0, ws[2]?.[v] ?? 0];
        const t = w[0] + w[1] + w[2];
        if (t < 1e-4) continue;
        const p = at(pos, v);
        let out = mul(p, 1 - Math.min(1, t));
        for (let k = 0; k < 3; k++) if (w[k] > 0) out = mad(out, through(p, k), w[k] / Math.max(1, t));
        for (let a = 0; a < 3; a++) pos[v * 3 + a] = out[a];
      }
    }
  }
}

/** Sum of the weights of every bone whose name matches. */
function share(weights, re, side, count) {
  const out = new Float64Array(count);
  for (const [name, w] of Object.entries(weights)) {
    const m = re.exec(name);
    if (m && m[2] === side) for (let i = 0; i < count; i++) out[i] += w[i];
  }
  return out;
}

/**
 * Work out the fit. `M` is src/motion, `R` is src/render/human/rig. Returns the bind pose, `place` (any source point and
 * its limb shares to the fitted body) and `weigh` (a fitted point and its limb shares to bone weights).
 */
export function makeFit(M, R, skel, srcPos, jcMh, mhWeights, opts) {
  const { J } = M;
  const { H, helper } = R;
  const count = srcPos.length / 3;
  const jc = Object.fromEntries(Object.entries(jcMh).map(([k, v]) => [k, toSim(v)]));
  const bodyTop = opts.top;
  const ground = opts.ground;
  const Ht = skel.height;
  const s = (Ht * 1.0) / (bodyTop - ground);
  const rest = M.restPose(skel);
  const fk = M.makeFkOutput(skel.count);
  M.forwardKinematics(skel, rest, fk);
  const restAt = (j) => at(fk.pos, j);

  // ---- the bind pose: the sculpted directions, written as turns of our joints
  const bind = M.makePose();
  bind.rootPos.set(rest.rootPos);
  const limbs = {};
  for (const [side, o] of [['l', 0], ['r', J.hipR - J.hipL]]) {
    const src = (n) => jc[`${side}-${n}`];
    const up = norm(sub(src('elbow'), src('shoulder')));
    const fore = norm(sub(src('hand'), src('elbow')));
    const z1 = mul(up, -1);
    const x1 = norm(mad(fore, up, -dot(fore, up)));
    const y1 = cross(z1, x1);
    const z2 = mul(fore, -1);
    const x2 = cross(y1, z2);
    const thigh = norm(sub(src('knee'), src('upper-leg')));
    const shin = norm(sub(src('ankle'), src('knee')));
    const frame = (dir) => {
      const z = mul(dir, -1);
      const x = norm(mad([1, 0, 0], z, -z[0]));
      return [x, cross(z, x), z];
    };
    const world = { sh: basisQuat(M, x1, y1, z1), el: basisQuat(M, x2, y1, z2), hip: basisQuat(M, ...frame(thigh)), knee: basisQuat(M, ...frame(shin)) };
    const conj = (q) => Float64Array.from([-q[0], -q[1], -q[2], q[3]]);
    const setLocal = (j, parent, w) => M.quatMul(bind.local, j * 4, conj(parent), 0, w, 0);
    const I = Float64Array.from([0, 0, 0, 1]);
    setLocal(J.shoulderL + o, I, world.sh);
    setLocal(J.elbowL + o, world.sh, world.el);
    setLocal(J.hipL + o, I, world.hip);
    setLocal(J.kneeL + o, world.hip, world.knee);
    setLocal(J.ankleL + o, world.knee, I); // the feet stay flat and point forward
    limbs[side] = { up, fore, thigh, shin, x2, o, out: mul(y1, side === 'l' ? 1 : -1) };
  }
  const bw = R.boneWorld(skel, bind, bind.local);
  const bindAt = (j) => at(bw.pos, j);

  // ---- carrying points over
  const hipSrc = mul(add(jc['l-upper-leg'], jc['r-upper-leg']), 0.5);
  const shSrc = mul(add(jc['l-shoulder'], jc['r-shoulder']), 0.5);
  const headSrc = [jc.head[0] + 0.1 * (bodyTop - ground) * 0.12, 0, opts.headCentre];
  const headOurs = restAt(J.head);
  // heights: hip joint and shoulder joint go to ours; the head keeps its own shape about its centre
  const neckLow = shSrc[2] + 0.02;
  const chinSrc = opts.chin;
  const knots = [
    [hipSrc[2], restAt(J.hipL)[2]],
    [shSrc[2], restAt(J.shoulderL)[2]],
    [neckLow, restAt(J.shoulderL)[2] + 0.02 * s],
    [chinSrc, headOurs[2] + (chinSrc - opts.headCentre) * s],
  ];
  const mapZ = (z) => {
    if (z <= knots[0][0]) return knots[0][1] + (z - knots[0][0]) * s;
    for (let i = 1; i < knots.length; i++) {
      const [a, A] = knots[i - 1];
      const [b, B] = knots[i];
      if (z <= b) return A + ((z - a) / (b - a)) * (B - A);
    }
    return headOurs[2] + (z - opts.headCentre) * s;
  };
  const shiftX = (z) => {
    const t1 = smooth(hipSrc[2], shSrc[2], z);
    const t2 = smooth(shSrc[2], chinSrc, z);
    const h = hipSrc[0] + (shSrc[0] - hipSrc[0]) * t1;
    return h + (headSrc[0] - h) * t2;
  };
  /** The slope from neck to shoulder: our shoulder joints sit higher than the sculpted ones, so the muscle between rises. */
  const slope = (p) => {
    const y = Math.abs(p[1]);
    return 0.016 * smooth(0.02, 0.06, y) * smooth(0.185, 0.085, y) * smooth(shSrc[2] - 0.06, shSrc[2] + 0.03, p[2]) * smooth(0.09, 0.02, p[0] - shSrc[0]) * smooth(chinSrc - 0.01, chinSrc - 0.06, p[2]);
  };
  const trunk = (p) => [(p[0] - shiftX(p[2])) * s, p[1] * s, mapZ(p[2]) + slope(p)];

  /** Along a bone: our length over the source's, measured from the near joint; square to it, the plain scale. */
  const alongBone = (p, a, b, dir, A, B, squash = null) => {
    const L = len(sub(b, a));
    const u = dot(sub(p, a), dir);
    const side = mad(sub(p, a), dir, -u);
    const ours = len(sub(B, A));
    const t = clamp(u, 0, L);
    let past = u - t; // beyond either end of the bone
    let round = side;
    if (squash) [round, past] = squash(side, past, u / L);
    return { p: add(A, add(mul(round, s), mul(dir, past * s + (t / L) * ours))), u: u / L };
  };
  const handAlign = {};
  for (const side of ['l', 'r']) {
    const { fore, x2 } = limbs[side];
    const src = (n) => jc[`${side}-${n}`];
    const handDir = norm(sub(src('finger-3-1'), src('hand')));
    const line = swingTo(handDir, norm(mix(fore, handDir, 0.25))); // nearly straight with the forearm
    // thumb side, square to the forearm, against the forearm's own front
    let thumb = spin(sub(src('finger-2-1'), src('finger-5-1')), line.axis, line.angle);
    thumb = norm(mad(thumb, fore, -dot(thumb, fore)));
    const inward = side === 'l' ? 1 : -1;
    const want = spin(x2, fore, -inward * 0.45); // thumb forward, turned a little in, as hands hang
    const ang = Math.atan2(dot(cross(thumb, want), fore), dot(thumb, want));
    handAlign[side] = { line, roll: ang };
  }
  const armPoint = (p, side) => {
    const { up, fore, o } = limbs[side];
    const src = (n) => jc[`${side}-${n}`];
    const S = src('shoulder');
    const E = src('elbow');
    const W = src('hand');
    // our shoulder joints are high and wide, right under the top of a real shoulder: less flesh above and outside them
    const top = norm(mad([0, 0, 1], up, -up[2]));
    const a = alongBone(p, S, E, up, bindAt(J.shoulderL + o), bindAt(J.elbowL + o), (side3, past, u) => {
      const near = smooth(0.62, 0.02, u);
      const h = dot(side3, top);
      const out = limbs[side].out;
      const w = dot(side3, out);
      // the joint itself stays exactly on our skeleton's; only the flesh outside it is thinner
      const slim = mad(mul(side3, 1 - 0.08 * near), top, -(h > 0 ? 0.5 : 0) * h * near);
      return [mad(slim, out, -(w > 0 ? 0.36 : 0) * w * near), past < 0 ? past * 0.62 : past];
    });
    const toE = dot(sub(p, E), norm(add(up, fore)));
    const t = smooth(-0.03, 0.03, toE);
    if (t <= 0) return a.p;
    const b = alongBone(p, E, W, fore, bindAt(J.elbowL + o), bindAt(J.wristL + o));
    // the forearm's twist, spread along it, and the hand set in line
    const Wo = bindAt(J.wristL + o);
    const Eo = bindAt(J.elbowL + o);
    const { line, roll } = handAlign[side];
    let q = b.p;
    const bend = smooth(0.93, 1.07, b.u);
    if (bend > 0) q = add(Wo, spin(sub(q, Wo), line.axis, line.angle * bend));
    const tw = roll * smooth(0.12, 1.0, b.u);
    q = add(Eo, spin(sub(q, Eo), fore, tw));
    return mix(a.p, q, t);
  };
  const legPoint = (p, side) => {
    const { thigh, shin, o } = limbs[side];
    const src = (n) => jc[`${side}-${n}`];
    const K = src('knee');
    const A = src('ankle');
    const a = alongBone(p, src('upper-leg'), K, thigh, bindAt(J.hipL + o), bindAt(J.kneeL + o));
    const t = smooth(0.05, -0.05, p[2] - K[2]);
    let q = a.p;
    if (t > 0) q = mix(q, alongBone(p, K, A, shin, bindAt(J.kneeL + o), bindAt(J.ankleL + o)).p, t);
    const f = smooth(A[2] + 0.035, A[2] - 0.005, p[2]);
    if (f > 0) {
      const Ao = bindAt(J.ankleL + o);
      const d = sub(p, A);
      // the height of the ankle is ours: the sole ends where the boot's sole begins
      const kz = (Ao[2] - opts.soleHeight) / (A[2] - ground);
      q = mix(q, [Ao[0] + d[0] * s * opts.footLength, Ao[1] + d[1] * s, Ao[2] + d[2] * (d[2] < 0 ? kz : s)], f);
    }
    return q;
  };

  const limbShares = {
    l: { arm: share(mhWeights, ARM, 'L', count), leg: share(mhWeights, LEG, 'L', count), clav: mhWeights['clavicle.L'], hand: share(mhWeights, HAND, 'L', count) },
    r: { arm: share(mhWeights, ARM, 'R', count), leg: share(mhWeights, LEG, 'R', count), clav: mhWeights['clavicle.R'], hand: share(mhWeights, HAND, 'R', count) },
  };
  /** Limb shares of a point held to three body vertices. */
  const sharesOf = (idx, w) => {
    const get = (a) => (a ? Math.max(0, w[0] * a[idx[0]] + w[1] * a[idx[1]] + w[2] * a[idx[2]]) : 0);
    const out = { al: get(limbShares.l.arm), ar: get(limbShares.r.arm), ll: get(limbShares.l.leg), lr: get(limbShares.r.leg), cl: get(limbShares.l.clav), cr: get(limbShares.r.clav) };
    const t = Math.max(1, out.al + out.ar + out.ll + out.lr);
    for (const k of Object.keys(out)) out[k] /= t;
    return out;
  };

  /** Source point (our axes, metres) to the fitted body in the bind pose. */
  const place = (p, sh) => {
    // the shoulder blades' region moves part of the way with the shoulder joint, so the widening is gradual
    const al = Math.min(1, sh.al + sh.cl * 0.5);
    const ar = Math.min(1, sh.ar + sh.cr * 0.5);
    const rest1 = Math.max(0, 1 - al - ar - sh.ll - sh.lr);
    let out = mul(trunk(p), rest1);
    const t = rest1 + al + ar + sh.ll + sh.lr;
    if (al) out = mad(out, armPoint(p, 'l'), al);
    if (ar) out = mad(out, armPoint(p, 'r'), ar);
    if (sh.ll) out = mad(out, legPoint(p, 'l'), sh.ll);
    if (sh.lr) out = mad(out, legPoint(p, 'r'), sh.lr);
    out = mul(out, 1 / t);
    const big = 1 + (opts.headScale - 1) * smooth(chinSrc - 0.035, chinSrc + 0.01, p[2]);
    return big === 1 ? out : add(headOurs, mul(sub(out, headOurs), big));
  };

  // ---- bone weights of a fitted point
  const k = Ht / 1.8;
  const zOf = (j) => restAt(j)[2];
  /** parent, half bone, child shares across a joint: d is how far past the joint, r the reach of the bend. */
  const joint3 = (d, r) => {
    const t = clamp(d / r, -1, 1);
    const half = smooth(1, 0, Math.abs(t));
    return t < 0 ? [1 - half, half, 0] : [0, half, 1 - half];
  };
  const weigh = (p, sh, o = {}) => {
    const w = new Float64Array(R.BONE_COUNT);
    const put = (j, v) => { if (v > 0) w[j] += v; };
    const z = p[2];
    const t1 = smooth(zOf(J.spine) - 0.07 * k, zOf(J.spine) + 0.07 * k, z);
    const t2 = smooth(zOf(J.chest) - 0.1 * k, zOf(J.chest) + 0.05 * k, z);
    const t3 = smooth(zOf(J.neck) - 0.035 * k, zOf(J.neck) + 0.05 * k, z + (p[0] > 0 ? 0 : 0.0));
    // the jaw hangs lower in front than the skull does behind, so the line between neck and head slopes
    const line = zOf(J.head) - 0.105 * k + clamp(-p[0] - 0.01, -0.06, 0.06) * 0.7;
    const t4 = smooth(line - 0.03 * k, line + 0.022 * k, z);
    const arms = sh.al + sh.ar;
    const legs = sh.ll + sh.lr;
    const body = Math.max(0, 1 - arms - legs);
    put(J.pelvis, body * (1 - t1));
    put(J.spine, body * t1 * (1 - t2));
    put(J.chest, body * t1 * t2 * (1 - t3));
    put(J.neck, body * t1 * t2 * t3 * (1 - t4));
    put(J.head, body * t1 * t2 * t3 * t4);
    for (const [left, v] of [[true, sh.al], [false, sh.ar]]) {
      if (v <= 0) continue;
      const l = limbs[left ? 'l' : 'r'];
      const S = bindAt(J.shoulderL + l.o);
      const E = bindAt(J.elbowL + l.o);
      const W = bindAt(J.wristL + l.o);
      const u = dot(sub(p, S), l.up) / len(sub(E, S));
      const half = smooth(0.3, -0.02, u);
      const full = smooth(0.3, 0.75, u);
      const e = joint3(dot(sub(p, E), norm(add(l.up, l.fore))), 0.05 * k);
      const uf = dot(sub(p, E), l.fore) / len(sub(W, E));
      const tw = smooth(0.25, 0.65, uf);
      const wr = smooth(0.94, 1.06, uf);
      put(helper(H.shoulderHalf, left), v * e[0] * half);
      put(helper(H.armSwing, left), v * e[0] * (1 - half) * (1 - full));
      put(J.shoulderL + l.o, v * e[0] * (1 - half) * full);
      put(helper(H.elbowHalf, left), v * e[1]);
      put(J.elbowL + l.o, v * e[2] * (1 - tw));
      put(helper(H.foreTwist, left), v * e[2] * tw * (1 - wr));
      put(J.wristL + l.o, v * e[2] * tw * wr);
    }
    for (const [left, v] of [[true, sh.ll], [false, sh.lr]]) {
      if (v <= 0) continue;
      const l = limbs[left ? 'l' : 'r'];
      const Hp = bindAt(J.hipL + l.o);
      const K = bindAt(J.kneeL + l.o);
      const A = bindAt(J.ankleL + l.o);
      const down = dot(sub(p, Hp), l.thigh);
      const half = smooth(0.16 * k, 0.0, down);
      const kn = joint3(dot(sub(p, K), norm(add(l.thigh, l.shin))), 0.065 * k);
      const an = o.boot ? 1 : smooth(A[2] + 0.09 * k, A[2] + 0.02 * k, z);
      put(helper(H.hipHalf, left), v * kn[0] * half);
      put(J.hipL + l.o, v * kn[0] * (1 - half));
      put(helper(H.kneeHalf, left), v * kn[1]);
      put(J.kneeL + l.o, v * kn[2] * (1 - an));
      put(J.ankleL + l.o, v * kn[2] * an);
    }
    return w;
  };

  return { bind, headSource: headSrc, bindWorld: bw, scale: s, jc, limbs, place, weigh, sharesOf, restAt, bindAt };
}

/** The four biggest weights of each row, normalised. Returns flat index and weight lists. */
export function topFour(rows) {
  const si = new Uint8Array(rows.length * 4);
  const sw = new Float32Array(rows.length * 4);
  rows.forEach((w, i) => {
    const order = [...w.keys()].filter((j) => w[j] > 2e-3).sort((a, b) => w[b] - w[a] || a - b).slice(0, 4);
    const t = order.reduce((q, j) => q + w[j], 0);
    if (!order.length) throw new Error(`vertex ${i} has no weight`);
    order.forEach((j, q) => {
      si[i * 4 + q] = j;
      sw[i * 4 + q] = w[j] / t;
    });
  });
  return { si, sw };
}

/** Skin points with a pose (build-time copy of what the graphics card does), for drapes, tests and checks. */
export function skinPoints(M, R, skel, bind, pose, pos, si, sw) {
  const A = R.boneWorld(skel, bind, bind.local);
  const B = R.boneWorld(skel, pose, bind.local);
  const out = new Float64Array(pos.length);
  const v = new Float64Array(3);
  const inv = new Float64Array(4);
  for (let i = 0; i < pos.length / 3; i++)
    for (let q = 0; q < 4; q++) {
      const w = sw[i * 4 + q];
      if (!w) continue;
      const j = si[i * 4 + q];
      for (let a = 0; a < 3; a++) inv[a] = -A.rot[j * 4 + a];
      inv[3] = A.rot[j * 4 + 3];
      M.rotateVec(v, 0, inv, 0, pos[i * 3] - A.pos[j * 3], pos[i * 3 + 1] - A.pos[j * 3 + 1], pos[i * 3 + 2] - A.pos[j * 3 + 2]);
      M.rotateVec(v, 0, B.rot, j * 4, v[0], v[1], v[2]);
      for (let a = 0; a < 3; a++) out[i * 3 + a] += w * (v[a] + B.pos[j * 3 + a]);
    }
  return out;
}

/** The other way: points placed by eye in some pose, taken back to the modelled pose with the bones they will hang on. */
export function unskinPoints(M, R, skel, bind, pose, pos, si, sw) {
  const A = R.boneWorld(skel, bind, bind.local);
  const B = R.boneWorld(skel, pose, bind.local);
  // each bone's move as a 3 by 4 table
  const T = [];
  const v = new Float64Array(3);
  const inv = new Float64Array(4);
  for (let j = 0; j < R.BONE_COUNT; j++) {
    const m = new Float64Array(12);
    for (let a = 0; a < 3; a++) inv[a] = -A.rot[j * 4 + a];
    inv[3] = A.rot[j * 4 + 3];
    for (let c = 0; c < 4; c++) {
      const e = [c === 0 ? 1 : 0, c === 1 ? 1 : 0, c === 2 ? 1 : 0];
      const o = c === 3 ? [-A.pos[j * 3], -A.pos[j * 3 + 1], -A.pos[j * 3 + 2]] : e;
      M.rotateVec(v, 0, inv, 0, o[0], o[1], o[2]);
      M.rotateVec(v, 0, B.rot, j * 4, v[0], v[1], v[2]);
      for (let r = 0; r < 3; r++) m[r * 4 + c] = v[r] + (c === 3 ? B.pos[j * 3 + r] : 0);
    }
    T.push(m);
  }
  const out = new Float64Array(pos.length);
  for (let i = 0; i < pos.length / 3; i++) {
    const m = new Float64Array(12);
    for (let q = 0; q < 4; q++) for (let k = 0; k < 12; k++) m[k] += sw[i * 4 + q] * T[si[i * 4 + q]][k];
    const p = [pos[i * 3] - m[3], pos[i * 3 + 1] - m[7], pos[i * 3 + 2] - m[11]];
    const [a, b, c, d, e, f, g, h, k] = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
    const det = a * (e * k - f * h) - b * (d * k - f * g) + c * (d * h - e * g);
    out[i * 3] = ((e * k - f * h) * p[0] + (c * h - b * k) * p[1] + (b * f - c * e) * p[2]) / det;
    out[i * 3 + 1] = ((f * g - d * k) * p[0] + (a * k - c * g) * p[1] + (c * d - a * f) * p[2]) / det;
    out[i * 3 + 2] = ((d * h - e * g) * p[0] + (b * g - a * h) * p[1] + (a * e - b * d) * p[2]) / det;
  }
  return out;
}

/**
 * The neck, worked by hand: the two muscles from behind the ears to the collar bone, the hollow between them, the voice box,
 * and the back and sides widening into the shoulders. `c` is the head's centre; points and answer are in the fitted body.
 */
export function shapeNeck(p, c) {
  const q = sub(p, c);
  if (q[2] > -0.04 || q[2] < -0.26 || Math.hypot(q[0], q[1]) > 0.2) return p;
  const axis = [-0.018, 0, 0];
  const away = norm([q[0] - axis[0], q[1], 0]);
  let push = 0;
  const side = Math.sign(q[1]) || 1;
  const top = [-0.022, 0.07 * side, -0.045];
  const low = [0.052, 0.014 * side, -0.195];
  const d = sub(low, top);
  const t = clamp(dot(sub(q, top), d) / dot(d, d), 0, 1);
  const away2 = len(sub(q, mad(top, d, t)));
  const onNeck = smooth(-0.07, -0.1, q[2]);
  push += 0.0065 * Math.exp(-((away2 / 0.015) ** 2)) * onNeck;
  // the hollow in front of it
  push -= 0.0035 * smooth(0.03, 0.0, Math.abs(Math.abs(q[1]) - 0.026)) * smooth(0.02, 0.05, q[0]) * smooth(-0.13, -0.16, q[2]);
  // the voice box
  push += 0.0055 * Math.exp(-((q[1] / 0.011) ** 2) - (((q[2] + 0.152) / 0.016) ** 2)) * (q[0] > 0.02 ? 1 : 0);
  // the base spreads: least in front, most at the sides and back
  const back = smooth(0.04, -0.03, q[0]);
  push += 0.02 * smooth(-0.125, -0.195, q[2]) * (0.2 + 0.8 * back);
  return mad(p, away, push);
}
