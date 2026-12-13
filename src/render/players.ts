/**
 * The players of the game page: one body (src/render/character.ts) and one movement solver (src/motion/) per
 * player. The solvers are fed from the simulation once per simulation step (src/render/feed.ts, the same code the movement
 * guard test runs), and the pose each made is copied onto its body every rendered frame. This file reads the simulation and
 * never changes it.
 *
 * Practice mode has two bodies (one per controller); a match has 22. A goalkeeper's fall and his arms round the held ball are
 * drawn here, on top of the solver's pose (see the notes in feed.ts): each body sits in a holder group, which tips him over
 * about the middle of his body for a dive and carries him to where the simulation has him.
 */
import * as THREE from 'three';
import { J, quatFromAxisAngle, quatFromYawPitchRoll } from '../motion';
import { SIM } from '../sim/config';
import type { World } from '../sim/world';
import { buildCharacter, type Character, type CharacterLook } from './character';
import { applyKitPattern } from './kits';
import { PlayerShadows } from './stadium/shadows';
import { SolverFeed } from './feed';
import type { DrawnRig, ReplayFrame } from './replay-record';

/** Frames the "highest time" in the overlay is held for. */
const MAX_WINDOW = 180;

/** The arms round a held ball: both arms forward and a little in, the elbows bent (radians). */
const HOLD_ARM = { pitch: (-58 * Math.PI) / 180, roll: (-13 * Math.PI) / 180, bend: (62 * Math.PI) / 180 } as const;

/** Time spent in the movement code, in milliseconds per rendered frame. */
export interface MotionStats {
  /** The last frame, a smoothed average, and the highest in the last few seconds. */
  last: number;
  avg: number;
  max: number;
}

export class PlayerBodies {
  private readonly bodies: Character[];
  private readonly holders: THREE.Group[];
  readonly feed: SolverFeed;
  readonly shadows: PlayerShadows;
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

  constructor(scene: THREE.Scene, looks: readonly CharacterLook[]) {
    this.bodies = looks.map((look) => {
      const body = buildCharacter(look);
      applyKitPattern(body);
      return body;
    });
    this.holders = this.bodies.map((body) => {
      const holder = new THREE.Group();
      body.root.visible = false;
      holder.add(body.root);
      scene.add(holder);
      return holder;
    });
    this.shadows = new PlayerShadows(scene, this.bodies);
    this.feed = new SolverFeed(this.bodies.map((b) => b.skeleton));
  }

  /** Call once after every simulation step. `restarted`: the match has put everybody at a kick-off on this step. */
  step(world: World, restarted = false): void {
    const t0 = performance.now();
    this.feed.step(world, restarted);
    this.frameMs += performance.now() - t0;
  }

  /** Call once per rendered frame: copies each solver's pose onto its body, and closes the frame's time count. */
  apply(world: World): void {
    const t0 = performance.now();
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
    frame.rigs.forEach((rig, i) => this.place(i, rig, rig.live, keeper(i)));
  }

  /** The motion skeletons the bodies were built on, in the players' order. */
  get skeletons() {
    return this.bodies.map((b) => b.skeleton);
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
    this.shadows.dispose();
    this.holders.forEach((h, i) => {
      h.removeFromParent();
      this.bodies[i]?.dispose();
    });
  }
}
