import { flagWeight } from './actions';
/**
 * The movement review page: one player on an empty pitch, drawn from the solver's own output.
 * Step 1 drew a stick figure (lines and joint dots); step 7 draws the body (src/render/character.ts). The button
 * "Body / Stick" switches between them. The light is close to a night match: a high floodlight with soft shadows and a
 * soft fill (no stadium).
 *
 * Hooks for the headless sheet tool (tools/motion-sheets.mjs):
 *   window.__review.set({ action, speed, frame, camera, mode })   draws exactly that step, resolves when drawn
 *   window.__review.sheet({ action, speed, camera, frames, cols, mode, cellW, cellH })   draws a grid of frames, shows it full page
 *   window.__review.strideFrames({ action, speed, count })   frames spread over one settled stride (gait actions)
 *   window.__review.actionFrames({ action, count })   frames spread over the whole of a transition (start, stop, ...)
 * Cameras: 'side' (pure side view, from his right), 'side34' (three-quarter from the front right, so both legs show),
 * 'match' (the game's own camera), 'close' (front three-quarter, the body filling the frame; the turnaround orbits it
 * one degree a frame; the lineup shows six looks: frame 0 front, 1 back, 2 to 7 a portrait of each), and 'faceFront',
 * 'face34' and 'faceSide' (close-ups of the head, with a portrait light).
 * Bodies: 'both' (the realistic player and the first one side by side, the same pose at the same moment), 'human', 'old'.
 * The address can say what to open: ?bodies=human&camera=face34&action=jog&speed=4.5&frame=10 (frame also pauses it).
 */
import * as THREE from 'three';
import { SIM } from '../sim/config';
import { forwardKinematics, makeFkOutput, makePose, restPose, rotateVec, PARENT, SIDE, JOINT_COUNT, J } from '../motion';
import { buildCharacter, type Character } from '../render/character';
import { ACTIONS, ACTION_NAMES } from './actions';
import { loadCast, peopleOf, Squad } from '../render/human';
import type { MatchLook } from '../render/kits';
import { TEAMS } from '../data/teams';
import { LINEUP_LOOKS, MAIN_LOOK } from './looks';

type CameraName = 'side' | 'side34' | 'match' | 'close' | 'faceFront' | 'face34' | 'faceSide';
const CAMERAS: CameraName[] = ['side', 'side34', 'match', 'close', 'faceFront', 'face34', 'faceSide'];
/** Where each face camera stands, in degrees round from straight in front of him (towards his right). */
const FACE_TURN: Partial<Record<CameraName, number>> = { faceFront: 0, face34: 38, faceSide: 90 };
/** Actions drawn with the close camera only (picking one switches to it). */
const CLOSE_ONLY = ['turnaround', 'lineup'];
type Mode = 'body' | 'stick';
type Bodies = 'both' | 'human' | 'old';
const BODIES: Bodies[] = ['both', 'human', 'old'];
const BODIES_LABEL: Record<Bodies, string> = { both: 'Show: new and old', human: 'Show: new only', old: 'Show: old only' };

interface State {
  action: string;
  speed: number;
  frame: number;
  camera: CameraName;
  mode: Mode;
  bodies: Bodies;
}

interface SheetOptions {
  action?: string;
  speed?: number;
  camera?: CameraName;
  frames: number[];
  cols?: number;
  mode?: Mode;
  bodies?: Bodies;
  cellW?: number;
  cellH?: number;
}

interface ReviewApi {
  set(s: Partial<State>): Promise<void>;
  sheet(o: SheetOptions): Promise<{ width: number; height: number }>;
  sheetDataUrl(): string;
  strideFrames(o: { action?: string; speed?: number; count: number }): number[];
  actionFrames(o: { action?: string; count: number }): number[];
  hideSheet(): void;
  state(): State;
  /** Resolves when the realistic player has loaded (or could not be). */
  ready: Promise<void>;
  /** What the realistic player costs, for the report. */
  cost(): { triangles: number; drawCalls: number; poseMs: number } | null;
}

declare global {
  interface Window {
    __review?: ReviewApi;
  }
}

// The game's own camera (src/render/stage.ts): 22 m high, 36 m back, 35 degree vertical field of view.
const CAM_H = 22;
const CAM_D = 36;
const GAME_FOV = 35;
/** The side camera: the player fills about this share of the picture height. */
const SIDE_FILL = 0.7;
/** The three-quarter camera turns this far from the pure side view towards his front, and looks slightly down. */
const SIDE34_TURN = 35;
const SIDE34_EYE = 1.3;

const PLAYER_HEIGHT = MAIN_LOOK.height;
/** Where the player stands on the pitch: clear of the halfway line, the centre circle and the boxes. */
const START_X = -22;
const PX_PER_M = 16;
const MARGIN = 6;

// the body is built first: its skeleton (1.80 m, build 1) is the one every action poses
const body: Character = buildCharacter(MAIN_LOOK);
const skel = body.skeleton;
const pose = makePose(skel.count);
const fk = makeFkOutput(skel.count);

const canvas = document.getElementById('scene') as HTMLCanvasElement;
const sheetCanvas = document.getElementById('sheet') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setClearColor(0x080b10);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
// the realistic player is drawn through a film curve, as the game's own picture is; everything else here stays as it was
// (see `plainPicture`), so the first body looks exactly as it always has on this page
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1;

const scene = new THREE.Scene();
// Night match light: a key floodlight from high up (one of the four towers), a weaker one from the opposite tower,
// a back light for the silhouette, and a soft sky/grass fill. The key light follows the player so its shadow stays sharp.
scene.add(new THREE.HemisphereLight(0xb8c8e8, 0x2c4a30, 0.9));
const key = new THREE.DirectionalLight(0xfff3e2, 2.4);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.radius = 3;
key.shadow.bias = -0.0004;
key.shadow.normalBias = 0.015;
const KEY_DIR = new THREE.Vector3(0.55, 1.25, 0.6).normalize();
scene.add(key, key.target);
const fill = new THREE.DirectionalLight(0xdfe7ff, 0.75);
const FILL_DIR = new THREE.Vector3(-0.6, 1.0, -0.5).normalize();
scene.add(fill, fill.target);
const rim = new THREE.DirectionalLight(0xe8f0ff, 0.6);
const RIM_DIR = new THREE.Vector3(-0.2, 0.9, -1.0).normalize();
scene.add(rim, rim.target);

const NIGHT = [key, fill, rim].map((l) => ({ intensity: l.intensity, colour: l.color.getHex() }));
const headFront = new Float64Array(3);
const headAt = new THREE.Vector3();
/** Where the head is, and which way it faces on the ground (an angle about the vertical). */
function headPlace(): number {
  rotateVec(headFront, 0, fk.rot, J.head * 4, 1, 0, 0);
  headAt.set(fk.pos[J.head * 3]!, fk.pos[J.head * 3 + 2]!, -fk.pos[J.head * 3 + 1]!).add(humanAt);
  return Math.atan2(headFront[1]!, headFront[0]!);
}
/** The light for a close-up: a soft main lamp high to one side, a weak one opposite, and one behind for the edge of the hair. */
function portraitLight(): void {
  const yaw = headPlace();
  const set = (l: THREE.DirectionalLight, deg: number, up: number, power: number, colour: number) => {
    const t = yaw + (deg * Math.PI) / 180;
    l.target.position.copy(headAt);
    l.position.set(headAt.x + Math.cos(t) * 6, headAt.y + up, headAt.z - Math.sin(t) * 6);
    l.intensity = power;
    l.color.setHex(colour);
  };
  set(key, -42, 4.2, 2.5, 0xfff0e0);
  set(fill, 55, 1.5, 0.55, 0xdce8ff);
  set(rim, 150, 4, 1.3, 0xeaf1ff);
  const cam = key.shadow.camera;
  cam.left = cam.bottom = -0.5;
  cam.right = cam.top = 0.5;
  cam.near = 3;
  cam.far = 12;
  cam.updateProjectionMatrix();
  key.shadow.normalBias = 0.004;
}

/** Aim the lights at a point (three.js axes); `half` is half the width the key light's shadow must cover. */
function aimLights(x: number, z: number, half: number): void {
  key.position.set(x + KEY_DIR.x * 30, KEY_DIR.y * 30, z + KEY_DIR.z * 30);
  [key, fill, rim].forEach((l, i) => {
    l.intensity = NIGHT[i]!.intensity;
    l.color.setHex(NIGHT[i]!.colour);
  });
  key.shadow.normalBias = 0.015;
  key.target.position.set(x, 0.9, z);
  const cam = key.shadow.camera;
  cam.left = -half;
  cam.right = half;
  cam.top = half;
  cam.bottom = -half;
  cam.near = 10;
  cam.far = 50;
  cam.updateProjectionMatrix();
  fill.position.set(x + FILL_DIR.x * 30, FILL_DIR.y * 30, z + FILL_DIR.z * 30);
  fill.target.position.set(x, 0.9, z);
  rim.position.set(x + RIM_DIR.x * 30, RIM_DIR.y * 30, z + RIM_DIR.z * 30);
  rim.target.position.set(x, 0.9, z);
}

// ---- pitch: stripes and the main lines, drawn the way the game's pitch is (simple version)
function pitchTexture(): THREE.CanvasTexture {
  const L = SIM.pitch.length;
  const W = SIM.pitch.width;
  const cw = Math.round((L + MARGIN * 2) * PX_PER_M);
  const ch = Math.round((W + MARGIN * 2) * PX_PER_M);
  const c = document.createElement('canvas');
  c.width = cw;
  c.height = ch;
  const g = c.getContext('2d');
  if (!g) throw new Error('2d canvas not available');
  const stripes = 14;
  for (let i = 0; i < stripes; i++) {
    g.fillStyle = i % 2 === 0 ? '#2f7a3a' : '#35863f';
    g.fillRect(i * (cw / stripes), 0, cw / stripes + 1, ch);
  }
  const X = (m: number) => (m + L / 2 + MARGIN) * PX_PER_M;
  const Y = (m: number) => (W / 2 - m + MARGIN) * PX_PER_M;
  g.strokeStyle = 'rgba(255,255,255,0.92)';
  g.lineWidth = Math.max(2, 0.12 * PX_PER_M);
  g.strokeRect(X(-L / 2), Y(W / 2), L * PX_PER_M, W * PX_PER_M);
  g.beginPath();
  g.moveTo(X(0), Y(-W / 2));
  g.lineTo(X(0), Y(W / 2));
  g.stroke();
  g.beginPath();
  g.arc(X(0), Y(0), 9.15 * PX_PER_M, 0, Math.PI * 2);
  g.stroke();
  for (const s of [-1, 1]) {
    const x = (s * L) / 2;
    const x1 = x - s * 16.5;
    g.strokeRect(X(Math.min(x, x1)), Y(20.16), Math.abs(x - x1) * PX_PER_M, 40.32 * PX_PER_M);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}
const surround = new THREE.Mesh(new THREE.PlaneGeometry(400, 300), new THREE.MeshBasicMaterial({ color: 0x0c1118 }));
surround.rotation.x = -Math.PI / 2;
surround.position.y = -0.05;
scene.add(surround);
const pitch = new THREE.Mesh(
  // subdivided: one huge triangle pair is sometimes dropped by the headless renderer when it crosses the camera's plane
  new THREE.PlaneGeometry(SIM.pitch.length + MARGIN * 2, SIM.pitch.width + MARGIN * 2, 24, 16),
  new THREE.MeshBasicMaterial({ map: pitchTexture() }),
);
pitch.rotation.x = -Math.PI / 2;
scene.add(pitch);
// the pitch takes no light (MeshBasicMaterial), so shadows fall on a clear plane just above it
const shadowCatcher = new THREE.Mesh(new THREE.PlaneGeometry(400, 300), new THREE.ShadowMaterial({ opacity: 0.5 }));
shadowCatcher.rotation.x = -Math.PI / 2;
shadowCatcher.position.y = 0.003;
shadowCatcher.receiveShadow = true;
scene.add(shadowCatcher);

// ---- the body, and six looks for the lineup (built when first asked for)
scene.add(body.root);
const lineupPose = makePose(skel.count);
let lineup: Character[] | null = null;
const LINEUP_GAP = 0.95;
function lineupChars(): Character[] {
  if (!lineup) {
    lineup = LINEUP_LOOKS.map((l) => buildCharacter(l));
    for (const c of lineup) {
      scene.add(c.root);
      plainPicture(c.root);
    }
  }
  return lineup;
}

/** Leave an object out of the film curve. */
function plainPicture(o: THREE.Object3D): void {
  o.traverse((c) => {
    if (!(c instanceof THREE.Mesh)) return;
    for (const m of Array.isArray(c.material) ? c.material : [c.material]) (m as THREE.Material).toneMapped = false;
  });
}

// ---- the realistic player, loaded while the page already runs
// ?team=brazil&player=3 says who (the team's file, from 0); the "Next player" button walks through everybody. ?version=0..3 holds a
// distance version (0, the close one, unless said)
let human: Character | null = null;
let squad: Squad | null = null;
const asked = new URLSearchParams(location.search);
const everybody = TEAMS.flatMap((t) => t.players.map((p, i) => ({ team: t, slot: i, name: `${p.name}, ${t.name}` })));
let shown = Math.max(0, everybody.findIndex((p) => p.team.id === (asked.get('team') ?? 'brazil') && p.slot === Number(asked.get('player') ?? 3)));
let cast: Awaited<ReturnType<typeof loadCast>> | null = null;
/** Stand somebody on the page: his own head, hair and skin, in this page's kit and at its height, so every movement fits him. */
function showPlayer(i: number): void {
  if (!cast) return;
  shown = ((i % everybody.length) + everybody.length) % everybody.length;
  const who = everybody[shown]!;
  const person = peopleOf(who.team)[who.slot]!;
  squad?.dispose();
  const look: MatchLook = { ...MAIN_LOOK, person, number: who.team.players[who.slot]!.number, name: who.team.players[who.slot]!.name };
  squad = new Squad(cast, [look], [person]);
  squad.hold = Number(asked.get('version') ?? 0);
  human = squad.men[0]!;
  scene.add(squad.group, human.root);
  renderMain();
}
scene.onBeforeRender = (_r, _s, cam) => squad?.update(cam as THREE.PerspectiveCamera, renderer.domElement.height);
const ready: Promise<void> = loadCast(renderer)
  .then((c) => {
    cast = c;
    showPlayer(shown);
  })
  .catch((e: unknown) => console.error('the realistic players did not load', e));
/** Half the gap between the two bodies when both are shown. */
const PAIR_HALF = 0.58;
/** Where each body stands beside the middle (three.js x and z); both turn with the camera so they are always side by side. */
const humanAt = new THREE.Vector3();
const oldAt = new THREE.Vector3();
const isFace = (c: CameraName) => FACE_TURN[c] !== undefined;
const showsBoth = () => state.bodies === 'both' && state.mode === 'body' && !isFace(state.camera) && !!human && state.action !== 'lineup';

/** Put the two bodies on the camera's left and right. */
function placePair(): void {
  humanAt.set(0, 0, 0);
  oldAt.set(0, 0, 0);
  if (!showsBoth()) return;
  // the camera's right, seen from above
  if (state.camera === 'close') {
    const t = ((state.action === 'turnaround' ? state.frame : -35) * Math.PI) / 180;
    oldAt.set(-Math.sin(t), 0, -Math.cos(t)).multiplyScalar(PAIR_HALF);
  } else {
    // the side and match cameras look along -z: right is +x
    const t = state.camera === 'side34' ? (SIDE34_TURN * Math.PI) / 180 : 0;
    oldAt.set(Math.cos(t), 0, -Math.sin(t)).multiplyScalar(PAIR_HALF);
  }
  humanAt.copy(oldAt).negate();
}

// ---- stick figure: a thin cylinder per bone and a small sphere per joint
const BONE_R = 0.012 * PLAYER_HEIGHT;
const JOINT_R = 0.028 * PLAYER_HEIGHT;
const HEAD_R = 0.075 * PLAYER_HEIGHT;
const COLOUR_LEFT = 0x4aa3ff;
const COLOUR_RIGHT = 0xff6b5e;
const COLOUR_CENTRE = 0xf2f2f2;
const sideColour = (j: number) => (SIDE[j] === 1 ? COLOUR_LEFT : SIDE[j] === -1 ? COLOUR_RIGHT : COLOUR_CENTRE);

const figure = new THREE.Group();
scene.add(figure);
const boneGeo = new THREE.CylinderGeometry(BONE_R, BONE_R, 1, 8);
const jointGeo = new THREE.SphereGeometry(1, 14, 10);
const bones: THREE.Mesh[] = [];
const joints: THREE.Mesh[] = [];
for (let j = 0; j < JOINT_COUNT; j++) {
  const mat = new THREE.MeshStandardMaterial({ color: sideColour(j), roughness: 0.5 });
  const s = new THREE.Mesh(jointGeo, mat);
  const r = j === J.head ? HEAD_R : JOINT_R;
  s.scale.set(r, r, r);
  figure.add(s);
  joints.push(s);
  if (PARENT[j]! >= 0) {
    // the shoulder and hip girdles (chest to shoulder, pelvis to hip) are part of the trunk: drawn in the trunk's
    // colour, so a limb reads from its shoulder or hip ball down (a coloured girdle looks like an arm held out)
    const girdle = j === J.shoulderL || j === J.shoulderR || j === J.hipL || j === J.hipR;
    const b = new THREE.Mesh(boneGeo, girdle ? new THREE.MeshStandardMaterial({ color: COLOUR_CENTRE, roughness: 0.5 }) : mat);
    figure.add(b);
    bones[j] = b;
  }
}
// a small dot on the face, so the way the head is turned reads in the frames
const nose = new THREE.Mesh(jointGeo, new THREE.MeshStandardMaterial({ color: 0xffd54a, roughness: 0.5 }));
nose.scale.setScalar(JOINT_R * 0.8);
figure.add(nose);
const noseV = new Float64Array(3);

// a ring on the grass under each planted foot (left blue, right red), so contact reads in the frames
const footMarks: THREE.Mesh[] = [COLOUR_LEFT, COLOUR_RIGHT].map((c) => {
  const m = new THREE.Mesh(
    new THREE.RingGeometry(0.06, 0.1, 24),
    new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.9, depthWrite: false }),
  );
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.02;
  m.visible = false;
  scene.add(m);
  return m;
});

// a ground mark under the pelvis so the feet's height above the grass reads in both cameras
const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.35, 24), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }));
shadow.rotation.x = -Math.PI / 2;
shadow.position.y = 0.03;
scene.add(shadow);

// the point he looks at (a stand-in for the ball), for actions that have one
const lookBall = new THREE.Mesh(new THREE.SphereGeometry(0.11, 18, 12), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }));
lookBall.visible = false;
scene.add(lookBall);
// the ball itself, where the simulation has it (pass and shot), with its shadow on the grass
const ballMesh = new THREE.Mesh(new THREE.SphereGeometry(SIM.ball.radius, 24, 16), new THREE.MeshStandardMaterial({ color: 0xffe066, roughness: 0.35 }));
ballMesh.visible = false;
scene.add(ballMesh);
const ballShadow = new THREE.Mesh(new THREE.CircleGeometry(SIM.ball.radius, 20), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.4, depthWrite: false }));
ballShadow.rotation.x = -Math.PI / 2;
ballShadow.position.y = 0.025;
ballShadow.visible = false;
scene.add(ballShadow);

const up = new THREE.Vector3(0, 1, 0);
const a = new THREE.Vector3();
const b = new THREE.Vector3();
const dir = new THREE.Vector3();

/** Sim axes (x forward, y left, z up) to three.js axes the way stage.ts does: (x, z, -y). */
function toThree(out: THREE.Vector3, o: number): THREE.Vector3 {
  return out.set(fk.pos[o]!, fk.pos[o + 2]!, -fk.pos[o + 1]!);
}

const flag = new THREE.Group();
const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.49), new THREE.MeshBasicMaterial({ color: 0xfef4be }));
pole.position.y = 0.22;
const cloth = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.21, 0.012), new THREE.MeshBasicMaterial({ color: 0xff830f }));
cloth.position.set(0.13, 0.36, 0);
flag.add(pole, cloth);
scene.add(flag);

function drawFigure(): void {
  forwardKinematics(skel, pose, fk);
  const bodyMode = state.mode === 'body';
  const isLineup = state.action === 'lineup';
  figure.visible = !bodyMode && !isLineup;
  nose.visible = figure.visible;
  shadow.visible = !bodyMode;
  placePair();
  flag.visible = state.action === 'flag';
  if (flag.visible) {
    toThree(flag.position, J.wristR * 3).add(humanAt);
    flag.rotation.x = Math.PI * (0.94 - 0.9 * flagWeight(state.frame));
  }
  const both = showsBoth();
  const showHuman = bodyMode && !isLineup && !!human && state.bodies !== 'old';
  body.root.visible = bodyMode && !isLineup && (both || !showHuman);
  if (body.root.visible) body.applyPose(pose);
  body.root.position.copy(oldAt);
  if (human) {
    human.root.visible = showHuman;
    human.root.position.copy(humanAt);
    if (showHuman) human.applyPose(pose);
  }
  if (lineup || isLineup) {
    const chars = isLineup ? lineupChars() : lineup!;
    chars.forEach((c, i) => {
      c.root.visible = isLineup;
      if (!isLineup) return;
      restPose(c.skeleton, lineupPose);
      lineupPose.rootPos[0] = START_X;
      lineupPose.rootPos[1] = (i - (chars.length - 1) / 2) * LINEUP_GAP; // seen from the front: shortest on the viewer's left
      c.applyPose(lineupPose);
    });
  }
  aimLights(fk.pos[0]!, -fk.pos[1]!, isLineup ? 4.2 : both ? 3.2 : 2.6);
  if (isFace(state.camera)) portraitLight();
  for (let j = 0; j < JOINT_COUNT; j++) {
    toThree(a, j * 3);
    joints[j]!.position.copy(a);
    const p = PARENT[j]!;
    if (p >= 0) {
      toThree(b, p * 3);
      dir.subVectors(a, b);
      const len = dir.length();
      const bone = bones[j]!;
      bone.position.addVectors(a, b).multiplyScalar(0.5);
      bone.scale.set(1, Math.max(len, 1e-6), 1);
      bone.quaternion.setFromUnitVectors(up, dir.divideScalar(Math.max(len, 1e-9)));
    }
  }
  rotateVec(noseV, 0, fk.rot, J.head * 4, HEAD_R, 0, 0);
  nose.position.set(fk.pos[J.head * 3]! + noseV[0]!, fk.pos[J.head * 3 + 2]! + noseV[2]!, -(fk.pos[J.head * 3 + 1]! + noseV[1]!));
  shadow.position.x = fk.pos[0]!;
  shadow.position.z = -fk.pos[1]!;
  const look = ACTIONS[state.action]?.look?.() ?? null;
  lookBall.visible = !!look;
  if (look) lookBall.position.set(look.x + START_X, 0.11, -look.y);
  const ball = ACTIONS[state.action]?.ball?.() ?? null;
  ballMesh.visible = !!ball;
  ballShadow.visible = !!ball;
  if (ball) {
    ballMesh.position.set(ball.x + START_X, ball.z, -ball.y);
    ballShadow.position.x = ball.x + START_X;
    ballShadow.position.z = -ball.y;
    // with two bodies on the page the ball belongs to the new one
    ballMesh.position.add(humanAt);
    ballShadow.position.add(humanAt);
  }
  if (look) lookBall.position.add(humanAt);
  const contact = ACTIONS[state.action]?.contact?.() ?? null;
  for (let f = 0; f < 2; f++) {
    const m = footMarks[f]!;
    const j = f === 0 ? J.ankleL : J.ankleR;
    m.visible = !!contact && contact[f] === 1;
    m.position.x = fk.pos[j * 3]!;
    m.position.z = -fk.pos[j * 3 + 1]!;
    m.position.add(humanAt);
    m.position.y = 0.02;
  }
}

// ---- cameras
const camera = new THREE.PerspectiveCamera(GAME_FOV, 16 / 9, 0.1, 400);

/** The game's field of view rule for narrow windows (stage.ts resize). */
function gameFov(aspect: number): number {
  return aspect < 1.6 ? GAME_FOV * (1.6 / aspect) ** 0.7 : GAME_FOV;
}

function placeCamera(which: CameraName, aspect: number): void {
  const px = fk.pos[0]!;
  const pz = -fk.pos[1]!;
  camera.aspect = aspect;
  // far enough back for two bodies side by side
  const roomy = (dist: number, fov: number) => (showsBoth() ? Math.max(dist, (PAIR_HALF * 2 + 1.25) / aspect / (2 * Math.tan((fov * Math.PI) / 360))) : dist);
  const turn = FACE_TURN[which];
  if (turn !== undefined) {
    camera.fov = 18;
    const t = headPlace() - (turn * Math.PI) / 180;
    const dist = (0.44 / (2 * Math.tan((18 * Math.PI) / 360))) * Math.max(1, 0.9 / aspect);
    camera.position.set(headAt.x + Math.cos(t) * dist, headAt.y + 0.02, headAt.z - Math.sin(t) * dist);
    camera.lookAt(headAt.x, headAt.y - 0.025, headAt.z);
  } else if (which === 'match') {
    camera.fov = gameFov(aspect);
    camera.position.set(px, CAM_H, pz + CAM_D);
    camera.lookAt(px, 0, pz);
  } else if (which === 'close') {
    camera.fov = GAME_FOV;
    // follow the pelvis up and down (jumps), so the body stays in the frame
    const lookH = fk.pos[2]! - skel.restRootHeight + skel.height * 0.52;
    if (state.action === 'lineup') {
      const chars = lineupChars();
      if (state.frame >= 2) {
        // a portrait of one of the six: the head and shoulders, front three-quarter from his right
        const c = chars[Math.min(chars.length - 1, state.frame - 2)]!;
        const i = Math.min(chars.length - 1, state.frame - 2);
        const hz = (i - (chars.length - 1) / 2) * -LINEUP_GAP; // three.js z of that player
        const headY = c.skeleton.height * 0.93;
        camera.fov = 22;
        const dist = 0.62 / (2 * Math.tan((22 * Math.PI) / 360));
        const t = (-28 * Math.PI) / 180;
        camera.position.set(px + dist * Math.cos(t), headY + 0.05, hz - dist * Math.sin(t));
        camera.lookAt(px, headY - 0.03, hz);
      } else {
        // frame 0: from the front, a little to their right; 1: from behind
        const back = state.frame === 1;
        camera.fov = 24;
        const tanH = Math.tan((24 * Math.PI) / 360);
        const width = LINEUP_LOOKS.length * LINEUP_GAP + 0.5;
        const dist = Math.max(width / aspect / (2 * tanH), 2.2 / (2 * tanH));
        const t = ((back ? 180 + 10 : 10) * Math.PI) / 180;
        camera.position.set(px + dist * Math.cos(t), 1.25, pz - dist * Math.sin(t));
        camera.lookAt(px, 0.98, pz);
      }
    } else {
      const dist = roomy((skel.height * 1.12) / (2 * Math.tan((GAME_FOV * Math.PI) / 360)) / Math.min(1, aspect / 0.8), GAME_FOV);
      // the turnaround orbits one degree a frame, starting from the front; otherwise front three-quarter (his right)
      const deg = state.action === 'turnaround' ? state.frame : -35;
      const t = (deg * Math.PI) / 180;
      // angle 0 is in front of him (+x), positive angles go round to his left (three.js -z)
      camera.position.set(px + dist * Math.cos(t), lookH + 0.15, pz - dist * Math.sin(t));
      camera.lookAt(px, lookH, pz);
    }
  } else if (which === 'side34' && state.action === 'flag') {
    camera.fov = GAME_FOV;
    const d = 1.65 / Math.tan(GAME_FOV * Math.PI / 360);
    camera.position.set(px + d * 0.8, 1.55, pz + d * 0.6);
    camera.lookAt(px, 1.34, pz);
  } else if (which === 'side34') {
    camera.fov = GAME_FOV;
    const dist = roomy(skel.height / SIDE_FILL / (2 * Math.tan((GAME_FOV * Math.PI) / 360)), GAME_FOV);
    const t = (SIDE34_TURN * Math.PI) / 180;
    // from his right side, turned towards his front (+x)
    camera.position.set(px + dist * Math.sin(t), SIDE34_EYE, pz + dist * Math.cos(t));
    camera.lookAt(px, skel.height * 0.45, pz);
  } else {
    camera.fov = GAME_FOV;
    const dist = roomy(skel.height / SIDE_FILL / (2 * Math.tan((GAME_FOV * Math.PI) / 360)), GAME_FOV);
    camera.position.set(px, skel.height * 0.5, pz + dist);
    camera.lookAt(px, skel.height * 0.5, pz);
  }
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

// ---- state and rendering
const state: State = { action: 'rest', speed: 0, frame: 0, camera: 'close', mode: 'body', bodies: 'both' };
let playing = true;

function applyPose(): void {
  const def = ACTIONS[state.action];
  if (!def) throw new Error(`unknown action: ${state.action}`);
  def.pose(skel, state.frame, state.speed, pose);
  pose.rootPos[0] = pose.rootPos[0]! + START_X;
  drawFigure();
}

function fitToWindow(): void {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(Math.max(1, window.innerWidth), Math.max(1, window.innerHeight), false);
}

function renderMain(): void {
  applyPose();
  const aspect = Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight);
  placeCamera(state.camera, aspect);
  renderer.render(scene, camera);
  readout.textContent = `${state.action}  frame ${state.frame}  ${state.speed.toFixed(1)} m/s  ${state.camera}  ${state.mode}${human ? `  ${everybody[shown]!.name}` : '  (loading the new players)'}`;
}

// ---- HUD
const actionSel = document.getElementById('action') as HTMLSelectElement;
const speedIn = document.getElementById('speed') as HTMLInputElement;
const speedVal = document.getElementById('speedVal') as HTMLElement;
const camBtn = document.getElementById('camera') as HTMLButtonElement;
const modeBtn = document.getElementById('mode') as HTMLButtonElement;
const bodiesBtn = document.getElementById('bodies') as HTMLButtonElement;
const playBtn = document.getElementById('play') as HTMLButtonElement;
const readout = document.getElementById('readout') as HTMLElement;
const hud = document.getElementById('hud') as HTMLElement;

for (const n of ACTION_NAMES) {
  const o = document.createElement('option');
  o.value = n;
  o.textContent = ACTIONS[n]!.label;
  actionSel.appendChild(o);
}
function syncHud(): void {
  actionSel.value = state.action;
  speedIn.value = String(state.speed);
  speedVal.textContent = `${state.speed.toFixed(1)} m/s`;
  camBtn.textContent = `Camera: ${state.camera}`;
  modeBtn.textContent = state.mode === 'body' ? 'Body' : 'Stick';
  bodiesBtn.textContent = BODIES_LABEL[state.bodies];
  playBtn.textContent = playing ? 'Pause' : 'Play';
}
actionSel.addEventListener('change', () => {
  state.action = actionSel.value;
  state.frame = 0;
  if (CLOSE_ONLY.includes(state.action)) state.camera = 'close';
  const d = ACTIONS[state.action]?.defaultSpeed;
  if (d !== undefined) state.speed = d;
  syncHud();
  renderMain();
});
speedIn.addEventListener('input', () => {
  state.speed = Number(speedIn.value);
  syncHud();
  renderMain();
});
camBtn.addEventListener('click', () => {
  state.camera = CAMERAS[(CAMERAS.indexOf(state.camera) + 1) % CAMERAS.length]!;
  syncHud();
  renderMain();
});
modeBtn.addEventListener('click', () => {
  state.mode = state.mode === 'body' ? 'stick' : 'body';
  syncHud();
  renderMain();
});
bodiesBtn.addEventListener('click', () => {
  state.bodies = BODIES[(BODIES.indexOf(state.bodies) + 1) % BODIES.length]!;
  syncHud();
  renderMain();
});
document.getElementById('who')!.addEventListener('click', () => showPlayer(shown + 1));
playBtn.addEventListener('click', () => {
  playing = !playing;
  syncHud();
});
window.addEventListener('resize', () => {
  fitToWindow();
  renderMain();
});

// ---- live loop: fixed 60 Hz steps, independent of the real frame rate
let last = performance.now();
let acc = 0;
function tick(now: number): void {
  requestAnimationFrame(tick);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!playing) return;
  acc += dt;
  const stepDt = SIM.dt;
  let stepped = false;
  while (acc >= stepDt) {
    acc -= stepDt;
    state.frame += 1;
    stepped = true;
  }
  if (stepped) {
    const def = ACTIONS[state.action];
    if (def) state.frame %= Math.max(1, def.loopFrames(state.speed));
    renderMain();
  }
}

// ---- exact-frame hooks
const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

async function setExact(s: Partial<State>): Promise<void> {
  await ready;
  playing = false;
  sheetCanvas.style.display = 'none';
  hud.style.display = '';
  if (s.action !== undefined) state.action = s.action;
  if (s.action !== undefined && s.camera === undefined && CLOSE_ONLY.includes(s.action)) state.camera = 'close';
  if (s.speed !== undefined) state.speed = s.speed;
  if (s.frame !== undefined) state.frame = s.frame;
  if (s.camera !== undefined) state.camera = s.camera;
  if (s.mode !== undefined) state.mode = s.mode;
  if (s.bodies !== undefined) state.bodies = s.bodies;
  syncHud();
  renderMain();
  await nextFrame();
}

/** Each cell of a sheet. The side camera is drawn as is; the match camera is a crop of the game's view around the player. */
const HEADER = 40;

async function sheet(o: SheetOptions): Promise<{ width: number; height: number }> {
  await ready;
  playing = false;
  const CELL_W = o.cellW ?? 480;
  const CELL_H = o.cellH ?? 600;
  const action = o.action ?? state.action;
  const speed = o.speed ?? state.speed;
  const cam = o.camera ?? state.camera;
  if (o.mode !== undefined) state.mode = o.mode;
  if (o.bodies !== undefined) state.bodies = o.bodies;
  const frames = o.frames;
  const cols = Math.max(1, Math.min(o.cols ?? 4, frames.length));
  const rows = Math.ceil(frames.length / cols);
  state.action = action;
  state.speed = speed;
  state.camera = cam;
  syncHud();

  sheetCanvas.width = cols * CELL_W;
  sheetCanvas.height = HEADER + rows * CELL_H;
  const g = sheetCanvas.getContext('2d');
  if (!g) throw new Error('2d canvas not available');
  g.fillStyle = '#05070b';
  g.fillRect(0, 0, sheetCanvas.width, sheetCanvas.height);
  g.fillStyle = '#e8edf4';
  g.font = '20px ui-monospace, Menlo, monospace';
  g.textBaseline = 'middle';
  g.fillText(`${ACTIONS[action]?.label ?? action}   ${speed.toFixed(1)} m/s   ${cam} camera${cam === 'match' ? ' (game view, 2x pixels, cropped to the player)' : cam === 'side34' ? ' (three-quarter, front right)' : cam === 'close' ? ' (close)' : ''}   ${state.mode}`, 12, HEADER / 2);

  // Render size for the cell: the side camera fills the cell; the match camera is a 16:9 game frame at 2x pixels.
  const matchW = 1920;
  const matchH = 1080;
  if (cam === 'match') {
    renderer.setPixelRatio(2);
    renderer.setSize(matchW, matchH, false);
  } else {
    renderer.setPixelRatio(1);
    renderer.setSize(CELL_W, CELL_H, false);
  }
  const aspect = cam === 'match' ? matchW / matchH : CELL_W / CELL_H;

  const v = new THREE.Vector3();
  for (let i = 0; i < frames.length; i++) {
    state.frame = frames[i]!;
    applyPose();
    placeCamera(cam, aspect);
    renderer.render(scene, camera);
    const cx = (i % cols) * CELL_W;
    const cy = HEADER + Math.floor(i / cols) * CELL_H;
    const src = renderer.domElement;
    if (cam === 'match') {
      // centre the crop on the middle of the body, in device pixels
      v.set(fk.pos[0]!, skel.height * 0.5, -fk.pos[1]!).project(camera);
      const px = ((v.x + 1) / 2) * src.width;
      const py = ((1 - v.y) / 2) * src.height;
      const sw = CELL_W; // a cell-sized window of device pixels, no scaling
      const sh = CELL_H;
      g.drawImage(src, px - sw / 2, py - sh / 2, sw, sh, cx, cy, CELL_W, CELL_H);
    } else {
      g.drawImage(src, 0, 0, src.width, src.height, cx, cy, CELL_W, CELL_H);
    }
    g.strokeStyle = '#263042';
    g.lineWidth = 2;
    g.strokeRect(cx + 1, cy + 1, CELL_W - 2, CELL_H - 2);
    const note = ACTIONS[action]?.note?.() ?? '';
    g.fillStyle = 'rgba(5,7,11,0.72)';
    g.fillRect(cx + 8, cy + 8, note ? 230 : 120, 30);
    g.fillStyle = note === 'contact' ? '#ffe066' : '#5ee08a';
    g.font = '20px ui-monospace, Menlo, monospace';
    g.fillText(`frame ${frames[i]}${note ? `  ${note}` : ''}`, cx + 16, cy + 23);
  }

  fitToWindow();
  sheetCanvas.style.display = 'block';
  hud.style.display = 'none';
  await nextFrame();
  return { width: sheetCanvas.width, height: sheetCanvas.height };
}

window.__review = {
  set: setExact,
  sheet,
  sheetDataUrl: () => sheetCanvas.toDataURL('image/png'),
  hideSheet: () => {
    sheetCanvas.style.display = 'none';
    hud.style.display = '';
  },
  state: () => ({ ...state }),
  ready,
  cost: () => {
    if (!human) return null;
    const p = makePose(skel.count);
    restPose(skel, p);
    const n = 20000;
    const t0 = performance.now();
    for (let i = 0; i < n; i++) human.applyPose(p);
    return { triangles: squad!.cost().triangles, drawCalls: (human as { close?: { group: THREE.Group } | null }).close?.group.children.length ?? 1, poseMs: (performance.now() - t0) / n };
  },
  strideFrames: (o) => {
    const action = o.action ?? state.action;
    const def = ACTIONS[action];
    if (!def?.strideFrames) throw new Error(`action ${action} has no gait`);
    return def.strideFrames(skel, o.speed ?? def.defaultSpeed ?? state.speed, o.count);
  },
  actionFrames: (o) => {
    const action = o.action ?? state.action;
    const def = ACTIONS[action];
    if (!def?.sheetFrames) throw new Error(`action ${action} has no sheet frames`);
    return def.sheetFrames(o.count);
  },
};

// what the address asks for
const opening = new URLSearchParams(location.search);
const askedAction = opening.get('action');
if (askedAction && ACTIONS[askedAction]) {
  state.action = askedAction;
  state.speed = ACTIONS[askedAction]!.defaultSpeed ?? state.speed;
}
if (CAMERAS.includes(opening.get('camera') as CameraName)) state.camera = opening.get('camera') as CameraName;
if (BODIES.includes(opening.get('bodies') as Bodies)) state.bodies = opening.get('bodies') as Bodies;
if (opening.has('speed')) state.speed = Number(opening.get('speed')) || 0;
if (opening.has('frame')) {
  state.frame = Math.max(0, Math.round(Number(opening.get('frame')) || 0));
  playing = false;
}

plainPicture(scene);
fitToWindow();
syncHud();
renderMain();
requestAnimationFrame(tick);
