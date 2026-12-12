/**
 * The spike simulation: two players and one ball, fixed 60 steps per second.
 * Pure and deterministic: no three.js, no browser APIs, no clock, no Math.random.
 */
import { SIM } from './config';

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

export interface Player {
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
  lockout: number;
  touchCooldown: number;
  feintSteps: number;
  feintDx: number;
  feintDy: number;
}

export interface Ball {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Player index who has the ball at his feet, or -1. */
  owner: number;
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

const wrapPi = (a: number) => {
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

function newPlayer(x: number, heading: number): Player {
  return {
    active: false,
    x,
    y: 0,
    heading,
    speed: 0,
    stamina: 1,
    exhausted: false,
    sprintAmount: 0,
    closeAmount: 0,
    hold: { pass: 0, shoot: 0, through: 0, long: 0 },
    power: 0,
    prev: { pass: false, shoot: false, through: false, long: false },
    lockout: 0,
    touchCooldown: 0,
    feintSteps: 0,
    feintDx: 0,
    feintDy: 0,
  };
}

export class World {
  readonly players: Player[] = [newPlayer(-10, 0), newPlayer(10, Math.PI)];
  readonly ball: Ball = {
    x: 0,
    y: 0,
    z: SIM.ball.radius,
    vx: 0,
    vy: 0,
    vz: 0,
    owner: -1,
    inNet: 0,
    outTimer: 0,
    netTimer: 0,
    lastTouch: -1,
  };
  time = 0;
  steps = 0;
  goals = 0;
  readonly lastEvents: SimEvents = { goal: 0, touches: 0, kicks: 0 };

  setActive(index: number, active: boolean): void {
    const p = this.players[index];
    if (p) p.active = active;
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

    this.players.forEach((p, i) => {
      if (!p.active) return;
      const inp = inputs[i] ?? NO_INPUT;
      this.movePlayer(p, inp, dt);
      this.chargeAndKick(i, p, inp, dt, ev);
    });
    this.updatePossession(inputs, dt, ev);
    this.stepBall(dt, ev);

    this.time += dt;
    this.steps++;
  }

  // ------------------------------------------------------------------ players

  private movePlayer(p: Player, inp: SimInput, dt: number): void {
    const c = SIM.player;
    const mag = Math.min(1, Math.hypot(inp.x, inp.y));
    const active = mag > c.stickDeadzone;
    const m = active ? clamp((mag - c.stickDeadzone) / (1 - c.stickDeadzone), 0, 1) : 0;

    p.sprintAmount = clamp(inp.sprint, 0, 1);
    p.closeAmount = clamp(inp.close, 0, 1);

    if (p.exhausted && p.stamina > c.staminaRecover) p.exhausted = false;
    const sprintTop = p.exhausted ? c.exhaustedSprintSpeed : c.sprintSpeed;
    const top = p.closeAmount > 0 ? lerp(c.jogSpeed, c.closeSpeed, p.closeAmount) : lerp(c.jogSpeed, sprintTop, p.sprintAmount);
    const target = top * m;

    // stamina
    if (active && p.sprintAmount > 0 && p.closeAmount === 0) {
      p.stamina = Math.max(0, p.stamina - c.staminaDrain * p.sprintAmount * dt);
      if (p.stamina <= 0) p.exhausted = true;
    } else {
      p.stamina = Math.min(1, p.stamina + c.staminaRefill * dt);
    }

    // heading and turning
    if (active) {
      const desired = Math.atan2(inp.y, inp.x);
      const diff = wrapPi(desired - p.heading);
      const r = clamp((p.speed - c.jogSpeed) / (c.sprintSpeed - c.jogSpeed), 0, 1);
      const rate = lerp(c.turnRateJog, c.turnRateSprint, r);
      const turn = clamp(diff, -rate * dt, rate * dt);
      p.heading = wrapPi(p.heading + turn);
      p.speed *= Math.exp(-lerp(c.turnLossJog, c.turnLossSprint, r) * Math.abs(turn));
    }

    // speed
    if (p.speed < target) p.speed = Math.min(target, p.speed + c.accel * dt);
    else if (p.speed > target) p.speed = Math.max(target, p.speed - c.decel * dt);

    p.x += Math.cos(p.heading) * p.speed * dt;
    p.y += Math.sin(p.heading) * p.speed * dt;

    if (p.feintSteps > 0) {
      p.x += p.feintDx;
      p.y += p.feintDy;
      p.feintSteps--;
    }

    const limX = SIM.pitch.length / 2 + SIM.playerMargin;
    const limY = SIM.pitch.width / 2 + SIM.playerMargin;
    p.x = clamp(p.x, -limX, limX);
    p.y = clamp(p.y, -limY, limY);

    p.lockout = Math.max(0, p.lockout - dt);
    p.touchCooldown = Math.max(0, p.touchCooldown - dt);
  }

  private chargeAndKick(index: number, p: Player, inp: SimInput, dt: number, ev: SimEvents): void {
    let power = 0;
    for (const kind of KINDS) {
      const down = inp[kind];
      if (down) {
        p.hold[kind] = Math.min(HOLD_MAX[kind], p.hold[kind] + dt);
        power = Math.max(power, p.hold[kind] / HOLD_MAX[kind]);
      } else if (p.prev[kind]) {
        this.kick(index, p, kind, inp, p.hold[kind] / HOLD_MAX[kind], ev);
        p.hold[kind] = 0;
      }
      p.prev[kind] = down;
    }
    p.power = power;
  }

  private kick(index: number, p: Player, kind: KickKind, inp: SimInput, power: number, ev: SimEvents): void {
    const b = this.ball;
    const k = SIM.kick;
    const dist = Math.hypot(b.x - p.x, b.y - p.y);
    const canKick = (b.owner === index || dist <= k.kickReach) && b.z <= 0.8 && b.inNet === 0;
    if (!canKick) return;

    const stickMag = Math.hypot(inp.x, inp.y);
    let dx = Math.cos(p.heading);
    let dy = Math.sin(p.heading);
    if (stickMag > SIM.player.stickDeadzone) {
      dx = inp.x / stickMag;
      dy = inp.y / stickMag;
    }
    const pw = clamp(power, 0, 1);
    let horizontal: number;
    let vertical = 0;
    switch (kind) {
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
    b.vx = dx * horizontal;
    b.vy = dy * horizontal;
    b.vz = vertical;
    // if the ball is inside the player, start it in front of the foot; a ball already out ahead stays where it is
    if (dist < 0.4) {
      b.x = p.x + dx * 0.4;
      b.y = p.y + dy * 0.4;
    }
    if (b.z < SIM.ball.radius) b.z = SIM.ball.radius;
    b.owner = -1;
    b.lastTouch = index;
    p.lockout = SIM.dribble.kickLockout;
    ev.kicks++;
  }

  // ------------------------------------------------------------------ dribbling

  private updatePossession(inputs: ReadonlyArray<SimInput | null | undefined>, dt: number, ev: SimEvents): void {
    const b = this.ball;
    const d = SIM.dribble;
    if (b.inNet !== 0) {
      b.owner = -1;
      return;
    }

    // who is close enough to play it
    const near: boolean[] = this.players.map((p) => {
      if (!p.active || p.lockout > 0 || b.z > d.maxHeight) return false;
      return Math.hypot(b.x - p.x, b.y - p.y) <= d.reach;
    });

    if (b.owner >= 0) {
      const o = this.players[b.owner];
      if (!o || !o.active || Math.hypot(b.x - o.x, b.y - o.y) > d.releaseDistance) b.owner = -1;
    }

    // A second player who gets there first takes it.
    if (b.owner < 0 || !near[b.owner]) {
      let best = -1;
      let bestD = Infinity;
      this.players.forEach((p, i) => {
        if (!near[i]) return;
        const dd = Math.hypot(b.x - p.x, b.y - p.y);
        if (dd < bestD) {
          bestD = dd;
          best = i;
        }
      });
      if (best >= 0 && best !== b.owner) {
        b.owner = best;
        b.lastTouch = best;
      }
    }

    if (b.owner < 0 || !near[b.owner]) return;
    const p = this.players[b.owner];
    if (!p) return;
    const inp = inputs[b.owner] ?? NO_INPUT;
    const mag = Math.hypot(inp.x, inp.y);

    if (mag > SIM.player.stickDeadzone) {
      if (p.touchCooldown > 0) return;
      // Touch: push the ball ahead. How far depends on tilt: close control short, sprint long.
      const dx = inp.x / mag;
      const dy = inp.y / mag;
      const dist = p.closeAmount > 0 ? lerp(d.touchJog, d.touchClose, p.closeAmount) : lerp(d.touchJog, d.touchSprint, p.sprintAmount);
      const gap = Math.max(0.05, dist - d.touchStartGap);
      const u = Math.sqrt(2 * SIM.ball.rollDecel * gap);
      const along = Math.max(0, p.speed * Math.cos(p.heading - Math.atan2(dy, dx)));
      b.x = p.x + dx * d.touchStartGap;
      b.y = p.y + dy * d.touchStartGap;
      b.z = Math.max(b.z, SIM.ball.radius);
      b.vx = dx * (along + u);
      b.vy = dy * (along + u);
      b.vz = 0;
      b.lastTouch = b.owner;
      p.touchCooldown = d.touchCooldown;
      ev.touches++;
    } else {
      // Standing on the ball: hold it just in front of the feet.
      const hx = Math.cos(p.heading);
      const hy = Math.sin(p.heading);
      const k = Math.min(1, dt * 12);
      b.x += (p.x + hx * d.carryGap - b.x) * k;
      b.y += (p.y + hy * d.carryGap - b.y) * k;
      b.vx = Math.cos(p.heading) * p.speed;
      b.vy = Math.sin(p.heading) * p.speed;
      if (b.z <= SIM.ball.radius + 1e-6) b.vz = 0;
    }
  }

  // ------------------------------------------------------------------ ball

  /** Fast shots move up to half a metre per step, so the ball is moved in small sub-steps and cannot tunnel through a post. */
  private stepBall(dt: number, ev: SimEvents): void {
    const sub = SIM.ball.substeps;
    for (let i = 0; i < sub; i++) this.ballSubstep(dt / sub, ev);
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

    this.collideGoal(prevX, ev);

    // out of play
    if (b.inNet === 0) {
      const outside = Math.abs(b.x) > SIM.pitch.length / 2 + r || Math.abs(b.y) > SIM.pitch.width / 2 + r;
      if (outside) {
        b.outTimer += dt;
        if (b.outTimer >= cfg.outOfPlaySeconds) this.placeBack();
      } else {
        b.outTimer = 0;
      }
    } else {
      b.netTimer += dt;
      if (b.netTimer >= cfg.goalResetSeconds) this.resetBall();
    }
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
  }

  resetBall(): void {
    const b = this.ball;
    b.x = 0;
    b.y = 0;
    b.z = SIM.ball.radius;
    b.vx = b.vy = b.vz = 0;
    b.owner = -1;
    b.inNet = 0;
    b.outTimer = 0;
    b.netTimer = 0;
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
      })),
      ball: { ...this.ball },
    };
  }
}
