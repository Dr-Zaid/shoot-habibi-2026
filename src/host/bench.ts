/**
 * The speed test (Track A). Loaded only when the host page address has `?bench=...` (src/host/main.ts imports it then), so normal
 * players never download it. It plays a fixed match, computer against computer, with the page's own stage and Graphics, and reports
 * how fast the drawing ran. Nothing is collected or sent anywhere: the result is shown on the page and copied only when the person
 * presses Copy.
 *
 * Address parameters (all optional):
 *   ?bench=1        20 seconds at the level Auto picks by itself (Auto's own probe runs first, as on a first visit), then the card
 *   ?bench=all      every level one after the other, about 8 seconds each, one table
 *   ?bench=api      no card: the page only offers `window.__bench` (tools/bench.mjs drives the runs, the cost experiments)
 *   &gfx=ultra      hold one level instead of Auto (bench=1 only)
 *   &seconds=20     length of the measured part   &warm=1.5  seconds before it that are left out (shaders compile there)
 *   &slow=200       make the graphics chip slower: extra work for every pixel of the drawn picture, so fewer pixels help as they would on a weak chip
 *   &off=crowd,ao   switch parts off for the cost experiments: see SWITCHES. A part that is off is not drawn; the work that updates it
 *                   still runs, so what a switch saves is the drawing cost, not the update cost.
 *
 * The match is the same every time: fixed seed, the first 25 seconds of play are run without drawing so the measured part starts in
 * open play, and after that the simulation keeps real time exactly as the game page does. The simulation is never changed by the test.
 */
import * as THREE from 'three';
import { AWAY_TEST, HOME_TEST } from '../data/teams';
import { matchLooks } from '../render/kits';
import { filmParts } from '../render/film';
import { Stage } from '../render/stage';
import { SIM } from '../sim/config';
import { Match } from '../sim/match';
import { GRAPHICS_LEVELS, Graphics, type GraphicsLevel } from '../ui/graphics';
import {
  BENCH_SEED,
  BUDGET_MS,
  PREROLL_STEPS,
  browserName,
  budgetLeftPercent,
  cpuTotal,
  formatReport,
  frameCost,
  isSoftwareRenderer,
  summarizeFrames,
  verdict,
  type Environment,
  type RunResult,
  type SceneCost,
} from './benchstats';

const DEFAULT_SECONDS = 20;
const DEFAULT_WARM = 1.5;
const ALL_SECONDS = 6;
/** Longest Auto may take to settle before the measured part starts. */
const PROBE_LIMIT_MS = 25_000;

/** Everything that can be switched off for a cost experiment. */
export const SWITCHES = [
  'crowd', 'shadows', 'grass', 'players', 'net', 'boards', 'shafts', 'floodlights', 'lamps', 'bowl', 'sky', 'pitch', 'goals',
  'scene', 'bloom', 'ao', 'haze',
] as const;
export type SwitchName = (typeof SWITCHES)[number];

export interface RunConfig {
  /** 'Auto' lets the game's own Auto settle first; a level holds that level. */
  level: GraphicsLevel | 'Auto';
  seconds: number;
  warm: number;
  off: readonly string[];
  seed: number;
  /** After each frame's drawing, wait until the graphics chip has finished it (tools/bench.mjs only). The wait is then the chip's time the page could not hide. */
  sync?: boolean;
  /** Keep every frame's time in the result (to find out where a slow frame came from). */
  keepFrames?: boolean;
}

// ------------------------------------------------------------------ timing the graphics chip

/** Times each drawing pass on the graphics chip with timer queries, where the browser allows it. */
class GpuTimer {
  readonly available: boolean;
  private readonly gl: WebGL2RenderingContext;
  private readonly ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private pending: { query: WebGLQuery; pass: number; counted: boolean }[] = [];
  private active: { query: WebGLQuery; pass: number; counted: boolean } | null = null;
  /** The scene, the glow, the finishing; and the whole frame under one query. A chip works on several passes at once, so the first three add up to more. */
  readonly sums = [0, 0, 0, 0];
  readonly counts = [0, 0, 0, 0];
  counting = false;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as GpuTimer['ext'];
    this.available = this.ext !== null;
  }

  begin(pass: number): void {
    if (!this.ext || this.active || this.pending.length > 96) return;
    const query = this.gl.createQuery();
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, query);
    this.active = { query, pass, counted: this.counting };
  }

  end(): void {
    if (!this.ext || !this.active) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push(this.active);
    this.active = null;
  }

  /** Collects the finished queries. Results that the browser marks unreliable (the chip changed clocks, say) are thrown away. */
  poll(): void {
    if (!this.ext) return;
    const gl = this.gl;
    const disjoint = gl.getParameter(this.ext.GPU_DISJOINT_EXT) as boolean;
    while (this.pending.length > 0) {
      const p = this.pending[0]!;
      if (!disjoint && !(gl.getQueryParameter(p.query, gl.QUERY_RESULT_AVAILABLE) as boolean)) break;
      if (!disjoint && p.counted) {
        const ns = gl.getQueryParameter(p.query, gl.QUERY_RESULT) as number;
        this.sums[p.pass]! += ns / 1e6;
        this.counts[p.pass]!++;
      }
      gl.deleteQuery(p.query);
      this.pending.shift();
    }
  }

  get outstanding(): number {
    return this.pending.filter(p => p.counted).length;
  }

  reset(): void {
    this.sums.fill(0);
    this.counts.fill(0);
  }
}

// ------------------------------------------------------------------ cost experiments: what each switch hides

/** The objects of the scene that belong to each switch, found by what they are (no changes to the files that build them). */
function classify(scene: THREE.Scene): Map<string, THREE.Object3D[]> {
  const found = new Map<string, THREE.Object3D[]>();
  const add = (key: string, o: THREE.Object3D): void => {
    const list = found.get(key);
    if (list) list.push(o);
    else found.set(key, [o]);
  };
  const top = (o: THREE.Object3D): THREE.Object3D => {
    let p = o;
    while (p.parent && p.parent !== scene) p = p.parent;
    return p;
  };
  scene.traverse(o => {
    const mesh = o as THREE.Mesh;
    const mat = mesh.material as THREE.Material | undefined;
    const shader = mat as THREE.ShaderMaterial | undefined;
    if (o.name === 'Supporters') add('crowd', o);
    else if (o.name === 'Player shadows' || (o as THREE.InstancedMesh).isInstancedMesh) add('shadows', o);
    else if (o.name === 'Ribbon') add('boards', o);
    else if (o.name === 'Turf') add('pitch', o);
    else if (o.name === 'Floodlight') add('floodlights', o);
    else if (o.name === 'net') add('net', o);
    else if (o.name === 'post' || o.name === 'crossbar') add('goals', top(o));
    else if ((o as THREE.SkinnedMesh).isSkinnedMesh || o.name === 'squad') add('players', top(o));
    else if ((o as THREE.Sprite).isSprite) add('floodlights', o);
    else if ((o as THREE.PointLight).isPointLight) add('lamps', o);
    else if (mesh.isMesh && mat) {
      if (o.name === 'Blades') add('grass', o);
      else if (shader?.isShaderMaterial && shader.side === THREE.BackSide) add('sky', o);
      else if (shader?.isShaderMaterial && shader.blending === THREE.AdditiveBlending) add('shafts', o);
      else if ((mat as THREE.MeshBasicMaterial).isMeshBasicMaterial && (mat as THREE.MeshBasicMaterial).vertexColors) add('bowl', o);
    }
  });
  found.set('scene', scene.children.slice());
  return found;
}

// ------------------------------------------------------------------ a slower chip

/** Extra work for every pixel of the picture just drawn, into a picture nobody looks at: the chip then behaves like one several times weaker. */
class Burden {
  work = 0;
  private readonly target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private readonly uniforms = { rounds: { value: 0 } };
  private readonly quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    name: 'burden', uniforms: this.uniforms, depthTest: false, depthWrite: false,
    vertexShader: 'void main(){ gl_Position=vec4(position.xy,0.,1.); }',
    fragmentShader: 'uniform int rounds; void main(){ vec4 v=gl_FragCoord.xyxy*.001; for(int i=0;i<rounds;i++) v=sin(v.yzwx*1.7+v+float(i)*.01); gl_FragColor=v; }',
  }));
  private readonly camera = new THREE.Camera();

  constructor(private readonly draw: (o: THREE.Object3D, c: THREE.Camera) => void, private readonly renderer: THREE.WebGLRenderer) {
    this.quad.frustumCulled = false;
  }

  carry(): void {
    const was = this.renderer.getRenderTarget();
    if (!this.work || !was) return;
    this.target.setSize(was.width, was.height);
    this.uniforms.rounds.value = this.work;
    this.renderer.setRenderTarget(this.target);
    this.draw(this.quad, this.camera);
    this.renderer.setRenderTarget(was);
  }
}

// ------------------------------------------------------------------ the rig

class Rig {
  readonly stage: Stage;
  readonly renderer: THREE.WebGLRenderer;
  readonly gpu: GpuTimer;
  readonly graphics: Graphics;
  private match!: Match;
  private acc = 0;
  private turn = 0;
  private last = 0;
  private lastSet = false;
  private scene: THREE.Scene | null = null;
  private off = new Set<string>();
  private classes: Map<string, THREE.Object3D[]> | null = null;
  private hiddenObjects: THREE.Object3D[] = [];
  private notes: string[] = [];
  private cancel: (() => void) | null = null;
  private interrupted = false;
  private readonly onVisibility = (): void => {
    if (document.hidden) {
      this.interrupted = true;
      this.cancel?.();
    }
  };

  // per-run recorders
  private intervals: number[] = [];
  private frameWork = { sim: 0, move: 0, draw: 0, wait: 0, steps: 0, calls: 0, triangles: 0, frames: 0 };
  private sync = false;
  burden!: Burden;
  private readonly pixel = new Uint8Array(4);
  private recording = false;

  constructor(canvas: HTMLCanvasElement) {
    this.stage = new Stage(canvas, matchLooks(HOME_TEST, AWAY_TEST));
    this.renderer = this.stage.renderer;
    this.renderer.info.autoReset = false; // the film makes up to three render calls a frame; count them all
    this.gpu = new GpuTimer(this.renderer.getContext() as WebGL2RenderingContext);
    const graphics = Graphics.current;
    if (!graphics) throw new Error('the stage made no Graphics');
    this.graphics = graphics;
    this.instrument();
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  /** Wraps `renderer.render` once: it times each pass and hides what a switch hides. */
  private instrument(): void {
    const r = this.renderer;
    const original = r.render.bind(r);
    this.burden = new Burden(original, r);
    r.render = (target: THREE.Object3D, camera: THREE.Camera): void => {
      let pass = 0;
      let restore: (() => void) | null = null;
      if ((target as THREE.Scene).isScene) {
        this.scene = target as THREE.Scene;
        restore = this.hideSwitched();
      } else {
        pass = ((target as THREE.Mesh).material as THREE.Material).name === 'glow' ? 1 : 2;
      }
      const apart = this.turn % 2 === 0;
      if (apart) this.gpu.begin(pass);
      original(target, camera);
      if (apart) this.gpu.end();
      if (pass === 0) this.burden.carry();
      restore?.();
    };
  }

  /** Puts every object of the switched-off parts on a camera layer nobody looks at, until the render call returns. */
  private hideSwitched(): () => void {
    if (!this.classes && this.scene) {
      this.classes = classify(this.scene);
      this.applyHidden();
    }
    const saved: [THREE.Layers, number][] = [];
    for (const object of this.hiddenObjects) {
      saved.push([object.layers, object.layers.mask]);
      object.layers.set(1);
    }
    return () => {
      for (const [layers, mask] of saved) layers.mask = mask;
    };
  }

  private setSwitches(off: readonly string[]): void {
    this.off = new Set(off);
    filmParts.glow = !this.off.has('bloom');
    filmParts.ao = !this.off.has('ao');
    filmParts.haze = !this.off.has('haze');
    this.notes = [];
    for (const key of off) if (!(SWITCHES as readonly string[]).includes(key)) this.notes.push(`unknown switch "${key}"`);
    this.hiddenObjects = [];
    if (this.classes) this.applyHidden();
  }

  private applyHidden(): void {
    const set = new Set<THREE.Object3D>();
    for (const key of this.off) {
      const objects = this.classes?.get(key);
      if (!objects) continue;
      for (const root of objects) root.traverse(o => set.add(o));
    }
    this.hiddenObjects = [...set];
  }

  /** The same fixed match every time: new match, 25 seconds played without drawing, bodies stood where the players are. */
  private newMatch(seed: number): void {
    const match = new Match(HOME_TEST, AWAY_TEST, { seed, halfMinutes: 5, difficulty: 'normal', addedTime: true, computerSubs: true, kickoffTeam: 0 });
    for (let i = 0; i < PREROLL_STEPS; i++) match.step([], []);
    this.match = match;
    this.stage.afterStep(match.world, true);
    this.acc = 0;
  }

  /** One page frame: the simulation owed since the last one, then the drawing. Mirrors the game page's own loop. */
  private frame(now: number): void {
    const realDt = this.lastSet ? (now - this.last) / 1000 : 0;
    this.last = now;
    this.lastSet = true;
    const frameDt = Math.min(0.1, realDt);
    this.acc += Math.min(0.5, realDt);
    const w = this.frameWork;
    const match = this.match;
    let sim = 0;
    let move = 0;
    let steps = 0;
    const t0 = performance.now();
    while (this.acc >= SIM.dt) {
      if (performance.now() - t0 > 40) {
        this.acc = 0;
        break;
      }
      const a = performance.now();
      match.step([], []);
      const b = performance.now();
      this.stage.afterStep(match.world, match.lastEvents.restart === 'kickoff');
      const c = performance.now();
      sim += b - a;
      move += c - b;
      steps++;
      this.acc -= SIM.dt;
    }
    this.renderer.info.reset();
    const d0 = performance.now();
    // every other frame is timed as a whole, the ones between pass by pass
    if (++this.turn % 2) this.gpu.begin(3);
    this.stage.draw(match.world, frameDt, { controlled: [], passTargets: [] });
    if (this.turn % 2) this.gpu.end();
    const d1 = performance.now();
    if (this.sync) {
      // Reading one pixel back makes the page wait for the chip (the browser ignores gl.finish()).
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.pixel);
    }
    const d2 = performance.now();
    this.gpu.poll();
    if (this.recording) {
      this.intervals.push(realDt * 1000);
      w.sim += sim;
      w.move += move;
      w.draw += d1 - d0;
      w.wait += d2 - d1;
      w.steps += steps;
      w.calls += this.renderer.info.render.calls;
      w.triangles += this.renderer.info.render.triangles;
      w.frames++;
    }
  }

  /** Runs frames until `ms` have passed or `until` says stop. Resolves false when the tab was hidden (the run is then not reliable). */
  private loop(ms: number, until?: () => boolean): Promise<boolean> {
    return new Promise(resolve => {
      let start = -1;
      let done = false;
      const finish = (ok: boolean): void => {
        if (done) return;
        done = true;
        this.cancel = null;
        resolve(ok);
      };
      this.cancel = () => finish(false);
      const tick = (now: number): void => {
        if (done) return;
        if (document.hidden) return finish(false);
        if (start < 0) start = now;
        this.frame(now);
        if (now - start >= ms || until?.()) finish(true);
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }

  /** One measured run: warm-up (left out), then the measured part. */
  async run(config: RunConfig, status: (text: string) => void = () => undefined): Promise<RunResult> {
    this.interrupted = document.hidden;
    this.setSwitches(config.off);
    this.newMatch(config.seed);
    this.recording = false;
    this.sync = config.sync === true; // also while warming up: the first read-back is slow
    this.gpu.counting = false;
    let chosenBy: RunResult['chosenBy'] = 'fixed';
    let probe: Partial<Record<string, number>> | undefined;
    const g = this.graphics;
    if (config.level === 'Auto') {
      chosenBy = 'Auto';
      g.benchAuto();
      status('Letting the game find its level…');
      await this.loop(PROBE_LIMIT_MS, () => !g.probingNow);
      probe = g.probeTimes();
      g.benchHold(g.level);
    } else g.benchHold(config.level);
    const level = g.level;
    status(`Warming up (${level})…`);
    // the realistic players' files come while the match already runs: measure what the match looks like once they are in
    await this.loop(15000, () => this.stage.players.settled);
    await this.loop(config.warm * 1000);

    // the measured part
    this.intervals = [];
    this.frameWork = { sim: 0, move: 0, draw: 0, wait: 0, steps: 0, calls: 0, triangles: 0, frames: 0 };
    this.gpu.reset();
    this.gpu.counting = true;
    this.recording = true;
    const started = performance.now();
    const tick = setInterval(() => status(`Measuring (${level}): ${Math.max(0, Math.ceil(config.seconds - (performance.now() - started) / 1000))} s left`), 250);
    const completed = await this.loop(config.seconds * 1000);
    clearInterval(tick);
    this.recording = false;
    this.sync = false;
    this.gpu.counting = false;
    // let the last timer queries come back
    for (let i = 0; i < 90 && this.gpu.outstanding > 0; i++) await new Promise<void>(r => requestAnimationFrame(() => (this.gpu.poll(), r())));

    const w = this.frameWork;
    const n = Math.max(1, w.frames);
    const passMs = [0, 1, 2, 3].map(i => (this.gpu.counts[i]! > 0 ? this.gpu.sums[i]! / this.gpu.counts[i]! : 0));
    const timed = Math.max(...this.gpu.counts);
    const result: RunResult = {
      level,
      chosenBy,
      off: [...config.off],
      frame: summarizeFrames(this.intervals),
      // the match and the movement cost the same for each 60 Hz step however fast frames come, so they are given per step; drawing is per frame
      cpu: { simMs: w.sim / Math.max(1, w.steps), moveMs: w.move / Math.max(1, w.steps), drawMs: w.draw / n },
      ...(config.sync ? { waitMs: w.wait / n } : {}),
      ...(config.keepFrames ? { frameList: this.intervals.map(v => Math.round(v * 100) / 100) } : {}),
      gpu: { available: this.gpu.available && timed > 0, totalMs: passMs[3]!, passMs: passMs.slice(0, 3), samples: timed },
      scene: this.sceneCost(w.calls / n, w.triangles / n),
      interrupted: this.interrupted || !completed,
      ...(probe ? { probe } : {}),
      ...(this.notes.length ? { notes: [...this.notes] } : {}),
    };
    return result;
  }

  /**
   * The game on Auto, from a first visit on, with the chip made slower for a while: every frame's time, level and size (tools/bench.mjs trace).
   * `slow`: [from, to, work] in seconds of the run. `level`: begin there instead of at the guess from the chip's name.
   */
  async trace(t: { seconds: number; slow: [number, number, number][]; scale?: number }): Promise<{ t: number; ms: number; level: string; scale: number; busy: number | null }[]> {
    this.setSwitches([]);
    this.newMatch(BENCH_SEED);
    this.graphics.benchAuto();
    const rows: { t: number; ms: number; level: string; scale: number; busy: number | null }[] = [];
    let start = -1;
    let last = 0;
    await this.loop(t.seconds * 1000, () => {
      const now = Number(document.timeline.currentTime);
      if (start < 0) start = now;
      const s = (now - start) / 1000;
      this.burden.work = t.slow.find(([from, to]) => s >= from && s < to)?.[2] ?? 0;
      if (last) rows.push({ t: s, ms: now - last, level: this.graphics.level, scale: this.graphics.scale, busy: this.graphics.chipMs });
      last = now;
      return false;
    });
    this.burden.work = 0;
    return rows;
  }

  /**
   * One still picture of the fixed match, the same every time for the same seed, step and camera (tools/bench.mjs pictures): the proof that a
   * change looks at least as good as what was there. `view` null is the match camera; otherwise a close camera as the goal replay's, placed
   * by `from` and `to` (metres, simulation axes, from the ball when `onBall`). Returns the canvas as a PNG data address.
   */
  async picture(shot: { level: GraphicsLevel; scale?: number; seed: number; steps: number; view: null | { from: number[]; to: number[]; onBall?: boolean; fov: number; blur: number }; off?: string[] }): Promise<string> {
    this.setSwitches(shot.off ?? []);
    this.graphics.benchHold(shot.level, shot.scale);
    const match = new Match(HOME_TEST, AWAY_TEST, { seed: shot.seed, halfMinutes: 5, difficulty: 'normal', addedTime: true, computerSubs: true, kickoffTeam: 0 });
    for (let i = 0; i < shot.steps - 240; i++) match.step([], []);
    this.stage.afterStep(match.world, true);
    for (let i = 0; i < 240; i++) {
      match.step([], []);
      this.stage.afterStep(match.world, match.lastEvents.restart === 'kickoff');
    }
    const b = match.world.ball;
    const draw = (): void => {
      if (!shot.view) {
        this.stage.snapCamera();
        this.stage.draw(match.world, 0.25, { controlled: [], passTargets: [] });
        return;
      }
      const { from, to, onBall, fov, blur } = shot.view;
      const [x, y] = onBall ? [b.x, b.y] : [0, 0];
      const [tx, ty, tz] = [x + to[0]!, y + to[1]!, to[2]!];
      this.stage.drawRecorded(this.stage.recorder!.newest, { x: x + from[0]!, y: y + from[1]!, z: from[2]!, tx, ty, tz, fx: tx, fy: ty, fz: tz, fov, sx: 0, sy: 0, blur }, -1);
    };
    for (let i = 0; i < 4; i++) {
      draw();
      await new Promise<void>(r => requestAnimationFrame(() => r()));
    }
    draw();
    return this.renderer.domElement.toDataURL('image/png');
  }

  private sceneCost(calls: number, triangles: number): SceneCost {
    const r = this.renderer;
    const mb = (bytes: number): number => bytes / (1024 * 1024);
    const textures = new Map<THREE.Texture, string>();
    const buffers = new Set<ArrayBufferView>();
    this.scene?.traverse(o => {
      const mesh = o as THREE.Mesh;
      const geometry = mesh.geometry as THREE.BufferGeometry | undefined;
      if (geometry) {
        for (const a of Object.values(geometry.attributes)) {
          const attr = a as THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
          buffers.add(('isInterleavedBufferAttribute' in attr && attr.isInterleavedBufferAttribute ? attr.data.array : (attr as THREE.BufferAttribute).array) as ArrayBufferView);
        }
        if (geometry.index) buffers.add(geometry.index.array);
      }
      const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
      for (const m of materials) {
        const label = `${o.name || mesh.type || o.type} (${m.type})`;
        for (const v of Object.values(m)) if ((v as THREE.Texture | undefined)?.isTexture && !textures.has(v as THREE.Texture)) textures.set(v as THREE.Texture, label);
        const uniforms = (m as THREE.ShaderMaterial).uniforms;
        if (uniforms) for (const u of Object.values(uniforms)) if ((u.value as THREE.Texture | undefined)?.isTexture && !textures.has(u.value as THREE.Texture)) textures.set(u.value as THREE.Texture, label);
      }
    });
    let textureBytes = 0;
    const sizes: { bytes: number; text: string }[] = [];
    for (const [t, label] of textures) {
      const img = t.image as { width?: number; height?: number } | undefined;
      const bpp = t.type === THREE.HalfFloatType ? 8 : t.type === THREE.FloatType ? 16 : 4;
      const mips = t.minFilter !== THREE.NearestFilter && t.minFilter !== THREE.LinearFilter ? 1.33 : 1;
      const bytes = (img?.width ?? 0) * (img?.height ?? 0) * bpp * mips;
      textureBytes += bytes;
      sizes.push({ bytes, text: `${label} ${img?.width ?? 0}x${img?.height ?? 0}, about ${mb(bytes).toFixed(1)} MB` });
    }
    sizes.sort((a, b) => b.bytes - a.bytes);
    let geometryBytes = 0;
    for (const b of buffers) geometryBytes += b.byteLength;
    const size = r.getDrawingBufferSize(new THREE.Vector2());
    const g = this.graphics;
    const share = g.pictureRatio / g.canvasRatio;
    const drawn = new THREE.Vector2(Math.round(size.x * share), Math.round(size.y * share));
    const px = drawn.x * drawn.y;
    // the canvas (the one drawn to and the one shown), the scene with its samples and depth and the picture made from them, the picture before enlarging, the glow
    const targetBytes = size.x * size.y * 8 + px * (g.samples * 8 + 8) + (share < 1 ? px * 4 : 0) + 0.8e6;
    return {
      drawCalls: Math.round(calls),
      triangles: Math.round(triangles),
      programs: r.info.programs?.length ?? 0,
      textures: r.info.memory.textures,
      geometries: r.info.memory.geometries,
      textureMB: mb(textureBytes),
      geometryMB: mb(geometryBytes),
      targetMB: mb(targetBytes),
      biggestTextures: sizes.slice(0, 6).map(e => e.text),
      width: drawn.x,
      height: drawn.y,
      pixelRatio: g.pictureRatio,
    };
  }

  dispose(): void {
    document.removeEventListener('visibilitychange', this.onVisibility);
  }
}

// ------------------------------------------------------------------ the page

function environment(rig: Rig): Environment {
  const gl = rig.renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const chip = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : 'not shown by this browser';
  const nav = navigator as Navigator & { deviceMemory?: number };
  return {
    chip,
    browser: browserName(navigator.userAgent),
    screen: { width: screen.width, height: screen.height },
    viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio || 1 },
    ...(nav.hardwareConcurrency ? { cores: nav.hardwareConcurrency } : {}),
    ...(nav.deviceMemory ? { memoryGB: nav.deviceMemory } : {}),
    software: isSoftwareRenderer(chip),
    when: 'on this page',
  };
}

const LALEZAR = new URL('../ui/menu/fonts/lalezar-latin.woff2', import.meta.url).href;
const RUBIK = new URL('../ui/menu/fonts/rubik-latin.woff2', import.meta.url).href;

const STYLE = `
#benchWrap { position:fixed; inset:0; display:flex; align-items:center; justify-content:center; background:rgba(8,11,16,0.72); z-index:40; }
#benchWrap .card { max-width:640px; width:calc(100vw - 32px); text-align:left; }
#benchWrap h1 { text-align:center; }
#benchWrap .sub { text-align:center; }
#benchWrap .big { text-align:center; font:700 52px/1.1 ui-monospace, Menlo, monospace; margin:6px 0 0; }
#benchWrap .big small { display:block; font:600 14px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color:var(--dim); letter-spacing:0.02em; }
#benchWrap .verdict { text-align:center; margin:6px 0 10px; font-weight:600; }
#benchWrap table { width:100%; border-collapse:collapse; font-size:14px; margin:6px 0; }
#benchWrap td, #benchWrap th { padding:5px 8px; border-bottom:1px solid var(--line); text-align:left; vertical-align:top; }
#benchWrap th { color:var(--dim); font-weight:600; font-size:12px; letter-spacing:0.04em; text-transform:uppercase; }
#benchWrap td:first-child { color:var(--dim); white-space:nowrap; }
#benchWrap table.levels td, #benchWrap table.levels th { text-align:right; }
#benchWrap table.levels td:first-child, #benchWrap table.levels th:first-child { text-align:left; color:var(--text); }
#benchWrap .actions { display:flex; gap:10px; justify-content:center; margin:14px 0 4px; }
#benchWrap .actions button { border:0; border-radius:999px; padding:11px 26px; font:700 15px/1 inherit; font-family:inherit; cursor:pointer; }
#benchWrap .actions .main { background:var(--accent); color:#07220f; }
#benchWrap .actions .quiet { background:transparent; color:var(--text); border:1px solid var(--line); }
#benchWrap .warn { color:var(--warn); font-size:13px; margin:6px 0; }
#benchWrap .bad { color:var(--bad); font-size:13px; margin:6px 0; }
#benchWrap .privacy { color:var(--dim); font-size:12.5px; text-align:center; margin-top:10px; }
#benchStatus { position:fixed; left:50%; top:14px; transform:translateX(-50%); z-index:41; background:var(--panel); border:1px solid var(--line); border-radius:999px; padding:8px 18px; font:600 14px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color:var(--text); }
/* the game's own look (the menus' colours and lettering, src/ui/menu/menu.css): pomegranate card, milk words, saffron button */
@font-face { font-family:'Lalezar'; src:url('${LALEZAR}') format('woff2'); font-display:block; }
@font-face { font-family:'Rubik'; src:url('${RUBIK}') format('woff2'); font-weight:400 800; font-display:swap; }
#benchWrap, #benchStatus { --panel:#b4122e; --line:rgb(255 246 228 / .22); --text:#fff6e4; --dim:rgb(255 246 228 / .72); --accent:#ffb51f; --warn:#ffb51f; --bad:#ffd0c8; }
#benchWrap { background:rgb(42 11 28 / .82); font-family:'Rubik', system-ui, sans-serif; }
#benchWrap .card { background:#b4122e; color:#fff6e4; border:0; border-radius:18px; padding:28px 34px 22px; box-shadow:0 12px 0 #6b0a22, 0 0 0 5px #2a0b1c; font-family:'Rubik', system-ui, sans-serif; }
#benchWrap h1 { font:400 44px/1 'Lalezar', 'Rubik', sans-serif; margin:0 0 8px; }
#benchWrap .big { font:400 76px/1 'Lalezar', 'Rubik', sans-serif; color:#ffb51f; }
#benchWrap .big small { font-family:'Rubik', system-ui, sans-serif; }
#benchWrap .actions button { font:400 22px/1 'Lalezar', 'Rubik', sans-serif; padding:12px 28px 9px; border-radius:12px; }
#benchWrap .actions .main { background:#ffb51f; color:#2a0b1c; box-shadow:0 5px 0 #6b0a22, 0 0 0 3px #2a0b1c; }
#benchWrap .actions .quiet { background:#2a0b1c; color:#fff6e4; border:0; }
#benchStatus { background:#2a0b1c; border:0; box-shadow:0 0 0 3px #ffb51f; font-family:'Rubik', system-ui, sans-serif; }
`;

const esc = (s: string): string => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);
const f1 = (v: number): string => v.toFixed(1);
const f2 = (v: number): string => v.toFixed(2);

function row(label: string, value: string): string {
  return `<tr><td>${esc(label)}</td><td>${value}</td></tr>`;
}

function singleCard(env: Environment, r: RunResult): string {
  const fr = r.frame;
  const cost = frameCost(r);
  const gpu = r.gpu.available ? `${f2(r.gpu.totalMs)} ms` : 'not measurable in this browser';
  const s = r.scene;
  return `
    <div class="big">${f1(fr.avgFps)}<small>frames a second, on average</small></div>
    <div class="verdict">${esc(verdict(fr))}</div>
    <table>
      ${row('Slowest 1% of frames', `${f1(fr.slowestPercentMs)} ms (${f1(fr.slowestPercentFps)} a second)`)}
      ${row('Longest single frame', `${f1(fr.maxMs)} ms`)}
      ${row('Level used', `${esc(r.level)}${r.chosenBy === 'Auto' ? ' (picked by the game’s Auto setting)' : ''}`)}
      ${row('Graphics chip', esc(env.chip))}
      ${row('Browser', esc(env.browser))}
      ${row('Screen', `${env.screen.width} × ${env.screen.height}, page ${env.viewport.width} × ${env.viewport.height}, pixel ratio ${env.viewport.dpr}`)}
      ${row('Real work per frame', `page ${f2(cpuTotal(r.cpu))} ms (match ${f2(r.cpu.simMs)}, players ${f2(r.cpu.moveMs)}, drawing ${f2(r.cpu.drawMs)}), graphics chip ${gpu}`)}
      ${row('Room left in a frame', `${budgetLeftPercent(cost)}% of the ${f1(BUDGET_MS)} ms that 60 a second allows`)}
      ${row('On screen', `${s.drawCalls} draw calls, ${Math.round(s.triangles / 1000)}k triangles, ${s.width} × ${s.height} pixels`)}
    </table>`;
}

function allCard(env: Environment, runs: readonly RunResult[]): string {
  const head = '<tr><th>Level</th><th>Frames a second</th><th>Slowest 1%</th><th>Longest</th><th>Page ms</th><th>Chip ms</th><th>Pixels</th></tr>';
  const body = runs
    .map(r => {
      const fr = r.frame;
      return `<tr><td>${esc(r.level)}</td><td>${f1(fr.avgFps)}</td><td>${f1(fr.slowestPercentMs)} ms</td><td>${f1(fr.maxMs)} ms</td><td>${f2(cpuTotal(r.cpu))}</td><td>${r.gpu.available ? f2(r.gpu.totalMs) : 'n/a'}</td><td>${r.scene.width}×${r.scene.height}</td></tr>`;
    })
    .join('');
  return `
    <table class="levels">${head}${body}</table>
    <table>
      ${row('Graphics chip', esc(env.chip))}
      ${row('Browser', esc(env.browser))}
      ${row('Screen', `${env.screen.width} × ${env.screen.height}, page ${env.viewport.width} × ${env.viewport.height}, pixel ratio ${env.viewport.dpr}`)}
    </table>`;
}

function showCard(env: Environment, runs: readonly RunResult[], again: () => void): void {
  document.getElementById('benchStatus')?.remove();
  const wrap = document.createElement('div');
  wrap.id = 'benchWrap';
  const text = formatReport(env, runs, runs.length > 1 ? 'Shoot Habibi 2026 speed test, every level' : 'Shoot Habibi 2026 speed test');
  const bad = runs.some(r => r.interrupted);
  const seconds = runs.length === 1 ? runs[0]!.frame.seconds : 0;
  wrap.innerHTML = `
    <div class="card">
      <h1>Speed test</h1>
      <div class="sub">${runs.length > 1 ? 'A fixed match, every level, a few seconds each' : `A fixed match, computer against computer, ${Math.round(seconds)} seconds`}</div>
      ${bad ? '<div class="bad">The tab was hidden while this ran, so the numbers are not reliable. Press Run again and keep this tab in front.</div>' : ''}
      ${env.software ? '<div class="warn">This browser is drawing without a graphics chip, so these numbers are far lower than on a normal machine.</div>' : ''}
      ${runs.length === 1 ? singleCard(env, runs[0]!) : allCard(env, runs)}
      <div class="actions"><button class="main" id="benchCopy">Copy results</button><button class="quiet" id="benchAgain">Run again</button></div>
      <div class="privacy">Nothing is collected or sent anywhere. These numbers stay on this page unless you press Copy and send them yourself.</div>
    </div>`;
  document.body.appendChild(wrap);
  const copy = wrap.querySelector<HTMLButtonElement>('#benchCopy')!;
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    copy.textContent = 'Copied';
    setTimeout(() => (copy.textContent = 'Copy results'), 1800);
  };
  wrap.querySelector<HTMLButtonElement>('#benchAgain')!.onclick = () => {
    wrap.remove();
    again();
  };
  (window as unknown as { __benchText: string }).__benchText = text;
}

function levelParam(value: string | null): GraphicsLevel | null {
  const asked = value?.toLowerCase();
  if (!asked) return null;
  return GRAPHICS_LEVELS.find(l => l.toLowerCase() === asked || (asked === 'min' && l === 'Minimum')) ?? null;
}

function numberParam(params: URLSearchParams, name: string, fallback: number): number {
  const v = Number(params.get(name));
  return params.has(name) && Number.isFinite(v) && v > 0 ? v : fallback;
}

/** Entry point: called by src/host/main.ts when the address has `?bench=`. */
export async function startBench(params: URLSearchParams): Promise<void> {
  for (const id of ['lobby', 'overlay', 'keys', 'hud', 'result']) document.getElementById(id)?.classList.add('hidden');
  for (const id of ['lobby', 'hud', 'result', 'keys', 'overlay']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);

  const mode = params.get('bench');
  let rig: Rig;
  try {
    rig = new Rig(document.getElementById('scene') as HTMLCanvasElement);
  } catch (err) {
    const wrap = document.createElement('div');
    wrap.id = 'benchWrap';
    wrap.innerHTML = `<div class="card"><h1>Speed test</h1><div class="bad">This browser could not start the 3D drawing (${esc(err instanceof Error ? err.message : String(err))}). Nothing was measured.</div></div>`;
    document.body.appendChild(wrap);
    return;
  }
  const env = environment(rig);
  const seed = numberParam(params, 'seed', BENCH_SEED);
  const off = (params.get('off') ?? '').split(',').filter(Boolean);
  const warm = numberParam(params, 'warm', DEFAULT_WARM);

  // the hook for tools/bench.mjs and for anyone who wants to script a run; it changes nothing by itself
  (window as unknown as { __bench: unknown }).__bench = {
    env: () => environment(rig),
    levels: GRAPHICS_LEVELS,
    switches: SWITCHES,
    trace: (t: Parameters<Rig['trace']>[0]) => rig.trace(t),
    picture: (shot: Parameters<Rig['picture']>[0]) => rig.picture(shot),
    run: (config: Partial<RunConfig>) =>
      rig.run({ level: config.level ?? 'Auto', seconds: config.seconds ?? DEFAULT_SECONDS, warm: config.warm ?? DEFAULT_WARM, off: config.off ?? [], seed: config.seed ?? BENCH_SEED, sync: config.sync === true, keepFrames: config.keepFrames === true }),
  };
  rig.burden.work = numberParam(params, 'slow', 0);
  if (mode === 'api') return;

  const status = document.createElement('div');
  status.id = 'benchStatus';
  document.body.appendChild(status);
  const say = (text: string): void => {
    status.textContent = `Speed test. ${text} Keep this tab in front.`;
  };

  const go = async (): Promise<void> => {
    document.body.appendChild(status);
    const runs: RunResult[] = [];
    if (mode === 'all') {
      const seconds = numberParam(params, 'seconds', ALL_SECONDS);
      for (const [i, level] of GRAPHICS_LEVELS.entries()) {
        const r = await rig.run({ level, seconds, warm, off, seed }, t => say(`Level ${i + 1} of ${GRAPHICS_LEVELS.length}. ${t}`));
        runs.push(r);
        if (r.interrupted) break;
      }
    } else {
      const fixed = levelParam(params.get('gfx'));
      runs.push(await rig.run({ level: fixed ?? 'Auto', seconds: numberParam(params, 'seconds', DEFAULT_SECONDS), warm, off, seed }, say));
    }
    const finalEnv = environment(rig);
    (window as unknown as { __benchResult: unknown }).__benchResult = { env: finalEnv, runs };
    showCard(finalEnv, runs, () => void go());
  };
  await go();
}
