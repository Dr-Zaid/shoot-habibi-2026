/**
 * The players of the game page: one body (src/render/character.ts) and one movement solver (src/motion/) per
 * player. The solvers are fed from the simulation once per simulation step (src/render/feed.ts, the same code the movement
 * guard test runs), and the pose each made is copied onto its body every rendered frame. This file reads the simulation and
 * never changes it.
 *
 * Practice mode has two bodies (one per controller); a match has 22. A goalkeeper's fall and his arms round the held ball are
 * drawn here, on top of the solver's pose (see the notes in feed.ts): each body sits in a holder group, which tips him over
 * about the middle of his body for a dive and carries him to where the simulation has him.
 *
 * Two kinds of body can stand in the holders: the classic ones (src/render/character.ts), there from the first frame, and the
 * realistic ones (src/render/human/), whose files come while the match already runs. They change places at a quiet moment (the
 * ball is dead, or a few seconds have gone by); the solvers, the replay's memory and the shadows never notice.
 */
import * as THREE from 'three';
import { J, makeSkeleton, quatFromAxisAngle, quatFromYawPitchRoll, type Skeleton } from '../motion';
import type { GraphicsLevel } from '../ui/graphics';
import { SIM } from '../sim/config';
import type { World } from '../sim/world';
import { buildCharacter, type Character, type CharacterLook } from './character';
import { applyKitPattern } from './kits';
import { askedStyle, castHere, fetchCast, onPlayerStyle, peopleFor, playerStyle, Squad } from './human';
import { PlayerShadows } from './stadium/shadows';
import { SolverFeed } from './feed';
import type { DrawnRig, ReplayFrame } from './replay-record';

/** Frames the "highest time" in the overlay is held for. */
const MAX_WINDOW = 180;

/** The arms round a held ball: both arms forward and a little in, the elbows bent (radians). */
const HOLD_ARM = { pitch: (-58 * Math.PI) / 180, roll: (-13 * Math.PI) / 180, bend: (62 * Math.PI) / 180 } as const;

/** A camera for getting shaders ready when no picture has been drawn yet (the shaders do not depend on it). */
const SPARE_CAMERA = new THREE.PerspectiveCamera();
/** Simulation steps a change of bodies waits for the ball to go dead before it happens anyway. */
const PATIENCE = 240;
/** How much larger than usual a man must be on the screen for the finer versions, and how many may be close up, by graphics level. */
const THRIFT: Record<GraphicsLevel, { thrift: number; mostClose: number }> = {
  Minimum: { thrift: 2, mostClose: 2 }, Low: { thrift: 1.5, mostClose: 4 }, Medium: { thrift: 1.15, mostClose: 8 }, High: { thrift: 1, mostClose: 14 }, Ultra: { thrift: 0.85, mostClose: 22 },
};

/** Time spent in the movement code, in milliseconds per rendered frame. */
export interface MotionStats {
  /** The last frame, a smoothed average, and the highest in the last few seconds. */
  last: number;
  avg: number;
  max: number;
}

export class PlayerBodies {
  /** Whoever is drawn now, classic or realistic. One list for good: the shadows keep it too. */
  private readonly bodies: Character[];
  private readonly holders: THREE.Group[];
  readonly skeletons: readonly Skeleton[];
  readonly feed: SolverFeed;
  readonly shadows: PlayerShadows;
  private squad: Squad | null = null;
  /** A squad that is ready and waits for its moment. */
  private next: Squad | null = null;
  private making = false;
  /** When the match last moved: a match standing still (before the kick-off, paused, behind a menu) can change bodies at once. */
  private steppedAt = -1e9;
  private failed = false;
  private waited = 0;
  private drawn = 0; // pictures drawn so far
  private level: GraphicsLevel = 'Medium';
  private readonly quiet: () => void;
  private gone = false;
  private frameMs = 0;
  private lastMs = 0;
  private avgMs = 0;
  private maxMs = 0;
  private windowMax = 0;
  private windowFrames = 0;
  private readonly axis = new THREE.Vector3();
  private readonly pivot = new THREE.Vector3();
  private readonly qp = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly armQ = new THREE.Quaternion();
  private readonly tmpQ = new Float64Array(4);

  constructor(private readonly scene: THREE.Scene, private readonly looks: readonly CharacterLook[], private readonly renderer?: THREE.WebGLRenderer) {
    this.holders = looks.map(() => { const h = new THREE.Group(); scene.add(h); return h; });
    const cast = castHere();
    if (cast && this.wanted()) {
      this.squad = new Squad(cast, looks, peopleFor(looks));
      scene.add(this.squad.group);
      this.bodies = [...this.squad.men];
    } else this.bodies = this.classics();
    this.seat();
    this.skeletons = looks.map((l) => makeSkeleton(l.height, l.build));
    this.shadows = new PlayerShadows(scene, this.bodies);
    this.feed = new SolverFeed(this.bodies.map((b) => b.skeleton));
    this.quiet = onPlayerStyle(() => (this.waited = PATIENCE));
    // the files are asked for as the page starts, drawn or not (a test may play without drawing); they never hold anything up
    if (renderer && !cast && this.wanted()) queueMicrotask(() => void fetchCast(renderer));
  }

  private classics(): Character[] {
    return this.looks.map((look) => {
      const body = buildCharacter(look);
      applyKitPattern(body);
      return body;
    });
  }
  private seat(): void {
    this.bodies.forEach((body, i) => {
      body.root.visible = false;
      this.holders[i]!.add(body.root);
    });
  }

  /** Realistic, unless the person chose the classic ones or the machine is at its last resort (asked for in the address, always). */
  private wanted(): boolean {
    return playerStyle() === 'realistic' && (this.level !== 'Minimum' || askedStyle() === 'realistic');
  }
  /** What is drawn now, for the tests, the speed test and the settings. */
  get style(): 'realistic' | 'classic' {
    return this.squad ? 'realistic' : 'classic';
  }
  /**
   * A goal: if the realistic players are ready and waiting, they come in now, before the celebration's first close-up. False when they
   * are wanted but not in yet: then the goal is shown from the match camera, never with the old bodies close up.
   */
  readyForCloseUps(): boolean {
    if (this.next && this.wanted()) this.change(true);
    return this.settled;
  }

  /** True when no change of bodies is under way or to come (also when the files could not be had). */
  get settled(): boolean {
    return this.wanted() ? this.squad !== null || this.failed : this.squad === null;
  }
  /** The realistic squad, when it is the one drawn. */
  get realistic(): Squad | null {
    return this.squad;
  }

  /**
   * Call when the scene's matrices are up to date and before anything is drawn (the scene's own onBeforeRender): the shadows, and
   * for the realistic players which version each is drawn in for this camera.
   */
  beforeRender(renderer: THREE.WebGLRenderer, camera: THREE.Camera, level: GraphicsLevel): void {
    this.level = level;
    if (this.squad && (camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
      Object.assign(this.squad, THRIFT[level]);
      this.squad.update(camera as THREE.PerspectiveCamera, renderer.getRenderTarget()?.height ?? renderer.domElement.height);
    }
    this.shadows.update(level);
    // the first picture is on its way: now the people's files may come (they never hold the match up)
    if (!this.squad && !this.next && !this.making && ++this.drawn > 1 && this.wanted()) void this.make(renderer, camera);
  }

  /** Puts a squad together and lets the browser get its shaders ready, while the classic bodies play on. */
  private async make(renderer: THREE.WebGLRenderer, camera: THREE.Camera): Promise<void> {
    this.making = true;
    const cast = await fetchCast(renderer);
    this.failed = !cast;
    if (!cast || this.gone) return; // `making` stays set: without files there is nothing to try again
    const squad = new Squad(cast, this.looks, peopleFor(this.looks));
    squad.warm(renderer);
    // the same shaders are needed twice: for the picture itself and for the film's own (src/render/film.ts)
    const film = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    const was = renderer.getRenderTarget();
    const ready: Promise<unknown>[] = [];
    for (const target of [film, null]) { renderer.setRenderTarget(target); ready.push(renderer.compileAsync(squad.sample, camera, this.scene)); }
    renderer.setRenderTarget(was);
    await Promise.race([Promise.all(ready), new Promise((r) => setTimeout(r, 6000))]);
    film.dispose();
    this.making = false;
    if (this.gone || !this.wanted()) return squad.dispose();
    this.next = squad;
    this.waited = 0;
  }

  /** Changes the bodies if a change is due and this is a good moment for it. */
  private change(quiet: boolean): void {
    const back = this.squad !== null && !this.wanted();
    if (!this.next && !back) return;
    if (!quiet && ++this.waited < PATIENCE) return;
    this.waited = 0;
    const old = [...this.bodies];
    const oldSquad = this.squad;
    if (back) {
      this.squad = null;
      this.bodies.splice(0, old.length, ...this.classics());
    } else {
      this.squad = this.next!;
      this.next = null;
      this.scene.add(this.squad.group);
      this.bodies.splice(0, old.length, ...this.squad.men);
    }
    this.seat();
    if (oldSquad) oldSquad.dispose();
    else for (const b of old) { b.root.removeFromParent(); b.dispose(); }
  }

  /** Call once after every simulation step. `restarted`: the match has put everybody at a kick-off on this step. */
  step(world: World, restarted = false): void {
    const t0 = performance.now();
    this.feed.step(world, restarted);
    this.steppedAt = performance.now();
    // the files may be in while nothing is drawn (a page stepped by a test, the menus): the squad is put together all the same
    if (this.renderer && !this.squad && !this.next && !this.making && castHere() && this.wanted()) void this.make(this.renderer, SPARE_CAMERA);
    this.change(restarted || world.dead || world.players.length < 22);
    this.frameMs += performance.now() - t0;
  }

  /** Call once per rendered frame: copies each solver's pose onto its body, and closes the frame's time count. */
  apply(world: World): void {
    const t0 = performance.now();
    if (this.next && performance.now() - this.steppedAt > 300) this.change(true);
    this.squad?.ball.set(world.ball.x, world.ball.z, -world.ball.y);
    world.players.forEach((p, i) => {
      const rig = this.feed.rigs[i];
      if (rig) this.place(i, rig, p.active && rig.live, p.keeper.side !== 0);
    });
    this.frameMs += performance.now() - t0;
    this.lastMs = this.frameMs;
    this.frameMs = 0;
    this.avgMs += (this.lastMs - this.avgMs) * 0.05;
    this.windowMax = Math.max(this.windowMax, this.lastMs);
    if (++this.windowFrames >= MAX_WINDOW) {
      this.maxMs = this.windowMax;
      this.windowMax = 0;
      this.windowFrames = 0;
    }
    this.maxMs = Math.max(this.maxMs, this.lastMs);
  }

  /** Draws everybody as a recording has them, through the very same placing as live play. */
  applyFrame(frame: ReplayFrame, keeper: (i: number) => boolean): void {
    this.squad?.ball.set(frame.ball[0]!, frame.ball[2]!, -frame.ball[1]!);
    frame.rigs.forEach((rig, i) => this.place(i, rig, rig.live, keeper(i)));
  }

  private place(i: number, rig: DrawnRig, show: boolean, keeper: boolean): void {
    const body = this.bodies[i];
    const holder = this.holders[i];
    if (!body || !holder) return;
    body.root.visible = show;
    if (!show) return;
    body.applyPose(rig.pose);
    // the keeper: raise the arms to a held ball, and tip him over for a dive
    if (keeper && rig.hold > 0.001) this.raiseArms(body, rig.hold);
    if (keeper && (rig.away || rig.lean > 0.001)) {
      // tip about the middle of his body (where the solver has him, standing), then carry him to where the simulation has him
      const lx = rig.leanX;
      const ly = rig.leanY;
      this.axis.set(-ly, 0, -lx).normalize(); // up x (the way he falls, in scene axes (x, -y))
      this.q.setFromAxisAngle(this.axis, rig.lean);
      this.pivot.set(rig.fx, SIM.keeper.standZ, -rig.fy);
      holder.quaternion.copy(this.q);
      // world = shift + pivot + Q (x - pivot), the middle of the body at `mid`: position = shift + pivot - Q pivot
      const qp = this.qp.copy(this.pivot).applyQuaternion(this.q);
      holder.position.set(this.pivot.x + rig.shiftX - qp.x, rig.mid - SIM.keeper.standZ + this.pivot.y - qp.y, this.pivot.z - rig.shiftY - qp.z);
    } else {
      holder.quaternion.identity();
      holder.position.set(0, 0, 0);
    }
  }

  /** Both arms blended `w` (0..1) of the way to holding a ball against the chest. */
  private raiseArms(body: Character, w: number): void {
    for (const side of [1, -1] as const) {
      const shoulder = body.bones[side === 1 ? J.shoulderL : J.shoulderR];
      const elbow = body.bones[side === 1 ? J.elbowL : J.elbowR];
      if (!shoulder || !elbow) continue;
      quatFromYawPitchRoll(this.tmpQ, 0, 0, HOLD_ARM.pitch, side * HOLD_ARM.roll);
      this.armQ.set(this.tmpQ[0]!, this.tmpQ[1]!, this.tmpQ[2]!, this.tmpQ[3]!);
      shoulder.quaternion.slerp(this.armQ, w);
      quatFromAxisAngle(this.tmpQ, 0, 0, 1, 0, -HOLD_ARM.bend);
      this.armQ.set(this.tmpQ[0]!, this.tmpQ[1]!, this.tmpQ[2]!, this.tmpQ[3]!);
      elbow.quaternion.slerp(this.armQ, w);
    }
  }

  /**
   * Where the ball is when a throw-in taker holds it in both hands (world space, into `out`), after the last step; false when nobody
   * does. The simulation keeps a held ball at his feet; the drawing puts it between his hands until it is thrown.
   */
  handsPosition(world: World, out: Float64Array): boolean {
    const owner = world.ball.owner;
    const rig = this.feed.rigs[owner];
    if (owner < 0 || !rig || !rig.hands || !rig.live) return false;
    rig.loco.handsMid(out);
    return true;
  }

  /** How far player `i`'s arms-wide celebration is in, 0..1 (0 when he is not celebrating). For the screenshot tool and debugging. */
  celebrationWeight(i: number): number {
    return this.feed.rigs[i]?.loco.celebWeight ?? 0;
  }

  stats(): MotionStats {
    return { last: this.lastMs, avg: this.avgMs, max: this.maxMs };
  }

  dispose(): void {
    this.gone = true;
    this.quiet();
    this.shadows.dispose();
    for (const h of this.holders) h.removeFromParent();
    for (const b of this.bodies) b.dispose();
    this.squad?.dispose();
    this.next?.dispose();
  }
}
