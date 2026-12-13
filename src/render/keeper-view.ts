/**
 * Reads a goalkeeper's situation out of the simulation for the movement code (src/motion/keeper/). No three.js, no browser, and nothing
 * in the simulation is changed (where it offers the ball's own path ahead, `pathOf`, that is used). The simulation does not say in advance where his hands will meet the ball or what kind of save it will
 * be, so that is worked out here, every step, from the same rules it uses: the ball's flight (`src/sim/ballphysics.ts`), the path of
 * his dive, and the reach of his hands. The guess is refined every step and is exact by the time the ball is there.
 */
import { KEEPER, OUT, SAVE, type KeeperView } from '../motion/keeper/view';
import * as BALL from '../sim/ballphysics';
import { SIM } from '../sim/config';
import type { Player, World } from '../sim/world';

const K = SIM.keeper;
const R = SIM.ball.radius;
/** How far ahead the ball is followed (steps), and the sub-steps of each: as many as the simulation tests his hands in. */
const AHEAD = 50;
const SUB = (SIM.ball as { substeps?: number }).substeps ?? 2;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (u: number) => u * u * (3 - 2 * u);

const b = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
/** The horizontal speed a bounce keeps, where the ball's settings say. */
const GRIP = (SIM.ball as { bounceGrip?: number }).bounceGrip ?? 1;

/** The simulation's own path of a free ball (with its spin), where it offers one; otherwise the ball is followed here by the same rules. */
interface Path {
  x: number[];
  y: number[];
  z: number[];
  upTo(i: number): void;
}
const pathOf = (BALL as unknown as { pathOf?: (m: object) => Path }).pathOf;
let path: Path | null = null;
let pathAt = 0;

/** The ball `s` sub-steps on (of `SUB` a step) from where it is now, into `b`. */
function ballStep(s: number): void {
  if (!path) return ballOn(SIM.dt / SUB);
  const i = Math.ceil(s / SUB);
  path.upTo(i);
  const u = (s - (i - 1) * SUB) / SUB;
  const nx = path.x[i - 1]! + (path.x[i]! - path.x[i - 1]!) * u;
  const ny = path.y[i - 1]! + (path.y[i]! - path.y[i - 1]!) * u;
  const nz = path.z[i - 1]! + (path.z[i]! - path.z[i - 1]!) * u;
  const k = SUB / SIM.dt;
  b.vx = (nx - b.x) * k;
  b.vy = (ny - b.y) * k;
  b.vz = (nz - b.z) * k;
  b.x = nx;
  b.y = ny;
  b.z = nz;
  pathAt = s;
}

/** The ball on by `dt` seconds, by the world's own rules (gravity, drag, bounce, roll). */
function ballOn(dt: number): void {
  const c = SIM.ball;
  if (b.z > R + 1e-6 || b.vz > 0) {
    b.vz -= c.gravity * dt;
    const f = BALL.airDragFactor(Math.hypot(b.vx, b.vy, b.vz), dt);
    b.vx *= f;
    b.vy *= f;
    b.vz *= f;
  } else {
    const sp = Math.hypot(b.vx, b.vy);
    const f = sp > 1e-9 ? Math.max(0, sp - BALL.groundDecel(sp) * dt) / sp : 0;
    b.vx *= f;
    b.vy *= f;
  }
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  b.z += b.vz * dt;
  if (b.z < R) {
    b.z = R;
    if (b.vz < 0) {
      b.vz = -b.vz * Math.sqrt(c.bounceHeightKeep);
      b.vx *= GRIP;
      b.vy *= GRIP;
      if (b.vz < c.restSpeed) b.vz = 0;
    }
  }
}

/** Follows the ball and the keeper ahead: when and where his hands meet it, or how near its path they can get. */
function readBall(world: World, p: Player, v: KeeperView): void {
  const k = p.keeper;
  const ball = world.ball;
  v.contact = Infinity;
  v.miss = false;
  const lock = world.restartLock;
  if (k.mode === 'down' && lock && world.players[lock.taker] === p && ball.owner < 0 && Math.hypot(ball.vx, ball.vy) < 0.5) {
    // a restart's ball waiting by him: his hands take it the moment he is up (the simulation's `pickedUp`)
    const z = Math.max(K.standZ - K.standHalf, Math.min(K.standZ + K.standHalf, ball.z));
    if (Math.hypot(ball.x - p.x, ball.y - p.y, ball.z - z) <= K.standRadius + R) {
      Object.assign(v, { contact: k.downLeft + 1, bodyX: p.x, bodyY: p.y, bodyZ: K.standZ, atX: ball.x, atY: ball.y, atZ: ball.z, miss: false, holdable: true, stretch: 0 });
    }
    return;
  }
  if (ball.owner >= 0 || ball.inNet !== 0 || k.mode === 'down' || k.holding || k.handLock > 0.02) return;
  if (lock && world.players[lock.taker] !== p) return;
  const diving = k.mode === 'diving';
  Object.assign(b, { x: ball.x, y: ball.y, z: ball.z, vx: ball.vx, vy: ball.vy, vz: ball.vz });
  path = pathOf ? pathOf(ball) : null;
  pathAt = 0;
  const towards = b.vx * k.side;
  const mine = lock !== null;
  // (a ball rolling slowly about, or going away, is nobody's shot; one he is walking up to is met too)
  if (!mine && towards < 1 && Math.hypot(b.x - p.x, b.y - p.y) > 3) return;
  const half = diving ? K.diveHalf : K.standHalf;
  const reach = (diving ? K.diveRadius : K.standRadius) + R;
  const vx = diving ? 0 : Math.cos(p.heading) * p.speed * SIM.dt;
  const vy = diving ? 0 : Math.sin(p.heading) * p.speed * SIM.dt;
  let best = Infinity;
  for (let n = 1; n <= AHEAD; n++) {
    let cx = p.x;
    let cy = p.y;
    let cz: number = K.standZ;
    if (diving) {
      if (k.diveStep + n > k.diveSteps) break; // (on the ground his hands take nothing)
      const e = ease(Math.min(1, (k.diveStep + n) / k.diveSteps));
      cx = lerp(k.fromX, k.toX, e);
      cy = lerp(k.fromY, k.toY, e);
      cz = lerp(k.czFrom, k.czTo, e);
    } else {
      const far = Math.min(n, 18);
      cx += vx * far;
      cy += vy * far;
    }
    for (let s = 0; s < SUB; s++) {
      ballStep(pathAt + 1);
      const az = clamp(b.z, cz - half, cz + half);
      const d = Math.hypot(b.x - cx, b.y - cy, b.z - az);
      if (d >= best) continue;
      best = d;
      v.contact = n;
      v.bodyX = cx;
      v.bodyY = cy;
      v.bodyZ = cz;
      v.miss = d > reach;
      // (out of reach: the ball itself, or as far towards it as makes him stretch to the full)
      const f = v.miss ? Math.min(1, (reach + 0.6) / d) : 1;
      v.atX = cx + (b.x - cx) * f;
      v.atY = cy + (b.y - cy) * f;
      v.atZ = Math.max(R, az + (b.z - az) * f);
      if (v.miss) continue;
      const speed = Math.hypot(b.vx, b.vy, b.vz);
      const skill = clamp((p.ratings.goalkeeping ?? K.defaultRating) / 99, 0, 1);
      // how near the middle of his reach it is going: the nearest its line comes to him
      const t = speed > 1 ? clamp(((cx - b.x) * b.vx + (cy - b.y) * b.vy) / (speed * speed), 0, 0.15) : 0;
      const pz = b.z + b.vz * t;
      v.stretch = Math.min(1, Math.hypot(b.x + b.vx * t - cx, b.y + b.vy * t - cy, pz - clamp(pz, cz - half, cz + half)) / reach);
      v.holdable = speed <= lerp(K.catchSpeedLo, K.catchSpeedHi, skill) - (diving ? K.diveCatchPenalty : 0) && v.stretch <= (diving ? K.diveCatchStretch : K.catchStretch);
      return;
    }
  }
  // it is going by him now: his arms stay out along their line
  if (v.miss && v.contact === 1) v.contact = Infinity;
  // out of reach: worth stretching for only when it comes by him at a pace
  if (best > 4.5 || Math.hypot(ball.vx, ball.vy) < 4) v.contact = Infinity;
}

/** Fills `v` for the keeper `i` after a step of the simulation. */
export function fillKeeperView(world: World, i: number, p: Player, v: KeeperView): KeeperView {
  const k = p.keeper;
  const ball = world.ball;
  v.mode = k.mode === 'ready' ? KEEPER.ready : k.mode === 'diving' ? KEEPER.diving : KEEPER.down;
  v.side = k.side;
  v.goalX = SIM.pitch.length / 2;
  v.ballX = ball.x;
  v.ballY = ball.y;
  v.ballZ = ball.z;
  v.pace = Math.hypot(ball.vx, ball.vy, ball.vz);
  v.diveStep = k.diveStep;
  v.diveSteps = k.diveSteps;
  v.toX = k.toX;
  v.toY = k.toY;
  v.toZ = k.czTo;
  v.bodyNowZ = k.cz;
  v.downLeft = k.downLeft;
  v.holding = k.holding && ball.owner === i;

  // how much this concerns him: the ball's way to his goal, nothing at all in the other half
  const d = Math.hypot(ball.x - k.side * v.goalX, ball.y * 0.8);
  v.alert = ball.inNet !== 0 ? 0 : clamp((44 - d) / 18, 0, 1);

  const s = world.lastSave;
  v.save = SAVE.none;
  if (s.player === i && s.step >= 0 && s.step === world.steps - 1) {
    v.save = s.kind === 'catch' ? SAVE.caught : s.kind === 'parry' ? SAVE.parried : SAVE.beaten;
    v.saveX = s.x;
    v.saveY = s.y;
    v.saveZ = s.z;
  }
  readBall(world, p, v);

  // the ball on its way out of his hands: a pass is rolled out, a long ball or a shot is kicked from the hands
  const kick = p.kick;
  v.out = OUT.none;
  v.charge = 0;
  v.outLeft = -1;
  if (v.holding) {
    if (kick.active) {
      v.out = kick.kind === 'pass' || kick.kind === 'through' ? OUT.roll : OUT.punt;
      v.charge = kick.power;
      v.outLeft = kick.stepsLeft;
    } else {
      const roll = Math.max(p.hold.pass, p.hold.through) / SIM.kick.passHold;
      const punt = Math.max(p.hold.long / SIM.kick.longHold, p.hold.shoot / SIM.kick.shootHold);
      if (roll > 0 || punt > 0) {
        v.out = roll >= punt ? OUT.roll : OUT.punt;
        v.charge = Math.min(1, Math.max(roll, punt));
      }
    }
  }
  v.atFeet = !v.holding && ball.owner === i;
  v.footKick = !v.holding && (kick.active || (ball.owner === i && (p.hold.pass > 0 || p.hold.long > 0 || p.hold.shoot > 0 || p.hold.through > 0)));

  v.rival = Infinity;
  const o = world.players[ball.owner];
  if (o && o.team !== p.team && !world.dead && !world.restartLock && world.inArea(k.side, ball.x, ball.y)) v.rival = Math.hypot(ball.x - p.x, ball.y - p.y);
  return v;
}
