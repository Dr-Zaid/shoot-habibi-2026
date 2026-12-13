/**
 * Where the referee and his two assistants stand and run (Round 7, builder E). Drawing only: it READS the simulation (the ball, the
 * players, whether play is dead, a restart waiting, the ball in a net) and never changes it, and the simulation does not know these three
 * men exist. The ball and the players pass through them in the sense that nothing here is ever fed back; the referee keeps out of the
 * way all the same, so it never looks like it.
 *
 * No three.js and no browser APIs, so the positioning bars are Vitest tests (tests/referee.test.ts) on a whole recorded match.
 *
 * The referee ("the diagonal system"): 12 to 25 m from the ball while play is live, on the far side of the play from the nearer
 * touchline (towards the diagonal of the pitch), a little behind the way the ball is going, never on the line between the ball and a
 * player of the team that has it (a pass must not hit him). At a stopped ball he runs to 6 to 12 m from it; after a goal he walks to
 * the centre circle. He moves like a man: a limited acceleration, a limited turn (tighter when slow), a jog or a sprint by how far he
 * has to go, never above `REF.sprint` (7 m/s, a fit referee; the players' sprint is 8.5). Keeping 2.3 m from every player and the ball
 * is a hard rule on top of the steering, so a body is never drawn through him.
 *
 * The assistants: one on each touchline, 1.5 m outside it, each in the half on his right as he faces the pitch (the one on the +y
 * touchline has the -x half, the one on the -y touchline the +x half). He runs along his line level with the second-last defender of
 * the team defending that half (the goalkeeper counts), or with the ball if that is nearer the goal line; never behind the halfway line.
 */
import { J, quatFromAxisAngle, quatFromYawPitchRoll, slerpQuat, type Pose } from '../motion';
import { SIM } from '../sim/config';
import type { World } from '../sim/world';

const L = SIM.pitch.length;
const W = SIM.pitch.width;
const DT = SIM.dt;

export const REF = {
  /** The best a referee can do (m/s) and what he does most of the time. */
  sprint: 7,
  /** A burst when he has fallen far behind the play. */
  burst: 7.8,
  jog: 4.2,
  walk: 1.8,
  /** m/s^2 speeding up and slowing down. */
  accel: 4.3,
  decel: 6.5,
  /** rad/s: how fast he turns when slow and when sprinting. */
  turnSlow: 9,
  turnFast: 3.2,
  /** The hard clearance from every player and the ball (m): a body is never drawn closer than this to him. */
  clearance: 2.3,
  /** Live play: the distance from the ball he wants (m). */
  band: { live: [12, 18], restart: [8, 13], stopped: [6, 11] },
  /** Never farther from the ball than this (m), whatever else he wants. */
  leash: 28,
  /** He keeps off the by-lines and the touchlines: his target is within these (m) of the centre in x and y. */
  inX: L / 2 - 7,
  inY: W / 2 - 3,
  /** An assistant's line: this far outside the touchline (m). */
  lineOut: 1.5,
  /** The centre circle he walks to after a goal: this far from the centre spot (m). */
  circle: 10.5,
} as const;

/** One of the three men. Positions are simulation axes (x along the pitch, y across it, metres). */
export interface Official {
  x: number;
  y: number;
  heading: number;
  speed: number;
  /** True while he is walking back to the centre after a goal. */
  walking: boolean;
  /** Seconds the flag has been up (an assistant); 0 when it is down. For the drawing. */
  flag: number;
  /** Which way the flag points when it is up: +1 or -1 along the pitch. */
  flagDir: number;
  /** He was put somewhere on this step (a kick-off or half time that the simulation put everybody in place for): a cut, not motion. */
  cut: boolean;
}

const wrap = (a: number) => {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
};
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export class Officials {
  /** Referee, then the assistant on the +y touchline, then the one on the -y touchline. */
  readonly men: Official[] = [0, 1, 2].map(() => ({ x: 0, y: 0, heading: 0, speed: 0, walking: false, flag: 0, flagDir: 1, cut: false }));
  /** Steps that moved a man by more than he could have run (it should stay 0: a cut would show as a jump). */
  jumps = 0;
  private world: World | null = null;
  private readonly px: number[] = [];
  private readonly py: number[] = [];
  private bvx = 0;
  private bvy = 0;
  private lastBx = 0;
  private lastBy = 0;
  private lead = 0;
  private side = 1;
  private tx = 0;
  private ty = 0;
  private lastTx = 0;
  private lastTy = 0;
  private tvx = 0;
  private tvy = 0;
  private urgent = false;
  /** The speed he is running at (what he decides), apart from `Official.speed`, which is what he was seen to make (the hard rule's pushes included). */
  private v = 0;
  private readonly lastLevel = [0, 0, 0];
  private readonly levelV = [0, 0, 0];
  private wx = 0;
  private wy = 0;

  /** Call once after every simulation step. */
  step(world: World): void {
    for (const m of this.men) m.cut = false;
    if (this.world !== world) this.start(world);
    this.track(world);
    // everybody put in place at once (a kick-off, half time): the three are put in theirs, as the players are (a cut)
    const placed = this.placed(world);
    this.referee(world);
    this.assistant(world, 1, -1);
    this.assistant(world, 2, 1);
    if (placed) this.place(world);
    world.players.forEach((p, i) => {
      this.px[i] = p.x;
      this.py[i] = p.y;
    });
  }

  /** Stands the three at their kick-off places (a new match). */
  private start(world: World): void {
    this.world = world;
    this.px.length = 0;
    this.py.length = 0;
    const r = this.men[0]!;
    this.lastBx = world.ball.x;
    this.lastBy = world.ball.y;
    this.bvx = this.bvy = 0;
    this.lead = 0;
    this.aim(world, REF.band.live);
    r.x = this.tx;
    r.y = this.ty;
    r.heading = Math.atan2(world.ball.y - r.y, world.ball.x - r.x);
    r.speed = 0;
    this.v = 0;
    r.walking = false;
    r.cut = true;
    for (const [i, s] of [[1, 1], [2, -1]] as const) {
      const a = this.men[i]!;
      a.x = 0;
      a.y = s * (W / 2 + REF.lineOut);
      a.heading = Math.PI / 2 * -s;
      a.speed = 0;
      a.flag = 0;
      a.cut = true;
    }
    this.lastTx = r.x;
    this.lastTy = r.y;
    this.tvx = this.tvy = 0;
  }

  /** True when most of the players were moved more than they can run in one step: the simulation put them in place. */
  private placed(world: World): boolean {
    if (this.px.length === 0) return false;
    let n = 0;
    world.players.forEach((p, i) => {
      if (p.active && Math.hypot(p.x - (this.px[i] ?? p.x), p.y - (this.py[i] ?? p.y)) > 1.5) n++;
    });
    return n >= 8;
  }

  /** Puts the referee where he would want to be for the ball as it is now, and the assistants level with their lines. */
  private place(world: World): void {
    const r = this.men[0]!;
    const b = world.ball;
    if (Math.hypot(b.x, b.y) < 0.8) this.setTarget(...this.circlePoint());
    else this.aim(world, REF.band.live);
    r.x = this.tx;
    r.y = this.ty;
    r.heading = Math.atan2(world.ball.y - r.y, world.ball.x - r.x);
    r.speed = 0;
    this.v = 0;
    r.cut = true;
    this.wx = this.wy = 0;
    this.lastTx = this.tx;
    this.lastTy = this.ty;
    this.tvx = this.tvy = 0;
    this.assistant(world, 1, -1, true);
    this.assistant(world, 2, 1, true);
  }

  /** What is read from the world each step: the ball's smoothed way. */
  private track(world: World): void {
    const b = world.ball;
    const e = 1 - Math.exp(-DT / 0.35);
    this.bvx += ((b.x - this.lastBx) / DT - this.bvx) * e;
    this.bvy += ((b.y - this.lastBy) / DT - this.bvy) * e;
    if (Math.hypot(b.x - this.lastBx, b.y - this.lastBy) > 3) this.bvx = this.bvy = 0; // placed, not played
    this.lastBx = b.x;
    this.lastBy = b.y;
  }

  /** Where each player was on the step before: the avoid rule reads it (`step` fills it in last, after the men have moved). */
  private prevX(i: number, p: { x: number }): number {
    return this.px[i] ?? p.x;
  }
  private prevY(i: number, p: { y: number }): number {
    return this.py[i] ?? p.y;
  }

  // ------------------------------------------------------------------------------------------------ the referee

  private referee(world: World): void {
    const r = this.men[0]!;
    const b = world.ball;
    let band: readonly [number, number] = REF.band.live;
    let vmax: number = REF.sprint;
    const stopped = world.dead;
    const waiting = world.restartLock !== null;
    r.walking = false;

    // the ball at rest on the centre spot is a kick-off about to be taken: he stands at the edge of the circle, on his side of the diagonal
    const kickoff = b.inNet === 0 && Math.hypot(b.x, b.y) < 0.8 && Math.hypot(this.bvx, this.bvy) < 0.5 && b.owner < 0;
    if (b.inNet !== 0 || kickoff) {
      // a goal: he walks to the middle, to the edge of the circle on his side of the diagonal
      this.setTarget(...this.circlePoint());
      r.walking = true;
      vmax = Math.hypot(r.x - this.tx, r.y - this.ty) > 15 ? REF.jog : REF.walk * 1.25;
    } else {
      if (stopped) {
        band = REF.band.stopped;
        vmax = REF.jog * 1.25;
      } else if (waiting) {
        band = REF.band.restart;
        vmax = REF.jog * 1.1;
      }
      this.aim(world, band);
    }
    // (far behind a ball that has gone: all he has)
    this.urgent = Math.hypot(r.x - b.x, r.y - b.y) > 19;
    if (vmax >= REF.sprint && this.urgent) vmax = REF.burst;
    this.move(world, r, vmax, true);
  }

  /** The edge of the centre circle on his side of the diagonal: where he stands for a kick-off and walks to after a goal. */
  private circlePoint(): [number, number] {
    const len = Math.hypot(L, W);
    return [(this.side * REF.circle * L) / len, (-this.side * REF.circle * W) / len];
  }

  private setTarget(x: number, y: number): void {
    this.tx = x;
    this.ty = y;
  }

  /** The place the referee would like to be, for a ball at the world's ball. */
  private aim(world: World, band: readonly [number, number]): void {
    const b = world.ball;
    // look a little ahead of a moving ball (the referee reads the play), and trail the way it goes
    const fast = clamp((Math.hypot(this.bvx, this.bvy) - 4) / 5, 0, 1); // a ball that is really travelling: he goes to where it is going
    let look = 1.1 + 0.8 * fast;
    let reach = 30;
    // a ball in the air (a keeper's long kick, a long pass, a clearance): he runs for where it will come down, as a referee reads a long
    // ball, instead of chasing it (time to land without drag; the air slows it, so a little short of the vacuum landing)
    if (b.z > 0.5 && b.vz > -20) {
      const g = 9.81;
      const t = (b.vz + Math.sqrt(b.vz * b.vz + 2 * g * b.z)) / g;
      look = Math.max(look, 0.85 * t);
      reach = 50;
    }
    const ax = clamp(b.x + clamp(this.bvx * look, -reach, reach), -L / 2, L / 2);
    const ay = clamp(b.y + clamp(this.bvy * look, -W, W), -W / 2, W / 2);
    this.lead += (clamp(this.bvx, -9, 9) - this.lead) * 0.04;
    // the diagonal runs from one corner to the opposite one, the side he stands on changes slowly (no flicker when the ball crosses it)
    const diagY = -(ax / (L / 2)) * (W / 2) * 0.55;
    const want = diagY - ay;
    if (Math.abs(want) > 9) this.side = want > 0 ? 1 : -1;
    // the nearer touchline decides it when the ball is out wide: he goes in from it, never between the ball and the line
    if (Math.abs(ay) > 14) this.side = ay > 0 ? -1 : 1;
    const mid = (band[0] + band[1]) / 2;
    let dx = 0;
    let dy = this.side * mid * 0.85;
    // keep the distance in the band
    let d = Math.hypot(dx, dy);
    if (d < mid) {
      const k = mid / Math.max(d, 1e-3);
      if (d < 1) {
        dx = 0;
        dy = this.side * mid;
      } else {
        dx *= k;
        dy *= k;
      }
      d = mid;
    }
    let x = ax + dx;
    let y = ay + dy;
    // out of the lines from the ball to the players of the side that has it (and the ones it is going to)
    const owner = world.players[b.owner];
    const team = owner ? owner.team : this.possession(world);
    if (team >= 0) {
      for (let i = 0; i < world.players.length; i++) {
        const p = world.players[i]!;
        if (!p.active || p.team !== team || i === b.owner) continue;
        const sx = p.x - b.x;
        const sy = p.y - b.y;
        const l2 = sx * sx + sy * sy;
        if (l2 < 36 || l2 > 45 * 45) continue;
        const t = clamp(((x - b.x) * sx + (y - b.y) * sy) / l2, 0, 1);
        const qx = b.x + sx * t;
        const qy = b.y + sy * t;
        let ex = x - qx;
        let ey = y - qy;
        const e = Math.hypot(ex, ey);
        if (e < 3.5) {
          if (e < 1e-3) {
            ex = -sy;
            ey = sx;
          }
          const k = (3.5 - e) / Math.max(Math.hypot(ex, ey), 1e-3);
          x += ex * k;
          y += ey * k;
        }
      }
    }
    // the band again, then the pitch
    let ox = x - b.x;
    let oy = y - b.y;
    let od = Math.hypot(ox, oy) || 1;
    const lo = band[0];
    const hi = band[1] + 7 * fast;
    if (od < lo || od > hi) {
      const k = clamp(od, lo, hi) / od;
      ox *= k;
      oy *= k;
      od *= k;
    }
    x = clamp(b.x + ox, -REF.inX, REF.inX);
    y = clamp(b.y + oy, -REF.inY, REF.inY);
    // the pitch cut the distance short: go the other way round the ball rather than stand on it
    if (Math.hypot(x - b.x, y - b.y) < lo - 1) {
      const sy = -Math.sign(b.y) || 1;
      y = clamp(b.y + sy * mid, -REF.inY, REF.inY);
      x = clamp(b.x + (Math.abs(b.x) > L / 2 - 14 ? -Math.sign(b.x) : Math.sign(this.lead || 1)) * Math.sqrt(Math.max(0, mid * mid - (y - b.y) ** 2)), -REF.inX, REF.inX);
    }
    // too far from the ball: the nearest place the band allows, on his side of it
    const r = this.men[0]!;
    if (Math.hypot(r.x - b.x, r.y - b.y) > REF.leash - 10) {
      const k = Math.hypot(r.x - b.x, r.y - b.y) || 1;
      const m = Math.min(band[1], band[0] + 3);
      x = clamp(b.x + ((r.x - b.x) / k) * m, -REF.inX, REF.inX);
      y = clamp(b.y + ((r.y - b.y) / k) * m, -REF.inY, REF.inY);
    }
    this.setTarget(x, y);
  }

  /** The team that has the ball, or the one that touched it last; -1 for nobody. */
  private possession(world: World): number {
    const p = world.players[world.ball.lastTouch];
    return p ? p.team : -1;
  }

  // ------------------------------------------------------------------------------------------------ steering

  /**
   * One step of a man towards the target: a speed he wants (his distance to go, plus how fast the target runs), the heading he turns to
   * at the turn rate of his speed, his acceleration limit; then the hard clearance from the players and the ball.
   */
  private move(world: World, m: Official, vcap: number, keepClear: boolean): void {
    const ex = this.tx - m.x;
    const ey = this.ty - m.y;
    const d = Math.hypot(ex, ey);
    // how fast the target itself runs (it follows the ball): going along with it is half of keeping up
    const e = 1 - Math.exp(-DT / 0.2);
    this.tvx += ((this.tx - this.lastTx) / DT - this.tvx) * e;
    this.tvy += ((this.ty - this.lastTy) / DT - this.tvy) * e;
    this.lastTx = this.tx;
    this.lastTy = this.ty;

    let dvx = ex * 0.75 + this.tvx * 0.8;
    let dvy = ey * 0.75 + this.tvy * 0.8;
    {
      const pull = Math.min(Math.hypot(dvx, dvy), vcap);
      const stand = d < 1.4 && Math.hypot(this.tvx, this.tvy) < 1.2;
      if (keepClear) {
        this.pick(world, m, stand ? 0 : pull, this.pickOut);
        dvx = this.pickOut[0];
        dvy = this.pickOut[1];
      } else if (stand) dvx = dvy = 0;
    }
    // (the wish is smoothed: a man passing must not turn him on the spot)
    const sm = 1 - Math.exp(-DT / 0.12);
    this.wx += (dvx - this.wx) * sm;
    this.wy += (dvy - this.wy) * sm;
    dvx = this.wx;
    dvy = this.wy;
    let want = Math.hypot(dvx, dvy);
    want = Math.min(want, vcap);
    // a far run is a sprint only when it is a long way; otherwise a jog. Not when the referee is far behind the play (`urgent`): then his
    // target runs on with the ball a few metres in front of him, and a jog towards it would leave him 30 m behind for seconds on end
    if (want > REF.jog && d < 9 && !(keepClear && this.urgent)) want = Math.max(REF.jog, Math.min(want, 2 + d * 0.5));

    let hd = want > 0.05 ? Math.atan2(dvy, dvx) : m.heading;
    let diff = wrap(hd - m.heading);
    // standing: he turns to the ball; a man turning from a run slows into it
    if (want < 0.3 && this.v < 0.4) {
      hd = Math.atan2(world.ball.y - m.y, world.ball.x - m.x);
      diff = wrap(hd - m.heading);
    } else if (Math.abs(diff) > 0.6) want = Math.min(want, Math.max(1.2, this.v * Math.max(0.35, Math.cos(diff))));
    const rate = REF.turnSlow + (REF.turnFast - REF.turnSlow) * clamp(this.v / REF.sprint, 0, 1);
    m.heading = wrap(m.heading + clamp(diff, -rate * DT, rate * DT));

    // speed: accelerate along the way he faces only as fast as a man can
    const along = Math.cos(wrap(hd - m.heading)) > 0.2 ? want : Math.min(want, 0.8);
    const dv = along - this.v;
    this.v += clamp(dv, -REF.decel * DT, REF.accel * DT);
    if (this.v < 0.02 && along === 0) this.v = 0;

    const ox = m.x;
    const oy = m.y;
    m.x += Math.cos(m.heading) * this.v * DT;
    m.y += Math.sin(m.heading) * this.v * DT;
    if (keepClear) this.clear(world, m);
    m.x = clamp(m.x, -L / 2 + 0.8, L / 2 - 0.8);
    m.y = clamp(m.y, -W / 2 + 0.8, W / 2 - 0.8);
    const moved = Math.hypot(m.x - ox, m.y - oy);
    if (moved > 0.5) this.jumps++;
    // what the solver is told: the speed he really made, not the one he wanted
    m.speed = Math.min(moved / DT, REF.burst * 1.15);
    this.v = Math.min(this.v, REF.burst);
  }

  /**
   * The velocity he sets out with: of 24 ways to go (and each at three speeds, and standing) the one that gets him nearest his target in
   * 0.8 s without coming within a few metres of anybody on the way, where everybody (and the ball) is taken to keep the speed they have.
   * A gap between two players is found, and a man in the way is gone round; steering by pushes alone got stuck between two of them.
   */
  private pick(world: World, m: Official, want: number, out: [number, number]): void {
    const T = [0.25, 0.5, 0.8, 1.1];
    const ps = world.players;
    const n = ps.length;
    const ox = this.obsX;
    const oy = this.obsY;
    let k = 0;
    for (let i = 0; i < n; i++) {
      const p = ps[i]!;
      if (!p.active) continue;
      ox[k] = p.x;
      oy[k] = p.y;
      this.obsVx[k] = (p.x - this.prevX(i, p)) / DT;
      this.obsVy[k] = (p.y - this.prevY(i, p)) / DT;
      k++;
    }
    const b = world.ball;
    ox[k] = b.x;
    oy[k] = b.y;
    this.obsVx[k] = b.vx;
    this.obsVy[k] = b.vy;
    k++;
    const heading = m.heading;
    const soft = this.urgent ? 2.5 : 9;
    let best = Infinity;
    let bx = 0;
    let by = 0;
    const speeds = want < 0.3 ? [0] : [want, want * 0.55, 0];
    for (const sp of speeds) {
      for (let a = 0; a < (sp === 0 ? 1 : 24); a++) {
        const ang = (a / 24) * Math.PI * 2;
        const vx = Math.cos(ang) * sp;
        const vy = Math.sin(ang) * sp;
        let cost = 0;
        // where it gets him
        const gx = m.x + vx * 0.8 - this.tx;
        const gy = m.y + vy * 0.8 - this.ty;
        cost += Math.hypot(gx, gy);
        // a turn costs (he cannot make it at once), and so does being slower than he wants
        if (sp > 0) cost += Math.abs(wrap(ang - heading)) * 1.1 * Math.min(1, sp / 3);
        cost += (want - sp) * 0.35;
        // he stays on the pitch
        const ex = m.x + vx * 0.5;
        const ey = m.y + vy * 0.5;
        if (Math.abs(ex) > L / 2 - 0.8 || Math.abs(ey) > W / 2 - 0.8) cost += 60;
        for (let t = 0; t < 4; t++) {
          const tt = T[t]!;
          const rx = m.x + vx * tt;
          const ry = m.y + vy * tt;
          for (let q = 0; q < k; q++) {
            const dx = rx - (ox[q]! + this.obsVx[q]! * tt);
            const dy = ry - (oy[q]! + this.obsVy[q]! * tt);
            const d2 = dx * dx + dy * dy;
            if (d2 < 20) {
              const d = Math.sqrt(d2);
              cost += d < 2.7 ? 400 : (4.4 - d) * (4.4 - d) * soft;
            }
          }
        }
        if (cost < best) {
          best = cost;
          bx = vx;
          by = vy;
        }
      }
    }
    out[0] = bx;
    out[1] = by;
  }
  private readonly obsX = new Float64Array(24);
  private readonly obsY = new Float64Array(24);
  private readonly obsVx = new Float64Array(24);
  private readonly obsVy = new Float64Array(24);
  private readonly pickOut: [number, number] = [0, 0];

  /** The hard rule: pushed out of anybody closer than `REF.clearance`, a few passes so that two at once are both met. */
  private clear(world: World, m: Official): void {
    const c = REF.clearance;
    for (let pass = 0; pass < 12; pass++) {
      let moved = false;
      const away = (x: number, y: number) => {
        const dx = m.x - x;
        const dy = m.y - y;
        const d = Math.hypot(dx, dy);
        if (d >= c) return;
        const nx = d > 1e-4 ? dx / d : Math.cos(m.heading + Math.PI);
        const ny = d > 1e-4 ? dy / d : Math.sin(m.heading + Math.PI);
        m.x = x + nx * c;
        m.y = y + ny * c;
        moved = true;
      };
      for (const p of world.players) if (p.active) away(p.x, p.y);
      away(world.ball.x, world.ball.y);
      if (!moved) break;
    }
    // still too near somebody (squeezed between two): the nearest spot, by a ring of tries, that is clear of everybody
    const nearest = (x: number, y: number): number => {
      let d = Math.hypot(x - world.ball.x, y - world.ball.y);
      for (const p of world.players) if (p.active) d = Math.min(d, Math.hypot(x - p.x, y - p.y));
      return d;
    };
    if (nearest(m.x, m.y) < c - 0.02) {
      let best = nearest(m.x, m.y);
      let bx = m.x;
      let by = m.y;
      for (let r = 0.25; r <= 3 && best < c - 0.02; r += 0.25) {
        for (let a = 0; a < 16; a++) {
          const x = clamp(m.x + Math.cos((a / 16) * Math.PI * 2) * r, -L / 2 + 0.8, L / 2 - 0.8);
          const y = clamp(m.y + Math.sin((a / 16) * Math.PI * 2) * r, -W / 2 + 0.8, W / 2 - 0.8);
          const d = nearest(x, y);
          if (d > best) {
            best = d;
            bx = x;
            by = y;
          }
        }
      }
      m.x = bx;
      m.y = by;
    }
  }

  // ------------------------------------------------------------------------------------------------ an assistant

  /** `half`: +1 or -1, the half of the pitch (the sign of x) he runs in. `i` 1 is on the +y line. */
  private assistant(world: World, i: number, half: 1 | -1, put = false): void {
    const a = this.men[i]!;
    const line = (i === 1 ? 1 : -1) * (W / 2 + REF.lineOut);
    const b = world.ball;
    // the second-last defender of the team defending this half: the goalkeeper counts, so it is the second nearest to the goal line
    let team = -1;
    for (const p of world.players) if (p.active && p.keeper.side === half) team = p.team;
    let first = -Infinity;
    let second = -Infinity;
    if (team >= 0) {
      for (const p of world.players) {
        if (!p.active || p.team !== team) continue;
        const v = p.x * half;
        if (v > first) {
          second = first;
          first = v;
        } else if (v > second) second = v;
      }
    }
    // the ball in his half counts too, and he is never behind the halfway line
    const level = clamp(Math.max(0, second === -Infinity ? 0 : second, b.x * half), 0, L / 2);
    const tx = level * half;
    if (put) {
      this.lastLevel[i] = tx;
      this.levelV[i] = 0;
      a.x = tx;
      a.y = line;
      a.speed = 0;
      a.heading = i === 1 ? -Math.PI / 2 : Math.PI / 2;
      a.cut = true;
      return;
    }
    const ex = tx - a.x;
    const d = Math.abs(ex);
    // he follows the line: a jog, a sprint only when far behind it, and he stands within a step of it
    const tv = (tx - this.lastLevel[i]!) / DT;
    this.lastLevel[i] = tx;
    this.levelV[i] = this.levelV[i]! + (tv - this.levelV[i]!) * 0.08;
    const follow = Math.max(0, this.levelV[i]! * (ex >= 0 ? 1 : -1));
    let want = d < 0.5 ? 0 : clamp(d * 1.9 + follow, 0, d > 5 ? REF.sprint * 0.95 : REF.jog * 1.2);
    const dir = ex >= 0 ? 1 : -1;
    // he runs the way he faces: to turn round he first slows right down, then turns, then goes
    const face = dir > 0 ? 0 : Math.PI;
    const standing = i === 1 ? -Math.PI / 2 : Math.PI / 2;
    const aim = want > 0 ? face : standing;
    const diff = wrap(aim - a.heading);
    const rate = REF.turnSlow + (REF.turnFast - REF.turnSlow) * clamp(a.speed / REF.sprint, 0, 1);
    const facing = Math.abs(wrap(face - a.heading)) < 0.45;
    if (!facing) want = 0;
    if (a.speed < 1.5 || facing) a.heading = wrap(a.heading + clamp(diff, -rate * DT, rate * DT));
    a.speed += clamp(want - a.speed, -REF.decel * DT, REF.accel * DT);
    if (a.speed < 0.02 && want === 0) a.speed = 0;
    const ox = a.x;
    const way = Math.cos(a.heading) >= 0 ? 1 : -1;
    // (he stays in his own half: at most he is on the halfway line)
    a.x = clamp(a.x + way * a.speed * DT, half > 0 ? 0 : -L / 2, half > 0 ? L / 2 : 0);
    a.y = line;
    a.speed = Math.abs(a.x - ox) / DT;
    // the flag: up while the ball is dead out of play on his touchline, pointing the way the play goes after it
    const out = b.z < 1 && Math.abs(b.y) >= W / 2 - 0.2 && Math.sign(b.y) === (i === 1 ? 1 : -1) && (world.dead || world.restartLock !== null);
    if (out && Math.abs(b.x - a.x) < 40) {
      a.flag += DT;
      a.flagDir = i === 1 ? -1 : 1;
    } else a.flag = Math.max(0, a.flag - DT * 3);
  }
}

// ------------------------------------------------------------------------------------------------ the flag arm

/** A flag arm raised: the shoulder's turn (pitch, forward and up) and the elbow's bend, for the weight 1 (radians). */
const FLAG_UP = { pitch: (-168 * Math.PI) / 180, roll: (-8 * Math.PI) / 180, bend: (8 * Math.PI) / 180 } as const;
/** A flag carried: the arm a little forward, the elbow bent. */
const FLAG_CARRY = { pitch: (-30 * Math.PI) / 180, bend: (38 * Math.PI) / 180 } as const;
const q8 = new Float64Array(8);

/**
 * An assistant's right arm in a pose: carrying the flag (`w` 0) or straight up with it (`w` 1), into `out` (a copy of `pose` with the
 * shoulder and elbow turned). Done on the pose, so that the body's helper bones follow the arm. Allocates nothing.
 */
export function flagArmPose(pose: Pose, w: number, out: Pose): Pose {
  out.rootPos.set(pose.rootPos);
  out.rootRot.set(pose.rootRot);
  out.local.set(pose.local);
  const pitch = FLAG_CARRY.pitch + (FLAG_UP.pitch - FLAG_CARRY.pitch) * w;
  const bend = FLAG_CARRY.bend + (FLAG_UP.bend - FLAG_CARRY.bend) * w;
  const hold = 0.8 + 0.2 * w; // carried, a little of the arm's swing stays; up, none
  quatFromYawPitchRoll(q8, 0, 0, pitch, -FLAG_UP.roll * w);
  slerpQuat(out.local, J.shoulderR * 4, pose.local, J.shoulderR * 4, q8, 0, hold);
  quatFromAxisAngle(q8, 4, 0, 0, 1, -bend);
  slerpQuat(out.local, J.elbowR * 4, pose.local, J.elbowR * 4, q8, 4, hold);
  return out;
}

