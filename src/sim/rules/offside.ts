/**
 * Offside (Milestone 4, step 4; Law 11, research section 11.4). Pure: it reads what the world holds after a step (the players, the
 * ball, the last kick) and draws no random numbers and keeps no clock of its own, so the same play always gets the same call. The
 * match (src/sim/match.ts) owns what follows: the stop, the restart and the event list; the computer players read the same line
 * (`offsideLine`) so that "level" means the same thing to the law and to them.
 *
 * THE POSITION. A man is in an offside position when any scoring part of him (head, body, feet; not arms) is in the opponents' half
 * and nearer their goal line than both the ball and the second-last opponent. Level is onside. The game's players are a point (their
 * place) and a heading, so the body is modelled as an extent along the pitch: from his place, `torso` (0.15 m: the half-depth of
 * the chest and back) plus `foot` (0.15 m) more when he faces the way it is measured (the leading foot or knee ahead of the torso),
 * scaled down to nothing when he faces away. The same extent is used for the attacker (towards the goal he attacks) and for the
 * opponents (the part of them nearest their own goal line, which is the same direction), so two players level on the pitch with the
 * same heading are level in the Law's sense, and `level is onside` needs no special case. The goalkeeper counts as an opponent.
 *
 * THE MOMENT. It is judged at the instant a teammate plays or touches the ball: a kick of any kind (pass, shot, throw by a keeper in
 * open play, long ball), or a deflection off him. The ball's place is where it was when it left the foot (`lastKick`). Everybody of
 * his team who is in an offside position then (the kicker never is: he is the one playing) is flagged and stays flagged until the
 * judgement ends.
 *
 * THE OFFENCE. A flagged man is only guilty when he becomes involved in active play before another teammate plays the ball or the
 * opponents deliberately play it. Here that is: he plays the ball (a kick), takes control of it, or touches it (a deflection); or he
 * challenges an opponent for it (the ball is loose, within `challengeBall` m of him and of that opponent, and the two are within
 * `challengeMan` m of each other). Blocking a keeper's line of sight and "the obvious intended receiver who goes for the ball" are
 * left out on purpose: the second is the same as touching it, the first needs a judgement of intent the game cannot make. The
 * judgement ends, with no offence, when:
 *  - an opponent takes control of the ball or kicks it (deliberate play), or slides at it;
 *  - a teammate takes control of it (the next kick, if any, is judged afresh);
 *  - the ball goes out, a goal is scored, a foul is called or any restart is set up (`clear`).
 * It does not end when the ball merely deflects off an opponent or he parries or beats it with a hand (not deliberate play, and a
 * deliberate save keeps the offside; the Law's other cases, a rebound off a post or the bar, are the same: only a touch by a man
 * ends or flags it). A restart taker's own kick (throw-in, goal kick, corner) starts no judgement: nobody is offside directly from it.
 * The restart for an offence is an indirect free kick to the other team where he became involved (the match does it).
 */
import { SIM } from '../config';
import type { Player, World } from '../world';

export const OFFSIDE = {
  /** The body's extent along the pitch from his place (m): the chest and back, then the leading foot when he faces that way. */
  torso: 0.15,
  foot: 0.15,
  /** Challenging for the ball: the ball is loose and within this of the flagged man and of the opponent (m), and the two are within `challengeMan` of each other. */
  challengeBall: 2,
  /** ... and the ball is no higher than this above the ground (m): a lofted ball sailing over them is not being challenged for. */
  challengeHeight: 2.2,
  challengeMan: 1.5,
  /** A judgement left standing this long (s) is dropped: the ball has long since gone on and nobody can say what he is doing there. */
  maxSeconds: 12,
  /** Equal to within this is level (m): float noise, nothing more. */
  epsilon: 1e-9,
} as const;

/** The furthest scoring part of a player along `dir` (+1 or -1, the way the pitch's x grows towards the goal that is being measured), as a distance u along that way (m, 0 on the halfway line). */
export function extentU(p: Pick<Player, 'x' | 'heading'>, dir: number): number {
  const facing = Math.max(0, Math.cos(p.heading) * dir);
  return p.x * dir + OFFSIDE.torso + OFFSIDE.foot * facing;
}

/** Where team `team`'s attackers become offside: along their attacking direction `dir`, the ball, the second-last opponent and the halfway line, whichever is furthest forward. */
export interface OffsideLine {
  team: number;
  dir: number;
  /** The threshold along the attack (m, from halfway): an extent above it is offside, equal or below is onside. */
  u: number;
  /** The same as a place on the pitch (world x). */
  x: number;
  ballU: number;
  /** The second-last opponent's extent (m along the attack; -Infinity when there are fewer than two) and who he is (world index, -1 none). */
  secondLastU: number;
  secondLast: number;
}

/** The line for `team` attacking along `dir`, from the world as it stands, with the ball at `ballX` (default: where it is now). */
export function offsideLine(world: World, team: number, dir: number, ballX: number = world.ball.x): OffsideLine {
  let top = -Infinity;
  let second = -Infinity;
  let secondIdx = -1;
  let topIdx = -1;
  for (let i = 0; i < world.players.length; i++) {
    const p = world.players[i] as Player;
    if (!p.active || p.team === team) continue;
    const e = extentU(p, dir);
    if (e > top) {
      second = top;
      secondIdx = topIdx;
      top = e;
      topIdx = i;
    } else if (e > second) {
      second = e;
      secondIdx = i;
    }
  }
  const ballU = ballX * dir;
  const u = Math.max(0, ballU, second);
  return { team, dir, u, x: u * dir, ballU, secondLastU: second, secondLast: secondIdx };
}

/** Is a player with this extent (see `extentU`) in an offside position against this line? */
export function inOffsidePosition(extent: number, line: Pick<OffsideLine, 'u'>): boolean {
  return extent > line.u + OFFSIDE.epsilon;
}

/** What the referee calls: who, which team, when and where, and what he did to become involved. */
export interface OffsideCall {
  /** The match step (the world's step count) of the call. */
  step: number;
  /** The flagged man (world index) and his team. */
  offender: number;
  team: 0 | 1;
  /** The teammate whose play judged him (world index) and when (the world's step count). */
  passer: number;
  passStep: number;
  reason: 'played' | 'touched' | 'challenged';
  /** Where he was when he became involved: where the free kick goes. */
  x: number;
  y: number;
}

/** What touched the ball on a step. */
type Touch = 'kick' | 'gain' | 'touch';

/**
 * Watches one match for offside. `observe` is called after every live step (the match does not call it while play is stopped, and
 * calls `clear` at every stoppage); it returns a call when a flagged man has just become involved.
 */
export class OffsideWatch {
  /** A judgement is standing: whose play made it, and who was flagged (index = world index). */
  active = false;
  team: 0 | 1 = 0;
  passer = -1;
  passStep = -1;
  readonly flagged: boolean[];
  /** How many were flagged by the last judgement, and every judgement made so far (for tests and reports). */
  flaggedCount = 0;
  judgements = 0;
  private prevOwner = -1;
  private prevContact = -1;

  constructor(players: number) {
    this.flagged = new Array<boolean>(players).fill(false);
  }

  /** A stoppage or a restart: no judgement stands, and the ball's last owner and toucher are taken as they are now. */
  clear(world: World): void {
    this.active = false;
    this.passer = -1;
    this.flagged.fill(false);
    this.flaggedCount = 0;
    this.prevOwner = world.ball.owner;
    this.prevContact = world.ball.lastContact;
  }

  /** The players flagged now, as world indices. */
  flaggedList(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.flagged.length; i++) if (this.flagged[i]) out.push(i);
    return out;
  }

  /** The judgement of one teammate playing the ball: who of `team` is in an offside position when the ball is at `ballX`, `actor` excepted. */
  private record(world: World, team: 0 | 1, actor: number, dir: number, ballX: number): void {
    const line = offsideLine(world, team, dir, ballX);
    this.flagged.fill(false);
    this.flaggedCount = 0;
    for (let i = 0; i < world.players.length; i++) {
      const p = world.players[i] as Player;
      if (!p.active || p.team !== team || i === actor) continue;
      if (inOffsidePosition(extentU(p, dir), line)) {
        this.flagged[i] = true;
        this.flaggedCount++;
      }
    }
    this.active = true;
    this.team = team;
    this.passer = actor;
    this.passStep = world.steps;
    this.judgements++;
  }

  private call(world: World, who: number, reason: OffsideCall['reason']): OffsideCall {
    const p = world.players[who] as Player;
    const call: OffsideCall = { step: world.steps, offender: who, team: this.team, passer: this.passer, passStep: this.passStep, reason, x: p.x, y: p.y };
    this.active = false;
    this.flagged.fill(false);
    this.flaggedCount = 0;
    return call;
  }

  /**
   * One live step has just been played. `attackDir[t]` is the way team t attacks along x. Returns the offence if a flagged man became
   * involved on it.
   */
  observe(world: World, attackDir: readonly [number, number]): OffsideCall | null {
    const b = world.ball;
    const k = world.lastKick;
    let actor = -1;
    let touch: Touch = 'touch';
    if (k.step >= 0 && k.step === world.steps - 1) {
      actor = k.player;
      touch = 'kick';
    } else if (b.owner >= 0 && b.owner !== this.prevOwner) {
      actor = b.owner;
      touch = 'gain';
    } else if (b.owner < 0 && b.lastContact >= 0 && b.lastContact !== this.prevContact) {
      actor = b.lastContact;
      touch = 'touch';
    }
    this.prevOwner = b.owner;
    this.prevContact = b.lastContact;

    if (this.active && (world.steps - this.passStep) * SIM.dt > OFFSIDE.maxSeconds) {
      this.active = false;
      this.flagged.fill(false);
      this.flaggedCount = 0;
    }

    let result: OffsideCall | null = null;
    if (actor >= 0) {
      const ap = world.players[actor] as Player;
      const team = ap.team as 0 | 1;
      if (this.active && team === this.team) {
        if (this.flagged[actor]) {
          result = this.call(world, actor, touch === 'kick' ? 'played' : 'touched');
        } else if (touch === 'gain') {
          // a teammate has taken control: the old judgement is over, the next kick will be judged afresh
          this.active = false;
          this.flagged.fill(false);
          this.flaggedCount = 0;
        } else {
          this.record(world, team, actor, attackDir[team] as number, touch === 'kick' ? k.x : b.x);
        }
      } else if (this.active) {
        // an opponent: his deliberate play (a kick, taking control, a slide) ends it; a deflection or a parry leaves it standing
        if (touch !== 'touch' || ap.slide.active) {
          this.active = false;
          this.flagged.fill(false);
          this.flaggedCount = 0;
          if (touch === 'kick') this.record(world, team, actor, attackDir[team] as number, k.x);
        }
      } else if (touch !== 'gain') {
        this.record(world, team, actor, attackDir[team] as number, touch === 'kick' ? k.x : b.x);
      }
    }
    if (result || !this.active || b.owner >= 0 || b.z > OFFSIDE.challengeHeight) return result;

    // challenging for the loose ball: a flagged man and an opponent both at it
    for (let i = 0; i < this.flagged.length; i++) {
      if (!this.flagged[i]) continue;
      const p = world.players[i] as Player;
      if (Math.hypot(p.x - b.x, p.y - b.y) > OFFSIDE.challengeBall) continue;
      for (let j = 0; j < world.players.length; j++) {
        const o = world.players[j] as Player;
        if (!o.active || o.team === p.team) continue;
        if (Math.hypot(o.x - b.x, o.y - b.y) <= OFFSIDE.challengeBall && Math.hypot(o.x - p.x, o.y - p.y) <= OFFSIDE.challengeMan) return this.call(world, i, 'challenged');
      }
    }
    return null;
  }
}
