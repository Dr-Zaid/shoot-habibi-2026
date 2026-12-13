/**
 * The replay's director: reads the recording of a goal, works out what happened, and cuts it into two or three shots. Our own set of
 * cameras, each with a job:
 *   strike  low beside the scorer, moving with his run-up, at quarter speed when foot (or head) meets the ball
 *   chase   behind and beside the scorer, going after the ball
 *   mouth   on the grass beside the goal, the ball arriving and the net bulging
 *   net     behind the goal, through the net, the ball flying at the lens
 * For every shot it tries a few dozen places against the recording and keeps the best: nobody in the way of the ball at the moment that
 * matters, and the camera never inside a player, a post, the net, a board or the ground. Then it lays the whole camera move down as a
 * smooth track, so what is drawn is a pure function of the time on screen.
 *
 * Simulation axes throughout (x along the pitch, y across, z up, metres). No three.js and no browser.
 */
import { J, forwardKinematics, makeFkOutput, rotateVec, type FkOutput, type Skeleton } from '../motion';
import { SIM } from '../sim/config';
import type { DrawnRig, Recorder, ReplayFrame } from './replay-record';
import { TimeCurve, speedKeys } from './replay-time';
import { perimeter, seat } from './stadium/bowl';

export type ShotKind = 'strike' | 'chase' | 'mouth' | 'net';
type V3 = [number, number, number];

/** What the page knows about the goal. */
export interface GoalFacts {
  /** The frame the ball crossed the line on. */
  frame: number;
  /** The last frame that may be shown (the one before everybody is put back for the kick-off). */
  last: number;
  side: -1 | 1;
  /** The player who scored (an own goal: the one who put it in), or -1. */
  scorer: number;
  ownGoal: boolean;
}

export interface GoalStory extends GoalFacts {
  /** The frame the ball left him. */
  contact: number;
  /** The first frame the story may start from (nothing was put anywhere else after it). */
  first: number;
  ball: V3;
  /** The way the ball left, along the ground (unit). */
  dirX: number;
  dirY: number;
  /** From where it was struck to the middle of the goal (m). */
  distance: number;
  header: boolean;
  /** The frame it met the net on (or a guess, when it never reached it). */
  hit: number;
  /** Where it crossed the line. */
  crossY: number;
  crossZ: number;
}

/** A camera: where it is, what it looks at, where on the screen that sits (-1..1, right and up), the lens (vertical angle, degrees). */
export interface View {
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
  fov: number;
  /** The point that is sharp. */
  fx: number;
  fy: number;
  fz: number;
  sx: number;
  sy: number;
  /** How strongly what is out of focus blurs: the blur's radius far away, as a share of the picture's height. */
  blur: number;
}

export interface Shot {
  kind: ShotKind;
  curve: TimeCurve;
  /** The camera's move: one row of `TRACK` numbers for every 1/60 s on screen. */
  track: Float32Array;
  sx: number;
  sy: number;
  blur: number;
  /** How good the place is (0 is perfect), for the choice between shots and for the tests. */
  cost: number;
}

const HALF = SIM.pitch.length / 2;
const GOAL = SIM.goal;
const BALL_R = SIM.ball.radius;
const TRACK = 10;
const RATE = 60;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const ease = (t: number): number => {
  const x = clamp(t, 0, 1);
  return x * x * x * (x * (6 * x - 15) + 10);
};
const DEG = Math.PI / 180;
/** The lens (degrees) that shows `height` metres from top to bottom at `distance`. */
export const lensFor = (height: number, distance: number): number => (2 * Math.atan(height / 2 / distance)) / DEG;

/** The boards' foot, as a ring of points (they follow the stand's rounded rectangle). */
const BOARDS: [number, number][] = [];
for (let i = 0; i < 400; i++) {
  const p = seat((i / 400) * perimeter, -3.4, 0);
  BOARDS.push([p.x, -p.z]);
}
const BOARD_X = Math.max(...BOARDS.map((p) => p[0]));
const BOARD_Y = Math.max(...BOARDS.map((p) => p[1]));
const BOARD_TOP = 1.35;

// ------------------------------------------------------------------ bodies and obstacles

/** The parts of a body that can block a view or be walked into: from joint, to joint, radius (m). */
const LIMBS: readonly (readonly [number, number, number])[] = [
  [J.pelvis, J.neck, 0.18],
  [J.neck, J.head, 0.12],
  [J.hipL, J.kneeL, 0.1], [J.kneeL, J.ankleL, 0.07], [J.ankleL, J.toeL, 0.06],
  [J.hipR, J.kneeR, 0.1], [J.kneeR, J.ankleR, 0.07], [J.ankleR, J.toeR, 0.06],
  [J.shoulderL, J.elbowL, 0.06], [J.elbowL, J.wristL, 0.06],
  [J.shoulderR, J.elbowR, 0.06], [J.elbowR, J.wristR, 0.06],
];

/** Where every joint is drawn, a diving keeper's fall included (the same placing as `PlayerBodies`). */
export function drawnJoints(rig: DrawnRig, keeper: boolean, skel: Skeleton, fk: FkOutput): Float64Array {
  forwardKinematics(skel, rig.pose, fk);
  if (!keeper || !(rig.away || rig.lean > 0.001)) return fk.pos;
  const n = Math.hypot(rig.leanX, rig.leanY) || 1;
  const s = Math.sin(rig.lean / 2);
  const q = Float64Array.of((-rig.leanY / n) * s, (rig.leanX / n) * s, 0, Math.cos(rig.lean / 2));
  const p = fk.pos;
  const pz = SIM.keeper.standZ;
  for (let k = 0; k < p.length; k += 3) {
    rotateVec(p, k, q, 0, p[k]! - rig.fx, p[k + 1]! - rig.fy, p[k + 2]! - pz);
    p[k] = p[k]! + rig.fx + rig.shiftX;
    p[k + 1] = p[k + 1]! + rig.fy + rig.shiftY;
    p[k + 2] = p[k + 2]! + rig.mid;
  }
  return p;
}

/** The shortest way between the segments a-b and c-d (m); `out[0]` is how far along a-b it is (0..1). */
export function segmentGap(a: ArrayLike<number>, b: ArrayLike<number>, d: ArrayLike<number>, c0: number, d0: number, out?: number[]): number {
  const ux = b[0]! - a[0]!, uy = b[1]! - a[1]!, uz = b[2]! - a[2]!;
  const vx = d[d0]! - d[c0]!, vy = d[d0 + 1]! - d[c0 + 1]!, vz = d[d0 + 2]! - d[c0 + 2]!;
  const wx = a[0]! - d[c0]!, wy = a[1]! - d[c0 + 1]!, wz = a[2]! - d[c0 + 2]!;
  const uu = ux * ux + uy * uy + uz * uz, vv = vx * vx + vy * vy + vz * vz;
  const uv = ux * vx + uy * vy + uz * vz, uw = ux * wx + uy * wy + uz * wz, vw = vx * wx + vy * wy + vz * wz;
  const den = uu * vv - uv * uv;
  let s = den > 1e-9 ? clamp((uv * vw - vv * uw) / den, 0, 1) : 0;
  let t = vv > 1e-9 ? (uv * s + vw) / vv : 0;
  if (t < 0 || t > 1) {
    t = clamp(t, 0, 1);
    s = uu > 1e-9 ? clamp((uv * t - uw) / uu, 0, 1) : 0;
  }
  if (out) out[0] = s;
  return Math.hypot(wx + ux * s - vx * t, wy + uy * s - vy * t, wz + uz * s - vz * t);
}

/** The goal's posts, bar and braces at one end: pairs of ends and a radius. */
function frameBars(side: number): { line: Float64Array; r: number }[] {
  const y = GOAL.width / 2 + GOAL.post;
  const top = GOAL.height + GOAL.post;
  const x = side * HALF;
  const back = side * (HALF + GOAL.depth);
  const bar = (r: number, ...line: number[]) => ({ line: Float64Array.from(line), r });
  return [
    bar(GOAL.post, x, -y, 0, x, -y, top), bar(GOAL.post, x, y, 0, x, y, top), bar(GOAL.post, x, -y, top, x, y, top),
    bar(0.035, back, -y, 0, back, -y, top), bar(0.035, back, y, 0, back, y, top), bar(0.02, back, -y, GOAL.height, back, y, GOAL.height),
  ];
}
const BARS = [...frameBars(-1), ...frameBars(1)];

/** How much room a camera needs from a body, and from the goal's frame and net (m). */
export const CLEAR = { body: 0.75, frame: 0.3, ground: 0.22, boards: 0.35 } as const;

/** Why a camera cannot stand here ('' when it can): the fixed things of the stadium. Bodies are tested apart (they move). */
export function staticHit(p: ArrayLike<number>): '' | 'ground' | 'frame' | 'net' | 'boards' | 'stand' {
  const x = p[0]!, y = p[1]!, z = p[2]!;
  if (z < CLEAR.ground) return 'ground';
  for (const b of BARS) if (segmentGap(p, p, b.line, 0, 3) < b.r + CLEAR.frame) return 'frame';
  const m = CLEAR.frame;
  const ax = Math.abs(x);
  if (ax > HALF - 0.05 && ax < HALF + GOAL.depth + m && Math.abs(y) < GOAL.width / 2 + m && z < GOAL.height + m) return 'net';
  if (Math.abs(y) > BOARD_Y - 3) return 'stand'; // the near stand is cut away for a camera past this line
  if (ax > BOARD_X + 2.9) return 'stand';
  if (z < BOARD_TOP + CLEAR.boards && (ax > BOARD_X - CLEAR.boards || BOARDS.some((b) => Math.hypot(b[0] - x, b[1] - y) < CLEAR.boards))) return 'boards';
  return '';
}

/** Where everybody is at one moment, ready to be tested against. */
export interface Bodies {
  joints: Float64Array[];
  who: number[];
}

/** How close the nearest body is to a point (m, to its skin; negative inside). */
export function bodyGap(p: ArrayLike<number>, bodies: Bodies): number {
  let best = Infinity;
  for (const j of bodies.joints) {
    // (a limb reaches about 1.2 m from the hips, and nobody asks about anything further than 1.6 m)
    if (Math.hypot(j[0]! - p[0]!, j[1]! - p[1]!) > 3) continue;
    for (const [a, b, r] of LIMBS) best = Math.min(best, segmentGap(p, p, j, a * 3, b * 3) - r);
  }
  return best;
}

/**
 * How much of something (a ball of radius `r` at `to`) is hidden from a camera at `from`: 0 all in view, 1 covered. `own` is left out near
 * the thing itself: the foot that strikes the ball does not count as being in its way (`without`: he is left out altogether).
 */
export function hidden(from: ArrayLike<number>, to: ArrayLike<number>, r: number, bodies: Bodies, own = -1, without = false): number {
  let worst = 0;
  const at = [0];
  const len = Math.hypot(from[0]! - to[0]!, from[1]! - to[1]!, from[2]! - to[2]!);
  const test = (gap: number, thick: number): void => {
    if ((1 - at[0]!) * len < r + 0.02) return;
    // seen from the lens, something near hides more: compare at the thing's distance
    const near = clamp(at[0]!, 0.05, 1);
    worst = Math.max(worst, clamp((r + (thick - gap) / near) / (2 * r), 0, 1));
  };
  const dx = to[0]! - from[0]!, dy = to[1]! - from[1]!;
  const flat = dx * dx + dy * dy || 1e-9;
  for (let i = 0; i < bodies.joints.length; i++) {
    const j = bodies.joints[i]!;
    // first from above: whoever stands well off the line cannot be in the way
    const px = j[0]! - from[0]!, py = j[1]! - from[1]!;
    const s = clamp((px * dx + py * dy) / flat, 0, 1);
    if ((px - s * dx) ** 2 + (py - s * dy) ** 2 > (1.3 + r) ** 2) continue;
    for (const [a, b, thick] of LIMBS) {
      const gap = segmentGap(from, to, j, a * 3, b * 3, at);
      if (gap > thick + r) continue;
      if (bodies.who[i] === own && (without || (1 - at[0]!) * len < 0.5)) continue;
      test(gap, thick);
    }
  }
  for (const b of BARS) test(segmentGap(from, to, b.line, 0, 3, at), b.r);
  // over the boards, or through them
  if (Math.abs(from[0]!) > BOARD_X) {
    const t = (BOARD_X - Math.abs(from[0]!)) / (Math.abs(to[0]!) - Math.abs(from[0]!));
    if (from[2]! + (to[2]! - from[2]!) * t < BOARD_TOP + 0.1) worst = 1;
  }
  return worst;
}

// ------------------------------------------------------------------ the story

/** Reads the recording backwards from the goal: who struck it, from where, how. */
export function tellGoal(rec: Recorder, facts: GoalFacts): GoalStory {
  let first = facts.frame;
  while (first > rec.oldest && !rec.jumped(first)) first--;
  first = Math.min(facts.frame, rec.jumped(first) ? first : rec.oldest);
  const ball: V3 = [0, 0, 0];
  const p: V3 = [0, 0, 0];
  let contact = -1;
  for (let f = facts.frame; f > first; f--) {
    if (rec.kicker(f) >= 0) {
      contact = f;
      break;
    }
  }
  // no kick in the memory (a ball that went in off somebody, or was run over the line): where its way last bent sharply, or a little before
  if (contact < 0 || facts.frame - contact > 150) contact = lastBend(rec, first, facts.frame);
  contact = clamp(contact, first, facts.frame);
  rec.ballAt(Math.max(first, contact - 1), ball);
  rec.ballAt(Math.min(facts.frame, contact + 3), p);
  let dx = p[0] - ball[0];
  let dy = p[1] - ball[1];
  if (Math.hypot(dx, dy) < 0.05) {
    dx = facts.side * HALF - ball[0];
    dy = -ball[1];
  }
  const n = Math.hypot(dx, dy) || 1;
  const cross: V3 = [0, 0, 0];
  rec.ballAt(facts.frame, cross);
  return {
    ...facts,
    contact,
    first,
    ball,
    dirX: dx / n,
    dirY: dy / n,
    distance: Math.hypot(facts.side * HALF - ball[0], ball[1]),
    header: ball[2] > 1.1,
    hit: netHit(rec, facts),
    crossY: cross[1],
    crossZ: cross[2],
  };
}

/** The first frame after the line on which the ball is checked hard: the net has it. */
function netHit(rec: Recorder, facts: GoalFacts): number {
  const a: V3 = [0, 0, 0], b: V3 = [0, 0, 0], c: V3 = [0, 0, 0];
  for (let f = facts.frame + 1; f < Math.min(facts.last, facts.frame + 13); f++) {
    rec.ballAt(f - 1, a);
    rec.ballAt(f, b);
    rec.ballAt(f + 1, c);
    if (Math.hypot(c[0] - b[0], c[1] - b[1]) < 0.6 * Math.hypot(b[0] - a[0], b[1] - a[1])) return f;
  }
  return Math.min(facts.last, facts.frame + 10);
}

function lastBend(rec: Recorder, first: number, goal: number): number {
  const a: V3 = [0, 0, 0], b: V3 = [0, 0, 0], c: V3 = [0, 0, 0];
  for (let f = goal - 2; f > Math.max(first, goal - 150); f--) {
    rec.ballAt(f - 1, a);
    rec.ballAt(f, b);
    rec.ballAt(f + 1, c);
    // (along the ground only: a bounce is not a touch)
    if (Math.hypot(c[0] - 2 * b[0] + a[0], c[1] - 2 * b[1] + a[1]) > 0.07) return f;
  }
  return Math.max(first, goal - 30);
}

/** Which cameras tell this goal, in the order they are cut together. */
export function chooseShots(story: GoalStory): ShotKind[] {
  // the two goalmouth cameras take turns at closing, by how the ball went in: the far corner from beside the goal, the rest into the lens
  const across = Math.abs(story.crossY) > 2.2 && Math.sign(story.crossY) !== Math.sign(story.ball[1]);
  const close: [ShotKind, ShotKind] = across ? ['net', 'mouth'] : ['mouth', 'net'];
  if (story.ownGoal) return close;
  if (story.distance > 17) return ['strike', 'chase', close[1]];
  return ['strike', ...close];
}

// ------------------------------------------------------------------ making a shot

/** A list of points, one per 1/60 s on screen, smoothed both ways in time so it neither lags nor jerks. */
function smooth(points: Float64Array, width: number): Float64Array {
  let src = points;
  const n = points.length / 3;
  for (let pass = 0; pass < 3; pass++) {
    const out = new Float64Array(points.length);
    for (let k = 0; k < 3; k++) {
      let sum = 0;
      for (let i = -width; i <= width; i++) sum += src[clamp(i, 0, n - 1) * 3 + k]!;
      for (let i = 0; i < n; i++) {
        out[i * 3 + k] = sum / (2 * width + 1);
        sum += src[clamp(i + width + 1, 0, n - 1) * 3 + k]! - src[clamp(i - width, 0, n - 1) * 3 + k]!;
      }
    }
    src = out;
  }
  return src;
}

/** The fastest a lens may zoom (degrees per 1/60 s): quicker than this reads as a snap. It starts early rather than late. */
const ZOOM = 0.3;
function slowZoom(track: Float32Array): void {
  for (let i = track.length / TRACK - 2; i >= 0; i--) {
    const next = track[(i + 1) * TRACK + 6]!;
    track[i * TRACK + 6] = clamp(track[i * TRACK + 6]!, next - ZOOM, next + ZOOM);
  }
}

/** The fastest the camera turns on this track (radians per 1/60 s). Past about two and a half degrees a frame nobody can follow the ball. */
function fastestPan(track: Float32Array): number {
  let worst = 0;
  let last = NaN;
  for (let o = 0; o < track.length; o += TRACK) {
    const yaw = Math.atan2(track[o + 4]! - track[o + 1]!, track[o + 3]! - track[o]!);
    if (o > 0) worst = Math.max(worst, Math.abs(Math.atan2(Math.sin(yaw - last), Math.cos(yaw - last))));
    last = yaw;
  }
  return worst;
}

interface Place {
  off: V3;
  /** Added on over the length of the shot. */
  move: V3;
  fov: number;
  /** What this place costs before anything is tested: how far it is from the one we would like best. */
  taste: number;
}

interface Plan {
  kind: ShotKind;
  curve: TimeCurve;
  /** The frames that matter most, where the ball must be in view. */
  keys: number[];
  /** What the camera moves with, what it looks at and what is sharp: one point per 1/60 s on screen. */
  anchor: Float64Array;
  look: Float64Array;
  sharp: Float64Array;
  places: Place[];
  /** How much of the frame the look point sits away from the middle, and which way the picture should leave room. */
  lead: number;
  sy: number;
  blur: number;
  /** The zoom over the shot: the lens at the end against the one at the start. */
  zoom: number;
  /** Set when the lens follows what it looks at: the height (m) it tries to show there, and how hard it tries (0..1). */
  hold?: [number, number];
}

export class Director {
  private readonly frame: ReplayFrame;
  private readonly fk: FkOutput[];
  private readonly seen = new Map<number, Bodies>();

  constructor(
    private readonly rec: Recorder,
    private readonly skeletons: readonly Skeleton[],
    /** Reduced motion: the cameras stand still and only turn. */
    private readonly still = false,
  ) {
    this.frame = rec.frame();
    this.fk = skeletons.map((s) => makeFkOutput(s.count));
  }

  /** Where everybody is drawn at a moment. */
  bodies(moment: number): Bodies {
    const key = Math.round(moment * 2);
    let b = this.seen.get(key);
    if (!b) {
      this.rec.sample(key / 2, this.frame);
      b = { joints: [], who: [] };
      for (let i = 0; i < this.skeletons.length; i++) {
        const rig = this.frame.rigs[i];
        if (!rig?.live) continue;
        b.joints.push(drawnJoints(rig, this.rec.keeper(i, key / 2), this.skeletons[i]!, this.fk[i]!).slice());
        b.who.push(i);
      }
      this.seen.set(key, b);
    }
    return b;
  }

  /** The whole replay: the shots in order. Never empty. */
  direct(story: GoalStory): Shot[] {
    for (const step of this.plan(story)) if (step) return step;
    throw new Error('a plan ends with its shots');
  }

  /** The same in small pieces (a few places tried in each), so the page can spread the work over many frames. Gives null until the last piece. */
  *plan(story: GoalStory): Generator<Shot[] | null> {
    const shots: Shot[] = [];
    for (const kind of chooseShots(story)) {
      shots.push(yield* this.shoot(kind, story));
    }
    // a crowd round the scorer: if the moment of contact is covered from every place beside him, the one behind him may be clear
    if (shots[0]!.kind === 'strike' && shots[0]!.cost > 14 && !shots.some((s) => s.kind === 'chase')) {
      const other = yield* this.shoot('chase', story);
      if (other.cost < shots[0]!.cost - 0.8) shots[0] = other;
    }
    const good = shots.filter((s) => s.cost < 100);
    yield good.length >= 2 ? good : shots;
  }

  private *shoot(kind: ShotKind, story: GoalStory): Generator<null, Shot> {
    let best: Shot | null = null;
    // the run-up to a strike is shortened when somebody walks through the picture at the start of it
    const plans = kind === 'strike' ? [this.strike(story, 46), this.strike(story, 30), this.strike(story, 20)] : [this[kind](story)];
    let tried = 0;
    for (const [i, plan] of plans.entries()) {
      // the places we like best first; once one is good, the rest only have to be worse at something to be dropped
      for (const place of plan.places.sort((a, b) => a.taste - b.taste)) {
        const extra = 0.35 * i;
        const limit = best ? best.cost - extra : Infinity;
        if (place.taste >= limit) break;
        const shot = this.lay(plan, place, story, limit);
        shot.cost += extra;
        if (!best || shot.cost < best.cost) best = shot;
        if (++tried % 3 === 0) yield null;
      }
    }
    return best!;
  }

  private series(curve: TimeCurve, width: number, at: (frame: number, out: V3) => void): Float64Array {
    const n = Math.ceil(curve.duration * RATE) + 1;
    const out = new Float64Array(n * 3);
    const p: V3 = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      at(curve.at(i / RATE), p);
      out.set(p, i * 3);
    }
    return width > 0 ? smooth(out, width) : out;
  }

  /** The track of one camera place, and what it costs. */
  private lay(plan: Plan, place: Place, story: GoalStory, limit: number): Shot {
    const n = plan.anchor.length / 3;
    const track = new Float32Array(n * TRACK);
    for (let i = 0; i < n; i++) {
      const t = this.still ? 0.5 : ease(i / (n - 1));
      const o = i * TRACK;
      for (let k = 0; k < 3; k++) {
        track[o + k] = plan.anchor[(this.still ? n >> 1 : i) * 3 + k]! + place.off[k]! + place.move[k]! * t;
        track[o + 3 + k] = plan.look[i * 3 + k]!;
      }
      let fov = place.fov * (1 + (plan.zoom - 1) * t);
      if (plan.hold) {
        const far = Math.hypot(track[o + 3]! - track[o]!, track[o + 4]! - track[o + 1]!, track[o + 5]! - track[o + 2]!);
        fov += (clamp(lensFor(plan.hold[0], far), 13, 50) - fov) * plan.hold[1];
      }
      track[o + 6] = fov;
      for (let k = 0; k < 3; k++) track[o + 7 + k] = plan.sharp[i * 3 + k]!;
    }
    if (plan.hold) slowZoom(track);
    const shot: Shot = { kind: plan.kind, curve: plan.curve, track, sx: 0, sy: plan.sy, blur: plan.blur, cost: place.taste };
    shot.sx = -plan.lead * this.screenWay(shot, story);
    shot.cost += 60 * Math.max(0, fastestPan(track) - 0.04) + this.judge(shot, plan, story, limit - place.taste);
    return shot;
  }

  /** Which way the ball goes across the picture: 1 to the right, -1 to the left, less when it comes at the lens or away from it. */
  private screenWay(shot: Shot, story: GoalStory): number {
    const u = shot.curve.when(shot.kind === 'strike' || shot.kind === 'chase' ? story.contact : story.frame);
    const v = viewAt(shot, u);
    const d = Math.hypot(v.tx - v.x, v.ty - v.y) || 1;
    const right = ((v.ty - v.y) * story.dirX - (v.tx - v.x) * story.dirY) / d;
    return clamp(right * 1.6, -1, 1);
  }

  /** What is wrong with a place. Gives up as soon as it is past `limit`: another place is better already. */
  private judge(shot: Shot, plan: Plan, story: GoalStory, limit: number): number {
    const ball: V3 = [0, 0, 0];
    const chest: V3 = [0, 0, 0];
    const cam: V3 = [0, 0, 0];
    let cost = 0;
    const moments: [number, number][] = [];
    const n = 11;
    for (const k of plan.keys) for (const d of [0, -3, 3]) moments.push([k + d, 4]);
    for (let i = 0; i <= n; i++) moments.push([shot.curve.at((shot.curve.duration * i) / n), 1]);
    for (const [frame, weight] of moments) {
      if (cost >= limit) return cost;
      const v = viewAt(shot, shot.curve.when(frame));
      cam[0] = v.x;
      cam[1] = v.y;
      cam[2] = v.z;
      if (staticHit(cam)) return 1000;
      const bodies = this.bodies(frame);
      const gap = bodyGap(cam, bodies);
      if (gap < CLEAR.body) return 500 - gap;
      // somebody's back filling the picture is as bad as one in the way of the ball
      if (gap < 1.6) cost += weight * 0.8 * (1.6 - gap);
      this.rec.ballAt(frame, ball);
      cost += weight * 1.6 * hidden(cam, ball, BALL_R, bodies, shot.kind === 'strike' || shot.kind === 'chase' ? story.scorer : -1);
      const s = project(v, 16 / 9, ball);
      // a big blurred body beside the ball pulls the eye away from it
      for (let i = 0; i < bodies.joints.length; i++) {
        if (bodies.who[i] === story.scorer && shot.kind !== 'mouth' && shot.kind !== 'net') continue;
        const b = project(v, 16 / 9, bodies.joints[i]!.subarray(J.pelvis * 3, J.pelvis * 3 + 3));
        if (b[2] > 0.3 && b[2] < s[2] * 0.85 && Math.abs(b[0] - s[0]) < 0.45) cost += weight * 0.22 * clamp(1.9 / (2 * b[2] * Math.tan((v.fov * DEG) / 2)) - 0.45, 0, 1);
      }
      const off = Math.max(Math.abs(s[0]) - 0.8, Math.abs(s[1]) - 0.8, 0);
      if (s[2] <= 0 || off > 0) cost += weight * (s[2] <= 0 ? 4 : Math.min(4, 6 * off));
      if (shot.kind === 'strike' && story.scorer >= 0) {
        this.rec.hipsAt(story.scorer, frame, chest);
        chest[2] += 0.4;
        cost += weight * 1.8 * hidden(cam, chest, 0.2, bodies, story.scorer, true);
      }
    }
    return cost;
  }

  // ------------------------------------------------------------------ the four cameras

  private strike(s: GoalStory, runUp: number): Plan {
    const rec = this.rec;
    const c = s.contact;
    const from = Math.max(s.first, c - runUp);
    const to = Math.min(s.last, Math.max(c + 12, Math.min(c + 17, s.frame + 8)));
    const curve = new TimeCurve(speedKeys({ at: from, rate: 0.95 }, { at: c - 22, rate: 0.6 }, { at: c - 8, rate: 0.25 }, { at: c + 8, rate: 0.22 }, { at: to, rate: 0.3 }));
    const who = s.scorer;
    const body = (f: number, out: V3) => {
      if (who >= 0) rec.hipsAt(who, f, out);
      else out.splice(0, 3, ...s.ball);
      out[2] = 0;
    };
    const ball: V3 = [0, 0, 0];
    const anchor = this.series(curve, 14, body);
    const z = s.header ? 1.35 : 0.8;
    const look = this.series(curve, 7, (f, out) => {
      body(f, out);
      rec.ballAt(f, ball);
      // the ball pulls the frame with it, but not out of reach of the man who struck it
      const d = Math.hypot(ball[0] - out[0], ball[1] - out[1]) || 1;
      const pull = Math.min(0.4 * d, 0.8) / d;
      out[0] += (ball[0] - out[0]) * pull;
      out[1] += (ball[1] - out[1]) * pull;
      out[2] = z;
    });
    // sharp on the man, reaching for the ball as it leaves him
    const sharp = this.series(curve, 5, (f, out) => {
      body(f, out);
      rec.ballAt(f, ball);
      const d = Math.hypot(ball[0] - out[0], ball[1] - out[1]) || 1;
      const pull = Math.min(0.4 * d, 0.45) / d;
      out[0] += (ball[0] - out[0]) * pull;
      out[1] += (ball[1] - out[1]) * pull;
      out[2] = 0.9;
    });
    const places: Place[] = [];
    const yaw = Math.atan2(s.dirY, s.dirX);
    for (const sign of [-1, 1]) for (const deg of [26, 42, 58, 74, 95, 118, 140]) for (const r of [3.4, 4.2, 5, 6.2]) for (const h of s.header ? [1.1, 1.6, 2.4] : [0.42, 0.75, 1.15, 1.7, 2.5]) {
      const a = yaw + sign * deg * DEG;
      const dir: V3 = [Math.cos(a), Math.sin(a), 0];
      places.push({
        off: [dir[0] * r, dir[1] * r, h],
        move: [-dir[0] * 0.35, -dir[1] * 0.35, 0],
        fov: lensFor(2.5, r),
        taste: 0.012 * Math.abs(deg - 62) + 0.25 * Math.abs(r - 4.8) + 0.5 * Math.abs(h - (s.header ? 1.6 : 0.6)),
      });
    }
    return { kind: 'strike', curve, keys: [c], anchor, look, sharp, places, lead: 0.17, sy: 0.02, blur: 0.024, zoom: 0.95 };
  }

  private chase(s: GoalStory): Plan {
    const rec = this.rec;
    const c = s.contact;
    const g = s.frame;
    const from = Math.max(s.first, c - 14);
    const to = Math.min(s.last, g + 12);
    const make = (mid: number) => new TimeCurve(speedKeys({ at: from, rate: 0.5 }, { at: c - 2, rate: 0.3 }, { at: c + 7, rate: 0.35 }, { at: (c + g) / 2, rate: mid }, { at: g - 5, rate: 0.3 }, { at: to, rate: 0.3 }));
    // the middle of a long flight runs faster, a short one slower, so the shot lasts about three seconds
    let lo = 0.3;
    let hi = 1.1;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      if (make(mid).duration > 3.1) lo = mid;
      else hi = mid;
    }
    const curve = make((lo + hi) / 2);
    const way = Math.max(0, Math.min(13, s.distance * 0.55));
    const anchor = this.series(curve, 10, (f, out) => {
      const t = ease((f - c + 4) / Math.max(1, g - c + 4));
      out[0] = s.ball[0] + s.dirX * way * t;
      out[1] = s.ball[1] + s.dirY * way * t;
      out[2] = 0;
    });
    const gx = s.side * HALF;
    const look = this.series(curve, 12, (f, out) => {
      rec.ballAt(f, out);
      out[0] += (gx - out[0]) * 0.22;
      out[1] += (s.crossY * 0.6 - out[1]) * 0.22;
      out[2] = out[2] * 0.7 + 0.35;
    });
    const sharp = this.series(curve, 8, (f, out) => rec.ballAt(f, out));
    const places: Place[] = [];
    for (const side of [-1, 1]) for (const wide of [0.95, 1.5, 2.2]) for (const back of [2.8, 3.8, 5]) for (const h of [0.7, 1.35, 2.1]) {
      places.push({
        off: [-s.dirX * back - s.dirY * side * wide, -s.dirY * back + s.dirX * side * wide, h],
        move: [0, 0, 0.25],
        fov: 34,
        taste: 0.3 * Math.abs(wide - 1.5) + 0.2 * Math.abs(back - 3.8) + 0.3 * Math.abs(h - 1.2),
      });
    }
    return { kind: 'chase', curve, keys: [c + 4, g], anchor, look, sharp, places, lead: 0.12, sy: -0.06, blur: 0.02, zoom: 0.8, hold: [4.6, 0.6] };
  }

  private goalCurve(s: GoalStory, before: number): TimeCurve {
    const g = s.frame;
    const from = Math.max(s.first, g - before);
    const to = Math.min(s.last, s.hit + 15);
    return new TimeCurve(speedKeys({ at: from, rate: 0.9 }, { at: g - 10, rate: 0.42 }, { at: g - 3, rate: 0.25 }, { at: s.hit + 6, rate: 0.23 }, { at: to, rate: 0.45 }));
  }

  private mouth(s: GoalStory): Plan {
    const rec = this.rec;
    const curve = this.goalCurve(s, 32);
    const gx = s.side * HALF;
    const anchor = this.series(curve, 0, (_f, out) => {
      out[0] = gx;
      out[1] = 0;
      out[2] = 0;
    });
    const look = this.series(curve, 9, (f, out) => {
      rec.ballAt(f, out);
      // before the ball arrives the frame already waits near the goal
      const approach = clamp((s.frame - f) / 36, 0, 1);
      const t = approach * approach * (3 - 2 * approach);
      out[0] += (gx - out[0]) * 0.45 * t;
      out[1] += (s.crossY * 0.8 - out[1]) * 0.45 * t;
      out[2] = out[2] * 0.6 + 0.42;
    });
    const sharp = this.series(curve, 5, (f, out) => rec.ballAt(f, out));
    const places: Place[] = [];
    const near = Math.sign(s.crossY || 1);
    for (const side of [-1, 1]) for (const wide of [1.4, 2.4, 3.6]) for (const o of [-2.6, -1.3, -0.5, 0.6]) for (const h of [0.3, 0.7, 1.4]) {
      const y = side * (GOAL.width / 2 + wide);
      const d = Math.hypot(y - s.crossY, o);
      places.push({
        off: [s.side * o, y, h],
        move: [0, -side * 0.41, 0.09],
        fov: clamp(lensFor(3.1, d), 20, 46),
        taste: 0.12 * Math.abs(d - 5.5) + (o > 0 ? 0.5 : 0) + 0.35 * Math.abs(h - 0.5) + (side === near ? 0.15 : 0),
      });
    }
    return { kind: 'mouth', curve, keys: [s.frame, s.hit], anchor, look, sharp, places, lead: 0.2, sy: -0.08, blur: 0.022, zoom: 0.96, hold: [2.9, 0.65] };
  }

  private net(s: GoalStory): Plan {
    const rec = this.rec;
    const curve = this.goalCurve(s, 36);
    const gx = s.side * (HALF + GOAL.depth);
    const anchor = this.series(curve, 0, (_f, out) => {
      out[0] = gx;
      out[1] = s.crossY;
      out[2] = 0;
    });
    const look = this.series(curve, 10, (f, out) => {
      rec.ballAt(f, out);
      out[2] = out[2] * 0.7 + 0.35;
    });
    const sharp = this.series(curve, 6, (f, out) => rec.ballAt(f, out));
    const places: Place[] = [];
    // on the grass behind the net, or up behind the boards with a longer lens
    for (const y of [-3, -2, -1, 1, 2, 3]) for (const [b, h] of [[1.1, 0.45], [1.1, 1.1], [2.1, 0.6], [2.1, 1.3], [5.2, 3.1]] as const) {
      const far = b > 3;
      places.push({
        off: [s.side * b, y, h],
        move: [0, -y * 0.14, 0],
        fov: far ? 24 : 44,
        taste: (far ? 0.9 : 0) + 0.15 * Math.abs(Math.abs(y) - 2) + 0.2 * Math.abs(b - 2.1) * (far ? 0 : 1) + (Math.abs(s.crossY + y) > GOAL.width / 2 + 0.6 ? 0.6 : 0),
      });
    }
    return { kind: 'net', curve, keys: [s.frame - 4, s.hit], anchor, look, sharp, places, lead: 0.16, sy: -0.05, blur: 0.02, zoom: 0.96, hold: [2.7, 0.5] };
  }
}

// ------------------------------------------------------------------ reading a shot

/** The camera `u` seconds into a shot. */
export function viewAt(shot: Shot, u: number, out?: View): View {
  const n = shot.track.length / TRACK;
  const x = clamp(u * RATE, 0, n - 1);
  const i = Math.min(n - 2, Math.floor(x));
  const t = x - i;
  const g = (k: number) => shot.track[i * TRACK + k]! * (1 - t) + shot.track[(i + 1) * TRACK + k]! * t;
  const v = out ?? ({} as View);
  v.x = g(0);
  v.y = g(1);
  v.z = g(2);
  v.tx = g(3);
  v.ty = g(4);
  v.tz = g(5);
  v.fov = g(6);
  v.fx = g(7);
  v.fy = g(8);
  v.fz = g(9);
  v.sx = shot.sx;
  v.sy = shot.sy;
  v.blur = shot.blur;
  return v;
}

/** Which way the camera points: yaw (from +x towards +y) and pitch (up), so that the look point lands at (sx, sy) of the picture. */
export function aim(v: View, aspect: number): { yaw: number; pitch: number } {
  const dx = v.tx - v.x, dy = v.ty - v.y, dz = v.tz - v.z;
  const half = Math.tan((v.fov * DEG) / 2);
  return { yaw: Math.atan2(dy, dx) + Math.atan(v.sx * half * aspect), pitch: Math.atan2(dz, Math.hypot(dx, dy)) - Math.atan(v.sy * half) };
}

/** Where a point lands in the picture: right and up (-1..1 inside), and how far in front of the camera it is (m). */
export function project(v: View, aspect: number, p: ArrayLike<number>): [number, number, number] {
  const { yaw, pitch } = aim(v, aspect);
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const dx = p[0]! - v.x, dy = p[1]! - v.y, dz = p[2]! - v.z;
  const ahead = dx * cy + dy * sy;
  const depth = ahead * cp + dz * sp;
  const half = Math.tan((v.fov * DEG) / 2);
  return [(dx * sy - dy * cy) / (depth * half * aspect), (dz * cp - ahead * sp) / (depth * half), depth];
}

/**
 * A hand on the camera: a slow drift of a fraction of a degree in yaw and pitch (radians, into `out`), less on a long lens. Made of sines,
 * so it is the same every time and has no jump.
 */
export function handheld(u: number, fov: number, seed: number, out: { yaw: number; pitch: number }): void {
  const k = 0.0042 * (fov / 30);
  out.yaw = k * (0.6 * Math.sin(1.7 * u + seed) + 0.3 * Math.sin(3.9 * u + 2.1 * seed) + 0.1 * Math.sin(8.3 * u + seed));
  out.pitch = k * (0.5 * Math.sin(1.3 * u + 1.7 * seed) + 0.35 * Math.sin(3.1 * u + seed) + 0.12 * Math.sin(7.1 * u + 3 * seed));
}

// ------------------------------------------------------------------ the scorer runs off

/** Where the close camera stands for the celebration: the way round him (rad, from +x), how far off and how high. */
export interface ScorerPlace {
  round: number;
  away: number;
  height: number;
}

/**
 * Picks the side for the close camera on the scorer. What comes next is not recorded yet, so everybody is moved on along his own way for a
 * second and a half, and the place from which he stays in view the longest wins. With `current` (the camera is already filming) it only looks a
 * little to each side of where it is.
 */
export function scorerPlace(director: Director, rec: Recorder, moment: number, who: number, facing: number, current?: ScorerPlace): ScorerPlace {
  const everybody = director.bodies(moment);
  const centre: V3 = [0, 0, 0];
  rec.hipsAt(who, moment, centre);
  const close = everybody.joints.map((j) => Math.hypot(j[0]! - centre[0], j[1]! - centre[1]) < 14);
  const now: Bodies = { joints: everybody.joints.filter((_, i) => close[i]), who: everybody.who.filter((_, i) => close[i]) };
  const before: V3 = [0, 0, 0];
  const at: V3 = [0, 0, 0];
  const speed = now.who.map((i) => {
    rec.hipsAt(i, moment - 8, before);
    rec.hipsAt(i, moment, at);
    return [((at[0] - before[0]) * 60) / 8, ((at[1] - before[1]) * 60) / 8] as const;
  });
  const me = now.who.indexOf(who);
  rec.hipsAt(who, moment, at);
  const start: V3 = [...at];
  const v = speed[me] ?? [0, 0];
  let best: ScorerPlace = current ?? { round: facing + 0.5, away: 5.5, height: 1.2 };
  let least = Infinity;
  const tries: [ScorerPlace, number][] = [];
  if (current) {
    // already filming: stay, or drift round him a little when somebody is about to walk into the picture
    for (const deg of [0, -18, 18, -36, 36, -54, 54]) for (const up of [0, 0.5]) tries.push([{ round: current.round + deg * DEG, away: current.away, height: Math.min(1.9, current.height + up) }, 0.012 * Math.abs(deg) + 0.4 * up]);
  } else {
    for (const deg of [-68, -50, -32, -16, 16, 32, 50, 68]) for (const away of [3.9, 4.9]) for (const height of [0.85, 1.5])
      tries.push([{ round: facing + deg * DEG, away, height }, 0.006 * Math.abs(Math.abs(deg) - 32) + 0.1 * Math.abs(away - 4.9) + (height > 1 ? 0.1 : 0)]);
  }
  for (const [place, taste] of tries) {
    const { round, away, height } = place;
    let cost = taste;
    for (const t of current ? [0.1, 0.35, 0.6, 0.9, 1.2] : [0, 0.4, 0.8, 1.2, 1.5]) {
      const moved: Bodies = { joints: [], who: [] };
      now.joints.forEach((j, i) => {
        if (i === me) return;
        const q = j.slice();
        for (let k = 0; k < q.length; k += 3) {
          q[k] = q[k]! + speed[i]![0] * t;
          q[k + 1] = q[k + 1]! + speed[i]![1] * t;
        }
        moved.joints.push(q);
        moved.who.push(now.who[i]!);
      });
      const chest: V3 = [start[0] + v[0] * t, start[1] + v[1] * t, 1.35];
      const cam: V3 = [chest[0] + Math.cos(round) * away, chest[1] + Math.sin(round) * away, height];
      if (staticHit(cam)) cost += 8;
      const gap = bodyGap(cam, moved);
      if (gap < 1.4) cost += 3 * (1.4 - gap);
      cost += 1.5 * hidden(cam, chest, 0.25, moved);
    }
    if (cost < least) {
      least = cost;
      best = place;
    }
  }
  return best;
}
