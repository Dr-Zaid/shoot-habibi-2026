/**
 * The three.js scene: pitch, goals, figures, ball, camera. Reads the simulation, never changes it.
 * Simple shapes on purpose: this milestone is about the controller and the feel.
 */
import * as THREE from 'three';
import { SIM } from '../sim/config';
import type { World } from '../sim/world';

const PX_PER_M = 16;
const MARGIN = 6; // metres of grass around the lines in the texture
const COLOURS = [0x3b82f6, 0xef4444];
const BALL_VISUAL_SCALE = 1.6; // the real ball is too small to read from the wide camera

/** The camera sits CAM_H high and CAM_D back from the point it looks at, both multiplied by the zoom (pull-back). */
const CAM_H = 22;
const CAM_D = 36;
/** Everything must stay this far (share of the screen) in from each screen edge; past that the camera pulls back. */
const SAFE_MARGIN = 0.1;
/** The hard rule: the ball and every active player are inside the screen, always, even when the camera is catching up. */
const HARD_MARGIN = 0.02;
/** Weight of the ball against the players' centre in the camera target (two to one). */
const BALL_WEIGHT = 2;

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
  // markings
  const X = (m: number) => (m + L / 2 + MARGIN) * PX_PER_M;
  const Y = (m: number) => (W / 2 - m + MARGIN) * PX_PER_M; // sim +y is up the canvas
  g.strokeStyle = 'rgba(255,255,255,0.92)';
  g.lineWidth = Math.max(2, 0.12 * PX_PER_M);
  g.fillStyle = 'rgba(255,255,255,0.92)';
  const rect = (x0: number, y0: number, x1: number, y1: number) => g.strokeRect(X(x0), Y(y1), (x1 - x0) * PX_PER_M, (y1 - y0) * PX_PER_M);
  rect(-L / 2, -W / 2, L / 2, W / 2);
  g.beginPath();
  g.moveTo(X(0), Y(-W / 2));
  g.lineTo(X(0), Y(W / 2));
  g.stroke();
  g.beginPath();
  g.arc(X(0), Y(0), 9.15 * PX_PER_M, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.arc(X(0), Y(0), 0.25 * PX_PER_M, 0, Math.PI * 2);
  g.fill();
  for (const s of [-1, 1]) {
    const x = s * L / 2;
    rect(Math.min(x, x - s * 16.5), -20.16, Math.max(x, x - s * 16.5), 20.16);
    rect(Math.min(x, x - s * 5.5), -9.16, Math.max(x, x - s * 5.5), 9.16);
    const spot = x - s * 11;
    g.beginPath();
    g.arc(X(spot), Y(0), 0.25 * PX_PER_M, 0, Math.PI * 2);
    g.fill();
    // penalty arc, the part outside the box
    g.beginPath();
    const a = Math.acos((16.5 - 11) / 9.15);
    if (s === 1) g.arc(X(spot), Y(0), 9.15 * PX_PER_M, Math.PI - a, Math.PI + a);
    else g.arc(X(spot), Y(0), 9.15 * PX_PER_M, -a, a);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function buildGoal(side: -1 | 1): THREE.Group {
  const g = new THREE.Group();
  const { width, height, depth, post } = SIM.goal;
  const white = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
  const postGeo = new THREE.CylinderGeometry(post, post, height, 10);
  for (const z of [-width / 2, width / 2]) {
    const m = new THREE.Mesh(postGeo, white);
    m.position.set(0, height / 2, z);
    g.add(m);
  }
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(post, post, width + post * 2, 10), white);
  bar.rotation.x = Math.PI / 2;
  bar.position.set(0, height, 0);
  g.add(bar);
  // net: a box of faint lines behind the goal line
  const box = new THREE.BoxGeometry(depth, height, width);
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial({ color: 0xcccccc, transparent: true, opacity: 0.5 }));
  edges.position.set(side * (depth / 2), height / 2, 0);
  g.add(edges);
  const netFill = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.07, depthWrite: false }));
  netFill.position.copy(edges.position);
  g.add(netFill);
  g.position.set(side * (SIM.pitch.length / 2), 0, 0);
  return g;
}

interface Figure {
  group: THREE.Group;
  power: THREE.Mesh;
  stamina: THREE.Mesh;
  staminaMat: THREE.MeshBasicMaterial;
  lastPower: number;
  lastStamina: number;
}

const RING_STEPS = 40;

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly figures: Figure[] = [];
  private readonly ball: THREE.Mesh;
  private readonly shadow: THREE.Mesh;
  private readonly powerGeos: (THREE.RingGeometry | null)[] = new Array<THREE.RingGeometry | null>(RING_STEPS + 1).fill(null);
  private readonly staminaGeos: (THREE.RingGeometry | null)[] = new Array<THREE.RingGeometry | null>(RING_STEPS + 1).fill(null);
  private camX = 0;
  private camZ = 0;
  private zoom = 1;
  private zoomMax = 3;
  private readonly tmp = new THREE.Vector3();
  private readonly edgeMarkers: HTMLDivElement[] = [];

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x080b10);

    this.camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.5, 400);

    this.scene.add(new THREE.AmbientLight(0xffffff, 1.1));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(30, 60, 40);
    this.scene.add(sun);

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

    this.scene.add(buildGoal(-1), buildGoal(1));

    for (let i = 0; i < 2; i++) this.figures.push(this.buildFigure(COLOURS[i] ?? 0xffffff));

    this.ball = new THREE.Mesh(
      new THREE.SphereGeometry(SIM.ball.radius * BALL_VISUAL_SCALE, 20, 14),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }),
    );
    this.scene.add(this.ball);
    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.28, 20),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.5, depthWrite: false }),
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

  private ringGeo(cache: (THREE.RingGeometry | null)[], steps: number, inner: number, outer: number): THREE.RingGeometry {
    let geo = cache[steps];
    if (!geo) {
      geo = new THREE.RingGeometry(inner, outer, 40, 1, Math.PI / 2, (-steps / RING_STEPS) * Math.PI * 2);
      cache[steps] = geo;
    }
    return geo;
  }

  private buildFigure(colour: number): Figure {
    const group = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.34, 1.1, 14), new THREE.MeshStandardMaterial({ color: colour, roughness: 0.6 }));
    body.position.y = 0.75;
    group.add(body);
    const legs = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.25, 12), new THREE.MeshStandardMaterial({ color: 0xf2f2f2 }));
    legs.position.y = 0.13;
    group.add(legs);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 14, 10), new THREE.MeshStandardMaterial({ color: 0xf0c9a0, roughness: 0.7 }));
    head.position.y = 1.58;
    group.add(head);
    // facing marker: a wedge on the chest and a pointer on the ground
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.3, 8), new THREE.MeshStandardMaterial({ color: 0xffffff }));
    nose.rotation.z = -Math.PI / 2;
    nose.position.set(0.28, 1.58, 0);
    group.add(nose);
    const pointer = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.6, 3), new THREE.MeshBasicMaterial({ color: colour }));
    pointer.rotation.x = -Math.PI / 2;
    pointer.rotation.z = -Math.PI / 2;
    pointer.position.set(0.95, 0.04, 0);
    group.add(pointer);

    const powerMat = new THREE.MeshBasicMaterial({ color: 0xffd23f, side: THREE.DoubleSide, transparent: true, opacity: 0.95, depthWrite: false });
    const power = new THREE.Mesh(this.ringGeo(this.powerGeos, 1, 0.78, 0.92), powerMat);
    power.rotation.x = -Math.PI / 2;
    power.position.y = 0.05;
    power.visible = false;
    this.scene.add(power);

    const staminaMat = new THREE.MeshBasicMaterial({ color: 0x5ee08a, side: THREE.DoubleSide, transparent: true, opacity: 0.8, depthWrite: false });
    const stamina = new THREE.Mesh(this.ringGeo(this.staminaGeos, RING_STEPS, 1.0, 1.06), staminaMat);
    stamina.rotation.x = -Math.PI / 2;
    stamina.position.y = 0.04;
    this.scene.add(stamina);

    group.visible = false;
    power.visible = false;
    stamina.visible = false;
    this.scene.add(group);
    return { group, power, stamina, staminaMat, lastPower: -1, lastStamina: -1 };
  }

  resize(): void {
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

  private updateEdgeMarkers(world: World): void {
    const width = window.innerWidth;
    const height = window.innerHeight;
    world.players.forEach((p, i) => {
      const el = this.edgeMarkers[i];
      if (!el) return;
      if (!p.active) {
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

  /** Call once per frame. `dt` is the real frame time in seconds. */
  draw(world: World, dt: number): void {
    // figures
    world.players.forEach((p, i) => {
      const f = this.figures[i];
      if (!f) return;
      f.group.visible = p.active;
      f.stamina.visible = p.active;
      if (!p.active) {
        f.power.visible = false;
        return;
      }
      f.group.position.set(p.x, 0, -p.y);
      f.group.rotation.y = p.heading;
      f.stamina.position.set(p.x, 0.04, -p.y);
      f.power.position.set(p.x, 0.05, -p.y);

      const ps = Math.round(p.power * RING_STEPS);
      f.power.visible = ps > 0;
      if (ps > 0 && ps !== f.lastPower) {
        f.power.geometry = this.ringGeo(this.powerGeos, ps, 0.78, 0.92);
        f.lastPower = ps;
      }
      const ss = Math.max(1, Math.round(p.stamina * RING_STEPS));
      if (ss !== f.lastStamina) {
        f.stamina.geometry = this.ringGeo(this.staminaGeos, ss, 1.0, 1.06);
        f.lastStamina = ss;
      }
      f.staminaMat.color.setHex(p.exhausted ? 0xff5a4a : p.stamina < 0.3 ? 0xffb347 : 0x5ee08a);
    });

    // ball and its shadow
    const b = world.ball;
    this.ball.position.set(b.x, b.z, -b.y);
    const h = Math.max(0, b.z - SIM.ball.radius);
    this.shadow.position.set(b.x, 0.03, -b.y);
    const s = 1 + Math.min(h, 6) * 0.08;
    this.shadow.scale.set(s, s, s);
    (this.shadow.material as THREE.MeshBasicMaterial).opacity = Math.max(0.18, 0.55 - h * 0.05);

    // Camera. Target: the ball and the players' centre, two to one towards the ball. It must always show the ball and every
    // active player: if something would leave the safe frame (10 percent in from each edge) the camera pulls back, up to the
    // whole pitch, and eases back in when everyone is close again. The inside-the-screen rule is hard, the easing is not.
    const act = world.players.filter((p) => p.active);
    let cx = b.x;
    let cy = b.y;
    if (act.length > 0) {
      cx = (BALL_WEIGHT * b.x + act.reduce((a, p) => a + p.x, 0) / act.length) / (BALL_WEIGHT + 1);
      cy = (BALL_WEIGHT * b.y + act.reduce((a, p) => a + p.y, 0) / act.length) / (BALL_WEIGHT + 1);
    }
    const lim = SIM.pitch.length / 2 - 12;
    const wantX = THREE.MathUtils.clamp(cx, -lim, lim);
    const wantZ = -cy * 0.7;
    const kPan = 1 - Math.exp(-dt * 4);
    this.camX += (wantX - this.camX) * kPan;
    this.camZ += (wantZ - this.camZ) * kPan;

    const points = [new THREE.Vector3(b.x, b.z, -b.y), ...act.map((p) => new THREE.Vector3(p.x, 0.9, -p.y))];
    const safe = this.zoomToFit(points, SAFE_MARGIN, this.camX, this.camZ, this.zoomMax);
    const hard = this.zoomToFit(points, HARD_MARGIN, this.camX, this.camZ, this.zoomMax);
    // out fast (it must not lose anybody), in slowly
    const rate = safe > this.zoom ? 10 : 1.5;
    this.zoom += (safe - this.zoom) * (1 - Math.exp(-dt * rate));
    this.zoom = THREE.MathUtils.clamp(Math.max(this.zoom, hard), 1, this.zoomMax);
    this.pose(this.camX, this.camZ, this.zoom);
    this.updateEdgeMarkers(world);

    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    for (const m of this.edgeMarkers) m.remove();
    this.renderer.dispose();
  }
}
