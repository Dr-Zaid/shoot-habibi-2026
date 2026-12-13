/**
 * What the movement solvers are fed with, from the simulation: one solver per player, stepped once per simulation step.
 * No three.js and no browser APIs, so the movement guard (tests/motion/match-guard.test.ts) runs the very same code as the
 * game page. src/render/players.ts wraps this and copies the poses onto the bodies; it adds nothing to what is fed.
 *
 * Each step the solver is given: the player's position, heading and speed; the ball as the look target; the kick
 * (a button held, a kick waiting for contact, the release); and the dribble (the held ball, the push, the gait clock).
 * A goal sends the scorer on the arms-wide celebration (movement only: the simulation carries on).
 *
 * The goalkeeper (a player the match marked with `World.setKeeper`) has a solver of his own, `KeeperLocomotion` (src/motion/keeper/): the
 * ordinary one with the set stance, the saves, the dives, the time on the ground and the held ball over it. What he is told about the ball
 * and the dive comes from src/render/keeper-view.ts. His pose is the whole of him, where he really is: the numbers of the old drawn fall
 * (`lean`, `shiftX` and the rest, which the recorder and the bodies still read) stay at rest. While he holds the ball the dribble and the
 * kick are told he has none at his feet, and the ball is drawn between his hands (`heldBall`).
 * The slide tackle, the knock-down and the throw-in (Milestone 4 drawing) are told to the solver as an `ActionView` (`fillActionView`):
 * the slide and the knock-down own the body, the throw-in blends the arms over it with the ball in both hands (`rig.hands`; the
 * taker's kick and dribble views say he cannot kick or dribble, so his legs stay as they are).
 * A player the simulation has put somewhere else (a kick-off, a restart: `World.placePlayer`, however short the move) restarts
 * his solver there. These restarts are cuts, not motion; `placements` counts them for the movement guard.
 */
import { ACT, AIRK, CELEB, INSTEP, Locomotion, SIDE_FOOT, THROW, makeActionView, makeAirView, makeDribbleView, makeKickView, makePose, setFinish, type ActionView, type AirView, type DribbleView, type KickView, type Pose, type Skeleton } from '../motion';
import { KeeperLocomotion, OUT } from '../motion/keeper';
import { SIM } from '../sim/config';
import { naturalCurl } from '../sim/strike';
import type { KickKind, Player, World } from '../sim/world';
import { fillKeeperView } from './keeper-view';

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

/**
 * What the solver is told about the slide, the knock-down and the throw-in, from the simulation (shared with the review page's
 * traces, so the sheets show what the game draws). A goalkeeper is never in them (he dives; src/motion/keeper/).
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

/**
 * What the solver is told about a touch in the air (a header, a chest or thigh control, a volley) and the standing tackle's poke (Track P),
 * from the simulation (src/sim/world.ts `Player.air` and `Player.stand`). Shared with the review page's traces. A goalkeeper is never in it.
 */
export function fillAirView(world: World, p: Player, v: AirView): AirView {
  const b = world.ball;
  v.kind = AIRK.none;
  v.ballX = b.x;
  v.ballY = b.y;
  v.ballZ = b.z;
  v.resolved = false;
  v.stumble = false;
  v.touched = false;
  if (p.keeper.side !== 0) return v;
  const a = p.air;
  if (a.active) {
    v.kind = a.kind === 'header' ? AIRK.header : a.kind === 'volley' ? AIRK.volley : a.kind === 'chest' ? AIRK.chest : AIRK.thigh;
    v.step = a.step;
    v.contact = a.contact;
    v.takeoff = a.takeoff;
    v.land = a.land;
    v.lift = a.lift;
    v.total = a.total;
    // the middle of the part that meets the ball, where the simulation has it now (carried with him, stretched to the spot, lifted by the jump)
    const pt = world.airPoint(p);
    v.hitX = pt.x;
    v.hitY = pt.y;
    v.hitZ = pt.z;
    // the body faces the ball as it comes (a header half-way to where it goes; a volley where it goes)
    let fx = -a.ux;
    let fy = -a.uy;
    if (a.kind === 'header') {
      fx += a.dirX * 0.6;
      fy += a.dirY * 0.6;
    } else if (a.kind === 'volley') {
      fx = a.dirX;
      fy = a.dirY;
    }
    const l = Math.hypot(fx, fy) || 1;
    v.faceX = fx / l;
    v.faceY = fy / l;
    // the volley's foot is his strong foot; the thigh's the one on the ball's side
    const side = (a.x - p.x) * -v.faceY + (a.y - p.y) * v.faceX;
    v.foot = a.kind === 'thigh' ? (side >= 0 ? 0 : 1) : a.foot === 'left' ? 0 : 1;
    v.resolved = a.outcome !== 'open';
    v.touched = world.lastAir.step === world.steps - 1 && world.players[world.lastAir.player] === p;
    if (v.touched) {
      // where the ball was met (it has gone on since, in the same step)
      v.ballX = world.lastAir.x;
      v.ballY = world.lastAir.y;
      v.ballZ = world.lastAir.z;
    }
    return v;
  }
  const s = p.stand;
  if (s.active) {
    v.kind = AIRK.poke;
    v.step = s.step;
    v.contact = s.contact;
    v.takeoff = -1;
    v.land = -1;
    v.lift = 0;
    v.total = s.total;
    v.hitX = b.x;
    v.hitY = b.y;
    v.hitZ = b.z;
    const fx = b.x - p.x;
    const fy = b.y - p.y;
    const l = Math.hypot(fx, fy);
    v.faceX = l > 0.05 ? fx / l : s.dirX;
    v.faceY = l > 0.05 ? fy / l : s.dirY;
    v.foot = s.foot === 'left' ? 0 : 1;
    v.resolved = s.outcome !== 'open';
    v.stumble = s.outcome === 'miss' || s.outcome === 'blocked';
    v.touched = s.step === s.contact && (s.outcome === 'won' || s.outcome === 'loose' || s.outcome === 'kept');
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
  /** The touch in the air or the standing tackle's poke (Track P). */
  air: AirView;
  /** He holds the ball in both hands for a throw-in (the drawing puts the ball between his hands). */
  hands: boolean;
  /** The solver has been stood at the player and stepped since he became active. */
  live: boolean;
  /** The solver was restarted (stood at the player) on the last step. */
  reset: boolean;
  /**
   * Why, when it was: he became active ('active') or the simulation placed him ('placed'). (A keeper getting up after a dive, 'getUp',
   * was a cut until his own solver drew the dive; nothing sets it now.)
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
  /**
   * The old drawn fall of a keeper, at rest: `away` false, no lean, no shift, his arms his own. The recorder stores these numbers and the
   * bodies read them, so they stay until both let go of them.
   */
  away: boolean;
  fx: number;
  fy: number;
  lean: number;
  mid: number;
  leanX: number;
  leanY: number;
  shiftX: number;
  shiftY: number;
  hold: number;
  /** He is jockeying: backing off a carrier in front of him, drawn facing the carrier (`JOCKEY`). */
  owned: boolean;
  jockey: boolean;
  /** Round 7: the step he last lost the ball without kicking it (-1: not lately); the ratings his running style was made from; his
   * stamina averaged over the last minute or so (the simulation's own fatigue measure, `src/sim/rules/subs.ts`, uses 75 s). */
  lostAt: number;
  styleOf: object | null;
  tired: number;
}

/**
 * The jockey (Track P): the simulation turns a man the way he moves, so a defender backing off a carrier would be drawn with his back to
 * him. While he backs off an opponent with the ball within `near` m (moving at most `speed` m/s, his way more than `away` off the line to
 * the carrier), the solver is told he faces the carrier; it steps him backwards on its own (the gait follows where he goes). It ends past
 * `far` m or once he moves towards the carrier.
 */
export const JOCKEY = { near: 4, far: 5.5, speed: 4.2, away: -0.3 } as const;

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
      air: makeAirView(),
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
      owned: false,
      lostAt: -1,
      styleOf: null,
      tired: 1,
      jockey: false,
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
      const keeper = p.keeper.side !== 0;
      if (keeper !== rig.loco instanceof KeeperLocomotion) {
        // marked as a keeper (or no longer one): he moves with the other solver from here, which starts with a cut
        rig.loco = keeper ? new KeeperLocomotion(rig.loco.skel) : new Locomotion(rig.loco.skel);
        rig.styleOf = null;
        rig.live = false;
      }
      const loco = rig.loco;

      // A cut, not motion: the simulation has put him somewhere (`World.placePlayer` for a kick-off, half-time or a restart
      // leaves his gait clock unstarted, and restarting it counts: `placedNow` above catches every placement, however short
      // and wherever in the step), or he has just become active. The solver restarts
      // standing where he is, as a clean cut (nothing from before it carries over: `Locomotion.reset`). (`TELEPORT` is a
      // backstop only: the movement guard checks that it never fires on its own.)
      // (a player placed on top of others is pushed clear of them on the next step, by the simulation's body collision: the
      // World's own kick-off puts a whole team on one spot. That push, however long, is part of his placement.)
      const settling = rig.placedBefore && Math.hypot(p.x - rig.px, p.y - rig.py) > TELEPORT;
      rig.placedBefore = placedNow;
      const placed = placedNow || settling;
      if (placed && rig.live) this.placements++;
      if (!rig.live || restarted || placed || Math.hypot(p.x - rig.px, p.y - rig.py) > TELEPORT) {
        rig.cut = !rig.live ? 'active' : placed ? 'placed' : restarted ? 'kickoff' : 'teleport';
        loco.reset(p.x, p.y, p.heading);
        rig.live = true;
        rig.reset = true;
      }
      rig.px = p.x;
      rig.py = p.y;
      if (i === scorer) loco.celebrate(CELEB.armsWide);
      loco.setLookTarget(b.x, b.y);
      const dx = b.x - p.x, dy = b.y - p.y;
      const r = world.lastKick;
      // the ball taken off him: lost without a kick of his own, and an opponent has it within half a second
      if (rig.owned && !rig.reset && b.owner !== i && !(r.player === i && r.step === world.steps - 1)) rig.lostAt = world.steps;
      const holder = b.owner >= 0 ? world.players[b.owner] : undefined;
      if (holder && holder.team === p.team) rig.lostAt = -1;
      const lost = rig.lostAt >= 0 && !!holder && world.steps - rig.lostAt <= 30;
      if (lost || world.steps - rig.lostAt > 30) rig.lostAt = -1;
      rig.owned = b.owner === i;
      if (!keeper) {
        // his own way of running, from his data (again when another man takes this place)
        if (rig.styleOf !== p.ratings) {
          rig.styleOf = p.ratings;
          rig.tired = p.stamina;
          loco.runStyle(p.ratings.pace ?? 75, p.ratings.strength ?? 75, p.ratings.dribbling ?? 75, i * 31 + Math.round(p.height * 100));
        }
        // tired: his bar low now, or low on average over the last minute or so (late in a match: he has run a lot)
        rig.tired += ((p.stamina - rig.tired) * SIM.dt) / 75;
        const worn = (0.9 - rig.tired) / 0.35;
        const stamina = Math.min(p.stamina, 0.46 - 0.4 * (worn <= 0 ? 0 : worn >= 1 ? 1 : worn * worn * (3 - 2 * worn)));
        const vv = b.vx * b.vx + b.vy * b.vy;
        const pass = b.owner < 0 && r.player !== i && world.players[r.player]?.team === p.team && r.kind !== 'shoot';
        const eta = pass && vv > 4 ? -(dx * b.vx + dy * b.vy) / vv : -1;
        const near = eta > 0 && eta < 1 && Math.hypot(dx + eta * b.vx, dy + eta * b.vy) < 2;
        loco.situation(p.ratings.pace ?? 75, stamina, near ? eta : -1, lost, world.steps, i, dx * dx + dy * dy > 400 && !near);
      }
      loco.setAction(fillActionView(world, i, p, rig.action));
      loco.setAir(fillAirView(world, p, rig.air));
      rig.hands = rig.action.throwState !== THROW.none;
      loco.setKick(this.fillKick(world, i, p, rig.kick, rig.hands));
      loco.setDribble(this.fillDribble(world, i, p, rig.dribble, rig.hands));
      if (loco instanceof KeeperLocomotion) {
        // (a ball rolled out of his hands is not kicked: his legs stay the keeper's)
        const out = fillKeeperView(world, i, p, loco.view).out;
        if (out === OUT.roll) loco.setKick(null);
        // (one kicked from the hands is wound up like any kick, though the ball is not at his feet yet)
        else if (out === OUT.punt) rig.kick.canKick = true;
      }
      loco.step(p.x, p.y, this.facing(world, i, p, rig), p.speed);
      this.copyPose(rig);
    });
  }

  /** The heading the solver is told: his own, or towards the carrier while he jockeys (`JOCKEY`). */
  private facing(world: World, i: number, p: Player, rig: FeedRig): number {
    const b = world.ball;
    const o = b.owner >= 0 && b.owner !== i ? world.players[b.owner] : undefined;
    if (!o || o.team === p.team || p.keeper.side !== 0 || p.speed > JOCKEY.speed || p.air.active || p.stand.active || p.kick.active) {
      rig.jockey = false;
      return p.heading;
    }
    const dx = o.x - p.x;
    const dy = o.y - p.y;
    const d = Math.hypot(dx, dy);
    const along = p.speed > 0.3 && d > 1e-6 ? (Math.cos(p.heading) * dx + Math.sin(p.heading) * dy) / d : 1;
    if (!rig.jockey && d < JOCKEY.near && along < JOCKEY.away) rig.jockey = true;
    else if (rig.jockey && (d > JOCKEY.far || along > 0)) rig.jockey = false;
    return rig.jockey ? Math.atan2(dy, dx) : p.heading;
  }

  /** Copies the solver's pose into the drawn pose. */
  private copyPose(rig: FeedRig): void {
    const src = rig.loco.pose;
    rig.pose.rootPos.set(src.rootPos);
    rig.pose.rootRot.set(src.rootRot);
    rig.pose.local.set(src.local);
  }

  /** Where the ball is drawn while a keeper has it in his hands (world, into `out`); false when none has. The simulation keeps it at a fixed height in front of him. */
  heldBall(world: World, out: Float64Array): boolean {
    const loco = this.rigs[world.ball.owner]?.loco;
    return loco instanceof KeeperLocomotion && loco.heldBall(out);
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
    // (a header or a volley is drawn by the air body, not as a kick off the ground)
    const released = r.player === i && r.step === world.steps - 1 && r.kind !== 'throw' && r.part === 'foot';
    v.canKick = (b.owner === i || (b.owner < 0 && Math.hypot(b.x - p.x, b.y - p.y) <= SIM.kick.kickReach)) && b.z <= 0.8 && b.inNet === 0;
    v.strongFoot = p.strongFoot === 'left' ? 0 : 1;
    v.chargeStyle = chargeKind ? styleOf(chargeKind) : INSTEP;
    v.charge = chargeKind ? Math.min(1, chargeTime / HOLD_MAX[chargeKind]) : 0;
    v.chargeTime = chargeKind ? chargeTime : 0;
    v.pending = k.active;
    v.style = styleOf(k.kind);
    v.foot = k.foot === 'left' ? 0 : 1;
    // the shot's finish: the kick's own once it is waiting; while Shoot is held, what his input asks for (the practice page's style)
    const held = p.shotHeld.style !== 'power' ? p.shotHeld.style : world.strikeStyle[i] ?? 'plain';
    if (k.active) setFinish(v, k.kind === 'shoot', k.style, k.curlSign, v.foot);
    else setFinish(v, chargeKind === 'shoot', held, p.shotHeld.curl || naturalCurl(p.x, p.y, Math.cos(p.heading), Math.sin(p.heading), p.strongFoot), v.strongFoot);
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
