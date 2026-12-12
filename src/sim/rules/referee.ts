/**
 * The referee (Milestone 4, step 1): judges every challenge that made contact with a man, and plays advantage. Pure: it
 * reads what the world recorded (`World.lastChallenges`) and where everybody is, draws no random numbers and keeps no clock
 * of its own, so the same challenge always gets the same decision. The match (src/sim/match.ts) owns what follows from it:
 * the stop, the restart, the card book and the event list.
 *
 * The three grades of Law 12 (research section 11.5) are read from three things the physics measured:
 *  - how the tackler came at the man: from the front is least dangerous, from the side more, from behind most (`approach`);
 *  - how fast he was going when he got there (`closing`);
 *  - whether his feet reached the ball first (`ballFirst`): a ball-first challenge is not a foul unless it is extreme.
 * They add up to a severity: below `REF.carelessBelow` the challenge is careless (a free kick, no card), up to
 * `REF.recklessBelow` reckless ("disregard to the danger", a yellow card), above it excessive force (serious foul play, a red).
 *
 * Two more things can raise a card whatever the grade (the Law: "the tactical impact is the determining factor"):
 *  - stopping a promising attack: a yellow, when the man had the ball, was running at goal in the attacking half and few
 *    defenders were in the way;
 *  - denying an obvious goal-scoring opportunity (DOGSO): a red, when the man had the ball under control, was heading for goal,
 *    was close to it and no other defender (the keeper does not count) stood between. In the offender's penalty area, when the
 *    offence was a genuine attempt to play the ball (the feet were on their way to it and he did not come from behind), it is a
 *    yellow instead: the penalty is punishment enough ("double punishment" reduction).
 *
 * Advantage (Law 5, research section 11.6): when the fouled team keeps a good chance the referee lets play go on for
 * `REF.advantageSeconds`, then comes back to the foul if the advantage did not ensue. The Laws give no number ("a few
 * seconds"); 3 s is the research's proposed value, long enough for a pass and a run on the match's 9x clock to be seen and
 * short enough that a lost ball is called back while it still matters.
 */
import { STARTERS } from '../../data/team';
import { SIM } from '../config';
import type { ChallengeEvent, Player, World } from '../world';

export const REF = {
  /** Severity = how he came at the man + how fast. Under `carelessBelow`: careless; under `recklessBelow`: reckless; above: excessive force. */
  carelessBelow: 1.25,
  recklessBelow: 1.65,
  /** A ball-first challenge is only a foul at all from this severity up (a boot from behind at full speed), and then reckless. */
  ballFirstFoulFrom: 1.85,
  /** How he came at him: weight by the angle round the man's front (rad): from the front, the side, and from behind; linear between the marks. */
  approachFront: 0.1,
  approachSide: 0.4,
  approachBehind: 1.0,
  frontUntil: (40 * Math.PI) / 180,
  sideAt: (100 * Math.PI) / 180,
  behindFrom: (150 * Math.PI) / 180,
  /** Speed weight: nothing at or below `speedFrom` m/s, 1 at `speedFull`. */
  speedFrom: 3,
  speedFull: 10.5,

  /** A promising attack: the man had the ball, beyond halfway, moving at least this fast (m/s) within this angle of the goal, with at most this many defenders goal-side. */
  promisingSpeed: 4.5,
  promisingAngle: (60 * Math.PI) / 180,
  promisingDefenders: 2,
  /** DOGSO: the man had the ball, within this distance (m) of the middle of the goal, heading for it within this angle, no other outfield defender goal-side within this width (m). */
  dogsoDistance: 30,
  dogsoAngle: (55 * Math.PI) / 180,
  dogsoMinSpeed: 2.5,
  dogsoBand: 12,
  /** Defenders who have just been passed (this far behind the man, m) still count as in the way. */
  inWayMargin: 0.5,
  /** A genuine attempt to play the ball: the ball was this close to his feet (m) and he did not come from further round than this angle. */
  attemptBallDist: 1.5,
  attemptAngle: (110 * Math.PI) / 180,

  /** Advantage: how long play goes on (s); and when it is offered: a teammate of the fouled man within `nearRange` m of the ball and `nearGap` m nearer than any opponent, the ball within `goalRange` m of the goal he attacks. */
  advantageSeconds: 3,
  nearRange: 12,
  nearGap: 1,
  goalRange: 45,
  /** In the penalty area play goes on only when the attack clearly continues: a bigger lead and a smaller range. */
  areaNearRange: 5,
  areaNearGap: 2,
} as const;

export type Offence = 'none' | 'careless' | 'reckless' | 'excessive';
export type Card = 'none' | 'yellow' | 'red';
export type CardReason = 'none' | 'reckless' | 'promisingAttack' | 'dogso' | 'dogsoInAreaAttempt' | 'excessiveForce';

/** The referee's decision on one challenge. */
export interface Decision {
  foul: boolean;
  offence: Offence;
  /** The card the offence earns if play is stopped for it (advantage can change it: see `cardAfterAdvantage`). */
  card: Card;
  cardReason: CardReason;
  /** The foul stopped a promising attack / denied an obvious goal-scoring opportunity (before the in-area reduction), and it happened in the offender's penalty area. */
  promising: boolean;
  dogso: boolean;
  inArea: boolean;
  /** The challenge was a genuine attempt to play the ball. */
  attemptedBall: boolean;
  severity: number;
}

/** What the referee needs to know about the moment besides the challenge itself. */
export interface FoulContext {
  /** The direction (x, +1 or -1) the man's team attacks. */
  victimDir: number;
  /** Other outfield defenders (not the tackler, not the goalkeeper (slot 0), not on the ground) goal-side of the man within `REF.dogsoBand` of his line. */
  defendersBetween: number;
  /** The foul happened inside the penalty area the man's team attacks. */
  inArea: boolean;
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** How dangerous the way he came at the man was: `approachFront` from the front up to `approachBehind` from behind. `approach`: 0 in front of the man, pi behind him. */
export function approachWeight(approach: number): number {
  if (approach <= REF.frontUntil) return REF.approachFront;
  if (approach <= REF.sideAt) return REF.approachFront + ((REF.approachSide - REF.approachFront) * (approach - REF.frontUntil)) / (REF.sideAt - REF.frontUntil);
  if (approach <= REF.behindFrom) return REF.approachSide + ((REF.approachBehind - REF.approachSide) * (approach - REF.sideAt)) / (REF.behindFrom - REF.sideAt);
  return REF.approachBehind;
}

/** How hard he came: 0 at a walk to 1 at the fastest slide. */
export function speedWeight(closing: number): number {
  return clamp((closing - REF.speedFrom) / (REF.speedFull - REF.speedFrom), 0, 1);
}

/** The severity of a challenge (see the header): the way he came plus the speed. */
export function severity(c: Pick<ChallengeEvent, 'approach' | 'closing'>): number {
  return approachWeight(c.approach) + speedWeight(c.closing);
}

/** Builds the context for a challenge from the world: who is in the way and whether it was in the area. `victimDir` is the way the man's team attacks. */
export function contextFor(world: World, c: ChallengeEvent, victimDir: number): FoulContext {
  let between = 0;
  const v = world.players[c.victim] as Player;
  for (let i = 0; i < world.players.length; i++) {
    const p = world.players[i] as Player;
    if (!p.active || i === c.tackler || p.team === v.team || i % STARTERS === 0 || p.knocked > 0 || p.slide.active) continue;
    if ((p.x - v.x) * victimDir < -REF.inWayMargin) continue; // behind him
    if (Math.abs(p.y - v.y) > REF.dogsoBand) continue;
    between++;
  }
  // the area he attacks: the goal at x = victimDir * half the length
  const inArea = world.inArea(victimDir, c.x, c.y);
  return { victimDir, defendersBetween: between, inArea };
}

/** Judges one challenge. Pure: the same challenge and context always give the same decision. */
export function judge(c: ChallengeEvent, ctx: FoulContext): Decision {
  const sev = severity(c);
  const none: Decision = { foul: false, offence: 'none', card: 'none', cardReason: 'none', promising: false, dogso: false, inArea: ctx.inArea, attemptedBall: false, severity: sev };
  if (c.ballFirst && sev < REF.ballFirstFoulFrom) return none;
  const offence: Offence = c.ballFirst ? 'reckless' : sev < REF.carelessBelow ? 'careless' : sev < REF.recklessBelow ? 'reckless' : 'excessive';
  const attemptedBall = c.ballFirst || (c.ballDist <= REF.attemptBallDist && c.approach <= REF.attemptAngle);

  // the tactical side: what the man was doing
  const goalDx = ctx.victimDir * (SIM.pitch.length / 2) - c.x;
  const goalDy = -c.y;
  const goalDist = Math.hypot(goalDx, goalDy);
  const toGoal = Math.atan2(goalDy, goalDx);
  const offGoal = Math.abs(wrap(c.victimHeading - toGoal));
  const attackingHalf = c.x * ctx.victimDir > 0;
  // (in the penalty area a challenge for the ball that is punished with a penalty is not also cautioned for stopping the attack: research 11.5)
  const promising =
    !(ctx.inArea && attemptedBall) &&
    c.victimHadBall && attackingHalf && c.victimSpeed >= REF.promisingSpeed && offGoal <= REF.promisingAngle && ctx.defendersBetween <= REF.promisingDefenders;
  const dogso =
    c.victimHadBall && goalDist <= REF.dogsoDistance && c.victimSpeed >= REF.dogsoMinSpeed && offGoal <= REF.dogsoAngle && ctx.defendersBetween === 0;

  let card: Card = 'none';
  let cardReason: CardReason = 'none';
  if (offence === 'excessive') {
    card = 'red';
    cardReason = 'excessiveForce';
  } else if (dogso) {
    if (ctx.inArea && attemptedBall) {
      card = 'yellow';
      cardReason = 'dogsoInAreaAttempt';
    } else {
      card = 'red';
      cardReason = 'dogso';
    }
  } else if (promising) {
    card = 'yellow';
    cardReason = 'promisingAttack';
  } else if (offence === 'reckless') {
    card = 'yellow';
    cardReason = 'reckless';
  }
  return { foul: true, offence, card, cardReason, promising, dogso, inArea: ctx.inArea, attemptedBall, severity: sev };
}

const wrap = (a: number) => {
  let x = a;
  while (x > Math.PI) x -= 2 * Math.PI;
  while (x < -Math.PI) x += 2 * Math.PI;
  return x;
};

/**
 * The card when advantage was played and it ended well (the fouled team kept the ball or had its chance): a promising attack that
 * went on is not cautioned; denying a goal-scoring chance is not punished at all if the goal came and is a caution if it did not;
 * a reckless challenge is still cautioned, "when play next stops", whatever else it was. Excessive force is never played on (see `offersAdvantage`).
 */
export function cardAfterAdvantage(d: Decision, goalScored: boolean): Card {
  // a reckless challenge is cautioned whatever else it was ("when play next stops")
  const reckless: Card = d.offence === 'reckless' ? 'yellow' : 'none';
  switch (d.cardReason) {
    case 'promisingAttack':
      return reckless;
    case 'dogso':
    case 'dogsoInAreaAttempt':
      return goalScored ? reckless : 'yellow';
    default:
      return d.card;
  }
}

/**
 * Does the referee play advantage? Only for a foul that is not excessive force (serious foul play is stopped at once), and only
 * when the fouled team keeps a good chance: after the challenge the ball is loose or his, a man of the fouled team (not the one
 * brought down) is within `nearRange` m of it and `nearGap` m nearer than any opponent still on his feet, and the ball is within
 * `goalRange` m of the goal that team attacks. In the penalty area the lead has to be bigger and the range smaller.
 */
export function offersAdvantage(world: World, d: Decision, c: ChallengeEvent, fouledTeam: 0 | 1, fouledDir: number): boolean {
  if (!d.foul || d.offence === 'excessive') return false;
  const b = world.ball;
  if (b.owner >= 0 && (world.players[b.owner] as Player).team !== fouledTeam) return false;
  const range = d.inArea ? REF.areaNearRange : REF.nearRange;
  const gap = d.inArea ? REF.areaNearGap : REF.nearGap;
  let mine = Infinity;
  let theirs = Infinity;
  for (let i = 0; i < world.players.length; i++) {
    const p = world.players[i] as Player;
    if (!p.active || p.knocked > 0 || p.slide.active || i === c.victim) continue;
    const dist = Math.hypot(p.x - b.x, p.y - b.y);
    if (p.team === fouledTeam) mine = Math.min(mine, dist);
    else theirs = Math.min(theirs, dist);
  }
  if (b.owner >= 0 && (world.players[b.owner] as Player).team === fouledTeam) mine = 0;
  const goalX = fouledDir * (SIM.pitch.length / 2);
  return mine <= range && mine + gap <= theirs && Math.hypot(goalX - b.x, b.y) <= REF.goalRange;
}

/** What the advantage tracker is told every step. */
export interface AdvantageSight {
  step: number;
  /** The team of the player who holds the ball, or -1 when it is loose. */
  ownerTeam: number;
  /** The team of the last player to touch it, or -1. */
  lastTouchTeam: number;
  /** The ball is outside the lines, or a goal was scored by the team (-1 none). */
  out: boolean;
  goal: -1 | 0 | 1;
  /** A shot by the fouled team has left a foot since the foul. */
  shot: boolean;
}

export type AdvantageResult = 'play' | 'kept' | 'calledBack';

/**
 * One piece of advantage being played: from the foul until `REF.advantageSeconds` have gone. It is called back at once when the
 * offending team gets the ball or the ball goes out of play; it ends well on a goal or a shot by the fouled team, or when the time
 * is up and the fouled team has the ball (or the ball is loose and was last touched by them).
 */
export class AdvantagePlay {
  readonly untilStep: number;
  goal = false;
  constructor(
    readonly startStep: number,
    readonly fouledTeam: 0 | 1,
  ) {
    this.untilStep = startStep + Math.round(REF.advantageSeconds / SIM.dt);
  }

  update(s: AdvantageSight): AdvantageResult {
    const offending = this.fouledTeam === 0 ? 1 : 0;
    if (s.goal >= 0) {
      this.goal = s.goal === this.fouledTeam;
      return 'kept';
    }
    if (s.ownerTeam === offending || s.out) return 'calledBack';
    if (s.shot) return 'kept';
    if (s.step < this.untilStep) return 'play';
    return s.ownerTeam === this.fouledTeam || (s.ownerTeam < 0 && s.lastTouchTeam === this.fouledTeam) ? 'kept' : 'calledBack';
  }
}
