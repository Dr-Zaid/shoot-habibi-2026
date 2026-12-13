/**
 * The camera of a penalty and of a free kick near goal: an eased move from the match camera to a low place behind the kicker, and back once the
 * ball is struck, with the ball in the picture all the way. Pure: simulation axes, seconds, no three.js, so the tests can look through it.
 *
 * - It stands over head height and looks down the line from the ball to the middle of the goal, so nobody can stand in the lens and the goal,
 *   the keeper and the wall show over the kicker's head. The lens is as long as it can be with his feet and the crossbar both in it.
 * - A person in goal (against the computer) gets it nearer and more to the side, where the kicker's hips and kicking leg read. It stays on the
 *   kicker's side of the ball because the simulation turns his tilt into a dive as seen from there (`FK.diveView`): right is right on the screen.
 * - Beside the line it stands on the touchline's side of the ball, or on the other when men are in the way there; from the moment the kicker is ready it stays.
 */
import { SIM } from '../sim/config';

export interface CameraPlace {
  x: number;
  y: number;
  z: number;
  /** The point it looks at, and the lens (degrees, up and down, at 16 to 9). */
  tx: number;
  ty: number;
  tz: number;
  fov: number;
}

export const LOW = {
  /** Seconds to go down behind him, how long it stays after the strike (penalty, free kick), and to come back up. */
  in: 1.3,
  stay: { penalty: 0.5, freeKick: 0.85 },
  out: 1.35,
  /** Height (m): over every head. Behind the ball, and beside the line (m), from near to far. */
  height: [2.45, 2.75],
  back: [6.6, 8.4],
  beside: 0.95,
  /** The keeper's reading view. */
  readBack: 5.2,
  readBeside: 2.1,
} as const;

const L = SIM.pitch.length / 2;
const W = SIM.pitch.width / 2;
const DEG = Math.PI / 180;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => ((x) => x * x * (3 - 2 * x))(clamp(t, 0, 1));

/** The low place for a ball at (bx, by) and the goal at the end `goalSide`. `beside`: how far to the kicker's right of the line it stands (m). */
export function lowPlace(bx: number, by: number, goalSide: -1 | 1, beside: number, read = false): CameraPlace {
  const gx = goalSide * L;
  const d = Math.hypot(gx - bx, by) || 1;
  const dx = (gx - bx) / d;
  const dy = -by / d;
  const far = clamp((d - 11) / 17, 0, 1);
  const back = read ? LOW.readBack : lerp(LOW.back[0], LOW.back[1], far);
  const z = lerp(LOW.height[0], LOW.height[1], far);
  // (his right is (dy, -dx); the stands are behind the lines)
  const x = clamp(bx - dx * back + dy * beside, -L - 2, L + 2);
  const y = clamp(by - dy * back - dx * beside, -W - 2.2, W + 2.2);
  // from his boots to a little over the bar
  const feet = Math.atan2(z, Math.hypot(bx - x, by - y) - 0.35);
  const bar = Math.atan2(SIM.goal.height - z, Math.hypot(gx - x, y));
  const fov = clamp(((feet + bar) / DEG) * 1.1 + 5.5, 25, 38);
  const pitch = (bar - feet) / 2 + 2.2 * DEG;
  // between him and the goal, nearer the goal
  const toGoal = Math.atan2(0 - y, gx - x);
  const toBall = Math.atan2(by - y, bx - x);
  let turn = toBall - toGoal;
  turn -= 2 * Math.PI * Math.round(turn / (2 * Math.PI));
  const yaw = toGoal + turn * (read ? 0.5 : 0.3);
  const reach = Math.hypot(gx - x, y);
  return { x, y, z, tx: x + Math.cos(yaw) * reach, ty: y + Math.sin(yaw) * reach, tz: z + Math.tan(pitch) * reach, fov };
}

/** Where a point lands in the picture of `c`: right and up (-1..1 is inside), and how far in front of it (m). The same sums as the page's camera. */
export function throughLens(c: CameraPlace, aspect: number, x: number, y: number, z: number): { right: number; up: number; ahead: number } {
  const yaw = Math.atan2(c.ty - c.y, c.tx - c.x);
  const pitch = Math.atan2(c.tz - c.z, Math.hypot(c.tx - c.x, c.ty - c.y));
  const px = x - c.x, py = y - c.y, pz = z - c.z;
  const level = px * Math.cos(yaw) + py * Math.sin(yaw);
  const ahead = level * Math.cos(pitch) + pz * Math.sin(pitch);
  const half = Math.tan((lensFov(c.fov, aspect) * DEG) / 2);
  return { right: (px * Math.sin(yaw) - py * Math.cos(yaw)) / (ahead * half * aspect), up: (pz * Math.cos(pitch) - level * Math.sin(pitch)) / (ahead * half), ahead };
}

/** A narrow window widens the lens, as the match camera does. */
export const lensFov = (fov: number, aspect: number): number => (aspect < 1.6 ? fov * (1.6 / aspect) ** 0.7 : fov);

/** Men between the lens and the goal, near enough to fill the picture: what a side of the ball costs. */
function inTheWay(c: CameraPlace, men: readonly { x: number; y: number }[]): number {
  const yaw = Math.atan2(c.ty - c.y, c.tx - c.x);
  let cost = 0;
  for (const p of men) {
    const ahead = (p.x - c.x) * Math.cos(yaw) + (p.y - c.y) * Math.sin(yaw);
    const across = Math.abs((p.x - c.x) * Math.sin(yaw) - (p.y - c.y) * Math.cos(yaw));
    if (ahead > 0.2 && ahead < 7 && across < 0.5 + ahead * 0.35) cost += 1 / (0.6 + ahead);
  }
  return cost;
}

/** What the camera is told about the restart (a part of `SetPieceView`). `ready`: he stands at the ball. */
export interface LowSubject {
  kind: 'penalty' | 'freeKick';
  goalSide: -1 | 1;
  ballX: number;
  ballY: number;
  taker: number;
  takerHuman: number;
  keeperHuman: number;
  ready: boolean;
}

export class SetPieceCamera {
  /** 0 the match camera, 1 low behind the kicker. */
  weight = 0;
  private t = 0;
  private subject: LowSubject | null = null;
  private struck = -1;
  private side = 1;
  private beside = 1;
  private follow = 0;
  private readonly out: CameraPlace = { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0, fov: 35 };

  /** `still`: a person who wants little motion gets a cut instead of the move. */
  constructor(private readonly still = false) {}

  /** Back to the match camera at once. */
  clear(): void {
    this.subject = null;
    this.weight = this.t = this.follow = 0;
    this.struck = -1;
  }

  /**
   * One frame: `now` the restart being taken (null: none), `taken` that the last one ended with the taker's kick, `match` where the match camera
   * wants to be. Returns the place to look from, or null when that is the match camera's own.
   */
  frame(dt: number, now: LowSubject | null, taken: boolean, ball: { x: number; y: number; z: number }, men: readonly { x: number; y: number; active: boolean }[], match: CameraPlace, aspect: number): CameraPlace | null {
    if (now) {
      if (!this.subject || this.subject.taker !== now.taker || this.subject.ballX !== now.ballX || this.struck >= 0) {
        this.side = this.bestSide(now, men, 0);
        this.beside = this.side;
        this.follow = 0;
      }
      this.subject = { kind: now.kind, goalSide: now.goalSide, ballX: now.ballX, ballY: now.ballY, taker: now.taker, takerHuman: now.takerHuman, keeperHuman: now.keeperHuman, ready: now.ready };
      this.struck = -1;
    } else if (this.subject && this.struck < 0) this.struck = taken ? 0 : 99;
    const s = this.subject;
    if (!s) return null;

    const down = this.struck < 0 || this.struck < LOW.stay[s.kind];
    if (this.struck >= 0) this.struck += dt;
    this.t = this.still ? (down ? 1 : 0) : clamp(this.t + (down ? dt / LOW.in : -dt / LOW.out), 0, 1);
    this.weight = smooth(this.t);
    if (this.t <= 0 && !down) {
      this.clear();
      return null;
    }
    // it steps across when men come to stand in front of it, until he is at the ball
    if (this.struck < 0 && !s.ready) this.side = this.bestSide(s, men, this.side);
    this.beside += (this.side - this.beside) * (1 - Math.exp(-dt * 3));
    const read = s.keeperHuman >= 0 && s.takerHuman < 0;
    const low = lowPlace(s.ballX, s.ballY, s.goalSide, this.beside * (read ? LOW.readBeside : LOW.beside), read);
    const o = this.out;
    const w = this.weight;
    for (const k of ['x', 'y', 'z', 'tx', 'ty', 'tz', 'fov'] as const) o[k] = lerp(match[k], low[k], w);
    if (this.struck >= 0) {
      // the eyes go with the ball
      this.follow += (0.55 - this.follow) * (1 - Math.exp(-dt * 5));
      const f = this.follow * w;
      o.tx = lerp(o.tx, ball.x, f);
      o.ty = lerp(o.ty, ball.y, f);
      o.tz = lerp(o.tz, ball.z, f);
    }
    this.keepIn(o, ball, aspect);
    return o;
  }

  /** The ball never leaves the picture: the camera turns to it by as much as that takes. */
  private keepIn(o: CameraPlace, ball: { x: number; y: number; z: number }, aspect: number): void {
    const seen = (): boolean => {
      const p = throughLens(o, aspect, ball.x, ball.y, ball.z);
      return p.ahead > 0.3 && Math.abs(p.right) < 0.86 && Math.abs(p.up) < 0.86;
    };
    if (seen()) return;
    const { tx, ty, tz } = o;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 9; i++) {
      const m = (lo + hi) / 2;
      o.tx = lerp(tx, ball.x, m);
      o.ty = lerp(ty, ball.y, m);
      o.tz = lerp(tz, ball.z, m);
      if (seen()) hi = m;
      else lo = m;
    }
    o.tx = lerp(tx, ball.x, hi);
    o.ty = lerp(ty, ball.y, hi);
    o.tz = lerp(tz, ball.z, hi);
  }

  private bestSide(s: LowSubject, men: readonly { x: number; y: number; active: boolean }[], now: number): number {
    const others = men.filter((p, i) => p.active && i !== s.taker);
    const read = s.keeperHuman >= 0 && s.takerHuman < 0;
    // (to his right is towards the touchline when he attacks +x from the right half, and so on round)
    const outside = s.ballY * s.goalSide > 0.5 ? -1 : 1;
    let best = now || outside;
    let cost = Infinity;
    for (const side of [1, -1]) {
      const c = inTheWay(lowPlace(s.ballX, s.ballY, s.goalSide, side * (read ? LOW.readBeside : LOW.beside), read), others) - (side === now ? 0.4 : 0) - (side === outside ? 0.3 : 0);
      if (c < cost - 1e-9) {
        cost = c;
        best = side;
      }
    }
    return best;
  }
}
