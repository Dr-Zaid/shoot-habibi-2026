/**
 * The footballer's body: one smooth skinned mesh built in code from the motion skeleton, with the kit, the face and the
 * hair drawn from data. Nothing is downloaded: every vertex and every pixel is made here.
 *
 * How it is built
 * - The body is a set of lofted tubes of rings (torso to collar, neck, head, each arm, each leg, each boot, the hands),
 *   all in one geometry. Tubes meet where cloth meets: the thigh comes out of the shorts leg, the arm out of the sleeve,
 *   the leg into the boot. Colour boundaries sit on ring edges (a hem is a small lip), so they stay crisp at any size.
 * - Everything is built in the simulation's axes (x forward, y left, z up) in the rest pose, which is the bind pose.
 *   The whole character sits under a group turned -90 degrees about x, so sim axes become three.js axes (x, z, -y)
 *   exactly as src/render/stage.ts maps them, and the solver's numbers copy onto the bones with no swapping.
 * - Skin weights are smooth functions of the bind position along each chain (smoothstep bands about one limb radius
 *   either side of a joint), up to 4 bones a vertex. The hands and boots are rigid on the wrist and ankle.
 * - Two materials: the head and the torso carry a canvas texture (face, hair, shirt, shorts, numbers); every other part
 *   is coloured per vertex. Two draw calls a player.
 *
 * Since step 7c the skeleton's hip and shoulder joints sit at the joint centres (docs/research.md 9.9), so the legs and
 * arms are drawn round their bones; only the top of each upper arm sits 1 cm in (0 at the elbow), so the deltoid
 * meets the shirt. The shorts are the top of each leg tube, cut boxy, the two legs overlapping a little at a centre
 * seam and tucked under the shirt's hem lip.
 */
import * as THREE from 'three';
import { J, JOINT_COUNT, PARENT, makeSkeleton, type Pose, type Skeleton } from '../motion';

// ------------------------------------------------------------------------------------------------ data

export type HairStyle = 'bald' | 'buzz' | 'short' | 'curlyTop';
export type BeardStyle = 'none' | 'stubble' | 'goatee' | 'full';
export const HAIR_STYLES: readonly HairStyle[] = ['bald', 'buzz', 'short', 'curlyTop'];
export const BEARD_STYLES: readonly BeardStyle[] = ['none', 'stubble', 'goatee', 'full'];

/** Skin tones to pick from (any CSS hex colour also works). */
export const SKIN_TONES = {
  fair: '#f2cfb8',
  light: '#e2ad88',
  tan: '#c68b5f',
  olive: '#a9764c',
  brown: '#7b4b2e',
  deep: '#4f2f1f',
} as const;

/** Heights and builds the motion solver is tested for (queue Q3, step 7a). */
export const HEIGHT_RANGE = [1.65, 1.95] as const;
export const BUILD_RANGE = [0.9, 1.1] as const;

export interface KitColours {
  /** Main shirt colour. */
  shirt: string;
  /** Sleeves; the shirt colour when left out. */
  sleeves?: string;
  /** Collar, cuffs and the trim on the socks; the shirt colour when left out. */
  trim?: string;
  shorts: string;
  socks: string;
  boots: string;
  /** Colour of the shirt numbers. */
  number: string;
}

export interface CharacterLook {
  /** Skin colour, a CSS hex colour (see SKIN_TONES). */
  skin: string;
  hair: HairStyle;
  hairColour: string;
  beard: BeardStyle;
  /** 1 is average; widths and muscle scale with it. Kept inside BUILD_RANGE. */
  build: number;
  /** Metres. Kept inside HEIGHT_RANGE. */
  height: number;
  kit: KitColours;
  /** Shirt number, 1 to 99. */
  number: number;
}

export interface Character {
  /** Add this to the scene. It is turned so the simulation's axes map onto three.js axes. */
  readonly root: THREE.Group;
  readonly mesh: THREE.SkinnedMesh;
  /** The motion skeleton the body was built on: poses for this player must come from a solver using it. */
  readonly skeleton: Skeleton;
  /** One three.js bone per motion joint, same order (src/motion/skeleton.ts J). */
  readonly bones: readonly THREE.Bone[];
  readonly triangles: number;
  readonly look: CharacterLook;
  /** Copy a solver pose onto the bones. Allocates nothing. */
  applyPose(pose: Pose): void;
  dispose(): void;
}

// ------------------------------------------------------------------------------------------------ small maths

type V3 = [number, number, number];
type RGB = [number, number, number];

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Smooth 0 to 1 as x goes from e0 to e1 (e0 may be above e1, then it falls instead). */
function smooth(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
function norm(a: V3): V3 {
  const l = len(a);
  return l < 1e-12 ? [0, 0, 1] : [a[0] / l, a[1] / l, a[2] / l];
}

const tmpColour = new THREE.Color();
/** CSS hex to linear RGB (vertex colours are linear). */
function rgb(hex: string, k = 1): RGB {
  tmpColour.set(hex);
  return [tmpColour.r * k, tmpColour.g * k, tmpColour.b * k];
}
/** Mix two CSS colours in sRGB, for the canvas painter. */
function mixHex(a: string, b: string, t: number): string {
  const out = new THREE.Color(a).lerp(new THREE.Color(b), t);
  return `#${out.getHexString()}`;
}
function shadeHex(hex: string, k: number): string {
  const c = new THREE.Color(hex);
  c.multiplyScalar(k);
  return `#${c.getHexString()}`;
}

// ------------------------------------------------------------------------------------------------ mesh builder

/** Bone weights for a bind-space position (sim axes). */
type WeightFn = (p: V3) => ArrayLike<number>;

class MeshData {
  readonly pos: number[] = [];
  readonly nrm: number[] = [];
  readonly uv: number[] = [];
  readonly col: number[] = [];
  readonly si: number[] = [];
  readonly sw: number[] = [];
  readonly idxTex: number[] = [];
  readonly idxSolid: number[] = [];
  private readonly order: number[] = [];

  vertex(p: V3, n: V3, u: number, v: number, c: RGB, w: ArrayLike<number>): number {
    const i = this.pos.length / 3;
    this.pos.push(p[0], p[1], p[2]);
    this.nrm.push(n[0], n[1], n[2]);
    this.uv.push(u, v);
    this.col.push(c[0], c[1], c[2]);
    // the four biggest weights, normalised
    const order = this.order;
    order.length = 0;
    for (let j = 0; j < JOINT_COUNT; j++) if ((w[j] ?? 0) > 1e-4) order.push(j);
    order.sort((a, b) => (w[b] ?? 0) - (w[a] ?? 0));
    let total = 0;
    for (let k = 0; k < 4 && k < order.length; k++) total += w[order[k]!] ?? 0;
    for (let k = 0; k < 4; k++) {
      const j = order[k];
      if (j === undefined || total <= 0) {
        this.si.push(0);
        this.sw.push(k === 0 && total <= 0 ? 1 : 0);
      } else {
        this.si.push(j);
        this.sw.push((w[j] ?? 0) / total);
      }
    }
    return i;
  }

  normalAt(i: number): V3 {
    return [this.nrm[i * 3]!, this.nrm[i * 3 + 1]!, this.nrm[i * 3 + 2]!];
  }
  posAt(i: number): V3 {
    return [this.pos[i * 3]!, this.pos[i * 3 + 1]!, this.pos[i * 3 + 2]!];
  }

  /** A triangle, wound so its face points the way its vertex normals do. */
  tri(a: number, b: number, c: number, textured: boolean): void {
    const pa = this.posAt(a);
    const g = cross(sub(this.posAt(b), pa), sub(this.posAt(c), pa));
    if (len(g) < 1e-14) return; // degenerate (a ring of zero size)
    const n = add(add(this.normalAt(a), this.normalAt(b)), this.normalAt(c));
    const list = textured ? this.idxTex : this.idxSolid;
    if (dot(g, n) >= 0) list.push(a, b, c);
    else list.push(a, c, b);
  }
}

interface SurfaceSpec {
  /** Rows of points, each a closed loop of the same count. */
  rows: V3[][];
  centres: V3[];
  crease: boolean[];
  colour: RGB[];
  colourAfter: RGB[];
  v: number[];
  /** Texture u for column j of n (j runs 0..n; column n repeats column 0's point). */
  u: (j: number, n: number) => number;
  textured: boolean;
  weights: WeightFn;
  capStart?: V3;
  capEnd?: V3;
  /** Optional per-vertex colour (row, column, point); overrides `colour`. */
  vertexColour?: (i: number, j: number, p: V3) => RGB;
}

/**
 * A closed tube surface through rows of points. A crease row is emitted twice with one-sided normals (a hard edge, for
 * hems); a row whose colour changes is emitted twice with shared normals. Ends can be closed with a fan to a point.
 */
function surface(m: MeshData, s: SurfaceSpec): void {
  const R = s.rows.length;
  const N = s.rows[0]!.length;
  const P = (i: number, j: number): V3 => s.rows[i]![((j % N) + N) % N]!;
  // which way is out: compare the plain cross product with the radial direction on the middle row
  const mid = Math.floor(R / 2);
  const along0 = sub(s.centres[R - 1]!, s.centres[0]!);
  let vote = 0;
  for (let j = 0; j < N; j++) {
    const tr = sub(P(mid, j + 1), P(mid, j - 1));
    const n0 = cross(tr, along0);
    vote += dot(n0, sub(P(mid, j), s.centres[mid]!));
  }
  const sign = vote >= 0 ? 1 : -1;

  const alongAt = (i: number, mode: 'c' | 'b' | 'a', j: number): V3 => {
    const fwd = i < R - 1 ? sub(P(i + 1, j), P(i, j)) : null;
    const back = i > 0 ? sub(P(i, j), P(i - 1, j)) : null;
    const ok = (v: V3 | null) => v !== null && len(v) > 1e-7;
    if (mode === 'b' && ok(back)) return back!;
    if (mode === 'a' && ok(fwd)) return fwd!;
    if (ok(fwd) && ok(back)) return add(fwd!, back!);
    if (ok(fwd)) return fwd!;
    if (ok(back)) return back!;
    // coincident neighbours: reach one further
    if (i < R - 2) return sub(P(i + 2, j), P(i, j));
    if (i > 1) return sub(P(i, j), P(i - 2, j));
    return along0;
  };
  const emitRow = (i: number, mode: 'c' | 'b' | 'a', c: RGB): number[] => {
    const out: number[] = [];
    for (let j = 0; j <= N; j++) {
      const p = P(i, j);
      const tr = sub(P(i, j + 1), P(i, j - 1));
      let n = scale(cross(tr, alongAt(i, mode, j)), sign);
      if (len(n) < 1e-12) n = sub(p, s.centres[i]!);
      const col = s.vertexColour ? s.vertexColour(i, j, p) : c;
      out.push(m.vertex(p, norm(n), s.u(j, N), s.v[i]!, col, s.weights(p)));
    }
    return out;
  };
  const before: number[][] = [];
  const after: number[][] = [];
  for (let i = 0; i < R; i++) {
    const c0 = s.colour[i]!;
    const c1 = s.colourAfter[i]!;
    const split = c0[0] !== c1[0] || c0[1] !== c1[1] || c0[2] !== c1[2];
    if (s.crease[i]) {
      before.push(emitRow(i, 'b', c0));
      after.push(emitRow(i, 'a', c1));
    } else if (split) {
      before.push(emitRow(i, 'c', c0));
      after.push(emitRow(i, 'c', c1));
    } else {
      const r = emitRow(i, 'c', c0);
      before.push(r);
      after.push(r);
    }
  }
  for (let i = 0; i < R - 1; i++) {
    const A = after[i]!;
    const B = before[i + 1]!;
    for (let j = 0; j < N; j++) {
      m.tri(A[j]!, B[j]!, A[j + 1]!, s.textured);
      m.tri(A[j + 1]!, B[j]!, B[j + 1]!, s.textured);
    }
  }
  const cap = (q: V3, rowIdx: number[], i: number) => {
    const out = sub(q, s.centres[i]!);
    const n = len(out) > 1e-9 ? norm(out) : norm(scale(along0, i === 0 ? -1 : 1));
    const col = s.vertexColour ? s.vertexColour(i, 0, q) : s.colour[i]!;
    const c = m.vertex(q, n, s.u(N / 2, N), s.v[i]!, col, s.weights(q));
    for (let j = 0; j < N; j++) m.tri(c, rowIdx[j]!, rowIdx[j + 1]!, s.textured);
  };
  if (s.capStart) cap(s.capStart, before[0]!, 0);
  if (s.capEnd) cap(s.capEnd, after[R - 1]!, R - 1);
}

/** One ring of a loft: a superellipse round centre c, its half sizes along +a, -a, +b, -b. */
interface Ring {
  c: V3;
  a: V3;
  b: V3;
  ef: number;
  eb: number;
  el: number;
  er: number;
  n: number;
  v: number;
  colour: RGB;
  colourAfter?: RGB;
  crease?: boolean;
}

function ringPoint(r: Ring, th: number): V3 {
  const ca = Math.cos(th);
  const sb = Math.sin(th);
  const e = 2 / r.n;
  const pa = Math.sign(ca) * Math.abs(ca) ** e * (ca >= 0 ? r.ef : r.eb);
  const pb = Math.sign(sb) * Math.abs(sb) ** e * (sb >= 0 ? r.el : r.er);
  return [r.c[0] + r.a[0] * pa + r.b[0] * pb, r.c[1] + r.a[1] * pa + r.b[1] * pb, r.c[2] + r.a[2] * pa + r.b[2] * pb];
}

interface LoftOpts {
  segments: number;
  /** Angle of column 0 (column j is at th0 + 2 pi j / segments). */
  th0?: number;
  textured?: boolean;
  u?: (j: number, n: number) => number;
  weights: WeightFn;
  capStart?: V3;
  capEnd?: V3;
}

function loft(m: MeshData, rings: Ring[], o: LoftOpts): void {
  const N = o.segments;
  const th0 = o.th0 ?? 0;
  surface(m, {
    rows: rings.map((r) => Array.from({ length: N }, (_, j) => ringPoint(r, th0 + (2 * Math.PI * j) / N))),
    centres: rings.map((r) => r.c),
    crease: rings.map((r) => !!r.crease),
    colour: rings.map((r) => r.colour),
    colourAfter: rings.map((r) => r.colourAfter ?? r.colour),
    v: rings.map((r) => r.v),
    u: o.u ?? ((j, n) => j / n),
    textured: !!o.textured,
    weights: o.weights,
    capStart: o.capStart,
    capEnd: o.capEnd,
  });
}

/** An ellipsoid with its pole along `ax`, half sizes (along ax, along b1, along b2). */
function ellipsoid(m: MeshData, c: V3, ax: V3, b1: V3, r: V3, colour: RGB, weights: WeightFn, lat = 6, lon = 8): void {
  const b2 = cross(ax, b1);
  const rings: Ring[] = [];
  for (let i = 1; i < lat; i++) {
    const ph = (Math.PI * i) / lat;
    const cc = add(c, scale(ax, -r[0] * Math.cos(ph)));
    const s = Math.sin(ph);
    rings.push({ c: cc, a: b1, b: b2, ef: r[1] * s, eb: r[1] * s, el: r[2] * s, er: r[2] * s, n: 2, v: 0, colour });
  }
  loft(m, rings, { segments: lon, weights, capStart: add(c, scale(ax, -r[0])), capEnd: add(c, scale(ax, r[0])) });
}

// ------------------------------------------------------------------------------------------------ the body plan

const X: V3 = [1, 0, 0];
const Y: V3 = [0, 1, 0];
const Z: V3 = [0, 0, 1];

/** Design heights are given for a 1.80 m player and scaled by height / 1.8. */
const REF_H = 1.8;
/** The head is drawn this much bigger than life, so it reads at the match camera (cartoon style). */
const HEAD_SCALE = 1.06;

/** Texture atlas: head on the left half, torso on the right half. */
const ATLAS_W = 1024;
const ATLAS_H = 512;
/** Front of the face gets half the head's texture width: columns are spread unevenly round the head. */
const FACE_HALF_ANGLE = 1.0;

/** Head texture u (0..1 inside the head's half) for an angle round the head, 0 = straight ahead, + = his left. */
function headU(th: number): number {
  const A = FACE_HALF_ANGLE;
  if (th < -A) return (0.25 * (th + Math.PI)) / (Math.PI - A);
  if (th > A) return 0.75 + (0.25 * (th - A)) / (Math.PI - A);
  return 0.25 + (0.5 * (th + A)) / (2 * A);
}
/** d(headU)/d(angle) at an angle. */
function headUSlope(th: number): number {
  return Math.abs(th) <= FACE_HALF_ANGLE ? 0.5 / (2 * FACE_HALF_ANGLE) : 0.25 / (Math.PI - FACE_HALF_ANGLE);
}

/**
 * Head profile at 1.80 m (before HEAD_SCALE), round the head joint: height zr, half width, front and back depth,
 * centre shift forward, superellipse power.
 */
const HEAD_ROWS: readonly (readonly [number, number, number, number, number, number])[] = [
  [-0.113, 0.026, 0.05, 0.012, 0.022, 2.2],
  [-0.103, 0.048, 0.068, 0.034, 0.016, 2.2],
  [-0.084, 0.06, 0.08, 0.055, 0.01, 2.3],
  [-0.058, 0.069, 0.086, 0.074, 0.006, 2.3],
  [-0.032, 0.074, 0.09, 0.088, 0.003, 2.3],
  [-0.006, 0.077, 0.092, 0.097, 0, 2.3],
  [0.022, 0.079, 0.092, 0.102, 0, 2.3],
  [0.052, 0.077, 0.087, 0.102, 0, 2.2],
  [0.078, 0.07, 0.077, 0.095, 0, 2.1],
  [0.098, 0.057, 0.062, 0.078, 0, 2.05],
  [0.111, 0.04, 0.043, 0.055, 0, 2.0],
  [0.119, 0.021, 0.022, 0.029, 0, 2.0],
];
const HEAD_BOTTOM = -0.118;
const HEAD_TOP = 0.123;

/** Hairline height (zr at 1.80 m) round the head for the hair shell: forehead, temples, above the ears, the nape. */
function hairlineZ(th: number): number {
  const a = Math.abs(th);
  const pts: [number, number][] = [
    [0, 0.064],
    [0.45, 0.06],
    [0.85, 0.05],
    [1.25, 0.028],
    [1.6, 0.022],
    [2.1, 0.0],
    [2.6, -0.035],
    [Math.PI, -0.048],
  ];
  for (let i = 1; i < pts.length; i++) {
    const [a1, z1] = pts[i]!;
    const [a0, z0] = pts[i - 1]!;
    if (a <= a1) return lerp(z0, z1, smooth(0, 1, (a - a0) / (a1 - a0)));
  }
  return pts[pts.length - 1]![1];
}

interface Dims {
  k: number;
  build: number;
  /** Rest-pose world position of each joint (sim axes). */
  jp: V3[];
}

function restJoints(skel: Skeleton): V3[] {
  const out: V3[] = [];
  for (let j = 0; j < skel.count; j++) {
    const o: V3 = [skel.offset[j * 3]!, skel.offset[j * 3 + 1]!, skel.offset[j * 3 + 2]!];
    const p = skel.parent[j]!;
    out.push(p < 0 ? [0, 0, skel.restRootHeight] : add(out[p]!, o));
  }
  return out;
}

function weightsOf(pairs: [number, number][]): Float64Array {
  const w = new Float64Array(JOINT_COUNT);
  for (const [j, v] of pairs) w[j] = (w[j] ?? 0) + v;
  return w;
}

/** Torso, neck and head chain: pelvis, spine, chest, neck, head by height. */
function spineWeights(d: Dims, z: number): Float64Array {
  const { k, jp } = d;
  const t1 = smooth(jp[J.spine]![2] - 0.06 * k, jp[J.spine]![2] + 0.06 * k, z);
  const t2 = smooth(jp[J.chest]![2] - 0.08 * k, jp[J.chest]![2] + 0.03 * k, z);
  const t3 = smooth(jp[J.neck]![2] - 0.02 * k, jp[J.neck]![2] + 0.05 * k, z);
  const t4 = smooth(jp[J.head]![2] - 0.09 * k, jp[J.head]![2] - 0.05 * k, z);
  return weightsOf([
    [J.pelvis, 1 - t1],
    [J.spine, t1 * (1 - t2)],
    [J.chest, t1 * t2 * (1 - t3)],
    [J.neck, t1 * t2 * t3 * (1 - t4)],
    [J.head, t1 * t2 * t3 * t4],
  ]);
}

/** How much of a hip bone the pelvis zone takes at this height (shared by the shorts and the top of the thigh). */
function hipShare(d: Dims, z: number): number {
  const hz = d.jp[J.hipL]![2];
  return smooth(hz + 0.05 * d.k, hz - 0.11 * d.k, z);
}
/** How much of an arm the shoulder takes at this height (shared by the deltoid and the shirt's shoulder). */
function shoulderShare(d: Dims, z: number): number {
  const sz = d.jp[J.shoulderL]![2];
  return 0.72 + 0.28 * smooth(sz, sz - 0.06 * d.k, z);
}

function torsoWeights(d: Dims, p: V3): Float64Array {
  const w = spineWeights(d, p[2]);
  const { k } = d;
  const side = p[1] >= 0 ? 1 : -1;
  const ay = Math.abs(p[1]);
  // below the waist: the shorts follow the thigh on their side
  const hs = smooth(0.03 * k, 0.13 * k, ay) * hipShare(d, p[2]);
  if (hs > 0) {
    const hip = side > 0 ? J.hipL : J.hipR;
    for (let j = 0; j < JOINT_COUNT; j++) w[j] = w[j]! * (1 - hs);
    w[hip] = w[hip]! + hs;
  }
  // the shirt's shoulder follows the arm a little
  const sz = d.jp[J.shoulderL]![2];
  const ss = 0.18 * smooth(0.13 * k * d.build, 0.2 * k * d.build, ay) * smooth(sz - 0.1 * k, sz - 0.02 * k, p[2]);
  if (ss > 0) {
    const sh = side > 0 ? J.shoulderL : J.shoulderR;
    for (let j = 0; j < JOINT_COUNT; j++) w[j] = w[j]! * (1 - ss);
    w[sh] = w[sh]! + ss;
  }
  return w;
}

function armWeights(d: Dims, side: number, p: V3): Float64Array {
  const sh = side > 0 ? J.shoulderL : J.shoulderR;
  const el = side > 0 ? J.elbowL : J.elbowR;
  const ws = shoulderShare(d, p[2]);
  const ez = d.jp[el]![2];
  const we = smooth(ez + 0.035 * d.k, ez - 0.03 * d.k, p[2]);
  const w = spineWeights(d, p[2]);
  for (let j = 0; j < JOINT_COUNT; j++) w[j] = w[j]! * (1 - ws);
  w[sh] = w[sh]! + ws * (1 - we);
  w[el] = w[el]! + ws * we;
  return w;
}

function legWeights(d: Dims, side: number, p: V3): Float64Array {
  const hip = side > 0 ? J.hipL : J.hipR;
  const knee = side > 0 ? J.kneeL : J.kneeR;
  const ankle = side > 0 ? J.ankleL : J.ankleR;
  const wh = hipShare(d, p[2]);
  const kz = d.jp[knee]![2];
  const az = d.jp[ankle]![2];
  const wk = smooth(kz + 0.045 * d.k, kz - 0.04 * d.k, p[2]);
  const wa = 0.85 * smooth(az + 0.07 * d.k, az + 0.015 * d.k, p[2]);
  return weightsOf([
    [J.pelvis, 1 - wh],
    [hip, wh * (1 - wk)],
    [knee, wh * wk * (1 - wa)],
    [ankle, wh * wk * wa],
  ]);
}

interface Palette {
  skin: RGB;
  skinDark: RGB;
  hair: RGB;
  shirt: RGB;
  sleeves: RGB;
  trim: RGB;
  shorts: RGB;
  socks: RGB;
  boots: RGB;
  white: RGB;
}

function palette(look: CharacterLook): Palette {
  const kit = look.kit;
  return {
    skin: rgb(look.skin),
    skinDark: rgb(look.skin, 0.86),
    hair: rgb(look.hairColour),
    shirt: rgb(kit.shirt),
    sleeves: rgb(kit.sleeves ?? kit.shirt),
    trim: rgb(kit.trim ?? kit.shirt),
    shorts: rgb(kit.shorts),
    socks: rgb(kit.socks),
    boots: rgb(kit.boots),
    white: [1, 1, 1],
  };
}

/** Torso texture v for a height (sim z), and the heights its texture spans. */
function torsoSpan(k: number): [number, number] {
  return [0.83 * k, 1.53 * k];
}
const SHIRT_HEM = 1.035;
const COLLAR_Z = 1.515;

function buildTorso(m: MeshData, d: Dims, pal: Palette): void {
  const { k, build } = d;
  const W = k * build;
  const D = k * (0.6 + 0.4 * build);
  const [z0, z1] = torsoSpan(k);
  const v = (z: number) => (z - z0) / (z1 - z0);
  // z, half width, front depth, back depth, forward shift, power, crease
  const rows: [number, number, number, number, number, number, boolean?][] = [
    [0.955, 0.04, 0.03, 0.04, 0, 2.2],
    [0.975, 0.11, 0.06, 0.07, 0, 2.4],
    [0.995, 0.14, 0.06, 0.07, 0, 2.5],
    [SHIRT_HEM, 0.15, 0.066, 0.076, 0, 2.5, true],
    [SHIRT_HEM, 0.186, 0.113, 0.113, 0, 2.5, true],
    [1.065, 0.172, 0.108, 0.106, 0, 2.5],
    [1.115, 0.163, 0.104, 0.099, 0, 2.4],
    [1.185, 0.166, 0.108, 0.099, 0, 2.4],
    [1.25, 0.174, 0.116, 0.103, 0, 2.5],
    [1.31, 0.182, 0.122, 0.107, 0, 2.6],
    [1.36, 0.188, 0.119, 0.109, 0, 2.7],
    [1.41, 0.191, 0.107, 0.105, 0, 2.9],
    [1.45, 0.192, 0.093, 0.1, -0.003, 3.2],
    [1.475, 0.182, 0.08, 0.09, -0.005, 3.4],
    [1.494, 0.15, 0.068, 0.078, -0.005, 3.0],
    [1.51, 0.104, 0.059, 0.068, -0.005, 2.4],
    [1.518, 0.072, 0.056, 0.063, -0.005, 2.2],
    [1.524, 0.066, 0.053, 0.06, -0.005, 2.1, true],
    [1.516, 0.058, 0.048, 0.054, -0.005, 2.1],
  ];
  const rings: Ring[] = rows.map(([z, hw, hf, hb, cx, n, crease]) => ({
    c: [cx * k, 0, z * k],
    a: X,
    b: Y,
    ef: hf * D,
    eb: hb * D,
    el: hw * W,
    er: hw * W,
    n,
    v: v(z * k),
    colour: pal.white,
    crease,
  }));
  // the hem lip: its underside belongs to the shirt
  const hemRow = rows.findIndex((r) => r[0] === SHIRT_HEM);
  rings[hemRow]!.v = v(SHIRT_HEM * k) - 0.004;
  rings[hemRow + 1]!.v = v(SHIRT_HEM * k) + 0.004;
  loft(m, rings, {
    segments: 22,
    th0: Math.PI / 2, // the seam under his left arm: the back (number) and the front are whole
    textured: true,
    u: (j, n) => 0.5 + (0.5 * j) / n,
    weights: (p) => torsoWeights(d, p),
    capStart: [0, 0, 0.95 * k],
    capEnd: [-0.005 * k, 0, 1.5 * k],
  });
}

function buildNeck(m: MeshData, d: Dims, pal: Palette): void {
  const { k } = d;
  const G = k * (0.7 + 0.3 * d.build);
  const rows: [number, number, number, number, number][] = [
    [1.44, 0.061, 0.056, 0.063, -0.004],
    [1.5, 0.06, 0.055, 0.062, -0.004],
    [1.545, 0.058, 0.054, 0.06, -0.002],
    [1.585, 0.056, 0.052, 0.058, 0],
    [1.625, 0.052, 0.046, 0.054, 0],
  ];
  loft(
    m,
    rows.map(([z, hw, hf, hb, cx]) => ({ c: [cx * k, 0, z * k] as V3, a: X, b: Y, ef: hf * G, eb: hb * G, el: hw * G, er: hw * G, n: 2.1, v: 0, colour: pal.skin })),
    { segments: 12, weights: (p) => spineWeights(d, p[2]) },
  );
  // the collar: a short band round the neck opening, in the trim colour, rolled over at the top
  const W = k * d.build;
  const D = k * (0.6 + 0.4 * d.build);
  const collar: [number, number, number, number, boolean?][] = [
    [1.498, 0.08, 0.066, 0.074],
    [1.516, 0.075, 0.062, 0.069],
    [1.531, 0.069, 0.058, 0.065, true],
    [1.526, 0.062, 0.054, 0.06],
  ];
  loft(
    m,
    collar.map(([z, hw, hf, hb, crease]) => ({ c: [-0.005 * k, 0, z * k] as V3, a: X, b: Y, ef: hf * D, eb: hb * D, el: hw * W, er: hw * W, n: 2.2, v: 0, colour: pal.trim, crease })),
    { segments: 16, weights: (p) => spineWeights(d, p[2]) },
  );
}

/** A point on the head's surface (bind pose, sim axes) at an angle round it and a height zr above the head joint. */
function headPoint(d: Dims, th: number, zr: number): V3 {
  const hs = d.k * HEAD_SCALE;
  const zn = zr / hs;
  let i = 1;
  while (i < HEAD_ROWS.length - 1 && HEAD_ROWS[i]![0] < zn) i++;
  const r0 = HEAD_ROWS[i - 1]!;
  const r1 = HEAD_ROWS[i]!;
  const t = clamp01((zn - r0[0]) / (r1[0] - r0[0]));
  const L = (q: number) => lerp(r0[q]!, r1[q]!, t);
  const hp = d.jp[J.head]!;
  const ring: Ring = {
    c: [hp[0] + L(4) * hs, hp[1], hp[2] + zr],
    a: X,
    b: Y,
    ef: L(2) * hs,
    eb: L(3) * hs,
    el: L(1) * hs,
    er: L(1) * hs,
    n: L(5),
    v: 0,
    colour: [1, 1, 1],
  };
  return ringPoint(ring, th);
}

function buildHead(m: MeshData, d: Dims, look: CharacterLook, pal: Palette): void {
  const hs = d.k * HEAD_SCALE;
  const hp = d.jp[J.head]!;
  const vOf = (zr: number) => (zr / hs - HEAD_BOTTOM) / (HEAD_TOP - HEAD_BOTTOM);
  const headW: WeightFn = () => weightsOf([[J.head, 1]]);
  const rings: Ring[] = HEAD_ROWS.map(([zr, hw, hf, hb, cx, n]) => ({
    c: [hp[0] + cx * hs, hp[1], hp[2] + zr * hs] as V3,
    a: X,
    b: Y,
    ef: hf * hs,
    eb: hb * hs,
    el: hw * hs,
    er: hw * hs,
    n,
    v: vOf(zr * hs),
    colour: pal.white,
  }));
  loft(m, rings, {
    segments: 24,
    th0: -Math.PI, // the seam at the back of the head
    textured: true,
    u: (j, n) => 0.5 * headU(-Math.PI + (2 * Math.PI * j) / n),
    weights: headW,
    capStart: [hp[0] + 0.018 * hs, hp[1], hp[2] + HEAD_BOTTOM * hs],
    capEnd: [hp[0], hp[1], hp[2] + HEAD_TOP * hs],
  });

  // nose: a small rounded wedge, flush with the face at the bridge, the tip out and down, tucked in under it
  // zr, forward reach from the face, half width
  const noseRows: [number, number, number][] = [
    [0.004, 0.003, 0.006],
    [-0.008, 0.007, 0.0075],
    [-0.02, 0.012, 0.009],
    [-0.03, 0.0165, 0.0115],
    [-0.036, 0.0145, 0.0125],
    [-0.041, 0.006, 0.01],
  ];
  const noseRings: Ring[] = noseRows.map(([zr, reach, hw]) => {
    const f = headPoint(d, 0, zr * hs);
    const back = 0.008 * hs;
    return { c: [f[0] - back, hp[1], f[2]] as V3, a: X, b: Y, ef: back + reach * hs, eb: 0.004 * hs, el: hw * hs, er: hw * hs, n: 2.2, v: 0, colour: pal.skin };
  });
  loft(m, noseRings, { segments: 10, weights: headW, capStart: noseRings[0]!.c, capEnd: noseRings[noseRings.length - 1]!.c });
  // ears
  for (const s of [1, -1]) {
    const ez = -0.014 * hs;
    const ep = headPoint(d, (s * Math.PI) / 2, ez);
    const earAxis = norm([0.18, 0, 1]);
    ellipsoid(m, [ep[0] - 0.012 * hs, ep[1] + s * 0.002 * hs, hp[2] + ez], earAxis, X, [0.029 * hs, 0.016 * hs, 0.0095 * hs], pal.skinDark, headW, 6, 8);
  }
  if (look.hair === 'short' || look.hair === 'curlyTop') buildHair(m, d, look, pal);
}

/** Hair as a shell over the scalp: thin at the hairline (it fades into the painted hair under it), fuller on top. */
function buildHair(m: MeshData, d: Dims, look: CharacterLook, pal: Palette): void {
  const hs = d.k * HEAD_SCALE;
  const hp = d.jp[J.head]!;
  const curly = look.hair === 'curlyTop';
  const N = curly ? 30 : 22;
  const M = curly ? 10 : 8;
  const centre: V3 = [hp[0] - 0.005 * hs, hp[1], hp[2] + 0.0 * hs];
  const top = 0.117 * hs;
  const thick = (th: number, s: number, zr: number): number => {
    const ramp = smooth(0, 0.45, s);
    const zn = zr / hs;
    if (!curly) {
      // close-cropped at the sides, a little fuller on top: the shell hugs the head instead of sitting on it like a cap
      const fringe = Math.abs(th) < 0.7 ? 0.0015 : 0;
      return (0.0028 + 0.0062 * smooth(0.05, 0.105, zn) + fringe * smooth(0.15, 0.5, s)) * hs * ramp;
    }
    const volume = smooth(0.055, 0.1, zn);
    const curl = 0.5 + 0.5 * Math.sin(9 * th + 2.3) * Math.sin(26 * s + 1.1);
    return (0.003 + volume * (0.019 + 0.008 * curl)) * hs * ramp;
  };
  const rows: V3[][] = [];
  const centres: V3[] = [];
  const shade: number[][] = [];
  for (let i = 0; i <= M; i++) {
    const s = (i / M) ** 1.3; // rows closer together at the hairline, where the shell fades in
    const row: V3[] = [];
    const sh: number[] = [];
    for (let j = 0; j < N; j++) {
      const th = -Math.PI + (2 * Math.PI * j) / N;
      const zr = lerp(hairlineZ(th) * hs, top, s);
      const p = headPoint(d, th, zr);
      const out = norm(sub(p, centre));
      const t = thick(th, s, zr);
      row.push(add(p, scale(out, t)));
      sh.push(curly ? 0.78 + 0.22 * (0.5 + 0.5 * Math.sin(9 * th + 2.3) * Math.sin(26 * s + 1.1)) : 1);
    }
    rows.push(row);
    shade.push(sh);
    const c: V3 = [0, 0, 0];
    for (const p of row) {
      c[0] += p[0] / N;
      c[1] += p[1] / N;
      c[2] += p[2] / N;
    }
    centres.push(c);
  }
  const crown = add(headPoint(d, 0, HEAD_TOP * hs), [0, 0, thick(0, 1, HEAD_TOP * hs)]);
  surface(m, {
    rows,
    centres,
    crease: rows.map(() => false),
    colour: rows.map(() => pal.hair),
    colourAfter: rows.map(() => pal.hair),
    v: rows.map(() => 0),
    u: () => 0,
    textured: false,
    weights: () => weightsOf([[J.head, 1]]),
    capEnd: crown,
    vertexColour: (i, j) => {
      const k = shade[i]?.[j % N] ?? 1;
      return [pal.hair[0] * k, pal.hair[1] * k, pal.hair[2] * k];
    },
  });
}

function buildArm(m: MeshData, d: Dims, side: number, pal: Palette): void {
  const { k } = d;
  const G = k * Math.pow(d.build, 0.8);
  const sh = side > 0 ? J.shoulderL : J.shoulderR;
  const el = side > 0 ? J.elbowL : J.elbowR;
  const sp = d.jp[sh]!;
  const ez = d.jp[el]![2];
  const sz = sp[2];
  const inward = (z: number) => {
    const t = clamp01((sz - z) / (sz - ez));
    return lerp(0.01, 0, t) * k;
  };
  const sleeveEnd = 1.33;
  // z, outer, inner, front, back, colour, crease, colour after
  type Row = [number, number, number, number, number, RGB, boolean?, RGB?];
  const rows: Row[] = [
    [1.487, 0.026, 0.022, 0.028, 0.028, pal.sleeves],
    [1.478, 0.042, 0.034, 0.043, 0.043, pal.sleeves],
    [1.458, 0.052, 0.044, 0.051, 0.051, pal.sleeves],
    [1.43, 0.054, 0.047, 0.052, 0.05, pal.sleeves],
    [1.39, 0.054, 0.047, 0.051, 0.049, pal.sleeves],
    [sleeveEnd + 0.016, 0.054, 0.0465, 0.05, 0.049, pal.sleeves, false, pal.trim],
    [sleeveEnd, 0.054, 0.0465, 0.05, 0.049, pal.trim, true],
    [sleeveEnd, 0.044, 0.04, 0.046, 0.042, pal.trim, true, pal.skin],
    [1.27, 0.043, 0.039, 0.047, 0.041, pal.skin],
    [1.21, 0.04, 0.036, 0.042, 0.039, pal.skin],
    [1.165, 0.035, 0.033, 0.036, 0.036, pal.skin],
    [ez / k, 0.034, 0.032, 0.034, 0.038, pal.skin],
    [1.1, 0.039, 0.036, 0.043, 0.043, pal.skin],
    [1.05, 0.038, 0.035, 0.044, 0.042, pal.skin],
    [0.99, 0.033, 0.03, 0.036, 0.034, pal.skin],
    [0.93, 0.027, 0.025, 0.028, 0.027, pal.skin],
    [0.892, 0.025, 0.023, 0.025, 0.025, pal.skin],
  ];
  const rings: Ring[] = rows.map(([z, ro, ri, f, b, c, crease, ca]) => {
    const zz = z * k;
    const cy = sp[1] - side * inward(zz);
    return {
      c: [sp[0], cy, zz] as V3,
      a: X,
      b: Y,
      ef: f * G,
      eb: b * G,
      el: (side > 0 ? ro : ri) * G,
      er: (side > 0 ? ri : ro) * G,
      n: 2.1,
      v: 0,
      colour: c,
      crease,
      colourAfter: ca,
    };
  });
  const capTop: V3 = [sp[0], sp[1] - side * inward(1.493 * k), 1.493 * k];
  const capBot: V3 = [sp[0], sp[1] - side * inward(0.88 * k), 0.882 * k];
  loft(m, rings, { segments: 12, weights: (p) => armWeights(d, side, p), capStart: capTop, capEnd: capBot });
}

function buildHand(m: MeshData, d: Dims, side: number, pal: Palette): void {
  const { k } = d;
  const G = k * Math.pow(d.build, 0.5);
  const wr = side > 0 ? J.wristL : J.wristR;
  const wp = d.jp[wr]!;
  const handW: WeightFn = () => weightsOf([[wr, 1]]);
  const dz = (z: number) => z * k - 0.874 * k; // design heights are for a wrist at 0.874 m
  // z, half thickness (across the palm), half width (front to back), shift towards the palm, shift forward
  const rows: [number, number, number, number, number][] = [
    [0.9, 0.019, 0.024, 0, 0],
    [0.872, 0.02, 0.03, 0, 0.002],
    [0.845, 0.023, 0.036, 0.002, 0.004],
    [0.815, 0.024, 0.037, 0.005, 0.006],
    [0.788, 0.022, 0.034, 0.008, 0.007],
    [0.768, 0.017, 0.027, 0.01, 0.007],
    [0.756, 0.009, 0.016, 0.011, 0.007],
  ];
  const rings: Ring[] = rows.map(([z, ht, hw, inS, fw]) => ({
    c: [wp[0] + fw * k, wp[1] - side * inS * k, wp[2] + dz(z)] as V3,
    a: X,
    b: Y,
    ef: hw * G,
    eb: hw * G,
    el: ht * G,
    er: ht * G,
    n: 2.4,
    v: 0,
    colour: pal.skin,
  }));
  loft(m, rings, { segments: 10, weights: handW, capStart: [wp[0], wp[1], wp[2] + dz(0.905)], capEnd: [wp[0] + 0.007 * k, wp[1] - side * 0.011 * k, wp[2] + dz(0.751)] });
  // thumb: a small capsule along the front of the palm
  const tc: V3 = [wp[0] + 0.03 * k, wp[1] - side * 0.014 * k, wp[2] + dz(0.83)];
  const tax = norm([0.3, -side * 0.25, -1]);
  ellipsoid(m, tc, tax, Y, [0.026 * k, 0.011 * G, 0.01 * G], pal.skin, handW, 5, 7);
}

function buildLeg(m: MeshData, d: Dims, side: number, pal: Palette): void {
  const { k } = d;
  const G = k * Math.pow(d.build, 0.8);
  const hip = side > 0 ? J.hipL : J.hipR;
  const hp = d.jp[hip]!;
  const kz = d.jp[side > 0 ? J.kneeL : J.kneeR]![2];
  const az = d.jp[side > 0 ? J.ankleL : J.ankleR]![2];
  const inward = (_z: number) => 0;
  const hem = 0.712;
  const sockTop = 0.452;
  type Row = [number, number, number, number, number, RGB, boolean?, RGB?];
  const rows: Row[] = [
    [1.048, 0.064, 0.098, 0.082, 0.084, pal.shorts],
    [1.03, 0.078, 0.106, 0.094, 0.097, pal.shorts],
    [0.99, 0.083, 0.106, 0.097, 0.104, pal.shorts],
    [0.945, 0.087, 0.101, 0.098, 0.106, pal.shorts],
    [0.9, 0.089, 0.096, 0.096, 0.102, pal.shorts],
    [0.85, 0.09, 0.089, 0.094, 0.096, pal.shorts],
    [0.785, 0.09, 0.087, 0.092, 0.09, pal.shorts],
    [hem, 0.089, 0.086, 0.09, 0.088, pal.shorts, true],
    [hem, 0.081, 0.076, 0.082, 0.073, pal.shorts, true, pal.skin],
    [0.66, 0.076, 0.07, 0.079, 0.067, pal.skin],
    [0.6, 0.066, 0.061, 0.07, 0.058, pal.skin],
    [0.555, 0.056, 0.053, 0.058, 0.051, pal.skin],
    [kz / k, 0.05, 0.048, 0.053, 0.046, pal.skin],
    [0.477, 0.049, 0.047, 0.048, 0.05, pal.skin],
    [sockTop, 0.049, 0.048, 0.046, 0.054, pal.skin, true],
    [sockTop, 0.056, 0.055, 0.053, 0.061, pal.skin, true, pal.socks],
    [0.426, 0.056, 0.056, 0.053, 0.064, pal.socks],
    [0.38, 0.054, 0.056, 0.048, 0.066, pal.socks],
    [0.32, 0.049, 0.051, 0.044, 0.058, pal.socks],
    [0.25, 0.041, 0.042, 0.038, 0.044, pal.socks],
    [0.18, 0.035, 0.035, 0.033, 0.035, pal.socks],
    [0.12, 0.031, 0.031, 0.03, 0.031, pal.socks],
    [az / k + 0.015, 0.03, 0.03, 0.029, 0.03, pal.socks],
  ];
  const rings: Ring[] = rows.map(([z, ro, ri, f, b, c, crease, ca]) => {
    const zz = z * k;
    return {
      c: [hp[0], hp[1] - side * inward(zz), zz] as V3,
      a: X,
      b: Y,
      ef: f * G,
      eb: b * G,
      el: (side > 0 ? ro : ri) * G,
      er: (side > 0 ? ri : ro) * G,
      // the shorts are cut boxy (power 3): where the legs meet in the middle the front and back stay flat
      n: c === pal.shorts && !ca ? 3 : 2.15,
      v: 0,
      colour: c,
      crease,
      colourAfter: ca,
    };
  });
  loft(m, rings, {
    segments: 14,
    weights: (p) => legWeights(d, side, p),
    capStart: [hp[0], hp[1] - side * inward(1.055 * k), 1.055 * k],
    capEnd: [hp[0], hp[1], az - 0.005 * k],
  });
}

function buildBoot(m: MeshData, d: Dims, side: number, pal: Palette): void {
  const { k } = d;
  const ank = side > 0 ? J.ankleL : J.ankleR;
  const toe = side > 0 ? J.toeL : J.toeR;
  const ap = d.jp[ank]!;
  const toeX = d.jp[toe]![0] - ap[0];
  const Wd = k * Math.pow(d.build, 0.4);
  const bootW: WeightFn = () => weightsOf([[ank, 1]]);
  // x from the ankle (design for a 1.80 m player, the ball of the foot at 0.216), half width, top height, sole height
  const rows: [number, number, number, number][] = [
    [-0.052, 0.026, 0.07, 0.006],
    [-0.042, 0.035, 0.098, 0.0],
    [-0.02, 0.04, 0.11, 0.0],
    [0.015, 0.042, 0.106, 0.0],
    [0.05, 0.044, 0.088, 0.0],
    [0.095, 0.047, 0.068, 0.0],
    [0.14, 0.049, 0.055, 0.0],
    [0.18, 0.048, 0.047, 0.0],
    [0.208, 0.045, 0.041, 0.0],
    [0.226, 0.038, 0.035, 0.003],
    [0.238, 0.026, 0.029, 0.009],
  ];
  const xs = toeX / 0.216; // the ball of the foot sits where the skeleton has it
  const rings: Ring[] = rows.map(([x, w, zt, z0]) => {
    const top = zt * k;
    const bot = z0 * k;
    return {
      c: [ap[0] + x * xs, ap[1] + side * 0.004 * k, (top + bot) / 2] as V3,
      a: Z,
      b: Y,
      ef: (top - bot) / 2,
      eb: (top - bot) / 2,
      el: w * Wd,
      er: w * Wd,
      n: 3.2,
      v: 0,
      colour: pal.boots,
    };
  });
  loft(m, rings, {
    segments: 12,
    weights: bootW,
    capStart: [ap[0] - 0.056 * xs, ap[1], 0.035 * k],
    capEnd: [ap[0] + 0.243 * xs, ap[1], 0.018 * k],
  });
}

// ------------------------------------------------------------------------------------------------ textures

function makeCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = ATLAS_W;
  c.height = ATLAS_H;
  return c;
}

/** Paint the face, scalp and beard into the head half of the atlas (x 0..512). */
function paintHead(g: CanvasRenderingContext2D, d: Dims, look: CharacterLook): void {
  const hs = d.k * HEAD_SCALE;
  const S = ATLAS_H; // the head half is square
  const zrange = (HEAD_TOP - HEAD_BOTTOM) * hs;
  const px = (th: number) => headU(th) * S;
  const py = (zr: number) => (1 - (zr - HEAD_BOTTOM * hs) / zrange) * S;
  /** Pixels per metre across the face at an angle (the head is about 0.09 m in radius at the front). */
  const sxAt = (th: number, r = 0.085 * hs) => (headUSlope(th) * S) / r;
  const sy = S / zrange;
  const skin = look.skin;
  const hair = look.hairColour;

  g.fillStyle = skin;
  g.fillRect(0, 0, S, S);

  // soft shading: a touch darker under the jaw and round the back of the neck
  const jaw = g.createLinearGradient(0, py(-0.07 * hs), 0, py(-0.118 * hs));
  jaw.addColorStop(0, 'rgba(0,0,0,0)');
  jaw.addColorStop(1, 'rgba(60,30,20,0.22)');
  g.fillStyle = jaw;
  g.fillRect(0, py(-0.07 * hs), S, S - py(-0.07 * hs));

  // scalp hair (under the hair shell too, so a gap shows hair, not skin)
  if (look.hair !== 'bald') {
    const buzz = look.hair === 'buzz';
    const step = 2;
    for (let x = 0; x < S; x += step) {
      // invert headU by search (monotonic)
      let lo = -Math.PI;
      let hi = Math.PI;
      for (let it = 0; it < 24; it++) {
        const midA = (lo + hi) / 2;
        if (headU(midA) * S < x + step / 2) lo = midA;
        else hi = midA;
      }
      const th = (lo + hi) / 2;
      const zl = hairlineZ(th) * hs - (buzz ? 0.004 * hs : 0.008 * hs);
      const y = py(zl);
      g.fillStyle = buzz ? mixHex(hair, skin, 0.25) : hair;
      g.fillRect(x, 0, step, y);
      // a soft edge
      const grad = g.createLinearGradient(0, y, 0, y + 8);
      grad.addColorStop(0, buzz ? mixHex(hair, skin, 0.25) : hair);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.globalAlpha = 0.6;
      g.fillRect(x, y, step, 8);
      g.globalAlpha = 1;
    }
    // sideburns in front of the ears
    for (const s of [1, -1]) {
      const th = s * 1.38;
      g.fillStyle = buzz ? mixHex(hair, skin, 0.3) : hair;
      g.beginPath();
      g.ellipse(px(th), py(0.012 * hs), 0.009 * sxAt(th), 0.026 * sy, 0, 0, Math.PI * 2);
      g.fill();
    }
    if (buzz) {
      // a fine speckle so the buzz cut reads as hair
      let seed = (look.number * 7919) >>> 0;
      const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
      g.fillStyle = shadeHex(hair, 0.8);
      for (let i = 0; i < 1400; i++) {
        const x = rnd() * S;
        const y = rnd() * py(0.03 * hs);
        g.globalAlpha = 0.25;
        g.fillRect(x, y, 2, 2);
      }
      g.globalAlpha = 1;
    }
  }

  // beard
  const beardCol = shadeHex(hair, 0.95);
  const beardPath = (full: boolean) => {
    g.beginPath();
    const pts: [number, number][] = full
      ? [
          [-1.5, 0.004],
          [-1.15, -0.012],
          [-0.75, -0.03],
          [-0.4, -0.036],
          [-0.22, -0.037],
          [0, -0.036],
          [0.22, -0.037],
          [0.4, -0.036],
          [0.75, -0.03],
          [1.15, -0.012],
          [1.5, 0.004],
          [1.55, -0.07],
          [1.2, -0.125],
          [-1.2, -0.125],
          [-1.55, -0.07],
        ]
      : [
          [-0.36, -0.04],
          [0, -0.038],
          [0.36, -0.04],
          [0.36, -0.125],
          [-0.36, -0.125],
        ];
    pts.forEach(([t, z], i) => (i === 0 ? g.moveTo(px(t), py(z * hs)) : g.lineTo(px(t), py(z * hs))));
    g.closePath();
  };
  g.save();
  // a soft edge where the beard meets the cheek; stubble fades out over a much wider band
  g.filter = look.beard === 'stubble' ? 'blur(12px)' : 'blur(2px)';
  if (look.beard === 'full' || look.beard === 'goatee') {
    g.fillStyle = beardCol;
    g.globalAlpha = 0.93;
    beardPath(look.beard === 'full');
    g.fill();
  } else if (look.beard === 'stubble') {
    g.fillStyle = beardCol;
    g.globalAlpha = 0.2;
    beardPath(true);
    g.fill();
  }
  g.restore();
  if (look.beard === 'stubble') {
    g.save();
    beardPath(true);
    g.clip();
    let seed = (look.number * 104729 + 17) >>> 0;
    const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    g.fillStyle = beardCol;
    g.globalAlpha = 0.14;
    for (let i = 0; i < 2600; i++) g.fillRect(rnd() * S, py(0.01 * hs) + rnd() * (S - py(0.01 * hs)), 1.5, 1.5);
    g.restore();
  }

  // cheeks: a faint warm blush
  for (const s of [1, -1]) {
    const th = s * 0.62;
    const grad = g.createRadialGradient(px(th), py(-0.03 * hs), 0, px(th), py(-0.03 * hs), 0.02 * sxAt(th));
    grad.addColorStop(0, 'rgba(220,90,80,0.16)');
    grad.addColorStop(1, 'rgba(220,90,80,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, S, S);
  }

  // eyes
  const eyeZ = -0.002 * hs;
  for (const s of [1, -1]) {
    const th = s * 0.37;
    const cx = px(th);
    const cy = py(eyeZ);
    const rx = 0.0135 * hs * sxAt(th);
    const ry = 0.0082 * hs * sy;
    // white, almond shaped: a higher arch on top
    g.fillStyle = '#fbfbf7';
    g.beginPath();
    g.moveTo(cx - rx, cy);
    g.bezierCurveTo(cx - rx * 0.6, cy - ry * 1.55, cx + rx * 0.6, cy - ry * 1.55, cx + rx, cy);
    g.bezierCurveTo(cx + rx * 0.55, cy + ry * 1.1, cx - rx * 0.55, cy + ry * 1.1, cx - rx, cy);
    g.fill();
    // iris and pupil, looking straight ahead
    const ir = 0.0068 * hs * sy;
    g.fillStyle = '#4a2f1c';
    g.beginPath();
    g.ellipse(cx, cy - ry * 0.05, ir * (sxAt(th) / sy), ir, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#120a06';
    g.beginPath();
    g.ellipse(cx, cy - ry * 0.05, ir * 0.55 * (sxAt(th) / sy), ir * 0.55, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.95)';
    g.beginPath();
    g.ellipse(cx + ir * 0.35 * (sxAt(th) / sy), cy - ir * 0.4, ir * 0.25 * (sxAt(th) / sy), ir * 0.25, 0, 0, Math.PI * 2);
    g.fill();
    // upper lid line
    g.strokeStyle = '#1d120c';
    g.lineWidth = Math.max(2, 0.0022 * hs * sy);
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(cx - rx * 1.05, cy + ry * 0.1);
    g.bezierCurveTo(cx - rx * 0.6, cy - ry * 1.6, cx + rx * 0.6, cy - ry * 1.6, cx + rx * 1.08, cy - ry * 0.1);
    g.stroke();
    // brow
    g.strokeStyle = look.hair === 'bald' && look.beard === 'none' ? shadeHex(skin, 0.45) : shadeHex(hair, 0.85);
    g.lineWidth = 0.0055 * hs * sy;
    g.beginPath();
    const bz = 0.027 * hs;
    g.moveTo(px(s * 0.18), py(bz - 0.002 * hs));
    g.quadraticCurveTo(px(s * 0.37), py(bz + 0.006 * hs), px(s * 0.6), py(bz - 0.003 * hs));
    g.stroke();
  }

  // under the nose: a soft shadow
  const nshadow = g.createRadialGradient(px(0), py(-0.041 * hs), 0, px(0), py(-0.041 * hs), 0.016 * sxAt(0));
  nshadow.addColorStop(0, 'rgba(70,35,25,0.28)');
  nshadow.addColorStop(1, 'rgba(70,35,25,0)');
  g.fillStyle = nshadow;
  g.fillRect(0, 0, S, S);

  // mouth: a friendly closed smile with a hint of lower lip; inside a full beard or goatee the lips are kept clear
  // and a shade lighter, so the mouth still reads on the darkest skin and hair
  const mz = -0.058 * hs;
  const mw = 0.21;
  if (look.beard === 'full' || look.beard === 'goatee') {
    g.fillStyle = mixHex(skin, '#c8706a', 0.45);
    g.beginPath();
    g.ellipse(px(0), py(mz - 0.001 * hs), mw * 1.15 * headUSlope(0) * S, 0.0085 * hs * sy, 0, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = mixHex(skin, '#b0524a', 0.35);
  g.beginPath();
  g.ellipse(px(0), py(mz - 0.004 * hs), mw * 0.55 * headUSlope(0) * S, 0.004 * hs * sy, 0, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = mixHex(shadeHex(skin, 0.45), '#5a1f1a', 0.4);
  g.lineWidth = Math.max(2, 0.0026 * hs * sy);
  g.beginPath();
  g.moveTo(px(-mw), py(mz + 0.003 * hs));
  g.quadraticCurveTo(px(0), py(mz - 0.006 * hs), px(mw), py(mz + 0.003 * hs));
  g.stroke();
}

/** Paint shirt, shorts, collar and numbers into the torso half of the atlas (x 512..1024). */
function paintTorso(g: CanvasRenderingContext2D, d: Dims, look: CharacterLook): void {
  const { k } = d;
  const x0 = ATLAS_W / 2;
  const S = ATLAS_H;
  const [z0, z1] = torsoSpan(k);
  const py = (z: number) => (1 - (z - z0) / (z1 - z0)) * S;
  const kit = look.kit;
  g.fillStyle = kit.shirt;
  g.fillRect(x0, 0, S, S);
  g.fillStyle = kit.shorts;
  g.fillRect(x0, py(SHIRT_HEM * k), S, S - py(SHIRT_HEM * k));
  // a small V at the front, running up under the collar (the collar itself is geometry: crisp at any size)
  g.fillStyle = kit.trim ?? kit.shirt;
  const fu = x0 + 0.75 * S;
  g.beginPath();
  g.moveTo(fu - 0.032 * S, py(COLLAR_Z * k));
  g.lineTo(fu, py(1.468 * k));
  g.lineTo(fu + 0.032 * S, py(COLLAR_Z * k));
  g.closePath();
  g.fill();
  // a thin waistband on the shorts
  g.fillStyle = shadeHex(kit.shorts, 0.82);
  g.fillRect(x0, py(SHIRT_HEM * k) + 1, S, 4);

  // perimeter of the chest, to keep the digits' proportions (u spans the whole way round)
  const perim = 2 * Math.PI * Math.sqrt(((0.182 * d.build) ** 2 + 0.115 ** 2) / 2) * k;
  const pxPerMx = S / perim;
  const pxPerMy = S / (z1 - z0);
  const num = String(Math.max(0, Math.min(99, Math.round(look.number))));
  const drawNumber = (u: number, zc: number, hM: number) => {
    const fontPx = 200;
    g.save();
    g.font = `900 ${fontPx}px "Arial Black", "Helvetica Neue", Helvetica, Arial, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const sy = (hM * pxPerMy) / (fontPx * 0.74);
    const sx = (hM * pxPerMx) / (fontPx * 0.74);
    g.translate(x0 + u * S, py(zc));
    g.scale(sx, sy);
    g.fillStyle = kit.number;
    g.fillText(num, 0, fontPx * 0.04);
    g.restore();
  };
  drawNumber(0.25, 1.29 * k, 0.25 * k);
  drawNumber(0.75, 1.335 * k, 0.085 * k);
}

// ------------------------------------------------------------------------------------------------ build

/** Material details live in the original local coordinates, so folds and seams travel with the cloth. */
function finishSurface(material: THREE.MeshStandardMaterial, look: CharacterLook, height: number): void {
  material.onBeforeCompile = shader => {
    shader.uniforms.playerHeight = { value: height };
    shader.uniforms.skinTone = { value: new THREE.Color(look.skin) };
    shader.uniforms.hairTone = { value: new THREE.Color(look.hairColour) };
    shader.vertexShader = 'varying vec3 localSurface; uniform float playerHeight;\n' + shader.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nlocalSurface = position * (1.8 / playerHeight);');
    shader.fragmentShader = 'varying vec3 localSurface; uniform vec3 skinTone, hairTone;\n' + shader.fragmentShader
      .replace('#include <roughnessmap_fragment>', `
        vec3 p=localSurface;
        float boot=1.-step(.112,p.z);
        #ifdef USE_MAP
          float scalp=step(1.62,p.z)*(1.-smoothstep(.008,.036,distance(diffuseColor.rgb,hairTone)));
          float skin=(1.-step(.5,vMapUv.x))*(1.-scalp);
        #else
          float skin=1.-smoothstep(.005,.06,distance(diffuseColor.rgb,skinTone));
          float scalp=step(1.58,p.z)*(1.-skin);
        #endif
        float fabric=(1.-skin)*(1.-scalp)*(1.-boot);
        float nearLens=1.-smoothstep(.001,.008,length(fwidth(p)));
        float weave=sin(1250.*p.z)*sin(1110.*(p.y+p.x));
        float crease=sin(57.*p.z+16.*p.y+2.*sin(24.*p.y))*exp(-8.*abs(p.z-1.02));
        float strand=sin(340.*p.y+8.*sin(23.*p.x)+18.*p.z);
        diffuseColor.rgb*=1.+fabric*(.13*crease+.115*weave*nearLens)+scalp*.24*strand*nearLens;
        diffuseColor.rgb*=mix(vec3(1.),vec3(1.11,1.025,.98),skin);
        float sole=boot*(1.-smoothstep(.012,.017,p.z));
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.032,.04,.055),sole*.83);
        float lace=boot*step(.012,p.x)*step(p.x,.11)*step(.057,p.z)*smoothstep(.54,.94,cos(365.*p.x+48.*abs(p.y)));
        diffuseColor.rgb+=vec3(.27)*lace*nearLens;
        float roughnessFactor=.79-.23*skin-.33*scalp-.46*boot+.12*sole;
      `)
      .replace('#include <normal_fragment_maps>', `
        normal=normalize(normal+vec3(.05,.09,0.)*(fabric*(crease+nearLens*weave)+scalp*nearLens*strand));
      `)
      .replace('#include <opaque_fragment>', `
        float edge=pow(1.-max(0.,dot(normal,normalize(vViewPosition))),2.6);
        float rim=edge*smoothstep(-.6,.7,normal.y);
        outgoingLight+=vec3(.16,.24,.34)*rim*(1.+scalp*.65);
        outgoingLight+=skin*diffuseColor.rgb*vec3(.18,.07,.036)*(.5+edge);
        outgoingLight+=fabric*diffuseColor.rgb*.22*edge;
        #include <opaque_fragment>
      `);
  };
}

/** Build a footballer from a look. Pass the skeleton the motion solver uses for him, or one is made from the look. */
export function buildCharacter(look: CharacterLook, skeleton?: Skeleton): Character {
  const height = Math.min(HEIGHT_RANGE[1], Math.max(HEIGHT_RANGE[0], look.height));
  const build = Math.min(BUILD_RANGE[1], Math.max(BUILD_RANGE[0], look.build));
  const skel = skeleton ?? makeSkeleton(height, build);
  const d: Dims = { k: skel.height / REF_H, build: skel.build, jp: restJoints(skel) };
  const pal = palette(look);
  const m = new MeshData();

  buildTorso(m, d, pal);
  buildNeck(m, d, pal);
  buildHead(m, d, look, pal);
  for (const s of [1, -1]) {
    buildArm(m, d, s, pal);
    buildHand(m, d, s, pal);
    buildLeg(m, d, s, pal);
    buildBoot(m, d, s, pal);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(m.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(m.nrm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(m.uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(m.col, 3));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(m.si, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(m.sw, 4));
  geo.setIndex([...m.idxTex, ...m.idxSolid]);
  geo.addGroup(0, m.idxTex.length, 0);
  geo.addGroup(m.idxTex.length, m.idxSolid.length, 1);

  let texture: THREE.CanvasTexture | null = null;
  const canvas = makeCanvas();
  const g = canvas?.getContext('2d') ?? null;
  if (canvas && g) {
    paintHead(g, d, look);
    paintTorso(g, d, look);
    texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
  }
  const matTex = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.78, metalness: 0 });
  const matSolid = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0 });

  finishSurface(matTex, look, height);
  finishSurface(matSolid, look, height);
  const mesh = new THREE.SkinnedMesh(geo, [matTex, matSolid]);
  mesh.frustumCulled = false; // the bounding sphere is computed once; the root bone carries him round the pitch
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const bones: THREE.Bone[] = [];
  for (let j = 0; j < skel.count; j++) {
    const b = new THREE.Bone();
    b.name = `j${j}`;
    if (j === 0) b.position.set(0, 0, skel.restRootHeight);
    else b.position.set(skel.offset[j * 3]!, skel.offset[j * 3 + 1]!, skel.offset[j * 3 + 2]!);
    bones.push(b);
    const p = PARENT[j]!;
    if (p >= 0) bones[p]!.add(b);
  }
  const root = new THREE.Group();
  root.rotation.x = -Math.PI / 2; // sim (x, y, z) -> three (x, z, -y)
  root.add(mesh);
  mesh.add(bones[0]!);
  root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));

  const local0 = bones[0]!;
  return {
    root,
    mesh,
    skeleton: skel,
    bones,
    triangles: (m.idxTex.length + m.idxSolid.length) / 3,
    look,
    applyPose(pose: Pose): void {
      const rp = pose.rootPos;
      const rr = pose.rootRot;
      local0.position.set(rp[0]!, rp[1]!, rp[2]!);
      local0.quaternion.set(rr[0]!, rr[1]!, rr[2]!, rr[3]!).normalize();
      const l = pose.local;
      for (let j = 1; j < bones.length; j++) {
        const o = j * 4;
        bones[j]!.quaternion.set(l[o]!, l[o + 1]!, l[o + 2]!, l[o + 3]!);
      }
    },
    dispose(): void {
      geo.dispose();
      matTex.dispose();
      matSolid.dispose();
      texture?.dispose();
      mesh.skeleton.dispose();
    },
  };
}
