import { beforeAll, describe, expect, it } from 'vitest';
import { NodeIO, type Node } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { J, JOINT_COUNT, forwardKinematics, makeFkOutput, makePose, makeSkeleton, quatFromAxisAngle, restPose, rotateVec, type Pose } from '../../src/motion';
import { BONE_COUNT, boneWorld } from '../../src/render/human/rig';

/** The shipped file itself is measured here, not the tool that made it. */
const DIR = 'public/assets/humans/'; // tests run from the project folder
/** The project carries no Node types, so the three calls used here are described by hand. */
const { readFileSync, readdirSync, statSync } = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as {
  readFileSync(path: string): Uint8Array;
  readdirSync(path: string): string[];
  statSync(path: string): { size: number };
};

interface Part { pos: Float64Array; bones: Uint32Array; shares: Float64Array; idx: Uint32Array; count: number }
interface Mark { joint: number; at: number[]; w: { bones: number[]; shares: number[] } }
const parts: Record<string, Part> = {};
let extras: { height: number; build: number; bind: number[]; marks: Mark[] };

function read(node: Node): Part {
  const prim = node.getMesh()!.listPrimitives()[0]!;
  const p = prim.getAttribute('POSITION')!;
  const n = p.getCount();
  const m = node.getWorldMatrix();
  const pos = new Float64Array(n * 3);
  const v = [0, 0, 0];
  const bones = new Uint32Array(n * 4);
  const shares = new Float64Array(n * 4);
  for (let i = 0; i < n; i++) {
    p.getElement(i, v);
    for (let a = 0; a < 3; a++) pos[i * 3 + a] = m[a]! * v[0]! + m[4 + a]! * v[1]! + m[8 + a]! * v[2]! + m[12 + a]!;
    bones.set(prim.getAttribute('JOINTS_0')!.getElement(i, []), i * 4);
    shares.set(prim.getAttribute('WEIGHTS_0')!.getElement(i, []), i * 4);
  }
  return { pos, bones, shares, idx: Uint32Array.from(prim.getIndices()!.getArray()!), count: n };
}

/** What the graphics card does: each point carried by its bones from the modelled pose to another. */
function skin(pos: ArrayLike<number>, bones: ArrayLike<number>, shares: ArrayLike<number>, pose: Pose): Float64Array {
  const skel = makeSkeleton(extras.height, extras.build);
  const bindLocal = Float64Array.from(extras.bind);
  const bind = restPose(skel);
  bind.local.set(bindLocal);
  const A = boneWorld(skel, bind, bindLocal);
  const B = boneWorld(skel, pose, bindLocal);
  const out = new Float64Array(pos.length);
  const v = new Float64Array(3);
  const inv = new Float64Array(4);
  for (let i = 0; i < pos.length / 3; i++)
    for (let k = 0; k < 4; k++) {
      const w = shares[i * 4 + k]!;
      if (!w) continue;
      const j = bones[i * 4 + k]!;
      inv.set([-A.rot[j * 4]!, -A.rot[j * 4 + 1]!, -A.rot[j * 4 + 2]!, A.rot[j * 4 + 3]!]);
      rotateVec(v, 0, inv, 0, pos[i * 3]! - A.pos[j * 3]!, pos[i * 3 + 1]! - A.pos[j * 3 + 1]!, pos[i * 3 + 2]! - A.pos[j * 3 + 2]!);
      rotateVec(v, 0, B.rot, j * 4, v[0]!, v[1]!, v[2]!);
      for (let a = 0; a < 3; a++) out[i * 3 + a] = out[i * 3 + a]! + w * (v[a]! + B.pos[j * 3 + a]!);
    }
  return out;
}
const skinPart = (p: Part, pose: Pose) => skin(p.pos, p.bones, p.shares, pose);
const ours = () => {
  const skel = makeSkeleton(extras.height, extras.build);
  const rest = restPose(skel);
  const fk = makeFkOutput(skel.count);
  forwardKinematics(skel, rest, fk);
  return { skel, rest, fk };
};

beforeAll(async () => {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.readBinary(new Uint8Array(readFileSync(`${DIR}first.glb`)));
  const scene = doc.getRoot().getDefaultScene()!;
  extras = scene.getExtras() as unknown as typeof extras;
  for (const n of scene.listChildren()) parts[n.getName()] = read(n);
});

describe('the realistic player (public/assets/humans/first.glb)', () => {
  it('has its five parts, and nothing of the hidden body: no trunk under the shirt, no feet in the boots', () => {
    expect(Object.keys(parts).sort()).toEqual(['eyes', 'fine', 'hair', 'kit', 'skin']);
    const p = parts.skin!.pos;
    for (let i = 0; i < parts.skin!.count; i++) {
      const [y, z] = [Math.abs(p[i * 3 + 1]!), p[i * 3 + 2]!];
      expect(z, 'no skin below the sock top').toBeGreaterThan(0.2);
      if (z > 0.95 && z < 1.3) expect(y, 'between hips and chest only the arms are left').toBeGreaterThan(0.2);
    }
  });

  it('has clean weights: at most four real bones a point, adding up to 1', () => {
    for (const part of Object.values(parts))
      for (let i = 0; i < part.count; i++) {
        let t = 0;
        for (let k = 0; k < 4; k++) {
          t += part.shares[i * 4 + k]!;
          expect(part.bones[i * 4 + k]!).toBeLessThan(BONE_COUNT);
        }
        expect(Math.abs(t - 1)).toBeLessThan(0.005);
      }
  });

  it('stands on the grass in the rest pose: the lowest stud is at z = 0', () => {
    const { rest } = ours();
    let low = Infinity;
    for (const part of Object.values(parts)) {
      const q = skinPart(part, rest);
      for (let i = 2; i < q.length; i += 3) low = Math.min(low, q[i]!);
    }
    expect(low).toBeGreaterThan(-0.001);
    expect(low).toBeLessThan(0.001);
  });

  it("puts the body's own joint centres within 5 mm of our skeleton's in the rest pose", () => {
    const { rest, fk } = ours();
    expect(extras.marks.length).toBe(13);
    for (const m of extras.marks) {
      const q = skin(m.at, m.w.bones, m.w.shares, rest);
      const d = Math.hypot(q[0]! - fk.pos[m.joint * 3]!, q[1]! - fk.pos[m.joint * 3 + 1]!, q[2]! - fk.pos[m.joint * 3 + 2]!);
      expect(d, `joint ${m.joint}`).toBeLessThan(0.005);
    }
  });

  it('has its flesh round those joints: slices across the knee and the elbow are centred on them', () => {
    const { rest, fk } = ours();
    const q = skinPart(parts.skin!, rest);
    for (const j of [J.kneeL, J.kneeR, J.elbowL, J.elbowR]) {
      const [x, y, z] = [fk.pos[j * 3]!, fk.pos[j * 3 + 1]!, fk.pos[j * 3 + 2]!];
      const lo = [9, 9];
      const hi = [-9, -9];
      for (let i = 0; i < q.length; i += 3) {
        if (Math.abs(q[i + 2]! - z) > 0.012 || Math.hypot(q[i]! - x, q[i + 1]! - y) > 0.1) continue;
        for (let a = 0; a < 2; a++) {
          lo[a] = Math.min(lo[a]!, q[i + a]!);
          hi[a] = Math.max(hi[a]!, q[i + a]!);
        }
      }
      expect(Math.abs((lo[0]! + hi[0]!) / 2 - x), `joint ${j}, front to back`).toBeLessThan(0.025);
      expect(Math.abs((lo[1]! + hi[1]!) / 2 - y), `joint ${j}, side to side`).toBeLessThan(0.02);
    }
  });

  it('keeps its flesh when an arm goes overhead and a knee comes up: next to no edge stretches far', () => {
    const { rest: pose } = ours();
    quatFromAxisAngle(pose.local, J.shoulderL * 4, 0, 1, 0, -2.6);
    quatFromAxisAngle(pose.local, J.elbowL * 4, 0, 1, 0, -1.2);
    quatFromAxisAngle(pose.local, J.hipR * 4, 0, 1, 0, -1.5);
    quatFromAxisAngle(pose.local, J.kneeR * 4, 0, 1, 0, 1.9);
    const part = parts.skin!;
    const q = skinPart(part, pose);
    const edge = (p: ArrayLike<number>, a: number, b: number) => Math.hypot(p[a * 3]! - p[b * 3]!, p[a * 3 + 1]! - p[b * 3 + 1]!, p[a * 3 + 2]! - p[b * 3 + 2]!);
    let torn = 0;
    for (let t = 0; t < part.idx.length; t += 3) {
      const [a, b] = [part.idx[t]!, part.idx[t + 1]!];
      const was = edge(part.pos, a, b);
      if (was >= 0.003 && edge(q, a, b) > was * 2.6) torn++;
    }
    expect(torn / (part.idx.length / 3)).toBeLessThan(0.002);
  });

  it('leaves the modelled pose exactly as it was modelled', () => {
    const { skel } = ours();
    const bind = makePose(JOINT_COUNT);
    bind.local.set(extras.bind);
    bind.rootPos[2] = skel.restRootHeight;
    const q = skinPart(parts.skin!, bind);
    for (let i = 0; i < q.length; i++) if (Math.abs(q[i]! - parts.skin!.pos[i]!) > 1e-3) throw new Error(`point ${i} moved`);
  });

  it('is small enough to download, and every file has its licence written beside it', () => {
    const files = readdirSync(DIR).filter((f) => !f.endsWith('.md'));
    const bytes = files.reduce((n, f) => n + statSync(DIR + f).size, 0);
    expect(bytes).toBeLessThan(3 * 1024 * 1024);
    const note = new TextDecoder().decode(readFileSync(`${DIR}LICENCE.md`));
    for (const f of files) expect(note).toContain(f);
  });
});
