/**
 * The three.js scene: pitch, goals, players, ball, camera, light. Reads the simulation, never changes it.
 * The players are the Milestone 2 bodies (src/render/players.ts); the rings at their feet and the ball stay simple shapes.
 */
import * as THREE from 'three';
import { GoalNet } from './stadium/net';
import { addBoards } from './stadium/boards';
import { Crowd } from './stadium/crowd';
import { turf, grassBlades } from './stadium/turf';
import { addStadium } from './stadium/bowl';
import { lightFromSurroundings } from './stadium/surroundings';
import { addFloodlights } from './stadium/floodlights';
import { Film, contactTexture } from './film';
import { Graphics } from '../ui/graphics';
import { SIM } from '../sim/config';
import type { World } from '../sim/world';
import type { CharacterLook } from './character';
import { PLAYER_LOOKS } from './kits';
import { PlayerBodies, type MotionStats } from './players';
import { Referee } from './referee';
import { BALL_DRAW_RADIUS, BALL_SHADOW_RADIUS, buildBall, buildGoal } from './field';
import { closeBall } from './replay-ball';
import { aim, handheld, project, type View } from './replay-director';
import { Recorder, type ReplayFrame, type StepPicture } from './replay-record';
import type { SetPieceView } from './aim';
import { SetPieceCamera, lensFov, type CameraPlace } from './aim-camera';
import { AimMark, type MarkPoint } from './aim-mark';
import { CAMERA_ANGLES, RIGS, allInside, blendPose, fitZoom, place, poseOf, type CameraAngle, type Pose } from './camera-rig';

const COLOURS = [0x3b82f6, 0xef4444];

/** Practice: the camera sits CAM_H high and CAM_D back from the point it looks at, both multiplied by the zoom (pull-back). */
const CAM_H = 22;
const CAM_D = 36;
/** Everything must stay this far (share of the screen) in from each screen edge; past that the camera pulls back. */
const SAFE_MARGIN = 0.1;
/** The hard rule: the ball and the players the humans control (practice: every active player) are inside the screen, always, even when the camera is catching up. */
const HARD_MARGIN = 0.02;
/** Weight of the ball against the players' centre in the camera target (two to one). */
const BALL_WEIGHT = 2;

/**
 * What the page tells the stage about a match: the player each human controls now (-1: none), in the order of the humans
 * (the first is blue, the second red), and whether a match is being drawn at all. Without it the stage draws practice mode:
 * the players are the controllers, and the camera keeps every active player on screen.
 */
export interface StageView {
  controlled: readonly number[];
  /**
   * Who a Pass, a Through and a Long from each human's controlled player would go to now (player indices, -1 nobody), in the order
   * of the humans: `Match.passPreview(h)`. The stage marks that teammate under his feet, in the human's colour.
   */
  passTargets?: readonly { pass: number; through: number; long: number }[];
  /** The penalty or free kick near goal being taken now (`AimReader.read`), or null: the low camera and the aim mark. `keys`: the first human plays on the keyboard. */
  setPiece?: SetPieceView | null;
  keys?: boolean;
}

/** A mark the stage drew for a pass target on the last frame (for the headless test: it says what the page showed, not what it was told). */
export interface DrawnMarker {
  /** The human's index (0 blue, 1 red) and the button the mark is for. */
  human: number;
  kind: 'pass' | 'through' | 'long';
  visible: boolean;
  /** The player the mark sits under, and where it sits on the pitch (sim axes, m). */
  player: number;
  x: number;
  y: number;
}

/**
 * The match camera's angles and their distances are in src/render/camera-rig.ts ('tv', the broadcast main camera, is the default: players about
 * 50 px tall at 1280 x 720 and eight to fourteen of them in the picture). Near and Far scale the distance (`cameraZoom`).
 */
/** How stiffly the match camera follows (a critically damped spring, per second): settled in about a second, so a long pass or a shot does not whip it round. */
const MATCH_PAN_SPRING = 4.6;
/** How long a change of camera angle takes (s): one smooth move, never a cut. */
const ANGLE_MOVE = 0.5;
/** How far the match camera may widen, over its own distance, to keep the teammates a pass would go to in the picture. */
const OPTIONS_WIDEN = 1.4;
/** Look-ahead: metres ahead in the attacking direction of the side on the ball, plus this many seconds of the ball's travel, at most LEAD_MOST m. */
const LEAD_AHEAD = 6;
const LEAD_TRAVEL = 0.3;
const LEAD_MOST = 9;
/** How fast the look-ahead turns round when the ball changes sides (per second), and how fast the widening for pass options follows. */
const LEAD_RATE = 1.1;
const OPTIONS_RATE = 1.4;

/** The rings at a player's feet; the body itself is drawn by PlayerBodies. */
interface Figure {
  power: THREE.Mesh;
  stamina: THREE.Mesh;
  /** The empty ring behind the stamina arc, so what has been used up can be seen. */
  track: THREE.Mesh;
  staminaMat: THREE.MeshBasicMaterial;
  lastPower: number;
  lastStamina: number;
}

const RING_STEPS = 40;
/** The stamina ring: inner and outer radius (m). Wide enough to read from the match camera; the dark track behind it shows what is spent. */
const STAMINA_IN = 0.95;
const STAMINA_OUT = 1.12;
/** The pass-target marks: a ring (Pass), a diamond (Through), a triangle (Long), in the human's colour with a white edge. */
const MARK_IN = 0.86;
const MARK_OUT = 1.16;

export class Stage {
  private readonly nets = [new GoalNet(-1), new GoalNet(1)] as const;
  private netsStill = false;
  private readonly boards: ReturnType<typeof addBoards>;
  private readonly crowd: Crowd;
  private readonly blades: ReturnType<typeof grassBlades>;
  private readonly stadium: ReturnType<typeof addStadium>;
  private readonly film: Film;
  private readonly graphics: Graphics;
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly figures: Figure[] = [];
  private bodies: PlayerBodies;
  private readonly referee: Referee;
  private readonly arrows: THREE.Mesh[] = [];
  /** Pass-target marks: for each human, one per button (pass, through, long). */
  private readonly marks: { mesh: THREE.Group; kind: DrawnMarker['kind']; human: number; player: number }[] = [];
  private readonly handsAt = new Float64Array(3);
  private matchView = false;
  private readonly ball: THREE.Mesh;
  private readonly shadow: THREE.Mesh;
  private readonly ballTurn = new THREE.Quaternion();
  private readonly ballLast = { x: 0, y: 0, z: 0 };
  private ballSeen = false;
  /** How far the ball turned on the last step, as a rotation vector (scene axes). */
  private readonly ballSpin = new THREE.Vector3();
  /** The replay: the memory of the last seconds (a match only), and what the close cameras draw with. */
  recorder: Recorder | null = null;
  private replayFrame: ReplayFrame | null = null;
  private readonly picture: StepPicture = {
    rigs: [], keeper: () => false, ball: new Float64Array(3), ballTurn: new Float64Array(4), ballSpin: new Float64Array(3),
    ballCut: false, time: 0, moodHome: 0, moodAway: 0, netSide: 0, net: null, kicker: -1,
  };
  private recordedWorld: World | null = null;
  private recordedStep = -1;
  private readonly closeCamera = new THREE.PerspectiveCamera(30, 16 / 9, 0.12, 400);
  private readonly closeBall = closeBall();
  private close = false;
  private snap = false;
  private readonly powerGeos: (THREE.RingGeometry | null)[] = new Array<THREE.RingGeometry | null>(RING_STEPS + 1).fill(null);
  private readonly staminaGeos: (THREE.RingGeometry | null)[] = new Array<THREE.RingGeometry | null>(RING_STEPS + 1).fill(null);
  private camX = 0;
  private camZ = 0;
  private zoom = 1;
  /** The match camera's look-ahead (sim axes, m), the side it last saw on the ball, and its widening for pass options. */
  private leadX = 0;
  private leadY = 0;
  private leadTeam = -1;
  private optionsZoom = 0;
  private readonly panV = new THREE.Vector2();
  private zoomMax = 3;
  private readonly tmp = new THREE.Vector3();
  /** The ball and the controlled players, head to foot, as last framed (the hard rule); reused every frame. */
  private readonly framePoints: THREE.Vector3[] = [];
  private readonly framePool: THREE.Vector3[] = [];
  /** The camera angle (src/render/camera-rig.ts), and the pose in use: while the angle changes, part of the way from the old pose to the new one. */
  private angle: CameraAngle = 'tv';
  private homeDir: 1 | -1 = 1;
  private readonly matchPose: Pose = poseOf(RIGS.tv, 1);
  private readonly fromPose: Pose = poseOf(RIGS.tv, 1);
  private readonly toPose: Pose = poseOf(RIGS.tv, 1);
  private angleMove = 1;
  /** How far a side camera is tipped up over the empty ground beyond the near touchline (radians), eased. */
  private apronTilt = 0;
  private readonly practicePose: Pose = { eye: new THREE.Vector3(0, CAM_H, CAM_D), aim: new THREE.Vector3(0, 0, 0), fov: 35 };
  private readonly corners = [-1, 1].flatMap((x) => [-1, 1].map((z) => new THREE.Vector3((x * SIM.pitch.length) / 2, 0, (z * SIM.pitch.width) / 2)));
  /** Penalties and free kicks near goal: see `setPiece` at the end of this class. */
  private readonly lowCamera = new SetPieceCamera(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  private readonly aimMark = new AimMark();
  private readonly matchPlace: CameraPlace = { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0, fov: 35 };
  private lastTaker = -1;
  private readonly edgeMarkers: HTMLDivElement[] = [];

  constructor(
    private readonly canvas: HTMLCanvasElement,
    looks: readonly CharacterLook[] = PLAYER_LOOKS,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, depth: false, powerPreference: 'high-performance' });
    this.graphics = new Graphics(this.renderer.getContext() as WebGL2RenderingContext);
    this.film = new Film(this.renderer);
    this.renderer.setClearColor(0x080b10);
    this.camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.5, 400);

    addFloodlights(this.scene);
    this.stadium = addStadium(this.scene);
    this.boards = addBoards(this.scene);
    this.crowd = new Crowd(this.scene);

    // surround and pitch
    const surround = new THREE.Mesh(new THREE.PlaneGeometry(400, 300), new THREE.MeshBasicMaterial({ color: 0x0c1118 }));
    surround.rotation.x = -Math.PI / 2;
    surround.position.y = -0.05;
    surround.renderOrder = 1; // after the pitch, which hides most of it
    this.scene.add(surround);
    this.blades = grassBlades(this.scene);
    this.scene.add(turf());

    this.scene.add(buildGoal(-1, this.nets[0]), buildGoal(1, this.nets[1]));

    for (let i = 0; i < 2; i++) this.figures.push(this.buildFigure());
    this.bodies = new PlayerBodies(this.scene, looks, this.renderer);
    this.referee = new Referee(this.scene);
    this.crowd.teams(looks);
    lightFromSurroundings(this.renderer, this.scene);
    this.scene.onBeforeRender = (_renderer, _scene, camera) => {
      this.bodies.beforeRender(this.renderer, camera, this.graphics.level);
      this.referee.beforeRender(this.renderer, camera, this.graphics.level);
    };
    for (let i = 0; i < 2; i++) this.arrows.push(this.buildArrow(COLOURS[i] ?? 0xffffff));
    for (let h = 0; h < 2; h++) for (const kind of ['pass', 'through', 'long'] as const) this.marks.push({ mesh: this.buildMark(COLOURS[h] ?? 0xffffff, kind), kind, human: h, player: -1 });

    this.ball = buildBall();
    this.scene.add(this.ball, this.closeBall);
    this.remember();
    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(BALL_SHADOW_RADIUS, 20),
      new THREE.MeshBasicMaterial({ map: contactTexture(), transparent: true, opacity: 0.8, depthWrite: false }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.03;
    this.scene.add(this.shadow);

    for (let i = 0; i < 2; i++) this.edgeMarkers.push(this.buildEdgeMarker(COLOURS[i] ?? 0xffffff));

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  /** A small arrow in the player's colour, drawn at the screen edge when he cannot be seen even at the widest camera. */
  private buildEdgeMarker(colour: number): HTMLDivElement {
    const el = document.createElement('div');
    const hex = `#${colour.toString(16).padStart(6, '0')}`;
    el.style.cssText =
      'position:fixed;left:0;top:0;width:0;height:0;z-index:12;pointer-events:none;display:none;' +
      `border-left:18px solid ${hex};border-top:10px solid transparent;border-bottom:10px solid transparent;` +
      'filter:drop-shadow(0 0 3px rgba(0,0,0,0.8));';
    el.dataset.edgeMarker = 'true';
    document.body.appendChild(el);
    return el;
  }

  /**
   * The mark under the player a button's pass would go to: flat on the grass, in the human's colour with a white edge, so it cannot
   * be taken for the controlled player's arrow (a cone above the head). Pass is a ring, Through a diamond, Long a triangle.
   */
  private buildMark(colour: number, kind: DrawnMarker['kind']): THREE.Group {
    const sides = kind === 'pass' ? 40 : kind === 'through' ? 4 : 3;
    const g = new THREE.Group();
    const add = (inner: number, outer: number, mat: THREE.MeshBasicMaterial, y: number, order: number): void => {
      const m = new THREE.Mesh(new THREE.RingGeometry(inner, outer, sides), mat);
      m.rotation.x = -Math.PI / 2;
      m.rotation.z = kind === 'through' ? Math.PI / 4 : kind === 'long' ? Math.PI / 6 : 0;
      m.position.y = y;
      m.renderOrder = order;
      g.add(m);
    };
    const flat = (c: number, o: number) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, side: THREE.DoubleSide, depthWrite: false });
    const k = kind === 'pass' ? 1 : 1.18;
    add(MARK_IN * k - 0.07, MARK_OUT * k + 0.07, flat(0xffffff, 0.95), 0.07, 6);
    add(MARK_IN * k, MARK_OUT * k, flat(colour, 1), 0.08, 7);
    g.visible = false;
    this.scene.add(g);
    return g;
  }

  /** What the pass-target marks showed on the last frame (for the headless test). */
  markerState(): DrawnMarker[] {
    return this.marks.map((m) => ({ human: m.human, kind: m.kind, visible: m.mesh.visible, player: m.player, x: m.mesh.position.x, y: -m.mesh.position.z }));
  }

  /** A small cone above the controlled player's head, point down, in his human's colour (match mode). */
  private buildArrow(colour: number): THREE.Mesh {
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(0.26, 0.5, 4),
      new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.95, depthWrite: false }),
    );
    cone.rotation.x = Math.PI; // the tip points down
    cone.visible = false;
    cone.renderOrder = 5;
    this.scene.add(cone);
    return cone;
  }

  /** Swaps the bodies: practice has two, a match has 22 (one look each, in the order of the simulation's players). */
  setPlayers(looks: readonly CharacterLook[]): void {
    this.bodies.dispose();
    this.bodies = new PlayerBodies(this.scene, looks, this.renderer);
    this.crowd.teams(looks);
    lightFromSurroundings(this.renderer, this.scene);
    this.remember();
  }

  /** The replay's memory, made once for these players. Practice has none. */
  private remember(): void {
    const n = this.bodies.feed.rigs.length;
    this.recorder = n === 22 ? new Recorder(n, this.nets[0].rest) : null;
    this.replayFrame = this.recorder?.frame() ?? null;
    this.recordedWorld = null;
  }

  private ringGeo(cache: (THREE.RingGeometry | null)[], steps: number, inner: number, outer: number): THREE.RingGeometry {
    let geo = cache[steps];
    if (!geo) {
      geo = new THREE.RingGeometry(inner, outer, 40, 1, Math.PI / 2, (-steps / RING_STEPS) * Math.PI * 2);
      cache[steps] = geo;
    }
    return geo;
  }

  private buildFigure(): Figure {
    const powerMat = new THREE.MeshBasicMaterial({ color: 0xffd23f, side: THREE.DoubleSide, transparent: true, opacity: 0.95, depthWrite: false });
    const power = new THREE.Mesh(this.ringGeo(this.powerGeos, 1, 0.78, 0.92), powerMat);
    power.rotation.x = -Math.PI / 2;
    power.position.y = 0.05;
    this.scene.add(power);

    const staminaMat = new THREE.MeshBasicMaterial({ color: 0x5ee08a, side: THREE.DoubleSide, transparent: true, opacity: 0.8, depthWrite: false });
    const stamina = new THREE.Mesh(this.ringGeo(this.staminaGeos, RING_STEPS, STAMINA_IN, STAMINA_OUT), staminaMat);
    stamina.rotation.x = -Math.PI / 2;
    stamina.position.y = 0.04;
    this.scene.add(stamina);

    const track = new THREE.Mesh(
      new THREE.RingGeometry(STAMINA_IN, STAMINA_OUT, 40),
      new THREE.MeshBasicMaterial({ color: 0x06210f, side: THREE.DoubleSide, transparent: true, opacity: 0.4, depthWrite: false }),
    );
    track.rotation.x = -Math.PI / 2;
    track.position.y = 0.035;
    this.scene.add(track);
    power.visible = false;
    stamina.visible = false;
    track.visible = false;
    return { power, stamina, track, staminaMat, lastPower: -1, lastStamina: -1 };
  }

  private updateResolution(): void {
    const g = this.graphics;
    const ratio = g.canvasRatio;
    this.film.share = g.pictureRatio / ratio;
    this.film.samples = g.samples;
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
  }

  resize(): void {
    this.updateResolution();
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // keep the same horizontal field of view on narrow windows
    this.lens(lensFov(this.poseNow().fov, this.camera.aspect));
    this.zoomMax = this.wholePitchZoom();
    this.zoom = Math.min(this.zoom, this.zoomMax);
  }

  // ------------------------------------------------------------------ settings the menus reach (src/ui/menu StageHooks)

  /** The camera setting: 1 the normal view, under 1 nearer, over 1 further. */
  cameraZoom = 1;

  /** The match camera's angle (src/render/camera-rig.ts). A change moves the camera there in half a second; replays and the low set-piece camera are not touched. */
  get cameraAngle(): CameraAngle {
    return this.angle;
  }

  set cameraAngle(a: CameraAngle) {
    if (a === this.angle || !(CAMERA_ANGLES as readonly string[]).includes(a)) return;
    this.angle = a;
    // from wherever the camera is now, even half way through another change
    this.fromPose.eye.copy(this.matchPose.eye);
    this.fromPose.aim.copy(this.matchPose.aim);
    this.fromPose.fov = this.matchPose.fov;
    this.angleMove = 0;
  }
  /** On the title: a slow drift round the stadium instead of following play. */
  flyover = false;
  /** The two humans' colours for the arrow, the pass marks and the edge markers (a colour-blind-safe pair is offered in the settings). */
  private colours = [...COLOURS];

  setMarkerColours(one: number, two: number): void {
    this.colours = [one, two];
    for (let h = 0; h < 2; h++) {
      const c = this.colours[h]!;
      (this.arrows[h]?.material as THREE.MeshBasicMaterial | undefined)?.color.setHex(c);
      for (const m of this.marks) if (m.human === h) ((m.mesh.children[1] as THREE.Mesh).material as THREE.MeshBasicMaterial).color.setHex(c);
      const edge = this.edgeMarkers[h];
      if (edge) edge.style.borderLeftColor = `#${c.toString(16).padStart(6, '0')}`;
    }
  }

  private flyOver(): void {
    const x = 30 * Math.sin(performance.now() / 22000);
    this.camera.position.set(x, 13, 44);
    this.camera.lookAt(x * 0.3, 2, -8);
    this.camera.updateMatrixWorld();
  }

  // ------------------------------------------------------------------ camera fitting

  /**
   * Which way up and right on the screen point on the pitch for the match camera now (simulation axes, unit length), so a stick pushed up
   * runs up the screen whatever the angle. The side cameras give up = +y and right = +x (the stick as it always was); the camera behind
   * play turns them, and so does the move between two angles, smoothly.
   */
  screenAxes(): { upX: number; upY: number; rightX: number; rightY: number } {
    const p = this.matchPose;
    let fx = p.aim.x - p.eye.x;
    let fy = -(p.aim.z - p.eye.z);
    const len = Math.hypot(fx, fy);
    if (len < 1e-6) [fx, fy] = [0, 1];
    else [fx, fy] = [fx / len, fy / len];
    return { upX: fx, upY: fy, rightX: fy, rightY: -fx };
  }

  /** The camera's offsets now: a match's angle (blended while it changes), or the practice view. */
  private poseNow(): Pose {
    return this.matchView ? this.matchPose : this.practicePose;
  }

  private pose(tx: number, tz: number, zoom: number): void {
    const p = this.poseNow();
    const fov = lensFov(p.fov, this.camera.aspect);
    if (this.camera.fov !== fov) this.lens(fov);
    place(this.camera, p, tx, tz, zoom);
  }

  /** The smallest zoom (from `low`; 1 = the normal view) at which every point is inside the frame, or `limit` when nothing fits. */
  private zoomToFit(points: readonly THREE.Vector3[], margin: number, tx: number, tz: number, limit: number, low = 1): number {
    const p = this.poseNow();
    const fov = lensFov(p.fov, this.camera.aspect);
    if (this.camera.fov !== fov) this.lens(fov);
    return fitZoom(this.camera, p, points, margin, tx, tz, low, limit);
  }

  /** The widest the camera goes: the whole pitch inside the safe frame. */
  private wholePitchZoom(): number {
    return Math.max(1.2, this.zoomToFit(this.corners, SAFE_MARGIN, 0, 0, 8));
  }

  /**
   * The match pose for this frame: the angle's rig, turned to the way the home team attacks ('end'), and part of the way there while a change
   * of angle runs (a smoothstep over ANGLE_MOVE seconds). A snap finishes the change at once.
   */
  private updatePose(world: World, dt: number): void {
    const keeper = world.players.find((p) => p.team === 0 && p.keeper.side !== 0);
    const dir: 1 | -1 = keeper && keeper.keeper.side > 0 ? -1 : 1;
    // the ends change at half-time: the camera behind play turns round with them, in one cut while play is stopped
    if (dir !== this.homeDir) {
      this.homeDir = dir;
      if (RIGS[this.angle].along) this.angleMove = 1;
    }
    poseOf(RIGS[this.angle], dir, this.toPose);
    this.angleMove = this.snap ? 1 : Math.min(1, this.angleMove + Math.min(dt, 0.1) / ANGLE_MOVE);
    const k = this.angleMove;
    blendPose(this.fromPose, this.toPose, k * k * (3 - 2 * k), this.matchPose);
  }

  /** Screen pixels of the ball and of every active player, for the headless test and for debugging. */
  screenPositions(world: World): {
    width: number;
    height: number;
    zoom: number;
    zoomMax: number;
    ball: { x: number; y: number; onScreen: boolean };
    players: { active: boolean; x: number; y: number; onScreen: boolean }[];
  } {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const to = (x: number, y: number, z: number) => {
      this.tmp.set(x, y, z).project(this.camera);
      const px = ((this.tmp.x + 1) / 2) * width;
      const py = ((1 - this.tmp.y) / 2) * height;
      const onScreen = this.tmp.z <= 1 && px >= 0 && px <= width && py >= 0 && py <= height;
      return { x: px, y: py, onScreen };
    };
    const b = world.ball;
    return {
      width,
      height,
      zoom: this.zoom,
      zoomMax: this.zoomMax,
      ball: to(b.x, b.z, -b.y),
      players: world.players.map((p) => ({ active: p.active, ...to(p.x, 0.9, -p.y) })),
    };
  }

  private updateEdgeMarkers(world: World, owners: readonly number[]): void {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.edgeMarkers.forEach((el, f) => {
      const p = world.players[owners[f] ?? -1];
      if (!p || !p.active) {
        el.style.display = 'none';
        return;
      }
      this.tmp.set(p.x, 0.9, -p.y).project(this.camera);
      const behind = this.tmp.z > 1;
      if (!behind && Math.abs(this.tmp.x) <= 1 && Math.abs(this.tmp.y) <= 1) {
        el.style.display = 'none';
        return;
      }
      // from the middle of the screen towards him, stopped at the screen edge
      let dx = ((this.tmp.x * (behind ? -1 : 1)) * width) / 2;
      let dy = ((-this.tmp.y * (behind ? -1 : 1)) * height) / 2;
      if (dx === 0 && dy === 0) dx = 1;
      const inset = 22;
      const t = Math.min((width / 2 - inset) / Math.max(1e-6, Math.abs(dx)), (height / 2 - inset) / Math.max(1e-6, Math.abs(dy)));
      el.style.display = 'block';
      el.style.left = `${width / 2 + dx * t}px`;
      el.style.top = `${height / 2 + dy * t}px`;
      el.style.transform = `translate(-50%, -50%) rotate(${Math.atan2(dy, dx)}rad)`;
    });
  }

  /** Call after every simulation step: feeds the movement solvers from the simulation. */
  afterStep(world: World, restarted = false): void {
    this.bodies.step(world, restarted);
    this.referee.step(world);
    // Minimum keeps the nets still (no spring lattice to step); they go back to rest the moment the level drops to it.
    const still = this.graphics.level === 'Minimum';
    if (still && !this.netsStill) for (const net of this.nets) net.step(world.ball, true);
    this.netsStill = still;
    if (!still) for (const net of this.nets) net.step(world.ball, restarted);
    const cut = this.turnBall(world);
    this.crowd.step(world);
    this.record(world, cut);
  }

  /**
   * Turns the ball by what it did on this step. A free ball turns with the spin the simulation gives it; at a player's feet it rolls without
   * slipping (a metre of travel is 1 / r radians). Returns true when it was put somewhere else.
   */
  private turnBall(world: World): boolean {
    const b = world.ball;
    const last = this.ballLast;
    const mx = b.x - last.x;
    const mz = -(b.y - last.y);
    const dist = Math.hypot(mx, mz);
    const cut = !this.ballSeen || Math.hypot(dist, b.z - last.z) > 1.5;
    const spin = this.ballSpin;
    const r = BALL_DRAW_RADIUS;
    if (cut || world.dead) spin.set(0, 0, 0);
    else if (b.owner < 0) spin.set(b.wx, b.wz, -b.wy).multiplyScalar(SIM.dt);
    else if (b.z - SIM.ball.radius < 0.05) spin.set(mz / r, 0, -mx / r);
    else spin.set(0, 0, 0);
    const angle = spin.length();
    if (angle > 1e-6) this.ball.quaternion.premultiply(this.ballTurn.setFromAxisAngle(this.tmp.copy(spin).divideScalar(angle), angle)).normalize();
    last.x = b.x;
    last.y = b.y;
    last.z = b.z;
    this.ballSeen = true;
    return cut;
  }

  /** One frame into the replay's memory: what this step looks like. Allocates nothing. */
  private record(world: World, ballCut: boolean): void {
    const rec = this.recorder;
    if (!rec) return;
    if (this.recordedWorld !== world) {
      rec.clear();
      this.recordedWorld = world;
      this.picture.rigs = this.bodies.feed.rigs;
      this.picture.keeper = (i) => world.players[i]!.keeper.side !== 0;
    } else if (world.steps !== this.recordedStep + 1) rec.gap();
    this.recordedStep = world.steps;
    const p = this.picture;
    const ball = p.ball as Float64Array;
    const inHands = this.inHands(world);
    if (inHands) ball.set(this.handsAt);
    else {
      ball[0] = world.ball.x;
      ball[1] = world.ball.y;
      ball[2] = world.ball.z;
      for (const net of this.nets) net.pocket(world.ball, ball);
    }
    this.ball.quaternion.toArray(p.ballTurn as Float64Array);
    this.ballSpin.toArray(p.ballSpin as Float64Array);
    p.ballCut = ballCut;
    p.time = world.time;
    p.moodHome = this.crowd.mood.home;
    p.moodAway = this.crowd.mood.away;
    const net = this.nets[0].moving ? 0 : this.nets[1].moving ? 1 : -1;
    p.netSide = net < 0 ? 0 : net === 0 ? -1 : 1;
    p.net = net < 0 ? null : this.nets[net as 0 | 1].shape;
    p.kicker = world.lastKick.step === world.steps - 1 ? world.lastKick.player : -1;
    rec.push(p);
    this.referee.remember(rec.newest);
  }

  /** Who is drawn: the realistic players or the classic ones, and the realistic squad itself (the speed test and the picture tools). */
  get players(): { style: 'realistic' | 'classic'; settled: boolean; squad: PlayerBodies['realistic'] } {
    return { style: this.bodies.style, settled: this.bodies.settled, squad: this.bodies.realistic };
  }

  /** The motion skeletons of the bodies, for the replay's cameras. */
  get skeletons() {
    return this.bodies.skeletons;
  }

  /** Whoever played the ball last (the scorer, when it has just gone in), or -1. */
  get lastToucher(): number {
    return this.bodies.feed.lastToucher;
  }

  /**
   * Adds `steps` frames to the memory after its last one, for a goal scored as the half ends: the match has no more steps to give, so the ball
   * runs on into the net by itself and everybody comes to a stop. Drawing only; the match is not touched.
   */
  carryOn(side: -1 | 1, steps: number): void {
    const rec = this.recorder;
    const from = this.replayFrame;
    if (!rec || !from || rec.newest < rec.oldest + 1) return;
    const end = rec.newest;
    const a = [0, 0, 0];
    const v = from.rigs.map((_, i) => {
      rec.hipsAt(i, end - 1, a);
      const x = a[0]!, y = a[1]!;
      rec.hipsAt(i, end, a);
      const vx = a[0]! - x, vy = a[1]! - y;
      return Math.hypot(vx, vy) < 0.3 ? [vx, vy] : [0, 0];
    });
    rec.ballAt(end - 1, a);
    const b = { x: a[0]!, y: a[1]!, z: a[2]!, vx: 0, vy: 0, vz: 0, inNet: side };
    rec.ballAt(end, a);
    const dt = SIM.dt;
    Object.assign(b, { vx: (a[0]! - b.x) / dt, vy: (a[1]! - b.y) / dt, vz: (a[2]! - b.z) / dt, x: a[0]!, y: a[1]!, z: a[2]! });
    rec.sample(end, from);
    const goal = SIM.goal;
    const r = SIM.ball.radius;
    const net = this.nets[side === -1 ? 0 : 1];
    const rigs = from.rigs.map((rig) => Object.assign(rig, { reset: false }));
    const keepers = from.rigs.map((_, i) => rec.keeper(i, end));
    const p: StepPicture = { ...this.picture, rigs, keeper: (i) => keepers[i]!, ball: new Float64Array(3), ballTurn: from.ballTurn, ballSpin: [0, 0, 0], ballCut: false, kicker: -1 };
    const was = this.netsStill;
    for (let n = 0; n < steps; n++) {
      b.vz -= SIM.ball.gravity * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.z += b.vz * dt;
      const back = SIM.pitch.length / 2 + goal.depth - r;
      if (b.x * side > back) [b.x, b.vx] = [back * side, -0.12 * b.vx];
      if (Math.abs(b.y) > goal.width / 2 - r) [b.y, b.vy] = [Math.sign(b.y) * (goal.width / 2 - r), -0.12 * b.vy];
      if (b.z > goal.height - r) [b.z, b.vz] = [goal.height - r, 0];
      if (b.z < r) [b.z, b.vz] = [r, -0.4 * b.vz];
      if (!was) net.step(b as Parameters<GoalNet['step']>[0], false);
      rigs.forEach((rig, i) => {
        const k = 0.94 ** n;
        rig.pose.rootPos[0]! += v[i]![0]! * k;
        rig.pose.rootPos[1]! += v[i]![1]! * k;
      });
      (p.ball as Float64Array).set([b.x, b.y, b.z]);
      net.pocket(b, p.ball as Float64Array);
      p.time = from.time + (n + 1) * dt;
      p.moodHome = from.moodHome + (Math.max(from.moodHome, side > 0 ? 1 : 0) - from.moodHome) * (n / steps);
      p.moodAway = from.moodAway;
      p.net = net.moving ? net.shape : null;
      p.netSide = p.net ? side : 0;
      rec.push(p);
    }
    net.step(b as Parameters<GoalNet['step']>[0], true);
  }

  /** Gets the close cameras' shaders ready while the match camera still shows the goal, so the cut to them does not stall. */
  /** May a goal be shown close up? Brings the realistic players in if they are waiting (src/render/players.ts). */
  closeUpsReady(): boolean {
    return this.bodies.readyForCloseUps();
  }

  warmClose(): void {
    this.film.warm(this.graphics.level, [this.closeBall, this.nets[0].ropes], this.closeCamera, this.scene);
  }

  /** The next live frame starts with the match camera already where it wants to be. */
  snapCamera(): void {
    this.snap = true;
    this.lowCamera.clear();
  }

  /**
   * Draws a moment of the recording from a close camera (simulation axes). `hand`: seconds for the hand-held drift, or -1 for a camera that
   * stands still. Nothing of the match display is drawn: no rings, arrows or marks.
   */
  drawRecorded(moment: number, v: View, hand: number): void {
    const rec = this.recorder;
    const frame = this.replayFrame;
    if (!rec || !frame) return;
    // what these frames cost says nothing about live play: the level Auto has chosen stays
    this.graphics.resetSample();
    this.updateResolution();
    const level = this.graphics.level;
    if (!this.close) {
      this.close = true;
      this.ball.visible = false;
      this.closeBall.visible = true;
      for (const f of this.figures) f.power.visible = f.stamina.visible = f.track.visible = false;
      for (const a of this.arrows) a.visible = false;
      for (const m of this.marks) m.mesh.visible = false;
      for (const e of this.edgeMarkers) e.style.display = 'none';
      this.aimMark.hide();
      this.lowCamera.clear();
    }
    rec.sample(moment, frame);
    this.bodies.applyFrame(frame, (i) => rec.keeper(i, moment));
    this.referee.applyRecorded(moment, rec.oldest, rec.newest);
    const [bx, by, bz] = frame.ball as unknown as [number, number, number];
    this.closeBall.position.set(bx, bz, -by);
    this.closeBall.quaternion.fromArray(frame.ballTurn);
    this.placeShadow(bx, by, bz);
    for (const [i, side] of [-1, 1].entries()) this.nets[i as 0 | 1].close(frame.netSide === side ? frame.net : this.nets[i as 0 | 1].rest);

    const cam = this.closeCamera;
    cam.aspect = this.camera.aspect;
    cam.fov = v.fov * (cam.aspect < 1.6 ? (1.6 / cam.aspect) ** 0.7 : 1);
    cam.updateProjectionMatrix();
    const turn = aim(v, cam.aspect);
    if (hand >= 0) {
      handheld(hand, v.fov, 1.3, this.drift);
      turn.yaw += this.drift.yaw;
      turn.pitch += this.drift.pitch;
    }
    cam.position.set(v.x, v.z, -v.y);
    cam.lookAt(v.x + Math.cos(turn.yaw) * Math.cos(turn.pitch), v.z + Math.sin(turn.pitch), -(v.y + Math.sin(turn.yaw) * Math.cos(turn.pitch)));

    this.stadium(level);
    this.blades(level);
    this.crowd.show(frame.moodHome, frame.moodAway, frame.time, level);
    this.boards(frame.time);
    const focus = Math.max(0.4, project(v, cam.aspect, [v.fx, v.fy, v.fz])[2]);
    this.film.draw(this.scene, cam, level, { focus, blur: v.blur });
  }
  private readonly drift = { yaw: 0, pitch: 0 };

  /** Back to live play: the live ball and nets, and no camera move from where the match camera was left. */
  private leaveClose(): void {
    this.close = false;
    this.ball.visible = true;
    this.closeBall.visible = false;
    for (const net of this.nets) net.close(null);
    this.film.rest();
  }

  private placeShadow(x: number, y: number, z: number): void {
    const h = Math.max(0, z - SIM.ball.radius);
    this.shadow.position.set(x, 0.03, -y);
    const s = 1 + Math.min(h, 6) * 0.08;
    this.shadow.scale.set(s, s, s);
    (this.shadow.material as THREE.MeshBasicMaterial).opacity = Math.max(0.16, 0.86 - h * 0.23);
  }

  /** How far player `i`'s arms-wide celebration is in, 0..1. */
  celebrationWeight(i: number): number {
    return this.bodies.celebrationWeight(i);
  }

  /** Milliseconds per frame spent in the movement solvers and in copying their poses onto the bodies. */
  motionStats(): MotionStats {
    return this.bodies.stats();
  }

  /**
   * Call once per frame. `dt` is the real frame time in seconds. `view` is given in a match: the rings, the arrows, the camera
   * and the edge markers then follow the players the humans control, not every active player.
   */
  draw(world: World, dt: number, view?: StageView): void {
    if (this.close) this.leaveClose();
    // Manually stepped screenshot frames use a synthetic 0.25 s delta.
    const live = dt <= 0.1 && document.timeline.currentTime != null && !document.hidden;
    if (live) this.graphics.sample(Number(document.timeline.currentTime));
    this.updateResolution();
    this.matchView = view !== undefined;
    // who each figure (ring set, arrow, edge marker) belongs to: practice, the controller's player; a match, the human's controlled one
    const owners = this.figures.map((_, f) => (view ? (view.controlled[f] ?? -1) : (world.players[f]?.active ? f : -1)));

    // figures
    this.figures.forEach((f, h) => {
      const idx = owners[h] ?? -1;
      const p = world.players[idx];
      const arrow = this.arrows[h];
      if (!p || !p.active) {
        f.stamina.visible = false;
        f.track.visible = false;
        f.power.visible = false;
        if (arrow) arrow.visible = false;
        return;
      }
      f.stamina.visible = true;
      f.track.visible = true;
      f.track.position.set(p.x, 0.035, -p.y);
      f.stamina.position.set(p.x, 0.04, -p.y);
      f.power.position.set(p.x, 0.05, -p.y);
      if (arrow) {
        arrow.visible = this.matchView;
        arrow.position.set(p.x, p.height + 0.62 + 0.07 * Math.sin(performance.now() / 160 + h), -p.y);
      }

      const ps = Math.round(p.power * RING_STEPS);
      f.power.visible = ps > 0;
      if (ps > 0 && ps !== f.lastPower) {
        f.power.geometry = this.ringGeo(this.powerGeos, ps, 0.78, 0.92);
        f.lastPower = ps;
      }
      const ss = Math.max(1, Math.round(p.stamina * RING_STEPS));
      if (ss !== f.lastStamina) {
        f.stamina.geometry = this.ringGeo(this.staminaGeos, ss, STAMINA_IN, STAMINA_OUT);
        f.lastStamina = ss;
      }
      f.staminaMat.color.setHex(p.exhausted ? 0xff5a4a : p.stamina < 0.3 ? 0xffb347 : 0x5ee08a);
    });

    // the bodies (their poses were made step by step in `afterStep`)
    this.bodies.apply(world);
    this.referee.apply();

    // the pass-target marks: under the teammate each button's pass would go to (a Through or a Long to the same man as the Pass has no mark of its own)
    const t = performance.now();
    for (const m of this.marks) {
      const pt = view?.passTargets?.[m.human];
      const want = pt ? pt[m.kind] : -1;
      const same = m.kind !== 'pass' && pt !== undefined && want === pt.pass;
      const q = world.players[want];
      const show = this.matchView && want >= 0 && !same && q !== undefined && q.active;
      m.mesh.visible = show;
      m.player = show ? want : -1;
      if (show && q) {
        m.mesh.position.set(q.x, 0, -q.y);
        const pulse = 1 + 0.06 * Math.sin(t / 180 + m.human);
        m.mesh.scale.set(pulse, 1, pulse);
      }
    }

    // ball and its shadow; a throw-in taker's ball is between his hands, and so is the one a keeper holds
    const b = world.ball;
    const inHands = this.inHands(world);
    if (inHands) this.ball.position.set(this.handsAt[0]!, this.handsAt[2]!, -this.handsAt[1]!);
    else this.ball.position.set(b.x, b.z, -b.y);
    // (how it turns is worked out step by step in `turnBall`)
    if (inHands) this.placeShadow(this.handsAt[0]!, this.handsAt[1]!, this.handsAt[2]!);
    else this.placeShadow(b.x, b.y, b.z);

    // Camera. Target: the ball and the centre of what must be shown, two to one towards the ball (practice: every active
    // player; a match: the players the humans control). It must always show the ball and those players: if something would
    // leave the safe frame (10 percent in from each edge) the camera pulls back, up to the whole pitch, and eases back in
    // when everyone is close again. The inside-the-screen rule is hard, the easing is not. A match has its own camera (`matchCamera`).
    const act = owners.map((i) => world.players[i]).filter((p): p is NonNullable<typeof p> => p !== undefined && p.active);
    if (view) this.updatePose(world, dt);
    this.zoomMax = this.wholePitchZoom();
    if (view) this.matchCamera(world, dt, act, owners, view);
    else {
      let cx = b.x;
      let cy = b.y;
      if (act.length > 0) {
        cx = (BALL_WEIGHT * b.x + act.reduce((a, p) => a + p.x, 0) / act.length) / (BALL_WEIGHT + 1);
        cy = (BALL_WEIGHT * b.y + act.reduce((a, p) => a + p.y, 0) / act.length) / (BALL_WEIGHT + 1);
      }
      const lim = SIM.pitch.length / 2 - 12;
      const wantX = THREE.MathUtils.clamp(cx, -lim, lim);
      const wantZ = -cy * 0.7;
      const kPan = this.snap ? 1 : 1 - Math.exp(-dt * 4);
      this.camX += (wantX - this.camX) * kPan;
      this.camZ += (wantZ - this.camZ) * kPan;
      const points = [new THREE.Vector3(b.x, b.z, -b.y), ...act.map((p) => new THREE.Vector3(p.x, 0.9, -p.y))];
      const safe = this.zoomToFit(points, SAFE_MARGIN, this.camX, this.camZ, this.zoomMax, 1);
      const hard = this.zoomToFit(points, HARD_MARGIN, this.camX, this.camZ, this.zoomMax);
      // out fast (it must not lose anybody), in slowly
      const rate = safe > this.zoom ? 10 : 1.5;
      this.zoom += (safe - this.zoom) * (this.snap ? 1 : 1 - Math.exp(-dt * rate));
      this.snap = false;
      this.zoom = THREE.MathUtils.clamp(Math.max(this.zoom, hard), 1, this.zoomMax);
    }
    this.pose(this.camX, this.camZ, this.zoom);
    if (view) this.tipOverApron(dt);
    this.setPiece(world, dt, view);
    if (this.flyover) this.flyOver();
    this.updateEdgeMarkers(world, owners);

    this.stadium(this.graphics.level);
    this.blades(this.graphics.level);
    if (this.crowd.mood.time !== world.time) this.crowd.step(world); // steps that were not fed to the drawing
    this.crowd.show(this.crowd.mood.home, this.crowd.mood.away, world.time, this.graphics.level);
    this.boards(world.time);
    this.film.draw(this.scene, this.camera, this.graphics.level);
    if (live) this.graphics.drawn();
  }

  // ------------------------------------------------------------------ penalties and free kicks near goal, and the ball in a keeper's hands

  /**
   * The match camera, at the chosen angle (src/render/camera-rig.ts; 'tv' is the broadcast main camera on its platform at halfway). It follows
   * the ball and the players the humans control, two to one towards the ball, with a soft lag, and looks ahead in the attacking direction of
   * the side on the ball. It widens only as much as it must: at once for the ball and the controlled players (the hard rule: they are never
   * off screen), slowly and only so far for the teammates a pass would go to now, the goal when the ball is near it, and for a throw-in's
   * taker and the pitch he throws into, or a corner's goalmouth. It comes back in slowly, and not at all for a change too small to see, so it
   * never pumps. Everybody else may be out of the picture: 8 to 14 players are on screen in open play (PRD section 7).
   */
  private matchCamera(world: World, dt: number, act: readonly World['players'][number][], owners: readonly number[], view: StageView): void {
    const b = world.ball;
    const rig = RIGS[this.angle];
    const base = Math.min(this.cameraZoom, this.zoomMax);
    const ease = (rate: number) => (this.snap ? 1 : 1 - Math.exp(-dt * rate));
    let cx = b.x;
    let cy = b.y;
    if (act.length > 0) {
      cx = (BALL_WEIGHT * b.x + act.reduce((a, p) => a + p.x, 0) / act.length) / (BALL_WEIGHT + 1);
      cy = (BALL_WEIGHT * b.y + act.reduce((a, p) => a + p.y, 0) / act.length) / (BALL_WEIGHT + 1);
    }
    // look ahead: towards the goal the side on the ball attacks (away from its keeper's goal), and where the ball is going
    const owner = world.players[b.owner];
    if (owner) this.leadTeam = owner.team;
    const keeper = world.players.find((p) => p.team === this.leadTeam && p.keeper.side !== 0);
    const attack = keeper ? -keeper.keeper.side : 0;
    const clampM = THREE.MathUtils.clamp;
    const wantLeadX = world.dead ? 0 : clampM(attack * LEAD_AHEAD * (owner ? 1 : 0.5) + b.vx * LEAD_TRAVEL, -LEAD_MOST, LEAD_MOST);
    const wantLeadY = world.dead ? 0 : clampM(b.vy * LEAD_TRAVEL, -4, 4);
    this.leadX += (wantLeadX - this.leadX) * ease(LEAD_RATE);
    this.leadY += (wantLeadY - this.leadY) * ease(LEAD_RATE);
    const lim = rig.reach;
    // the camera behind play follows the hindmost of the ball and the controlled players along the pitch (the rest are ahead of it, in the
    // picture), so defending in front of the goal behind it does not pull it back into the stand
    if (rig.along) {
      cx = b.x;
      for (const p of act) if ((p.x - cx) * this.homeDir < 0) cx = p.x;
    }
    // (the camera behind play may follow the ball nearly to the goal behind it: it stands in the first rows of that end, looking out)
    const back = rig.along ? SIM.pitch.length / 2 - 4 : lim;
    const wantX = this.homeDir > 0 ? clampM(cx + this.leadX * rig.lead, -back, lim) : clampM(cx + this.leadX * rig.lead, -lim, back);
    const wantZ = -(cy + this.leadY) * rig.across;
    // a critically damped spring, not an ease: when what it follows jumps (a switch of player, a turnover) it speeds up and slows down
    // smoothly instead of starting off at full speed
    if (this.snap) {
      this.camX = wantX;
      this.camZ = wantZ;
      this.panV.set(0, 0);
    } else {
      const w = MATCH_PAN_SPRING;
      const h = Math.min(dt, 0.1);
      for (const [k, want] of [[0, wantX], [1, wantZ]] as const) {
        const x = k === 0 ? this.camX : this.camZ;
        let v = k === 0 ? this.panV.x : this.panV.y;
        // (exact for one step of a critically damped spring, whatever the frame time)
        const e = Math.exp(-w * h);
        const d = x - want;
        const c = v + w * d;
        const nx = want + (d + c * h) * e;
        v = (c - w * (d + c * h)) * e;
        if (k === 0) { this.camX = nx; this.panV.x = v; } else { this.camZ = nx; this.panV.y = v; }
      }
    }

    const at = (x: number, y: number, z: number) => new THREE.Vector3(x, z, -y);
    // the hard rule: the ball, and the controlled players head to foot, not only their middles
    const must = this.framePoints;
    must.length = 0;
    const include = (x: number, y: number, z: number): void => {
      const point = (this.framePool[must.length] ??= new THREE.Vector3());
      must.push(point.set(x, z, -y));
    };
    include(b.x, b.y, b.z);
    for (const p of act) {
      include(p.x, p.y, 0.1);
      include(p.x, p.y, p.height + 0.15);
    }
    const wanted = [...must];
    // a throw-in: the taker (the one the ball is kept for, else the man nearest it) and the pitch he throws into; a corner: the goalmouth too
    const W = SIM.pitch.width / 2;
    const L = SIM.pitch.length / 2;
    if (world.dead && Math.abs(b.y) > W - 1) {
      let taker = world.players[world.restartLock?.taker ?? -1] ?? null;
      if (!taker) for (const p of world.players) if (p.active && (!taker || Math.hypot(p.x - b.x, p.y - b.y) < Math.hypot(taker.x - b.x, taker.y - b.y))) taker = p;
      if (taker && Math.hypot(taker.x - b.x, taker.y - b.y) < 30) wanted.push(at(taker.x, taker.y, 1.8), at(taker.x, taker.y, 0));
      wanted.push(at(b.x, b.y - Math.sign(b.y) * 14, 0));
      if (Math.abs(b.x) > L - 2) wanted.push(at(Math.sign(b.x) * (L - 11), 0, 0), at(Math.sign(b.x) * L, -SIM.goal.width / 2, 0), at(Math.sign(b.x) * L, SIM.goal.width / 2, 0));
    }
    // the teammates a pass from a human's player on the ball would go to now
    const options: THREE.Vector3[] = [];
    owners.forEach((c, h) => {
      if (c < 0 || b.owner !== c) return;
      const pt = view.passTargets?.[h];
      for (const i of pt ? [pt.pass, pt.through] : []) {
        const q = world.players[i];
        if (q && q.active && Math.hypot(q.x - b.x, q.y - b.y) < 35) options.push(at(q.x, q.y, 0.9));
      }
    });
    // a side camera with the ball near a goal keeps that goal's mouth in the picture, as far as the widening for options goes
    if (!rig.along && Math.abs(b.x) > L - 15) {
      const line = Math.sign(b.x) * (L + SIM.goal.depth);
      options.push(at(line, -SIM.goal.width / 2, 0), at(line, SIM.goal.width / 2, SIM.goal.height));
    }
    const safe = Math.max(base, this.zoomToFit(wanted, SAFE_MARGIN, this.camX, this.camZ, this.zoomMax, base));
    const optionsWant = options.length ? Math.min(base * OPTIONS_WIDEN, this.zoomToFit([...wanted, ...options], 0.06, this.camX, this.camZ, this.zoomMax, base)) : base;
    if (this.snap || this.optionsZoom === 0) this.optionsZoom = optionsWant;
    this.optionsZoom += (optionsWant - this.optionsZoom) * ease(OPTIONS_RATE);
    const want = Math.max(safe, this.optionsZoom);
    const hard = this.zoomToFit(must, HARD_MARGIN, this.camX, this.camZ, this.zoomMax, Math.min(base, this.zoom));
    // out fast for the ball and the controlled players, gently for the rest; in slowly, and not for a change too small to see. A new Near /
    // Normal / Far setting is reached the same way: out quickly, in slowly.
    if (this.snap) this.zoom = want;
    else if (want > this.zoom) this.zoom += (want - this.zoom) * ease(safe > this.zoom ? 8 : 2.5);
    else if (want < this.zoom * 0.97) this.zoom += (want - this.zoom) * ease(1.2);
    this.snap = false;
    this.zoom = Math.min(Math.max(this.zoom, hard), this.zoomMax);
  }

  private lens(fov: number): void {
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  /** The ball is in somebody's hands: a throw-in taker's or a goalkeeper's. Where, into `handsAt`. */
  private inHands(world: World): boolean {
    return this.bodies.feed.heldBall(world, this.handsAt) || this.bodies.handsPosition(world, this.handsAt);
  }

  /**
   * A side camera far out (Far, or play on the near touchline) would show a band of empty dark ground below the near touchline: it tips up a
   * little (at most 6 degrees) so the bottom of the picture ends just past the line. Eased, so it never jumps, and never so far that the ball
   * or a controlled player leaves the frame (those come first). The camera behind play, and a change of angle, have none.
   */
  private tipOverApron(dt: number): void {
    const cam = this.camera;
    if (RIGS[this.angle].along || this.angleMove < 1) {
      this.apronTilt = 0;
      return;
    }
    const pitch = cam.rotation.x;
    let want = 0;
    if (cam.position.z > 37) {
      const down = Math.atan2(cam.position.y, cam.position.z - 37);
      want = THREE.MathUtils.clamp(THREE.MathUtils.degToRad(cam.fov / 2) - down - pitch, 0, 0.105);
    }
    const tip = (t: number): void => {
      cam.rotation.x = pitch + t;
      cam.updateMatrixWorld();
    };
    // the most it may tip with the ball and the controlled players still inside the frame
    let allowed = Math.max(want, this.apronTilt);
    tip(allowed);
    if (allowed > 0 && !allInside(cam, this.framePoints, HARD_MARGIN)) {
      let lo = 0;
      let hi = allowed;
      for (let i = 0; i < 8; i++) {
        const mid = (lo + hi) / 2;
        tip(mid);
        if (allInside(cam, this.framePoints, HARD_MARGIN)) lo = mid;
        else hi = mid;
      }
      allowed = lo;
    }
    this.apronTilt = Math.min(allowed, this.apronTilt + (want - this.apronTilt) * (1 - Math.exp(-Math.min(dt, 0.25) * 3)));
    tip(this.apronTilt);
  }

  /**
   * The low camera behind the kicker and the aim mark (src/render/aim-camera.ts, aim-mark.ts). Runs after the match camera has been placed, and
   * moves it from there; with nothing to show it leaves it alone.
   */
  private setPiece(world: World, dt: number, view?: StageView): void {
    const now = view?.setPiece ?? null;
    if (now) this.lastTaker = now.taker;
    const cam = this.camera;
    const m = this.matchPlace;
    m.x = cam.position.x;
    m.y = -cam.position.z;
    m.z = cam.position.y;
    // where the match camera looks, and its lens: the low camera leaves from there and comes back to it, whatever the angle
    const pose = this.poseNow();
    m.tx = this.camX + pose.aim.x * this.zoom;
    m.ty = -(this.camZ + pose.aim.z * this.zoom);
    m.tz = 0;
    m.fov = pose.fov;
    const taken = world.lastKick.player === this.lastTaker && world.steps - world.lastKick.step < 60;
    const at = view ? this.lowCamera.frame(dt, now, taken, world.ball, world.players, m, cam.aspect) : null;
    if (!view) this.lowCamera.clear();
    if (at) {
      this.lens(lensFov(at.fov, cam.aspect));
      cam.position.set(at.x, at.z, -at.y);
      cam.lookAt(at.tx, at.tz, -at.ty);
      cam.updateMatrixWorld();
    }
    const near = this.lowCamera.weight;
    if (near > 0.25) {
      // the match display's marks at his feet and over his head would stand in front of the goal here
      for (const a of this.arrows) a.visible = false;
      for (const f of this.figures) f.stamina.visible = f.track.visible = false;
      // (his power is on the mark; when that is a secret it stays at his feet)
      if (now?.aim?.show !== 'secret' && now?.aim?.show !== 'faint') for (const f of this.figures) f.power.visible = false;
    }
    const aim = now?.aim ?? null;
    const goal = aim ? this.onScreen((now!.goalSide * SIM.pitch.length) / 2, aim.y, aim.z) : null;
    const wall = aim?.wall ? this.onScreen(aim.wall.x, aim.wall.y, aim.wall.z) : null;
    const human = Math.max(0, now ? (now.takerHuman >= 0 ? now.takerHuman : now.keeperHuman) : 0);
    this.aimMark.frame(dt, now, near, goal, wall, `#${(this.colours[human] ?? 0xffffff).toString(16).padStart(6, '0')}`, human === 0 && (view?.keys ?? false));
  }

  /** A point of the pitch on the screen (simulation axes), and how many pixels a metre is there; null behind the camera. */
  private onScreen(x: number, y: number, z: number): MarkPoint | null {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.tmp.set(x, z, -y).project(this.camera);
    if (this.tmp.z > 1) return null;
    const px = ((this.tmp.x + 1) / 2) * w;
    const py = ((1 - this.tmp.y) / 2) * h;
    const away = this.tmp.set(x, z, -y).sub(this.camera.position).length();
    return { x: px, y: py, metre: h / (2 * Math.tan((this.camera.fov * Math.PI) / 360) * Math.max(0.5, away)) };
  }

  /** What the low camera and the aim mark show (for the headless pictures and tests). */
  setPieceState() {
    return { weight: this.lowCamera.weight, mark: this.aimMark.state(), camera: { x: this.camera.position.x, y: -this.camera.position.z, z: this.camera.position.y, fov: this.camera.fov } };
  }

  dispose(): void {
    this.aimMark.dispose();
    for (const m of this.edgeMarkers) m.remove();
    for (const a of this.arrows) a.removeFromParent();
    this.bodies.dispose();
    this.referee.dispose();
    this.film.dispose();
    this.graphics.dispose();
    this.renderer.dispose();
  }
}
