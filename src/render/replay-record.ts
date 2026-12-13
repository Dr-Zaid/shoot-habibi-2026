/**
 * The replay's memory: a ring of the last eight seconds of what was DRAWN, one frame per simulation step. Every buffer is made once, in
 * the constructor; recording a step allocates nothing. It stores the poses and the ball as they were shown, never the inputs, so it does
 * not care how the simulation or the ball's flight works.
 *
 * Reading gives any moment, also between two steps: positions are blended and rotations turned (slerp), so a quarter-speed picture moves
 * on every screen refresh. Nothing is blended across a cut (a player put somewhere else, the ball placed for a restart, steps that were
 * never recorded): the earlier picture stays until the later one is due.
 *
 * Frames are numbered from 0 for the first one ever recorded; a moment is a frame number with a fraction. No three.js here, no browser.
 */
import { JOINT_COUNT, makePose, quatMul, quatSetIdentity, slerpQuat, type Pose } from '../motion';

export const STEPS_PER_SECOND = 60;
export const REPLAY_SECONDS = 8;
/** Net shapes kept: the net only moves for about two seconds after it is hit, so it needs far fewer frames than the players do. */
const NET_FRAMES = 190;
/** A net knot's way from its rest place is kept as a whole number of quarter millimetres. */
const NET_UNIT = 4000;

/** What a body is drawn from: the movement solver's pose, and the goalkeeper's fall (see `FeedRig` in feed.ts, which has this shape). */
export interface DrawnRig {
  readonly pose: Pose;
  live: boolean;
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
}

/** One moment, read back (`Recorder.sample`). Also what the drawing takes. */
export interface ReplayFrame {
  rigs: DrawnRig[];
  /** The middle of the ball (simulation axes) and how it is turned (scene axes, as the mesh has it). */
  ball: Float64Array;
  ballTurn: Float64Array;
  /** The simulation's time, for whatever moves by itself: the crowd and the boards. */
  time: number;
  /** How loud each end of the crowd is. */
  moodHome: number;
  moodAway: number;
  /** The goal whose net is moving (-1, 1) and its knots, or 0 while both nets hang still. */
  netSide: -1 | 0 | 1;
  net: Float32Array;
}

/** What one step hands to the recorder. The page keeps one of these and fills it in again every step. */
export interface StepPicture {
  rigs: readonly (DrawnRig & { reset: boolean })[];
  keeper: (player: number) => boolean;
  ball: ArrayLike<number>;
  ballTurn: ArrayLike<number>;
  /** How far the ball turned on this step, as a rotation vector (scene axes). A fast ball turns more than half way round in one step, which two orientations alone cannot show. */
  ballSpin: ArrayLike<number>;
  ballCut: boolean;
  time: number;
  moodHome: number;
  moodAway: number;
  netSide: -1 | 0 | 1;
  net: ArrayLike<number> | null;
  /** The player whose kick left his foot on this step, or -1. */
  kicker: number;
}

const POSE = 3 + 4 + (JOINT_COUNT - 1) * 4;
const RIG = POSE + 9;
const BALL = 3 + 4 + 3;
const SHOWN = 1;
const CUT = 2;
const KEEPER = 4;
const AWAY = 8;
const BALL_CUT = 1;
const GAP = 2;

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

export class Recorder {
  readonly capacity: number;
  /** Frames recorded since the start; the newest is `count - 1`. */
  count = 0;
  readonly bytes: number;
  private readonly rig: Float32Array;
  private readonly flags: Uint8Array;
  private readonly ball: Float32Array;
  private readonly mood: Float32Array;
  private readonly time: Float64Array;
  private readonly cuts: Uint8Array;
  private readonly kicks: Int8Array;
  private readonly side: Int8Array;
  private readonly netAt: Int32Array;
  private readonly net: Int16Array;
  private nets = 0;
  private first = 0;
  private pendingGap = true;
  private readonly q = new Float64Array(8);

  constructor(
    readonly players: number,
    private readonly netRest: Float32Array,
    seconds = REPLAY_SECONDS,
  ) {
    const n = Math.round(seconds * STEPS_PER_SECOND);
    this.capacity = n;
    this.rig = new Float32Array(n * players * RIG);
    this.flags = new Uint8Array(n * players);
    this.ball = new Float32Array(n * BALL);
    this.mood = new Float32Array(n * 2);
    this.time = new Float64Array(n);
    this.cuts = new Uint8Array(n);
    this.kicks = new Int8Array(n);
    this.side = new Int8Array(n);
    this.netAt = new Int32Array(n);
    this.net = new Int16Array(NET_FRAMES * netRest.length);
    this.bytes = [this.rig, this.flags, this.ball, this.mood, this.time, this.cuts, this.kicks, this.side, this.netAt, this.net].reduce((a, b) => a + b.byteLength, 0);
  }

  /** The oldest frame that can be read. */
  get oldest(): number {
    return Math.max(this.first, this.count - this.capacity);
  }

  get newest(): number {
    return this.count - 1;
  }

  /** Forgets everything (a new match). */
  clear(): void {
    this.first = this.count;
    this.pendingGap = true;
  }

  /** Steps ran that were not drawn: the next frame does not follow on from the last one. */
  gap(): void {
    this.pendingGap = true;
  }

  /** Drops every frame after `frame` (the line-up after a goal is already in the memory when the replay starts). */
  trim(frame: number): void {
    this.count = Math.max(this.first, Math.min(this.count, frame + 1));
    this.pendingGap = true;
  }

  push(p: StepPicture): void {
    const s = this.count % this.capacity;
    for (let i = 0; i < this.players; i++) {
      const rig = p.rigs[i];
      const f = s * this.players + i;
      if (!rig) {
        this.flags[f] = 0;
        continue;
      }
      this.flags[f] = (rig.live ? SHOWN : 0) | (rig.reset ? CUT : 0) | (p.keeper(i) ? KEEPER : 0) | (rig.away ? AWAY : 0);
      const o = f * RIG;
      const a = this.rig;
      const { rootPos, rootRot, local } = rig.pose;
      for (let k = 0; k < 3; k++) a[o + k] = rootPos[k]!;
      for (let k = 0; k < 4; k++) a[o + 3 + k] = rootRot[k]!;
      for (let k = 4; k < JOINT_COUNT * 4; k++) a[o + 3 + k] = local[k]!;
      a[o + POSE] = rig.fx;
      a[o + POSE + 1] = rig.fy;
      a[o + POSE + 2] = rig.lean;
      a[o + POSE + 3] = rig.mid;
      a[o + POSE + 4] = rig.leanX;
      a[o + POSE + 5] = rig.leanY;
      a[o + POSE + 6] = rig.shiftX;
      a[o + POSE + 7] = rig.shiftY;
      a[o + POSE + 8] = rig.hold;
    }
    const b = s * BALL;
    for (let k = 0; k < 3; k++) {
      this.ball[b + k] = p.ball[k]!;
      this.ball[b + 7 + k] = p.ballSpin[k]!;
    }
    for (let k = 0; k < 4; k++) this.ball[b + 3 + k] = p.ballTurn[k]!;
    this.time[s] = p.time;
    this.mood[s * 2] = p.moodHome;
    this.mood[s * 2 + 1] = p.moodAway;
    this.cuts[s] = (p.ballCut ? BALL_CUT : 0) | (this.pendingGap ? GAP : 0);
    this.kicks[s] = p.kicker;
    this.pendingGap = false;
    this.side[s] = p.net ? p.netSide : 0;
    this.netAt[s] = -1;
    if (p.net && p.netSide !== 0) {
      const o = (this.nets % NET_FRAMES) * this.netRest.length;
      for (let k = 0; k < this.netRest.length; k++) this.net[o + k] = Math.round((p.net[k]! - this.netRest[k]!) * NET_UNIT);
      this.netAt[s] = this.nets++;
    }
    this.count++;
  }

  // ------------------------------------------------------------------ reading

  private slot(frame: number): number {
    return Math.max(this.oldest, Math.min(this.newest, frame)) % this.capacity;
  }

  shown(player: number, frame: number): boolean {
    return (this.flags[this.slot(frame) * this.players + player]! & SHOWN) !== 0;
  }

  /** Who kicked the ball on this frame, or -1. */
  kicker(frame: number): number {
    return this.kicks[this.slot(frame)]!;
  }

  /** True when the ball (or everything) was put somewhere else on this frame, so it does not follow on from the one before. */
  jumped(frame: number): boolean {
    return this.cuts[this.slot(frame)] !== 0;
  }

  /** The middle of the ball at a moment, into `out` (simulation axes). */
  ballAt(moment: number, out: Float64Array | number[]): void {
    const { a, b, t } = this.between(moment);
    const u = this.cuts[b] !== 0 ? 0 : t;
    for (let k = 0; k < 3; k++) out[k] = mix(this.ball[a * BALL + k]!, this.ball[b * BALL + k]!, u);
  }

  /** Where a player's hips are at a moment, into `out` (simulation axes; a diving keeper where he is drawn). */
  hipsAt(player: number, moment: number, out: Float64Array | number[]): void {
    const { a, b, t } = this.between(moment);
    const fa = a * this.players + player;
    const fb = b * this.players + player;
    const u = this.cutBetween(fa, fb, b) ? 0 : t;
    const oa = fa * RIG;
    const ob = fb * RIG;
    const r = this.rig;
    for (let k = 0; k < 3; k++) out[k] = mix(r[oa + k]!, r[ob + k]!, u);
    if (this.flags[fa]! & AWAY) {
      out[0]! += r[oa + POSE + 6]!;
      out[1]! += r[oa + POSE + 7]!;
      out[2] = r[oa + POSE + 3]!;
    }
  }

  private readonly pair = { a: 0, b: 0, t: 0 };
  private between(moment: number): { a: number; b: number; t: number } {
    const m = Math.max(this.oldest, Math.min(this.newest, moment));
    const i = Math.floor(m);
    this.pair.a = i % this.capacity;
    this.pair.b = Math.min(this.newest, i + 1) % this.capacity;
    this.pair.t = m - i;
    return this.pair;
  }

  private cutBetween(fa: number, fb: number, b: number): boolean {
    return ((this.flags[fa]! ^ this.flags[fb]!) & SHOWN) !== 0 || (this.flags[fb]! & CUT) !== 0 || (this.cuts[b]! & GAP) !== 0;
  }

  /** An empty frame to read into. */
  frame(): ReplayFrame {
    return {
      rigs: Array.from({ length: this.players }, () => ({ pose: makePose(), live: false, away: false, fx: 0, fy: 0, lean: 0, mid: 0, leanX: 0, leanY: 1, shiftX: 0, shiftY: 0, hold: 0 })),
      ball: new Float64Array(3),
      ballTurn: Float64Array.of(0, 0, 0, 1),
      time: 0,
      moodHome: 0,
      moodAway: 0,
      netSide: 0,
      net: this.netRest.slice(),
    };
  }

  /** The picture at a moment, into `out`. Allocates nothing. */
  sample(moment: number, out: ReplayFrame): ReplayFrame {
    const { a, b, t } = this.between(moment);
    for (let i = 0; i < this.players; i++) this.sampleRig(a * this.players + i, b * this.players + i, b, t, out.rigs[i]!);
    this.ballAt(moment, out.ball);
    this.sampleBallTurn(a, b, t, out.ballTurn);
    const gap = (this.cuts[b]! & GAP) !== 0;
    const u = gap ? 0 : t;
    out.time = mix(this.time[a]!, this.time[b]!, u);
    out.moodHome = mix(this.mood[a * 2]!, this.mood[b * 2]!, u);
    out.moodAway = mix(this.mood[a * 2 + 1]!, this.mood[b * 2 + 1]!, u);
    this.sampleNet(a, u === 0 ? a : b, u, out);
    return out;
  }

  private sampleRig(fa: number, fb: number, b: number, t: number, out: DrawnRig): void {
    const r = this.rig;
    const oa = fa * RIG;
    const ob = fb * RIG;
    const u = this.cutBetween(fa, fb, b) ? 0 : t;
    out.live = (this.flags[fa]! & SHOWN) !== 0;
    if (!out.live) return;
    const { rootPos, rootRot, local } = out.pose;
    for (let k = 0; k < 3; k++) rootPos[k] = mix(r[oa + k]!, r[ob + k]!, u);
    this.turn(rootRot, 0, oa + 3, ob + 3, u);
    for (let j = 1; j < JOINT_COUNT; j++) this.turn(local, j * 4, oa + 3 + j * 4, ob + 3 + j * 4, u);
    const va = (this.flags[fa]! & AWAY) !== 0;
    const vb = (this.flags[fb]! & AWAY) !== 0;
    out.away = va || (vb && u > 0);
    // the way he falls and the spot he fell from belong to the dive: taken from a frame of the dive, never blended with the one before
    const dive = va ? oa : ob;
    out.fx = r[dive + POSE]!;
    out.fy = r[dive + POSE + 1]!;
    out.leanX = r[dive + POSE + 4]!;
    out.leanY = r[dive + POSE + 5]!;
    out.lean = mix(r[oa + POSE + 2]!, r[ob + POSE + 2]!, u);
    out.mid = mix(r[oa + POSE + 3]!, r[ob + POSE + 3]!, u);
    out.shiftX = mix(r[oa + POSE + 6]!, r[ob + POSE + 6]!, u);
    out.shiftY = mix(r[oa + POSE + 7]!, r[ob + POSE + 7]!, u);
    out.hold = mix(r[oa + POSE + 8]!, r[ob + POSE + 8]!, u);
  }

  /** True when the player was a goalkeeper on this frame (his fall and his arms are drawn on top of the pose). */
  keeper(player: number, moment: number): boolean {
    return (this.flags[this.slot(Math.floor(moment)) * this.players + player]! & KEEPER) !== 0;
  }

  private turn(out: Float64Array, oo: number, a: number, b: number, t: number): void {
    for (let k = 0; k < 4; k++) {
      this.q[k] = this.rig[a + k]!;
      this.q[4 + k] = this.rig[b + k]!;
    }
    slerpQuat(out, oo, this.q, 0, this.q, 4, t);
  }

  /** The ball's turn is carried on from the earlier frame by a share of the whole turn it made to the later one. */
  private sampleBallTurn(a: number, b: number, t: number, out: Float64Array): void {
    const s = this.ball;
    const oa = a * BALL;
    const ob = b * BALL;
    for (let k = 0; k < 4; k++) this.q[4 + k] = s[oa + 3 + k]!;
    const x = s[ob + 7]!;
    const y = s[ob + 8]!;
    const z = s[ob + 9]!;
    const angle = Math.hypot(x, y, z);
    if (this.cuts[b] !== 0 || t === 0 || angle < 1e-9) {
      for (let k = 0; k < 4; k++) out[k] = this.q[4 + k]!;
      return;
    }
    quatSetIdentity(this.q, 0);
    const h = (angle * t) / 2;
    const n = Math.sin(h) / angle;
    this.q[0] = x * n;
    this.q[1] = y * n;
    this.q[2] = z * n;
    this.q[3] = Math.cos(h);
    quatMul(out, 0, this.q, 0, this.q, 4);
  }

  private sampleNet(a: number, b: number, t: number, out: ReplayFrame): void {
    const na = this.netSlot(a);
    const nb = this.netSlot(b);
    out.netSide = (na >= 0 ? this.side[a]! : nb >= 0 ? this.side[b]! : 0) as -1 | 0 | 1;
    if (out.netSide === 0) return;
    const n = this.netRest.length;
    for (let k = 0; k < n; k++) {
      const pa = na >= 0 ? this.net[na * n + k]! : 0;
      const pb = nb >= 0 ? this.net[nb * n + k]! : 0;
      out.net[k] = this.netRest[k]! + mix(pa, pb, t) / NET_UNIT;
    }
  }

  private netSlot(slot: number): number {
    const at = this.netAt[slot]!;
    return at < 0 || at < this.nets - NET_FRAMES ? -1 : at % NET_FRAMES;
  }
}
