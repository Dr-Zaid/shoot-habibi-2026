/**
 * The players of the game page: one body (src/render/character.ts) and one movement solver (src/motion/) per
 * controller. The solver is fed from the simulation once per simulation step (what the review page's traces do), and the
 * pose it made is copied onto the body every rendered frame. This file reads the simulation and never changes it.
 *
 * Each step the solver is given: the player's position, heading and speed; the ball as the look target; the kick
 * (a button held, a kick waiting for contact, the release); and the dribble (the held ball, the push, the gait clock).
 * A goal sends the scorer on the arms-wide celebration (movement only: the simulation carries on).
 */
import * as THREE from 'three';
import { CELEB, Locomotion, SIDE_FOOT, INSTEP, makeDribbleView, makeKickView, type DribbleView, type KickView } from '../motion';
import { SIM } from '../sim/config';
import type { KickKind, Player, World } from '../sim/world';
import { buildCharacter, type Character, type CharacterLook } from './character';

/** Seconds a kick button is held for full power, by kind (the simulation's own table, src/sim/world.ts). */
const HOLD_MAX: Record<KickKind, number> = {
  pass: SIM.kick.passHold,
  shoot: SIM.kick.shootHold,
  through: SIM.kick.passHold,
  long: SIM.kick.longHold,
};
const KINDS: readonly KickKind[] = ['pass', 'shoot', 'through', 'long'];
const styleOf = (k: KickKind) => (k === 'pass' || k === 'through' ? SIDE_FOOT : INSTEP);

/** A player further than this from where he was one step ago has been put somewhere else (a kick-off): the solver restarts there. */
const TELEPORT = 1.5;
/** Frames the "highest time" in the overlay is held for. */
const MAX_WINDOW = 180;

interface Rig {
  body: Character;
  loco: Locomotion;
  kick: KickView;
  dribble: DribbleView;
  /** The solver has been stood at the player and stepped since he became active. */
  live: boolean;
  px: number;
  py: number;
}

/** Time spent in the movement code, in milliseconds per rendered frame. */
export interface MotionStats {
  /** The last frame, a smoothed average, and the highest in the last few seconds. */
  last: number;
  avg: number;
  max: number;
}

export class PlayerBodies {
  private readonly rigs: Rig[];
  /** Whoever touched the ball last (a kick or a hold): the one who scored if it goes in. -1 when nobody has. */
  private lastToucher = -1;
  private frameMs = 0;
  private lastMs = 0;
  private avgMs = 0;
  private maxMs = 0;
  private windowMax = 0;
  private windowFrames = 0;

  constructor(scene: THREE.Scene, looks: readonly CharacterLook[]) {
    this.rigs = looks.map((look) => {
      const body = buildCharacter(look);
      body.root.visible = false;
      scene.add(body.root);
      return { body, loco: new Locomotion(body.skeleton), kick: makeKickView(), dribble: makeDribbleView(), live: false, px: 0, py: 0 };
    });
  }

  /** Call once after every simulation step. */
  step(world: World): void {
    const t0 = performance.now();
    const b = world.ball;
    // who touched the ball last, then whether it went in
    if (world.lastKick.step === world.steps - 1 && world.lastKick.player >= 0) this.lastToucher = world.lastKick.player;
    else if (b.owner >= 0) this.lastToucher = b.owner;
    let scorer = -1;
    if (world.lastEvents.goal > 0) scorer = this.lastToucher >= 0 ? this.lastToucher : this.nearestActive(world);

    world.players.forEach((p, i) => {
      const rig = this.rigs[i];
      if (!rig) return;
      if (!p.active) {
        rig.live = false;
        return;
      }
      const loco = rig.loco;
      if (!rig.live || Math.hypot(p.x - rig.px, p.y - rig.py) > TELEPORT) {
        loco.reset(p.x, p.y, p.heading);
        rig.live = true;
      }
      rig.px = p.x;
      rig.py = p.y;
      if (i === scorer) loco.celebrate(CELEB.armsWide);
      loco.setLookTarget(b.x, b.y);
      loco.setKick(this.fillKick(world, i, p, rig.kick));
      loco.setDribble(this.fillDribble(world, i, p, rig.dribble));
      loco.step(p.x, p.y, p.heading, p.speed);
    });
    this.frameMs += performance.now() - t0;
  }

  /** Call once per rendered frame: copies each solver's pose onto its body, and closes the frame's time count. */
  apply(world: World): void {
    const t0 = performance.now();
    world.players.forEach((p, i) => {
      const rig = this.rigs[i];
      if (!rig) return;
      const show = p.active && rig.live;
      rig.body.root.visible = show;
      if (show) rig.body.applyPose(rig.loco.pose);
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

  /** How far player `i`'s arms-wide celebration is in, 0..1 (0 when he is not celebrating). For the screenshot tool and debugging. */
  celebrationWeight(i: number): number {
    return this.rigs[i]?.loco.celebWeight ?? 0;
  }

  stats(): MotionStats {
    return { last: this.lastMs, avg: this.avgMs, max: this.maxMs };
  }

  dispose(): void {
    for (const r of this.rigs) {
      r.body.root.removeFromParent();
      r.body.dispose();
    }
  }

  private nearestActive(world: World): number {
    let best = -1;
    let bd = Infinity;
    world.players.forEach((p, i) => {
      if (!p.active) return;
      const d = Math.hypot(p.x - world.ball.x, p.y - world.ball.y);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    return best;
  }

  /** What the solver reads about the kick, copied from the simulation after a step (the same fields the review traces record). */
  private fillKick(world: World, i: number, p: Player, v: KickView): KickView {
    const b = world.ball;
    const k = p.kick;
    let chargeKind: KickKind | '' = '';
    let chargeTime = 0;
    for (const kind of KINDS) {
      if (p.hold[kind] > chargeTime) {
        chargeTime = p.hold[kind];
        chargeKind = kind;
      }
    }
    const r = world.lastKick;
    const released = r.player === i && r.step === world.steps - 1;
    v.canKick = (b.owner === i || (b.owner < 0 && Math.hypot(b.x - p.x, b.y - p.y) <= SIM.kick.kickReach)) && b.z <= 0.8 && b.inNet === 0;
    v.strongFoot = p.strongFoot === 'left' ? 0 : 1;
    v.chargeStyle = chargeKind ? styleOf(chargeKind) : INSTEP;
    v.charge = chargeKind ? Math.min(1, chargeTime / HOLD_MAX[chargeKind]) : 0;
    v.chargeTime = chargeKind ? chargeTime : 0;
    v.pending = k.active;
    v.style = styleOf(k.kind);
    v.foot = k.foot === 'left' ? 0 : 1;
    v.stepsLeft = k.stepsLeft;
    v.steps = k.steps;
    v.dirX = k.dirX;
    v.dirY = k.dirY;
    v.power = k.power;
    v.hold = k.hold;
    v.spotX = k.spotX;
    v.spotY = k.spotY;
    v.spotAhead = SIM.kick.spotAhead;
    v.spotSide = SIM.kick.spotSide;
    v.released = released;
    v.releaseX = released ? r.x : 0;
    v.releaseY = released ? r.y : 0;
    v.releaseZ = released ? r.z : 0;
    v.ballX = b.x;
    v.ballY = b.y;
    v.ballZ = b.z;
    v.ballRadius = SIM.ball.radius;
    return v;
  }

  /** What the solver reads about the dribble. */
  private fillDribble(world: World, i: number, p: Player, v: DribbleView): DribbleView {
    const b = world.ball;
    v.lock = p.holdSteps > 0 && b.owner === i;
    v.touch = p.touchSteps > 0 && b.owner === i;
    v.phase = p.gait.phase;
    v.strongFoot = p.strongFoot === 'left' ? 0 : 1;
    v.pushPhase = SIM.possession.pushPhase;
    v.pushed = world.lastPush.player === i && world.lastPush.step === world.steps - 1;
    v.ballX = b.x;
    v.ballY = b.y;
    v.ballZ = b.z;
    return v;
  }
}
