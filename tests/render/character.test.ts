import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { JOINT_COUNT, forwardKinematics, makeFkOutput, makePose, quatNormalize, restPose } from '../../src/motion';
import { BEARD_STYLES, HAIR_STYLES, SKIN_TONES, buildCharacter, type CharacterLook } from '../../src/render/character';

/** A small deterministic random source, so a failure can be repeated. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const BASE: CharacterLook = {
  skin: SKIN_TONES.tan,
  hair: 'short',
  hairColour: '#2b1b12',
  beard: 'none',
  build: 1,
  height: 1.8,
  kit: { shirt: '#d62839', shorts: '#ffffff', socks: '#d62839', boots: '#111111', number: '#ffffff' },
  number: 8,
};

// Built in Node: there is no canvas here, so the body is built without its texture (the code allows for that).
describe('the body (src/render/character.ts)', () => {
  it('stays light: under 6,000 triangles for every look, at both ends of the height and build range', () => {
    for (const hair of HAIR_STYLES) {
      for (const beard of BEARD_STYLES) {
        for (const [height, build] of [[1.65, 0.9], [1.95, 1.1]] as const) {
          const c = buildCharacter({ ...BASE, hair, beard, height, build });
          expect(c.triangles).toBeLessThan(6000);
          c.dispose();
        }
      }
    }
  });

  it('has clean skin weights: four bones a vertex at most, summing to 1, and finite positions and normals', () => {
    const c = buildCharacter({ ...BASE, hair: 'curlyTop', beard: 'full', height: 1.72, build: 1.06 });
    const g = c.mesh.geometry;
    const w = g.getAttribute('skinWeight');
    const si = g.getAttribute('skinIndex');
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    for (let i = 0; i < w.count; i++) {
      const sum = w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i);
      expect(Math.abs(sum - 1)).toBeLessThan(1e-5);
      for (const v of [si.getX(i), si.getY(i), si.getZ(i), si.getW(i)]) expect(v).toBeLessThan(JOINT_COUNT);
      expect(Number.isFinite(p.getX(i) + p.getY(i) + p.getZ(i))).toBe(true);
      expect(Math.abs(Math.hypot(n.getX(i), n.getY(i), n.getZ(i)) - 1)).toBeLessThan(1e-3);
    }
    c.dispose();
  });

  it('stands on the grass at rest: the soles touch z = 0 and nothing is below it', () => {
    for (const [height, build] of [[1.65, 0.9], [1.8, 1], [1.95, 1.1]] as const) {
      const c = buildCharacter({ ...BASE, height, build });
      const p = c.mesh.geometry.getAttribute('position');
      let minZ = Infinity;
      for (let i = 0; i < p.count; i++) minZ = Math.min(minZ, p.getZ(i)); // geometry is in sim axes, z up
      expect(minZ).toBeGreaterThanOrEqual(-1e-6);
      expect(minZ).toBeLessThan(0.002);
      c.dispose();
    }
  });

  it('puts every bone exactly where the solver puts the joint (pose copied onto the bones, axes mapped)', () => {
    const c = buildCharacter({ ...BASE, height: 1.86, build: 1.08 });
    const skel = c.skeleton;
    const pose = makePose(skel.count);
    const fk = makeFkOutput(skel.count);
    const r = rng(7);
    const v = new THREE.Vector3();
    const q = new THREE.Quaternion();
    for (let trial = 0; trial < 20; trial++) {
      restPose(skel, pose);
      pose.rootPos[0] = (r() - 0.5) * 60;
      pose.rootPos[1] = (r() - 0.5) * 40;
      pose.rootPos[2] = 0.9 + r() * 0.3;
      for (let k = 0; k < 4; k++) pose.rootRot[k] = r() - 0.5;
      quatNormalize(pose.rootRot, 0);
      for (let j = 1; j < skel.count; j++) {
        for (let k = 0; k < 4; k++) pose.local[j * 4 + k] = r() - 0.5;
        quatNormalize(pose.local, j * 4);
      }
      c.applyPose(pose);
      c.root.updateMatrixWorld(true);
      forwardKinematics(skel, pose, fk);
      for (let j = 0; j < skel.count; j++) {
        c.bones[j]!.getWorldPosition(v);
        // three.js (x, y, z) is sim (x, -z, y)
        expect(v.x).toBeCloseTo(fk.pos[j * 3]!, 6);
        expect(-v.z).toBeCloseTo(fk.pos[j * 3 + 1]!, 6);
        expect(v.y).toBeCloseTo(fk.pos[j * 3 + 2]!, 6);
        // and the bone's world rotation is the joint's, seen through the same axis turn
        c.bones[j]!.getWorldQuaternion(q);
        const qs = new THREE.Quaternion(fk.rot[j * 4]!, fk.rot[j * 4 + 1]!, fk.rot[j * 4 + 2]!, fk.rot[j * 4 + 3]!);
        const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
        const expected = turn.multiply(qs);
        expect(Math.abs(q.dot(expected))).toBeGreaterThan(1 - 1e-9);
      }
    }
    c.dispose();
  });

  it('copies a pose without allocating: the same bone objects, nothing new per call', () => {
    const c = buildCharacter(BASE);
    const pose = restPose(c.skeleton);
    const before = c.bones.map((b) => b.quaternion);
    for (let i = 0; i < 100; i++) c.applyPose(pose);
    c.bones.forEach((b, i) => expect(b.quaternion).toBe(before[i]));
    c.dispose();
  });
});
