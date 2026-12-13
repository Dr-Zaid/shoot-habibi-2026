/**
 * The referee and his two assistants, drawn (Round 7, builder E). Where they stand and run is src/render/referee-brain.ts (no three.js,
 * tested on whole matches); this file gives them bodies and the movement solver, and puts them in the scene and in the replay.
 *
 * Drawing only: the simulation does not know them, and nothing here is ever fed back to it. Each man has the game's own body
 * (src/render/character.ts, the cheapest one, which every graphics level can draw) and the game's own movement solver
 * (src/motion/locomotion.ts), told what any player is told: where he is, which way he faces, how fast he goes, and a look target (the
 * ball). The three wear a colour no team wears (`REFEREE_KIT`; tests/referee.test.ts checks every team's kits against it).
 *
 * The replay: the stage's recorder (src/render/replay-record.ts) remembers the players, not these three, so this keeps a ring of its own
 * with the same frame numbers (one frame per recorded step), and `applyRecorded` draws the three as they were at a moment.
 */
import * as THREE from 'three';
import { J, JOINT_COUNT, Locomotion, makePose, slerpQuat, type Pose } from '../motion';
import type { GraphicsLevel } from '../ui/graphics';
import type { World } from '../sim/world';
import { buildCharacter, SKIN_TONES, type Character, type CharacterLook } from './character';
import { askedStyle, castHere, peopleFor, playerStyle, Squad, type Cast } from './human';
import type { MatchLook } from './kits';
import { PlayerShadows } from './stadium/shadows';
import { flagArmPose, Officials, type Official } from './referee-brain';

/** The one colour of the officials' shirts: a hot magenta. No team's kit is within a colour distance of 40 (CIE Lab) of it. */
export const REFEREE_SHIRT = '#f20cf2';
/** The kit: shirt, black shorts and socks, black boots. The number is the shirt's own colour, so there is none to see. */
export const REFEREE_KIT = { shirt: REFEREE_SHIRT, sleeves: REFEREE_SHIRT, trim: '#14161b', shorts: '#14161b', socks: '#14161b', boots: '#14161b', number: REFEREE_SHIRT } as const;
export const FLAG_COLOURS = ['#ffd400', '#e0202a'] as const;

/** The three: the referee, then the assistants on the +y and the -y touchline. */
export const OFFICIAL_LOOKS: readonly CharacterLook[] = [
  { skin: SKIN_TONES.light, hair: 'buzz', hairColour: '#2b1b12', beard: 'stubble', build: 1, height: 1.82, kit: { ...REFEREE_KIT }, number: 1 },
  { skin: SKIN_TONES.tan, hair: 'short', hairColour: '#16100c', beard: 'none', build: 0.97, height: 1.78, kit: { ...REFEREE_KIT }, number: 2 },
  { skin: SKIN_TONES.fair, hair: 'short', hairColour: '#6b4a2a', beard: 'goatee', build: 1.02, height: 1.8, kit: { ...REFEREE_KIT }, number: 3 },
];

const NAMES = ['Referee', 'Assistant referee 1', 'Assistant referee 2'];
const POSE_FLOATS = 3 + 4 + JOINT_COUNT * 4;
const META = 3; // live, cut, flag weight
/** Frames remembered: the same as the recorder's (eight seconds of steps). */
const FRAMES = 480;

/** The realistic bodies' looks: no number (a blank one), no name. */
const REAL_LOOKS: readonly MatchLook[] = OFFICIAL_LOOKS.map((l) => ({ ...l, number: ' ' as unknown as number, side: 0 as const, keeper: false }));
/** How much larger than usual a man must be on the screen for the finer versions of the body, by graphics level (as src/render/players.ts). */
const THRIFT: Record<GraphicsLevel, number> = { Minimum: 2, Low: 1.5, Medium: 1.15, High: 1, Ultra: 0.85 };
/** Steps a change of bodies waits for the ball to go dead before it happens anyway. */
const PATIENCE = 420;

export class Referee {
  private readonly brain = new Officials();
  private readonly looks = OFFICIAL_LOOKS;
  /** Whoever is drawn now: the classic bodies, or the three of the realistic squad. One list for good: the shadows keep it. */
  private readonly bodies: Character[];
  private readonly classics: Character[];
  private squad: Squad | null = null;
  private next: Squad | null = null;
  private waited = 0;
  private failed = false;
  private level: GraphicsLevel = 'Medium';
  private readonly solvers: Locomotion[];
  private readonly poses: Pose[];
  private readonly shadows: PlayerShadows;
  private readonly flags: THREE.Group[] = [];
  private readonly flagWeight = [0, 0, 0];
  private live = false;
  // the replay's memory
  private readonly mem = new Float32Array(FRAMES * 3 * POSE_FLOATS);
  private readonly memMeta = new Float32Array(FRAMES * 3 * META);
  private readonly a = new Float64Array(8);
  /** Milliseconds spent stepping the solvers on the last step (for the frame budget). */
  lastMs = 0;

  constructor(private readonly scene: THREE.Scene) {
    this.classics = this.looks.map((l) => buildCharacter(l));
    this.bodies = [...this.classics];
    this.solvers = this.bodies.map((b) => new Locomotion(b.skeleton));
    this.poses = this.bodies.map((b) => makePose(b.skeleton.count));
    this.bodies.forEach((b, i) => {
      b.root.visible = false;
      b.root.name = NAMES[i]!;
      scene.add(b.root);
    });
    // the assistants' flags: a short pole and a yellow and red cloth, in the right hand
    for (const i of [1, 2]) this.flags[i] = this.buildFlag(this.bodies[i]!);
    this.shadows = new PlayerShadows(scene, this.bodies);
  }

  /** One mesh, one draw call: a thin pole down the arm, past the hand, and a cloth of two halves, yellow over red, at its end. */
  private buildFlag(body: Character): THREE.Group {
    const yellow = new THREE.Color(FLAG_COLOURS[0]);
    const red = new THREE.Color(FLAG_COLOURS[1]);
    const white = new THREE.Color('#d9d9d9');
    const pos: number[] = [];
    const col: number[] = [];
    // a quad from four corners (x, y, z), two triangles, one colour
    const quad = (c: THREE.Color, p: number[][]) => {
      for (const i of [0, 1, 2, 0, 2, 3]) {
        pos.push(...p[i]!);
        col.push(c.r, c.g, c.b);
      }
    };
    // the pole: two thin crossed strips from the wrist (z = 0.03) to 0.45 down the arm; the bone's z is along the arm, and down is -z
    quad(white, [[-0.01, 0, 0.03], [0.01, 0, 0.03], [0.01, 0, -0.45], [-0.01, 0, -0.45]]);
    quad(white, [[0, -0.01, 0.03], [0, 0.01, 0.03], [0, 0.01, -0.45], [0, -0.01, -0.45]]);
    // the cloth: 0.3 across and 0.17 along the pole, the yellow half above the red, seen from the side as he runs
    quad(yellow, [[0, 0.0, -0.3], [0, 0.0, -0.47], [0, 0.15, -0.47], [0, 0.15, -0.3]]);
    quad(red, [[0, -0.15, -0.3], [0, -0.15, -0.47], [0, 0.0, -0.47], [0, 0.0, -0.3]]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const flag = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    flag.frustumCulled = false;
    const g = new THREE.Group();
    g.add(flag);
    body.bones[J.wristR]!.add(g);
    return g;
  }

  // ------------------------------------------------------------------------------------------------ stepping

  /** Call once after every simulation step (a match only: a practice pitch has no referee). */
  step(world: World): void {
    this.live = world.players.length === 22;
    if (!this.live) return;
    this.change(world.dead || world.restartLock !== null);
    const t0 = performance.now();
    this.brain.step(world);
    const b = world.ball;
    this.brain.men.forEach((m, i) => {
      const loco = this.solvers[i]!;
      if (m.cut) loco.reset(m.x, m.y, m.heading);
      loco.setLookTarget(b.x, b.y);
      loco.step(m.x, m.y, m.heading, m.speed);
      const dst = this.poses[i]!;
      dst.rootPos.set(loco.pose.rootPos);
      dst.rootRot.set(loco.pose.rootRot);
      dst.local.set(loco.pose.local);
      const want = m.flag > 0 ? 1 : 0;
      this.flagWeight[i] = this.flagWeight[i]! + (want - this.flagWeight[i]!) * 0.12;
    });
    this.lastMs = performance.now() - t0;
  }

  /** The men, for the tests and the pictures. */
  get men(): readonly Official[] {
    return this.brain.men;
  }

  // ------------------------------------------------------------------------------------------------ drawing

  /** Call once per rendered frame: the poses onto the bodies. */
  apply(): void {
    for (let i = 0; i < 3; i++) this.draw(i, this.poses[i]!, this.live, this.flagWeight[i]!);
  }

  private draw(i: number, pose: Pose, show: boolean, flag: number): void {
    const body = this.bodies[i]!;
    body.root.visible = show;
    if (!show) return;
    // the referee runs with the officials' arms too (no flag: raise 0)
    body.applyPose(flagArmPose(pose, i > 0 ? flag : 0, this.scratch));
  }

  private readonly scratch = makePose();

  /** Realistic, unless the person chose the classic ones or the machine is at its last resort (as src/render/players.ts). */
  private wanted(): boolean {
    return playerStyle() === 'realistic' && (this.level !== 'Minimum' || askedStyle() === 'realistic');
  }

  /**
   * Call from the scene's own onBeforeRender (after the scene's matrices are up to date): the shadows and, for the realistic bodies, which
   * version of each is drawn for this camera. The realistic three come once the people's files are here (the players' own squad fetches them);
   * until then, and at the lowest level, the classic bodies stand in.
   */
  beforeRender(renderer: THREE.WebGLRenderer, camera: THREE.Camera, level: GraphicsLevel): void {
    this.level = level;
    if (this.squad && (camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
      this.squad.thrift = THRIFT[level];
      this.squad.update(camera as THREE.PerspectiveCamera, renderer.getRenderTarget()?.height ?? renderer.domElement.height);
    }
    this.shadows.update(this.live ? level : 'Minimum');
    if (!this.squad && !this.next && !this.failed && this.wanted()) {
      const cast = castHere();
      if (cast) this.make(cast);
    }
  }

  private make(cast: Cast): void {
    try {
      this.next = new Squad(cast, REAL_LOOKS, peopleFor(REAL_LOOKS));
    } catch (e) {
      this.failed = true;
      console.warn('The realistic referee could not be made; the classic one stays.', e);
    }
  }

  /** Changes the bodies when a change is due and the moment is quiet (play is dead, or it has been waiting a while). */
  private change(quiet: boolean): void {
    const back = this.squad !== null && !this.wanted();
    if (!this.next && !back) return;
    if (!quiet && ++this.waited < PATIENCE) return;
    this.waited = 0;
    const old = this.squad;
    if (back) {
      this.squad = null;
      this.bodies.splice(0, 3, ...this.classics);
    } else {
      this.squad = this.next!;
      this.next = null;
      this.squad.group.name = 'Referee squad';
      this.scene.add(this.squad.group);
      this.bodies.splice(0, 3, ...this.squad.men);
      this.squad.men.forEach((m, i) => {
        m.root.name = `${NAMES[i]!} (realistic)`;
        this.scene.add(m.root);
        m.root.visible = false;
        const flag = this.flags[i];
        if (flag) m.bones[J.wristR]!.add(flag);
      });
    }
    for (const b of this.classics) if (this.squad) b.root.visible = false;
    if (back) for (const i of [1, 2]) this.classics[i]!.bones[J.wristR]!.add(this.flags[i]!);
    old?.dispose();
  }

  // ------------------------------------------------------------------------------------------------ the replay

  /** Call after the recorder has taken a step: remembers the three as they were drawn on the recorder's newest frame. */
  remember(frame: number): void {
    const s = (frame % FRAMES) * 3;
    for (let i = 0; i < 3; i++) {
      const o = (s + i) * POSE_FLOATS;
      const p = this.poses[i]!;
      for (let k = 0; k < 3; k++) this.mem[o + k] = p.rootPos[k]!;
      for (let k = 0; k < 4; k++) this.mem[o + 3 + k] = p.rootRot[k]!;
      for (let k = 0; k < JOINT_COUNT * 4; k++) this.mem[o + 7 + k] = p.local[k]!;
      const q = (s + i) * META;
      this.memMeta[q] = this.live ? 1 : 0;
      this.memMeta[q + 1] = this.brain.men[i]!.cut ? 1 : 0;
      this.memMeta[q + 2] = this.flagWeight[i]!;
    }
  }

  private readonly blend = makePose();

  /** Draws the three as they were at a moment of the recording (the recorder's frame numbers, with a fraction). `oldest`, `newest`: its range. */
  applyRecorded(moment: number, oldest: number, newest: number): void {
    const m = Math.max(oldest, Math.min(newest, moment));
    const fa = Math.floor(m);
    const fb = Math.min(newest, fa + 1);
    const t = m - fa;
    for (let i = 0; i < 3; i++) {
      const ia = ((fa % FRAMES) * 3 + i) * POSE_FLOATS;
      const ib = ((fb % FRAMES) * 3 + i) * POSE_FLOATS;
      const ma = ((fa % FRAMES) * 3 + i) * META;
      const mb = ((fb % FRAMES) * 3 + i) * META;
      const show = this.memMeta[ma]! > 0;
      const u = this.memMeta[mb + 1]! > 0 ? 0 : t; // not blended across a cut
      const { rootPos, rootRot, local } = this.blend;
      for (let k = 0; k < 3; k++) rootPos[k] = this.mem[ia + k]! + (this.mem[ib + k]! - this.mem[ia + k]!) * u;
      this.turn(rootRot, 0, ia + 3, ib + 3, u);
      for (let j = 1; j < JOINT_COUNT; j++) this.turn(local, j * 4, ia + 7 + j * 4, ib + 7 + j * 4, u);
      const flag = this.memMeta[ma + 2]! + (this.memMeta[mb + 2]! - this.memMeta[ma + 2]!) * u;
      this.draw(i, this.blend, show, flag);
    }
  }

  private turn(out: Float64Array, oo: number, a: number, b: number, t: number): void {
    for (let k = 0; k < 4; k++) {
      this.a[k] = this.mem[a + k]!;
      this.a[4 + k] = this.mem[b + k]!;
    }
    slerpQuat(out, oo, this.a, 0, this.a, 4, t);
  }

  dispose(): void {
    this.shadows.dispose();
    this.squad?.dispose();
    this.next?.dispose();
    for (const f of this.flags) {
      f?.removeFromParent();
      f?.traverse((c) => {
        if (!(c instanceof THREE.Mesh)) return;
        c.geometry.dispose();
        (c.material as THREE.Material).dispose();
      });
    }
    for (const b of this.classics) {
      b.root.removeFromParent();
      b.dispose();
    }
  }
}
