/**
 * What the movement solvers are fed with, from the simulation: one solver per player, stepped once per simulation step.
 * No three.js and no browser APIs, so the movement guard (tests/motion/match-guard.test.ts) runs the very same code as the
 * game page. src/render/players.ts wraps this and copies the poses onto the bodies; it adds nothing to what is fed.
 *
 * Each step the solver is given: the player's position, heading and speed; the ball as the look target; the kick
 * (a button held, a kick waiting for contact, the release); and the dribble (the held ball, the push, the gait clock).
 * A goal sends the scorer on the arms-wide celebration (movement only: the simulation carries on).
 *
 * The goalkeeper (a player the match marked with `World.setKeeper`) needs three things the solver has no pose for:
 *  - a dive and the time on the ground: the simulation slides him sideways with speed 0, which the solver would read as
 *    skating. So while he is diving or down his solver stands still where the dive began (speed 0, as if he stood), and the
 *    fall is drawn by the body's holder (src/render/players.ts) from `lean`, `drop`, the lean direction and the shift to where
 *    the simulation has him. When he gets up the solver restarts standing where he is (`reset` is true on that step).
 *  - holding the ball: the ball sits at chest height in his hands. The dribble and the kick view are told he is not dribbling
 *    and cannot kick a ball at his feet, and `hold` (0..1, eased) tells the drawing to raise his arms to it.
 *  - nothing else: he is an ordinary player on his feet.
 * The slide tackle, the knock-down and the throw-in (Milestone 4 drawing) are told to the solver as an `ActionView` (`fillActionView`):
 * the slide and the knock-down own the body, the throw-in blends the arms over it with the ball in both hands (`rig.hands`; the
 * taker's kick and dribble views say he cannot kick or dribble, so his legs stay as they are).
 * A player the simulation has put somewhere else (a kick-off, a restart: `World.placePlayer`, however short the move) restarts
 * his solver there. These restarts are cuts, not motion; `placements` counts them for the movement guard.
 */
import { ACT, CELEB, INSTEP, Locomotion, SIDE_FOOT, THROW, makeActionView, makeDribbleView, makeKickView, makePose, type ActionView, type DribbleView, type KickView, type Pose, type Skeleton } from '../motion';
import { SIM } from '../sim/config';
import type { KickKind, Player, World } from '../sim/world';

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
export const TELEPORT = 1.5;

/** The keeper's fall as it is drawn: how far over he leans at most (rad), how high the middle of his body lies on the ground (m), steps to stand up. */
export const KEEPER_DRAW = {
  leanMax: (80 * Math.PI) / 180,
  lyingZ: 0.3,
  /** Steps after the dive ends in which the body drops from where the dive took it to the ground. */
  fallSteps: 10,
  /** Steps at the end of his time on the ground in which he gets back up. */
  riseSteps: 30,
  /** How fast the arms come up to the held ball (per step, share of the remaining way). */
  holdEase: 0.12,
} as const;

const smooth01 = (t: number): number => {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  return x * x * (3 - 2 * x);
};

/**
 * What the solver is told about the slide, the knock-down and the throw-in, from the simulation (shared with the review page's
 * traces, so the sheets show what the game draws). A goalkeeper is never in them (he dives; src/render/feed.ts, `keeperFall`).
 */
export function fillActionView(world: World, i: number, p: Player, v: ActionView): ActionView {
  v.kind = ACT.none;
  v.remaining = 0;
  v.rising = false;
  v.lead = p.strongFoot === 'left' ? 0 : 1;
  v.throwState = THROW.none;
  v.throwU = 0;
  v.throwCharge = 0;
  if (p.keeper.side !== 0) return v;
  if (p.slide.active) {
    v.kind = ACT.slide;
    v.remaining = (p.slide.total - p.slide.step) * SIM.dt;
    v.rising = world.slidePhase(p) === 'rise';
  } else if (p.knocked > 0) {
    v.kind = ACT.knocked;
    v.remaining = p.knocked;
  }
  const lock = world.restartLock;
  if (v.kind === ACT.none && lock !== null && lock.throwIn && lock.taker === i && world.ball.owner === i) {
    if (p.kick.active && p.kick.throw) {
      v.throwState = THROW.throw;
      v.throwU = 1 - p.kick.stepsLeft / Math.max(1, p.kick.steps);
    } else {
      v.throwState = THROW.hold;
      let c = 0;
      for (const kind of KINDS) c = Math.max(c, Math.min(1, p.hold[kind] / HOLD_MAX[kind]));
      v.throwCharge = c;
    }
  }
  return v;
}

export interface FeedRig {
  loco: Locomotion;
  /**
   * The pose to draw: the solver's own, as it is. (Milestone 3, step 7 drew a copy with the free limbs' joints limited to 24
   * degrees a step; the solver now keeps every joint inside the 25 degree bar itself, with its feet where they are drawn, so
   * the copy is exact.)
   */
  pose: Pose;
  kick: KickView;
  dribble: DribbleView;
  action: ActionView;
  /** He holds the ball in both hands for a throw-in (the drawing puts the ball between his hands). */
  hands: boolean;
  /** The solver has been stood at the player and stepped since he became active. */
  live: boolean;
  /** The solver was restarted (stood at the player) on the last step. */
  reset: boolean;
  /**
   * Why, when it was: he became active ('active'), the simulation placed him ('placed'), he got up after a dive ('getUp').
   * 'kickoff' (the caller's flag with no placement) and 'teleport' (a jump of `TELEPORT` with no placement) are backstops
   * the movement guard expects never to see.
   */
  cut: '' | 'active' | 'placed' | 'getUp' | 'kickoff' | 'teleport';
  /** The player's gait clock's reset count as last seen (`GaitClock.resets`): a change is a placement. */
  gaitResets: number;
  /** The player's gait clock was running when last seen. */
  gaitRan: boolean;
  /** The player was placed on the step before. */
  placedBefore: boolean;
  /** Where the player was one step ago. */
  px: number;
  py: number;
  /** Keeper only: the solver stands at (fx, fy) while he dives and lies down; `away` is true meanwhile. */
  away: boolean;
  fx: number;
  fy: number;
  /** Keeper only, for the drawing: lean over sideways (rad, 0 upright), the middle of his body above the ground (m), the way he falls (unit, sim axes), and where the simulation has him relative to the solver (m). */
  lean: number;
  mid: number;
  leanX: number;
  leanY: number;
  shiftX: number;
  shiftY: number;
  /** Keeper only: the arms are raised to the held ball, 0..1. */
  hold: number;
}

export class SolverFeed {
  readonly rigs: FeedRig[];
  /** Whoever touched the ball last (a kick or a hold): the one who scored if it goes in. -1 when nobody has. */
  lastToucher = -1;
  /** Players the simulation placed (kick-off, restart) while their solvers ran: each one restarts his solver (a cut). For the guard. */
  placements = 0;
  /** The ball's `inNet` on the last step (the World's own kick-off takes it out of the net). */
  private ballInNet = 0;

  constructor(skeletons: readonly Skeleton[]) {
    this.rigs = skeletons.map((skel) => ({
      loco: new Locomotion(skel),
      pose: makePose(skel.count),
      kick: makeKickView(),
      dribble: makeDribbleView(),
      action: makeActionView(),
      hands: false,
      live: false,
      reset: false,
      cut: '',
      gaitResets: 0,
      gaitRan: false,
      placedBefore: false,
      px: 0,
      py: 0,
      away: false,
      fx: 0,
      fy: 0,
      lean: 0,
      mid: SIM.keeper.standZ,
      leanX: 0,
      leanY: 1,
      shiftX: 0,
      shiftY: 0,
      hold: 0,
    }));
  }

  /** Call once after every simulation step. `restarted`: the match has just put everybody at a kick-off. */
  step(world: World, restarted = false): void {
    const b = world.ball;
    // (the World's own kick-off after a goal, where it restarts play by itself (`autoRestart`, the practice pitch): it takes
    // the ball out of the net and puts every player back at his start without `World.placePlayer`. Seen here as the ball
    // leaving the net, it is a placement of everybody, whether or not the caller says so.)
    const worldKickoff = world.autoRestart && this.ballInNet !== 0 && b.inNet === 0;
    this.ballInNet = b.inNet;
    // who touched the ball last, then whether it went in
    if (world.lastKick.step === world.steps - 1 && world.lastKick.player >= 0) this.lastToucher = world.lastKick.player;
    else if (b.owner >= 0) this.lastToucher = b.owner;
    let scorer = -1;
    if (world.lastEvents.goal > 0) scorer = this.lastToucher >= 0 ? this.lastToucher : this.nearestActive(world);

    world.players.forEach((p, i) => {
      const rig = this.rigs[i];
      if (!rig) return;
      rig.reset = false;
      rig.cut = '';
      // (a placement leaves the gait clock unstarted until the simulation's next step, which restarts it and counts that:
      // either way it is seen here, whenever in the step the player was placed)
      // (a restart that follows an unstarted clock already seen is the same placement, not another)
      const placedNow = worldKickoff || !p.gait.started || (p.gait.resets !== rig.gaitResets && rig.gaitRan);
      rig.gaitResets = p.gait.resets;
      rig.gaitRan = p.gait.started;
      if (!p.active) {
        rig.live = false;
        rig.placedBefore = false;
        return;
      }
      const loco = rig.loco;
      const keeper = p.keeper.side !== 0;
      const away = keeper && p.keeper.mode !== 'ready';

      if (away) {
        // diving or on the ground: the solver stands where the dive began; the fall is drawn from the numbers below
        const k = p.keeper;
        rig.placedBefore = false;
        if (!rig.away || placedNow) {
          rig.away = true;
          rig.fx = k.fromX;
          rig.fy = k.fromY;
          if (!rig.live || placedNow) {
            // (placed while diving or down, his solver restarts where the dive now begins: a cut like any placement)
            if (rig.live) this.placements++;
            rig.cut = rig.live ? 'placed' : 'active';
            loco.reset(rig.fx, rig.fy, p.heading);
            rig.live = true;
            rig.reset = true;
          }
        }
        loco.setLookTarget(b.x, b.y);
        loco.setKick(null);
        loco.setDribble(null);
        loco.setAction(null);
        rig.hands = false;
        loco.step(rig.fx, rig.fy, p.heading, 0);
        this.copyPose(rig);
        this.keeperFall(p, rig);
        rig.px = p.x;
        rig.py = p.y;
        return;
      }

      // A cut, not motion: the simulation has put him somewhere (`World.placePlayer` for a kick-off, half-time or a restart
      // leaves his gait clock unstarted, and restarting it counts: `placedNow` above catches every placement, however short
      // and wherever in the step), he has just become active, or he is back on his feet after a dive. The solver restarts
      // standing where he is, as a clean cut (nothing from before it carries over: `Locomotion.reset`). (`TELEPORT` is a
      // backstop only: the movement guard checks that it never fires on its own.)
      // (a player placed on top of others is pushed clear of them on the next step, by the simulation's body collision: the
      // World's own kick-off puts a whole team on one spot. That push, however long, is part of his placement.)
      const settling = rig.placedBefore && Math.hypot(p.x - rig.px, p.y - rig.py) > TELEPORT;
      rig.placedBefore = placedNow;
      const placed = placedNow || settling;
      if (placed && rig.live) this.placements++;
      if (!rig.live || restarted || placed || rig.away || Math.hypot(p.x - rig.px, p.y - rig.py) > TELEPORT) {
        rig.cut = !rig.live ? 'active' : placed ? 'placed' : rig.away ? 'getUp' : restarted ? 'kickoff' : 'teleport';
        loco.reset(p.x, p.y, p.heading);
        rig.live = true;
        rig.reset = true;
        rig.away = false;
        rig.lean = 0;
        rig.mid = SIM.keeper.standZ;
        rig.shiftX = 0;
        rig.shiftY = 0;
      }
      rig.px = p.x;
      rig.py = p.y;
      if (i === scorer) loco.celebrate(CELEB.armsWide);
      loco.setLookTarget(b.x, b.y);
      loco.setAction(fillActionView(world, i, p, rig.action));
      rig.hands = rig.action.throwState !== THROW.none;
      loco.setKick(this.fillKick(world, i, p, rig.kick, rig.hands));
      loco.setDribble(this.fillDribble(world, i, p, rig.dribble, rig.hands));
      loco.step(p.x, p.y, p.heading, p.speed);
      this.copyPose(rig);
      if (keeper) {
        const target = p.keeper.holding ? 1 : 0;
        rig.hold += (target - rig.hold) * KEEPER_DRAW.holdEase;
        if (Math.abs(target - rig.hold) < 1e-3) rig.hold = target;
      }
    });
  }

  /** Copies the solver's pose into the drawn pose. */
  private copyPose(rig: FeedRig): void {
    const src = rig.loco.pose;
    rig.pose.rootPos.set(src.rootPos);
    rig.pose.rootRot.set(src.rootRot);
    rig.pose.local.set(src.local);
  }

  /** The keeper's fall for the drawing, from the simulation's dive numbers. Pure functions of his state, so nothing lags or pops. */
  private keeperFall(p: Player, rig: FeedRig): void {
    const k = p.keeper;
    const K = SIM.keeper;
    const D = KEEPER_DRAW;
    let dx = k.toX - k.fromX;
    let dy = k.toY - k.fromY;
    const d = Math.hypot(dx, dy);
    if (d > 0.15) {
      rig.leanX = dx / d;
      rig.leanY = dy / d;
    } else {
      // a dive in place falls to his left
      dx = -Math.sin(p.heading);
      dy = Math.cos(p.heading);
      rig.leanX = dx;
      rig.leanY = dy;
    }
    if (k.mode === 'diving') {
      const u = Math.min(1, k.diveStep / Math.max(1, k.diveSteps));
      rig.lean = D.leanMax * smooth01(u * 2.2);
      rig.mid = k.cz;
    } else {
      const down = k.downSteps - k.downLeft; // steps on the ground so far
      const fall = smooth01(down / D.fallSteps);
      const rise = smooth01(k.downLeft / D.riseSteps); // 1 while he lies, to 0 as he gets up
      rig.lean = D.leanMax * rise;
      rig.mid = (k.czTo + (D.lyingZ - k.czTo) * fall) * rise + K.standZ * (1 - rise);
    }
    rig.shiftX = p.x - rig.fx;
    rig.shiftY = p.y - rig.fy;
    rig.hold = 0;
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
  private fillKick(world: World, i: number, p: Player, v: KickView, throwing: boolean): KickView {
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
    // (a throw-in's throw is not a kick: his arms throw it and his legs stay as they are)
    const released = r.player === i && r.step === world.steps - 1 && r.kind !== 'throw';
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
    if (throwing || (k.active && k.throw)) {
      v.canKick = false;
      v.pending = false;
      v.charge = 0;
      v.chargeTime = 0;
    }
    return v;
  }

  /** What the solver reads about the dribble. A keeper with the ball in his hands is not dribbling it. */
  private fillDribble(world: World, i: number, p: Player, v: DribbleView, throwing: boolean): DribbleView {
    const b = world.ball;
    const inHands = (p.keeper.side !== 0 && p.keeper.holding) || throwing;
    v.lock = !inHands && p.holdSteps > 0 && b.owner === i;
    v.touch = !inHands && p.touchSteps > 0 && b.owner === i;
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
