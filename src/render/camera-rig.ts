/**
 * The match camera's angles: our own set, designed for this game from how a match is filmed for television (PRD section 7, "Camera").
 * No other game's camera presets are used or imitated.
 *
 * Every angle is a rig: where the camera stands and where it looks, both as an offset from the point it follows (the anchor, on the grass),
 * per unit of zoom. Zoom 1 is the angle's normal distance; the Near / Normal / Far setting multiplies it, and the fitting pulls back from
 * there when the ball or a controlled player would leave the picture. Because the stand and the look point both scale with the zoom, the
 * camera's direction never changes with it, which is what lets `fitZoom` find the distance in one pass.
 *
 * Scene axes (three.js): x along the pitch, y up, z towards the near touchline (simulation y is -z). Pure: no page, so vitest runs it.
 */
import * as THREE from 'three';

import { CAMERA_ANGLES, nextAngle, type CameraAngle } from './camera-angles';

export { CAMERA_ANGLES, nextAngle, type CameraAngle };

export interface Rig {
  /** Height of the camera over the anchor at zoom 1 (m). */
  up: number;
  /** How far behind the anchor it stands at zoom 1 (m): towards the near touchline, or for 'end' back along the pitch. */
  back: number;
  /** How far beyond the anchor it looks at zoom 1 (m), the same way. */
  look: number;
  /** Vertical lens at 16:9 (degrees; narrower screens widen it, `lensFov`). */
  fov: number;
  /** Share of the ball's place across the pitch the anchor follows (the rest is left to the fitting). */
  across: number;
  /** Share of the look-ahead in the attacking direction the anchor takes (the camera behind play already looks down the pitch). */
  lead: number;
  /** How far from halfway the anchor may go along the pitch (m), so the picture does not run on past the goal line into the stand. */
  reach: number;
  /** True: the camera stands behind play and looks down the length of the pitch. */
  along: boolean;
}

/**
 * The five angles. 'tv' is the broadcast main camera on its platform at halfway: the one Zaid approved (commit 460a852, 22 m up and 36 m back
 * at 0.78 of the practice distance), set a little further out, at 0.84, so that the median number of players on screen in open play sits
 * inside the PRD's 8 to 14 (measured by tests/e2e/camera.mjs; at 0.78 it was 7 to 10 over five matches). The others are measured from it.
 */
export const RIGS: Readonly<Record<CameraAngle, Rig>> = {
  tv: { up: 22 * 0.84, back: 36 * 0.84, look: 5 * 0.84, fov: 35, across: 0.8, lead: 1, reach: 40.5, along: false },
  // nearer and a little lower: fewer players, more of the people
  close: { up: 9.5, back: 20, look: 3, fov: 35, across: 0.9, lead: 1, reach: 40.5, along: false },
  // higher and further back: the shape of both teams
  wide: { up: 27, back: 41, look: 5, fov: 35, across: 0.6, lead: 1, reach: 36, along: false },
  // steep, from high over the near touchline, looking a little to the near side of the middle: both touchlines in the picture, tactical
  high: { up: 99, back: 42, look: -4, fov: 35, across: 0, lead: 1, reach: 20, along: false },
  // behind play, looking down the length towards the goal the home team attacks; the ball in the lower part of the picture. It rises as it
  // pulls back about as steeply as the stands do, so it stays over the seats behind a goal
  end: { up: 12, back: 20, look: 12, fov: 38, across: 0.85, lead: 0.3, reach: 40.5, along: true },
};

/** Where the camera stands and looks, per unit of zoom, from the anchor (scene axes); and its lens. */
export interface Pose {
  eye: THREE.Vector3;
  aim: THREE.Vector3;
  fov: number;
}

/** The pose offsets of a rig. `dir`: the way the home team attacks (+1 towards +x), for the camera behind play. */
export function poseOf(rig: Rig, dir: 1 | -1, out: Pose = { eye: new THREE.Vector3(), aim: new THREE.Vector3(), fov: 35 }): Pose {
  if (rig.along) {
    out.eye.set(-rig.back * dir, rig.up, 0);
    out.aim.set(rig.look * dir, 0, 0);
  } else {
    out.eye.set(0, rig.up, rig.back);
    out.aim.set(0, 0, -rig.look);
  }
  out.fov = rig.fov;
  return out;
}

/** A pose part of the way from one to another (`t` 0..1), for the half-second move between angles. */
export function blendPose(a: Pose, b: Pose, t: number, out: Pose): Pose {
  out.eye.lerpVectors(a.eye, b.eye, t);
  out.aim.lerpVectors(a.aim, b.aim, t);
  out.fov = a.fov + (b.fov - a.fov) * t;
  return out;
}

/** Puts the camera at the anchor (`tx`, `tz`) at this zoom. The lens (`fov`) is the caller's: it depends on the screen's shape. */
export function place(camera: THREE.PerspectiveCamera, pose: Pose, tx: number, tz: number, zoom: number): void {
  camera.position.set(tx + pose.eye.x * zoom, pose.eye.y * zoom, tz + pose.eye.z * zoom);
  camera.lookAt(tx + pose.aim.x * zoom, pose.aim.y * zoom, tz + pose.aim.z * zoom);
  camera.updateMatrixWorld();
}

const v = new THREE.Vector3();
const g = new THREE.Vector3();
const inverse = new THREE.Matrix4();

/**
 * The smallest zoom, from `low` up, at which every point is inside the frame (`margin`, a share of the screen, in from each edge), or `limit`
 * when nothing fits. One pass, no search: the camera's direction does not change with the zoom, so in its own space each screen edge is a
 * plane and moving back along the pose's offset changes each point's place on screen linearly.
 */
export function fitZoom(camera: THREE.PerspectiveCamera, pose: Pose, points: readonly THREE.Vector3[], margin: number, tx: number, tz: number, low: number, limit: number): number {
  place(camera, pose, tx, tz, low);
  const lens = camera.projectionMatrix.elements;
  const h = (1 - 2 * margin) / lens[5]!;
  const w = (1 - 2 * margin) / lens[0]!;
  // one unit of zoom moves the camera by `eye` (world); in the camera's own axes that is `g`
  inverse.copy(camera.matrixWorldInverse).setPosition(0, 0, 0);
  g.copy(pose.eye).applyMatrix4(inverse);
  let extra = 0;
  // each edge: a point at v moves to v - d * g; inside when |x'| <= w * -z' and |y'| <= h * -z'
  const need = (num: number, den: number): void => {
    if (num <= 0) return;
    extra = Math.max(extra, den > 1e-9 ? num / den : Infinity);
  };
  for (const p of points) {
    v.copy(p).applyMatrix4(camera.matrixWorldInverse);
    need(v.x + w * v.z, w * g.z + g.x);
    need(-v.x + w * v.z, w * g.z - g.x);
    need(v.y + h * v.z, h * g.z + g.y);
    need(-v.y + h * v.z, h * g.z - g.y);
  }
  return Math.min(limit, low + extra * 1.000001);
}

/** True when every point is inside the screen, `margin` (a share of the screen) in from each edge. */
export function allInside(camera: THREE.Camera, points: readonly THREE.Vector3[], margin: number): boolean {
  const lim = 1 - 2 * margin;
  for (const p of points) {
    v.copy(p).project(camera);
    if (v.z > 1 || Math.abs(v.x) > lim || Math.abs(v.y) > lim) return false;
  }
  return true;
}
