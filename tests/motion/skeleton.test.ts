import { describe, expect, it } from 'vitest';
import {
  DEG,
  J,
  JOINT_COUNT,
  PARENT,
  forwardKinematics,
  makeFkOutput,
  makePose,
  makeSkeleton,
  quatFromAxisAngle,
  quatNormalize,
  restPose,
} from '../../src/motion';

/** A small deterministic random source, so a failure can be repeated. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function randomQuat(r: () => number, out: Float64Array, o: number): void {
  out[o] = r() * 2 - 1;
  out[o + 1] = r() * 2 - 1;
  out[o + 2] = r() * 2 - 1;
  out[o + 3] = r() * 2 - 1;
  quatNormalize(out, o);
}

function dist(pos: Float64Array, a: number, b: number): number {
  return Math.hypot(pos[a * 3]! - pos[b * 3]!, pos[a * 3 + 1]! - pos[b * 3 + 1]!, pos[a * 3 + 2]! - pos[b * 3 + 2]!);
}

describe('skeleton and forward kinematics', () => {
  it('bone lengths hold under random rotations', () => {
    const skel = makeSkeleton(1.83, 1.1);
    const rest = makeFkOutput(skel.count);
    forwardKinematics(skel, restPose(skel), rest);
    const restLen = PARENT.map((p, j) => (p < 0 ? 0 : dist(rest.pos, j, p)));

    const r = rng(7);
    const pose = makePose(skel.count);
    const out = makeFkOutput(skel.count);
    for (let trial = 0; trial < 200; trial++) {
      pose.rootPos[0] = r() * 100 - 50;
      pose.rootPos[1] = r() * 60 - 30;
      pose.rootPos[2] = r() * 2;
      randomQuat(r, pose.rootRot, 0);
      for (let j = 1; j < skel.count; j++) randomQuat(r, pose.local, j * 4);
      forwardKinematics(skel, pose, out);
      for (let j = 1; j < JOINT_COUNT; j++) {
        expect(dist(out.pos, j, PARENT[j]!)).toBeCloseTo(restLen[j]!, 9);
      }
    }
  });

  it('puts the head above the pelvis and the feet near z = 0 in the rest pose', () => {
    const skel = makeSkeleton(1.8);
    const out = makeFkOutput(skel.count);
    forwardKinematics(skel, restPose(skel), out);
    const z = (j: number) => out.pos[j * 3 + 2]!;
    expect(z(J.head)).toBeGreaterThan(z(J.pelvis));
    expect(z(J.head)).toBeGreaterThan(z(J.chest));
    expect(z(J.head)).toBeGreaterThan(1.5);
    expect(z(J.head)).toBeLessThan(1.8);
    for (const j of [J.toeL, J.toeR]) expect(Math.abs(z(j))).toBeLessThan(1e-9);
    for (const j of [J.ankleL, J.ankleR]) expect(z(j)).toBeLessThan(0.1);
    // left is on +y, right on -y, and the toes point forward (+x)
    expect(out.pos[J.hipL * 3 + 1]!).toBeGreaterThan(0);
    expect(out.pos[J.hipR * 3 + 1]!).toBeLessThan(0);
    expect(out.pos[J.toeL * 3]!).toBeGreaterThan(out.pos[J.ankleL * 3]!);
  });

  it('a knee bent 90 degrees puts the ankle straight behind the knee', () => {
    const skel = makeSkeleton(1.8);
    const pose = restPose(skel);
    quatFromAxisAngle(pose.local, J.kneeL * 4, 0, 1, 0, 90 * DEG);
    const out = makeFkOutput(skel.count);
    forwardKinematics(skel, pose, out);
    const shank = 0.246 * 1.8;
    const k = J.kneeL * 3;
    const a = J.ankleL * 3;
    expect(out.pos[a]! - out.pos[k]!).toBeCloseTo(-shank, 9); // heel goes back
    expect(out.pos[a + 1]! - out.pos[k + 1]!).toBeCloseTo(0, 9);
    expect(out.pos[a + 2]! - out.pos[k + 2]!).toBeCloseTo(0, 9); // level with the knee
    // the right leg is untouched
    expect(out.pos[J.ankleR * 3]! - out.pos[J.kneeR * 3]!).toBeCloseTo(0, 9);
  });

  it('turning the root by 90 degrees about z turns the body to face +y and carries the pelvis position', () => {
    const skel = makeSkeleton(1.8);
    const pose = restPose(skel);
    pose.rootPos[0] = 10;
    pose.rootPos[1] = -4;
    quatFromAxisAngle(pose.rootRot, 0, 0, 0, 1, 90 * DEG);
    const out = makeFkOutput(skel.count);
    forwardKinematics(skel, pose, out);
    const dx = out.pos[J.toeL * 3]! - out.pos[J.ankleL * 3]!;
    const dy = out.pos[J.toeL * 3 + 1]! - out.pos[J.ankleL * 3 + 1]!;
    expect(dx).toBeCloseTo(0, 9);
    expect(dy).toBeGreaterThan(0.1);
    expect(out.pos[0]).toBeCloseTo(10, 12);
    expect(out.pos[1]).toBeCloseTo(-4, 12);
  });

  it('height scales positions', () => {
    const a = makeSkeleton(1.6);
    const b = makeSkeleton(2.0);
    const oa = makeFkOutput(a.count);
    const ob = makeFkOutput(b.count);
    const pa = restPose(a);
    const pb = restPose(b);
    quatFromAxisAngle(pa.local, J.kneeR * 4, 0, 1, 0, 40 * DEG);
    quatFromAxisAngle(pb.local, J.kneeR * 4, 0, 1, 0, 40 * DEG);
    forwardKinematics(a, pa, oa);
    forwardKinematics(b, pb, ob);
    const k = 2.0 / 1.6;
    for (let i = 0; i < oa.pos.length; i++) expect(ob.pos[i]!).toBeCloseTo(oa.pos[i]! * k, 9);
  });

  it('build widens the hips and shoulders but not the bone lengths', () => {
    const slim = makeSkeleton(1.8, 0.9);
    const broad = makeSkeleton(1.8, 1.2);
    const os = makeFkOutput(slim.count);
    const ob = makeFkOutput(broad.count);
    forwardKinematics(slim, restPose(slim), os);
    forwardKinematics(broad, restPose(broad), ob);
    expect(ob.pos[J.hipL * 3 + 1]!).toBeGreaterThan(os.pos[J.hipL * 3 + 1]!);
    expect(dist(ob.pos, J.kneeL, J.hipL)).toBeCloseTo(dist(os.pos, J.kneeL, J.hipL), 12);
    expect(ob.pos[J.head * 3 + 2]!).toBeCloseTo(os.pos[J.head * 3 + 2]!, 12);
  });
});
