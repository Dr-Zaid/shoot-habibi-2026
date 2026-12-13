import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { SIM } from '../../src/sim/config';
import { HEIGHT_RANGE, SKIN_TONES, buildCharacter, type CharacterLook } from '../../src/render/character';
import { BALL_DRAW_RADIUS, BALL_SHADOW_RADIUS, buildBall, buildGoal, pitchMarkings, turnBall } from '../../src/render/field';

/**
 * What is drawn must be the size it is in the Laws of the Game and in the simulation. Zaid asked whether the ball is big or the
 * players are small: the ball had been drawn 1.6 times its real size. These tests stop that drifting back. The pure parts of the
 * scene (src/render/field.ts) are built in Node; the stage only places them.
 */

const BASE: CharacterLook = {
  skin: SKIN_TONES.tan,
  hair: 'bald',
  hairColour: '#2b1b12',
  beard: 'none',
  build: 1,
  height: 1.8,
  kit: { shirt: '#d62839', shorts: '#ffffff', socks: '#d62839', boots: '#111111', number: '#ffffff' },
  number: 8,
};

describe('the ball is drawn at its real size (Law 2)', () => {
  it('has the simulation radius, so the drawn ball is the simulated ball', () => {
    const ball = buildBall();
    expect(BALL_DRAW_RADIUS).toBe(SIM.ball.radius);
    ball.geometry.computeBoundingSphere();
    expect(ball.geometry.boundingSphere!.radius).toBeCloseTo(SIM.ball.radius, 4);
    // and nothing scales it afterwards
    expect(ball.scale.toArray()).toEqual([1, 1, 1]);
    const box = new THREE.Box3().setFromObject(ball);
    const size = box.getSize(new THREE.Vector3());
    expect(size.x).toBeLessThanOrEqual(SIM.ball.radius * 2 + 1e-6);
    expect(size.x).toBeGreaterThan(SIM.ball.radius * 1.9);
  });

  it('is 22 cm across: a circumference of 68 to 70 cm, a mass of 410 to 450 g', () => {
    const circumference = 2 * Math.PI * SIM.ball.radius;
    expect(circumference).toBeGreaterThanOrEqual(0.68);
    expect(circumference).toBeLessThanOrEqual(0.7);
    expect(SIM.ball.radius * 2).toBeCloseTo(0.22, 5);
    expect(SIM.ball.mass).toBeGreaterThanOrEqual(0.41);
    expect(SIM.ball.mass).toBeLessThanOrEqual(0.45);
  });

  it('has a shadow no wider than one and a half balls (it may not be a bigger ball in disguise)', () => {
    expect(BALL_SHADOW_RADIUS).toBeGreaterThanOrEqual(SIM.ball.radius);
    expect(BALL_SHADOW_RADIUS).toBeLessThanOrEqual(SIM.ball.radius * 1.5);
  });
});

describe('the goal is drawn by Law 1', () => {
  const goal = buildGoal(1);
  const posts = goal.children.filter((c): c is THREE.Mesh => c.name === 'post');
  const bar = goal.children.find((c): c is THREE.Mesh => c.name === 'crossbar')!;

  it('stands on the goal line, 52.5 m from the middle', () => {
    expect(goal.position.x).toBeCloseTo(52.5, 6);
    expect(buildGoal(-1).position.x).toBeCloseTo(-52.5, 6);
  });

  it('is 7.32 m between the insides of the posts', () => {
    expect(posts).toHaveLength(2);
    const [a, b] = posts as [THREE.Mesh, THREE.Mesh];
    const axisGap = Math.abs(a.position.z - b.position.z);
    expect(axisGap - 2 * SIM.goal.post).toBeCloseTo(7.32, 6);
    expect(SIM.goal.width).toBe(7.32);
  });

  it('is 2.44 m from the ground to the lower edge of the crossbar', () => {
    expect(bar.position.y - SIM.goal.post).toBeCloseTo(2.44, 6);
    expect(SIM.goal.height).toBe(2.44);
    // the posts reach the bar's axis (the bar covers the corner), not further
    for (const p of posts) {
      const geo = p.geometry as THREE.CylinderGeometry;
      expect(p.position.y + geo.parameters.height / 2).toBeCloseTo(2.44 + SIM.goal.post, 6);
    }
  });

  it('has posts and a bar no wider than 12 cm', () => {
    for (const p of posts) expect((p.geometry as THREE.CylinderGeometry).parameters.radiusTop * 2).toBeLessThanOrEqual(0.12 + 1e-9);
    expect((bar.geometry as THREE.CylinderGeometry).parameters.radiusTop * 2).toBeLessThanOrEqual(0.12 + 1e-9);
  });
});

describe('the lines are by the Laws (Law 1)', () => {
  const m = pitchMarkings();
  const L = SIM.pitch.length;
  const W = SIM.pitch.width;
  const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 6);

  it('the pitch is 105 x 68 and the lines are at most 12 cm wide', () => {
    near(L, 105);
    near(W, 68);
    expect(m.lineWidth).toBeLessThanOrEqual(0.12);
    const outer = m.rects[0]!;
    near(outer.x1 - outer.x0, 105);
    near(outer.y1 - outer.y0, 68);
  });

  it('has a halfway line and a 9.15 m centre circle round a centre spot', () => {
    const half = m.lines[0]!;
    near(half.x0, 0);
    near(half.x1, 0);
    near(half.y1 - half.y0, 68);
    const circle = m.arcs.find((a) => a.cx === 0 && a.cy === 0)!;
    near(circle.r, 9.15);
    expect(m.spots.some((s) => s.x === 0 && s.y === 0)).toBe(true);
  });

  it('has a penalty area 16.5 m deep and 40.32 m wide, and a goal area 5.5 m deep and 18.32 m wide, at each end', () => {
    for (const s of [-1, 1]) {
      const depthOf = (r: { x0: number; x1: number }) => (s === 1 ? L / 2 - r.x0 : r.x1 + L / 2);
      const atEnd = m.rects.slice(1).filter((r) => (s === 1 ? r.x1 === L / 2 : r.x0 === -L / 2));
      expect(atEnd).toHaveLength(2);
      const pen = atEnd.find((r) => Math.abs(depthOf(r) - 16.5) < 1e-9)!;
      const goalArea = atEnd.find((r) => Math.abs(depthOf(r) - 5.5) < 1e-9)!;
      near(pen.y1 - pen.y0, 40.32);
      near(goalArea.y1 - goalArea.y0, 18.32);
    }
  });

  it('has a penalty spot 11 m from each goal line and a 9.15 m penalty arc round it, only outside the area', () => {
    for (const s of [-1, 1]) {
      const spot = m.spots.find((p) => p.x === s * (L / 2 - 11) && p.y === 0);
      expect(spot).toBeDefined();
      const arc = m.arcs.find((a) => a.cx === s * (L / 2 - 11) && a.r === 9.15)!;
      expect(arc).toBeDefined();
      // every point of the arc is at least 16.5 m from the goal line (on the pitch side of the area's edge)
      for (let i = 0; i <= 20; i++) {
        const t = arc.from + ((arc.to - arc.from) * i) / 20;
        const x = arc.cx + arc.r * Math.cos(t);
        expect(L / 2 - s * x).toBeGreaterThanOrEqual(16.5 - 1e-9);
      }
      // and it ends on the area's edge line
      near(L / 2 - s * (arc.cx + arc.r * Math.cos(arc.to)), 16.5);
      near(L / 2 - s * (arc.cx + arc.r * Math.cos(arc.from)), 16.5);
    }
  });

  it('has a spot no wider than 22 cm and four corner arcs of 1 m radius, each a quarter circle inside the pitch', () => {
    for (const sp of m.spots) expect(sp.r * 2).toBeLessThanOrEqual(0.22 + 1e-9);
    const corners = m.arcs.filter((a) => a.r === 1);
    expect(corners).toHaveLength(4);
    for (const c of corners) {
      expect(Math.abs(c.cx)).toBeCloseTo(L / 2, 9);
      expect(Math.abs(c.cy)).toBeCloseTo(W / 2, 9);
      near(c.to - c.from, Math.PI / 2);
      const mid = (c.from + c.to) / 2;
      // the middle of the arc points into the pitch
      expect(Math.sign(Math.cos(mid))).toBe(-Math.sign(c.cx));
      expect(Math.sign(Math.sin(mid))).toBe(-Math.sign(c.cy));
    }
  });
});

describe('the players are 1.65 to 1.95 m tall and the ball is a real ball next to them', () => {
  it('stand as tall as their height (hair adds up to 3 percent), on the ground', () => {
    for (const height of [HEIGHT_RANGE[0], 1.8, HEIGHT_RANGE[1]]) {
      const c = buildCharacter({ ...BASE, height });
      const p = c.mesh.geometry.getAttribute('position');
      let top = 0;
      for (let i = 0; i < p.count; i++) top = Math.max(top, p.getZ(i));
      expect(top).toBeGreaterThanOrEqual(height * 0.99);
      expect(top).toBeLessThanOrEqual(height * 1.03);
      c.dispose();
    }
  });

  it('the ball is 11 to 13 percent of a 1.80 m player, as in life (22 cm of 180)', () => {
    const share = (SIM.ball.radius * 2) / 1.8;
    expect(share).toBeGreaterThan(0.11);
    expect(share).toBeLessThan(0.13);
  });
});

describe('the drawn ball turns by its spin', () => {
  const r = SIM.ball.radius;
  /** Where the point that was on top of the ball is after a short turn. */
  const top = (spin: { wx: number; wy: number; wz: number }) => {
    const o = new THREE.Object3D();
    turnBall(o, spin, 0.01);
    return new THREE.Vector3(0, r, 0).applyQuaternion(o.quaternion);
  };
  it('a ball rolling along the pitch (+x) turns its top that way, one rolling across it (+y, away from the camera: -z in the drawing) that way; backspin the other way', () => {
    expect(top({ wx: 0, wy: 5 / r, wz: 0 }).x).toBeCloseTo(0.05, 2); // 5 m/s for a hundredth of a second
    expect(top({ wx: -5 / r, wy: 0, wz: 0 }).z).toBeCloseTo(-0.05, 2);
    expect(top({ wx: 0, wy: -5 / r, wz: 0 }).x).toBeLessThan(0);
  });
  it('sidespin turns it about the upright: the top stays, and seen from above it turns anticlockwise for a ball that curls left', () => {
    const o = new THREE.Object3D();
    turnBall(o, { wx: 0, wy: 0, wz: 20 }, 0.01);
    const front = new THREE.Vector3(1, 0, 0).applyQuaternion(o.quaternion); // towards +x becomes a little towards +y (-z in the drawing)
    expect(front.z).toBeLessThan(-0.1);
    expect(top({ wx: 0, wy: 0, wz: 20 }).y).toBeCloseTo(r, 6);
  });
  it('no spin, no turn', () => {
    const o = new THREE.Object3D();
    turnBall(o, { wx: 0, wy: 0, wz: 0 }, 1);
    expect(o.quaternion.w).toBe(1);
  });
});
