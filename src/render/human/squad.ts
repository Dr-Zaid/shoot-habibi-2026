/**
 * A squad of realistic players: puts each man together from the cast (src/render/human/cast.ts) and draws them all.
 *
 * Far and middle distance: everybody is one mesh and one drawing. All their points sit in one list, each point says whose it is,
 * and one small picture holds where every bone of every man is; three lists of triangles a man over the same points are his
 * distance versions, so changing one never moves a point. Close up (a replay, a celebration, a line-up) a man gets his own
 * finer drawing: real eyes, hair by the strand, skin with pores. `update` chooses for each man by how tall he is on the screen.
 */
import * as THREE from 'three';
import { JOINT_COUNT, makeSkeleton, type Pose, type Skeleton } from '../../motion';
import type { Character, CharacterLook } from '../character';
import type { MatchLook } from '../kits';
import { PART, type Cast, type HeadMeta } from './cast';
import { numbers, patterns, rows } from './dress';
import { eyeMaterial, farPixels, hairMaterial, kitMaterial, pileMaterial, skinMaterial, squadMaterial, type Wardrobe } from './materials';
import type { Person } from './people';
import { BONE_COUNT, BONE_PARENT, H, HELPERS_A_SIDE, boneOffsets, fleshRows, helper, helperTurns, shortsHang } from './rig';

/** The flat white spot on the kit's picture, for cloth that has no picture of its own (a goalkeeper's sleeves and gloves). */
const PLAIN_SPOT = [0.95, 0.6] as const;
/** How far hair stands off the head from a distance, against its full depth close up (its ends are thin there). */
const FAR_HAIR = 0.82;

/** Screen height of a man, in drawn pixels, above which each version is used: close, medium, match; below the last, far. */
export const SIZES = [330, 125, 46] as const;
/** A man already drawn in a version keeps it until he is this much past the edge, so nobody flickers between two. */
const KEEP = 1.12;

// ------------------------------------------------------------------------------------------------ putting a head together

/** One person's points, worked out once from the shared head and his own steps. */
interface HeadPoints {
  pos: Float32Array;
  nrm: Float32Array;
  open: Float32Array;
}
const headCache = new WeakMap<Cast, Map<number, HeadPoints>>();
export function headPoints(cast: Cast, head: number): HeadPoints {
  let by = headCache.get(cast);
  if (!by) headCache.set(cast, (by = new Map()));
  const was = by.get(head);
  if (was) return was;
  const h = cast.heads;
  const id = h.meta.heads[head]!.id;
  const base = h.real('base');
  const step = h.real(`pos-${id}`);
  const [cx, cy, cz] = h.meta.centre;
  const pos = new Float32Array(base.length);
  const width = 0.065 * Math.sin(2.4 * (head + 1));
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] = base[i]! + step[i]! + cx;
    pos[i + 1] = base[i + 1]! + step[i + 1]! + cy;
    pos[i + 2] = base[i + 2]! + step[i + 2]! + cz;
    // Localised below the eyes, fading before the neck seam.
    const jaw = Math.exp(-(((pos[i + 2]! - cz + 0.067) / 0.033) ** 2));
    pos[i + 1] = cy + (pos[i + 1]! - cy) * (1 + width * jaw);
  }
  const out = { pos, nrm: smoothNormals(pos, h.whole('level0'), h.whole('weld')), open: h.real(`open-${id}`) };
  by.set(head, out);
  return out;
}

function smoothNormals(pos: Float32Array, idx: ArrayLike<number>, weld: ArrayLike<number>): Float32Array {
  const n = new Float32Array(pos.length);
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t]! * 3, idx[t + 1]! * 3, idx[t + 2]! * 3];
    const [ux, uy, uz] = [pos[b]! - pos[a]!, pos[b + 1]! - pos[a + 1]!, pos[b + 2]! - pos[a + 2]!];
    const [vx, vy, vz] = [pos[c]! - pos[a]!, pos[c + 1]! - pos[a + 1]!, pos[c + 2]! - pos[a + 2]!];
    const g = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    for (const v of [idx[t]!, idx[t + 1]!, idx[t + 2]!]) for (let k = 0; k < 3; k++) n[weld[v]! * 3 + k]! += g[k]!;
  }
  const out = new Float32Array(pos.length);
  for (let i = 0; i < weld.length; i++) {
    const w = weld[i]! * 3;
    const l = Math.hypot(n[w]!, n[w + 1]!, n[w + 2]!) || 1;
    for (let k = 0; k < 3; k++) out[i * 3 + k] = n[w + k]! / l;
  }
  return out;
}

/** How far his hair and beard stand off his head at each of its points, in metres. */
function hairDepth(cast: Cast, me: Person): { cut: Float32Array | null; beard: Float32Array | null } {
  const get = (name: string) => (cast.heads.has(name) ? cast.heads.real(name) : null);
  return { cut: get(`cut-${me.cut}`), beard: me.beard === 'none' ? null : get(`beard-${me.beard}`) };
}

// ------------------------------------------------------------------------------------------------ one man

/** One player's bones and pose; what is drawn of him belongs to the squad. He looks like any other `Character` to the game. */
class Human implements Character {
  readonly root = new THREE.Group();
  readonly mesh: THREE.SkinnedMesh;
  readonly skeleton: Skeleton;
  readonly bones: THREE.Bone[] = [];
  readonly triangles: number;
  readonly look: CharacterLook;
  /** From the modelled mesh to each bone, sized for him: twelve numbers a bone. */
  readonly flesh: Float32Array;
  /** The version he is drawn in now: 0 close, 1 medium, 2 match, 3 far, -1 not at all. */
  level = -1;
  close: CloseUp | null = null;
  private readonly off: Float64Array;
  private readonly extra = new Float64Array(HELPERS_A_SIDE * 8);
  private readonly hang = new Float64Array(6);

  constructor(private readonly cast: Cast, look: CharacterLook, readonly person: Person, triangles: number) {
    this.look = look;
    this.skeleton = makeSkeleton(look.height, look.build);
    this.flesh = fleshRows(cast.skeleton, cast.bind, this.skeleton);
    this.triangles = triangles;
    this.off = boneOffsets(this.skeleton);
    for (let j = 0; j < BONE_COUNT; j++) {
      const b = new THREE.Bone();
      b.name = `j${j}`;
      b.position.set(this.off[j * 3]!, this.off[j * 3 + 1]!, j === 0 ? this.skeleton.restRootHeight : this.off[j * 3 + 2]!);
      this.bones.push(b);
      const p = BONE_PARENT[j]!;
      if (p >= 0) this.bones[p]!.add(b);
    }
    this.root.rotation.x = -Math.PI / 2; // the game's (x, y, z) to three.js (x, z, -y)
    this.root.add(this.bones[0]!);
    // an empty stand-in: the squad draws him, but a Character has a mesh
    this.mesh = new THREE.SkinnedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ visible: false }));
    this.mesh.visible = false;
  }

  applyPose(pose: Pose): void {
    const { bones, off, extra, hang } = this;
    const rp = pose.rootPos;
    const rr = pose.rootRot;
    const local = pose.local;
    bones[0]!.position.set(rp[0]!, rp[1]!, rp[2]!);
    bones[0]!.quaternion.set(rr[0]!, rr[1]!, rr[2]!, rr[3]!).normalize();
    helperTurns(local, this.cast.bind, extra);
    shortsHang(rr, local, hang);
    for (let side = 0; side < 2; side++) {
      const leg = helper(H.shortsLeg, side === 0);
      bones[leg]!.position.set(off[leg * 3]! + hang[side * 3]!, off[leg * 3 + 1]! + hang[side * 3 + 1]!, off[leg * 3 + 2]! + hang[side * 3 + 2]!);
    }
    for (let j = 1; j < JOINT_COUNT; j++) bones[j]!.quaternion.set(local[j * 4]!, local[j * 4 + 1]!, local[j * 4 + 2]!, local[j * 4 + 3]!);
    for (let j = JOINT_COUNT; j < BONE_COUNT; j++) {
      const o = (j - JOINT_COUNT) * 4;
      bones[j]!.quaternion.set(extra[o]!, extra[o + 1]!, extra[o + 2]!, extra[o + 3]!);
    }
  }

  dispose(): void {
    this.root.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/** One man's own finer drawing. */
class CloseUp {
  readonly group = new THREE.Group();
  private readonly skeleton: THREE.Skeleton;
  private readonly materials: THREE.Material[] = [];
  readonly triangles: number;
  readonly look: THREE.Vector2;
  /** The face's movements now (blink, joy, effort, pain, anger), shared by the skin and the brows and lashes on it. */
  readonly face: number[];
  readonly pull = { value: 0 };

  constructor(squad: Squad, man: Human, who: number, readonly keeper: boolean) {
    const { cast, wardrobe } = squad;
    const me = man.person;
    const head = cast.heads.meta.heads[me.head]!;
    const inverses = Array.from({ length: BONE_COUNT }, (_, j) => {
      const f = man.flesh;
      const o = j * 12;
      return new THREE.Matrix4().set(f[o]!, f[o + 1]!, f[o + 2]!, f[o + 3]!, f[o + 4]!, f[o + 5]!, f[o + 6]!, f[o + 7]!, f[o + 8]!, f[o + 9]!, f[o + 10]!, f[o + 11]!, 0, 0, 0, 1);
    });
    this.skeleton = new THREE.Skeleton(man.bones, inverses);
    const skin = cast.heads.meta.skins.indexOf(head.skin);
    const curly = cast.heads.meta.cuts[me.cut].curly;
    const parts = squad.closeParts(me, keeper);
    const eye = eyeMaterial(wardrobe, who);
    this.look = (eye.userData.look as { value: THREE.Vector2 }).value;
    const drawn: [string, THREE.BufferGeometry | null, () => THREE.MeshStandardMaterial][] = [
      ['skin', parts.skin, () => skinMaterial(wardrobe, who, skin)],
      ['eyes', parts.eyes, () => eye],
      ['kit', parts.kit, () => kitMaterial(wardrobe, who, this.pull)],
      ['pile', parts.pile, () => pileMaterial(wardrobe, me.hair, curly, ((parts.pile?.userData.layers as number | undefined) ?? 1), cast.heads.meta.masks.names.indexOf(`cut-${me.cut}`))],
      ['cards', parts.cards, () => hairMaterial(wardrobe, me.hair, 'core')],
      ['cards', parts.cards, () => hairMaterial(wardrobe, me.hair, 'soft')],
      ['fine', parts.fine, () => hairMaterial(wardrobe, me.hair, 'fine')],
    ];
    let triangles = 0;
    this.face = new Array<number>(squad.cast.heads.meta.faces.length).fill(0);
    drawn.forEach(([name, geometry, make], i) => {
      if (!geometry) return;
      const material = make();
      this.materials.push(material);
      const m = new THREE.SkinnedMesh(geometry, material);
      m.name = name;
      m.renderOrder = i; // the blended hair goes on after everything solid
      m.frustumCulled = false;
      m.castShadow = name !== 'eyes' && !material.transparent && name !== 'pile';
      m.receiveShadow = true;
      m.bind(this.skeleton, IDENTITY);
      if (geometry.morphAttributes.position) m.morphTargetInfluences = this.face;
      this.group.add(m);
      if (!material.transparent || name === 'fine') triangles += ((geometry.index?.count ?? 0) / 3) * ((geometry as THREE.InstancedBufferGeometry).instanceCount === Infinity || !(geometry instanceof THREE.InstancedBufferGeometry) ? 1 : geometry.instanceCount);
    });
    this.triangles = triangles;
    this.group.visible = false;
    man.root.add(this.group);
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const m of this.materials) m.dispose();
    this.skeleton.dispose();
  }
}
const IDENTITY = new THREE.Matrix4();

interface CloseParts {
  skin: THREE.BufferGeometry;
  eyes: THREE.BufferGeometry;
  kit: THREE.BufferGeometry;
  cards: THREE.BufferGeometry | null;
  pile: THREE.BufferGeometry | null;
  fine: THREE.BufferGeometry;
}

// ------------------------------------------------------------------------------------------------ everybody

export interface SquadCost {
  drawn: number[];
  triangles: number;
  closeUps: number;
}

export class Squad {
  readonly men: Human[];
  readonly group = new THREE.Group();
  readonly wardrobe: Wardrobe;
  private readonly boneData: Float32Array;
  private readonly boneRows: THREE.DataTexture;
  private readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  /** For each man, his triangles in the three far versions, numbered in the common list. */
  private readonly lists: Uint32Array[][];
  private readonly index: THREE.BufferAttribute;
  private readonly shared = new Map<string, THREE.BufferGeometry | null>();
  private readonly frustum = new THREE.Frustum();
  private readonly tmp = new THREE.Matrix4();
  private readonly reach = new THREE.Sphere(new THREE.Vector3(), 1.3);
  private readonly at = new THREE.Vector3();
  /** Multiplies every size in SIZES: above 1, the finer versions are kept for nearer men (a weak machine). */
  thrift = 1;
  /** Draw everybody in one version whatever their size (the review page and the tests), or null. */
  hold: number | null = null;
  /** For pictures and tests: these face movements instead of the live ones. */
  faceHold: number[] | null = null;
  /** At most this many men close up at once, the largest on the screen first. */
  mostClose = 22;

  constructor(readonly cast: Cast, looks: readonly MatchLook[], people: readonly Person[]) {
    this.wardrobe = { cast, rows: rows(looks, people, cast.heads.meta), patterns: patterns(looks), numbers: numbers(looks) };
    const built = looks.map((look, i) => this.points(look, people[i]!, i));
    const total = built.reduce((n, b) => n + b.count, 0);
    const take = <T extends Float32Array | Int16Array | Uint16Array | Uint8Array | Int8Array>(out: T, key: keyof (typeof built)[number]): T => {
      let at = 0;
      for (const b of built) { out.set(b[key] as unknown as ArrayLike<number>, at); at += (b[key] as unknown as ArrayLike<number>).length; }
      return out;
    };
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(take(new Float32Array(total * 3), 'pos'), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(take(new Int8Array(total * 4), 'nrm'), 4, true));
    g.setAttribute('uv', new THREE.BufferAttribute(take(new Uint16Array(total * 2), 'uv'), 2, true));
    g.setAttribute('spot', new THREE.BufferAttribute(take(new Int16Array(total * 2), 'spot'), 2, true));
    g.setAttribute('info', new THREE.BufferAttribute(take(new Uint8Array(total * 4), 'info'), 4));
    g.setAttribute('boneAt', new THREE.BufferAttribute(take(new Uint8Array(total * 4), 'bones'), 4));
    g.setAttribute('boneShare', new THREE.BufferAttribute(take(new Uint8Array(total * 4), 'shares'), 4, true));
    let from = 0;
    this.lists = built.map((b) => {
      const l = b.levels.map((idx) => Uint32Array.from(idx, (v) => v + from));
      from += b.count;
      return l;
    });
    const most = this.lists.reduce((n, l) => n + l[0]!.length, 0);
    this.index = new THREE.BufferAttribute(new Uint32Array(most), 1);
    this.index.setUsage(THREE.DynamicDrawUsage);
    g.setIndex(this.index);
    g.setDrawRange(0, 0);
    this.boneData = new Float32Array(looks.length * BONE_COUNT * 12);
    this.boneRows = new THREE.DataTexture(this.boneData, BONE_COUNT * 3, looks.length, THREE.RGBAFormat, THREE.FloatType);
    this.boneRows.needsUpdate = true;
    this.mesh = new THREE.Mesh(g, squadMaterial(this.wardrobe, this.boneRows));
    this.mesh.name = 'squad';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.group.add(this.mesh);
    this.men = looks.map((look, i) => new Human(cast, look, people[i]!, this.lists[i]![1]!.length / 3));
    this.keepers = looks.map((l) => !!l.keeper);
  }
  private readonly keepers: boolean[];

  /** One man's points for the far versions: the body's, his head's, his eyes'. */
  private points(look: MatchLook, me: Person, who: number) {
    const { body, heads } = this.cast;
    const nb = body.meta.near;
    const nh = heads.meta.near[0];
    const eyeDir = heads.real('eye-dir');
    const eyeUv = heads.whole('eye-uv');
    const eyeLists = [1, 2, 3].map((k) => heads.whole(`eye-level${k}`));
    const ne = Math.max(...eyeLists.map((l) => Math.max(...l) + 1));
    const count = nb + nh + ne * 2;
    const pos = new Float32Array(count * 3);
    const nrm = new Int8Array(count * 4);
    const uv = new Uint16Array(count * 2);
    const spot = new Int16Array(count * 2);
    const info = new Uint8Array(count * 4);
    const bones = new Uint8Array(count * 4);
    const shares = new Uint8Array(count * 4);

    const keeper = !!look.keeper;
    const own = body.whole('part');
    const b = { pos: body.real('pos'), worn: body.real('worn'), nrm: body.whole('nrm'), uv: body.whole('uv'), spot: body.whole('spot'), part: body.whole(keeper ? 'wornPart' : 'part'), open: body.whole('open'), bones: body.whole('bones'), shares: body.whole('shares') };
    for (let i = 0; i < nb; i++) {
      for (let a = 0; a < 3; a++) { pos[i * 3 + a] = b.pos[i * 3 + a]! + (keeper ? b.worn[i * 3 + a]! : 0); nrm[i * 4 + a] = b.nrm[i * 3 + a]!; }
      const part = b.part[i]!;
      const plain = keeper && part !== own[i]!;
      uv[i * 2] = plain ? PLAIN_SPOT[0] * 65535 : b.uv[i * 2]!;
      uv[i * 2 + 1] = plain ? PLAIN_SPOT[1] * 65535 : 65535 - b.uv[i * 2 + 1]!;
      spot[i * 2] = b.spot[i * 2]!;
      spot[i * 2 + 1] = b.spot[i * 2 + 1]!;
      info.set([part, who, part === PART.limb || plain ? b.open[i]! : 255, 0], i * 4);
    }
    bones.set((b.bones as Uint8Array).subarray(0, nb * 4));
    shares.set((b.shares as Uint8Array).subarray(0, nb * 4));

    const h = headPoints(this.cast, me.head);
    const hu = heads.whole('uv');
    const hair = hairDepth(this.cast, me);
    for (let i = 0; i < nh; i++) {
      const o = nb + i;
      const off = Math.max(hair.cut?.[i] ?? 0, hair.beard?.[i] ?? 0) * FAR_HAIR;
      for (let a = 0; a < 3; a++) { pos[o * 3 + a] = h.pos[i * 3 + a]! + h.nrm[i * 3 + a]! * off; nrm[o * 4 + a] = Math.round(h.nrm[i * 3 + a]! * 127); }
      uv[o * 2] = hu[i * 2]!;
      uv[o * 2 + 1] = 65535 - hu[i * 2 + 1]!;
      info.set([PART.head, who, Math.round(h.open[i]! * 255), 0], o * 4);
    }
    bones.set((heads.whole('bones') as Uint8Array).subarray(0, nh * 4), nb * 4);
    shares.set((heads.whole('shares') as Uint8Array).subarray(0, nh * 4), nb * 4);

    const head = heads.meta.heads[me.head]!;
    const shade = heads.whole(`eyeopen-${head.id}`);
    head.eyes.forEach((e, s) => {
      for (let i = 0; i < ne; i++) {
        const o = nb + nh + s * ne + i;
        for (let a = 0; a < 3; a++) { pos[o * 3 + a] = e.c[a]! + eyeDir[i * 3 + a]! * e.r; nrm[o * 4 + a] = Math.round((eyeDir[i * 3 + a]! / 1.06) * 127); }
        uv[o * 2] = eyeUv[i * 2]!;
        uv[o * 2 + 1] = 65535 - eyeUv[i * 2 + 1]!;
        info.set([PART.eye, who, shade[s * (eyeDir.length / 3) + i]!, 0], o * 4);
        bones.set(heads.meta.bones, o * 4);
        shares[o * 4] = 255;
      }
    });
    const levels = [1, 2, 3].map((k) => [
      ...body.whole(`level${k}`), ...Array.from(heads.whole(`level${k}`), (v) => v + nb),
      ...[0, 1].flatMap((s) => Array.from(eyeLists[k - 1]!, (v) => v + nb + nh + s * ne)),
    ]);
    return { count, pos, nrm, uv, spot, info, bones, shares, levels };
  }

  /** The finer drawing's geometry. Men with the same head and haircut share it, and everybody shares the kit. */
  closeParts(me: Person, keeper: boolean): CloseParts {
    const keep = <T extends THREE.BufferGeometry | null>(key: string, make: () => T): T => {
      if (!this.shared.has(key)) this.shared.set(key, make());
      return this.shared.get(key) as T;
    };
    const depth = hairDepth(this.cast, me);
    return {
      skin: keep(`skin/${me.head}/${keeper}`, () => this.skinGeometry(me.head, keeper)),
      eyes: keep(`eyes/${me.head}`, () => this.eyeGeometry(this.cast.heads.meta.heads[me.head]!)),
      kit: keep(`kit/${keeper}`, () => this.kitGeometry(keeper)),
      cards: this.cast.heads.meta.cuts[me.cut].cards ? keep(`cards/${me.head}/${me.cut}`, () => this.cardGeometry(me.head, me.cut)) : null,
      // beards are painted into the skin; only the hair of the head is built up in layers
      pile: keep(`pile/${me.head}/${me.cut}`, () => this.pileGeometry(me, this.cast.heads.meta.cuts[me.cut].cards ? null : depth.cut, null)),
      fine: keep(`fine/${me.head}`, () => this.fineGeometry(this.cast.heads.meta.heads[me.head]!)),
    };
  }

  private skinGeometry(head: number, keeper: boolean): THREE.BufferGeometry {
    const { body, heads } = this.cast;
    const h = headPoints(this.cast, head);
    const nh = h.pos.length / 3;
    const worn = body.whole('wornPart');
    const limb = Array.from(body.whole('limb0'));
    const idx: number[] = [];
    for (let t = 0; t < limb.length; t += 3) if (!keeper || [0, 1, 2].some((k) => worn[limb[t + k]!] === PART.limb)) idx.push(limb[t]!, limb[t + 1]!, limb[t + 2]!);
    const { map, from } = squeeze(idx);
    const n = nh + from.length;
    const g = blank(n);
    const put = fill(g);
    const hu = heads.real('uv');
    const oil = heads.real('oil');
    const thin = heads.real('thin');
    const [hb, hs, bb, bs] = [heads.whole('bones'), heads.whole('shares'), body.whole('bones'), body.whole('shares')];
    const [bp, bn, bu, bo] = [body.real('pos'), body.real('nrm'), body.real('uv'), body.real('open')];
    for (let i = 0; i < nh; i++) put(i, h.pos, h.nrm, i, hu[i * 2]!, 1 - hu[i * 2 + 1]!, h.open[i]!, oil[i]!, thin[i]!, hb, hs);
    from.forEach((v, i) => put(nh + i, bp, bn, v, bu[v * 2]!, 1 - bu[v * 2 + 1]!, Math.min(1, 0.16 + 0.95 * bo[v]!), 0.5, 0, bb, bs));
    g.setIndex([...heads.whole('level0'), ...idx.map((v) => nh + map.get(v)!)]);
    g.morphAttributes.position = heads.meta.faces.map((f) => {
      const d = new Float32Array(n * 3);
      d.set(heads.real(`face-${f}`));
      return new THREE.BufferAttribute(d, 3);
    });
    g.morphTargetsRelative = true;
    return g;
  }

  private kitGeometry(keeper: boolean): THREE.BufferGeometry {
    const { body } = this.cast;
    const worn = body.whole('wornPart');
    const part = body.whole('part');
    const limb = Array.from(body.whole('limb0'));
    const idx = Array.from(body.whole('kit0'));
    if (keeper) for (let t = 0; t < limb.length; t += 3) if ([0, 1, 2].every((k) => worn[limb[t + k]!] !== PART.limb)) idx.push(limb[t]!, limb[t + 1]!, limb[t + 2]!);
    const { map, from } = squeeze(idx);
    const g = blank(from.length);
    const put = fill(g);
    const [bb, bs] = [body.whole('bones'), body.whole('shares')];
    const [bp, bw, bn, bu, bo, sp] = [body.real('pos'), body.real('worn'), body.real('nrm'), body.real('uv'), body.real('open'), body.real('spot')];
    const at = bp.map((v, i) => v + (keeper ? bw[i]! : 0));
    const spot = new Float32Array(from.length * 2);
    const info = new Float32Array(from.length * 4);
    from.forEach((v, i) => {
      const plain = part[v] === PART.limb;
      put(i, at, bn, v, plain ? PLAIN_SPOT[0] : bu[v * 2]!, plain ? PLAIN_SPOT[1] : 1 - bu[v * 2 + 1]!, 1, 1, 1, bb, bs);
      spot.set([sp[v * 2]!, sp[v * 2 + 1]!], i * 2);
      info.set([keeper ? worn[v]! : part[v]!, 0, plain ? 70 + 185 * bo[v]! : 255, 0], i * 4);
    });
    g.setAttribute('spot', new THREE.BufferAttribute(spot, 2));
    g.setAttribute('info', new THREE.BufferAttribute(info, 4));
    g.setIndex(idx.map((v) => map.get(v)!));
    return g;
  }

  private eyeGeometry(head: HeadMeta): THREE.BufferGeometry {
    const { heads } = this.cast;
    const dir = heads.real('eye-dir');
    const uv = heads.real('eye-uv');
    const shade = heads.real(`eyeopen-${head.id}`);
    const one = dir.length / 3;
    const g = blank(one * 2);
    const put = fill(g);
    const middle = new Float32Array(one * 6);
    const p = new Float32Array(dir.length);
    const row = heads.meta.bones;
    const w = [255, 0, 0, 0];
    head.eyes.forEach((e, s) => {
      for (let i = 0; i < dir.length; i++) p[i] = e.c[i % 3]! + dir[i]! * e.r;
      for (let i = 0; i < one; i++) {
        put(s * one + i, p, dir, i, uv[i * 2]!, 1 - uv[i * 2 + 1]!, shade[s * one + i]!, 1, 1, row, w, 0);
        middle.set(e.c, (s * one + i) * 3);
      }
    });
    g.setAttribute('middle', new THREE.BufferAttribute(middle, 3));
    const idx = Array.from(heads.whole('eye-level0'));
    g.setIndex([...idx, ...idx.map((v) => v + one)]);
    return g;
  }

  private fineGeometry(head: HeadMeta): THREE.BufferGeometry {
    const { heads } = this.cast;
    const c = heads.meta.centre;
    const p = heads.real(`fine-${head.id}`).map((v, i) => v + c[i % 3]!);
    const uv = heads.real(`fineuv-${head.id}`);
    const tone = heads.real(`finetone-${head.id}`);
    const n = p.length / 3;
    const g = blank(n);
    const put = fill(g);
    const out = p.map((v, i) => (i % 3 === 0 ? 1 : 0 * v));
    for (let i = 0; i < n; i++) put(i, p, out, i, uv[i * 2]!, 1 - uv[i * 2 + 1]!, i >= head.lashFrom ? 0.3 : 1, tone[i]!, 0, heads.meta.bones, [255, 0, 0, 0], 0);
    g.setIndex(Array.from(heads.whole(`fineidx-${head.id}`)));
    // each brow and lash point moves as the skin under it does
    const tri = heads.whole(`finetri-${head.id}`);
    const bary = heads.real(`finebary-${head.id}`);
    g.morphAttributes.position = heads.meta.faces.map((f) => {
      const step = heads.real(`face-${f}`);
      const d = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const w = [bary[i * 2]!, bary[i * 2 + 1]!, 1 - bary[i * 2]! - bary[i * 2 + 1]!];
        for (let a = 0; a < 3; a++) d[i * 3 + a] = w[0]! * step[tri[i * 3]! * 3 + a]! + w[1]! * step[tri[i * 3 + 1]! * 3 + a]! + w[2]! * step[tri[i * 3 + 2]! * 3 + a]!;
      }
      return new THREE.BufferAttribute(d, 3);
    });
    g.morphTargetsRelative = true;
    return g;
  }

  /** Straight hair: each strip is held to the spot on the scalp it grows from, so one haircut fits every head. */
  private cardGeometry(head: number, cut: string): THREE.BufferGeometry {
    const { heads } = this.cast;
    const h = headPoints(this.cast, head);
    const get = (n: string) => heads.real(`cards-${cut}-${n}`);
    const tri = heads.whole(`cards-${cut}-tri`);
    const [bary, off, nrm, uv, tone] = [get('bary'), get('off'), get('nrm'), get('uv'), get('tone')];
    const n = tri.length / 3;
    const p = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const w = [bary[i * 2]!, bary[i * 2 + 1]!, 1 - bary[i * 2]! - bary[i * 2 + 1]!];
      for (let a = 0; a < 3; a++) p[i * 3 + a] = off[i * 3 + a]! + w[0]! * h.pos[tri[i * 3]! * 3 + a]! + w[1]! * h.pos[tri[i * 3 + 1]! * 3 + a]! + w[2]! * h.pos[tri[i * 3 + 2]! * 3 + a]!;
    }
    const g = blank(n);
    const put = fill(g);
    for (let i = 0; i < n; i++) put(i, p, nrm, i, uv[i * 2]!, 1 - uv[i * 2 + 1]!, tone[i * 2]! * 1.3, tone[i * 2 + 1]! * 1.3, 1, heads.meta.bones, [255, 0, 0, 0], 0);
    g.setIndex(Array.from(heads.whole(`cards-${cut}-idx`)));
    return g;
  }

  /** Short, curly and facial hair: the part of the head that has any, drawn once for each layer. */
  private pileGeometry(me: Person, cut: Float32Array | null, beard: Float32Array | null): THREE.InstancedBufferGeometry | null {
    const deep = Math.max(cut ? Math.max(...cut) : 0, beard ? Math.max(...beard) : 0);
    if (!deep) return null;
    const { heads } = this.cast;
    const h = headPoints(this.cast, me.head);
    // deep hair hides the skull under it: fewer triangles for each of its many layers
    const all = heads.whole(deep > 0.016 ? 'level1' : 'level0');
    const lift = (v: number) => Math.max(cut?.[v] ?? 0, beard?.[v] ?? 0);
    const idx: number[] = [];
    for (let t = 0; t < all.length; t += 3) if ([0, 1, 2].some((k) => lift(all[t + k]!) > 0)) idx.push(all[t]!, all[t + 1]!, all[t + 2]!);
    const { map, from } = squeeze(idx);
    const g = blank(from.length, new THREE.InstancedBufferGeometry());
    const put = fill(g);
    const uv = heads.real('uv');
    const l = new Float32Array(from.length);
    const isBeard = new Float32Array(from.length);
    from.forEach((v, i) => {
      put(i, h.pos, h.nrm, v, uv[v * 2]!, 1 - uv[v * 2 + 1]!, h.open[v]!, 1, 0, heads.meta.bones, [255, 0, 0, 0], 0);
      l[i] = lift(v);
      isBeard[i] = (beard?.[v] ?? 0) > (cut?.[v] ?? 0) ? 1 : 0;
    });
    g.setAttribute('lift', new THREE.BufferAttribute(l, 1));
    g.setAttribute('beardly', new THREE.BufferAttribute(isBeard, 1));
    g.setIndex(idx.map((v) => map.get(v)!));
    // curls get three layers past the end, where only the tallest coils are left: they break the outline
    const layers = deep > 0.016 ? 14 : deep > 0.007 ? 8 : 5;
    g.instanceCount = layers + (this.cast.heads.meta.cuts[me.cut].curly ? 3 : 0);
    g.userData.layers = layers;
    return g;
  }

  // ---------------------------------------------------------------------------------------------- every frame

  /**
   * Call before drawing, when every bone is where it belongs (after the scene's matrices). `pixels`: how many the picture is high.
   */
  update(camera: THREE.PerspectiveCamera, pixels: number): void {
    farPixels.value = pixels;
    const perMetre = pixels / (2 * Math.tan(((camera.fov * Math.PI) / 180) * 0.5));
    this.frustum.setFromProjectionMatrix(this.tmp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const e = camera.matrixWorldInverse.elements;
    let changed = false;
    let close = 0;
    const size = SCRATCH;
    for (let i = 0; i < this.men.length; i++) {
      const man = this.men[i]!;
      size[i] = -1;
      if (!man.root.visible || !inScene(man.root)) continue;
      const m = man.bones[0]!.matrixWorld.elements;
      this.reach.center.set(m[12]!, m[13]!, m[14]!);
      if (!this.frustum.intersectsSphere(this.reach)) continue;
      const depth = Math.max(0.3, -(e[2]! * m[12]! + e[6]! * m[13]! + e[10]! * m[14]! + e[14]!));
      size[i] = ((man.skeleton.height * perMetre) / depth) / this.thrift;
    }
    for (let i = 0; i < this.men.length; i++) {
      const man = this.men[i]!;
      const s = size[i]!;
      let level = -1;
      if (s >= 0) {
        level = this.hold ?? 3;
        if (this.hold === null) for (let k = 2; k >= 0; k--) if (s > SIZES[k]! * (man.level >= 0 && man.level <= k ? 1 / KEEP : 1)) level = k;
        if (level === 0) {
          let larger = 0;
          for (let j = 0; j < this.men.length; j++) if (size[j]! > s || (size[j] === s && j < i)) larger++;
          if (larger >= this.mostClose) level = 1;
        }
      }
      if (level === 0) {
        if (!man.close) { man.close = new CloseUp(this, man, i, this.keepers[i]!); man.root.updateMatrixWorld(true); }
        close++;
      }
      if (man.close) man.close.group.visible = level === 0;
      if (level !== man.level) { man.level = level; changed = true; }
      if (level > 0) this.writeBones(man, i);
      else if (level === 0) this.liven(man, i);
    }
    this.closeUps = close;
    if (changed) this.relist();
    if (this.mesh.geometry.drawRange.count) this.boneRows.needsUpdate = true;
  }
  private closeUps = 0;

  /** Where the ball is (three.js axes): close up, everybody's eyes follow it. */
  readonly ball = new THREE.Vector3(0, 0.11, 0);
  private readonly mood = new Float32Array(64 * 4);
  private readonly lastHips = new Float32Array(64 * 4);
  private readonly v1 = new THREE.Vector3();
  private readonly m1 = new THREE.Matrix4();

  /**
   * A close man's face: he blinks now and then; his eyes go to the ball; his face shows what his body is doing (a sprint: effort; arms
   * up: joy; on the ground: pain). Read from his pose, so a replay shows the same faces as the live moment. Allocates nothing.
   */
  private liven(man: Human, i: number): void {
    const close = man.close!;
    const now = performance.now() / 1000;
    const o = i * 4;
    const dt = Math.min(0.1, Math.max(0, now - this.lastHips[o + 3]!));
    const hips = man.bones[0]!.matrixWorld.elements;
    const speed = dt > 0 ? Math.hypot(hips[12]! - this.lastHips[o]!, hips[14]! - this.lastHips[o + 2]!) / dt : 0;
    this.lastHips.set([hips[12]!, hips[13]!, hips[14]!, now], o);
    const y = (j: number) => man.bones[j]!.matrixWorld.elements[13]!;
    const k = man.skeleton.height / 1.8;
    const want = [
      Math.min(1, Math.max(0, (Math.max(y(11), y(18)) - Math.max(y(9), y(16))) / (0.3 * k) + 0.5)), // joy: the hands above the shoulders
      Math.min(1, Math.max(0, (speed - 4.5) / 3.5)), // effort
      Math.min(1, Math.max(0, (0.62 * man.skeleton.restRootHeight - hips[13]!) / (0.25 * man.skeleton.restRootHeight))), // pain: down
    ];
    const ease = 1 - Math.exp(-dt * 5);
    for (let q = 0; q < 3; q++) this.mood[o + q]! += (want[q]! - this.mood[o + q]!) * ease;
    const [joy, effort, pain] = [this.mood[o]!, this.mood[o + 1]! * (1 - this.mood[o]!), this.mood[o + 2]!];
    // a blink every three to five seconds, a seventh of a second long
    const period = 3 + ((i * 0.618) % 1) * 2.2;
    const t = (now + i * 1.37) % period;
    const face = close.face;
    face[0] = t < 0.14 ? Math.sin((Math.PI * t) / 0.14) : 0;
    // A raised saving arm is not a celebration. Follow the arm swing at the waist.
    close.pull.value = man.bones[9]!.quaternion.y - man.bones[16]!.quaternion.y;
    face[1] = joy * (1 - pain) * (close.keeper ? 0 : 1);
    face[2] = effort * (0.78 + 0.12 * Math.sin(now * 7 + i));
    face[3] = pain;
    face[4] = (0.09 + 0.21 * effort) * (1 - joy) * (1 - pain);
    if (this.faceHold) for (let q = 0; q < face.length; q++) face[q] = this.faceHold[q] ?? 0;
    // the eyes: the ball in the head's own frame (x ahead, y to his left, z up)
    const head = man.bones[4]!;
    this.v1.copy(this.ball).applyMatrix4(this.m1.copy(head.matrixWorld).invert());
    const yaw = Math.atan2(this.v1.y, Math.max(0.05, this.v1.x));
    const pitch = Math.atan2(this.v1.z, Math.hypot(this.v1.x, this.v1.y));
    const ahead = this.v1.x > 0 ? 1 : 0;
    close.look.set(Math.max(-0.55, Math.min(0.55, yaw)) * ahead, Math.max(-0.4, Math.min(0.3, pitch)) * ahead);
  }

  /** Where each bone has carried its flesh, into his row. Allocates nothing. */
  private writeBones(man: Human, i: number): void {
    const out = this.boneData;
    const f = man.flesh;
    let o = i * BONE_COUNT * 12;
    for (let j = 0; j < BONE_COUNT; j++) {
      const m = man.bones[j]!.matrixWorld.elements;
      for (let r = 0; r < 3; r++) {
        const [a, b, c] = [m[r]!, m[r + 4]!, m[r + 8]!];
        const q = j * 12;
        out[o] = a * f[q]! + b * f[q + 4]! + c * f[q + 8]!;
        out[o + 1] = a * f[q + 1]! + b * f[q + 5]! + c * f[q + 9]!;
        out[o + 2] = a * f[q + 2]! + b * f[q + 6]! + c * f[q + 10]!;
        out[o + 3] = a * f[q + 3]! + b * f[q + 7]! + c * f[q + 11]! + m[r + 12]!;
        o += 4;
      }
    }
  }

  /** Somebody changed version: the common list of triangles is put together again. */
  private relist(): void {
    let n = 0;
    const out = this.index.array as Uint32Array;
    this.men.forEach((man, i) => {
      if (man.level < 1) return;
      const l = this.lists[i]![man.level - 1]!;
      out.set(l, n);
      n += l.length;
    });
    this.mesh.geometry.setDrawRange(0, n);
    this.mesh.visible = n > 0;
    this.index.clearUpdateRanges();
    if (n) { this.index.addUpdateRange(0, n); this.index.needsUpdate = true; }
  }

  /** What is on the screen now: men in each version, and triangles. */
  cost(): SquadCost {
    const drawn = [0, 0, 0, 0];
    let triangles = this.mesh.geometry.drawRange.count / 3;
    for (const m of this.men) { if (m.level >= 0) drawn[m.level]!++; if (m.level === 0) triangles += m.close!.triangles; }
    return { drawn, triangles, closeUps: this.closeUps };
  }

  /** One of each thing the squad draws, for getting the shaders ready before anybody is on the screen. */
  get sample(): THREE.Object3D {
    const g = new THREE.Group();
    const seen = new Set<string>();
    const add = (m: THREE.Mesh) => { const c = m.clone(false); c.visible = true; g.add(c); };
    add(this.mesh);
    for (const m of this.men) m.close?.group.children.forEach((c) => {
      const key = `${c.name}/${(c as THREE.Mesh).renderOrder}`;
      if (!(c instanceof THREE.SkinnedMesh) || seen.has(key)) return;
      seen.add(key);
      add(c);
    });
    return g;
  }

  /** Everything a first close-up needs, made now and not on the frame that cuts to it. */
  warm(renderer: THREE.WebGLRenderer): void {
    for (const [i, m] of this.men.entries()) if (!m.close) { m.close = new CloseUp(this, m, i, this.keepers[i]!); }
    const skins = new Set(this.men.map((m) => this.cast.heads.meta.skins.indexOf(this.cast.heads.meta.heads[m.person.head]!.skin)));
    const p = this.cast.pictures;
    for (const t of [...[...skins].map((i) => p.skins[i]!), p.skinStack, p.masks, p.strands, p.hairTile, p.eye, p.kitForm, p.kitZones, p.knit, p.pores, this.wardrobe.rows, this.wardrobe.patterns, this.wardrobe.numbers]) renderer.initTexture(t);
  }

  dispose(): void {
    for (const m of this.men) { m.close?.dispose(); m.dispose(); }
    for (const g of this.shared.values()) g?.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.boneRows.dispose();
    this.wardrobe.rows.dispose();
    this.wardrobe.patterns.dispose();
    this.wardrobe.numbers.dispose();
    this.group.removeFromParent();
  }
}
const SCRATCH = new Float64Array(64);
/** True when the object hangs in a scene, however deep (the match puts each man in a holder, the review page straight in the scene). */
function inScene(o: THREE.Object3D): boolean {
  let top = o;
  while (top.parent) top = top.parent;
  return (top as THREE.Scene).isScene === true;
}

// ------------------------------------------------------------------------------------------------ small geometry helpers

/** Only the points a list of triangles uses. */
function squeeze(idx: readonly number[]): { map: Map<number, number>; from: number[] } {
  const map = new Map<number, number>();
  const from: number[] = [];
  for (const v of idx) if (!map.has(v)) { map.set(v, from.length); from.push(v); }
  return { map, from };
}
function blank<G extends THREE.BufferGeometry>(n: number, g: G = new THREE.BufferGeometry() as G): G {
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint8Array(n * 4), 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(new Uint8Array(n * 4), 4, true));
  return g;
}
/** Writes point `i` of a geometry from point `v` of some lists (`row`: the point whose bones it takes, `v` unless said). */
function fill(g: THREE.BufferGeometry) {
  const arr = (n: string) => g.getAttribute(n).array as Float32Array;
  const [P, N, U, C, B, S] = [arr('position'), arr('normal'), arr('uv'), arr('color'), arr('skinIndex'), arr('skinWeight')];
  return (i: number, pos: ArrayLike<number>, nrm: ArrayLike<number>, v: number, u: number, w: number, c0: number, c1: number, c2: number, bones: ArrayLike<number>, shares: ArrayLike<number>, row = v): void => {
    for (let a = 0; a < 3; a++) { P[i * 3 + a] = pos[v * 3 + a]!; N[i * 3 + a] = nrm[v * 3 + a]!; }
    U[i * 2] = u;
    U[i * 2 + 1] = w;
    C[i * 3] = c0;
    C[i * 3 + 1] = c1;
    C[i * 3 + 2] = c2;
    for (let k = 0; k < 4; k++) { B[i * 4 + k] = bones[row * 4 + k]!; S[i * 4 + k] = shares[row * 4 + k]!; }
  };
}
