/**
 * How a goalkeeper moves: the set stance, side steps with the hands up, saves on his feet, dives, landing and getting up, holding the ball
 * and sending it out. Plain TypeScript: no three.js, no browser, no clock, no randomness, nothing allocated per step.
 *
 * `KeeperLocomotion` is the ordinary movement solver (src/motion/locomotion.ts) with a goalkeeper on top. The solver runs exactly as it does
 * for everybody else and never sees what is drawn over it: its own pose is put back before each of its steps. So an outfield player is
 * untouched, and a keeper who is far from the play or who runs is the solver's own figure.
 *
 * The body is described by a small set of numbers (where the hips are, which way the trunk tips, where the hands, the feet and the held
 * ball are), each of which moves towards a target so as to arrive on a given step (`go`). Every phase only sets targets and times, so nothing can
 * pop between two phases, whatever the simulation does. Arms and legs are then solved to their hands and feet (two-bone inverse
 * kinematics). The order of a step: the solver; what he is doing now (targets); the trunk; legs and arms; the ground and the posts; a last
 * bound on every joint's turn, which the guard checks is hardly ever needed.
 *
 *  - The hands really go to the ball: where and when they meet it comes from the view (src/render/keeper-view.ts) and is refined every step.
 *    The trunk tips just far enough for the arms to reach it.
 *  - His path is the simulation's: the hips stay within arm's reach of the middle the simulation gives, and end on it.
 *  - A planted foot stays where it is until it steps; the last foot pushes a dive off until the leg is straight.
 */
import { DEG, quatAngleBetween, quatConjugate, quatCopy, quatFromAxisAngle, quatFromBasis, quatFromYawPitchRoll, quatMul, quatNormalize, rotateVec } from '../math';
import { forwardKinematics } from '../fk';
import { makeIkResult, solveTwoBone } from '../ik';
import { Locomotion } from '../locomotion';
import { slerpQuat } from '../action';
import { J, makePose, type Pose, type Skeleton } from '../skeleton';
import { KEEPER, OUT, SAVE, makeKeeperView, type KeeperView } from './view';

export * from './view';

/** Tuning. Lengths are for a man of 1.80 m and scale with his height. */
export const KEEP = {
  /** He leaves the solver's run for the keeper's side steps below this speed, and goes back to it above this one (m/s). */
  shuffleBelow: 2.1,
  shuffleAbove: 2.8,
  /** Steps for the keeper's body to take over from the solver's, and back. */
  takeOver: 12,
  /** A ball that arrives within this many steps is being saved. */
  reactSteps: 30,
  /** Steps at the end of his time on the ground in which he gets up. */
  riseSteps: 54,
  /** The most a joint may turn in a step (the guard's bar is 25 degrees). */
  maxTurn: 23 * DEG,
  /** From the wrist to the middle of the palm, and the palm's distance from the ball's middle when it holds it (m). */
  palm: 0.075,
  grip: 0.125,
  /** The most the simulation's middle moves in a step by running (m; a sprint is 0.15); more than that is a jump the hips do not make. */
  jump: 0.25,
  /** The hips are never further than this from the simulation's middle (m). */
  leash: 0.95,
  /** The ball put down from his hands to his feet: steps for it in all with time to spare, the share of them his hands carry it down, and how high (m) they let it go. */
  putSteps: 26,
  putCarry: 0.55,
  putLet: 0.42,
} as const;

// (short names for the maths: the goalkeeper's code has a size budget, tools/check-budgets.mjs)
const { hypot, sin, cos, abs, sqrt, atan2, sign, acos } = Math;
const big = Math.max, small = Math.min;
const F64 = Float64Array, PI = Math.PI;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => ((x) => x * x * (3 - 2 * x))(clamp(t, 0, 1));
const wrapPi = (a: number) => a - 2 * PI * Math.round(a / (2 * PI));

/** The body's numbers. Hips: x, y from the simulation's middle and height; the way the trunk tips (a turn, rad, along x and y). */
const HX = 0, HY = 1, HZ = 2, TX = 3, TY = 4;
/** Lean forward of the hips, bend, side bend and twist of the back, the roll about his own long axis, the way he faces. */
const LEAN = 5, BEND = 6, SIDE = 7, TWIST = 8, SPIN = 9, FACE = 10;
/** Palms (chest frame), the held ball (chest frame), feet in the air (hip frame): three numbers each. */
const PALM = 11, BALL = 17, FOOT = 20;
/** Head turn and nod; how much each hand is turned to the ball; how much each ankle is free. */
const LOOK = 26, NOD = 27, HAND = 28, FREE = 30;
const COUNT = 32;

/** Feet: standing, stepping, in the air, or the solver's. */
const STAND = 0, STEP = 1, AIR = 2, SOLVER = 3;
const HIPS = [J.hipL, J.hipR] as const;
const KNEES = [J.kneeL, J.kneeR] as const;
const ANKLES = [J.ankleL, J.ankleR] as const;
const SHOULDERS = [J.shoulderL, J.shoulderR] as const;
const ELBOWS = [J.elbowL, J.elbowR] as const;
const WRISTS = [J.wristL, J.wristR] as const;

/** How thick he is round each joint (m at 1.80 m), by joint: for the ground and the posts. */
export const FLESH: readonly number[] = [0.105, 0.11, 0.12, 0.06, 0.1, 0.085, 0.055, 0.045, 0.028, 0.06, 0.045, 0.035, 0.085, 0.055, 0.045, 0.028, 0.06, 0.045, 0.035];
/** The goal's frame (Law 1): half its width between the posts, its height, and the posts' radius (m). */
const POST_Y = 3.66 + 0.06, POST_TOP = 2.56, POST_R = 0.06;

export class KeeperLocomotion extends Locomotion {
  readonly view: KeeperView = makeKeeperView();
  /** Times a joint had to be held back by the last bound, and joint turns in all: for the guard. */
  bounded = 0;
  /** Steps on which the simulation's middle jumped (`KEEP.jump`) or the hips had to be held to it (`KEEP.leash`): for the guard. */
  heldToMiddle = 0;
  /** What the sheets and the tests call the thing he is doing. */
  doing = '';
  private readonly s = new F64(COUNT);
  private readonly v = new F64(COUNT);
  /** Feet: how each stands, its world place and yaw, the step's start, and where it is in the step. */
  private readonly foot = [SOLVER, SOLVER];
  private readonly at = new F64(8);
  private readonly from = new F64(8);
  private readonly stepT = new F64(2);
  private readonly stepN = Float64Array.of(1, 1);
  private readonly home = new F64(4);
  private readonly footBlend = new F64(2);
  /** How far each standing foot has rolled up on to its toes (rad); each ankle's turn as it left the ground. */
  private readonly roll = new F64(2);
  /** A standing foot his ankle cannot keep flat: it comes off the grass and steps. */
  private readonly strained = new Uint8Array(2);
  private readonly raise = new F64(2);
  private readonly offGround = new F64(8);
  /** Weights of the keeper's legs and hips, and of his trunk and arms, over the solver's. */
  private legs = 0;
  private upper = 0;
  private begun = false;
  private asleep = false;
  private handing = false;
  private low = 0;
  /** Steps since his hands met the ball (large: long ago), and what came of it. */
  private since = 999;
  private what: number = SAVE.none;
  private gripIn = 0;
  private readonly wasBall = new F64(3);
  /** The ball put down to his feet: steps since it began (-1: none), how far down its way it is (0..1), where it left his hands and where it is drawn now (world). */
  private put = -1;
  private putU = 0;
  private putHurry = false;
  private putLet = false;
  private readonly putFrom = new F64(3);
  private readonly putAt = new F64(3);
  /** `wasBall` is where the ball was on the step before this one (not from longer ago, or never seen). */
  private ballSeen = false;
  private hasBall = false;
  private clear = 0;
  private oneHand = -1;
  /** A punch under way: the hands are fists, side by side (until he is back in his stance or goes down). */
  private punching = false;
  /** Steps until the ball was to be met, as last seen in this dive. */
  private metIn = 99;
  private diveX = 0;
  private diveY = 1;
  private wasMode: number = KEEPER.ready;
  private midX = 0;
  private midY = 0;
  private velX = 0;
  private velY = 0;
  private readonly size: number;
  private readonly sole: number;
  private readonly toe: number;
  private readonly thighLen: number;
  private readonly shin: number;
  private readonly arm: number;
  private readonly fore: number;
  private readonly own: Pose;
  private readonly ownPos: Float64Array;
  private readonly ownRot: Float64Array;
  private readonly ownFlags = new Uint8Array(4);
  private readonly last: Pose;
  private readonly lastRot: Float64Array;
  private readonly q = new F64(24);
  private readonly p3 = new F64(12);
  private readonly limb = makeIkResult();
  private readonly none = Float64Array.of(0, 0, 0, 1);

  constructor(skel: Skeleton) {
    super(skel);
    const o = skel.offset;
    this.size = skel.height / 1.8;
    this.sole = abs(o[J.toeL * 3 + 2]!);
    this.toe = o[J.toeL * 3]!;
    this.thighLen = abs(o[J.kneeL * 3 + 2]!);
    this.shin = abs(o[J.ankleL * 3 + 2]!);
    this.arm = abs(o[J.elbowL * 3 + 2]!);
    this.fore = abs(o[J.wristL * 3 + 2]!);
    this.own = makePose(skel.count);
    this.last = makePose(skel.count);
    this.lastRot = new F64(skel.count * 4);
    this.ownPos = new F64(skel.count * 3);
    this.ownRot = new F64(skel.count * 4);
  }

  /** How much of his legs and hips is the keeper's own (0: the solver's figure, as any player's). */
  get keeperLegs(): number {
    return this.legs;
  }

  /** The same of his trunk, arms and head. */
  get keeperUpper(): number {
    return this.upper;
  }

  /** Where the held ball is drawn (world): between his hands. False when he does not hold it. */
  heldBall(out: Float64Array): boolean {
    if (!this.hasBall) return false;
    this.chestToWorld(BALL, out, 0);
    return true;
  }

  override reset(x: number, y: number, heading: number): void {
    super.reset(x, y, heading);
    if (this.own === undefined) return;
    this.keepOwn();
    this.begun = true;
    this.asleep = false;
    this.legs = this.upper = 0;
    this.foot[0] = this.foot[1] = SOLVER;
    this.footBlend.fill(0);
    this.roll.fill(0);
    this.since = 999;
    this.hasBall = false;
    this.ballSeen = false;
    this.put = -1;
    this.clear = 0;
    this.wasMode = KEEPER.ready;
    this.midX = x;
    this.midY = y;
    this.velX = this.velY = 0;
    this.v.fill(0);
    this.doing = '';
    this.remember();
  }

  override step(x: number, y: number, heading: number, speed: number): void {
    if (!this.begun) return this.reset(x, y, heading);
    const w = this.view;
    const up = w.mode === KEEPER.ready;
    if (!up) this.asleep = true;
    else if (this.asleep) {
      // on his feet again as far as the simulation is concerned: the solver stands him there, under what is drawn
      this.asleep = false;
      super.reset(x, y, heading);
      this.keepOwn();
    } else {
      this.putOwn();
      super.step(x, y, heading, speed);
      this.keepOwn();
    }
    // (the simulation's middle can jump in a step, faster than anyone runs: bodies pushed apart in a crowd, which a dive's own path then
    // undoes. The hips drawn where they were stay there and catch up as they always do: they do not jump with it, and back)
    let mx = x - this.midX, my = y - this.midY;
    const jump = hypot(mx, my);
    if (jump > KEEP.jump) {
      this.heldToMiddle++;
      const k = 1 - KEEP.jump / jump;
      this.s[HX]! -= mx * k;
      this.s[HY]! -= my * k;
      mx -= mx * k;
      my -= my * k;
    }
    this.velX += (mx - this.velX) * 0.35;
    this.velY += (my - this.velY) * 0.35;
    this.midX = x;
    this.midY = y;

    // ---- whose body is it?
    const saving = up && w.contact <= KEEP.reactSteps;
    const low = this.s[HZ]! < 0.62 * this.size && this.legs > 0.5 && speed < KEEP.shuffleAbove + 1;
    // (after a save at a run his legs run on: the solver's stride, not side steps that cannot keep up with it)
    const running = speed > KEEP.shuffleAbove + 1;
    // (the ball put down at his feet: the simulation has it there at once; he crouches and his hands take it down, until his foot has to go to it)
    if (this.put < 0 && this.hasBall && w.atFeet && up) this.put = this.putU = 0;
    const putLegs = this.put >= 0 && !this.putLet && this.kickMode < 2 && speed < KEEP.shuffleAbove;
    const legsOwn = !up || putLegs || (!w.footKick && w.out !== OUT.punt && this.kickMode === 0 && (low || (saving && w.contact < (w.pace > 5 ? 24 : 16)) || (this.since < 14 && !running) || ((w.alert > 0.02 || w.holding) && speed < (this.legs > 0 ? KEEP.shuffleAbove : KEEP.shuffleBelow))));
    const upperOwn = !up || w.holding || saving || this.since < 24 || this.put >= 0 || (legsOwn && !w.footKick);
    if (this.kickMode !== 0 && !w.holding && !saving) this.since = big(this.since, 24);
    if (!legsOwn && !upperOwn && this.legs === 0 && this.upper === 0 && this.clear === 0 && this.foot[0] === SOLVER && this.foot[1] === SOLVER) {
      this.doing = '';
      this.hasBall = false;
      this.putOwn();
      // the last of the way back to the solver's pose, no faster than any joint may turn
      if (this.handing) {
        const was = this.bounded;
        this.bound();
        this.handing = this.bounded !== was;
        this.bounded = was;
      }
      this.remember();
      this.wasMode = w.mode;
      this.seeBall();
      return;
    }
    forwardKinematics(this.skel, this.last, this.fk); // (from here on: where he was drawn)
    if (this.legs === 0 && this.upper === 0) this.take(x, y, heading);
    this.handing = true;
    // (he throws himself at a ball that is almost there)
    const rate = !up ? 1 / 4 : saving ? 1 / clamp(w.contact - 2, 4, KEEP.takeOver) : 1 / KEEP.takeOver;
    // (a kick from his own legs: the solver's foot is the one that meets the ball, by the step it does)
    this.legs = clamp(this.legs + (legsOwn ? rate : -big(rate, this.legs / big(1, this.strikeIn() - 1))), 0, 1);
    this.upper = clamp(this.upper + (upperOwn ? (saving && w.contact < 8 ? 0.34 : rate * 1.4) : -rate), 0, 1);
    for (let f = 0; f < 2; f++) {
      if (legsOwn && this.foot[f] === SOLVER) this.standFrom(f);
      else if (!legsOwn && this.foot[f] !== SOLVER && (this.ownFlags[f] === 0 || this.foot[f] !== STAND || this.legs < 0.4)) this.giveBack(f);
    }

    // ---- his hands met the ball on this step
    this.since++;
    if (w.save !== SAVE.none) {
      this.since = 0;
      this.what = w.save;
    }
    if (w.mode === KEEPER.diving && this.wasMode !== KEEPER.diving) this.startDive(x, y);
    this.poles(0, 0, 1 / 10);
    const speedNow = hypot(this.velX, this.velY) * 60;

    // ---- what he is doing: targets
    if (w.mode === KEEPER.diving) this.dive();
    else if (w.mode === KEEPER.down) this.ground(x, y);
    else if (this.put >= 0) this.putDown(x, y);
    else if (saving && !w.holding) this.saveStanding(speedNow);
    else if (this.since < 12 && !w.holding) this.followThrough();
    else if (w.rival < 5 && w.alert > 0.5) this.spread();
    else this.stance(w.holding ? 0.15 : w.alert);
    if (up) this.face(x, y, heading, speed);
    if (up && !legsOwn) {
      // handing back to the solver's run: the hips go to where its figure has them, before its legs do
      const o = this.own.rootPos;
      this.go(HX, o[0]! - x, 6, 0.08);
      this.go(HY, o[1]! - y, 6, 0.08);
      this.go(HZ, o[2]!, 4, 0.12);
      // (and lean as it does: a running stride behind a hip still bent forward would open the hip past what it can)
      this.go(LEAN, 0, 4, 0.12);
      this.go(TX, 0, 4, 0.12);
      this.go(TY, 0, 4, 0.12);
      this.go(FACE, this.s[FACE]! + wrapPi(heading - this.s[FACE]!), 4, 18 * DEG);
    }
    if (w.save !== SAVE.none) this.reach(w.saveX - x, w.saveY - y, w.saveZ, 1, this.oneHand);
    this.carryBall();
    this.seeBall();
    this.wasMode = w.mode;

    // ---- the body
    if (w.mode !== KEEPER.diving) this.stepFeet(x, y, speedNow);
    const off = hypot(this.s[HX]!, this.s[HY]!);
    if (off > KEEP.leash) {
      this.heldToMiddle++;
      this.s[HX]! *= KEEP.leash / off;
      this.s[HY]! *= KEEP.leash / off;
    }
    this.build(x, y);
    // the hips move at most 0.235 m a step (about 14 m/s: a shot from a pace away flung them 0.26 m, Round 8; on his feet only: a dive and the ground have their own pace)
    const r = this.pose.rootPos, l = this.last.rootPos, d = hypot(r[0]! - l[0]!, r[1]! - l[1]!, r[2]! - l[2]!) / 0.235;
    if (d > 1 && up) for (let c = 0; c < 3; c++) r[c] = l[c]! + (r[c]! - l[c]!) / d;
    this.bound();
    // (a foot is the solver's planted one only while the leg drawn is the solver's, joint for joint)
    if (this.contact[0] || this.contact[1]) {
      const b = this.pose, o = this.own, h = o.rootPos;
      let same = hypot(r[0]! - h[0]!, r[1]! - h[1]!, r[2]! - h[2]!) < 1e-6 && quatAngleBetween(b.rootRot, 0, o.rootRot, 0) < 1e-6;
      for (let f = 0; f < 2; f++) {
        if (this.foot[f] !== SOLVER) continue;
        for (let j = HIPS[f]!; j <= HIPS[f]! + 3 && same; j++) same = quatAngleBetween(b.local, j * 4, o.local, j * 4) < 1e-6;
        if (!same) this.contact[f] = 0;
      }
    }
    this.remember();
  }

  /** Where the ball is now, should his hands take it from there on the next step. */
  private seeBall(): void {
    const w = this.view;
    this.wasBall[0] = w.ballX;
    this.wasBall[1] = w.ballY;
    this.wasBall[2] = w.ballZ;
    this.ballSeen = true;
  }

  /** Steps until the solver's foot meets the ball in a kick of his own (Infinity: none under way). */
  private strikeIn(): number {
    return this.kickMode === 2 && this.kickContactStep >= 0 ? this.kickContactStep - this.kickStep : Infinity;
  }

  // ------------------------------------------------------------------ the numbers

  /** Moves number `i` towards `to` so that it gets there in `n` steps, at rest, speeding up and slowing down evenly; at most `cap` a step. */
  private go(i: number, to: number, n: number, cap = Infinity): void {
    const d = to - this.s[i]!;
    let v = this.v[i]!;
    if (n <= 1) v = d;
    else {
      const m = n + 0.6;
      v += (6 * d) / (m * m) - (4 * v) / m;
    }
    v = clamp(v, -cap, cap);
    this.v[i] = v;
    this.s[i] = this.s[i]! + v;
  }

  private go3(i: number, x: number, y: number, z: number, n: number, cap = Infinity): void {
    this.go(i, x, n, cap);
    this.go(i + 1, y, n, cap);
    this.go(i + 2, z, n, cap);
  }

  /** How far each elbow points ahead of him instead of out and back (an arm he lies on or falls on). */
  private poles(left: number, right: number, rate: number): void {
    const p = this.pole;
    p[0] = clamp(left, p[0]! - rate, p[0]! + rate);
    p[1] = clamp(right, p[1]! - rate, p[1]! + rate);
  }
  private readonly pole = new F64(2);

  /** The trunk: lean of the hips, bend, side bend and twist of the back. */
  private trunk(lean: number, bend: number, side: number, twist: number, n: number): void {
    this.go(LEAN, lean, n, 0.12);
    this.go(BEND, bend, n, 0.12);
    this.go(SIDE, side, n, 0.1);
    this.go(TWIST, twist, n, 0.1);
  }

  /** The keeper's numbers start from the body as it is drawn now. */
  private take(x: number, y: number, heading: number): void {
    const s = this.s;
    this.v.fill(0);
    const pose = this.last;
    s[HX] = pose.rootPos[0]! - x;
    s[HY] = pose.rootPos[1]! - y;
    s[HZ] = pose.rootPos[2]!;
    for (let i = TX; i <= SPIN; i++) s[i] = 0;
    s[FACE] = heading;
    s[LOOK] = s[NOD] = s[HAND] = s[HAND + 1] = s[FREE] = s[FREE + 1] = 0;
    for (let f = 0; f < 2; f++) {
      rotateVec(this.p3, 0, this.fk.rot, WRISTS[f]! * 4, 0, 0, -KEEP.palm * this.size);
      for (let c = 0; c < 3; c++) this.p3[c] = this.p3[c]! + this.fk.pos[WRISTS[f]! * 3 + c]!;
      this.worldToChest(this.p3[0]!, this.p3[1]!, this.p3[2]!, PALM + f * 3);
    }
  }

  // ------------------------------------------------------------------ what he is doing

  private side(dx: number, dy: number): number {
    // how far a direction on the ground points to his left
    return -sin(this.s[FACE]!) * dx + cos(this.s[FACE]!) * dy;
  }

  /** How far the dive's way points to his left. */
  private diveSide(): number {
    return this.side(this.diveX, this.diveY);
  }

  private ahead(dx: number, dy: number): number {
    return cos(this.s[FACE]!) * dx + sin(this.s[FACE]!) * dy;
  }

  /** Where the feet want to be: `half` apart from the middle, moved by (dx, dy) on the side a save goes. */
  private feetAt(half: number, dx = 0, dy = 0): void {
    const c = cos(this.s[FACE]!);
    const s = sin(this.s[FACE]!);
    const left = this.side(dx, dy);
    for (let f = 0; f < 2; f++) {
      const sg = f === 0 ? 1 : -1;
      const near = left * sg > 0 ? 1 : 0.12;
      this.home[f * 2] = -s * sg * half * this.size + dx * near;
      this.home[f * 2 + 1] = c * sg * half * this.size + dy * near;
    }
  }

  private upright(n: number, cap = 0.09): void {
    this.go(HX, 0, n, cap);
    this.go(HY, 0, n, cap);
    this.go(TX, 0, n, 0.12);
    this.go(TY, 0, n, 0.12);
    this.go(SPIN, 0, n, 0.1);
  }

  /** On his toes and ready: `c` 0 is standing easy, 1 the full set stance, knees bent, trunk forward, hands open in front of him. */
  private stance(c: number): void {
    const k = this.size;
    this.doing = c > 0.5 ? 'set' : '';
    this.punching = false;
    const n = 14;
    this.upright(n);
    // (up quickly when he has to run)
    // Shift the base one boot at a time, settling before the save.
    const rock = c * (this.view.contact > 16 ? sin(this.since * 0.105) : 0);
    this.go(HZ, lerp(0.935, 0.775 + 0.026 * rock * rock, c) * k, n, hypot(this.velX, this.velY) > 0.04 ? 0.07 : 0.035);
    this.trunk(lerp(1, 20, c) * DEG, lerp(2, 18, c) * DEG, 0, 0, n);
    this.feetAt(lerp(0.13, 0.235, c));
    for (let f = 0; f < 2; f++) {
      const i = f * 2;
      this.home[i] = this.home[i]! - sin(this.s[FACE]!) * rock * 0.055 * k;
      this.home[i+1] = this.home[i+1]! + cos(this.s[FACE]!) * rock * 0.055 * k;
    }
    for (let f = 0; f < 2; f++) {
      const sg = f === 0 ? 1 : -1;
      this.go3(PALM + f * 3, lerp(0.12, 0.43, c) * k, sg * lerp(0.28, 0.31, c) * k, lerp(-0.48, -0.1, c) * k, n, 0.07);
      this.go(HAND + f, c * 0.8, n);
    }
    this.lookAtBall(10);
  }

  /** One against one: low and as wide as he can make himself, then down at the man's feet behind a wall of arms and shins. */
  private spread(): void {
    const k = this.size;
    const w = this.view;
    const close = smooth((3.1 - w.rival) / 1.6);
    this.doing = close > 0.5 ? 'block' : 'spread';
    this.punching = false;
    const n = 12;
    const dx = w.ballX - this.midX;
    const dy = w.ballY - this.midY;
    const d = hypot(dx, dy) || 1;
    if (d < 1.35) {
      // within reach: down on it with both hands
      this.tip(dx, dy, 0.11, clamp(d * 0.42, 0, 0.42) * k, 0.46 * k, 0.62, 10 * DEG, 78 * DEG, 45 * DEG, 10);
      this.feetAt(0.3);
      this.reach(dx, dy, w.ballZ, 9, -1);
      this.lookAtBall(6);
      return;
    }
    this.go(HX, (dx / d) * 0.12 * close * k, n, 0.05);
    this.go(HY, (dy / d) * 0.12 * close * k, n, 0.05);
    this.go(TX, 0, n);
    this.go(TY, 0, n);
    this.go(SPIN, 0, n);
    this.go(HZ, lerp(0.68, 0.5, close) * k, n, 0.04);
    this.trunk(lerp(24, 34, close) * DEG, lerp(16, 22, close) * DEG, 0, 0, n);
    this.feetAt(lerp(0.34, 0.42, close));
    for (let f = 0; f < 2; f++) {
      const sg = f === 0 ? 1 : -1;
      this.go3(PALM + f * 3, lerp(0.2, 0.32, close) * k, sg * lerp(0.66, 0.5, close) * k, lerp(-0.24, -0.42, close) * k, n, 0.08);
      this.go(HAND + f, 0.8, n);
    }
    this.lookAtBall(6);
  }

  /**
   * Tips the trunk towards the ball by just enough for the arms to reach it. `x`, `y`, `z`: the ball's middle from the simulation's middle (on
   * the ground) at that moment; the hips are then at `off` metres along the way to it, `hz` high. `share`: the hips' part of the turn, the back does the rest.
   */
  private tip(x: number, y: number, z: number, off: number, hz: number, share: number, min: number, max: number, want: number, n: number): void {
    const k = this.size;
    const d = hypot(x, y);
    const dx = d > 0.05 ? x / d : cos(this.s[FACE]!);
    const dy = d > 0.05 ? y / d : sin(this.s[FACE]!);
    let best = min;
    let cost = Infinity;
    for (let i = 0; i <= 18; i++) {
      const a = lerp(min, max, i / 18);
      const sx = off + k * (0.18 * sin(a * share) + 0.33 * sin(a));
      const sz = hz + k * (0.18 * cos(a * share) + 0.33 * cos(a));
      const c = abs(hypot(d - sx, z - sz) - 0.66 * k) + 0.07 * abs(a - want);
      if (c < cost) {
        cost = c;
        best = a;
      }
    }
    const quick = n <= 6 ? 1.3 : 1;
    this.go(HX, dx * off, n, 0.065 * quick);
    this.go(HY, dy * off, n, 0.065 * quick);
    this.go(HZ, hz, n, 0.055);
    this.go(TX, dx * best * share, n, 0.17 * quick);
    this.go(TY, dy * best * share, n, 0.17 * quick);
    const rest = best * (1 - share);
    this.trunk(0, this.ahead(dx, dy) * rest, -this.side(dx, dy) * rest, 0, n);
  }

  /** The palms to the ball's middle (bx, by, bz) seen from the simulation's middle at that moment; `one`: the fingertips of one hand (0 left, 1 right, -1 both). */
  private reach(bx: number, by: number, bz: number, n: number, one: number, cock = 1): void {
    const t = this.task;
    t[0] = bx; t[1] = by; t[2] = bz; t[3] = n; t[4] = one; t[5] = cock;
  }

  /** What is done in the chest's frame of this very step: the hands to the ball, and the eyes. */
  private afterTrunk(): void {
    const { task: t, p3: p } = this;
    const w = this.view;
    if (t[3]! > 0) {
      this.worldToChest(this.midX + t[0]!, this.midY + t[1]!, t[2]!, -1);
      if (t[5]! < 1) {
        // (a punch drawn back: the fists on the way to it, by his head)
        const up = 0.07 * this.size;
        p[9] = p[9]! * t[5]!;
        p[10] = p[10]! * t[5]!;
        p[11] = up + (p[11]! - up) * t[5]! - 0.1 * this.size;
      }
      this.palmsRound(p[9]!, p[10]!, p[11]!, t[3]!, t[4]!);
      t[3] = 0;
    }
    if (this.put >= 0) {
      this.worldToChest(this.putAt[0]!, this.putAt[1]!, this.putAt[2]!, BALL);
      if (!this.putLet) this.palmsRound(p[9]!, p[10]!, p[11]!, 1, -1);
    }
    if (this.hasBall && w.outLeft >= 0) {
      // on its way to the foot or along the grass: where the simulation has it, by the step it leaves
      this.worldToChest(w.ballX, w.ballY, w.ballZ, -1);
      this.go3(BALL, p[9]!, p[10]!, p[11]! + (w.out === OUT.punt ? 0.22 * smooth(w.outLeft / 6) : 0), big(1, w.outLeft), 0.3);
    }
    if (this.lookN > 0) {
      this.worldToChest(w.ballX, w.ballY, w.ballZ, -1);
      const x = p[9]!, y = p[10]!, z = p[11]! - 0.3 * this.size;
      const near = hypot(x, y, z) < 0.25;
      this.go(LOOK, near ? 0 : clamp(atan2(y, big(x, 0.15)), -56 * DEG, 56 * DEG), this.lookN, 0.12);
      this.go(NOD, near ? 0 : clamp(-atan2(z, hypot(x, y)), -38 * DEG, 36 * DEG), this.lookN, 0.1);
      this.lookN = 0;
    }
  }

  /** The palms behind a ball at (x, y, z) in the chest's frame; `hug`: round the front of it and under it instead, as he keeps it to his chest. */
  private palmsRound(x: number, y: number, z: number, n: number, one: number, hug = 0): void {
    const k = this.size;
    // from the ball back to between the shoulders, and across: to his left, square to that
    const up = 0.07 * k;
    let sx = -x, sy = -y, sz = up - z;
    const d = hypot(sx, sy, sz) || 1;
    sx /= d; sy /= d; sz /= d;
    let lx = -sy * sx, ly = 1 - sy * sy, lz = -sy * sz;
    let l = hypot(lx, ly, lz);
    if (l < 0.35) {
      // straight out to the side: one hand above the other
      const g = y > 0 ? -1 : 1;
      lx = -g * sz * sx; ly = -g * sz * sy; lz = g * (1 - sz * sz);
      l = hypot(lx, ly, lz) || 1;
    }
    lx /= l; ly /= l; lz /= l;
    // (a hand can be quick: faster still for a ball that is all but there)
    const cap = (n <= 6 ? 0.3 : 0.2) * k;
    for (let f = 0; f < 2; f++) {
      const sg = f === 0 ? 1 : -1;
      let a = lerp(0.6, -0.46, hug) * KEEP.grip, c = 0.8 * KEEP.grip;
      if (one === f) {
        a = KEEP.grip + 0.045 * k;
        c = 0;
      } else if (this.punching && hug === 0) {
        // both fists, side by side, through the ball
        a = KEEP.grip + 0.02 * k;
        c = 0.42 * KEEP.grip;
      } else if (one >= 0) {
        a = 0.21 * k;
        c = 0.14 * k;
      }
      this.go3(PALM + f * 3, x + sx * a + sg * lx * c, y + sy * a + sg * ly * c, z + sz * a + sg * lz * c - 0.45 * KEEP.grip * hug, n, cap);
      this.go(HAND + f, 1, big(1, small(n, 8)));
    }
  }

  /** A save on his feet: up to it, across to it, or down on it; at a run he goes down at it. */
  private saveStanding(speed: number): void {
    const w = this.view;
    const k = this.size;
    const n = w.contact + 1;
    const x = w.atX - w.bodyX, y = w.atY - w.bodyY, z = w.atZ;
    const d = hypot(x, y);
    const running = speed > KEEP.shuffleAbove;
    const lowness = smooth((1.15 - z) / 0.95);
    const across = d > 0.05 ? abs(this.side(x / d, y / d)) : 0;
    this.doing = z > 1.45 ? (w.holdable ? 'high catch' : 'punch') : lowness > 0.6 ? 'low save' : w.holdable ? 'catch' : 'block';
    // (the knees give before the arms arrive: the body has its place a little ahead of the hands)
    const body = big(1, n - 1);
    const hz = running && lowness > 0.5 ? 0.5 : lerp(z > 1.5 ? 0.93 : 0.86, lerp(0.58, 0.5, across), lowness);
    const off = clamp(d * lerp(0.15, 0.42, lowness), 0, 0.42);
    this.tip(x, y, z, off * k, hz * k, 0.62, 4 * DEG, 78 * DEG, lowness * 30 * DEG, body);
    this.go(SPIN, 0, n);
    const stride = lowness * across * clamp(d, 0, 0.9) * 0.62;
    this.feetAt(lerp(0.2, 0.26, lowness), d > 0.05 ? (x / d) * stride : 0, d > 0.05 ? (y / d) * stride : 0);
    // a punch: both fists, drawn back by his head while there is time, then through the ball
    this.punching = this.doing === 'punch';
    this.oneHand = -1;
    const cocked = this.punching && n > 5;
    this.reach(x, y, z, cocked ? n - 5 : n, -1, cocked ? 0.45 : 1);
    this.lookAtBall(6);
  }

  /** The ball is away (or past him): the hands stay out for a moment, then everything comes back to the stance. */
  private followThrough(): void {
    this.doing = 'recover';
    if (this.since < 5) {
      for (let i = 0; i < PALM + 6; i++) {
        if (i === FACE) continue;
        this.v[i] = this.v[i]! * 0.5;
        this.s[i] = this.s[i]! + this.v[i]!;
      }
      this.lookAtBall(8);
      return;
    }
    this.stance(1);
  }

  private startDive(x: number, y: number): void {
    const w = this.view;
    this.punching = false;
    const dx = w.toX - x;
    const dy = w.toY - y;
    const d = hypot(dx, dy);
    const left = Number.isFinite(w.contact) ? this.side(w.atX - x, w.atY - y) : 1;
    const c = cos(this.s[FACE]!), s = sin(this.s[FACE]!);
    this.diveX = d > 0.15 ? dx / d : -s * sign(left || 1);
    this.diveY = d > 0.15 ? dy / d : c * sign(left || 1);
    this.since = big(this.since, 99);
    this.metIn = 99;
    // (a foot caught in mid-step goes with him)
    for (let f = 0; f < 2; f++) if (this.foot[f] === STEP) this.lift(f);
  }

  /** In the air: off the near leg, stretched out along the line to the ball, both hands (or the top one) to it, the top knee up. */
  private dive(): void {
    const w = this.view;
    const k = this.size;
    const left = w.diveSteps - w.diveStep;
    const lead = this.diveSide() >= 0 ? 0 : 1; // the near side: 0 left
    const high = smooth((w.toZ - 0.6) / 0.6);
    // where the ball will be; without one to meet, as far as he can get along the dive
    let x: number, y: number, z: number, n: number, bz: number;
    const coming = Number.isFinite(w.contact);
    if (coming) {
      this.metIn = w.contact;
      x = w.atX - w.bodyX;
      y = w.atY - w.bodyY;
      z = w.atZ;
      n = w.contact + 1;
      bz = w.bodyZ;
    } else {
      x = this.diveX * 0.95;
      y = this.diveY * 0.95;
      z = big(0.12, w.toZ + lerp(-0.12, 0.5, high));
      n = big(3, left);
      bz = w.toZ;
    }
    if (this.since < w.diveStep || (!coming && this.metIn <= 3)) {
      // his hands have met it: they hold their line while he flies on
      this.metIn = 0;
      this.doing = this.since >= w.diveStep ? 'beaten' : this.what === SAVE.caught ? 'dive, held' : 'dive, turned away';
      this.tipOver(high, big(6, left));
      if (!w.holding && this.since > 5) this.brace(lead, 12);
    } else {
      const far = (w.stretch > 0.72 || w.miss) && z > 1.15;
      this.doing = far ? 'fingertips' : high > 0.5 ? 'high dive' : 'low dive';
      this.oneHand = far ? 1 - lead : -1;
      this.stretch(x, y, z, high, bz, big(1, small(n, left + 1) - 1));
      this.reach(x, y, z, n, this.oneHand);
    }
    // (he rises as fast as a leg can push, whatever the leg that pushed has held him back by)
    this.s[HZ] = small(this.s[HZ]!, this.last.rootPos[2]! + 0.09);
    // the legs: the far one leaves the ground first and its knee comes up; the near one pushes until it is straight, then trails
    const gone = w.diveStep;
    for (let f = 0; f < 2; f++) {
      const near = f === lead;
      if (this.foot[f] !== AIR && (this.strained[f] === 1 || hypot(this.s[TX]!, this.s[TY]!) > 0.96 || (near ? gone > w.diveSteps * 0.54 : gone > w.diveSteps * 0.16))) this.lift(f);
      this.strained[f] = 0;
      const sg = f === 0 ? 1 : -1;
      if (this.foot[f] === STAND) this.roll[f] = (near ? 56 : 43) * DEG * smooth(near ? (gone / w.diveSteps - 0.07) / 0.36 : gone / (w.diveSteps * 0.2));
      if (near) this.go3(FOOT + f * 3, -0.14 * k, sg * 0.1 * k, -0.8 * k, 14, 0.09);
      else this.go3(FOOT + f * 3, lerp(0.06, 0.15, high) * k, sg * 0.14 * k, lerp(-0.68, -0.57, high) * k, 14, 0.09);
      if (this.foot[f] === AIR) this.go(FREE + f, 1, 10);
    }
    this.lookAtBall(8);
  }

  /**
   * The body at full stretch for a ball at (x, y, z) from the simulation's middle: laid along the dive, the hips trailing behind so that the arms have the
   * room to go on past the head, and a little forward when the ball is met in front of him. `n` steps are left.
   */
  private stretch(x: number, y: number, z: number, high: number, bodyZ: number, n: number): void {
    const k = this.size;
    const w = this.view;
    const along = x * this.diveX + y * this.diveY;
    const ox = x - along * this.diveX;
    const oy = y - along * this.diveY;
    const off = hypot(ox, oy);
    const forward = off > 1e-6 ? small(0.5, off * 0.55) / off : 0;
    const tip = lerp(88, 58, high) * DEG;
    const share = 0.84;
    const hips = bodyZ - lerp(0.1, 0.14, high) * k;
    const up = z - hips - k * (0.18 * cos(tip * share) + 0.33 * cos(tip));
    const room = sqrt(big(0.05, ((this.oneHand >= 0 ? 0.74 : 0.69) * k) ** 2 - (off * (1 - forward)) ** 2 - up * up));
    const trail = clamp(along - room - k * (0.18 * sin(tip * share) + 0.33 * sin(tip)), -0.62, 0.1);
    this.go(HX, this.diveX * trail + ox * forward, n, 0.07);
    this.go(HY, this.diveY * trail + oy * forward, n, 0.07);
    // (the height follows the simulation's own climb or fall, from the crouch he pushed off from)
    const u = clamp(w.diveStep / w.diveSteps, 0, 1);
    this.go(HZ, w.bodyNowZ - lerp(0.1, bodyZ - hips, smooth(u * 1.6)) - 0.04 * (1 - smooth(u * 4)), 3, 0.085);
    this.go(TX, this.diveX * tip * share, n, 0.17);
    this.go(TY, this.diveY * tip * share, n, 0.17);
    this.trunk(0, 0, -this.diveSide() * tip * (1 - share), 0, n);
  }

  /** The trunk on its way from the stretch to flat along the ground. */
  private tipOver(high: number, n: number): void {
    const a = lerp(88, 74, high) * DEG * 0.9;
    this.go(TX, this.diveX * a, n, 0.12);
    this.go(TY, this.diveY * a, n, 0.12);
    this.go(HZ, this.view.bodyNowZ - 0.13 * this.size, 4, 0.06);
    this.trunk(0, 8 * DEG, -this.diveSide() * 6 * DEG, 0, n);
  }

  /** The arms ahead of him to meet the ground: the near one stretched along it, the far one down in front of his chest. */
  private brace(lead: number, n: number): void {
    const k = this.size;
    this.poles(lead === 0 ? 1 : 0, lead === 1 ? 1 : 0, 0.22);
    for (let f = 0; f < 2; f++) {
      const sg = f === 0 ? 1 : -1;
      if (f === lead) this.go3(PALM + f * 3, 0.2 * k, sg * 0.3 * k, 0.5 * k, n, 0.1);
      else this.go3(PALM + f * 3, 0.42 * k, -sg * 0.02 * k, 0.1 * k, n, 0.1);
      this.go(HAND + f, 0.2, n);
    }
  }

  /** A hand or a foot that comes to lie on the ground: (x, y, z) in the frame of joint `j`, but `up` above the grass once his hips rest on it. */
  private lay(i: number, j: number, x: number, y: number, z: number, up: number, n: number): void {
    const k = this.size;
    const p = this.p3;
    rotateVec(p, 0, this.fk.rot, j * 4, x * k, y * k, z * k);
    p[2] = (up - 0.175) * k - (this.fk.pos[j * 3 + 2]! - this.fk.pos[2]!);
    quatConjugate(this.q, 0, this.fk.rot, j * 4);
    rotateVec(p, 3, this.q, 0, p[0]!, p[1]!, p[2]!);
    this.go3(i, p[3]!, p[4]!, p[5]!, n, 0.07);
  }

  /** After a dive: he lands on his side, slides on, rolls a little over the shoulder, and gets up knee by knee. */
  private ground(x: number, y: number): void {
    const w = this.view;
    const k = this.size;
    const dir = this.diveSide() >= 0 ? 1 : -1;
    const lead = dir > 0 ? 0 : 1;
    const far = 1 - lead;
    const rise = KEEP.riseSteps - w.downLeft;
    if (this.wasMode !== KEEPER.down) for (let f = 0; f < 2; f++) this.lift(f);
    if (rise < 0) {
      this.doing = w.holding ? 'down, ball held' : 'down';
      const n = 13;
      this.go(HX, this.diveX * 0.1, 18, 0.05);
      this.go(HY, this.diveY * 0.1, 18, 0.05);
      // he falls under gravity; the ground stops him (see `build`)
      this.v[HZ] = this.v[HZ]! - 9.81 / 3600;
      this.s[HZ] = this.s[HZ]! + this.v[HZ]!;
      this.go(TX, this.diveX * 80 * DEG, n, 0.12);
      this.go(TY, this.diveY * 80 * DEG, n, 0.12);
      this.go(SPIN, dir * (w.holding ? 26 : 39) * DEG, 24, 0.05);
      this.trunk(0, (w.holding ? 34 : 14) * DEG, -dir * 4 * DEG, 0, 16);
      const sgn = lead === 0 ? 1 : -1;
      const curl = w.holding ? 1 : 0.35;
      if (this.low > 0.22) {
        // still falling: long, the legs behind him
        this.go3(FOOT + lead * 3, -0.1 * k, sgn * 0.1 * k, -0.78 * k, 16, 0.06);
        this.go3(FOOT + far * 3, 0.06 * k, -sgn * 0.1 * k, -0.68 * k, 16, 0.06);
        for (let f = 0; f < 2; f++) this.go(FREE + f, 1, 10);
        if (!w.holding) this.brace(lead, 16);
        this.lookAtBall(14);
        return;
      }
      // (the near leg on the grass, the far one resting on it, the knees drawn up round a held ball)
      this.lay(FOOT + lead * 3, 0, lerp(0.1, 0.3, curl), sgn * 0.12, lerp(-0.74, -0.5, curl), 0.055, 18);
      this.lay(FOOT + far * 3, 0, lerp(0.24, 0.38, curl), sgn * 0.04, lerp(-0.62, -0.42, curl), 0.14, 18);
      for (let f = 0; f < 2; f++) this.go(FREE + f, 1, 10);
      if (!w.holding) {
        this.brace(lead, 16);
        this.lay(PALM + lead * 3, J.chest, 0.2, sgn * 0.26, 0.5, 0.04, 16);
        this.lay(PALM + far * 3, J.chest, 0.42, sgn * 0.12, 0.12, 0.04, 16);
      }
      this.lookAtBall(14);
      return;
    }
    // getting up
    this.doing = 'getting up';
    const first = rise < 22;
    const n = first ? 18 : 16;
    this.go(HX, 0, n, 0.04);
    this.go(HY, 0, n, 0.04);
    const a = first ? 46 * DEG : 0;
    this.go(TX, this.diveX * a, n, 0.1);
    this.go(TY, this.diveY * a, n, 0.1);
    this.go(SPIN, 0, n, 0.08);
    this.go(HZ, (first ? 0.34 : rise < 38 ? 0.54 : 0.8) * k, first ? 16 : 14, 0.035);
    this.trunk((first ? 16 : rise < 38 ? 30 : 20) * DEG, 24 * DEG, 0, 0, n);
    this.feetAt(0.2);
    // the far foot comes under him first; the near knee stays down until he pushes up from it
    // (once his trunk is coming up: a foot planted under a body still lying over would fold the hip shut)
    if (this.foot[far] === AIR && rise > 14) this.stepTo(far, x, y, 15);
    if (this.foot[lead] === AIR) {
      if (rise > 34) this.stepTo(lead, x, y, 14);
      else {
        const sgn = lead === 0 ? 1 : -1;
        this.go3(FOOT + lead * 3, -0.24 * k, sgn * 0.12 * k, -0.4 * k, 16, 0.06);
      }
    }
    if (!w.holding && w.contact <= w.downLeft + 4) {
      // the ball is waiting in his reach for him to stand: his hands go to it as he comes up
      const bx = w.atX - w.bodyX, by = w.atY - w.bodyY;
      if (rise > 30) this.tip(bx, by, w.atZ, clamp(hypot(bx, by) * 0.4, 0, 0.4) * k, 0.5 * k, 0.62, 10 * DEG, 78 * DEG, 45 * DEG, big(1, w.contact));
      this.reach(bx, by, w.atZ, big(1, w.contact), -1);
    } else if (!w.holding) {
      for (let f = 0; f < 2; f++) {
        const sg = f === 0 ? 1 : -1;
        if (f === lead && rise < 26) {
          // the near hand pushes off the grass
          this.worldToChest(x + this.diveX * 0.5 * k + cos(this.s[FACE]!) * 0.2 * k, y + this.diveY * 0.5 * k + sin(this.s[FACE]!) * 0.2 * k, 0.05, -1);
          this.go3(PALM + f * 3, this.p3[9]!, this.p3[10]!, this.p3[11]!, 10, 0.08);
        } else this.go3(PALM + f * 3, 0.36 * k, sg * 0.28 * k, -0.3 * k, 16, 0.06);
        this.go(HAND + f, 0.2, 14);
      }
    }
    if (!first) this.face(x, y, this.s[FACE]!, 0);
    this.lookAtBall(12);
  }

  /**
   * The ball put down at his feet before he plays it (src/sim/match.ts `keeperPutDown`: in the simulation it is there in a single step). He bends over it,
   * his hands take it down in front of his shins and let it go, and it drops the last of the way on to the grass where the simulation has it, in time for
   * the kick: by the step his foot meets it, however soon he plays it. His legs are the solver's from the first step (they wind up for the pass).
   */
  private putDown(x: number, y: number): void {
    const w = this.view;
    const k = this.size;
    const at = this.putAt, from = this.putFrom, b = this.p3;
    b[0] = w.ballX;
    b[1] = w.ballY;
    b[2] = w.ballZ;
    this.doing = 'put down';
    // the end of the way: the ball as the simulation has it; it must be there a step before his foot is (a tackle, or the ball gone: at once)
    const gone = !w.atFeet;
    const contact = this.strikeIn();
    const most = KEEP.putSteps - this.put;
    const left = gone ? 1 : clamp(small(most, contact), 1, KEEP.putSteps);
    if (this.put++ === 0) {
      this.chestToWorld(BALL, from, 0);
      at.set(from);
      // (where it left his hands, carried along with him)
      from[0]! -= x;
      from[1]! -= y;
      this.putHurry = false;
    }
    // (played before it could fall there by itself: from now on it goes straight down to the spot, as fast as it must)
    if (contact < most) this.putHurry = true;
    const u = (this.putU += (1 - this.putU) / left);
    const a = KEEP.putCarry;
    const let_ = small(from[2]!, KEEP.putLet * k);
    const f = clamp((u - a) / (1 - a), 0, 1);
    // carried down and over the ball's spot, then let go: it falls the rest, faster and faster
    const c = smooth(u / a);
    for (let i = 0; i < 3; i++) at[i] = this.putHurry ? at[i]! + (b[i]! - at[i]!) / left : i < 2 || u < a ? lerp(from[i]! + (i ? i < 2 ? y : 0 : x), i < 2 ? b[i]! : let_, c) : lerp(let_, b[2], f * f);
    this.putLet = at[2]! < let_ + 0.01;
    // he bends over it, the head down to it; once it is gone from his hands they open and he starts to come up
    const n = big(2, small(8, left));
    const down = this.putLet ? 1 - f : smooth(u / (a * 0.8));
    this.upright(n);
    this.go(HZ, lerp(0.9, 0.7, down) * k, n, 0.04);
    this.trunk(lerp(6, 26, down) * DEG, lerp(10, 32, down) * DEG, 0, 0, n);
    this.feetAt(0.19);
    for (let s = 0; s < 2 && this.putLet; s++) {
      this.go3(PALM + s * 3, 0.36 * k, (1 - 2 * s) * 0.24 * k, -0.42 * k, 6, 0.08);
      this.go(HAND + s, 0.4, 6);
    }
    this.lookN = 5;
    if (u > 0.999 || gone) {
      // on the grass: from here on it is the simulation's ball, drawn where it is
      this.put = -1;
      this.putU = 0;
      this.hasBall = false;
      this.what = SAVE.none;
      this.since = small(this.since, 6);
    }
  }

  /** The held ball and the hands on it. */
  private carryBall(): void {
    const w = this.view;
    const k = this.size;
    if (!w.holding && this.put >= 0) return; // (see `putDown`)
    if (!w.holding) {
      if (this.hasBall) this.since = small(this.since, 2); // it has just left his hands: they follow it through
      if (this.hasBall) this.what = SAVE.parried;
      this.hasBall = false;
      return;
    }
    if (!this.hasBall) {
      this.hasBall = true;
      this.gripIn = 12;
      // from where his hands met it, or from where it lay (taken off a man's foot)
      const b = this.wasBall;
      if (!this.ballSeen) {
        b[0] = w.ballX;
        b[1] = w.ballY;
        b[2] = w.ballZ;
      }
      const hit = w.save === SAVE.caught;
      this.worldToChest(hit ? w.saveX : b[0]!, hit ? w.saveY : b[1]!, hit ? w.saveZ : b[2]!, BALL);
      this.v.fill(0, BALL, BALL + 3);
    } else if (w.outLeft >= 0) {
      // (see `afterTrunk`)
    } else if (w.out === OUT.punt) this.go3(BALL, 0.48 * k, -0.09 * k, -0.09 * k, 12, 0.06);
    else this.go3(BALL, 0.245 * k, 0, (w.mode === KEEPER.ready ? -0.1 : -0.06) * k, big(4, 16 - this.since), 0.1);
    this.gripIn = big(0, this.gripIn - 1);
    const s = this.s;
    if (w.out === OUT.punt && w.outLeft >= 0 && w.outLeft < 6) {
      for (let f = 0; f < 2; f++) this.go3(PALM + f * 3, 0.29 * k, (f === 0 ? 1 : -1) * 0.49 * k, -0.07 * k, 10, 0.08);
      return;
    }
    const settled = w.out === OUT.none ? smooth((this.since - 8) / 14) : 0;
    this.palmsRound(s[BALL]!, s[BALL + 1]!, s[BALL + 2]!, big(1, small(this.gripIn - 6, 5)), -1, settled);
  }

  /** He turns to the ball; with it in his hands, up the pitch or the way he walks. */
  private face(x: number, y: number, heading: number, speed: number): void {
    const w = this.view;
    let to = atan2(w.ballY - y, w.ballX - x);
    if (w.holding) to = speed > 0.3 || w.out !== OUT.none ? heading : w.side > 0 ? PI : 0;
    else if (this.legs < 0.5 || w.alert < 0.02) to = heading;
    else if (hypot(w.ballX - x, w.ballY - y) < 0.9) return; // (at his feet the way to it swings about)
    this.go(FACE, this.s[FACE]! + wrapPi(to - this.s[FACE]!), 12, 7 * DEG);
  }

  private lookAtBall(n: number): void {
    if (this.hasBall) this.lookAhead(n);
    else this.lookN = n;
  }

  private lookAhead(n: number): void {
    this.go(LOOK, 0, n, 0.12);
    this.go(NOD, -(this.s[BEND]! + this.s[LEAN]!) * 0.6, n, 0.1);
  }

  // ------------------------------------------------------------------ the feet

  /** The solver's foot becomes the keeper's: it stays where it stands, or comes down from where it is. */
  private standFrom(f: number): void {
    const a = ANKLES[f]!;
    const o = f * 4;
    const down = this.contact[f] === 1 && this.ownFlags[2 + f] === 0;
    for (let c = 0; c < 3; c++) this.at[o + c] = this.fk.pos[a * 3 + c]!;
    const r = this.fk.rot;
    const i = a * 4;
    this.at[o + 3] = atan2(2 * (r[i + 3]! * r[i + 2]! + r[i]! * r[i + 1]!), 1 - 2 * (r[i + 1]! ** 2 + r[i + 2]! ** 2));
    this.foot[f] = STAND;
    if (!down) this.stepTo(f, this.midX, this.midY, 10);
  }

  private stepTo(f: number, _x: number, _y: number, n: number): void {
    // a foot that comes out of the air starts from where it is drawn
    if (this.foot[f] === AIR || this.roll[f]! > 0) {
      const a = ANKLES[f]!;
      for (let c = 0; c < 3; c++) this.at[f * 4 + c] = this.fk.pos[a * 3 + c]!;
      if (this.foot[f] === AIR) this.at[f * 4 + 3] = this.s[FACE]!;
    }
    for (let c = 0; c < 4; c++) this.from[f * 4 + c] = this.at[f * 4 + c]!;
    this.foot[f] = STEP;
    this.stepT[f] = 0;
    this.stepN[f] = n;
  }

  /** Off the ground: from now on the foot goes with the hips. */
  private lift(f: number): void {
    if (this.foot[f] === AIR) return;
    this.foot[f] = AIR;
    const a = ANKLES[f]! * 3;
    const r = this.last.rootPos;
    const p = this.p3;
    quatConjugate(this.q, 0, this.last.rootRot, 0);
    rotateVec(p, 0, this.q, 0, this.fk.pos[a]! - r[0]!, this.fk.pos[a + 1]! - r[1]!, this.fk.pos[a + 2]! - r[2]!);
    for (let c = 0; c < 3; c++) {
      this.s[FOOT + f * 3 + c] = p[c]!;
      this.v[FOOT + f * 3 + c] = 0;
    }
    quatCopy(this.offGround, f * 4, this.last.local, ANKLES[f]! * 4);
    this.s[FREE + f] = this.v[FREE + f] = 0;
    this.roll[f] = 0;
  }

  private giveBack(f: number): void {
    const a = ANKLES[f]! * 3;
    for (let c = 0; c < 3; c++) this.from[f * 4 + c] = this.fk.pos[a + c]! - this.ownPos[a + c]!;
    this.foot[f] = SOLVER;
    this.footBlend[f] = 1;
  }

  /** On his feet: one foot at a time steps to where it belongs; the other stays exactly where it stands. */
  private stepFeet(x: number, y: number, speed: number): void {
    const s = this.s;
    const turn = s[FACE]!;
    let busy = false;
    for (let f = 0; f < 2; f++) {
      if (this.foot[f] === AIR && this.view.mode === KEEPER.ready) this.stepTo(f, x, y, 12);
      else if (this.strained[f] === 1 && this.foot[f] === STAND) this.stepTo(f, x, y, 8);
      this.strained[f] = 0;
      if (this.foot[f] === STEP || this.foot[f] === AIR) busy = true;
    }
    if (!busy && this.foot[0] === STAND && this.foot[1] === STAND) {
      let worst = -1;
      let most = (this.doing === 'set' ? 0.049 : 0.075) * this.size;
      for (let f = 0; f < 2; f++) {
        const ex = x + this.home[f * 2]! - this.at[f * 4]!;
        const ey = y + this.home[f * 2 + 1]! - this.at[f * 4 + 1]!;
        const e = hypot(ex, ey) + 0.12 * abs(wrapPi(turn + (f === 0 ? 1 : -1) * 0.2 - this.at[f * 4 + 3]!));
        if (e > most) {
          most = e;
          worst = f;
        }
      }
      if (worst >= 0) this.stepTo(worst, x, y, speed > 1.2 || this.view.contact < 16 ? 7 : 10);
    }
    for (let f = 0; f < 2; f++) {
      const o = f * 4;
      if (this.foot[f] !== STEP) continue;
      const t = small(1, (this.stepT[f] = this.stepT[f]! + 1) / this.stepN[f]!);
      const e = smooth(t);
      // (it lands ahead of him, by about what he covers while it stands)
      const lead = this.stepN[f]! * (1 - t) + (speed > 0.4 ? 5 : 0);
      const tx = x + this.home[f * 2]! + this.velX * lead;
      const ty = y + this.home[f * 2 + 1]! + this.velY * lead;
      const g = this.goal;
      if (t < 0.75 || this.stepT[f] === 1) {
        g[f * 3] = tx;
        g[f * 3 + 1] = ty;
        g[f * 3 + 2] = turn + (f === 0 ? 1 : -1) * 12 * DEG;
      }
      this.at[o] = lerp(this.from[o]!, g[f * 3]!, e);
      this.at[o + 1] = lerp(this.from[o + 1]!, g[f * 3 + 1]!, e);
      this.at[o + 2] = lerp(this.from[o + 2]!, this.sole, e) + (0.05 + 0.012 * speed) * this.size * sin(PI * t);
      this.at[o + 3] = this.from[o + 3]! + wrapPi(g[f * 3 + 2]! - this.from[o + 3]!) * e;
      this.go(FREE + f, 0, big(1, (this.stepN[f]! - this.stepT[f]!) * 0.7));
      if (t >= 1) {
        this.foot[f] = STAND;
        this.roll[f] = 0;
        this.s[FREE + f] = 0;
        this.v[FREE + f] = 0;
      }
    }
  }
  private readonly goal = new F64(6);
  /**
   * Where the palms go for a ball in the world, done once the trunk is built for this step (so the hands are exactly there when the time
   * comes): the ball's middle, the steps left (0: nothing to do), one hand or both. And the steps the head has to turn to the ball (0: no).
   */
  private readonly task = new F64(6);
  private lookN = 0;

  // ------------------------------------------------------------------ the body

  /** A point of the world in the chest's frame (as last built), carried with the simulation's middle. Into number `to`, or `p3[9..11]` for -1. */
  private worldToChest(x: number, y: number, z: number, to: number): void {
    const c = J.chest * 3;
    quatConjugate(this.q, 0, this.fk.rot, J.chest * 4);
    rotateVec(this.p3, 9, this.q, 0, x - this.fk.pos[c]!, y - this.fk.pos[c + 1]!, z - this.fk.pos[c + 2]!);
    if (to >= 0) for (let i = 0; i < 3; i++) this.s[to + i] = this.p3[9 + i]!;
  }

  private chestToWorld(i: number, out: Float64Array, o: number): void {
    rotateVec(out, o, this.fk.rot, J.chest * 4, this.s[i]!, this.s[i + 1]!, this.s[i + 2]!);
    for (let c = 0; c < 3; c++) out[o + c] = out[o + c]! + this.fk.pos[J.chest * 3 + c]!;
  }

  /** Everything from the numbers: the trunk, then the legs and the arms to their feet and hands. */
  private build(x: number, y: number): void {
    const { s, q, pose } = this;
    const local = pose.local;
    local.set(this.own.local);
    // the hips: tipped the way he goes, turned to where he faces, rolled about his own length, leant forward
    const tilt = hypot(s[TX]!, s[TY]!);
    if (tilt > 1e-6) quatFromAxisAngle(q, 0, -s[TY]! / tilt, s[TX]! / tilt, 0, tilt);
    else quatFromAxisAngle(q, 0, 0, 0, 1, 0);
    quatFromYawPitchRoll(q, 4, s[FACE]! + s[SPIN]!, s[LEAN]!, 0);
    quatMul(q, 0, q, 0, q, 4);
    slerpQuat(pose.rootRot, 0, this.own.rootRot, 0, q, 0, this.asleep ? 1 : smooth(this.legs));
    const wl = this.asleep ? 1 : smooth(this.legs);
    const o = this.own.rootPos;
    pose.rootPos[0] = lerp(o[0]!, x + s[HX]!, wl) - this.view.side * this.clear;
    pose.rootPos[1] = lerp(o[1]!, y + s[HY]!, wl);
    pose.rootPos[2] = lerp(o[2]!, s[HZ]!, wl);
    const wu = this.asleep ? 1 : smooth(this.upper);
    quatFromYawPitchRoll(q, 0, s[TWIST]! / 2, s[BEND]! / 2, s[SIDE]! / 2);
    slerpQuat(local, J.spine * 4, local, J.spine * 4, q, 0, wu);
    slerpQuat(local, J.chest * 4, local, J.chest * 4, q, 0, wu);
    quatFromYawPitchRoll(q, 0, s[LOOK]! / 2, s[NOD]! / 2, 0);
    slerpQuat(local, J.neck * 4, local, J.neck * 4, q, 0, wu);
    slerpQuat(local, J.head * 4, local, J.head * 4, q, 0, wu);
    // (neck and head together turn no further than a man's can, whoever turned them)
    this.limit(local, J.neck * 4 + 0, 38 * DEG);
    this.limit(local, J.head * 4 + 0, 38 * DEG);
    forwardKinematics(this.skel, pose, this.fk);
    this.holdReach();
    this.afterTrunk();
    this.raise.fill(0);
    for (let pass = 0; pass < 3; pass++) {
      for (let f = 0; f < 2; f++) {
        this.leg(f);
        this.armTo(f, wu);
      }
      forwardKinematics(this.skel, pose, this.fk);
      // the ground stops him: whatever is lowest rests on it
      this.low = this.lowest();
      // (a foot coming down or rolled up has its toes on the grass, not in it)
      let toes = false;
      for (let f = 0; f < 2; f++) {
        // (the toes at their bone, the ankle at its skin)
        const z = small(this.fk.pos[(ANKLES[f]! + 1) * 3 + 2]!, this.fk.pos[ANKLES[f]! * 3 + 2]! - FLESH[ANKLES[f]!]! * this.size);
        if ((this.foot[f] === AIR && !this.flying()) || z > -0.004) continue;
        // (a trailing foot bends up off the grass: in the air nothing lifts him but his own leap)
        this.raise[f] = this.raise[f]! - z;
        toes = true;
      }
      if (this.low >= 0 && !toes) break;
      if (this.low >= 0) continue;
      pose.rootPos[2] = pose.rootPos[2]! - this.low;
      if (wl === 1) {
        s[HZ] = s[HZ]! - this.low;
        if (this.v[HZ]! < 0) this.v[HZ] = 0;
      }
      forwardKinematics(this.skel, pose, this.fk);
    }
    this.clearPosts();
    for (let f = 0; f < 2; f++) {
      if (this.foot[f] === SOLVER) {
        if (this.footBlend[f]! > 0) this.footBlend[f] = big(0, this.footBlend[f]! - 1 / 9);
        this.contact[f] = this.footBlend[f] === 0 && this.legs === 0 ? this.ownFlags[f]! : 0;
        this.heelUp[f] = this.ownFlags[2 + f]!;
      } else {
        this.contact[f] = this.foot[f] === STAND && this.strained[f] === 0 ? 1 : 0;
        this.heelUp[f] = this.roll[f]! > 0.01 ? 1 : 0;
      }
    }
  }

  /** Where a standing or stepping foot's ankle is (into p[o..]): rolled up on to its toes it turns about them, and they stay where they are. */
  private ankleOf(f: number, p: Float64Array, o: number): void {
    const a = f * 4;
    const roll = this.foot[f] === STAND ? this.roll[f]! : 0;
    const back = this.toe * (1 - cos(roll)) + this.sole * sin(roll);
    p[o] = this.at[a]! + cos(this.at[a + 3]!) * back;
    p[o + 1] = this.at[a + 1]! + sin(this.at[a + 3]!) * back;
    p[o + 2] = this.at[a + 2]! + this.raise[f]! + this.toe * sin(roll) + this.sole * (cos(roll) - 1);
  }

  /** A standing foot never drags: the hips come down to it, or it is let go. */
  private holdReach(): void {
    const full = 0.988 * (this.thighLen + this.shin);
    const moving = this.view.mode === KEEPER.diving || (this.view.mode === KEEPER.ready && hypot(this.velX, this.velY) > 0.025);
    let drop = 0;
    for (let f = 0; f < 2; f++) {
      if (this.foot[f] !== STAND && this.foot[f] !== STEP) continue;
      const h = HIPS[f]! * 3;
      const p = this.p3;
      this.ankleOf(f, p, 0);
      const dx = p[0]! - this.fk.pos[h]!;
      const dy = p[1]! - this.fk.pos[h + 1]!;
      const dh = hypot(dx, dy);
      if (dh > (moving ? 0.6 : 0.86) * full) {
        if (this.foot[f] === STAND && this.view.mode === KEEPER.ready) this.stepTo(f, 0, 0, 6);
        else if (this.foot[f] === STAND) this.lift(f);
        continue;
      }
      drop = big(drop, this.fk.pos[h + 2]! - p[2]! - sqrt(full * full - dh * dh));
    }
    // (and never so near the hip that the knee would fold past 150 degrees: the hips stay up)
    let rise = 0;
    for (let f = 0; f < 2; f++) {
      if (this.foot[f] !== STAND && this.foot[f] !== STEP) continue;
      const h = HIPS[f]! * 3;
      this.ankleOf(f, this.p3, 0);
      const dh = hypot(this.p3[0]! - this.fk.pos[h]!, this.p3[1]! - this.fk.pos[h + 1]!);
      const least = 0.128 * this.skel.height;
      if (dh < least) rise = big(rise, this.p3[2]! + sqrt(least * least - dh * dh) - this.fk.pos[h + 2]!);
    }
    if (rise > 0 && drop <= 0) {
      this.pose.rootPos[2] = this.pose.rootPos[2]! + rise;
      forwardKinematics(this.skel, this.pose, this.fk);
    }
    if (drop <= 0) return;
    if (this.view.mode === KEEPER.diving && drop > 0.02) {
      // the push is over: the leg is straight
      for (let f = 0; f < 2; f++) if (this.foot[f] === STAND) this.lift(f);
      return;
    }
    this.pose.rootPos[2] = this.pose.rootPos[2]! - drop;
    forwardKinematics(this.skel, this.pose, this.fk);
  }

  /** A knee or an elbow swings round to where it should point (p3[3..5]) a share at a time, from where it pointed last. `front`: 1 the bone's front, -1 its back. */
  private turnPole(j: number, front: number): void {
    const p = this.p3;
    const l = hypot(p[3]!, p[4]!, p[5]!) || 1;
    rotateVec(p, 6, this.lastRot, j * 4, front, 0, 0);
    for (let c = 0; c < 3; c++) p[3 + c] = lerp(p[6 + c]!, p[3 + c]! / l, 0.34);
  }

  private leg(f: number): void {
    const { q, p3, fk, pose, s } = this;
    const h = HIPS[f]!;
    const a = ANKLES[f]!;
    const sg = f === 0 ? 1 : -1;
    const mode = this.foot[f]!;
    if (mode === SOLVER) {
      for (let c = 0; c < 3; c++) p3[c] = this.ownPos[a * 3 + c]! + this.from[f * 4 + c]! * smooth(this.footBlend[f]!);
      if (this.footBlend[f] === 0 && this.legs === 0) return;
      p3[2] = p3[2]! + this.raise[f]!;
    } else if (mode === AIR) {
      rotateVec(p3, 0, pose.rootRot, 0, s[FOOT + f * 3]!, s[FOOT + f * 3 + 1]!, s[FOOT + f * 3 + 2]!);
      for (let c = 0; c < 3; c++) p3[c] = p3[c]! + pose.rootPos[c]!;
      p3[2] = p3[2]! + this.raise[f]!;
    } else this.ankleOf(f, p3, 0);
    // (a knee folds to about 150 degrees: a foot nearer the hip than that is held off it)
    {
      const dx = p3[0]! - fk.pos[h * 3]!, dy = p3[1]! - fk.pos[h * 3 + 1]!, dz = p3[2]! - fk.pos[h * 3 + 2]!;
      const d = hypot(dx, dy, dz) || 1;
      const least = 0.128 * this.skel.height;
      if (d < least && mode !== STAND && mode !== STEP) {
        // (out along the grass, never down into it)
        const flat = hypot(dx, dy);
        const want = sqrt(big(0, least * least - dz * dz));
        if (flat > 1e-4) {
          p3[0] = fk.pos[h * 3]! + (dx / flat) * want;
          p3[1] = fk.pos[h * 3 + 1]! + (dy / flat) * want;
        } else {
          rotateVec(p3, 6, fk.rot, 0, -1, 0, 0);
          p3[0] = fk.pos[h * 3]! + p3[6]! * want;
          p3[1] = fk.pos[h * 3 + 1]! + p3[7]! * want;
        }
      }
    }
    // the knee goes the way the hips and the foot point, a little outwards; a leg on its way back to the solver's, the way its knee points
    // (the hips may still be turning round to the solver's: a knee that lags them would swing the thigh out behind him)
    if (mode === SOLVER) rotateVec(p3, 3, this.ownRot, h * 4, 1, 0, 0);
    else rotateVec(p3, 3, fk.rot, 0, 1, sg * 0.2, 0);
    if (mode === STAND || mode === STEP) {
      p3[3] = p3[3]! + 0.8 * cos(this.at[f * 4 + 3]!);
      p3[4] = p3[4]! + 0.8 * sin(this.at[f * 4 + 3]!);
    }
    this.turnPole(h, 1);
    solveTwoBone(fk.pos[h * 3]!, fk.pos[h * 3 + 1]!, fk.pos[h * 3 + 2]!, p3[0]!, p3[1]!, p3[2]!, p3[3]!, p3[4]!, p3[5]!, this.thighLen, this.shin, 0.99, 0.9995, q, 0, q, 4, this.limb);
    quatConjugate(q, 8, fk.rot, 0);
    quatMul(pose.local, h * 4, q, 8, q, 0);
    quatConjugate(q, 8, q, 0);
    quatMul(pose.local, KNEES[f]! * 4, q, 8, q, 4);
    // the foot: flat on the grass, hanging free, or as the solver has it
    quatConjugate(q, 8, q, 4);
    if (mode === SOLVER) quatMul(q, 12, q, 8, this.ownRot, a * 4);
    else {
      const e = mode === STEP ? this.stepT[f]! / this.stepN[f]! : 0;
      quatFromYawPitchRoll(q, 16, this.at[f * 4 + 3]!, mode === STEP ? this.roll[f]! * (1 - smooth(e)) + 0.25 * sin(PI * e) : this.roll[f]!, 0);
      quatMul(q, 12, q, 8, q, 16);
      if (mode === AIR) quatCopy(q, 12, this.offGround, f * 4);
      if (s[FREE + f]! > 0.001) {
        quatFromYawPitchRoll(q, 16, 0, 34 * DEG, 0);
        slerpQuat(q, 12, q, 12, q, 16, clamp(s[FREE + f]!, 0, 1));
      }
    }
    if (this.limit(q, 12, 62 * DEG) && mode === STAND) this.strained[f] = 1;
    quatCopy(pose.local, a * 4, q, 12);
    // Release the boot before the lateral split forces the hip past its range.
    if (this.flying()) {
      rotateVec(p3, 0, pose.local, h * 4, 0, 0, -1);
      const sign = f === 0 ? 1 : -1;
      if (sign * p3[1]! > 0.96) {
        this.strained[f] = 1;
        const r = hypot(p3[0]!, p3[2]!) || 1;
        quatFromAxisAngle(q, 0, sign * p3[2]! / r, 0, -sign * p3[0]! / r, acos(0.96) - acos(small(1, sign * p3[1]!)));
        quatMul(pose.local, h * 4, q, 0, pose.local, h * 4);
      }
    }
  }

  private armTo(f: number, w: number): void {
    if (w <= 0) return;
    const { q, p3, fk, pose, s } = this;
    const sh = SHOULDERS[f]!;
    const sg = f === 0 ? 1 : -1;
    const palm = KEEP.palm * this.size;
    this.chestToWorld(PALM + f * 3, p3, 0);
    // the way the fingers point: on from the shoulder through the palm
    let hx = p3[0]! - fk.pos[sh * 3]!, hy = p3[1]! - fk.pos[sh * 3 + 1]!, hz = p3[2]! - fk.pos[sh * 3 + 2]!;
    const d = hypot(hx, hy, hz) || 1;
    hx /= d; hy /= d; hz /= d;
    if (!this.hasBall && this.view.contact > KEEP.reactSteps && s[HAND + f]! > 0) {
      // (open and up in the stance)
      const o = 1.1 * s[HAND + f]!;
      rotateVec(p3, 3, fk.rot, J.chest * 4, 0.35 * o, 0, o);
      hx += p3[3]!; hy += p3[4]!; hz += p3[5]!;
      const l = hypot(hx, hy, hz) || 1;
      hx /= l; hy /= l; hz /= l;
    }
    // the wrist; an elbow folds to about 150 degrees and no further, so one too near the shoulder is held off it, forwards
    p3[0] = p3[0]! - hx * palm;
    p3[1] = p3[1]! - hy * palm;
    p3[2] = p3[2]! - hz * palm;
    const away = hypot(p3[0]! - fk.pos[sh * 3]!, p3[1]! - fk.pos[sh * 3 + 1]!, p3[2]! - fk.pos[sh * 3 + 2]!);
    const least = 0.19 * this.size;
    if (away < least) {
      rotateVec(p3, 6, fk.rot, J.chest * 4, 1, 0, 0);
      const o = sh * 3;
      const f1 = least - away;
      for (let c = 0; c < 3; c++) p3[c] = p3[c]! - fk.pos[o + c]! + p3[6 + c]! * f1;
      const l = least / (hypot(p3[0]!, p3[1]!, p3[2]!) || 1);
      for (let c = 0; c < 3; c++) p3[c] = fk.pos[o + c]! + p3[c]! * l;
    }
    // the elbow hangs down, back and out
    const g = this.pole[f]!;
    rotateVec(p3, 3, fk.rot, J.chest * 4, lerp(-0.45, 0.8, g), sg * lerp(0.75, 0.1, g), lerp(-0.6, -0.5, g));
    this.turnPole(sh, -1);
    solveTwoBone(fk.pos[sh * 3]!, fk.pos[sh * 3 + 1]!, fk.pos[sh * 3 + 2]!, p3[0]!, p3[1]!, p3[2]!, p3[3]!, p3[4]!, p3[5]!, this.arm, this.fore, 0.985, 0.9995, q, 0, q, 4, this.limb);
    // (the solver bends like a knee; an elbow bends the other way: half a turn about the bone)
    quatFromAxisAngle(q, 8, 0, 0, 1, PI);
    quatMul(q, 0, q, 0, q, 8);
    quatMul(q, 4, q, 4, q, 8);
    quatConjugate(q, 8, fk.rot, J.chest * 4);
    quatMul(q, 12, q, 8, q, 0);
    slerpQuat(pose.local, sh * 4, pose.local, sh * 4, q, 12, w);
    quatConjugate(q, 8, q, 0);
    quatMul(q, 12, q, 8, q, 4);
    slerpQuat(pose.local, ELBOWS[f]! * 4, pose.local, ELBOWS[f]! * 4, q, 12, w);
    // the palm turned to the ball (or forward)
    const turn = clamp(s[HAND + f]!, 0, 1) * w;
    quatFromAxisAngle(q, 16, 0, 0, 1, 0);
    if (turn > 0.001) {
      this.ballSide(f, p3);
      let nx = p3[6]!, ny = p3[7]!, nz = p3[8]!;
      const along = nx * hx + ny * hy + nz * hz;
      nx -= along * hx; ny -= along * hy; nz -= along * hz;
      const l = hypot(nx, ny, nz);
      if (l > 1e-3) {
        // the hand's frame: fingers down -z, the palm of the left hand on -y
        const yx = (-sg * nx) / l, yy = (-sg * ny) / l, yz = (-sg * nz) / l;
        quatFromBasis(q, 12, -yy * hz + yz * hy, -yz * hx + yx * hz, -yx * hy + yy * hx, yx, yy, yz, -hx, -hy, -hz);
        quatConjugate(q, 8, q, 4);
        quatMul(q, 12, q, 8, q, 12);
        this.limit(q, 12, 72 * DEG);
        slerpQuat(q, 16, q, 16, q, 12, turn * small(1, l * 3));
      }
    }
    const j = WRISTS[f]! * 4;
    slerpQuat(pose.local, j, pose.local, j, q, 16, w);
    // (a hand turns over at most this fast)
    const over = quatAngleBetween(this.last.local, j, pose.local, j);
    if (over > 20 * DEG) slerpQuat(pose.local, j, this.last.local, j, pose.local, j, (20 * DEG) / over);
  }

  /** Which way the palm should look (world, into p[6..8]): at the held or coming ball's middle; in the stance, forward and in. */
  private ballSide(f: number, p: Float64Array): void {
    const w = this.view;
    if (this.hasBall) {
      this.chestToWorld(BALL, p, 6);
      for (let c = 0; c < 3; c++) p[6 + c] = p[6 + c]! - p[c]!;
    } else if (w.contact <= KEEP.reactSteps && w.mode !== KEEPER.down) {
      p[6] = this.midX + w.atX - w.bodyX - p[0]!;
      p[7] = this.midY + w.atY - w.bodyY - p[1]!;
      p[8] = w.atZ - p[2]!;
    } else rotateVec(p, 6, this.fk.rot, J.chest * 4, 1, f === 0 ? -0.45 : 0.45, 0);
    const l = hypot(p[6]!, p[7]!, p[8]!) || 1;
    for (let c = 6; c < 9; c++) p[c] = p[c]! / l;
  }

  /** Keeps a joint's rotation within `max` of none. True when it had to. */
  private limit(q: Float64Array, o: number, max: number): boolean {
    const a = 2 * acos(small(1, abs(q[o + 3]!)));
    if (a <= max) return false;
    const none = this.none;
    slerpQuat(q, o, none, 0, q, o, max / a);
    return true;
  }

  /** In the air on his way out: a trailing foot that would touch the grass bends up, it does not lift him. */
  private flying(): boolean {
    return this.view.mode === KEEPER.diving;
  }

  /** How far his lowest part is above the grass (m; negative: in it). */
  private lowest(): number {
    let low = Infinity;
    for (let j = 0; j < this.skel.count; j++) {
      // (a foot that stands or steps is put on the grass by itself)
      const f = j >= J.ankleL && j <= J.toeL ? 0 : j >= J.ankleR && j <= J.toeR ? 1 : -1;
      if (f >= 0 && (this.foot[f] !== AIR || this.flying())) continue;
      low = small(low, this.fk.pos[j * 3 + 2]! - FLESH[j]! * this.size);
    }
    for (let f = 0; f < 2; f++) {
      rotateVec(this.p3, 0, this.fk.rot, WRISTS[f]! * 4, 0, 0, -0.12 * this.size);
      low = small(low, this.fk.pos[WRISTS[f]! * 3 + 2]! + this.p3[2]! - 0.018 * this.size);
    }
    return low;
  }

  /** The goal's posts and bar are in his way: he is drawn just in front of them. */
  private clearPosts(): void {
    const w = this.view;
    const line = w.goalX + POST_R;
    let need = 0;
    // (only in front of his line: standing in his goal, a post is beside him and drawing him forward would put him somewhere else)
    if (abs(this.midX) > w.goalX - 2 && this.midX * w.side < w.goalX - 0.05) {
      for (let j = 0; j < this.skel.count; j++) {
        const r = FLESH[j]! * this.size + POST_R + 0.025;
        const y = abs(this.fk.pos[j * 3 + 1]!);
        const z = this.fk.pos[j * 3 + 2]!;
        // (from a little before he is level with it, so he slides past and is not pushed)
        const post = z < POST_TOP ? smooth((r + 0.4 - abs(y - POST_Y)) / 0.4) : 0;
        const bar = y < POST_Y ? smooth((r + 0.25 - abs(z - POST_TOP + 0.06)) / 0.25) : 0;
        const gap = line - (this.fk.pos[j * 3]! * w.side + this.clear);
        need = big(need, (r - gap) * big(post, bar));
      }
    }
    this.clear += clamp(small(need, 0.35) - this.clear, -0.012, 0.05);
  }

  /** The last stage: no joint turns more than `KEEP.maxTurn` from where it was drawn, and what that leaves in the ground is bent out of it. */
  private bound(): void {
    const b = this.pose;
    quatNormalize(b.rootRot, 0);
    let legs = this.hold(this.last.rootRot, b.rootRot, 0, KEEP.maxTurn);
    let any = legs;
    for (let j = 1; j < this.skel.count; j++) {
      const held = this.hold(this.last.local, b.local, j * 4, KEEP.maxTurn);
      any ||= held;
      legs ||= held && ((j >= J.hipL && j <= J.toeL) || (j >= J.hipR && j <= J.toeR));
    }
    forwardKinematics(this.skel, b, this.fk);
    if (!any) return;
    if (legs) this.contact[0] = this.contact[1] = 0;
    const { q, p3, fk } = this;
    for (let f = 0; f < 2 && legs; f++) {
      const h = HIPS[f]!, n = KNEES[f]!, a = ANKLES[f]!;
      const deep = big(-fk.pos[(a + 1) * 3 + 2]!, FLESH[a]! * this.size - fk.pos[a * 3 + 2]!);
      // (bent out of the grass only while the knee has room to fold; past that he is lifted, below)
      if (deep < 0.01 || hypot(fk.pos[a * 3]! - fk.pos[h * 3]!, fk.pos[a * 3 + 1]! - fk.pos[h * 3 + 1]!, fk.pos[a * 3 + 2]! + deep - fk.pos[h * 3 + 2]!) < 0.13 * this.skel.height) continue;
      rotateVec(p3, 3, fk.rot, h * 4, 1, 0, 0);
      solveTwoBone(fk.pos[h * 3]!, fk.pos[h * 3 + 1]!, fk.pos[h * 3 + 2]!, fk.pos[a * 3]!, fk.pos[a * 3 + 1]!, fk.pos[a * 3 + 2]! + deep, p3[3]!, p3[4]!, p3[5]!, this.thighLen, this.shin, 0.99, 0.9995, q, 0, q, 4, this.limb);
      quatConjugate(q, 8, fk.rot, 0);
      quatMul(b.local, h * 4, q, 8, q, 0);
      quatConjugate(q, 8, q, 0);
      quatMul(b.local, n * 4, q, 8, q, 4);
      this.hold(this.last.local, b.local, h * 4, 24.8 * DEG);
      this.hold(this.last.local, b.local, n * 4, 24.8 * DEG);
    }
    forwardKinematics(this.skel, b, fk);
    let deep = big(0, -this.lowest());
    deep = big(deep, -fk.pos[J.toeL * 3 + 2]!, -fk.pos[J.toeR * 3 + 2]!, FLESH[J.ankleL]! * this.size - small(fk.pos[J.ankleL * 3 + 2]!, fk.pos[J.ankleR * 3 + 2]!));
    if (deep < 0.01) return;
    // (the hips come down no faster than the knees can fold)
    if (deep > 0) this.contact[0] = this.contact[1] = 0;
    b.rootPos[2] = small(b.rootPos[2]! + deep, big(b.rootPos[2]! + (this.asleep ? 0.12 : 0.04), this.last.rootPos[2]!));
    forwardKinematics(this.skel, b, fk);
  }

  /** Holds the rotation at `o` within `max` of the one it had. True when it had to. */
  private hold(from: Float64Array, to: Float64Array, o: number, max: number): boolean {
    const t = quatAngleBetween(from, o, to, o);
    if (t <= max) return false;
    slerpQuat(to, o, from, o, to, o, max / t);
    this.bounded++;
    return true;
  }

  private remember(): void {
    this.copy(this.pose, this.last);
    this.lastRot.set(this.fk.rot);
  }

  private copy(a: Pose, b: Pose): void {
    b.rootPos.set(a.rootPos);
    b.rootRot.set(a.rootRot);
    b.local.set(a.local);
  }

  /** The solver's own pose and feet, kept apart from what is drawn. */
  private keepOwn(): void {
    this.copy(this.pose, this.own);
    this.ownPos.set(this.fk.pos);
    this.ownRot.set(this.fk.rot);
    for (let f = 0; f < 2; f++) {
      this.ownFlags[f] = this.contact[f]!;
      this.ownFlags[2 + f] = this.heelUp[f]!;
    }
  }

  private putOwn(): void {
    this.copy(this.own, this.pose);
    this.fk.pos.set(this.ownPos);
    this.fk.rot.set(this.ownRot);
    for (let f = 0; f < 2; f++) {
      this.contact[f] = this.ownFlags[f]!;
      this.heelUp[f] = this.ownFlags[2 + f]!;
    }
  }
}
