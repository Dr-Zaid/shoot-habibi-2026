/**
 * The simulation of the players and the ball, fixed 60 steps per second. Built with two players by default (the
 * practice pitch); a match builds it with 22, each on a team. It knows nothing of a match: no score, no clock, no halves.
 * Pure and deterministic: no three.js, no browser APIs, no wall clock, no unseeded random numbers.
 */
import { SIM } from './config';
import { GaitClock } from '../motion/gait';
import { Rng } from './rng';
import { stickSpeed, stickValue } from './stick';

export interface SimInput {
  /** -1..1, right is positive. */
  x: number;
  /** -1..1, UP on the screen is positive. */
  y: number;
  pass: boolean;
  shoot: boolean;
  through: boolean;
  long: boolean;
  /** 0..1 */
  sprint: number;
  /** 0..1 */
  close: number;
}

export const NO_INPUT: SimInput = Object.freeze({
  x: 0,
  y: 0,
  pass: false,
  shoot: false,
  through: false,
  long: false,
  sprint: 0,
  close: 0,
});

export type KickKind = 'pass' | 'shoot' | 'through' | 'long';
export type Foot = 'left' | 'right';

/**
 * A kick waiting for its contact moment (Milestone 2, "The kick timing"). Set when the button is let go; the ball
 * leaves on the step `stepsLeft` reaches 0. Read-only outside the simulation: the movement solver reads it to time
 * the swing.
 */
export interface PendingKick {
  active: boolean;
  kind: KickKind;
  /** The foot that kicks (the player's strong foot). */
  foot: Foot;
  /** True when he held the ball when the button was let go: the carry brings it to the kick spot. False: a loose ball. */
  held: boolean;
  /** Whole steps from letting go to contact, and the steps still to go. */
  steps: number;
  stepsLeft: number;
  /** Direction (unit) and power (0..1), fixed when the button was let go. */
  dirX: number;
  dirY: number;
  power: number;
  /** Seconds the button was held. */
  hold: number;
  /** Where the ball's centre will be at contact, predicted every step by the simulation's own rules (exact on the last step). */
  spotX: number;
  spotY: number;
  /** The carry's ease to the kick spot: the ball's offset from him when it began, and over how many steps (0 = not begun). */
  fromX: number;
  fromY: number;
  easeSteps: number;
}

/** The moment the ball left a foot: the step, who kicked it, with which foot, and the spot it left from. */
export interface KickRelease {
  step: number;
  player: number;
  kind: KickKind;
  foot: Foot;
  x: number;
  y: number;
  z: number;
}

/** What a marked goalkeeper is doing: standing ('ready'), in the air or sliding ('diving'), or on the ground after a dive ('down'). */
export type KeeperMode = 'ready' | 'diving' | 'down';

/**
 * The goalkeeper's own state (Milestone 3, step 4). Everything here is inert for a player who is not marked as a keeper
 * (`side` 0): the default world, the practice pitch and every outfield player are untouched. A keeper is marked with
 * `World.setKeeper`, which also seeds his own random numbers (for the parry's direction and the chance a hard shot beats
 * his hands), so the world never draws from anybody else's generator.
 */
export interface KeeperState {
  /** The goal he defends: -1 the left-hand goal, 1 the right-hand goal, 0 he is not a keeper. */
  side: -1 | 0 | 1;
  mode: KeeperMode;
  /** The ball is in his hands (it follows him at chest height). Only inside his own penalty area. */
  holding: boolean;
  /** Seconds before his hands can take a ball again (after a touch). */
  handLock: number;
  /** The height (m) of the middle of his body: standing, or where the dive has taken it. */
  cz: number;
  /** The dive: steps done and in all, where it starts and ends (x, y, height of the body's middle). */
  diveStep: number;
  diveSteps: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  czFrom: number;
  czTo: number;
  /** On the ground: steps still to go, and in all. */
  downLeft: number;
  downSteps: number;
  rng: Rng;
}

function newKeeper(): KeeperState {
  return {
    side: 0,
    mode: 'ready',
    holding: false,
    handLock: 0,
    cz: SIM.keeper.standZ,
    diveStep: 0,
    diveSteps: 1,
    fromX: 0,
    fromY: 0,
    toX: 0,
    toY: 0,
    czFrom: SIM.keeper.standZ,
    czTo: SIM.keeper.standZ,
    downLeft: 0,
    downSteps: 0,
    rng: new Rng(0),
  };
}

/** The last time a keeper's hands met the ball: the step, which keeper, what came of it, and the ball's place and speed then (step -1: never). */
export interface SaveRecord {
  step: number;
  player: number;
  /** 'catch': he holds it. 'parry': he turned it away. 'beaten': he got a hand to it and it went on, slowed. */
  kind: 'catch' | 'parry' | 'beaten';
  x: number;
  y: number;
  z: number;
  speed: number;
  /** How near the middle of his reach the ball was heading (0 the centre, 1 the edge). */
  stretch: number;
  /** He was diving when it happened. */
  diving: boolean;
}

/** A player's skill ratings, 1 to 99, by name (pace, passing, ...). Empty until a team file fills them; the physics does not read them yet. */
export type PlayerRatings = Readonly<Record<string, number>>;

export interface Player {
  /** Which team: 0 or 1. Teammates never tackle or bump each other. */
  team: number;
  /** His ratings, 1 to 99. A hook for the computer players and the goalkeeper (later steps); nothing in this file reads them. */
  ratings: PlayerRatings;
  /** Standing height (m), 1.80 by default. Below 1.80 the touch rhythm (the ball's distance and its swing) scales with it (see `heightScale`). */
  height: number;
  active: boolean;
  x: number;
  y: number;
  heading: number;
  speed: number;
  stamina: number;
  exhausted: boolean;
  sprintAmount: number;
  closeAmount: number;
  /** Seconds each kick button has been held. */
  hold: Record<KickKind, number>;
  /** 0..1, the largest charge among held buttons. For the power ring. */
  power: number;
  prev: Record<KickKind, boolean>;
  /** A button that must be let go before it can kick again (set when a tackle used it up). */
  swallow: Record<KickKind, boolean>;
  /** Seconds this player cannot take control of the ball. */
  lockout: number;
  /** Seconds this player cannot tackle (after losing the ball to a tackle). */
  tackleLock: number;
  /** Seconds he has been standing still. */
  stillTime: number;
  /** The stick direction (rad) of the last 0.3 s, one entry per step, NaN while the stick is at rest. */
  stickHist: number[];
  stickHistIndex: number;
  feintSteps: number;
  feintDx: number;
  feintDy: number;
  /** The foot he kicks with. Right unless his data says left (team files, later). */
  strongFoot: Foot;
  /** Goalkeeper abilities: inert unless he is marked with `World.setKeeper`. */
  readonly keeper: KeeperState;
  /** The kick waiting for contact, if any. */
  readonly kick: PendingKick;
  /** The speed the stick asks for on this step (m/s). */
  targetSpeed: number;
  /** Seconds he has been held up by other bodies while trying to move (body collision only); a long jam makes him sidestep (see `movePlayer`). */
  jam: number;
  /**
   * His gait clock (M2 step 5), stepped every step he is active, by the same rules as the movement solver's clock
   * (src/motion/gait.ts). One full turn of its phase is one stride; the left foot lands at 0, the right at 0.5.
   */
  readonly gait: GaitClock;
  /** Consecutive steps he has held the ball with no kick button held and no kick waiting (the clocks agree then). */
  holdSteps: number;
  /** Consecutive steps of that while moving fast enough to touch the ball along. */
  touchSteps: number;
  /** The strong foot's phase relative to the push (0..1, 0 = the push), last step; NaN until known. */
  pushU: number;
}

/** A push: the step, who pushed the ball on, and with which foot. */
export interface PushEvent {
  step: number;
  player: number;
  foot: Foot;
}

export interface Ball {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Player index who holds the ball, or -1 while it is loose. */
  owner: number;
  /** While held: the direction (rad) and distance (m) of the ball from the owner's feet (the touch rhythm comes on top). */
  carryAngle: number;
  carryDist: number;
  /** Seconds the current owner cannot be tackled or bumped. */
  protect: number;
  /** Which goal's net the ball is in: -1 left, 1 right, 0 none. */
  inNet: -1 | 0 | 1;
  outTimer: number;
  netTimer: number;
  lastTouch: number;
}

export interface SimEvents {
  goal: number; // count of goals this step (0 or 1)
  touches: number;
  kicks: number;
}

export const wrapPi = (a: number) => {
  let x = a;
  while (x > Math.PI) x -= 2 * Math.PI;
  while (x < -Math.PI) x += 2 * Math.PI;
  return x;
};
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

const HOLD_MAX: Record<KickKind, number> = {
  pass: SIM.kick.passHold,
  shoot: SIM.kick.shootHold,
  through: SIM.kick.passHold,
  long: SIM.kick.longHold,
};
const KINDS: KickKind[] = ['pass', 'shoot', 'through', 'long'];
const HIST_STEPS = Math.max(1, Math.round(SIM.possession.heavyWindow / SIM.dt));
const START_X = [-10, 10] as const;

/**
 * The share by which a player's reach-sized values (the touch rhythm) scale: his height over the default, for a
 * player shorter than 1.80 m, whose leg cannot reach the 1.80 m values; exactly 1 at 1.80 m and for anyone taller (his
 * leg reaches them with room to spare, and stretching them further put his full-sprint push foot 16 cm from the ball).
 */
export function heightScale(p: { height: number }): number {
  return Math.min(1, p.height / SIM.player.height);
}

function newPlayer(team: number, x: number, y: number, heading: number): Player {
  return {
    team,
    ratings: {},
    height: SIM.player.height,
    active: false,
    x,
    y,
    heading,
    speed: 0,
    stamina: 1,
    exhausted: false,
    sprintAmount: 0,
    closeAmount: 0,
    hold: { pass: 0, shoot: 0, through: 0, long: 0 },
    power: 0,
    prev: { pass: false, shoot: false, through: false, long: false },
    swallow: { pass: false, shoot: false, through: false, long: false },
    lockout: 0,
    tackleLock: 0,
    stillTime: 0,
    stickHist: new Array<number>(HIST_STEPS).fill(NaN),
    stickHistIndex: 0,
    feintSteps: 0,
    feintDx: 0,
    feintDy: 0,
    strongFoot: 'right',
    keeper: newKeeper(),
    kick: {
      active: false,
      kind: 'pass',
      foot: 'right',
      held: false,
      steps: 0,
      stepsLeft: 0,
      dirX: 1,
      dirY: 0,
      power: 0,
      hold: 0,
      spotX: 0,
      spotY: 0,
      fromX: 0,
      fromY: 0,
      easeSteps: 0,
    },
    targetSpeed: 0,
    jam: 0,
    gait: new GaitClock(),
    holdSteps: 0,
    touchSteps: 0,
    pushU: Number.NaN,
  };
}

/** Steps from letting go of a kick button to contact (SIM.kick.contact in whole 60 Hz steps: 6 for a pass, 8 for a shot). */
export function contactSteps(kind: KickKind): number {
  return Math.max(1, Math.round(SIM.kick.contact[kind] / SIM.dt));
}

/** Turn rate (rad/s) and speed lost per radian turned, at this speed: tight at a jog, limited at full sprint. */
export function turnRate(speed: number): number {
  const c = SIM.player;
  return lerp(c.turnRateJog, c.turnRateSprint, clamp((speed - c.jogSpeed) / (c.sprintSpeed - c.jogSpeed), 0, 1));
}
export function turnLoss(speed: number): number {
  const c = SIM.player;
  return lerp(c.turnLossJog, c.turnLossSprint, clamp((speed - c.jogSpeed) / (c.sprintSpeed - c.jogSpeed), 0, 1));
}

/** One player's team and where he starts. */
export interface PlayerSpec {
  team: number;
  x: number;
  y: number;
  heading: number;
}

/** The default: the two players of the practice pitch, team 0 on the left facing right, team 1 on the right facing left. */
const DEFAULT_PLAYERS: readonly PlayerSpec[] = [
  { team: 0, x: START_X[0], y: 0, heading: 0 },
  { team: 1, x: START_X[1], y: 0, heading: Math.PI },
];

export class World {
  readonly players: Player[];
  /**
   * True (the default): the world puts the ball back by itself, one second after it left the pitch, and kicks off again
   * two seconds after a goal. A match sets it to false and does both itself.
   */
  autoRestart = true;
  /**
   * False (the default): players pass through each other, as in the practice pitch with its two players. A match turns it
   * on: every player is then a circle of `SIM.player.bodyRadius` and overlapping players are pushed apart each step.
   */
  collision = false;
  readonly ball: Ball = {
    x: 0,
    y: 0,
    z: SIM.ball.radius,
    vx: 0,
    vy: 0,
    vz: 0,
    owner: -1,
    carryAngle: 0,
    carryDist: SIM.possession.gapWalk,
    protect: 0,
    inNet: 0,
    outTimer: 0,
    netTimer: 0,
    lastTouch: -1,
  };
  time = 0;
  steps = 0;
  goals = 0;
  readonly lastEvents: SimEvents = { goal: 0, touches: 0, kicks: 0 };
  /**
   * A human's pass assist (set by a match before a step, cleared by the step): the player who lets go of a kick button on
   * that step kicks with `assistPower` (0..1) instead of the power his hold gave. -1: none. Direction is never touched here:
   * the match turns the stick it gives the world.
   */
  assistPlayer = -1;
  assistPower = 0;
  /** Scratch for `separatePlayers`: how far each player was pushed this step (m). */
  private pushX: number[] = [];
  private pushY: number[] = [];
  /** The last time the ball left a foot (step -1: never). */
  readonly lastKick: KickRelease = { step: -1, player: -1, kind: 'pass', foot: 'right', x: 0, y: 0, z: 0 };
  /** The last push of a held ball on the gait clock (step -1: never). */
  readonly lastPush: PushEvent = { step: -1, player: -1, foot: 'right' };
  /** The last time a keeper's hands met the ball (step -1: never), and how many of each there have been. */
  readonly lastSave: SaveRecord = { step: -1, player: -1, kind: 'catch', x: 0, y: 0, z: 0, speed: 0, stretch: 0, diving: false };
  readonly saves = { catch: 0, parry: 0, beaten: 0 };
  /** The players marked as goalkeepers (at most one per goal). */
  private readonly keeperIdx: number[] = [];

  /** Without an argument: the two players of the practice pitch. With one: these players, in this order (index = place in the list). */
  constructor(specs: readonly PlayerSpec[] = DEFAULT_PLAYERS) {
    this.players = specs.map((s) => newPlayer(s.team, s.x, s.y, s.heading));
  }

  /**
   * Puts a player at a spot facing a direction, standing still, with nothing pending (no kick, no held button, no feint).
   * His stamina is kept. For a match's kick-offs and restarts.
   */
  placePlayer(index: number, x: number, y: number, heading: number): void {
    const p = this.players[index];
    if (!p) return;
    p.x = x;
    p.y = y;
    p.heading = heading;
    p.speed = 0;
    p.sprintAmount = 0;
    p.closeAmount = 0;
    p.power = 0;
    for (const k of KINDS) {
      p.hold[k] = 0;
      p.prev[k] = false;
      p.swallow[k] = false;
    }
    p.lockout = 0;
    p.tackleLock = 0;
    p.stillTime = 0;
    p.jam = 0;
    p.stickHist.fill(NaN);
    p.feintSteps = 0;
    p.kick.active = false;
    p.gait.started = false;
  }

  /** Puts the ball at rest on the pitch, loose, nobody holding it and no kick pending. Its last toucher is forgotten (-1). */
  placeBall(x: number, y: number): void {
    const b = this.ball;
    b.x = x;
    b.y = y;
    b.z = SIM.ball.radius;
    b.vx = b.vy = b.vz = 0;
    b.owner = -1;
    b.protect = 0;
    b.inNet = 0;
    b.outTimer = 0;
    b.netTimer = 0;
    b.lastTouch = -1;
    for (const p of this.players) p.kick.active = false;
  }

  setActive(index: number, active: boolean): void {
    const p = this.players[index];
    if (p) {
      p.active = active;
      if (!active) {
        p.kick.active = false;
        p.gait.started = false;
      }
    }
  }

  /**
   * Marks a player as the goalkeeper of the goal on `side` (-1 left, 1 right), ready and standing, and seeds his own random
   * numbers. A match calls this at every kick-off (the sides change at half-time), which also ends any dive or hold.
   */
  setKeeper(index: number, side: -1 | 1, seed: number): void {
    const p = this.players[index];
    if (!p) return;
    const k = p.keeper;
    k.side = side;
    k.mode = 'ready';
    k.holding = false;
    k.handLock = 0;
    k.cz = SIM.keeper.standZ;
    k.rng.state = seed;
    if (!this.keeperIdx.includes(index)) this.keeperIdx.push(index);
  }

  /** True when (x, y) is inside the penalty area of the goal on `side`. */
  inArea(side: number, x: number, y: number): boolean {
    return side * x >= SIM.pitch.length / 2 - SIM.keeper.areaDepth && Math.abs(y) <= SIM.keeper.areaHalfWidth;
  }

  /**
   * A dive towards (tx, ty) at height tz (where the ball will pass), by the keeper `index`: a fast move sideways (up to
   * `diveRange`) with the body going low or up, then `downSeconds` on the ground. Only a standing keeper who is not holding the
   * ball can dive. Returns false if he could not.
   */
  keeperDive(index: number, tx: number, ty: number, tz: number, downSeconds: number): boolean {
    const p = this.players[index];
    const K = SIM.keeper;
    if (!p || !p.active || p.keeper.side === 0 || p.keeper.mode !== 'ready' || p.keeper.holding) return false;
    const k = p.keeper;
    let dx = tx - p.x;
    let dy = ty - p.y;
    const d = Math.hypot(dx, dy);
    if (d > K.diveRange) {
      dx *= K.diveRange / d;
      dy *= K.diveRange / d;
    }
    const dist = Math.min(d, K.diveRange);
    const height = clamp(tz, 0.1, SIM.goal.height);
    const seconds = this.diveSeconds(dist, height);
    k.mode = 'diving';
    k.diveStep = 0;
    k.diveSteps = Math.max(1, Math.round(seconds / SIM.dt));
    k.fromX = p.x;
    k.fromY = p.y;
    k.toX = p.x + dx;
    k.toY = p.y + dy;
    k.czFrom = K.standZ;
    k.czTo = clamp(height - 0.5, K.diveMinCz, K.diveMaxCz);
    k.cz = K.standZ;
    k.downSteps = Math.max(1, Math.round(downSeconds / SIM.dt));
    k.downLeft = 0;
    p.kick.active = false;
    return true;
  }

  /** How long a dive takes (s): a push-off, the way across, and the climb for a high ball. A 2.3 m dive to a low ball: 0.55 s; across and up to the top corner: about 0.95 s. */
  diveSeconds(distance: number, height: number): number {
    const K = SIM.keeper;
    return K.diveBase + Math.min(distance, K.diveRange) / K.diveSideSpeed + Math.max(0, clamp(height, 0.1, SIM.goal.height) - K.diveFlatZ) / K.diveUpSpeed;
  }

  /** A quick sidestep to the right (+1) or left (-1) of where the player faces. */
  feint(index: number, dir: -1 | 1): void {
    const p = this.players[index];
    if (!p || !p.active || p.feintSteps > 0) return;
    const side = p.heading - (Math.PI / 2) * dir; // +1 = right-hand side of the facing direction
    p.feintSteps = SIM.feint.steps;
    p.feintDx = (Math.cos(side) * SIM.feint.distance) / SIM.feint.steps;
    p.feintDy = (Math.sin(side) * SIM.feint.distance) / SIM.feint.steps;
  }

  /** Advance one fixed step. `inputs[i]` is player i's controller, or undefined/null for none. */
  step(inputs: ReadonlyArray<SimInput | null | undefined>): void {
    const dt = SIM.dt;
    const ev = this.lastEvents;
    ev.goal = 0;
    ev.touches = 0;
    ev.kicks = 0;
    const prevX = this.ball.x;

    if (this.collision) {
      // everybody moves first, then the bodies are pushed apart, then each player kicks and steps his gait from where he now stands
      this.players.forEach((p, i) => {
        if (!p.active) return;
        if (!p.gait.started) p.gait.reset(p.x, p.y, p.heading);
        this.movePlayer(p, inputs[i] ?? NO_INPUT, dt);
      });
      this.separatePlayers();
      this.players.forEach((p, i) => {
        if (!p.active) return;
        this.chargeAndKick(i, p, inputs[i] ?? NO_INPUT, dt, ev);
        p.gait.step(p.x, p.y, p.heading, p.speed, p.strongFoot === 'left' ? 0 : 1);
      });
    } else {
      this.players.forEach((p, i) => {
        if (!p.active) return;
        const inp = inputs[i] ?? NO_INPUT;
        if (!p.gait.started) p.gait.reset(p.x, p.y, p.heading);
        this.movePlayer(p, inp, dt);
        this.chargeAndKick(i, p, inp, dt, ev);
        p.gait.step(p.x, p.y, p.heading, p.speed, p.strongFoot === 'left' ? 0 : 1);
      });
    }
    this.updatePossession(inputs, dt, ev);
    if (this.ball.owner >= 0) this.heldBallChecks(prevX, dt, ev);
    else this.stepBall(dt, ev);

    this.assistPlayer = -1;
    this.time += dt;
    this.steps++;
  }

  // ------------------------------------------------------------------ players

  private movePlayer(p: Player, inp: SimInput, dt: number): void {
    const c = SIM.player;
    if (p.keeper.side !== 0) {
      p.keeper.handLock = Math.max(0, p.keeper.handLock - dt);
      if (p.keeper.mode !== 'ready') {
        this.keeperAirStep(p, dt);
        return;
      }
    }
    const mag = Math.min(1, Math.hypot(inp.x, inp.y));
    const active = mag > c.stickDeadzone;
    // One curve, applied once: dead zone, smooth rise, full above 92 percent.
    const m = stickValue(mag);

    p.sprintAmount = clamp(inp.sprint, 0, 1);
    p.closeAmount = clamp(inp.close, 0, 1);

    if (p.exhausted && p.stamina > c.staminaRecover) p.exhausted = false;
    const sprintTop = p.exhausted ? c.exhaustedSprintSpeed : c.sprintSpeed;
    // The stick sets walk and jog; sprint tilt scales it up to the sprint speed, close control scales it down to the walk speed.
    const scale = p.closeAmount > 0 ? lerp(1, c.closeSpeed / c.jogSpeed, p.closeAmount) : lerp(1, sprintTop / c.jogSpeed, p.sprintAmount);
    const target = stickSpeed(m) * scale;

    // stamina
    if (active && p.sprintAmount > 0 && p.closeAmount === 0) {
      p.stamina = Math.max(0, p.stamina - c.staminaDrain * p.sprintAmount * dt);
      if (p.stamina <= 0) p.exhausted = true;
    } else {
      p.stamina = Math.min(1, p.stamina + c.staminaRefill * dt);
    }

    // the stick's direction over the last 0.3 s, for the heavy touch
    p.stickHist[p.stickHistIndex] = active ? Math.atan2(inp.y, inp.x) : NaN;
    p.stickHistIndex = (p.stickHistIndex + 1) % HIST_STEPS;

    // heading and turning
    // The kick turn: while a kick waits for contact the stick does not steer him; he turns towards the kick direction
    // at his own turn rate for his speed (14 rad/s at a jog, 3.5 at full sprint), losing speed as in any turn, so his
    // body faces into the kick as far as a turn of that rate allows (at a jog he faces a sideways pass by contact, at a
    // full sprint he turns about 25 degrees). The ball's direction is not changed.
    if (p.kick.active || active) {
      const desired = p.kick.active ? Math.atan2(p.kick.dirY, p.kick.dirX) : Math.atan2(inp.y, inp.x);
      const diff = wrapPi(desired - p.heading);
      const rate = turnRate(p.speed);
      const turn = clamp(diff, -rate * dt, rate * dt);
      p.heading = wrapPi(p.heading + turn);
      p.speed *= Math.exp(-turnLoss(p.speed) * Math.abs(turn));
    }
    p.targetSpeed = target;

    // speed
    if (p.speed < target) p.speed = Math.min(target, p.speed + c.accel * dt);
    else if (p.speed > target) p.speed = Math.max(target, p.speed - c.decel * dt);

    p.x += Math.cos(p.heading) * p.speed * dt;
    p.y += Math.sin(p.heading) * p.speed * dt;

    if (p.jam >= SIM.player.jamSeconds) {
      // held up by other bodies for a long time: he slips round to his right (as two people meeting in a corridor do), so no jam lasts for ever
      p.x += Math.cos(p.heading - Math.PI / 2) * SIM.player.jamSidestep * dt;
      p.y += Math.sin(p.heading - Math.PI / 2) * SIM.player.jamSidestep * dt;
    }

    if (p.feintSteps > 0) {
      p.x += p.feintDx;
      p.y += p.feintDy;
      p.feintSteps--;
    }

    const limX = SIM.pitch.length / 2 + SIM.playerMargin;
    const limY = SIM.pitch.width / 2 + SIM.playerMargin;
    p.x = clamp(p.x, -limX, limX);
    p.y = clamp(p.y, -limY, limY);

    p.stillTime = p.speed < SIM.possession.stillSpeed ? p.stillTime + dt : 0;
    p.lockout = Math.max(0, p.lockout - dt);
    p.tackleLock = Math.max(0, p.tackleLock - dt);
  }

  /** A keeper in a dive or on the ground: the stick does nothing. The dive is a fast move along its path; then he lies for `downSteps`. */
  private keeperAirStep(p: Player, dt: number): void {
    const k = p.keeper;
    const K = SIM.keeper;
    p.speed = 0;
    p.targetSpeed = 0;
    p.sprintAmount = 0;
    p.closeAmount = 0;
    p.stamina = Math.min(1, p.stamina + SIM.player.staminaRefill * dt);
    p.lockout = Math.max(0, p.lockout - dt);
    p.tackleLock = Math.max(0, p.tackleLock - dt);
    p.stillTime += dt;
    if (k.mode === 'diving') {
      k.diveStep++;
      const u = Math.min(1, k.diveStep / k.diveSteps);
      const e = u * u * (3 - 2 * u);
      p.x = lerp(k.fromX, k.toX, e);
      p.y = lerp(k.fromY, k.toY, e);
      k.cz = lerp(k.czFrom, k.czTo, e);
      if (u >= 1) {
        k.mode = 'down';
        k.downLeft = k.downSteps;
      }
    } else {
      k.downLeft--;
      if (k.downLeft <= 0) {
        k.mode = 'ready';
        k.cz = K.standZ;
      }
    }
  }

  /**
   * Body collision: players are circles of `SIM.player.bodyRadius`. Every overlapping pair is moved apart along the line
   * between the two centres, half each (symmetric), until no pair overlaps; pairs are visited in index order, so the result
   * is deterministic. The push is the whole overlap at once (no spring), so nothing jitters: a pair is either touching or
   * apart. Nobody is pushed past the margin outside the lines. Only the position changes: speed and heading are his own.
   */
  private separatePlayers(): void {
    const ps = this.players;
    const n = ps.length;
    const minD = 2 * SIM.player.bodyRadius;
    const limX = SIM.pitch.length / 2 + SIM.playerMargin;
    const limY = SIM.pitch.width / 2 + SIM.playerMargin;
    const px = this.pushX;
    const py = this.pushY;
    px.length = n;
    py.length = n;
    px.fill(0);
    py.fill(0);
    for (let pass = 0; pass < 10; pass++) {
      let moved = false;
      for (let i = 0; i < n - 1; i++) {
        const a = ps[i] as Player;
        if (!a.active) continue;
        for (let j = i + 1; j < n; j++) {
          const b = ps[j] as Player;
          if (!b.active) continue;
          let dx = b.x - a.x;
          if (dx >= minD || dx <= -minD) continue;
          let dy = b.y - a.y;
          if (dy >= minD || dy <= -minD) continue;
          const d2 = dx * dx + dy * dy;
          if (d2 >= minD * minD) continue;
          let d = Math.sqrt(d2);
          if (d < 1e-9) {
            dx = 1; // exactly on top of each other: the lower index goes to the left
            dy = 0;
            d = 0;
          } else {
            dx /= d;
            dy /= d;
          }
          const push = (minD - d) / 2 + 1e-6;
          const ax = a.x;
          const ay = a.y;
          const bx = b.x;
          const by = b.y;
          a.x = clamp(a.x - dx * push, -limX, limX);
          a.y = clamp(a.y - dy * push, -limY, limY);
          b.x = clamp(b.x + dx * push, -limX, limX);
          b.y = clamp(b.y + dy * push, -limY, limY);
          px[i] = (px[i] as number) + a.x - ax;
          py[i] = (py[i] as number) + a.y - ay;
          px[j] = (px[j] as number) + b.x - bx;
          py[j] = (py[j] as number) + b.y - by;
          moved = true;
        }
      }
      if (!moved) break;
    }
    // Blocking costs speed: the part of the push that works against his own motion is taken off his speed, so a player
    // who is held up does not keep running on the spot (his legs, drawn from his speed, stop with him).
    for (let i = 0; i < n; i++) {
      const p = ps[i] as Player;
      if (!p.active) continue;
      const against = -((px[i] as number) * Math.cos(p.heading) + (py[i] as number) * Math.sin(p.heading));
      if (against > 1e-9) {
        p.speed = Math.max(0, p.speed - against / SIM.dt);
        if (p.targetSpeed > SIM.player.closeSpeed) p.jam += SIM.dt;
      } else p.jam = Math.max(0, p.jam - 4 * SIM.dt);
    }
  }

  private chargeAndKick(index: number, p: Player, inp: SimInput, dt: number, ev: SimEvents): void {
    if (p.keeper.side !== 0 && p.keeper.mode !== 'ready') {
      // a keeper in the air or on the ground cannot kick: nothing charges, nothing is waiting
      for (const kind of KINDS) {
        p.hold[kind] = 0;
        p.prev[kind] = false;
      }
      p.power = 0;
      p.kick.active = false;
      return;
    }
    // a kick already waiting: count down, and at contact the ball leaves (or the kick is cancelled)
    const fired = p.kick.active && this.advanceKick(index, p, ev);
    const owner = this.ball.owner;
    // A ball someone else holds cannot be kicked: against a holder these buttons only press and tackle.
    const blocked = owner >= 0 && owner !== index;
    let power = 0;
    for (const kind of KINDS) {
      const down = inp[kind];
      if (p.swallow[kind]) {
        // used up by a tackle: nothing charges and nothing fires until the button is let go
        if (!down) p.swallow[kind] = false;
        p.hold[kind] = 0;
        p.prev[kind] = false;
        continue;
      }
      if (down && !blocked) {
        p.hold[kind] = Math.min(HOLD_MAX[kind], p.hold[kind] + dt);
        power = Math.max(power, p.hold[kind] / HOLD_MAX[kind]);
      } else if (!down && p.prev[kind]) {
        // one kick at a time: a button let go while another kick waits (or on the step one fires) does nothing
        if (!p.kick.active && !fired) this.scheduleKick(index, p, kind, inp, p.hold[kind] / HOLD_MAX[kind], p.hold[kind]);
        p.hold[kind] = 0;
      } else {
        p.hold[kind] = 0;
      }
      p.prev[kind] = down && !blocked;
    }
    p.power = power;
  }

  /** The holder can always kick the ball; anybody else only a loose ball within reach. */
  private ballKickable(index: number, p: Player): boolean {
    const b = this.ball;
    const dist = Math.hypot(b.x - p.x, b.y - p.y);
    return (b.owner === index || (b.owner < 0 && dist <= SIM.kick.kickReach)) && (b.z <= 0.8 || (b.owner === index && p.keeper.holding)) && b.inNet === 0;
  }

  /**
   * True when this player letting go of this kick button on the coming step would start a kick: he is on the pitch, can
   * use his feet (a keeper in the air or on the ground cannot), the button was not used up by a tackle, no kick is
   * waiting, and the ball is his to kick. A match reads it to decide whether the human's pass assist applies.
   */
  canKick(index: number, kind: KickKind): boolean {
    const p = this.players[index];
    if (!p || !p.active) return false;
    if (p.keeper.side !== 0 && p.keeper.mode !== 'ready') return false;
    if (p.swallow[kind] || p.kick.active) return false;
    return this.ballKickable(index, p);
  }

  /** The button is let go: if he can kick the ball, the kick waits `contactSteps` steps, its power and direction fixed now. */
  private scheduleKick(index: number, p: Player, kind: KickKind, inp: SimInput, power: number, hold: number): void {
    const b = this.ball;
    if (!this.ballKickable(index, p)) return;
    if (this.assistPlayer === index) {
      // a human's pass assist (set by the match for this one step): the power the assist chose replaces the one the hold gave
      power = this.assistPower;
      hold = power * HOLD_MAX[kind];
    }

    const stickMag = Math.hypot(inp.x, inp.y);
    let dx = Math.cos(p.heading);
    let dy = Math.sin(p.heading);
    if (stickMag > SIM.player.stickDeadzone) {
      dx = inp.x / stickMag;
      dy = inp.y / stickMag;
    }
    const pk = p.kick;
    pk.active = true;
    pk.kind = kind;
    pk.foot = p.strongFoot;
    pk.held = b.owner === index;
    pk.steps = contactSteps(kind);
    pk.stepsLeft = pk.steps;
    pk.dirX = dx;
    pk.dirY = dy;
    pk.power = clamp(power, 0, 1);
    pk.hold = hold;
    pk.easeSteps = 0;
    pk.fromX = b.x - p.x;
    pk.fromY = b.y - p.y;
    this.predictSpot(p);
  }

  /** Offset of the kick spot from the kicker (into ox, oy of the scratch). */
  private spotOffset(p: Player): void {
    const k = p.kick;
    const side = (k.foot === 'right' ? 1 : -1) * SIM.kick.spotSide;
    // ahead along the kick direction, and to the kicking foot's side of it (right of (dx, dy) is (dy, -dx))
    this.ox = k.dirX * SIM.kick.spotAhead + k.dirY * side;
    this.oy = k.dirY * SIM.kick.spotAhead - k.dirX * side;
  }
  private ox = 0;
  private oy = 0;

  /**
   * Where the ball's centre will be at contact. Held: he is moved on by the simulation's own rules for the steps left
   * (turning towards the kick, speed towards what the stick asks for), plus the kick spot. Loose: the ball rolls on.
   */
  private predictSpot(p: Player): void {
    const k = p.kick;
    const b = this.ball;
    const dt = SIM.dt;
    const n = k.stepsLeft;
    if (k.held) {
      const c = SIM.player;
      const desired = Math.atan2(k.dirY, k.dirX);
      let h = p.heading;
      let s = p.speed;
      let x = p.x;
      let y = p.y;
      const limX = SIM.pitch.length / 2 + SIM.playerMargin;
      const limY = SIM.pitch.width / 2 + SIM.playerMargin;
      for (let i = 0; i < n; i++) {
        const rate = turnRate(s);
        const turn = clamp(wrapPi(desired - h), -rate * dt, rate * dt);
        h = wrapPi(h + turn);
        s *= Math.exp(-turnLoss(s) * Math.abs(turn));
        if (s < p.targetSpeed) s = Math.min(p.targetSpeed, s + c.accel * dt);
        else if (s > p.targetSpeed) s = Math.max(p.targetSpeed, s - c.decel * dt);
        x = clamp(x + Math.cos(h) * s * dt, -limX, limX);
        y = clamp(y + Math.sin(h) * s * dt, -limY, limY);
      }
      this.spotOffset(p);
      k.spotX = x + this.ox;
      k.spotY = y + this.oy;
    } else {
      const t = n * dt;
      const sp = Math.hypot(b.vx, b.vy);
      const d = sp > 0 ? Math.max(0, sp * t - 0.5 * SIM.ball.rollDecel * t * t) : 0;
      k.spotX = b.x + (sp > 0 ? (b.vx / sp) * d : 0);
      k.spotY = b.y + (sp > 0 ? (b.vy / sp) * d : 0);
    }
  }

  /** A waiting kick: one step closer to contact. Returns true when the ball left his foot on this step. */
  private advanceKick(index: number, p: Player, ev: SimEvents): boolean {
    const k = p.kick;
    const b = this.ball;
    // he lost the ball while the foot came down (a tackle, a heavy touch, the ball out or in the net): the kick is off
    if (b.inNet !== 0 || (k.held && b.owner !== index) || (!k.held && b.owner >= 0 && b.owner !== index)) {
      k.active = false;
      return false;
    }
    if (!k.held && b.owner === index) {
      // he collected the loose ball he was about to kick: it is a held kick now, eased to the spot from here
      k.held = true;
      k.easeSteps = 0;
    }
    k.stepsLeft--;
    if (k.stepsLeft > 0) {
      this.predictSpot(p);
      return false;
    }
    // contact
    const dist = Math.hypot(b.x - p.x, b.y - p.y);
    if (k.held) {
      // the ball is at the kick spot, beside his plant foot, from where he is now
      this.spotOffset(p);
      b.x = p.x + this.ox;
      b.y = p.y + this.oy;
      b.z = SIM.ball.radius;
    } else {
      // a loose ball is checked again now: it must still be within reach, low and not in the net
      if (dist > SIM.kick.kickReach || b.z > 0.8) {
        k.active = false;
        return false;
      }
      // a ball inside the player starts in front of the foot; a ball further out stays where it is
      if (dist < 0.4) {
        b.x = p.x + k.dirX * 0.4;
        b.y = p.y + k.dirY * 0.4;
      }
      if (b.z < SIM.ball.radius) b.z = SIM.ball.radius;
    }
    k.spotX = b.x;
    k.spotY = b.y;
    this.launch(index, p, ev);
    return true;
  }

  /** The ball leaves the foot: speed and lift from the kind and the power fixed at release, along the fixed direction. */
  private launch(index: number, p: Player, ev: SimEvents): void {
    const b = this.ball;
    const k = SIM.kick;
    const pk = p.kick;
    const pw = pk.power;
    let horizontal: number;
    let vertical = 0;
    switch (pk.kind) {
      case 'pass':
        horizontal = lerp(k.passMin, k.passMax, pw);
        break;
      case 'through':
        horizontal = lerp(k.passMin, k.passMax, pw) * k.throughFactor;
        break;
      case 'shoot': {
        const v = lerp(k.shootMin, k.shootMax, pw);
        const lift = lerp(k.shootLiftMin, k.shootLiftMax, pw);
        horizontal = v;
        vertical = v * lift;
        break;
      }
      case 'long': {
        const v = lerp(k.longMin, k.longMax, pw);
        horizontal = v * Math.cos(k.longAngle);
        vertical = v * Math.sin(k.longAngle);
        break;
      }
    }
    b.vx = pk.dirX * horizontal;
    b.vy = pk.dirY * horizontal;
    b.vz = vertical;
    b.owner = -1;
    b.lastTouch = index;
    p.lockout = SIM.possession.kickLockout;
    // a keeper's own kick or throw is not caught again by his own hands on its way out
    if (p.keeper.side !== 0) p.keeper.handLock = Math.max(p.keeper.handLock, SIM.keeper.kickHandLock);
    pk.active = false;
    const r = this.lastKick;
    r.step = this.steps;
    r.player = index;
    r.kind = pk.kind;
    r.foot = pk.foot;
    r.x = b.x;
    r.y = b.y;
    r.z = b.z;
    ev.kicks++;
  }

  // ------------------------------------------------------------------ possession

  /** Gaining, losing and carrying the ball. A held ball is placed in front of its owner every step. */
  private updatePossession(inputs: ReadonlyArray<SimInput | null | undefined>, dt: number, ev: SimEvents): void {
    const b = this.ball;
    const c = SIM.possession;
    // a keeper's hands hold the ball only while it is still his and he and the ball are inside his own area; outside, it drops to his feet
    for (const i of this.keeperIdx) {
      const kp = (this.players[i] as Player).keeper;
      if (kp.holding && (b.owner !== i || !this.inArea(kp.side, b.x, b.y) || !this.inArea(kp.side, (this.players[i] as Player).x, (this.players[i] as Player).y))) kp.holding = false;
    }
    if (b.inNet !== 0) {
      b.owner = -1;
      return;
    }
    b.protect = Math.max(0, b.protect - dt);

    if (b.owner >= 0) {
      const o = this.players[b.owner];
      if (!o || !o.active) b.owner = -1;
    }

    if (b.owner >= 0) {
      const o = this.players[b.owner] as Player;
      // Way 4 to lose it: a heavy touch. Sprinting at full speed and reversing the stick within 0.3 s.
      if (this.reversedAtSpeed(o)) {
        const v0 = Math.sqrt(2 * SIM.ball.rollDecel * c.heavyRunOn);
        b.vx = Math.cos(o.heading) * v0;
        b.vy = Math.sin(o.heading) * v0;
        b.vz = 0;
        b.owner = -1;
        b.lastTouch = this.players.indexOf(o);
        o.lockout = Math.max(o.lockout, c.heavyLockout);
        o.kick.active = false;
        ev.touches++;
      } else if (b.protect <= 0 && !o.keeper.holding) {
        // (a keeper with the ball in his hands cannot be tackled or bumped)
        // Ways 2 and 3: a tackle, or somebody walking into the ball from the front while the owner stands still.
        for (let j = 0; j < this.players.length; j++) {
          if (j === b.owner) continue;
          const t = this.players[j] as Player;
          if (!t.active || t.team === o.team) continue; // teammates never tackle or bump each other
          const inp = inputs[j] ?? NO_INPUT;
          const distBall = Math.hypot(b.x - t.x, b.y - t.y);
          const fromOwner = wrapPi(Math.atan2(t.y - o.y, t.x - o.x) - o.heading);
          if (inp.shoot && t.tackleLock <= 0 && (t.keeper.side === 0 || t.keeper.mode === 'ready') && distBall <= c.tackleReach && Math.abs(fromOwner) <= c.tackleArc) {
            this.transfer(j, true, ev);
            break;
          }
          if (
            t.lockout <= 0 &&
            o.stillTime > c.bumpStillTime &&
            t.speed >= c.bumpMinSpeed &&
            distBall <= c.gainReach &&
            Math.abs(fromOwner) <= c.bumpArc
          ) {
            this.transfer(j, false, ev);
            break;
          }
        }
      }
    }

    if (b.owner < 0) this.tryGain(ev);
    if (b.owner >= 0) this.carry(this.players[b.owner] as Player, dt);
    // only the holder pushes: everybody else starts over when he gets the ball
    this.players.forEach((p, i) => {
      if (i === b.owner) return;
      p.holdSteps = 0;
      p.touchSteps = 0;
      p.pushU = Number.NaN;
    });
  }

  /** True when the owner is at (nearly) full sprint and the stick now points more than 135 degrees away from where it pointed within the last 0.3 s. */
  private reversedAtSpeed(o: Player): boolean {
    const c = SIM.possession;
    // while a kick waits for contact the stick does not steer him, so it cannot knock the ball loose either (a pass
    // back the way he came, aimed with the stick, is a pass)
    if (o.kick.active) return false;
    if (o.speed < c.heavyMinSpeedShare * SIM.player.sprintSpeed) return false;
    const now = o.stickHist[(o.stickHistIndex + HIST_STEPS - 1) % HIST_STEPS] as number;
    if (Number.isNaN(now)) return false;
    for (const h of o.stickHist) {
      if (!Number.isNaN(h) && Math.abs(wrapPi(now - h)) > c.heavyAngle) return true;
    }
    return false;
  }

  /** The ball goes to player `to`. A tackle also uses up the tackler's button. */
  private transfer(to: number, tackle: boolean, ev: SimEvents): void {
    const b = this.ball;
    const c = SIM.possession;
    const old = this.players[b.owner];
    const t = this.players[to] as Player;
    if (old) {
      old.kick.active = false;
      old.lockout = Math.max(old.lockout, c.lostLockout);
      if (tackle) old.tackleLock = Math.max(old.tackleLock, c.lostLockout);
      for (const k of KINDS) {
        old.hold[k] = 0;
        old.prev[k] = false;
      }
    }
    if (tackle) {
      for (const k of KINDS) {
        t.hold[k] = 0;
        t.prev[k] = false;
      }
      t.swallow.shoot = true;
      t.power = 0;
    }
    this.take(to);
    b.protect = c.protectTime;
    ev.touches++;
  }

  /** Make `index` the owner and start the carry from where the ball is now, so nothing jumps. */
  private take(index: number): void {
    const b = this.ball;
    const p = this.players[index] as Player;
    b.owner = index;
    b.lastTouch = index;
    b.carryAngle = Math.atan2(b.y - p.y, b.x - p.x);
    // the touch rhythm is already running on his gait clock: start the carry so the ball is where it is now
    b.carryDist = Math.min(Math.hypot(b.x - p.x, b.y - p.y), SIM.possession.gainReach * 1.5) - this.touchSwing(p);
    b.vz = 0;
    b.z = SIM.ball.radius;
    // a keeper who takes the ball inside his own area takes it in his hands
    const kp = p.keeper;
    kp.holding = kp.side !== 0 && this.inArea(kp.side, p.x, p.y) && this.inArea(kp.side, b.x, b.y);
  }

  /** Way 1 to get a ball: it is loose, close, low and slow enough relative to the player. A faster ball bounces off. */
  private tryGain(ev: SimEvents): void {
    const b = this.ball;
    const c = SIM.possession;
    let best = -1;
    let bestD = Infinity;
    this.players.forEach((p, i) => {
      if (!p.active || p.lockout > 0 || b.z > c.gainMaxHeight) return;
      // a keeper in the air or on the ground takes nothing; one standing in his own area takes a ball there with his hands (keeperHands), not his feet
      if (p.keeper.side !== 0 && (p.keeper.mode !== 'ready' || (this.inArea(p.keeper.side, b.x, b.y) && this.inArea(p.keeper.side, p.x, p.y)))) return;
      const dx = b.x - p.x;
      const dy = b.y - p.y;
      const dist = Math.hypot(dx, dy);
      if (dist > c.gainReach) return;
      const pvx = Math.cos(p.heading) * p.speed;
      const pvy = Math.sin(p.heading) * p.speed;
      const rvx = b.vx - pvx;
      const rvy = b.vy - pvy;
      const rel = Math.hypot(rvx, rvy, b.vz);
      if (rel >= c.gainMaxRelSpeed) {
        // too fast: it bounces off him and stays loose
        if (dist > 1e-6) {
          const nx = dx / dist;
          const ny = dy / dist;
          const vn = rvx * nx + rvy * ny;
          if (vn < 0) {
            b.vx -= (1 + c.deflectRestitution) * vn * nx;
            b.vy -= (1 + c.deflectRestitution) * vn * ny;
          }
        }
        p.lockout = Math.max(p.lockout, c.deflectLockout);
        return;
      }
      if (dist < bestD) {
        bestD = dist;
        best = i;
      }
    });
    if (best >= 0) {
      this.take(best);
      ev.touches++;
    }
  }

  /** The strong foot's place in its stride relative to the push (0 = the push, up to 1), on his gait clock. */
  private pushPhaseOf(o: Player): number {
    const sf = o.strongFoot === 'left' ? 0 : 1;
    const x = o.gait.phase + 0.5 * sf - SIM.possession.pushPhase;
    return x - Math.floor(x);
  }

  /**
   * How far the touch rhythm moves the held ball from its base distance, one swing per stride (none while he stands).
   * The ball is nearest at the push, is sent out quickly over the first `pushRise` of the stride, then runs back towards
   * him ever faster as it slows against his stride (distance 1 - x^pushFall). The swing is the peak-to-peak distance,
   * `rhythmSwing` at a jog and `rhythmSwingSprint` at full sprint; its mean is zero, so the mean distance is the gap.
   */
  private touchSwing(o: Player): number {
    const c = SIM.possession;
    const pl = SIM.player;
    const share = clamp((o.speed - pl.jogSpeed) / (pl.sprintSpeed - pl.jogSpeed), 0, 1);
    const swing = lerp(c.rhythmSwing, c.rhythmSwingSprint, share) * clamp(o.speed / pl.closeSpeed, 0, 1);
    const u = this.pushPhaseOf(o);
    const r = c.pushRise;
    const q = c.pushFall;
    const mean = r / 2 + ((1 - r) * q) / (q + 1);
    let h: number;
    if (u < r) {
      const x = u / r;
      h = x * x * (3 - 2 * x);
    } else h = 1 - Math.pow((u - r) / (1 - r), q);
    return swing * (h - mean) * heightScale(o);
  }

  /** Place the held ball in front of its owner's feet. Its velocity is set to match its motion. */
  private carry(o: Player, dt: number): void {
    const b = this.ball;
    const c = SIM.possession;
    const pl = SIM.player;
    const prevX = b.x;
    const prevY = b.y;

    const s = o.speed;
    const sprintShare = clamp((s - pl.jogSpeed) / (pl.sprintSpeed - pl.jogSpeed), 0, 1);
    let gap: number;
    if (s <= pl.closeSpeed) gap = c.gapWalk;
    else if (s <= pl.jogSpeed) gap = lerp(c.gapWalk, c.gapJog, (s - pl.closeSpeed) / (pl.jogSpeed - pl.closeSpeed));
    else gap = lerp(c.gapJog, c.gapSprint, sprintShare);
    gap *= heightScale(o);

    // stride: the ball is pushed once per stride, on a step of his strong foot, on the gait clock (not at all while he stands)
    const swing = o.keeper.holding ? 0 : this.touchSwing(o);
    const u = this.pushPhaseOf(o);
    const holding = o.kick.active || KINDS.some((k) => o.hold[k] > 0);
    o.holdSteps = holding ? 0 : o.holdSteps + 1;
    o.touchSteps = !holding && s >= c.pushMinSpeed ? o.touchSteps + 1 : 0;
    if (o.touchSteps >= c.pushReadySteps && u < o.pushU - 0.5) {
      // the strong foot's phase has just come round to the push
      const r = this.lastPush;
      r.step = this.steps;
      r.player = this.players.indexOf(o);
      r.foot = o.strongFoot;
    }
    o.pushU = u;

    // the ball swings round to his new front over about 0.15 s; the base distance eases to its new value
    b.carryAngle = wrapPi(b.carryAngle + wrapPi(o.heading - b.carryAngle) * (1 - Math.exp(-dt / c.swingTime)));
    b.carryDist += (gap - b.carryDist) * (1 - Math.exp(-dt / c.gapEaseTime));
    const dist = b.carryDist + swing;

    b.x = o.x + Math.cos(b.carryAngle) * dist;
    b.y = o.y + Math.sin(b.carryAngle) * dist;
    b.z = SIM.ball.radius;
    const k = o.kick;
    if (k.active && k.held) {
      // a kick is waiting: the ball eases from where the carry had it to the kick spot, arriving exactly at contact
      if (k.easeSteps === 0) {
        k.easeSteps = k.stepsLeft;
        k.fromX = b.x - o.x;
        k.fromY = b.y - o.y;
      } else {
        const u = clamp(1 - k.stepsLeft / k.easeSteps, 0, 1);
        const e = u * u * (3 - 2 * u);
        this.spotOffset(o);
        b.x = o.x + lerp(k.fromX, this.ox, e);
        b.y = o.y + lerp(k.fromY, this.oy, e);
      }
    }
    if (o.keeper.holding) {
      // in his hands: at chest height (where the dive has taken him, if he is diving); a kick lowers it to the foot over the swing
      const hz = o.keeper.mode === 'ready' ? SIM.keeper.holdZ : o.keeper.cz;
      b.z = k.active && k.held && k.easeSteps > 0 ? lerp(hz, SIM.ball.radius, ((u) => u * u * (3 - 2 * u))(clamp(1 - k.stepsLeft / k.easeSteps, 0, 1))) : hz;
    }
    b.vx = (b.x - prevX) / dt;
    b.vy = (b.y - prevY) / dt;
    b.vz = 0;
  }

  /** A held ball is not simulated as a free body, but the goal line, the posts and the touchlines still apply to it. */
  private heldBallChecks(prevX: number, dt: number, ev: SimEvents): void {
    const b = this.ball;
    // a ball in a keeper's hands is not a shot: it cannot be carried over the line, and the posts do not touch it
    if (!(this.players[b.owner] as Player).keeper.holding) this.collideGoal(prevX, ev);
    if (b.inNet !== 0) return;
    const outside = Math.abs(b.x) > SIM.pitch.length / 2 + SIM.ball.radius || Math.abs(b.y) > SIM.pitch.width / 2 + SIM.ball.radius;
    if (outside) {
      b.outTimer += dt;
      if (b.outTimer >= SIM.ball.outOfPlaySeconds && this.autoRestart) this.placeBack();
    } else {
      b.outTimer = 0;
    }
  }

  // ------------------------------------------------------------------ ball

  /** Fast shots move up to half a metre per step, so the ball is moved in small sub-steps and cannot tunnel through a post. */
  private stepBall(dt: number, ev: SimEvents): void {
    const sub = SIM.ball.substeps;
    for (let i = 0; i < sub; i++) {
      if (this.ball.owner >= 0) break; // a keeper's hands took it
      this.ballSubstep(dt / sub, ev);
    }
  }

  private ballSubstep(dt: number, ev: SimEvents): void {
    const b = this.ball;
    const cfg = SIM.ball;
    const r = cfg.radius;
    const prevX = b.x;

    const onGround = b.z <= r + 1e-6 && b.vz <= 0;
    if (!onGround) b.vz -= cfg.gravity * dt;

    // air drag, only when off the ground
    if (!onGround) {
      const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
      if (sp > 0) {
        const f = Math.max(0, 1 - cfg.airDrag * sp * dt);
        b.vx *= f;
        b.vy *= f;
        b.vz *= f;
      }
    } else {
      const sp = Math.hypot(b.vx, b.vy);
      if (sp > 0) {
        const decel = (b.inNet !== 0 ? cfg.netRollDecel : cfg.rollDecel) * dt;
        const ns = Math.max(0, sp - decel);
        b.vx *= ns / sp;
        b.vy *= ns / sp;
      }
    }

    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.z += b.vz * dt;

    // ground and bounce
    if (b.z < r) {
      b.z = r;
      if (b.vz < 0) {
        const e = Math.sqrt(cfg.bounceHeightKeep);
        b.vz = -b.vz * e;
        b.vx *= cfg.bounceGrip;
        b.vy *= cfg.bounceGrip;
        if (b.vz < cfg.restSpeed) b.vz = 0;
      }
    }

    if (this.keeperIdx.length > 0 && this.keeperHands()) return;

    this.collideGoal(prevX, ev);

    // out of play
    if (b.inNet === 0) {
      const outside = Math.abs(b.x) > SIM.pitch.length / 2 + r || Math.abs(b.y) > SIM.pitch.width / 2 + r;
      if (outside) {
        b.outTimer += dt;
        if (b.outTimer >= cfg.outOfPlaySeconds && this.autoRestart) this.placeBack();
      } else {
        b.outTimer = 0;
      }
    } else {
      b.netTimer += dt;
      if (b.netTimer >= cfg.goalResetSeconds && this.autoRestart) this.resetKickoff();
    }
  }

  /**
   * A keeper's hands, tested every ball sub-step before the goal line (so a 30 m/s shot cannot skip past them): a loose ball
   * inside the reach of a marked keeper who is standing or diving, with the ball and the keeper both inside his own area.
   * Returns true when the ball ended up held (the rest of the step's flight is not played).
   */
  private keeperHands(): boolean {
    const b = this.ball;
    if (b.owner >= 0 || b.inNet !== 0) return false;
    const K = SIM.keeper;
    const r = SIM.ball.radius;
    for (const i of this.keeperIdx) {
      const p = this.players[i] as Player;
      const k = p.keeper;
      if (!p.active || k.holding || k.handLock > 0 || k.mode === 'down') continue;
      if (!this.inArea(k.side, b.x, b.y) || !this.inArea(k.side, p.x, p.y)) continue;
      const diving = k.mode === 'diving';
      const cz = diving ? k.cz : K.standZ;
      const half = diving ? K.diveHalf : K.standHalf;
      const reach = (diving ? K.diveRadius : K.standRadius) + r;
      if (this.handsDistance(p, cz, half, b.x, b.y, b.z) > reach) continue;
      this.resolveHands(i, p, diving, cz, half, reach);
      return b.owner >= 0;
    }
    return false;
  }

  /** How far a point is from the line through the middle of a keeper's body that his hands' reach is measured from. */
  private handsDistance(p: Player, cz: number, half: number, x: number, y: number, z: number): number {
    return Math.hypot(x - p.x, y - p.y, z - clamp(z, cz - half, cz + half));
  }

  /**
   * The ball is in a keeper's reach for the first time. Slow enough and near enough the middle of the reach, he catches it. Otherwise
   * he parries it away from his goal (a random turn, from his own generator), unless the shot is too hard or too far out for
   * his hands and beats them: it goes on, slowed. The speed he can hold on to rises with his goalkeeping rating.
   */
  private resolveHands(index: number, p: Player, diving: boolean, cz: number, half: number, reach: number): void {
    const b = this.ball;
    const K = SIM.keeper;
    const k = p.keeper;
    const speed = Math.hypot(b.vx, b.vy, b.vz);
    // how near the middle of his reach the ball is heading: the closest it comes to the line through his body over the next 0.15 s, in units of the reach (0 the line, 1 the edge)
    let stretch = 1;
    for (let i = 0; i <= 15; i++) {
      const t = i * 0.01;
      stretch = Math.min(stretch, this.handsDistance(p, cz, half, b.x + b.vx * t, b.y + b.vy * t, b.z + b.vz * t) / reach);
    }
    stretch = Math.min(1, stretch);
    const skill = clamp((p.ratings.goalkeeping ?? K.defaultRating) / 99, 0, 1);
    const holdSpeed = lerp(K.catchSpeedLo, K.catchSpeedHi, skill) - (diving ? K.diveCatchPenalty : 0);
    // the same three numbers are drawn every time, so the sequence does not depend on what happened
    const u0 = k.rng.next();
    const u1 = k.rng.next();
    const u2 = k.rng.next();
    const rec = this.lastSave;
    rec.step = this.steps;
    rec.player = index;
    rec.x = b.x;
    rec.y = b.y;
    rec.z = b.z;
    rec.speed = speed;
    rec.stretch = stretch;
    rec.diving = diving;

    if (speed <= holdSpeed && stretch <= (diving ? K.diveCatchStretch : K.catchStretch)) {
      b.vx = b.vy = b.vz = 0;
      this.take(index);
      b.protect = SIM.possession.protectTime;
      k.holding = true;
      rec.kind = 'catch';
      this.saves.catch++;
      return;
    }
    b.lastTouch = index;
    k.handLock = K.handLock;
    // push the ball out to the edge of the reach, so it is not inside it on the next sub-step
    const zc = clamp(b.z, cz - half, cz + half);
    let nx = b.x - p.x;
    let ny = b.y - p.y;
    let nz = b.z - zc;
    const nl = Math.hypot(nx, ny, nz);
    if (nl > 1e-6) {
      const k2 = (reach * 1.02) / nl;
      b.x = p.x + nx * k2;
      b.y = p.y + ny * k2;
      b.z = Math.max(SIM.ball.radius, zc + nz * k2);
    }
    const over = clamp((speed - holdSpeed) / K.beatSpan, 0, 1.5);
    const factor = lerp(1.25, 0.75, skill);
    const pBeat = clamp((K.beatSpeed * over + K.beatStretch * Math.max(0, stretch - K.beatStretchFrom)) * factor, 0, K.beatMax);
    if (u0 < pBeat) {
      // beaten: his hand is on it but it goes on
      const a = (u1 * 2 - 1) * K.beatenSpread;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const nvx = (b.vx * ca - b.vy * sa) * K.beatenSpeedKeep;
      const nvy = (b.vx * sa + b.vy * ca) * K.beatenSpeedKeep;
      b.vx = nvx;
      b.vy = nvy;
      b.vz = (b.vz + (u2 * 2 - 1) * 2) * K.beatenSpeedKeep;
      rec.kind = 'beaten';
      this.saves.beaten++;
      return;
    }
    // parried: away from his goal (towards the pitch), turned by up to `parrySpread` either way
    const a = (u1 * 2 - 1) * K.parrySpread;
    const away = -k.side;
    const hs = clamp(speed * K.parrySpeedKeep, K.parrySpeedMin, K.parrySpeedMax);
    b.vx = away * Math.cos(a) * hs;
    b.vy = Math.sin(a) * hs;
    b.vz = lerp(K.parryLiftMin, K.parryLiftMax, u2);
    rec.kind = 'parry';
    this.saves.parry++;
  }

  private placeBack(): void {
    const b = this.ball;
    const inset = 0.5;
    b.x = clamp(b.x, -SIM.pitch.length / 2 + inset, SIM.pitch.length / 2 - inset);
    b.y = clamp(b.y, -SIM.pitch.width / 2 + inset, SIM.pitch.width / 2 - inset);
    b.z = SIM.ball.radius;
    b.vx = b.vy = b.vz = 0;
    b.owner = -1;
    b.outTimer = 0;
    for (const p of this.players) p.kick.active = false;
  }

  resetBall(): void {
    const b = this.ball;
    b.x = 0;
    b.y = 0;
    b.z = SIM.ball.radius;
    b.vx = b.vy = b.vz = 0;
    b.owner = -1;
    b.protect = 0;
    b.inNet = 0;
    b.outTimer = 0;
    b.netTimer = 0;
  }

  /** After a goal has been shown: the ball on the centre spot, every player back at his start facing the centre, sprint, stamina and power reset. */
  resetKickoff(): void {
    this.resetBall();
    this.players.forEach((p) => {
      p.x = START_X[p.team] ?? 0;
      p.y = 0;
      p.heading = p.team === 0 ? 0 : Math.PI;
      p.speed = 0;
      p.stamina = 1;
      p.exhausted = false;
      p.sprintAmount = 0;
      p.closeAmount = 0;
      p.power = 0;
      for (const k of KINDS) {
        p.hold[k] = 0;
        p.prev[k] = false;
        p.swallow[k] = false;
      }
      p.lockout = 0;
      p.tackleLock = 0;
      p.stillTime = 0;
      p.jam = 0;
      p.stickHist.fill(NaN);
      p.feintSteps = 0;
      p.kick.active = false;
    });
  }

  private collideGoal(prevX: number, ev: SimEvents): void {
    const b = this.ball;
    const g = SIM.goal;
    const r = SIM.ball.radius;
    const half = SIM.pitch.length / 2;
    const halfW = g.width / 2;

    if (b.inNet === 0) {
      for (const side of [-1, 1] as const) {
        const gx = side * half;
        // posts and crossbar
        this.collideSegment(gx, -halfW, 0, gx, -halfW, g.height, g.post);
        this.collideSegment(gx, halfW, 0, gx, halfW, g.height, g.post);
        this.collideSegment(gx, -halfW, g.height, gx, halfW, g.height, g.post);
        // crossing the goal line between the posts and under the bar scores
        const crossed = side === 1 ? prevX < gx && b.x >= gx : prevX > gx && b.x <= gx;
        if (crossed && Math.abs(b.y) < halfW - g.post && b.z < g.height - g.post) {
          b.inNet = side;
          b.netTimer = 0;
          b.owner = -1;
          this.goals++;
          ev.goal = 1;
        }
      }
      return;
    }

    // inside the net: back wall, side walls and roof hold the ball
    const side = b.inNet;
    const e = SIM.ball.netRestitution;
    const back = side * (half + g.depth) - side * r;
    if (side * b.x > side * back) {
      b.x = back;
      if (side * b.vx > 0) b.vx = -b.vx * e;
    }
    const sideLimit = halfW - r;
    if (b.y > sideLimit) {
      b.y = sideLimit;
      if (b.vy > 0) b.vy = -b.vy * e;
    } else if (b.y < -sideLimit) {
      b.y = -sideLimit;
      if (b.vy < 0) b.vy = -b.vy * e;
    }
    const roof = g.height - r;
    if (b.z > roof) {
      b.z = roof;
      if (b.vz > 0) b.vz = -b.vz * e;
    }
  }

  /** Bounce the ball off a thin capsule (a post or the crossbar). */
  private collideSegment(ax: number, ay: number, az: number, bx: number, by: number, bz: number, rad: number): void {
    const b = this.ball;
    const abx = bx - ax;
    const aby = by - ay;
    const abz = bz - az;
    const len2 = abx * abx + aby * aby + abz * abz;
    let t = ((b.x - ax) * abx + (b.y - ay) * aby + (b.z - az) * abz) / len2;
    t = clamp(t, 0, 1);
    const cx = ax + abx * t;
    const cy = ay + aby * t;
    const cz = az + abz * t;
    let nx = b.x - cx;
    let ny = b.y - cy;
    let nz = b.z - cz;
    const dist = Math.sqrt(nx * nx + ny * ny + nz * nz);
    const minDist = rad + SIM.ball.radius;
    if (dist >= minDist) return;
    if (dist < 1e-6) {
      nx = 0;
      ny = 0;
      nz = 1;
    } else {
      nx /= dist;
      ny /= dist;
      nz /= dist;
    }
    b.x = cx + nx * minDist;
    b.y = cy + ny * minDist;
    b.z = cz + nz * minDist;
    const vn = b.vx * nx + b.vy * ny + b.vz * nz;
    if (vn < 0) {
      const k = (1 + SIM.ball.postRestitution) * vn;
      b.vx -= k * nx;
      b.vy -= k * ny;
      b.vz -= k * nz;
    }
  }

  /** Plain copy of everything, for the headless test and the overlay. */
  snapshot() {
    return {
      time: this.time,
      steps: this.steps,
      goals: this.goals,
      players: this.players.map((p) => ({
        team: p.team,
        active: p.active,
        x: p.x,
        y: p.y,
        heading: p.heading,
        speed: p.speed,
        stamina: p.stamina,
        exhausted: p.exhausted,
        sprintAmount: p.sprintAmount,
        closeAmount: p.closeAmount,
        power: p.power,
        kick: { ...p.kick },
        keeper: p.keeper.side === 0 ? null : { side: p.keeper.side, mode: p.keeper.mode, holding: p.keeper.holding, cz: p.keeper.cz, diving: p.keeper.mode === 'diving', down: p.keeper.mode === 'down' },
      })),
      ball: { ...this.ball },
      lastKick: { ...this.lastKick },
      lastSave: { ...this.lastSave },
    };
  }
}
