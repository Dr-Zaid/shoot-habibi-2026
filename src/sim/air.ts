/**
 * The ball in the air (Track P, step 1 of the mechanics): the sums behind headers, chest and thigh control and volleys. Pure: no
 * three.js, no browser, no clock, no generator. The world (src/sim/world.ts) owns the state and the touch; the computer and the pass
 * assist plan with the same functions, so what they expect is what the world does.
 *
 *  - The jump: a man of heading rating r leaves the ground with the speed that takes his feet `jumpHeight(r)` up (research 10.9), after a
 *    short countermovement. He jumps only as high as the ball needs, timed so the top of the jump is the touch.
 *  - The plan (`planAir`): the ball's own flight played ahead (`BallPath`), the first sample at which one of the parts asked for can meet it
 *    where he can be by then. A head meets a ball from a stoop below his head up to the top of his jump; a foot from just off the ground to
 *    hip height; chest and thigh in their bands.
 *  - The touch (`airVelocity`): where the ball goes, by what he meant, his rating, the ball's speed into him and how well he timed it.
 *    The scatter comes from `noise`, a hash of the step and the man: the same match always replays the same, and no generator is drawn from.
 */
import { SIM } from './config';
import type { BallPath } from './ballphysics';
import { curve } from './body';

const A = SIM.air;
const G = SIM.ball.gravity;
const DT = SIM.dt;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** The part of him that meets the ball. */
export type AirKind = 'header' | 'volley' | 'chest' | 'thigh';
/** What he means to do with it: the button he let go (a kick's kind), or a cushion ('control', no button). */
export type AirIntent = 'shoot' | 'pass' | 'through' | 'long' | 'control';

/** How high his feet get off the ground at the top of his best jump (m), by heading rating. */
export function jumpHeight(heading: number): number {
  return curve(heading, A.jump.lo, A.jump.mid, A.jump.hi);
}

/** The height (m) of the middle of his head standing, of a man this tall. */
export function headHeight(height: number): number {
  return SIM.body.head * height;
}

/** Seconds from leaving the ground to the top of a jump that takes the feet `lift` metres up. */
export function riseSeconds(lift: number): number {
  return lift > 0 ? Math.sqrt((2 * lift) / G) : 0;
}

/** The lift (m) a jump that peaks at `apex` has `t` seconds after leaving the ground (never below 0). */
export function liftAt(apex: number, t: number): number {
  if (apex <= 0 || t <= 0) return 0;
  const v = Math.sqrt(2 * G * apex);
  return Math.max(0, v * t - 0.5 * G * t * t);
}

/** How long (s) a jump that peaks at `apex` keeps the feet off the ground. */
export function flightSeconds(apex: number): number {
  return 2 * riseSeconds(apex);
}

/** A number from -1 to 1 that depends only on its three arguments: the touch's scatter, the same every time the match is played. */
export function noise(a: number, b: number, c: number): number {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(c | 0, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h ^= h >>> 16;
  h = Math.imul(h ^ (h >>> 7), 2246822519 | 0);
  h ^= h >>> 15;
  return ((h >>> 0) / 4294967296) * 2 - 1;
}

/** A bell-shaped number (about one standard deviation 0.58, never beyond 1.5) from three hashes. */
export function bell(a: number, b: number): number {
  return (noise(a, b, 11) + noise(a, b, 23) + noise(a, b, 37)) / 2;
}

/** Who is planning: where he is, how he moves, his size and his jump. */
export interface AirMan {
  x: number;
  y: number;
  heading: number;
  speed: number;
  height: number;
  /** His top speed and acceleration now (m/s, m/s^2). */
  top: number;
  accel: number;
  /** His heading rating (1 to 99). */
  jumpRating: number;
}

/** A touch planned: the part, the step it happens on (from now), where the ball's middle will be, where his body must be, and the jump. */
export interface AirPlan {
  kind: AirKind;
  /** Steps from now to the touch. */
  lead: number;
  x: number;
  y: number;
  z: number;
  /** Where the middle of his body is meant to be at the touch. */
  bodyX: number;
  bodyY: number;
  /** The top of his jump (m the feet leave the ground by; 0: no jump), and the steps from now he leaves the ground (-1: none). */
  apex: number;
  takeoff: number;
  /** The ball's speed along the ground and its direction (unit) at the touch, and its whole speed. */
  ux: number;
  uy: number;
  speed: number;
  /** How well the press was timed: 0 just right, up to 1 far too early. */
  timing: number;
}

/** Which parts may be planned for. */
export interface AirParts {
  head: boolean;
  foot: boolean;
  control: boolean;
}

/** How far (m) he can get in `t` seconds on his feet and `tf` seconds in the air, with the reach of a lean of `lean` m. */
function reach(man: AirMan, t: number, tf: number, lean: number): number {
  const v1 = Math.min(man.top, man.speed + man.accel * t);
  const run = ((Math.max(0, man.speed) + v1) / 2) * t;
  return run + A.flightSpeed * tf + lean;
}

/** How far the part that meets the ball reaches out from where his body gets to (m): a head or a foot stretches, a chest or a thigh hardly. */
export function airLean(kind: AirKind): number {
  return kind === 'chest' || kind === 'thigh' ? A.controlLean : A.lean;
}

/**
 * The first touch he can make on the ball whose flight is `path`, within `A.windowSeconds`, with the parts allowed. `dirX, dirY`: where he
 * means to send it (a volley's foot is placed behind it). `earlySteps`: how many steps ago the button was let go (a press that was waiting
 * for the ball to come into reach), counted in the timing.
 */
export function planAir(man: AirMan, path: BallPath, parts: AirParts, dirX: number, dirY: number, windowSeconds: number = A.windowSeconds, earlySteps = 0): AirPlan | null {
  const n = Math.round(windowSeconds / DT);
  const h = man.height;
  const head = headHeight(h);
  const best = jumpHeight(man.jumpRating);
  const crouch = A.crouchSeconds;
  path.upTo(n + 1);
  for (let i = A.minLeadSteps; i <= n; i++) {
    const z = path.z[i] as number;
    const bx = path.x[i] as number;
    const by = path.y[i] as number;
    const vx = ((path.x[i + 1] as number) - bx) / DT;
    const vy = ((path.y[i + 1] as number) - by) / DT;
    const vz = ((path.z[i + 1] as number) - z) / DT;
    const hs = Math.hypot(vx, vy);
    const ux = hs > 1e-6 ? vx / hs : Math.cos(man.heading + Math.PI);
    const uy = hs > 1e-6 ? vy / hs : Math.sin(man.heading + Math.PI);
    const t = i * DT;
    let kind: AirKind | null = null;
    let apex = 0;
    let bodyX = bx;
    let bodyY = by;
    let tf = 0;
    let tg = t;
    if (parts.head && z >= head - A.stoop && z <= head + 0.12 + best) {
      const need = Math.max(0, z - (head + 0.12));
      if (need > 0) {
        const up = riseSeconds(need);
        const ready = t - up - crouch;
        // pressed late he gets less of a countermovement and less height: what a jump can do in the time left
        const tr = t - Math.min(crouch * 0.4, Math.max(0, t - up));
        const can = ready >= 0 ? best : liftAt(best, Math.min(tr, riseSeconds(best)));
        if (need <= can + 1e-9) {
          kind = 'header';
          apex = need;
          tf = up;
          tg = Math.max(0, t - up);
        }
      } else kind = 'header';
      // the ball meets the front of his head: the middle of his head (and his body under it) one head and one ball on along its way
      const R = SIM.body.headRadius + SIM.ball.radius;
      bodyX = bx + ux * R;
      bodyY = by + uy * R;
    }
    if (!kind && parts.foot && z >= A.volleyLow && z <= A.volleyTop && i >= A.volleyLeadSteps) {
      kind = 'volley';
      const sx = dirX * A.volleyAhead;
      const sy = dirY * A.volleyAhead;
      bodyX = bx - sx;
      bodyY = by - sy;
    }
    if (!kind && parts.control) {
      if (z >= A.chestLow * h && z <= A.chestTop * h) {
        kind = 'chest';
        bodyX = bx + ux * (SIM.body.torsoRadius + SIM.ball.radius);
        bodyY = by + uy * (SIM.body.torsoRadius + SIM.ball.radius);
      } else if (z >= A.thighLow * h && z <= A.thighTop * h) {
        // the thigh is lifted in front of him: his body a little further on
        kind = 'thigh';
        bodyX = bx + ux * (SIM.body.legRadius + SIM.ball.radius + 0.25);
        bodyY = by + uy * (SIM.body.legRadius + SIM.ball.radius + 0.25);
      }
    }
    if (!kind) continue;
    if (Math.hypot(bodyX - man.x, bodyY - man.y) > reach(man, tg, tf, airLean(kind))) continue;
    const takeoff = apex > 0 ? Math.max(0, i - Math.round(riseSeconds(apex) / DT)) : -1;
    // the timing: just right is the jump's own time plus a moment; earlier than that by more than `earlyFree` costs accuracy
    const ideal = (apex > 0 ? riseSeconds(apex) + crouch : 0) + A.earlyFree;
    const timing = clamp((t + earlySteps * DT - ideal) / 0.5, 0, 1);
    return { kind, lead: i, x: bx, y: by, z, bodyX, bodyY, apex, takeoff, ux, uy, speed: Math.hypot(vx, vy, vz), timing };
  }
  return null;
}

/** What comes of a touch: the ball's new velocity (m/s) and the quality of the touch (0 bad to 1 perfect). */
export interface AirOut {
  vx: number;
  vy: number;
  vz: number;
  quality: number;
}

/**
 * Where the ball goes from a touch. `intent`: what he meant; `dirX, dirY` the way he meant it (unit, along the ground); `power` 0..1 from
 * the hold; `skill` his rating for it (heading for a header, shooting for a volley, a first touch's control) 0..1; `speed` the ball's speed
 * into him (m/s) and (ux, uy) its way; `timing` 0 (just right) to 1 (badly early); `off` how far from the middle of the part it met him
 * (0 the middle, 1 the edge of his reach); `n1, n2` two scatter numbers (-1.5..1.5, about one standard deviation 0.58); `contest` 1 when
 * another man was up with him (it spoils the touch); `shotMax` his fastest shot.
 */
export function airVelocity(
  kind: AirKind,
  intent: AirIntent,
  dirX: number,
  dirY: number,
  power: number,
  skill: number,
  speed: number,
  ux: number,
  uy: number,
  z: number,
  timing: number,
  off: number,
  n1: number,
  n2: number,
  contest: number,
  shotMax: number,
): AirOut {
  const pw = clamp(power, 0, 1);
  const sk = clamp(skill, 0, 1);
  const spoil = 1 + A.timingSpread * timing + 0.8 * off + 0.9 * contest;
  if (kind === 'chest' || kind === 'thigh') {
    // a cushion: the faster the ball and the poorer his touch, the further it gets away from him
    const hard = clamp((speed - 6) / 16, 0, 1);
    const quality = clamp(1 - hard * (1.15 - 0.75 * sk) - 0.25 * off - 0.2 * contest + 0.08 * n1, 0, 1);
    const bad = quality < A.badBelow;
    const a = Math.atan2(dirY, dirX) + n2 * (bad ? 1.4 : 0.25 * (1 - quality));
    // a good one drops at his feet: off the chest a little up and on, off the thigh straight down a step ahead
    const sp = bad ? A.cushionBad * (0.5 + hard) * (0.8 + 0.2 * Math.abs(n1)) : (kind === 'thigh' ? A.cushionThigh : A.cushion) * (1 + 0.8 * (1 - quality));
    return { vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, vz: bad ? 1.2 + 1.5 * hard : kind === 'chest' ? A.cushionUp : 0, quality };
  }
  if (kind === 'volley') {
    const sigma = A.volleySpread * (1.4 - 0.8 * sk) * spoil;
    const a = Math.atan2(dirY, dirX) + n1 * sigma;
    let h: number;
    let up: number;
    if (intent === 'shoot') {
      h = lerp(SIM.kick.shootMin, shotMax, pw) * A.volleyKeep * (1 - 0.25 * timing);
      up = Math.tan((2 * Math.PI) / 180 + A.volleyLift * Math.max(0, z - 0.35) + n2 * sigma * 0.8) * h;
    } else if (intent === 'long') {
      h = lerp(SIM.kick.longMin, SIM.kick.longMax, pw) * Math.cos(SIM.kick.longAngle);
      up = h * Math.tan(SIM.kick.longAngle) * (1 + 0.15 * n2);
    } else {
      h = lerp(SIM.kick.passMin, SIM.kick.passMax, pw) * (intent === 'through' ? SIM.kick.throughFactor : 1) * 0.85;
      up = h * Math.tan((6 * Math.PI) / 180 + A.volleyLift * Math.max(0, z - 0.35) * 0.5);
    }
    return { vx: Math.cos(a) * h, vy: Math.sin(a) * h, vz: up, quality: clamp(1 - 0.5 * timing - 0.4 * off - 0.3 * contest, 0, 1) };
  }
  // a header
  const sigma = lerp(A.headSpreadLo, A.headSpreadHi, sk) * spoil;
  const a = Math.atan2(dirY, dirX) + n1 * sigma;
  // a ball headed on the way it was going (a flick-on) keeps its speed; one turned back is sent by the neck and the body
  const along = dirX * ux + dirY * uy;
  let sp: number;
  let pitch: number;
  if (intent === 'through' || (intent === 'pass' && along > 0.6)) {
    sp = Math.max(A.headPass.min, speed * A.headFlick.keep);
    pitch = A.headFlick.pitch;
  } else if (intent === 'shoot') {
    sp = lerp(A.headShot.min, A.headShot.max, 0.5 * pw + 0.5 * sk) + A.headCarry * speed * Math.max(0, -along);
    pitch = A.headShot.pitch;
  } else if (intent === 'long') {
    sp = lerp(A.headClear.min, A.headClear.max, 0.5 * pw + 0.5 * sk) + A.headCarry * speed * Math.max(0, -along) * 0.5;
    pitch = A.headClear.pitch;
  } else {
    sp = lerp(A.headPass.min, A.headPass.max, pw);
    pitch = A.headPass.pitch;
  }
  sp = Math.min(sp, intent === 'shoot' ? 22 : 24) * (1 - 0.3 * off - 0.25 * contest);
  const pr = (pitch * Math.PI) / 180 + n2 * sigma * 0.9;
  return { vx: Math.cos(a) * Math.cos(pr) * sp, vy: Math.sin(a) * Math.cos(pr) * sp, vz: Math.sin(pr) * sp, quality: clamp(1 - 0.5 * timing - 0.5 * off - 0.4 * contest, 0, 1) };
}
