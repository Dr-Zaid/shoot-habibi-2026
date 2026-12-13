/**
 * The things on the pitch that have a size by the Laws of the Game: the lines, the goals and the ball. Built here, in metres, from
 * `SIM` (so the drawing and the simulation can never disagree), and checked by tests/render/sizes.test.ts. No canvas and no
 * browser: three.js geometry and plain numbers only, so a test can build them in Node.
 *
 * Axes of the markings are the simulation's: x along the pitch, y across it (up the screen), origin in the middle.
 */
import * as THREE from 'three';
import { GoalNet } from './stadium/net';
import { SIM } from '../sim/config';

// ------------------------------------------------------------------ the lines (Law 1)

/** Laws: lines are no more than 12 cm wide. */
export const LINE_WIDTH = 0.12;
/** Laws: the centre of the pitch and each penalty mark are a spot; 22 cm across (from the Law 1 text as remembered, not in docs/research.md). */
export const SPOT_RADIUS = 0.11;
export const CENTRE_CIRCLE_RADIUS = 9.15;
export const PENALTY_AREA_DEPTH = 16.5;
/** The penalty area is 40.32 m wide: the goal area's 18.32 m plus 16.5 m each side of it. */
export const PENALTY_AREA_WIDTH = 40.32;
export const GOAL_AREA_DEPTH = 5.5;
export const GOAL_AREA_WIDTH = 18.32;
export const PENALTY_SPOT_DISTANCE = 11;
export const PENALTY_ARC_RADIUS = 9.15;
export const CORNER_ARC_RADIUS = 1;

export interface MarkRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export interface MarkArc {
  cx: number;
  cy: number;
  r: number;
  /** Angles in the simulation's axes (counter-clockwise, y up), `from` to `to` going counter-clockwise. */
  from: number;
  to: number;
}
export interface MarkSpot {
  x: number;
  y: number;
  r: number;
}
export interface Markings {
  lineWidth: number;
  rects: MarkRect[];
  lines: MarkRect[];
  arcs: MarkArc[];
  spots: MarkSpot[];
}

/** Every line, arc and spot of the pitch, in metres. */
export function pitchMarkings(): Markings {
  const L = SIM.pitch.length;
  const W = SIM.pitch.width;
  const m: Markings = { lineWidth: LINE_WIDTH, rects: [], lines: [], arcs: [], spots: [] };
  m.rects.push({ x0: -L / 2, y0: -W / 2, x1: L / 2, y1: W / 2 }); // the touchlines and goal lines
  m.lines.push({ x0: 0, y0: -W / 2, x1: 0, y1: W / 2 }); // the halfway line
  m.arcs.push({ cx: 0, cy: 0, r: CENTRE_CIRCLE_RADIUS, from: 0, to: Math.PI * 2 });
  m.spots.push({ x: 0, y: 0, r: SPOT_RADIUS });
  for (const s of [-1, 1]) {
    const gx = s * (L / 2); // the goal line
    m.rects.push({ x0: Math.min(gx, gx - s * PENALTY_AREA_DEPTH), y0: -PENALTY_AREA_WIDTH / 2, x1: Math.max(gx, gx - s * PENALTY_AREA_DEPTH), y1: PENALTY_AREA_WIDTH / 2 });
    m.rects.push({ x0: Math.min(gx, gx - s * GOAL_AREA_DEPTH), y0: -GOAL_AREA_WIDTH / 2, x1: Math.max(gx, gx - s * GOAL_AREA_DEPTH), y1: GOAL_AREA_WIDTH / 2 });
    const spotX = gx - s * PENALTY_SPOT_DISTANCE;
    m.spots.push({ x: spotX, y: 0, r: SPOT_RADIUS });
    // the penalty arc: the part of the 9.15 m circle round the spot that lies outside the penalty area
    const a = Math.acos((PENALTY_AREA_DEPTH - PENALTY_SPOT_DISTANCE) / PENALTY_ARC_RADIUS);
    const centre = s === 1 ? Math.PI : 0; // pointing towards the middle of the pitch
    m.arcs.push({ cx: spotX, cy: 0, r: PENALTY_ARC_RADIUS, from: centre - a, to: centre + a });
    // the corner arcs: a quarter circle inside the pitch at each end of this goal line
    for (const t of [-1, 1]) {
      const inward = Math.atan2(-t, -s); // the direction from the corner into the pitch, along the diagonal
      m.arcs.push({ cx: gx, cy: t * (W / 2), r: CORNER_ARC_RADIUS, from: inward - Math.PI / 4, to: inward + Math.PI / 4 });
    }
  }
  return m;
}

// ------------------------------------------------------------------ the goal (Law 1)

/**
 * A goal frame at one end, in three.js axes (x along the pitch, y up, z across), with the group placed on the goal line. Law 1: 7.32 m
 * between the INSIDES of the posts and 2.44 m from the ground to the LOWER edge of the crossbar, posts and bar no wider than 12 cm
 * (`SIM.goal.post` is a radius). So each post's axis is a post radius outside `width / 2` and the bar's axis a radius above `height`.
 */
export function buildGoal(side: -1 | 1, net = new GoalNet(side)): THREE.Group {
  const g = new THREE.Group();
  const { width, height, depth, post } = SIM.goal;
  const white = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
  const axisZ = width / 2 + post;
  const topY = height + post;
  const postGeo = new THREE.CylinderGeometry(post, post, topY, 10);
  for (const z of [-axisZ, axisZ]) {
    const m = new THREE.Mesh(postGeo, white);
    m.position.set(0, topY / 2, z);
    m.name = 'post';
    g.add(m);
  }
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(post, post, axisZ * 2, 10), white);
  bar.rotation.x = Math.PI / 2;
  bar.position.set(0, topY, 0);
  bar.name = 'crossbar';
  g.add(bar);
  g.add(net.mesh);
  const frame = new THREE.MeshStandardMaterial({ color: 0x9cadbd, roughness: .36, metalness: .58 });
  for (const z of [-axisZ, axisZ]) {
    const brace = new THREE.Mesh(new THREE.CylinderGeometry(.025, .035, topY, 8), frame);
    brace.position.set(side * depth, topY / 2, z);
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(.026, .026, depth, 8), frame);
    rail.rotation.z = Math.PI / 2;
    rail.position.set(side * depth / 2, .025, z);
    g.add(brace, rail);
  }
  const tension = new THREE.Mesh(new THREE.CylinderGeometry(.018, .018, axisZ * 2, 8), white);
  tension.rotation.x = Math.PI / 2;
  tension.position.set(side * depth, height, 0);
  g.add(tension);
  g.position.set(side * (SIM.pitch.length / 2), 0, 0);
  return g;
}

// ------------------------------------------------------------------ the ball (Law 2)

/** The ball is drawn at its real size: a sphere of exactly `SIM.ball.radius` (22 cm across). Nothing scales it. */
export const BALL_DRAW_RADIUS = SIM.ball.radius;

/** The ball's shadow on the ground when the ball is on it: a little wider than the ball so it reads as a contact shadow, never more than 1.5 times. */
export const BALL_SHADOW_RADIUS = SIM.ball.radius * 1.35;

/** The twelve directions of an icosahedron's corners, where the dark patches of the ball sit. */
function patchCentres(): THREE.Vector3[] {
  const t = (1 + Math.sqrt(5)) / 2;
  const raw: [number, number, number][] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ];
  return raw.map(([x, y, z]) => new THREE.Vector3(x, y, z).normalize());
}

/**
 * The ball: white, with twelve dark patches so it can be seen turning and read against the grass at the wide camera, without making
 * it any bigger. A real ball, 22 cm: from the wide camera it is a few pixels, so the patches are the contrast, not the size.
 */
export function buildBall(): THREE.Mesh {
  const geo = new THREE.IcosahedronGeometry(BALL_DRAW_RADIUS, 3);
  const pos = geo.getAttribute('position');
  const colours = new Float32Array(pos.count * 3);
  const centres = patchCentres();
  const v = new THREE.Vector3();
  const cap = Math.cos(0.36); // each patch covers about 21 degrees round its corner
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    let dark = false;
    for (const c of centres) {
      if (v.dot(c) > cap) {
        dark = true;
        break;
      }
    }
    const k = dark ? 0.12 : 1;
    colours[i * 3] = k;
    colours[i * 3 + 1] = k;
    colours[i * 3 + 2] = k;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4 }));
  mesh.name = 'ball';
  return mesh;
}

const spinAxis = new THREE.Vector3();
const spinTurn = new THREE.Quaternion();

/**
 * Turns the drawn ball by the spin the simulation gives it, over `dt` seconds: rolling, skidding, curling and backspin all show. The
 * simulation's (x, y, z) is (x, z, -y) in the drawing.
 */
export function turnBall(mesh: THREE.Object3D, ball: { wx: number; wy: number; wz: number }, dt: number): void {
  const w = Math.hypot(ball.wx, ball.wy, ball.wz);
  if (w < 1e-6 || dt <= 0) return;
  spinAxis.set(ball.wx / w, ball.wz / w, -ball.wy / w);
  mesh.quaternion.premultiply(spinTurn.setFromAxisAngle(spinAxis, w * dt));
}
