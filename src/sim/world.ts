/**
 * The simulation of the players and the ball, fixed 60 steps per second. Built with two players by default (the
 * practice pitch); a match builds it with 22, each on a team. It knows nothing of a match: no score, no clock, no halves.
 * Pure and deterministic: no three.js, no browser APIs, no wall clock, no unseeded random numbers.
 */
import { SIM } from './config';
import { pathOf, rollLaunchSpeed, setRolling, stepMotion } from './ballphysics';
import { GaitClock } from '../motion/gait';
import { Rng } from './rng';
import { stickSpeed, stickValue } from './stick';
import { naturalCurl, strike, type KickStyle } from './strike';
import { bounceOffBody, lyingBody, standingBody, sweepBody, type BodyHit, type BodyPart, type Capsule } from './contact';
import { bodyOf as ratingsBody, halfTimeGain, tackleReachOf, tiredFactor } from './body';
import type { Body } from './body';
import { airLean, airVelocity, bell, flightSeconds, headHeight, jumpHeight, liftAt, noise, planAir, riseSeconds, type AirIntent, type AirKind, type AirMan, type AirPlan } from './air';
import { setMove } from './ai/steer';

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
  /**
   * The slide tackle (Milestone 4, step 1): a press (the world reads the step it goes from up to down) starts a slide along the
   * stick direction, or the way he faces when the stick is at rest. Left out means up, so every older input still works.
   */
  slide?: boolean;
  /**
   * The standing tackle: a press starts a step and a poke along the stick (or the way he faces when the stick is at rest), on his feet
   * (`SIM.stand`). Left out means up. (`shoot` against a ball somebody else holds is still the practice pitch's and the goalkeeper's
   * instant tackle; in a match outfield players use this one.)
   */
  tackle?: boolean;
  /**
   * The phone's tilt for aiming (Milestone 4, step 3), left out when the input has none (a keyboard, a computer player, an old phone):
   * `x` degrees the phone is tilted to the right of neutral (negative: left), `y` degrees it is tilted forward (flatter; negative: back),
   * `twist` the turning speed of a quick twist in degrees a second (positive: to the right). A match reads it only while a penalty or a
   * free kick is being aimed (`src/sim/aim.ts`) and for a human goalkeeper's dive at a penalty.
   */
  aim?: AimTilt;
  /**
   * How a shot is struck (Round 7, section F): the plain power shot (left out, or 'power'), the finesse or the chip, with a finesse's
   * way in `curl` (+1: it bends to the kicker's left, -1: right, 0 or left out: the natural way, back in towards the far post). Read on
   * the step Shoot is let go; when that step says nothing, what it said on the last step Shoot was held counts (a thumb, a key or a
   * controller lets go of everything at once). A person's phone sends it as bits of the buttons byte (`shotStyleOf`); the computer sets it.
   */
  shotStyle?: 'power' | 'finesse' | 'chip';
  curl?: number;
}

/** What the phone says about its tilt (see `SimInput.aim`). */
export interface AimTilt {
  x: number;
  y: number;
  twist: number;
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
/** What left a foot or a hand: a kick (named by its button) or a throw-in's throw (Milestone 4, step 2). */
export type LaunchKind = KickKind | 'throw';
export type Foot = 'left' | 'right';

/**
 * A restart waiting to be taken (Milestone 4, step 2), set by the match: the ball is pinned where it is, only the taker may take
 * it (no other player gains it, tackles it or catches it), he cannot walk away with it once he has it, and in a throw-in what he
 * lets go of is a throw. The match clears it when the restart is taken.
 */
export interface RestartLock {
  taker: number;
  throwIn: boolean;
}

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
  /** The kick is a throw-in's throw (Milestone 4, step 2): `kind` is the button he used, the ball leaves his hands by the throw's rules. */
  throw: boolean;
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
  /**
   * An aimed shot (Milestone 4, step 3: a penalty or a free kick taken with the aim mark): the vertical launch speed (m/s) that
   * replaces the lift the power would give, NaN for an ordinary kick; and the curl (sidespin in rad/s, positive: the ball bends to the
   * left of its way), 0 for none.
   */
  aimVz: number;
  curl: number;
  /** How a shot is struck (src/sim/strike.ts): 'plain', or the 'finesse' or 'chip' the input asked for (Round 7, section F). */
  style: KickStyle;
  /** A finesse's way: +1 it bends to the kicker's left, -1 to his right. */
  curlSign: number;
}

/** The moment the ball left a foot: the step, who kicked it, with which foot, and the spot it left from. */
export interface KickRelease {
  step: number;
  player: number;
  kind: LaunchKind;
  /** What sent it: a foot kick ('foot', every ground kick and throw), a volley, or a header (src/sim/air.ts). */
  part: 'foot' | 'volley' | 'header';
  foot: Foot;
  x: number;
  y: number;
  z: number;
}

/**
 * A slide tackle in progress (Milestone 4, step 1; the numbers are `SIM.slide`). `active` from the step it starts until he is
 * back on his feet: that whole time he is on the ground and does nothing else. `speed` is the speed along (dirX, dirY) now (the
 * player's own `speed` is the same); `step` counts steps since it started and `total` is how many it lasts. `resolved` is set
 * once his feet have reached the ball or a man (one challenge per slide).
 */
export interface SlideState {
  active: boolean;
  dirX: number;
  dirY: number;
  speed: number;
  step: number;
  total: number;
  resolved: boolean;
}

/** What came of a standing tackle: still 'open', the ball 'won' at his feet, knocked 'loose', 'kept' by the carrier, the leg 'blocked' by his back, the 'man' kicked (a challenge for the referee), or a 'miss'. */
export type StandOutcome = 'open' | 'won' | 'loose' | 'kept' | 'blocked' | 'man' | 'miss';

/**
 * A standing tackle in progress (the numbers are `SIM.stand`). For the drawing: `step` counts from its start, the foot (`foot`, the one
 * nearest the ball when it started) goes along (dirX, dirY) and meets the ball on step `contact` (the planned step until it does), and it is over after `total`.
 */
export interface StandState {
  active: boolean;
  step: number;
  contact: number;
  total: number;
  foot: Foot;
  dirX: number;
  dirY: number;
  outcome: StandOutcome;
}

/** What came of a touch in the air: still 'open', made as he meant it ('won'), beaten to it by another man ('lost'), or the ball never came to him ('miss'). */
export type AirOutcome = 'open' | 'won' | 'lost' | 'miss';

/**
 * A touch on a ball in the air (src/sim/air.ts, `SIM.air`): a header, a volley, a chest or a thigh control, planned when he let go of a
 * kick button (or, for chest and thigh, by itself), from the start until he is free again. For the drawing: `step` counts from the start,
 * the touch is planned on step `contact`, he leaves the ground on `takeoff` and lands on `land` (-1 both: no jump), `lift` is how far
 * his feet are off the ground now, and it is over after `total`. (x, y, z) is where the ball's middle is meant to be met.
 */
export interface AirState {
  active: boolean;
  kind: AirKind;
  intent: AirIntent;
  step: number;
  contact: number;
  takeoff: number;
  land: number;
  total: number;
  apex: number;
  lift: number;
  x: number;
  y: number;
  z: number;
  bodyX: number;
  bodyY: number;
  /** The way the ball comes (unit, along the ground) and its speed at the touch, as planned. */
  ux: number;
  uy: number;
  speed: number;
  /** Where he sends it (unit) and the power (0..1) of the hold. */
  dirX: number;
  dirY: number;
  power: number;
  timing: number;
  /** The volley's foot (his strong foot). */
  foot: Foot;
  outcome: AirOutcome;
  /** The touch's quality (0..1) once it is made; another man was up with him for it. */
  quality: number;
  contested: boolean;
}

/** The last touch in the air (step -1: never). */
export interface AirRecord {
  step: number;
  player: number;
  kind: AirKind;
  intent: AirIntent;
  quality: number;
  contested: boolean;
  x: number;
  y: number;
  z: number;
}

/** Where a slide is: 'slide' while he is still moving, 'down' lying, 'rise' in the last `riseSeconds` getting up; 'none' when he is not sliding. */
export type SlidePhase = 'none' | 'slide' | 'down' | 'rise';

/**
 * A challenge that made contact: a slide whose feet reached the ball or a man, or a standing tackle. The world records it (in
 * `lastChallenges`, one list per step) and knows nothing about fouls: the referee (src/sim/rules/referee.ts) judges it.
 * `approach` is how far round the victim's front the tackler came from: 0 straight in front of him, pi from behind.
 */
export interface ChallengeEvent {
  step: number;
  /** 'air': two men up for a ball, the loser pushed or caught the winner (src/sim/air.ts). */
  kind: 'slide' | 'stand' | 'air';
  tackler: number;
  victim: number;
  /** His feet reached the ball before they reached the man. */
  ballFirst: boolean;
  /** The victim had the ball when it happened. */
  victimHadBall: boolean;
  approach: number;
  /** The tackler's speed at contact (m/s). */
  closing: number;
  /** The victim's speed and heading at contact, and where he was. */
  victimSpeed: number;
  victimHeading: number;
  x: number;
  y: number;
  /** How far the ball was from the tackler's feet (m). */
  ballDist: number;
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

/** The last time the ball hit a player's body without being controlled (step -1: never): who, which part, where, and how fast the ball came at him. */
export interface BodyHitRecord {
  step: number;
  player: number;
  part: BodyPart;
  x: number;
  y: number;
  z: number;
  speed: number;
}

/** A player's skill ratings, 1 to 99, by name (pace, passing, ...). Empty means 75 everywhere. The body (src/sim/body.ts) reads pace, acceleration, stamina, strength, tackling, dribbling and shotPower; the computer players read passing, shooting, tackling and goalkeeping. */
export type PlayerRatings = Readonly<Record<string, number>>;

export interface Player {
  /** Which team: 0 or 1. Teammates never tackle or bump each other. */
  team: number;
  /** His ratings, 1 to 99. `World.bodyOf(p)` turns them into his speed, stamina, reach and close control. */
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
  /** The shot style (and a finesse's way) his input asked for on the last step Shoot was held (`SimInput.shotStyle`). */
  shotHeld: { style: 'power' | 'finesse' | 'chip'; curl: number };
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
  /** The slide tackle he is making (Milestone 4, step 1). */
  readonly slide: SlideState;
  /** The standing tackle he is making. */
  readonly stand: StandState;
  /** The header, volley or chest or thigh control he is making. */
  readonly air: AirState;
  /** A kick button let go for a ball in the air that he could not reach yet: it is tried again every step until `until` (step), then forgotten. */
  readonly airWant: { active: boolean; kind: KickKind; dirX: number; dirY: number; power: number; step: number; until: number };
  /** The tackle button was down on the last step. */
  tackleHeld: boolean;
  /** Seconds he is still down after being brought down by a slide (he does nothing until it is 0). */
  knocked: number;
  /** The slide button was down on the last step (a slide starts on the step it goes down). */
  slideHeld: boolean;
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
  /** Spin (rad/s): a vector along the axis, right-handed (a ball rolling along +x has +y, a ball that curls to the left of its way has +z). */
  wx: number;
  wy: number;
  wz: number;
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
  /**
   * The last player the ball touched in any way, a deflection included (`lastTouch` is set where a player controls, kicks or saves it;
   * a hard shot that bounces off a player is a touch for the laws but not for control, so only this one sees it). The match decides
   * who gets a throw-in, a goal kick or a corner by it. -1: nobody.
   */
  lastContact: number;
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
/** The foot's own way counts a little in where a ball it knocks loose goes. */
const s2 = (v: number) => v * 0.3;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

const HOLD_MAX: Record<KickKind, number> = {
  pass: SIM.kick.passHold,
  shoot: SIM.kick.shootHold,
  through: SIM.kick.passHold,
  long: SIM.kick.longHold,
};
const KINDS: KickKind[] = ['pass', 'shoot', 'through', 'long'];
/** Steps he needs after a touch in the air that had no jump, before he moves freely again. */
const AIR_RECOVER: Record<AirKind, number> = { header: 12, volley: 16, chest: 12, thigh: 10 };
/** Steps before a touch with no jump at which he is on his spot and stands for it. */
const AIR_SET: Record<AirKind, number> = { header: 3, volley: 6, chest: 3, thigh: 4 };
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
    shotHeld: { style: 'power', curl: 0 },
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
      throw: false,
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
      aimVz: Number.NaN,
      curl: 0,
      style: 'plain',
      curlSign: 1,
    },
    slide: { active: false, dirX: 1, dirY: 0, speed: 0, step: 0, total: 0, resolved: false },
    stand: { active: false, step: 0, contact: 0, total: 0, foot: 'right', dirX: 1, dirY: 0, outcome: 'open' },
    air: {
      active: false, kind: 'header', intent: 'control', step: 0, contact: 0, takeoff: -1, land: -1, total: 0, apex: 0, lift: 0,
      x: 0, y: 0, z: 0, bodyX: 0, bodyY: 0, ux: 1, uy: 0, speed: 0, dirX: 1, dirY: 0, power: 0, timing: 0, foot: 'right', outcome: 'open', quality: 0, contested: false,
    },
    airWant: { active: false, kind: 'shoot', dirX: 1, dirY: 0, power: 0, step: 0, until: 0 },
    tackleHeld: false,
    knocked: 0,
    slideHeld: false,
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
    wx: 0,
    wy: 0,
    wz: 0,
    owner: -1,
    carryAngle: 0,
    carryDist: SIM.possession.gapWalk,
    protect: 0,
    inNet: 0,
    outTimer: 0,
    netTimer: 0,
    lastTouch: -1,
    lastContact: -1,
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
  /**
   * An aimed shot (Milestone 4, step 3; set by a match before a step, cleared by the step): the player who lets go of the Shoot button on
   * that step strikes the ball with the vertical speed `aimVz` (m/s) instead of the lift his power would give, and with the sidespin
   * `aimCurl` (rad/s, positive: it bends to the left of its way). -1: none. The direction is the stick the
   * match gives the world, as for the pass assist.
   */
  aimPlayer = -1;
  aimVz = 0;
  aimCurl = 0;
  /**
   * How each player strikes his shots (src/sim/strike.ts), by index; left out: 'plain'. Set by the practice page only: the controllers have
   * no button for a dipping shot or a chip, so a match never touches it.
   */
  readonly strikeStyle: KickStyle[] = [];
  /**
   * True while play is stopped (a foul, set by the match): the players keep moving by their own momentum and any slide or fall
   * runs out, but nobody kicks, the ball does not move and nobody takes it. Default false.
   */
  dead = false;
  /** While play is stopped, the players marked here still take their stick (a man walking off the pitch: Milestone 4, steps 5 and 6). Set by the match. */
  readonly walkers: boolean[] = [];
  /** A restart waiting to be taken, or null in open play (see `RestartLock`). Set and cleared by the match. */
  restartLock: RestartLock | null = null;
  /** The challenges that made contact on the last step (slides and standing tackles), in the order they happened. Cleared at the start of every step. */
  readonly lastChallenges: ChallengeEvent[] = [];
  /** How every standing tackle so far ended (for the tests and the balance reports). */
  readonly stands: Record<StandOutcome, number> = { open: 0, won: 0, loose: 0, kept: 0, blocked: 0, man: 0, miss: 0 };
  /** Scratch for `separatePlayers`: how far each player was pushed this step (m). */
  private pushX: number[] = [];
  private pushY: number[] = [];
  /** The last time the ball left a foot (step -1: never). */
  readonly lastKick: KickRelease = { step: -1, player: -1, kind: 'pass', part: 'foot', foot: 'right', x: 0, y: 0, z: 0 };
  /** The last touch in the air, and how many of each kind there have been; the duels in the air, and the fouls in them. */
  readonly lastAir: AirRecord = { step: -1, player: -1, kind: 'header', intent: 'control', quality: 0, contested: false, x: 0, y: 0, z: 0 };
  readonly airTouches: Record<AirKind, number> = { header: 0, volley: 0, chest: 0, thigh: 0 };
  airDuels = 0;
  airFouls = 0;
  /** The last push of a held ball on the gait clock (step -1: never). */
  readonly lastPush: PushEvent = { step: -1, player: -1, foot: 'right' };
  /** The last time a keeper's hands met the ball (step -1: never), and how many of each there have been. */
  readonly lastSave: SaveRecord = { step: -1, player: -1, kind: 'catch', x: 0, y: 0, z: 0, speed: 0, stretch: 0, diving: false };
  readonly saves = { catch: 0, parry: 0, beaten: 0 };
  /** The last time the ball hit a body, and how many times it has. */
  readonly lastBodyHit: BodyHitRecord = { step: -1, player: -1, part: 'legs', x: 0, y: 0, z: 0, speed: 0 };
  bodyHits = 0;
  /** Where each player stood at the start of the step: the ball meets him on his way from there (`ballMeetsBodies`). */
  private readonly wasX: number[] = [];
  private readonly wasY: number[] = [];
  /** The players the ball has just left (the kicker, a tackler, a keeper's hands): their own bodies are not in its way until it is clear of them. */
  private readonly leaving: boolean[] = [];
  /**
   * True (the default): a free man cushions a dropping ball on his chest or his thigh by himself (Track P). The tests of the bare bounce
   * off a body turn it off.
   */
  cushions = true;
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
    this.clearDown(p);
  }

  /** He is on his feet again: no slide, no fall. */
  private clearDown(p: Player): void {
    p.slide.active = false;
    p.slide.speed = 0;
    p.slide.resolved = false;
    p.knocked = 0;
    p.slideHeld = false;
    p.stand.active = false;
    p.tackleHeld = false;
    this.endAir(p);
  }

  /** Puts the ball at rest on the pitch, loose, nobody holding it and no kick pending. Its last toucher is forgotten (-1). */
  placeBall(x: number, y: number): void {
    const b = this.ball;
    b.x = x;
    b.y = y;
    b.z = SIM.ball.radius;
    b.vx = b.vy = b.vz = 0;
    b.wx = b.wy = b.wz = 0;
    b.owner = -1;
    b.protect = 0;
    b.inNet = 0;
    b.outTimer = 0;
    b.netTimer = 0;
    b.lastTouch = b.lastContact = -1;
    b.wx = b.wy = b.wz = 0;
    this.leaving.length = 0;
    for (const p of this.players) {
      p.kick.active = false;
      p.keeper.holding = false; // nobody has the ball in his hands any more
      if (p.air.active && p.air.outcome === 'open') p.air.outcome = 'miss'; // the ball he went for is somewhere else
    }
  }

  setActive(index: number, active: boolean): void {
    const p = this.players[index];
    if (p) {
      p.active = active;
      if (!active) {
        p.kick.active = false;
        p.gait.started = false;
        this.clearDown(p);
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

  /**
   * Stops play (a foul) or starts it again. Stopping freezes the ball and ends every kick, held button and feint, so nothing fires when
   * play resumes; players keep moving by their own momentum (see `dead`).
   */
  setDead(dead: boolean): void {
    this.dead = dead;
    if (!dead) return;
    for (const p of this.players) {
      p.kick.active = false;
      p.power = 0;
      p.feintSteps = 0;
      p.stand.active = false;
      this.endAir(p);
      for (const k of KINDS) {
        p.hold[k] = 0;
        p.prev[k] = false;
        p.swallow[k] = false;
      }
    }
  }

  /** A restart is set up: the ball is pinned for `taker`, and what he lets go of is a throw when `throwIn`. */
  setRestartLock(taker: number, throwIn: boolean): void {
    this.restartLock = { taker, throwIn };
  }

  clearRestartLock(): void {
    this.restartLock = null;
  }

  /** Takes back the goal just counted (the match disallows it: no goal directly from a throw-in): the ball is out of the net, the count one less. */
  undoGoal(): void {
    const b = this.ball;
    if (b.inNet === 0) return;
    this.goals = Math.max(0, this.goals - 1);
    b.inNet = 0;
    b.netTimer = 0;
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
    if (!p || !p.active || p.feintSteps > 0 || p.keeper.side !== 0) return; // a goalkeeper does not feint (a quick tilt is his dive)
    // the taker of a restart who holds the ball stands still (his twist is the curl of a set-piece shot, not a step-over)
    if (this.restartLock && this.restartLock.taker === index && this.ball.owner === index) return;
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
    this.lastChallenges.length = 0;

    if (this.dead) {
      this.stepDead(inputs, dt);
      return;
    }
    this.players.forEach((p, i) => {
      this.wasX[i] = p.x;
      this.wasY[i] = p.y;
    });

    // a slide starts on the step its button goes down
    this.players.forEach((p, i) => {
      if (!p.active) return;
      const want = (inputs[i] ?? NO_INPUT).slide === true;
      if (want && !p.slideHeld && this.canSlide(i)) this.beginSlide(i, p, inputs[i] as SimInput);
      p.slideHeld = want;
      const poke = (inputs[i] ?? NO_INPUT).tackle === true;
      if (poke && !p.tackleHeld && this.canTackle(i)) this.beginStand(p, inputs[i] as SimInput);
      p.tackleHeld = poke;
    });
    this.planControls(inputs);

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
    this.resolveSlides();
    this.resolveStands(ev);
    this.updatePossession(inputs, dt, ev);
    if (this.ball.owner >= 0) this.heldBallChecks(prevX, dt, ev);
    else this.stepBall(dt, ev);

    this.assistPlayer = -1;
    this.aimPlayer = -1;
    this.time += dt;
    this.steps++;
  }

  // ------------------------------------------------------------------ players

  /** What his ratings make of his body (speed, stamina, reach, close control); the same for a human and a computer player. */
  bodyOf(p: Player): Body {
    return ratingsBody(p.ratings);
  }

  /** He has the ball at his feet (a keeper holding it in his hands does not run with it at his feet). */
  private carrying(p: Player): boolean {
    const o = this.ball.owner;
    return o >= 0 && this.players[o] === p && !p.keeper.holding;
  }

  /** His top speed with the ball at his feet, before tiredness (m/s): the heavy touch and the ball's distance count from it. */
  private carryTopOf(body: Body): number {
    return body.top * body.carryTop;
  }

  /** Half-time: every player gets part of the stamina bar back (more for a high stamina rating). */
  recoverStamina(): void {
    for (const p of this.players) p.stamina = Math.min(1, p.stamina + halfTimeGain(p.ratings));
  }

  private movePlayer(p: Player, inp: SimInput, dt: number): void {
    const c = SIM.player;
    if (p.slide.active) {
      this.slideStep(p, dt);
      return;
    }
    if (p.knocked > 0) {
      this.fallenStep(p, dt);
      return;
    }
    if (p.keeper.side !== 0) {
      p.keeper.handLock = Math.max(0, p.keeper.handLock - dt);
      if (p.keeper.mode !== 'ready') {
        this.keeperAirStep(p, dt);
        return;
      }
    }
    if (p.stand.active) inp = this.standInput(p, inp);
    if (p.air.active) {
      const own = this.airMove(p, inp, dt);
      if (own === null) return;
      inp = own;
    }
    const mag = Math.min(1, Math.hypot(inp.x, inp.y));
    const active = mag > c.stickDeadzone;
    // One curve, applied once: dead zone, smooth rise, full above 92 percent.
    const m = stickValue(mag);

    p.sprintAmount = clamp(inp.sprint, 0, 1);
    p.closeAmount = clamp(inp.close, 0, 1);

    // His body: what his ratings make of speed, acceleration and stamina (all 75 or none: the old numbers exactly).
    const body = this.bodyOf(p);
    if (p.exhausted && p.stamina > c.staminaRecover) p.exhausted = false;
    // Top speed: his own, falling smoothly as the bar runs low and pinned to the exhausted speed while he is exhausted; with the ball at
    // his feet a share of it by his dribbling (Round 7: the ball costs speed, so a beaten defender can catch up).
    const sprintTop = body.top * tiredFactor(p.stamina, p.exhausted) * (this.carrying(p) ? body.carryTop : 1);
    // The stick sets walk and jog; sprint tilt scales it up to the sprint speed, close control scales it down to the walk speed.
    const jogK = body.jog / c.jogSpeed;
    const scale = p.closeAmount > 0 ? lerp(jogK, c.closeSpeed / c.jogSpeed, p.closeAmount) : lerp(jogK, sprintTop / c.jogSpeed, p.sprintAmount);
    // the taker of a restart who has the ball stays where he is (he may turn, to aim); he does not walk off with it
    const rooted = this.restartLock !== null && this.restartLock.taker === this.players.indexOf(p) && this.ball.owner === this.restartLock.taker;
    const target = rooted ? 0 : stickSpeed(m) * scale;

    // stamina
    if (active && p.sprintAmount > 0 && p.closeAmount === 0) {
      p.stamina = Math.max(0, p.stamina - body.drain * p.sprintAmount * dt);
      if (p.stamina <= 0) p.exhausted = true;
    } else {
      p.stamina = Math.min(1, p.stamina + body.refill * dt);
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
    if (p.speed < target) p.speed = Math.min(target, p.speed + body.accel * dt);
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

  // ------------------------------------------------------------------ the ball in the air (src/sim/air.ts)

  /** What the planner needs to know about him now. */
  airMan(p: Player): AirMan {
    const body = this.bodyOf(p);
    return {
      x: p.x,
      y: p.y,
      heading: p.heading,
      speed: p.speed,
      height: p.height,
      top: body.top * tiredFactor(p.stamina, p.exhausted),
      accel: body.accel,
      jumpRating: p.ratings.heading ?? 75,
    };
  }

  /** True when this player could go for the ball in the air now: it is loose and up, play is on, and he is on his feet and free. */
  private airFree(index: number, p: Player): boolean {
    const b = this.ball;
    if (!p.active || this.dead || this.restartLock || b.owner >= 0 || b.inNet !== 0) return false;
    if (p.air.active || p.slide.active || p.stand.active || p.knocked > 0 || p.kick.active) return false;
    // a goalkeeper in his own area uses his hands
    if (p.keeper.side !== 0 && (p.keeper.mode !== 'ready' || this.inArea(p.keeper.side, p.x, p.y))) return false;
    return !(this.leaving[index] ?? false);
  }

  /**
   * The touch a press would plan if he let go of a kick button now, aiming along (dirX, dirY): a header or a volley, or null. The same
   * planning the world does at the release, for the computer players and a person's button meaning; it changes nothing.
   */
  airChance(index: number, dirX: number, dirY: number, windowSeconds: number = SIM.air.windowSeconds): AirPlan | null {
    const p = this.players[index];
    if (!p || !this.airFree(index, p) || this.ballKickable(index, p)) return null;
    const b = this.ball;
    if (b.z <= SIM.air.volleyLow && b.vz <= 0) return null;
    return planAir(this.airMan(p), pathOf(b), { head: true, foot: true, control: false }, dirX, dirY, windowSeconds);
  }

  /** A kick button let go with the ball loose and up: a header or a volley if he can get to it (`planAir`), else nothing. */
  private beginAirKick(index: number, p: Player, kind: KickKind, inp: SimInput, power: number): void {
    // a cushion he was going to make by himself gives way to the touch he asks for (if he can make it)
    const cushion = p.air.active && p.air.intent === 'control' && p.air.outcome === 'open';
    if (cushion) this.endAir(p);
    if (p.air.active || !this.airFree(index, p)) return;
    const b = this.ball;
    if (b.z <= SIM.air.volleyLow && b.vz <= 0) return;
    const mag = Math.hypot(inp.x, inp.y);
    const dx = mag > SIM.player.stickDeadzone ? inp.x / mag : Math.cos(p.heading);
    const dy = mag > SIM.player.stickDeadzone ? inp.y / mag : Math.sin(p.heading);
    const plan = planAir(this.airMan(p), pathOf(b), { head: true, foot: true, control: false }, dx, dy);
    if (plan) this.beginAir(p, plan, kind, dx, dy, power);
    else {
      // not in reach yet: he keeps it in mind for a moment and goes when it is (pressed that early, the timing suffers)
      const want = p.airWant;
      want.active = true;
      want.kind = kind;
      want.dirX = dx;
      want.dirY = dy;
      want.power = power;
      want.step = this.steps;
      want.until = this.steps + Math.round(SIM.air.waitSeconds / SIM.dt);
    }
  }

  private beginAir(p: Player, plan: AirPlan, intent: AirIntent, dx: number, dy: number, power: number): void {
    const a = p.air;
    const dt = SIM.dt;
    a.active = true;
    a.kind = plan.kind;
    a.intent = intent;
    a.step = 0;
    a.contact = plan.lead;
    a.apex = plan.apex;
    if (plan.apex > 0) {
      a.takeoff = plan.takeoff;
      a.land = a.takeoff + Math.max(a.contact - a.takeoff + 1, Math.round(flightSeconds(plan.apex) / dt));
      a.total = a.land + Math.round(SIM.air.landSeconds / dt);
    } else {
      a.takeoff = -1;
      a.land = -1;
      a.total = a.contact + AIR_RECOVER[plan.kind];
    }
    a.lift = 0;
    a.x = plan.x;
    a.y = plan.y;
    a.z = plan.z;
    a.bodyX = plan.bodyX;
    a.bodyY = plan.bodyY;
    a.ux = plan.ux;
    a.uy = plan.uy;
    a.speed = plan.speed;
    a.dirX = dx;
    a.dirY = dy;
    a.power = clamp(power, 0, 1);
    a.timing = plan.timing;
    a.foot = p.strongFoot;
    a.outcome = 'open';
    a.quality = 0;
    a.contested = false;
    p.kick.active = false;
    p.feintSteps = 0;
    p.power = 0;
  }

  private endAir(p: Player): void {
    p.air.active = false;
    p.air.lift = 0;
    p.airWant.active = false;
  }

  /**
   * Chest and thigh control need no button (`SIM.air`): a loose ball dropping at a free man's chest or thigh from his front half, slow
   * enough to cushion, within `controlLook` seconds, is met by the one of each team who can meet it first. Also ends the touch of a man who
   * has gone down.
   */
  private planControls(inputs: ReadonlyArray<SimInput | null | undefined>): void {
    for (const p of this.players) if (p.air.active && (!p.active || p.knocked > 0 || p.slide.active)) this.endAir(p);
    const b = this.ball;
    // a press that was waiting for the ball to come into reach
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i] as Player;
      const want = p.airWant;
      if (!want.active) continue;
      if (this.steps > want.until || b.owner >= 0 || p.air.active) {
        want.active = false;
        continue;
      }
      if (!this.airFree(i, p) || (b.z <= SIM.air.volleyLow && b.vz <= 0)) continue;
      const plan = planAir(this.airMan(p), pathOf(b), { head: true, foot: true, control: false }, want.dirX, want.dirY, SIM.air.windowSeconds, this.steps - want.step);
      if (plan) {
        want.active = false;
        this.beginAir(p, plan, want.kind, want.dirX, want.dirY, want.power);
      }
    }
    if (!this.cushions || this.dead || this.restartLock || b.owner >= 0 || b.inNet !== 0 || b.z < SIM.possession.gainMaxHeight * 0.8) return;
    const A = SIM.air;
    // a ball that has just come off a body changed its way without warning: nobody is set to cushion it for a reaction's time
    if (this.lastBodyHit.step >= 0 && this.steps - this.lastBodyHit.step < A.controlLeadSteps) return;
    let path: ReturnType<typeof pathOf> | null = null;
    for (let team = 0; team < 2; team++) {
      let best = -1;
      let bestPlan: AirPlan | null = null;
      for (let i = 0; i < this.players.length; i++) {
        const p = this.players[i] as Player;
        if (p.team !== team || !this.airFree(i, p) || p.lockout > 0) continue;
        if (Math.max(Math.abs(b.x - p.x), Math.abs(b.y - p.y)) > 9) continue;
        if (p.airWant.active || p.hold.pass > 0 || p.hold.shoot > 0 || p.hold.through > 0 || p.hold.long > 0) continue; // a button held (or let go and waiting): he means to head or volley it
        path ??= pathOf(b);
        const plan = planAir(this.airMan(p), path, { head: false, foot: false, control: true }, Math.cos(p.heading), Math.sin(p.heading), A.controlLook);
        if (!plan || plan.lead < A.controlLeadSteps) continue;
        // from his front half, and slow enough for a cushion (the ball's speed against his)
        const facing = Math.cos(p.heading) * -plan.ux + Math.sin(p.heading) * -plan.uy;
        if (facing < Math.cos((100 * Math.PI) / 180) || plan.speed > A.controlMax) continue;
        if (!bestPlan || plan.lead < bestPlan.lead) {
          best = i;
          bestPlan = plan;
        }
      }
      if (best < 0 || !bestPlan) continue;
      const p = this.players[best] as Player;
      const inp = inputs[best] ?? NO_INPUT;
      const mag = Math.hypot(inp.x, inp.y);
      const dx = mag > SIM.player.stickDeadzone ? inp.x / mag : Math.cos(p.heading);
      const dy = mag > SIM.player.stickDeadzone ? inp.y / mag : Math.sin(p.heading);
      this.beginAir(p, bestPlan, 'control', dx, dy, 0);
    }
  }

  /**
   * His legs while he goes for the ball in the air. On the ground: to the spot his body must be at for the touch, arriving as it comes
   * (crouching still before a jump), then a few steps to gather himself; returned as the stick and sprint that do it, so every rule of
   * movement holds. In the air: no steering, he keeps the speed he left the ground with (at most `flightSpeed`), and lands. Returns null
   * when it has moved him itself (in the air).
   */
  private airMove(p: Player, inp: SimInput, dt: number): SimInput | null {
    const a = p.air;
    const A = SIM.air;
    a.step++;
    if (a.outcome === 'open' && a.step > a.contact + 3) a.outcome = 'miss';
    if (a.kind !== 'volley' && a.intent === 'control' && a.outcome === 'open') {
      // a cushion goes where the stick points at the moment of the touch
      const mag = Math.hypot(inp.x, inp.y);
      if (mag > SIM.player.stickDeadzone) {
        a.dirX = inp.x / mag;
        a.dirY = inp.y / mag;
      }
    }
    const done = a.step >= a.total;
    const flying = a.takeoff >= 0 && a.step >= a.takeoff && a.step < a.land;
    if (flying) {
      if (a.step === a.takeoff) p.speed = Math.min(p.speed, A.flightSpeed);
      a.lift = liftAt(a.apex, (a.step - a.takeoff) * dt);
      p.x += Math.cos(p.heading) * p.speed * dt;
      p.y += Math.sin(p.heading) * p.speed * dt;
      const limX = SIM.pitch.length / 2 + SIM.playerMargin;
      const limY = SIM.pitch.width / 2 + SIM.playerMargin;
      p.x = clamp(p.x, -limX, limX);
      p.y = clamp(p.y, -limY, limY);
      p.targetSpeed = p.speed;
      p.stillTime = 0;
      p.lockout = Math.max(0, p.lockout - dt);
      p.tackleLock = Math.max(0, p.tackleLock - dt);
      p.stamina = Math.min(1, p.stamina + this.bodyOf(p).refill * dt);
      return null;
    }
    a.lift = 0;
    if (done) this.endAir(p);
    const out = this.airInp;
    out.pass = out.shoot = out.through = out.long = false;
    out.slide = out.tackle = false;
    out.aim = undefined;
    // he is on his spot before the touch, his standing foot down: a moment early for a volley, the ball's last steps for the rest
    const ground = a.takeoff >= 0 ? a.takeoff : a.contact - AIR_SET[a.kind];
    if (a.step < ground) {
      const dx = a.bodyX - p.x;
      const dy = a.bodyY - p.y;
      const d = Math.hypot(dx, dy);
      const left = Math.max(1, ground - a.step) * dt;
      const crouch = a.takeoff >= 0 && a.step >= a.takeoff - Math.round(A.crouchSeconds / dt);
      let speed = d < 0.12 ? 0 : Math.min(SIM.player.sprintSpeed, d / left + (crouch ? 0 : 0.5));
      if (crouch) speed = Math.min(speed, 1.2);
      if (speed <= 0) setMove(out, 0, 0, 0);
      else setMove(out, dx / d, dy / d, speed);
      return out;
    }
    if (a.step < a.contact) {
      // set for the touch: he stands
      setMove(out, 0, 0, 0);
      return out;
    }
    // gathering himself after the touch or the landing: he may turn and walk, no more
    const mag = Math.hypot(inp.x, inp.y);
    if (mag > SIM.player.stickDeadzone) setMove(out, inp.x / mag, inp.y / mag, a.takeoff >= 0 ? 0.8 : 1.5);
    else setMove(out, 0, 0, 0);
    return out;
  }
  private readonly airInp: SimInput = { ...NO_INPUT };

  /**
   * Where the middle of the part he meets the ball with is now, and the distance (m) at which it touches the ball's middle (`r`, its radius
   * and the ball's): the part sits where the ball was meant to be met, one radius and the ball's on along the ball's way (so the ball
   * touches it on the planned step), carried with his body and his jump.
   */
  airPoint(p: Player): { x: number; y: number; z: number; r: number } {
    const a = p.air;
    const C = SIM.body;
    const rise = a.takeoff >= 0 ? a.lift - liftAt(a.apex, (a.contact - a.takeoff) * SIM.dt) : 0;
    const part = a.kind === 'header' ? C.headRadius : a.kind === 'chest' ? C.torsoRadius : a.kind === 'thigh' ? C.legRadius + 0.04 : 0.06;
    const r = part + SIM.ball.radius;
    // the volley's foot comes from behind the ball, along the way he sends it; the others meet it as it comes
    const ox = a.kind === 'volley' ? -a.dirX * r : a.ux * r;
    const oy = a.kind === 'volley' ? -a.dirY * r : a.uy * r;
    // carried with him, then stretched (a lean of `lean` at most) towards where it was meant to be: a man a step short still gets to it
    let x = p.x + (a.x + ox - a.bodyX);
    let y = p.y + (a.y + oy - a.bodyY);
    const gx = a.x + ox - x;
    const gy = a.y + oy - y;
    const g = Math.hypot(gx, gy);
    const lean = airLean(a.kind);
    const k = g > lean ? lean / g : 1;
    x += gx * k;
    y += gy * k;
    return { x, y, z: a.z + rise, r };
  }

  /**
   * The touches in the air, every ball sub-step before the bodies (src/sim/air.ts). A man whose touch is due and whose part the ball has
   * reached meets it. If a man of the other team is up for the same ball at the same moment, the two contest it: the better header, the
   * stronger, the better timed and the one who gets higher wins it (a measured score with a little scatter from `bell`), the loser's touch
   * is lost and the winner's is spoiled a little. Now and then the loser of a duel, late and in the man, is a foul for the referee.
   */
  private airTouch(_from: number, _to: number, ev: SimEvents): void {
    const b = this.ball;
    if (b.owner >= 0) return;
    const A = SIM.air;
    let win = -1;
    let winOff = Infinity;
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i] as Player;
      const a = p.air;
      if (!p.active || !a.active || a.outcome !== 'open' || a.step < a.contact - 4) continue;
      const pt = this.airPoint(p);
      const dx = b.x - pt.x;
      const dy = b.y - pt.y;
      const dz = b.z - pt.z;
      const d = Math.hypot(dx, dy, dz);
      if (d > pt.r + SIM.air.slack) continue;
      // touching the part, at once; within the slack (a man a little off his spot) where the ball comes nearest it
      const bvx = (p.x - (this.wasX[i] as number)) / SIM.dt;
      const bvy = (p.y - (this.wasY[i] as number)) / SIM.dt;
      const closing = dx * (b.vx - bvx) + dy * (b.vy - bvy) + dz * b.vz < 0;
      if (closing && d > pt.r) continue;
      if (d / pt.r < winOff) {
        winOff = d / pt.r;
        win = i;
      }
    }
    if (win < 0) return;
    // a duel: the other side's men up for the same ball now
    const first = this.players[win] as Player;
    const rivals: number[] = [];
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i] as Player;
      const a = p.air;
      if (i === win || p.team === first.team || !p.active || !a.active || a.outcome !== 'open') continue;
      if (Math.abs(a.step - a.contact) > A.duelSteps) continue;
      const pt = this.airPoint(p);
      if (Math.hypot(b.x - pt.x, b.y - pt.y, b.z - pt.z) > pt.r + A.slack + A.duelRange) continue;
      rivals.push(i);
    }
    let contested = false;
    if (rivals.length > 0) {
      contested = true;
      this.airDuels++;
      const all = [win, ...rivals];
      let bestScore = -Infinity;
      let winner = win;
      for (const i of all) {
        const sc = this.duelScore(i);
        if (sc > bestScore) {
          bestScore = sc;
          winner = i;
        }
      }
      const pw = this.players[winner] as Player;
      const ptw = this.airPoint(pw);
      if (Math.hypot(b.x - ptw.x, b.y - ptw.y, b.z - ptw.z) > ptw.r + A.slack + 0.35) winner = win; // he won the jump but the ball is not at his head yet
      for (const i of all) {
        if (i === winner) continue;
        const l = this.players[i] as Player;
        l.air.outcome = 'lost';
        // a push or a high foot: rare, from a man who was late for it
        const chance = A.foulShare * (0.5 + l.air.timing + (l.air.timing > A.foulLate ? 1 : 0));
        if ((noise(this.steps, i, 97) + 1) / 2 < chance) {
          this.pushChallenge('air', i, winner, false, false, Math.hypot(b.x - l.x, b.y - l.y));
          this.airFouls++;
        }
      }
      win = winner;
    }
    this.touchInAir(win, contested, ev);
  }

  /** Who wins a ball two men go up for: heading, strength, how well he timed it, how far he is from it, how much higher he gets, and who is in front. */
  private duelScore(i: number): number {
    const p = this.players[i] as Player;
    const a = p.air;
    const b = this.ball;
    const pt = this.airPoint(p);
    const off = Math.hypot(b.x - pt.x, b.y - pt.y, b.z - pt.z) / (pt.r + SIM.air.slack);
    const top = headHeight(p.height) + jumpHeight(p.ratings.heading ?? 75) + 0.12;
    const margin = clamp(top - b.z, -0.3, 0.4);
    const head = a.kind === 'header' ? 0.1 : 0;
    // the man the ball comes to first (he is in front, facing it) has the better of it
    const hs = Math.hypot(b.vx, b.vy);
    const front = hs > 1 ? -0.25 * clamp(((p.x - b.x) * b.vx + (p.y - b.y) * b.vy) / hs / 1.5, -1, 1) : 0;
    return front + (
      (0.5 * (p.ratings.heading ?? 75)) / 99 + (0.35 * (p.ratings.strength ?? 75)) / 99 - 0.4 * a.timing - 0.45 * off + 0.6 * margin + head + 0.18 * bell(this.steps, i * 13 + 5)
    );
  }

  /** The touch itself: the ball leaves him by `airVelocity`, and it is recorded (a header or a volley as a kick, a cushion as a touch). */
  private touchInAir(i: number, contested: boolean, ev: SimEvents): void {
    const b = this.ball;
    const p = this.players[i] as Player;
    const a = p.air;
    const pt = this.airPoint(p);
    const R = p.ratings;
    const skill = (a.kind === 'header' ? (R.heading ?? 75) : a.kind === 'volley' ? (a.intent === 'shoot' ? (R.shooting ?? 75) : (R.passing ?? 75)) : ((R.dribbling ?? 75) + (R.passing ?? 75)) / 2) / 99;
    let dx = b.x - pt.x;
    let dy = b.y - pt.y;
    let dz = b.z - pt.z;
    const d = Math.hypot(dx, dy, dz);
    const bvx = (p.x - (this.wasX[i] as number)) / SIM.dt;
    const bvy = (p.y - (this.wasY[i] as number)) / SIM.dt;
    const rel = Math.hypot(b.vx - bvx, b.vy - bvy, b.vz);
    // how far off the middle of the part the ball's way goes (0: straight at it, 1: it only grazes the edge of his reach)
    const reach = pt.r + SIM.air.slack;
    let off = clamp(d / reach, 0, 1);
    if (rel > 0.5) {
      const ex = (b.vx - bvx) / rel;
      const ey = (b.vy - bvy) / rel;
      const ez = b.vz / rel;
      const along = dx * ex + dy * ey + dz * ez;
      off = clamp(Math.hypot(dx - along * ex, dy - along * ey, dz - along * ez) / reach, 0, 1);
    }
    const hs = Math.hypot(b.vx, b.vy);
    const ux = hs > 1e-6 ? b.vx / hs : a.ux;
    const uy = hs > 1e-6 ? b.vy / hs : a.uy;
    const out = airVelocity(a.kind, a.intent, a.dirX, a.dirY, a.power, skill, rel, ux, uy, b.z, a.timing, off, bell(this.steps, i * 7 + 1), bell(this.steps, i * 7 + 2), contested ? 1 : 0, this.bodyOf(p).shotMax);
    // the ball leaves from the edge of the part, towards where it goes
    if (d < 1e-6) {
      dx = out.vx;
      dy = out.vy;
      dz = out.vz;
    }
    const l = Math.hypot(dx, dy, dz) || 1;
    b.x = pt.x + (dx / l) * pt.r;
    b.y = pt.y + (dy / l) * pt.r;
    b.z = Math.max(SIM.ball.radius, pt.z + (dz / l) * pt.r);
    b.vx = out.vx;
    b.vy = out.vy;
    b.vz = out.vz;
    b.wx = b.wy = b.wz = 0;
    if (a.kind === 'volley' && a.intent === 'shoot') {
      const back = 10;
      const hl = Math.hypot(out.vx, out.vy) || 1;
      b.wx = (back * out.vy) / hl;
      b.wy = (-back * out.vx) / hl;
    }
    b.lastTouch = b.lastContact = i;
    b.protect = 0;
    this.leaving[i] = true;
    a.outcome = 'won';
    a.quality = out.quality;
    a.contested = contested;
    const control = a.intent === 'control';
    p.lockout = control ? 0 : SIM.possession.kickLockout;
    const rec = this.lastAir;
    rec.step = this.steps;
    rec.player = i;
    rec.kind = a.kind;
    rec.intent = a.intent;
    rec.quality = out.quality;
    rec.contested = contested;
    rec.x = b.x;
    rec.y = b.y;
    rec.z = b.z;
    this.airTouches[a.kind]++;
    // the ball has met a body and gone a new way: whoever reads the ball's path by this count (the keeper) looks again
    this.bodyHits++;
    if (control) {
      ev.touches++;
      return;
    }
    const r = this.lastKick;
    r.step = this.steps;
    r.player = i;
    r.kind = a.intent as KickKind;
    r.part = a.kind === 'volley' ? 'volley' : 'header';
    r.foot = a.foot;
    r.x = b.x;
    r.y = b.y;
    r.z = b.z;
    ev.kicks++;
  }

  // ------------------------------------------------------------------ the slide tackle

  /** True when this player may start a slide now: he is on his feet, can use his legs, is not holding the ball himself, and play is on. Keepers do not slide. */
  canSlide(index: number): boolean {
    const p = this.players[index];
    if (!p || !p.active || this.dead || this.restartLock) return false;
    return p.keeper.side === 0 && !p.slide.active && !p.stand.active && !p.air.active && p.knocked <= 0 && p.tackleLock <= 0 && !p.kick.active && this.ball.owner !== index;
  }

  /** Where a slide is, from the step counts: 'slide' while he still moves, 'rise' in the last `riseSeconds`, 'down' between. */
  slidePhase(p: Player): SlidePhase {
    const s = p.slide;
    if (!s.active) return 'none';
    if (s.total - s.step <= Math.round(SIM.slide.riseSeconds / SIM.dt)) return 'rise';
    return s.speed > 0 ? 'slide' : 'down';
  }

  private beginSlide(index: number, p: Player, inp: SimInput): void {
    const c = SIM.slide;
    const mag = Math.hypot(inp.x, inp.y);
    let dir = mag > SIM.player.stickDeadzone ? Math.atan2(inp.y, inp.x) : p.heading;
    if (p.speed > c.freeTurnSpeed) dir = p.heading + clamp(wrapPi(dir - p.heading), -c.maxTurn, c.maxTurn);
    const v0 = clamp(p.speed + c.boost, c.minSpeed, c.maxSpeed);
    const s = p.slide;
    s.active = true;
    s.dirX = Math.cos(dir);
    s.dirY = Math.sin(dir);
    s.speed = v0;
    s.step = 0;
    s.total = Math.max(1, Math.round(Math.max(c.groundSeconds, v0 / c.decel + c.riseSeconds) / SIM.dt));
    s.resolved = false;
    p.kick.active = false;
    p.power = 0;
    p.feintSteps = 0;
    p.sprintAmount = 0;
    p.closeAmount = 0;
    for (const k of KINDS) {
      p.hold[k] = 0;
      p.prev[k] = false;
    }
    void index;
  }

  /** One step of a slide: the body turns to the direction, the burst runs down by friction, and when the ground time is over he is up. */
  private slideStep(p: Player, dt: number): void {
    const c = SIM.slide;
    const s = p.slide;
    s.step++;
    const diff = wrapPi(Math.atan2(s.dirY, s.dirX) - p.heading);
    p.heading = wrapPi(p.heading + clamp(diff, -c.turnRate * dt, c.turnRate * dt));
    if (s.speed > 0) {
      s.speed = Math.max(0, s.speed - c.decel * dt);
      const limX = SIM.pitch.length / 2 + SIM.playerMargin;
      const limY = SIM.pitch.width / 2 + SIM.playerMargin;
      p.x = clamp(p.x + s.dirX * s.speed * dt, -limX, limX);
      p.y = clamp(p.y + s.dirY * s.speed * dt, -limY, limY);
    }
    this.restOnGround(p, s.speed, dt);
    if (s.step >= s.total) {
      s.active = false;
      s.speed = 0;
      p.speed = 0;
      p.tackleLock = Math.max(p.tackleLock, c.cooldown);
    }
  }

  /** A player brought down: he slows to a stop and does nothing until the time is up. */
  private fallenStep(p: Player, dt: number): void {
    const speed = Math.max(0, p.speed - SIM.player.decel * dt);
    p.x += Math.cos(p.heading) * speed * dt;
    p.y += Math.sin(p.heading) * speed * dt;
    p.knocked = Math.max(0, p.knocked - dt);
    this.restOnGround(p, speed, dt);
  }

  /** What every player on the ground shares: the speed as given, nothing asked for, stamina coming back, the locks running down. */
  private restOnGround(p: Player, speed: number, dt: number): void {
    p.speed = speed;
    p.targetSpeed = 0;
    p.sprintAmount = 0;
    p.closeAmount = 0;
    p.stamina = Math.min(1, p.stamina + this.bodyOf(p).refill * dt);
    p.lockout = Math.max(0, p.lockout - dt);
    p.tackleLock = Math.max(0, p.tackleLock - dt);
    p.stillTime = speed < SIM.possession.stillSpeed ? p.stillTime + dt : 0;
  }

  /**
   * Every sliding player whose feet have not yet reached anything: the feet are a point `footAhead` in front of him. The ball
   * (loose, or held by an opponent who is not a keeper with it in his hands) is reached when it is within `footBallRadius` of
   * that point, a man (not a keeper, not already down) within `footManRadius`. If both are reached on one step the one reached
   * with the smaller overlap is the one touched first. Ball first: the ball is pushed away along the slide, loose, and a carrier
   * has lost it. Man first: he is knocked down for `knockSeconds` and a ball he had rolls on loose. Either way one challenge is
   * recorded for the referee when a man was the victim or the carrier lost the ball.
   */
  private resolveSlides(): void {
    const c = SIM.slide;
    const b = this.ball;
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i] as Player;
      const s = p.slide;
      if (!p.active || !s.active || s.resolved || s.speed < c.minContactSpeed) continue;
      const fx = p.x + s.dirX * c.footAhead;
      const fy = p.y + s.dirY * c.footAhead;
      let ballOk = b.inNet === 0 && b.z <= 0.5;
      if (ballOk && b.owner >= 0) {
        const o = this.players[b.owner] as Player;
        if (o.team === p.team || o.keeper.holding) ballOk = false;
      }
      const ballD = Math.hypot(b.x - fx, b.y - fy);
      const body = this.bodyOf(p);
      const ballRadius = c.footBallRadius * body.slideBall;
      const manRadius = c.footManRadius * body.slideMan;
      const bc = ballOk && ballD <= ballRadius;
      let victim = -1;
      let manD = Infinity;
      for (let j = 0; j < this.players.length; j++) {
        const q = this.players[j] as Player;
        if (!q.active || q.team === p.team || q.keeper.side !== 0 || q.knocked > 0 || q.slide.active) continue;
        const d = Math.hypot(q.x - fx, q.y - fy);
        if (d < manD) {
          manD = d;
          victim = j;
        }
      }
      const mc = victim >= 0 && manD <= manRadius;
      if (!bc && !mc) continue;
      s.resolved = true;
      const ballFirst = bc && (!mc || ballRadius - ballD <= manRadius - manD);
      if (ballFirst) {
        const carrier = b.owner;
        this.leaving[i] = true;
        if (carrier >= 0) {
          this.leaving[carrier] = true;
          this.pushChallenge('slide', i, carrier, true, true, ballD);
          this.dispossess(carrier);
        }
        b.owner = -1;
        b.vx = s.dirX * c.ballPush;
        b.vy = s.dirY * c.ballPush;
        b.vz = 0;
        b.protect = 0;
        b.lastTouch = b.lastContact = i;
        b.wz = 0;
        setRolling(b);
      } else {
        const q = this.players[victim] as Player;
        const hadBall = b.owner === victim;
        this.pushChallenge('slide', i, victim, false, hadBall, ballD);
        q.knocked = c.knockSeconds;
        q.speed *= 0.4;
        q.kick.active = false;
        q.power = 0;
        for (const k of KINDS) {
          q.hold[k] = 0;
          q.prev[k] = false;
        }
        q.lockout = Math.max(q.lockout, SIM.possession.lostLockout);
        if (hadBall) {
          this.leaving[i] = this.leaving[victim] = true;
          b.owner = -1;
          b.vx = s.dirX * c.knockBallPush;
          b.vy = s.dirY * c.knockBallPush;
          b.vz = 0;
          b.wz = 0;
          setRolling(b);
          b.protect = 0;
        }
      }
    }
  }

  // ------------------------------------------------------------------ the standing tackle

  /** True when this player may start a standing tackle now: on his feet, not in another tackle or a kick, not with the ball himself, play on. A keeper has his own (the smother). */
  canTackle(index: number): boolean {
    return this.canSlide(index);
  }

  /** How far (m) this tackler's foot gets to a ball `carrier` has. */
  standReach(tackler: Player, carrier: Player): number {
    return (tackleReachOf(this.bodyOf(tackler), this.bodyOf(carrier)) / SIM.possession.tackleReach) * SIM.stand.reach;
  }

  private beginStand(p: Player, inp: SimInput): void {
    const c = SIM.stand;
    const s = p.stand;
    const dir = Math.hypot(inp.x, inp.y) > SIM.player.stickDeadzone ? Math.atan2(inp.y, inp.x) : p.heading;
    const toBall = wrapPi(Math.atan2(this.ball.y - p.y, this.ball.x - p.x) - p.heading);
    s.active = true;
    s.step = 0;
    s.contact = c.reachFrom;
    s.total = c.reachUntil + c.missSteps;
    s.foot = toBall >= 0 ? 'left' : 'right';
    s.dirX = Math.cos(dir);
    s.dirY = Math.sin(dir);
    s.outcome = 'open';
    p.feintSteps = 0;
    p.power = 0;
  }

  /** While he tackles, his legs are the tackle's: a step along it while the foot goes out, nearly standing while he gathers himself after a miss. */
  private standInput(p: Player, inp: SimInput): SimInput {
    const c = SIM.stand;
    const s = p.stand;
    if (s.outcome === 'won' || s.outcome === 'loose') return { ...inp, sprint: 0, close: 0 };
    const mag = s.outcome === 'open' ? c.stepStick : c.missStick;
    return { ...inp, x: s.dirX * mag, y: s.dirY * mag, sprint: 0, close: 0 };
  }

  /** The carrier's body is between the tackler and the ball (he shields it). */
  shielded(tackler: { x: number; y: number }, carrier: { x: number; y: number }, bx: number, by: number): boolean {
    const dx = bx - tackler.x;
    const dy = by - tackler.y;
    const d = Math.hypot(dx, dy);
    if (d < 1e-6) return false;
    const along = ((carrier.x - tackler.x) * dx + (carrier.y - tackler.y) * dy) / d;
    if (along <= 0 || along >= d) return false;
    return Math.abs((carrier.x - tackler.x) * dy - (carrier.y - tackler.y) * dx) / d < SIM.stand.bodyHalf;
  }

  /**
   * Every standing tackle whose foot is out: the first step on which it reaches something decides it. The man first, when his body is
   * between the foot and the ball: kicked if the tackler comes through him at speed, else the leg is just blocked. The ball: won, knocked
   * loose or kept by the carrier, by how cleanly he got there (`SIM.stand`). Nothing is drawn at random: the same scene always ends the same way.
   */
  private resolveStands(ev: SimEvents): void {
    const c = SIM.stand;
    const b = this.ball;
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i] as Player;
      const s = p.stand;
      if (!s.active) continue;
      if (!p.active || b.owner === i || p.knocked > 0) {
        // (won on an earlier step: the few steps of following through; a loose ball he ran on to: over)
        if (s.outcome !== 'won') {
          s.active = false;
          continue;
        }
      }
      s.step++;
      if (s.outcome === 'open' && s.step >= c.reachFrom) {
        const o = b.owner >= 0 ? (this.players[b.owner] as Player) : null;
        if (o && o !== p && o.team !== p.team && !o.keeper.holding && b.protect <= 0 && !this.restartLock) this.tryStand(i, p, b.owner, o, ev);
        if (s.outcome === 'open' && (s.step >= c.reachUntil || (o !== null && o.team === p.team))) this.endStand(p, 'miss');
      }
      if (s.step >= s.total) {
        s.active = false;
        if (s.outcome !== 'won' && s.outcome !== 'loose') p.tackleLock = Math.max(p.tackleLock, c.cooldown);
      }
    }
  }

  /**
   * How cleanly a standing tackle gets the ball (see `SIM.stand.base`): `near` is the ball's distance as a share of his reach, `rush` how fast
   * the two pass each other (m/s). From `clean` up it is his, from `poke` up it is loose.
   */
  standScore(p: Player, o: Player, near: number, rush: number): number {
    const c = SIM.stand;
    const b = this.ball;
    const from = Math.abs(wrapPi(Math.atan2(p.y - o.y, p.x - o.x) - o.heading));
    const A = p.ratings;
    const B = o.ratings;
    return (
      c.base +
      c.near * (1 - near) +
      c.loose * Math.max(0, Math.hypot(b.x - o.x, b.y - o.y) - c.tucked) +
      (c.skill * ((A.tackling ?? 75) - (B.dribbling ?? 75))) / 99 +
      (c.power * ((A.strength ?? 75) - (B.strength ?? 75))) / 99 -
      c.behind * clamp((from - Math.PI / 2) / (Math.PI / 2), 0, 1) -
      c.rush * rush
    );
  }

  private endStand(p: Player, outcome: StandOutcome): void {
    const s = p.stand;
    s.outcome = outcome;
    s.contact = s.step;
    s.total = s.step + (outcome === 'won' || outcome === 'loose' ? SIM.stand.wonSteps : SIM.stand.missSteps);
    this.stands[outcome]++;
  }

  private tryStand(i: number, p: Player, carrier: number, o: Player, ev: SimEvents): void {
    const c = SIM.stand;
    const b = this.ball;
    const d = Math.hypot(b.x - p.x, b.y - p.y);
    const manD = Math.hypot(o.x - p.x, o.y - p.y);
    const pvx = Math.cos(p.heading) * p.speed;
    const pvy = Math.sin(p.heading) * p.speed;
    const ovx = Math.cos(o.heading) * o.speed;
    const ovy = Math.sin(o.heading) * o.speed;
    const reach = this.standReach(p, o);
    if (this.shielded(p, o, b.x, b.y)) {
      if (manD > c.manReach || d > reach + 0.4) return;
      const closing = ((pvx - ovx) * (o.x - p.x) + (pvy - ovy) * (o.y - p.y)) / (manD || 1);
      if (closing < c.foulClosing) {
        this.endStand(p, 'blocked');
        return;
      }
      this.pushChallenge('stand', i, carrier, false, true, d);
      this.endStand(p, 'man');
      if (closing >= c.tripClosing) {
        this.dispossess(carrier);
        o.knocked = c.tripSeconds;
        o.speed *= 0.4;
        this.leaving[i] = this.leaving[carrier] = true;
        b.owner = -1;
        b.vx = ovx * 0.6;
        b.vy = ovy * 0.6;
        b.vz = 0;
        b.wz = 0;
        setRolling(b);
      } else o.speed *= 0.6;
      return;
    }
    if (d > reach || Math.abs(wrapPi(Math.atan2(b.y - p.y, b.x - p.x) - p.heading)) > c.arc) return;
    const rush = Math.hypot(pvx - ovx, pvy - ovy);
    const from = Math.abs(wrapPi(Math.atan2(p.y - o.y, p.x - o.x) - o.heading));
    const score = this.standScore(p, o, d / reach, rush);
    this.pushChallenge('stand', i, carrier, true, true, d);
    if (score >= c.clean) {
      this.endStand(p, 'won');
      this.transfer(i, true, ev);
    } else if (score >= c.poke) {
      this.endStand(p, 'loose');
      this.dispossess(carrier);
      this.leaving[i] = this.leaving[carrier] = true;
      let x = b.x - o.x + s2(p.stand.dirX);
      let y = b.y - o.y + s2(p.stand.dirY);
      const l = Math.hypot(x, y) || 1;
      x /= l;
      y /= l;
      b.owner = -1;
      b.vx = x * c.pokeSpeed;
      b.vy = y * c.pokeSpeed;
      b.vz = 0;
      b.wz = 0;
      b.protect = 0;
      b.lastTouch = b.lastContact = i;
      setRolling(b);
      ev.touches++;
    } else if (from > c.tripAngle && rush >= c.tripRush) {
      // he did not get enough of the ball, from the side or behind, at a man on the run: his leg takes the man's legs
      this.endStand(p, 'man');
      this.pushChallenge('stand', i, carrier, false, true, d);
      o.speed *= 0.6;
    } else this.endStand(p, 'kept');
  }

  /** The carrier loses the ball to a challenge: his kick is off, his buttons are used up, and he cannot take it back for a moment. */
  private dispossess(index: number): void {
    const old = this.players[index];
    if (!old) return;
    old.kick.active = false;
    old.lockout = Math.max(old.lockout, SIM.possession.lostLockout);
    old.power = 0;
    for (const k of KINDS) {
      old.hold[k] = 0;
      old.prev[k] = false;
    }
  }

  /** Records a challenge that made contact (see `ChallengeEvent`), taking the figures from where everybody is now. */
  private pushChallenge(kind: 'slide' | 'stand' | 'air', tackler: number, victim: number, ballFirst: boolean, hadBall: boolean, ballDist: number): void {
    const t = this.players[tackler] as Player;
    const v = this.players[victim] as Player;
    this.lastChallenges.push({
      step: this.steps,
      kind,
      tackler,
      victim,
      ballFirst,
      victimHadBall: hadBall,
      approach: Math.abs(wrapPi(Math.atan2(t.y - v.y, t.x - v.x) - v.heading)),
      closing: kind === 'slide' ? t.slide.speed : t.speed,
      victimSpeed: v.speed,
      victimHeading: v.heading,
      x: v.x,
      y: v.y,
      ballDist,
    });
  }

  /** A step while play is stopped: everybody moves on by his own momentum (a slide runs out, a fall ends), bodies still push apart; the ball and the kicks stay frozen. */
  private stepDead(inputs: ReadonlyArray<SimInput | null | undefined>, dt: number): void {
    // nothing is asked of anybody while play is stopped, except what the match gives a man it has marked in `walkers` (a man walking off the
    // pitch after a sending-off or for a substitution, Milestone 4, steps 5 and 6): his stick moves him, nothing else does (no kick, no slide)
    this.players.forEach((p, i) => {
      if (!p.active) return;
      if (!p.gait.started) p.gait.reset(p.x, p.y, p.heading);
      p.slideHeld = false;
      const given = this.walkers[i] === true ? inputs[i] : undefined;
      this.movePlayer(p, given ? { ...NO_INPUT, x: given.x, y: given.y, sprint: given.sprint, close: given.close } : NO_INPUT, dt);
    });
    if (this.collision) this.separatePlayers();
    this.players.forEach((p) => {
      if (p.active) p.gait.step(p.x, p.y, p.heading, p.speed, p.strongFoot === 'left' ? 0 : 1);
    });
    this.assistPlayer = -1;
    this.aimPlayer = -1;
    this.time += dt;
    this.steps++;
  }

  /** A keeper in a dive or on the ground: the stick does nothing. The dive is a fast move along its path; then he lies for `downSteps`. */
  private keeperAirStep(p: Player, dt: number): void {
    const k = p.keeper;
    const K = SIM.keeper;
    p.speed = 0;
    p.targetSpeed = 0;
    p.sprintAmount = 0;
    p.closeAmount = 0;
    p.stamina = Math.min(1, p.stamina + this.bodyOf(p).refill * dt);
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
          // the lighter man gives way more: each moves in proportion to the OTHER's mass (equal masses: half each, as before)
          const ma = this.bodyOf(a).mass;
          const mb = this.bodyOf(b).mass;
          const pushA = ((minD - d) * mb) / (ma + mb) + 1e-6;
          const pushB = ((minD - d) * ma) / (ma + mb) + 1e-6;
          const ax = a.x;
          const ay = a.y;
          const bx = b.x;
          const by = b.y;
          a.x = clamp(a.x - dx * pushA, -limX, limX);
          a.y = clamp(a.y - dy * pushA, -limY, limY);
          b.x = clamp(b.x + dx * pushB, -limX, limX);
          b.y = clamp(b.y + dy * pushB, -limY, limY);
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
    const cushioning = p.air.active && p.air.intent === 'control' && p.air.outcome === 'open';
    if (p.slide.active || p.stand.active || (p.air.active && !cushioning) || p.knocked > 0 || (p.keeper.side !== 0 && p.keeper.mode !== 'ready')) {
      // a player in a tackle, in the air or on the ground (a cushion he is about to make by himself may still become a header or a volley), or a keeper in the air or on the ground, cannot kick: nothing charges, nothing is waiting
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
        if (kind === 'shoot') {
          p.shotHeld.style = inp.shotStyle ?? 'power';
          p.shotHeld.curl = inp.curl ?? 0;
        }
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
    if (this.restartLock && this.restartLock.taker !== index) return false; // a restart waiting to be taken: nobody but the taker kicks the ball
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
    if (p.slide.active || p.stand.active || p.air.active || p.knocked > 0) return false;
    if (p.swallow[kind] || p.kick.active) return false;
    return this.ballKickable(index, p);
  }

  /** The button is let go: if he can kick the ball, the kick waits `contactSteps` steps, its power and direction fixed now. */
  private scheduleKick(index: number, p: Player, kind: KickKind, inp: SimInput, power: number, hold: number): void {
    const b = this.ball;
    if (!this.ballKickable(index, p)) {
      // the ball is not at his feet: if it is loose and up, the press may be a header or a volley (src/sim/air.ts)
      if (this.assistPlayer === index) power = this.assistPower;
      this.beginAirKick(index, p, kind, inp, power);
      return;
    }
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
    pk.throw = this.restartLock !== null && this.restartLock.throwIn && this.restartLock.taker === index;
    pk.steps = contactSteps(kind);
    pk.stepsLeft = pk.steps;
    pk.dirX = dx;
    pk.dirY = dy;
    pk.power = clamp(power, 0, 1);
    pk.hold = hold;
    pk.easeSteps = 0;
    if (this.aimPlayer === index && kind === 'shoot') {
      pk.aimVz = this.aimVz;
      pk.curl = this.aimCurl;
    } else {
      pk.aimVz = Number.NaN;
      pk.curl = 0;
    }
    pk.style = 'plain';
    pk.curlSign = 1;
    if (kind === 'shoot' && this.aimPlayer !== index) {
      const asked = this.shotAsked(p, inp);
      if (asked.style === 'finesse' || asked.style === 'chip') {
        pk.style = asked.style;
        if (asked.style === 'finesse') pk.curlSign = asked.curl !== 0 ? Math.sign(asked.curl) : naturalCurl(p.x, p.y, dx, dy, p.strongFoot);
      } else pk.style = this.strikeStyle[index] ?? 'plain';
    }
    pk.fromX = b.x - p.x;
    pk.fromY = b.y - p.y;
    this.predictSpot(p);
  }

  /**
   * The shot style a release with this input strikes (Round 7, section F): what the release step's input says, or, when it says nothing,
   * what it said on the last step Shoot was held. A person's assist reads it too, before the step, to plan the same shot.
   */
  shotAsked(p: Player, inp: SimInput): { style: 'power' | 'finesse' | 'chip'; curl: number } {
    if (inp.shotStyle === 'finesse' || inp.shotStyle === 'chip') return { style: inp.shotStyle, curl: inp.curl ?? 0 };
    return p.shotHeld;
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
   * (turning towards the kick, speed towards what the stick asks for), plus the kick spot. Loose: where its own motion takes it.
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
        if (s < p.targetSpeed) s = Math.min(p.targetSpeed, s + this.bodyOf(p).accel * dt);
        else if (s > p.targetSpeed) s = Math.max(p.targetSpeed, s - c.decel * dt);
        x = clamp(x + Math.cos(h) * s * dt, -limX, limX);
        y = clamp(y + Math.sin(h) * s * dt, -limY, limY);
      }
      this.spotOffset(p);
      k.spotX = x + this.ox;
      k.spotY = y + this.oy;
    } else {
      const path = pathOf(b);
      path.upTo(n);
      k.spotX = path.x[n] as number;
      k.spotY = path.y[n] as number;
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

  /** The ball leaves the foot: speed, lift and spin (src/sim/strike.ts) from the kind and the power fixed at release, along the fixed direction. */
  private launch(index: number, p: Player, ev: SimEvents): void {
    const b = this.ball;
    const k = SIM.kick;
    const pk = p.kick;
    const pw = pk.power;
    const hit = strike(pk.kind, pw, this.bodyOf(p).shotMax, pk.style, pk.curlSign);
    let horizontal = hit.h;
    let vertical = hit.vz;
    let back = hit.back;
    let side = hit.side;
    if (pk.throw) {
      // a throw: from head height, a little upwards, at a speed from the power (the button used does not matter)
      horizontal = lerp(k.throwMin, k.throwMax, pw);
      vertical = k.throwUp;
      back = side = 0;
      b.z = k.throwReleaseZ;
    }
    if (pk.kind === 'shoot' && !pk.throw && !Number.isNaN(pk.aimVz)) {
      vertical = pk.aimVz;
      side = pk.curl;
    }
    b.vx = pk.dirX * horizontal;
    b.vy = pk.dirY * horizontal;
    b.vz = vertical;
    // backspin turns the ball about the line to his right, sidespin about the upright
    b.wx = back * pk.dirY;
    b.wy = -back * pk.dirX;
    b.wz = side;
    b.owner = -1;
    b.lastTouch = b.lastContact = index;
    this.leaving[index] = true;
    p.lockout = SIM.possession.kickLockout;
    // a keeper's own kick or throw is not caught again by his own hands on its way out
    if (p.keeper.side !== 0) p.keeper.handLock = Math.max(p.keeper.handLock, SIM.keeper.kickHandLock);
    pk.active = false;
    const r = this.lastKick;
    r.step = this.steps;
    r.player = index;
    r.kind = pk.throw ? 'throw' : pk.kind;
    r.part = 'foot';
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
        const v0 = rollLaunchSpeed(0, c.heavyRunOn);
        b.vx = Math.cos(o.heading) * v0;
        b.vy = Math.sin(o.heading) * v0;
        b.vz = 0;
        setRolling(b);
        b.owner = -1;
        b.lastTouch = b.lastContact = this.players.indexOf(o);
        this.leaving[b.lastTouch] = true;
        o.lockout = Math.max(o.lockout, c.heavyLockout);
        o.kick.active = false;
        ev.touches++;
      } else if (b.protect <= 0 && !o.keeper.holding && !this.restartLock) {
        // (a keeper with the ball in his hands cannot be tackled or bumped)
        // Ways 2 and 3: a tackle, or somebody walking into the ball from the front while the owner stands still.
        for (let j = 0; j < this.players.length; j++) {
          if (j === b.owner) continue;
          const t = this.players[j] as Player;
          if (!t.active || t.team === o.team || t.slide.active || t.knocked > 0) continue; // teammates never tackle or bump each other, and nobody on the ground does
          const inp = inputs[j] ?? NO_INPUT;
          const distBall = Math.hypot(b.x - t.x, b.y - t.y);
          const fromOwner = wrapPi(Math.atan2(t.y - o.y, t.x - o.x) - o.heading);
          if (inp.shoot && t.tackleLock <= 0 && (t.keeper.side === 0 || t.keeper.mode === 'ready') && distBall <= tackleReachOf(this.bodyOf(t), this.bodyOf(o)) && Math.abs(fromOwner) <= c.tackleArc) {
            this.pushChallenge('stand', j, b.owner, true, true, distBall);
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
    if (b.owner >= 0) {
      const o = this.players[b.owner] as Player;
      if (o.air.active) this.endAir(o); // he has it at his feet now
      this.carry(o, dt);
    }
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
    const body = this.bodyOf(o);
    if (o.speed < body.heavySpeed * this.carryTopOf(body)) return false;
    const now = o.stickHist[(o.stickHistIndex + HIST_STEPS - 1) % HIST_STEPS] as number;
    if (Number.isNaN(now)) return false;
    for (const h of o.stickHist) {
      if (!Number.isNaN(h) && Math.abs(wrapPi(now - h)) > body.heavyAngle) return true;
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
    b.protect = c.regainCooldown;
    ev.touches++;
  }

  /** Make `index` the owner and start the carry from where the ball is now, so nothing jumps. */
  private take(index: number): void {
    const b = this.ball;
    const p = this.players[index] as Player;
    b.owner = index;
    b.lastTouch = b.lastContact = index;
    this.leaving.length = 0;
    b.wz = 0;
    b.carryAngle = Math.atan2(b.y - p.y, b.x - p.x);
    // the touch rhythm is already running on his gait clock: start the carry so the ball is where it is now
    b.carryDist = Math.min(Math.hypot(b.x - p.x, b.y - p.y), SIM.possession.gainReach * 1.5) - this.touchSwing(p);
    b.vz = 0;
    b.z = SIM.ball.radius;
    // a keeper who takes the ball inside his own area takes it in his hands
    const kp = p.keeper;
    kp.holding = kp.side !== 0 && this.inArea(kp.side, p.x, p.y) && this.inArea(kp.side, b.x, b.y);
  }

  /** Way 1 to get a ball: it is loose, close, low and slow enough relative to the player. */
  private tryGain(ev: SimEvents): void {
    const b = this.ball;
    const c = SIM.possession;
    let best = -1;
    let bestD = Infinity;
    const lock = this.restartLock;
    this.players.forEach((p, i) => {
      if (!p.active || p.lockout > 0 || b.z > c.gainMaxHeight || p.slide.active || p.knocked > 0) return;
      if (lock && i !== lock.taker) return; // a restart waiting to be taken: only the taker gets the ball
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
      if (rel >= c.gainMaxRelSpeed) return; // too fast to control: it goes past him, unless it hits his body (`ballMeetsBodies`)
      if (dist < bestD) {
        bestD = dist;
        best = i;
      }
    });
    if (best >= 0) {
      // a ball that changes teams (an interception, a loose ball won from the other side) is protected like a tackled one: no
      // tackle or bump takes it straight back, so possession cannot ping-pong in a close duel
      const lastTeam = b.lastTouch >= 0 ? (this.players[b.lastTouch] as Player).team : -1;
      this.take(best);
      if (lastTeam >= 0 && lastTeam !== (this.players[best] as Player).team) b.protect = Math.max(b.protect, c.regainCooldown);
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
    const body = this.bodyOf(o);
    const share = clamp((o.speed - body.jog) / (this.carryTopOf(body) - body.jog), 0, 1);
    const swing = lerp(c.rhythmSwing, c.rhythmSwingSprint, share) * clamp(o.speed / pl.closeSpeed, 0, 1) * body.carry;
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
    const body = this.bodyOf(o);
    const sprintShare = clamp((s - body.jog) / (this.carryTopOf(body) - body.jog), 0, 1);
    let gap: number;
    if (s <= pl.closeSpeed) gap = c.gapWalk;
    else if (s <= body.jog) gap = lerp(c.gapWalk, c.gapJog, (s - pl.closeSpeed) / (body.jog - pl.closeSpeed));
    else gap = lerp(c.gapJog, c.gapSprint, sprintShare);
    gap *= heightScale(o) * body.carry;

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
    if (o.keeper.holding) b.wx = b.wy = b.wz = 0;
    else setRolling(b);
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
      this.ballSubstep(dt / sub, i / sub, (i + 1) / sub, ev);
    }
  }

  /** One sub-step of the free ball: from the share `from` of the step to the share `to`. */
  private ballSubstep(dt: number, from: number, to: number, ev: SimEvents): void {
    const b = this.ball;
    const cfg = SIM.ball;
    const r = cfg.radius;
    const prevX = b.x;
    const prevY = b.y;
    const prevZ = b.z;

    stepMotion(b, dt, b.inNet !== 0);
    if (b.inNet === 0 && !this.restartLock) {
      this.airTouch(from, to, ev);
      this.ballMeetsBodies(prevX, prevY, prevZ, from, to);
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
   * The ball against everybody's body (src/sim/contact.ts), over the way it has just gone in this sub-step and the way each player went
   * meanwhile. It bounces off whoever it meets first: a touch for the laws (`lastContact`: throw-ins, corners, offside), not control. Left
   * out: whoever has just sent the ball off, until it is clear of him; a slide whose feet have not reached anything yet (`resolveSlides`
   * judges those); and a keeper whose hands can take it (`keeperHands`). A restart waiting to be taken is not disturbed.
   */
  private ballMeetsBodies(x0: number, y0: number, z0: number, from: number, to: number): void {
    const b = this.ball;
    let who = -1;
    let first: BodyHit | null = null;
    let atX = 0;
    let atY = 0;
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i] as Player;
      if (!p.active) continue;
      const far = Math.max(Math.abs(b.x - p.x), Math.abs(b.y - p.y));
      if (this.leaving[i]) {
        if (Math.hypot(b.x - p.x, b.y - p.y) <= SIM.body.leaveDistance) continue;
        this.leaving[i] = false;
      }
      if (far > 1.5) continue;
      const k = p.keeper;
      if (p.slide.active && !p.slide.resolved && p.slide.speed >= SIM.slide.minContactSpeed) continue;
      // a man about to meet the ball on purpose is not a wall for it (`airTouch` decides his touch); after it, or when he missed, he is
      if (p.air.active && p.air.outcome === 'open') continue;
      if (k.side !== 0 && (k.mode === 'diving' || (k.mode === 'ready' && k.handLock <= 0 && this.inArea(k.side, b.x, b.y) && this.inArea(k.side, p.x, p.y)))) continue;
      const wx = this.wasX[i] as number;
      const wy = this.wasY[i] as number;
      const px0 = lerp(wx, p.x, from);
      const py0 = lerp(wy, p.y, from);
      const px1 = lerp(wx, p.x, to);
      const py1 = lerp(wy, p.y, to);
      const hit = sweepBody(this.bodyShape(p), x0 - px0, y0 - py0, z0, b.x - px1, b.y - py1, b.z);
      if (!hit || (first && first.at <= hit.at)) continue;
      first = hit;
      who = i;
      atX = lerp(px0, px1, hit.at);
      atY = lerp(py0, py1, hit.at);
    }
    if (!first) return;
    const p = this.players[who] as Player;
    const bvx = (p.x - (this.wasX[who] as number)) / SIM.dt;
    const bvy = (p.y - (this.wasY[who] as number)) / SIM.dt;
    const speed = Math.hypot(b.vx - bvx, b.vy - bvy, b.vz);
    b.x = atX + first.x;
    b.y = atY + first.y;
    b.z = Math.max(SIM.ball.radius, first.z);
    bounceOffBody(b, first, bvx, bvy);
    b.lastContact = who;
    if (speed >= SIM.possession.gainMaxRelSpeed) p.lockout = Math.max(p.lockout, SIM.possession.deflectLockout);
    const r = this.lastBodyHit;
    r.step = this.steps;
    r.player = who;
    r.part = first.part;
    r.x = b.x;
    r.y = b.y;
    r.z = b.z;
    r.speed = speed;
    this.bodyHits++;
  }

  /** Where his body is now: upright on his feet, or on the ground along the way he slid, fell or dived. */
  private bodyShape(p: Player): Capsule[] {
    if (p.slide.active) return lyingBody(p.height, p.slide.dirX, p.slide.dirY);
    if (p.knocked > 0) return lyingBody(p.height, Math.cos(p.heading), Math.sin(p.heading));
    const k = p.keeper;
    if (k.side !== 0 && k.mode === 'down') {
      const dx = k.fromX - k.toX;
      const dy = k.fromY - k.toY;
      const d = Math.hypot(dx, dy);
      if (d > 0.3) return lyingBody(p.height, dx / d, dy / d);
    }
    return standingBody(p.height, p.heading, p.air.active ? p.air.lift : 0);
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
      if (this.restartLock && i !== this.restartLock.taker) continue; // a restart waiting to be taken: only the taker's hands are on the ball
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

    // a restart's taker picks up the ball waiting for him wherever it lies in his reach (it is not a shot: it cannot be parried away)
    const pickedUp = this.restartLock !== null && this.restartLock.taker === index && speed < 0.5;
    if (pickedUp || (speed <= holdSpeed && stretch <= (diving ? K.diveCatchStretch : K.catchStretch))) {
      b.vx = b.vy = b.vz = 0;
      this.take(index);
      b.protect = SIM.possession.protectTime;
      k.holding = true;
      rec.kind = 'catch';
      this.saves.catch++;
      return;
    }
    b.lastTouch = b.lastContact = index;
    b.wx = b.wy = b.wz = 0; // his hands take the spin off it
    this.leaving[index] = true;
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
    b.wx = b.wy = b.wz = 0;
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
    b.wx = b.wy = b.wz = 0;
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
      this.clearDown(p);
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
        // Posts and crossbar. Law 1: the goal is 7.32 m between the INSIDES of the posts and 2.44 m from the ground to the LOWER edge of the
        // bar, so the post's axis is a post radius outside `width / 2` and the bar's axis a radius above `height`.
        const axisY = halfW + g.post;
        const axisZ = g.height + g.post;
        this.collideSegment(gx, -axisY, 0, gx, -axisY, axisZ, g.post);
        this.collideSegment(gx, axisY, 0, gx, axisY, axisZ, g.post);
        this.collideSegment(gx, -axisY, axisZ, gx, axisY, axisZ, g.post);
        // Law 10: the whole of the ball over the whole of the goal line, between the posts and under the bar, scores: its middle a ball's
        // radius past the line's outer edge (`gx`, as for a ball out of play). A ball a keeper turns away on the line, with part of it still
        // over the line's edge, is in play: a save.
        const goalX = gx + side * r;
        const crossed = side === 1 ? prevX < goalX && b.x >= goalX : prevX > goalX && b.x <= goalX;
        if (crossed && Math.abs(b.y) < halfW && b.z < g.height) {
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
        stand: p.stand.active ? { ...p.stand } : null,
        slide: p.slide.active ? { ...p.slide, phase: this.slidePhase(p) } : null,
        knocked: p.knocked,
        keeper: p.keeper.side === 0 ? null : { side: p.keeper.side, mode: p.keeper.mode, holding: p.keeper.holding, cz: p.keeper.cz, diving: p.keeper.mode === 'diving', down: p.keeper.mode === 'down' },
      })),
      ball: { ...this.ball },
      lastKick: { ...this.lastKick },
      lastSave: { ...this.lastSave },
    };
  }
}
