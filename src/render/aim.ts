/**
 * Penalties and free kicks near goal, as the drawing sees them: who takes it, whose aim is shown and how openly, and where the shot would
 * pass the wall. Read from the match every frame; nothing in the match is changed, and there is no three.js or browser here.
 *
 * What the mark says is where he aims, never where the ball will end: the simulation adds its aim error at the strike, and a curl bends the
 * ball after it. The computer's own aim is never shown.
 *
 * With a person in goal against a person at the spot the mark would give the penalty away, for both look at one screen. So there it is
 * small and faint while the kicker settles, and goes out the moment he presses Shoot: where he moves it after that is his secret.
 */
import { SIM } from '../sim/config';
import { flight, launchSpeeds } from '../sim/ai/kickmath';
import { planAimedShot } from '../sim/aim';
import type { Match } from '../sim/match';
import { FK, nearGoal } from '../sim/rules/freekick';

export interface AimShown {
  /** -1 (his left) to 1 (his right); the world's y and the height at the goal line. */
  lateral: number;
  y: number;
  z: number;
  /** How hard a twist bends it: -1 to his left, 1 to his right. */
  curl: number;
  /** The power the held Shoot has (0..1), and that it is held at all. */
  power: number;
  charging: boolean;
  /** It would go wide or over where it is now. */
  off: boolean;
  /** 'open': plain to see. 'faint': small and pale, another person is on this screen. 'secret': not drawn. */
  show: 'open' | 'faint' | 'secret';
  /** Where the shot passes the wall (the world's x, y and height), and whether a man of the wall is in its way. */
  wall: { x: number; y: number; z: number; blocked: boolean } | null;
}

export interface SetPieceView {
  kind: 'penalty' | 'freeKick';
  /** The goal it is taken at: the sign of x. Where the ball lies. */
  goalSide: -1 | 1;
  ballX: number;
  ballY: number;
  taker: number;
  /** The human who takes it and the one in goal (0 or 1), or -1. */
  takerHuman: number;
  keeperHuman: number;
  /** The phone's tilt moves the mark (false: the stick or the keys). */
  tilt: boolean;
  /** He stands at the ball: his aim is live. */
  ready: boolean;
  /** Let go: his foot is on its way to the ball. */
  striking: boolean;
  aim: AimShown | null;
}

/** The mark is drawn this far ahead of the simulation's smoothing (s), so it seems to hang on the phone. It never passes where the tilt points. */
const LEAD = 0.05;
const SMOOTH = 0.12;
/** The power the wall mark supposes while Shoot is not held yet. */
const USUAL_POWER = 0.7;
/** A wall man's reach: to either side (m) and up (m). */
const MAN = { half: 0.5, top: 1.95 } as const;

export class AimReader {
  private taker = -1;
  private steps = -1;
  private lateral = 0;
  private z = 0;
  private leadL = 0;
  private leadZ = 0;
  private wallKey = '';
  private wall: AimShown['wall'] = null;

  /** Null when no penalty or free kick near goal is being taken. */
  read(m: Match): SetPieceView | null {
    const sp = m.setPiece;
    if (!sp || (sp.kind !== 'penalty' && sp.kind !== 'freeKick')) return null;
    const goalSide = m.attackDir[sp.team] as -1 | 1;
    if (sp.kind === 'freeKick' && (!sp.direct || !nearGoal(sp.x, sp.y, goalSide))) return null;
    const human = (i: number): number => (m.control && i >= 0 ? m.control.humanOf(i) : -1);
    const taker = m.world.players[sp.taker]!;
    const view: SetPieceView = {
      kind: sp.kind,
      goalSide,
      ballX: sp.x,
      ballY: sp.y,
      taker: sp.taker,
      takerHuman: human(sp.taker),
      keeperHuman: sp.kind === 'penalty' ? human(sp.keeper) : -1,
      tilt: m.aim?.usingTilt ?? false,
      ready: sp.readyStep >= 0,
      striking: taker.kick.active,
      aim: null,
    };
    const aim = m.aim;
    if (view.takerHuman < 0 || !aim || !view.ready) {
      this.taker = -1;
      return view;
    }
    // a little ahead of the simulation's smoothing (the tilt only: a stick moves the mark at a steady pace and stops dead)
    const n = m.steps - this.steps;
    if (this.taker !== sp.taker || n < 0 || n > 30 || !aim.usingTilt) this.leadL = this.leadZ = 0;
    else if (n > 0) {
      const k = (SMOOTH / SIM.dt / n) * (1 - Math.exp(-LEAD / SMOOTH));
      this.leadL = (aim.lateral - this.lateral) * k;
      this.leadZ = (aim.z - this.z) * k;
    }
    if (n !== 0 || this.taker !== sp.taker) {
      this.lateral = aim.lateral;
      this.z = aim.z;
      this.steps = m.steps;
      this.taker = sp.taker;
    }
    const at = aim.snapshot(Math.min(1, taker.hold.shoot / SIM.kick.shootHold));
    const lateral = Math.max(-1, Math.min(1, at.lateral + this.leadL));
    const y = Math.abs(at.lateral) > 1e-6 ? (at.y * lateral) / at.lateral : 0;
    const z = Math.max(0.1, at.z + this.leadZ);
    const rival = m.control !== null && m.control.seats.some((s) => s.team !== sp.team);
    const charging = taker.hold.shoot > 0 || view.striking;
    const power = view.striking ? taker.kick.power : at.power;
    view.aim = {
      lateral, y, z, power, charging,
      curl: Math.max(-1, Math.min(1, -(view.striking ? taker.kick.curl : at.curl) / 8)),
      off: Math.abs(y) > SIM.goal.width / 2 || z > SIM.goal.height,
      show: view.keeperHuman >= 0 && charging ? 'secret' : rival ? 'faint' : 'open',
      wall: sp.kind === 'freeKick' && sp.wall.length >= 2 ? this.pass(m, goalSide, y, z, charging ? power : USUAL_POWER) : null,
    };
    return view;
  }

  /** Where a shot at (y, z) with this power passes the wall. Worked out again only when one of them has changed enough to see. */
  private pass(m: Match, goalSide: -1 | 1, y: number, z: number, power: number): AimShown['wall'] {
    const sp = m.setPiece!;
    const key = `${Math.round(y * 20)}|${Math.round(z * 20)}|${Math.round(power * 20)}|${Math.round((m.steps - sp.startStep) / 12)}`;
    if (key === this.wallKey) return this.wall;
    this.wallKey = key;
    const w = m.world;
    const p = w.players[sp.taker]!;
    const body = { x: p.x, y: p.y, heading: p.heading, speed: 0, strongFoot: p.strongFoot, shotMax: w.bodyOf(p).shotMax };
    const shot = planAimedShot(body, goalSide * (SIM.pitch.length / 2), y, z, power, 0, null, 0);
    const men = sp.wall.map((i) => w.players[i]!);
    const cx = men.reduce((a, q) => a + q.x, 0) / men.length - sp.x;
    const cy = men.reduce((a, q) => a + q.y, 0) / men.length - sp.y;
    const d2 = cx * cx + cy * cy;
    const along = shot.dx * cx + shot.dy * cy;
    if (d2 < 4 || along <= 0) return (this.wall = null);
    const dist = d2 / along;
    if (dist > FK.wallDistance * 1.6) return (this.wall = null); // (he aims so wide that it never comes by them)
    let up = 0;
    flight(launchSpeeds('shoot', power, body.shotMax).h, shot.vz, 3, (_t, d, zz) => {
      up = zz;
      return d >= dist;
    });
    const x = sp.x + shot.dx * dist;
    const yy = sp.y + shot.dy * dist;
    const gap = Math.min(...men.map((q) => Math.hypot(q.x - x, q.y - yy)));
    return (this.wall = { x, y: yy, z: up, blocked: gap < MAN.half && up < MAN.top });
  }
}
