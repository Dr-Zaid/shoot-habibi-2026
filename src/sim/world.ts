/**
 * The spike simulation: two players and one ball, fixed 60 steps per second.
 * Pure and deterministic: no three.js, no browser APIs, no clock, no Math.random.
 */
import { SIM } from './config';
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
  /** While held: the direction (rad) and distance (m) of the ball from the owner's feet, and the stride phase. */
  carryAngle: number;
  carryDist: number;
  carryPhase: number;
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
const HIST_STEPS = Math.max(1, Math.round(SIM.possession.heavyWindow / SIM.dt));
const START_X = [-10, 10] as const;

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
    swallow: { pass: false, shoot: false, through: false, long: false },
    lockout: 0,
    tackleLock: 0,
    stillTime: 0,
    stickHist: new Array<number>(HIST_STEPS).fill(NaN),
    stickHistIndex: 0,
    feintSteps: 0,
    feintDx: 0,
    feintDy: 0,
  };
}

export class World {
  readonly players: Player[] = [newPlayer(START_X[0], 0), newPlayer(START_X[1], Math.PI)];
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
    carryPhase: 0,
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
    const prevX = this.ball.x;

    this.players.forEach((p, i) => {
      if (!p.active) return;
      const inp = inputs[i] ?? NO_INPUT;
      this.movePlayer(p, inp, dt);
      this.chargeAndKick(i, p, inp, dt, ev);
    });
    this.updatePossession(inputs, dt, ev);
    if (this.ball.owner >= 0) this.heldBallChecks(prevX, dt, ev);
    else this.stepBall(dt, ev);

    this.time += dt;
    this.steps++;
  }

  // ------------------------------------------------------------------ players

  private movePlayer(p: Player, inp: SimInput, dt: number): void {
    const c = SIM.player;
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

    p.stillTime = p.speed < SIM.possession.stillSpeed ? p.stillTime + dt : 0;
    p.lockout = Math.max(0, p.lockout - dt);
    p.tackleLock = Math.max(0, p.tackleLock - dt);
  }

  private chargeAndKick(index: number, p: Player, inp: SimInput, dt: number, ev: SimEvents): void {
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
        this.kick(index, p, kind, inp, p.hold[kind] / HOLD_MAX[kind], ev);
        p.hold[kind] = 0;
      } else {
        p.hold[kind] = 0;
      }
      p.prev[kind] = down && !blocked;
    }
    p.power = power;
  }

  private kick(index: number, p: Player, kind: KickKind, inp: SimInput, power: number, ev: SimEvents): void {
    const b = this.ball;
    const k = SIM.kick;
    const dist = Math.hypot(b.x - p.x, b.y - p.y);
    // The holder can always kick it; anybody else only a loose ball within reach.
    const canKick = (b.owner === index || (b.owner < 0 && dist <= k.kickReach)) && b.z <= 0.8 && b.inNet === 0;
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
    // a ball inside the player starts in front of the foot; a ball already held out ahead stays where it is
    if (dist < 0.4) {
      b.x = p.x + dx * 0.4;
      b.y = p.y + dy * 0.4;
    }
    if (b.z < SIM.ball.radius) b.z = SIM.ball.radius;
    b.owner = -1;
    b.lastTouch = index;
    p.lockout = SIM.possession.kickLockout;
    ev.kicks++;
  }

  // ------------------------------------------------------------------ possession

  /** Gaining, losing and carrying the ball. A held ball is placed in front of its owner every step. */
  private updatePossession(inputs: ReadonlyArray<SimInput | null | undefined>, dt: number, ev: SimEvents): void {
    const b = this.ball;
    const c = SIM.possession;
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
        ev.touches++;
      } else if (b.protect <= 0) {
        // Ways 2 and 3: a tackle, or somebody walking into the ball from the front while the owner stands still.
        for (let j = 0; j < this.players.length; j++) {
          if (j === b.owner) continue;
          const t = this.players[j] as Player;
          if (!t.active) continue;
          const inp = inputs[j] ?? NO_INPUT;
          const distBall = Math.hypot(b.x - t.x, b.y - t.y);
          const fromOwner = wrapPi(Math.atan2(t.y - o.y, t.x - o.x) - o.heading);
          if (inp.shoot && t.tackleLock <= 0 && distBall <= c.tackleReach && Math.abs(fromOwner) <= c.tackleArc) {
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
  }

  /** True when the owner is at (nearly) full sprint and the stick now points more than 135 degrees away from where it pointed within the last 0.3 s. */
  private reversedAtSpeed(o: Player): boolean {
    const c = SIM.possession;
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
    b.carryDist = Math.min(Math.hypot(b.x - p.x, b.y - p.y), SIM.possession.gainReach * 1.5);
    b.carryPhase = 0;
    b.vz = 0;
    b.z = SIM.ball.radius;
  }

  /** Way 1 to get a ball: it is loose, close, low and slow enough relative to the player. A faster ball bounces off. */
  private tryGain(ev: SimEvents): void {
    const b = this.ball;
    const c = SIM.possession;
    let best = -1;
    let bestD = Infinity;
    this.players.forEach((p, i) => {
      if (!p.active || p.lockout > 0 || b.z > c.gainMaxHeight) return;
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

    // stride: the ball is touched in time with his steps, faster at a sprint, and not at all while he stands
    const period = lerp(c.rhythmPeriodJog, c.rhythmPeriodSprint, sprintShare);
    b.carryPhase = (b.carryPhase + (2 * Math.PI * dt) / period) % (2 * Math.PI);
    const swing = (c.rhythmSwing / 2) * clamp(s / pl.closeSpeed, 0, 1) * Math.sin(b.carryPhase);

    // the ball swings round to his new front over about 0.15 s; the base distance eases to its new value
    b.carryAngle = wrapPi(b.carryAngle + wrapPi(o.heading - b.carryAngle) * (1 - Math.exp(-dt / c.swingTime)));
    b.carryDist += (gap - b.carryDist) * (1 - Math.exp(-dt / c.gapEaseTime));
    const dist = b.carryDist + swing;

    b.x = o.x + Math.cos(b.carryAngle) * dist;
    b.y = o.y + Math.sin(b.carryAngle) * dist;
    b.z = SIM.ball.radius;
    b.vx = (b.x - prevX) / dt;
    b.vy = (b.y - prevY) / dt;
    b.vz = 0;
  }

  /** A held ball is not simulated as a free body, but the goal line, the posts and the touchlines still apply to it. */
  private heldBallChecks(prevX: number, dt: number, ev: SimEvents): void {
    const b = this.ball;
    this.collideGoal(prevX, ev);
    if (b.inNet !== 0) return;
    const outside = Math.abs(b.x) > SIM.pitch.length / 2 + SIM.ball.radius || Math.abs(b.y) > SIM.pitch.width / 2 + SIM.ball.radius;
    if (outside) {
      b.outTimer += dt;
      if (b.outTimer >= SIM.ball.outOfPlaySeconds) this.placeBack();
    } else {
      b.outTimer = 0;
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
      if (b.netTimer >= cfg.goalResetSeconds) this.resetKickoff();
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
    b.protect = 0;
    b.inNet = 0;
    b.outTimer = 0;
    b.netTimer = 0;
  }

  /** After a goal has been shown: the ball on the centre spot, every player back at his start facing the centre, sprint, stamina and power reset. */
  resetKickoff(): void {
    this.resetBall();
    this.players.forEach((p, i) => {
      p.x = START_X[i] ?? 0;
      p.y = 0;
      p.heading = i === 0 ? 0 : Math.PI;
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
      p.stickHist.fill(NaN);
      p.feintSteps = 0;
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
