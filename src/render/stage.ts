/**
 * The three.js scene: pitch, goals, players, ball, camera, light. Reads the simulation, never changes it.
 * The players are the Milestone 2 bodies (src/render/players.ts); the rings at their feet and the ball stay simple shapes.
 */
import * as THREE from 'three';
import { Graphics } from '../ui/graphics';
import { SIM } from '../sim/config';
import type { World } from '../sim/world';
import type { CharacterLook } from './character';
import { PLAYER_LOOKS } from './kits';
import { PlayerBodies, type MotionStats } from './players';
import { BALL_DRAW_RADIUS, BALL_SHADOW_RADIUS, buildBall, buildGoal, pitchMarkings } from './field';

const PX_PER_M = 16;
const MARGIN = 6; // metres of grass around the lines in the texture
const COLOURS = [0x3b82f6, 0xef4444];

/**
 * Night-match light, the same as the review page: one floodlight high up (the only light that casts shadows), a weaker
 * one from the opposite side, a back light for the silhouette, and a soft sky and grass fill.
 */
const KEY_DIR = new THREE.Vector3(0.55, 1.25, 0.6).normalize();
const FILL_DIR = new THREE.Vector3(-0.6, 1.0, -0.5).normalize();
const RIM_DIR = new THREE.Vector3(-0.2, 0.9, -1.0).normalize();
const LIGHT_DISTANCE = 40;
const SHADOW_MAP = 2048;
/** Half-widths (m) the shadow box can take: the smallest that holds every active player, so the shadows stay sharp up close. */
const SHADOW_HALVES = [6, 9, 14, 22, 34, 52, 80] as const;

/** The camera sits CAM_H high and CAM_D back from the point it looks at, both multiplied by the zoom (pull-back). */
const CAM_H = 22;
const CAM_D = 36;
/** Everything must stay this far (share of the screen) in from each screen edge; past that the camera pulls back. */
const SAFE_MARGIN = 0.1;
/** The hard rule: the ball and every active player are inside the screen, always, even when the camera is catching up. */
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

/** The closest the match camera gets (1 = the practice view, the one the wide match view starts from). */
const MATCH_MIN_ZOOM = 1;
/** The match camera follows the ball a little slower than practice's, so a long pass or a shot does not whip it round. */
const MATCH_PAN_RATE = 3;

function pitchTexture(): THREE.CanvasTexture {
  const L = SIM.pitch.length;
  const W = SIM.pitch.width;
  const cw = Math.round((L + MARGIN * 2) * PX_PER_M);
  const ch = Math.round((W + MARGIN * 2) * PX_PER_M);
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('2d canvas not available');
  // stripes
  const stripes = 14;
  const stripeW = cw / stripes;
  for (let i = 0; i < stripes; i++) {
    g.fillStyle = i % 2 === 0 ? '#2f7a3a' : '#35863f';
    g.fillRect(i * stripeW, 0, stripeW + 1, ch);
  }
  // markings: every line, arc and spot comes from src/render/field.ts, in metres by the Laws
  const X = (m: number) => (m + L / 2 + MARGIN) * PX_PER_M;
  const Y = (m: number) => (W / 2 - m + MARGIN) * PX_PER_M; // sim +y is up the canvas
  const marks = pitchMarkings();
  g.strokeStyle = 'rgba(255,255,255,0.92)';
  g.lineWidth = Math.max(2, marks.lineWidth * PX_PER_M);
  g.fillStyle = 'rgba(255,255,255,0.92)';
  for (const r of marks.rects) g.strokeRect(X(r.x0), Y(r.y1), (r.x1 - r.x0) * PX_PER_M, (r.y1 - r.y0) * PX_PER_M);
  for (const l of marks.lines) {
    g.beginPath();
    g.moveTo(X(l.x0), Y(l.y0));
    g.lineTo(X(l.x1), Y(l.y1));
    g.stroke();
  }
  for (const a of marks.arcs) {
    g.beginPath();
    g.arc(X(a.cx), Y(a.cy), a.r * PX_PER_M, -a.to, -a.from); // the canvas has y down, so the angles flip sign
    g.stroke();
  }
  for (const sp of marks.spots) {
    g.beginPath();
    g.arc(X(sp.x), Y(sp.y), sp.r * PX_PER_M, 0, Math.PI * 2);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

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
  private readonly graphics: Graphics;
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly figures: Figure[] = [];
  private bodies: PlayerBodies;
  private readonly arrows: THREE.Mesh[] = [];
  /** Pass-target marks: for each human, one per button (pass, through, long). */
  private readonly marks: { mesh: THREE.Group; kind: DrawnMarker['kind']; human: number; player: number }[] = [];
  private readonly handsAt = new Float64Array(3);
  private matchView = false;
  private readonly key: THREE.DirectionalLight;
  private readonly fill: THREE.DirectionalLight;
  private readonly rim: THREE.DirectionalLight;
  private shadowHalf = 0;
  private readonly ball: THREE.Mesh;
  private readonly shadow: THREE.Mesh;
  private readonly ballTurn = new THREE.Quaternion();
  private readonly ballLast = { x: 0, y: 0 };
  private ballSeen = false;
  private readonly powerGeos: (THREE.RingGeometry | null)[] = new Array<THREE.RingGeometry | null>(RING_STEPS + 1).fill(null);
  private readonly staminaGeos: (THREE.RingGeometry | null)[] = new Array<THREE.RingGeometry | null>(RING_STEPS + 1).fill(null);
  private camX = 0;
  private camZ = 0;
  private zoom = 1;
  private zoomMax = 3;
  private readonly tmp = new THREE.Vector3();
  private readonly edgeMarkers: HTMLDivElement[] = [];

  constructor(
    private readonly canvas: HTMLCanvasElement,
    looks: readonly CharacterLook[] = PLAYER_LOOKS,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.graphics = new Graphics();
    this.renderer.setClearColor(0x080b10);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.5, 400);

    this.scene.add(new THREE.HemisphereLight(0xb8c8e8, 0x2c4a30, 0.9));
    this.key = new THREE.DirectionalLight(0xfff3e2, 2.4);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
    this.key.shadow.radius = 3;
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.015;
    this.fill = new THREE.DirectionalLight(0xdfe7ff, 0.75);
    this.rim = new THREE.DirectionalLight(0xe8f0ff, 0.6);
    this.scene.add(this.key, this.key.target, this.fill, this.fill.target, this.rim, this.rim.target);
    this.aimLights(0, 0, SHADOW_HALVES[SHADOW_HALVES.length - 1]!);

    // surround and pitch
    const surround = new THREE.Mesh(new THREE.PlaneGeometry(400, 300), new THREE.MeshBasicMaterial({ color: 0x0c1118 }));
    surround.rotation.x = -Math.PI / 2;
    surround.position.y = -0.05;
    this.scene.add(surround);
    const pitch = new THREE.Mesh(
      new THREE.PlaneGeometry(SIM.pitch.length + MARGIN * 2, SIM.pitch.width + MARGIN * 2),
      new THREE.MeshBasicMaterial({ map: pitchTexture() }),
    );
    pitch.rotation.x = -Math.PI / 2;
    this.scene.add(pitch);

    // The pitch takes no light (it is a flat picture), so the players' shadows fall on a clear plane just above it.
    const catcher = new THREE.Mesh(
      new THREE.PlaneGeometry(SIM.pitch.length + MARGIN * 2, SIM.pitch.width + MARGIN * 2),
      new THREE.ShadowMaterial({ opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    );
    catcher.rotation.x = -Math.PI / 2;
    catcher.position.y = 0.006;
    catcher.renderOrder = -1;
    catcher.receiveShadow = true;
    this.scene.add(catcher);

    this.scene.add(buildGoal(-1), buildGoal(1));

    for (let i = 0; i < 2; i++) this.figures.push(this.buildFigure());
    this.bodies = new PlayerBodies(this.scene, looks);
    for (let i = 0; i < 2; i++) this.arrows.push(this.buildArrow(COLOURS[i] ?? 0xffffff));
    for (let h = 0; h < 2; h++) for (const kind of ['pass', 'through', 'long'] as const) this.marks.push({ mesh: this.buildMark(COLOURS[h] ?? 0xffffff, kind), kind, human: h, player: -1 });

    this.ball = buildBall();
    this.scene.add(this.ball);
    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(BALL_SHADOW_RADIUS, 20),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.6, depthWrite: false }),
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
    this.bodies = new PlayerBodies(this.scene, looks);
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

  /** Put the lights where they shine on (x, z), and the key light's shadow box (half its width `half`, in metres) around it. */
  private aimLights(x: number, z: number, half: number): void {
    const aim = (l: THREE.DirectionalLight, dir: THREE.Vector3): void => {
      l.position.set(x + dir.x * LIGHT_DISTANCE, dir.y * LIGHT_DISTANCE, z + dir.z * LIGHT_DISTANCE);
      l.target.position.set(x, 0.9, z);
    };
    aim(this.key, KEY_DIR);
    aim(this.fill, FILL_DIR);
    aim(this.rim, RIM_DIR);
    if (half !== this.shadowHalf) {
      this.shadowHalf = half;
      const cam = this.key.shadow.camera;
      cam.left = -half;
      cam.right = half;
      cam.top = half;
      cam.bottom = -half;
      cam.near = 4;
      cam.far = LIGHT_DISTANCE + half + 10;
      cam.updateProjectionMatrix();
    }
  }

  /**
   * The light follows what the camera must show (the active players in practice; the ball and the controlled players in a
   * match), and its shadow box is the smallest step that holds all of them with room round them (a match: 12 m, so the players
   * near the ball keep their shadows; the far ones may lose them).
   */
  private updateLights(points: readonly { x: number; z: number }[], room: number): void {
    const n = points.length;
    if (n === 0) return;
    let sx = 0;
    let sz = 0;
    for (const p of points) {
      sx += p.x;
      sz += p.z;
    }
    const cx = sx / n;
    const cz = sz / n;
    let r = 0;
    for (const p of points) r = Math.max(r, Math.hypot(p.x - cx, p.z - cz));
    const need = r + room; // the body, its stretched shadow and a little spare
    const half = SHADOW_HALVES.find((h) => h >= need) ?? SHADOW_HALVES[SHADOW_HALVES.length - 1]!;
    this.aimLights(cx, cz, half);
  }

  private updateResolution(): void {
    const dpr = window.devicePixelRatio || 1;
    const level = this.graphics.level;
    const ratio = level === 'Low' ? Math.min(1, dpr * 0.8) : Math.min(dpr, level === 'Medium' ? 1.25 : 2);
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
  }

  resize(): void {
    this.updateResolution();
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // keep the same horizontal field of view on narrow windows
    this.camera.fov = w / h < 1.6 ? 35 * (1.6 / (w / h)) ** 0.7 : 35;
    this.camera.updateProjectionMatrix();
    this.zoomMax = this.wholePitchZoom();
    this.zoom = Math.min(this.zoom, this.zoomMax);
  }

  // ------------------------------------------------------------------ camera fitting

  private pose(tx: number, tz: number, zoom: number): void {
    this.camera.position.set(tx, CAM_H * zoom, tz + CAM_D * zoom);
    this.camera.lookAt(tx, 0, tz);
    this.camera.updateMatrixWorld();
  }

  /** True when every point is inside the screen, `margin` (a share of the screen) in from each edge. */
  private allInside(points: readonly THREE.Vector3[], margin: number): boolean {
    const lim = 1 - 2 * margin;
    for (const p of points) {
      this.tmp.copy(p).project(this.camera);
      if (this.tmp.z > 1 || Math.abs(this.tmp.x) > lim || Math.abs(this.tmp.y) > lim) return false;
    }
    return true;
  }

  /** The smallest zoom (1 = the normal view) at which every point is inside the frame, or `limit` when nothing fits. */
  private zoomToFit(points: readonly THREE.Vector3[], margin: number, tx: number, tz: number, limit: number): number {
    this.pose(tx, tz, 1);
    if (this.allInside(points, margin)) return 1;
    this.pose(tx, tz, limit);
    if (!this.allInside(points, margin)) return limit;
    let lo = 1;
    let hi = limit;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      this.pose(tx, tz, mid);
      if (this.allInside(points, margin)) hi = mid;
      else lo = mid;
    }
    return hi;
  }

  /** The widest the camera goes: the whole pitch inside the safe frame. */
  private wholePitchZoom(): number {
    const hl = SIM.pitch.length / 2;
    const hw = SIM.pitch.width / 2;
    const corners = [
      new THREE.Vector3(-hl, 0, -hw),
      new THREE.Vector3(hl, 0, -hw),
      new THREE.Vector3(-hl, 0, hw),
      new THREE.Vector3(hl, 0, hw),
    ];
    return Math.max(1.2, this.zoomToFit(corners, SAFE_MARGIN, 0, 0, 8));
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
    // Manually stepped screenshot frames use a synthetic 0.25 s delta.
    if (dt <= 0.1) this.graphics.sample(Number(document.timeline.currentTime));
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

    // ball and its shadow; a throw-in taker's ball is between his hands
    const b = world.ball;
    const inHands = this.bodies.handsPosition(world, this.handsAt);
    if (inHands) this.ball.position.set(this.handsAt[0]!, this.handsAt[2]!, -this.handsAt[1]!);
    else this.ball.position.set(b.x, b.z, -b.y);
    // it turns as it rolls (no slipping: a metre of travel is 1 / r radians); a jump (a restart puts it elsewhere) turns nothing
    if (this.ballSeen) {
      const mx = b.x - this.ballLast.x;
      const mz = -(b.y - this.ballLast.y);
      const dist = Math.hypot(mx, mz);
      if (dist > 1e-6 && dist < 3 && b.z - SIM.ball.radius < 0.05) {
        this.tmp.set(mz, 0, -mx).normalize();
        this.ball.quaternion.premultiply(this.ballTurn.setFromAxisAngle(this.tmp, dist / BALL_DRAW_RADIUS));
      }
    }
    this.ballLast.x = b.x;
    this.ballLast.y = b.y;
    this.ballSeen = true;
    const bx = inHands ? this.handsAt[0]! : b.x;
    const by = inHands ? this.handsAt[1]! : b.y;
    const h = Math.max(0, (inHands ? this.handsAt[2]! : b.z) - SIM.ball.radius);
    this.shadow.position.set(bx, 0.03, -by);
    const s = 1 + Math.min(h, 6) * 0.08;
    this.shadow.scale.set(s, s, s);
    (this.shadow.material as THREE.MeshBasicMaterial).opacity = Math.max(0.25, 0.6 - h * 0.05);

    // Camera. Target: the ball and the centre of what must be shown, two to one towards the ball (practice: every active
    // player; a match: the players the humans control). It must always show the ball and those players: if something would
    // leave the safe frame (10 percent in from each edge) the camera pulls back, up to the whole pitch, and eases back in
    // when everyone is close again. The inside-the-screen rule is hard, the easing is not.
    const act = owners.map((i) => world.players[i]).filter((p): p is NonNullable<typeof p> => p !== undefined && p.active);
    let cx = b.x;
    let cy = b.y;
    if (act.length > 0) {
      cx = (BALL_WEIGHT * b.x + act.reduce((a, p) => a + p.x, 0) / act.length) / (BALL_WEIGHT + 1);
      cy = (BALL_WEIGHT * b.y + act.reduce((a, p) => a + p.y, 0) / act.length) / (BALL_WEIGHT + 1);
    }
    const lim = SIM.pitch.length / 2 - 12;
    const wantX = THREE.MathUtils.clamp(cx, -lim, lim);
    const wantZ = -cy * 0.7;
    const kPan = 1 - Math.exp(-dt * (this.matchView ? MATCH_PAN_RATE : 4));
    this.camX += (wantX - this.camX) * kPan;
    this.camZ += (wantZ - this.camZ) * kPan;

    const points = [new THREE.Vector3(b.x, b.z, -b.y), ...act.map((p) => new THREE.Vector3(p.x, 0.9, -p.y))];
    const floor = this.matchView ? Math.min(MATCH_MIN_ZOOM, this.zoomMax) : 1;
    const safe = Math.max(floor, this.zoomToFit(points, SAFE_MARGIN, this.camX, this.camZ, this.zoomMax));
    const hard = this.zoomToFit(points, HARD_MARGIN, this.camX, this.camZ, this.zoomMax);
    // out fast (it must not lose anybody), in slowly
    const rate = safe > this.zoom ? 10 : 1.5;
    this.zoom += (safe - this.zoom) * (1 - Math.exp(-dt * rate));
    this.zoom = THREE.MathUtils.clamp(Math.max(this.zoom, hard), floor, this.zoomMax);
    this.pose(this.camX, this.camZ, this.zoom);
    this.updateEdgeMarkers(world, owners);

    // the light follows what the camera shows
    this.updateLights(
      this.matchView ? [{ x: this.camX, z: this.camZ }, ...points.map((p) => ({ x: p.x, z: p.z }))] : act.map((p) => ({ x: p.x, z: -p.y })),
      this.matchView ? 12 : 4,
    );

    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    for (const m of this.edgeMarkers) m.remove();
    for (const a of this.arrows) a.removeFromParent();
    this.bodies.dispose();
    this.graphics.dispose();
    this.renderer.dispose();
  }
}
