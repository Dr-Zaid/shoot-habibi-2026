/**
 * The restarts of Law 8, 15, 16 and 17 (Milestone 4, step 2; research section 11.1, the 2026/27 edition): what a ball out of
 * play gives, where it is taken from, who may stand where, and the countdowns. Pure: no drawing, no random numbers, no clock of
 * its own; the match (src/sim/match.ts) runs the set-up and the computer players' positions are in src/sim/ai/setpiece.ts.
 *
 *  - A throw-in goes to the team that did not touch the ball last, from where it crossed the touchline; opponents stay 2 m away;
 *    a goal cannot be scored directly from it.
 *  - Over a goal line: a goal kick if the attackers touched it last (from the goal area, taken by the keeper; opponents outside
 *    the penalty area until it is in play), a corner if the defenders did (from the corner arc, opponents 9.15 m away).
 *  - A dropped ball: to the team that had it (the team that touched it last: the possession wording of 2026/27 needs a judgement the
 *    game cannot make, research 11.10), to the keeper inside a penalty area; everybody else 4 m away.
 *  - A free kick (Law 13) and a penalty (Law 14; Milestone 4, step 3, `src/sim/rules/freekick.ts`): opponents 9.15 m from the ball (and
 *    outside the penalty area for a kick inside one, except on their own goal line); a wall of three or more is 1 m from every attacker;
 *    a penalty has the keeper on his line and everybody else outside the area, 9.15 m from the mark and behind it.
 *  - 2026/27 countdowns: once the taker is ready a throw-in must be taken within 5 s or it goes to the opponents, a goal kick within 5 s
 *    or the opponents get a corner; a keeper who holds the ball more than 8 s concedes a corner.
 */
import { SIM } from '../config';

export type RestartKind = 'throwIn' | 'goalKick' | 'corner' | 'droppedBall' | 'freeKick' | 'penalty' | 'kickoff';

/**
 * The kick-off (Law 8; Round 7). Every player in his own half; the opponents of the kicking team outside the centre circle (9.15 m from the
 * ball) until it is in play; two of the kicking team at the ball; the referee's whistle; the taker plays the ball (it may go backwards) and
 * may not touch it again before somebody else has. At the start of a half (and of extra time) the teams are already in place. After a goal
 * the players walk or jog back to their own halves from wherever the celebration left them (no jump to their places), and the whistle goes
 * when everybody is legal and has come to his place.
 */
export const KICKOFF = {
  /** The centre circle's radius (m). */
  circle: 9.15,
  /**
   * Back to his place after a goal: a run at up to this speed (m/s) when he is further than `runFrom` m from it (never a sprint: a sprint is
   * 8.5), a jog nearer. A striker who scored is 50 to 60 m from his kick-off place: about 10 s back (measured 2026-12-13, seeds 1 to 6).
   */
  backRun: 6.5,
  runFrom: 12,
  /** The whistle waits until every man is within `settleDistance` m of his place and none moves faster than `stillSpeed` m/s ... */
  settleDistance: 3,
  stillSpeed: 1.5,
  /** ... or, once everybody is legal, at most this long (s from the goal's set-up). */
  settleSeconds: 16,
  /** The longest the set-up waits for the taker to have the ball (s): then play goes on from the spot (a safety net only). */
  maxSeconds: 40,
  /** The computer taker looks up for this long (s, a seeded draw between the two) after the whistle, then plays the ball to a teammate. */
  thinkMin: 0.5,
  thinkMax: 1.2,
  /** Of the computer's kick-offs, this share go to the partner beside the ball; the rest back to a central midfielder. */
  partnerShare: 0.5,
  /** A person who has not played his kick-off this long (s of play) after the whistle has the computer's pass played for him (the host page waits for his first touch, then taps Pass for him after 6 s; this is for a person who moved the stick and then did nothing). */
  humanWait: 8,
} as const;

export const RESTART = {
  /** Opponents' distance from the ball (m): a throw-in, a corner (from the arc; the ball is within a metre of its middle), a dropped ball (everybody but the taker). */
  throwInDistance: 2,
  cornerDistance: 9.15,
  droppedDistance: 4,
  /** The goal area (Law 1): 5.5 m deep, 18.32 m wide. */
  goalAreaDepth: 5.5,
  goalAreaHalfWidth: 9.16,
  /** Where the ball is put (m): a throw-in on the line, a corner inside the arc 0.3 m in from the flag, a goal kick this deep in the goal area. */
  throwInInset: 0.02,
  cornerInset: 0.3,
  goalKickDepth: 3.5,
  /** The countdown (s) once the taker is ready, for a throw-in and a goal kick; and the keeper's longest hold (s). */
  countdownSeconds: 5,
  keeperHoldSeconds: 8,
  /** After the ball has been outside the lines this long (s), the restart is set up. */
  startDelaySeconds: 0.2,
  /** The taker has the ball but an opponent is still too near: the longest the referee waits (s), then the taker plays. */
  legalWaitSeconds: 2,
  /** A corner waits for the box to fill (s from the set-up), at most. */
  settleSeconds: 4,
  /** The longest a set-up may take before the taker has the ball (s): then play goes on from the spot. */
  maxSetupSeconds: 12,
  /** A corner or a dropped ball that is not taken this long after the taker is ready (s) simply goes on. */
  graceSeconds: 8,
  /** Opponents are sent this far beyond the distance asked of them (m). */
  margin: 0.4,
  /** A free kick or a penalty: the distance opponents keep (m; the penalty's others keep it from the mark), the penalty's keeper may be this far in front of his line (m). */
  freeKickDistance: 9.15,
  penaltyDistance: 9.15,
  keeperLineSlack: 0.6,
  /** A wall of three or more: attackers keep this far from it (m). */
  wallGap: 1,
  /** A free kick or a penalty that is not taken this long after the taker is ready and all is legal (s) is let go by the referee: a computer taker is told to play, a human's runs on to this. */
  fkGraceSeconds: 8,
  /** A free kick or a penalty waits this long (s) from the taker being ready for everybody to be legal, then goes. */
  fkLegalWaitSeconds: 6,
  humanGraceSeconds: 30,
} as const;

/** A set-up, from the ball going out to the ball being played (the match fills the steps in as it goes). */
export interface SetPiece {
  kind: RestartKind;
  /** The team that takes it (for a dropped ball: the team that gets it). */
  team: 0 | 1;
  /** Where the ball is put. */
  x: number;
  y: number;
  /** The goal end it belongs to: a goal kick or a corner, -1 or 1 (the x sign of that goal line); 0 for a throw-in and a dropped ball; for a kick-off, the way the kicking team attacks (-1 or 1). */
  side: -1 | 0 | 1;
  /** Which side of the pitch a corner is on (the sign of y). */
  cornerSide: -1 | 1;
  taker: number;
  /** Why it was set up: the ball went out ('out'), a countdown ran out ('late'), a keeper held the ball too long ('keeperHold'), a goal directly from a throw-in or into the taker's own goal was taken back ('noDirectGoal'), or it was awarded by a call ('awarded': a dropped ball, or a test). */
  cause: 'out' | 'late' | 'keeperHold' | 'noDirectGoal' | 'awarded';
  /** Match steps: when the set-up began, when the taker had the ball (-1: not yet), when everything was legal or the wait ran out (-1), when the ball was played (-1). */
  startStep: number;
  readyStep: number;
  goStep: number;
  takenStep: number;
  /** What came of it: 'taken' (the taker played the ball), 'late' (the countdown ran out: the opponents got it), 'abandoned' (play went on from the spot), '' while it is still going. */
  outcome: '' | 'taken' | 'late' | 'abandoned';
  /** Everybody the laws ask to keep away was legal when the taker was let go. */
  legalAtGo: boolean;
  /** Where each of the 22 players is sent (null: stays where he is). */
  targets: Array<{ x: number; y: number } | null>;
  /** A throw-in (Round 8): the teammate who makes a run down the line once the restart is given the go, and where he runs to. */
  run?: { i: number; x: number; y: number } | null;
  /** Each player is on the move to his spot (the stop and start distances are a hysteresis, not a jitter). */
  moving: boolean[];
  /** A free kick: a goal may be scored from it directly (false: indirect, an offence like offside; a goal straight in is a goal kick). A penalty is direct. */
  direct: boolean;
  /** A free kick taken quickly: nobody within 9.15 m and the kick not near enough to goal for a wall, so nothing is waited for. */
  quick: boolean;
  /** The wall (player indices, nearest first from the near post's end); empty without one. */
  wall: number[];
  /** The goalkeeper who defends the penalty (player index), or -1. */
  keeper: number;
  /** A kick-off (Round 7): the players walked back to their places after a goal (false: they were put there, at the start of a half), the taker's partner at the ball, and the step a computer taker plays (-1: not yet planned). */
  kickoff?: { walk: boolean; partner: number; playAt: number; receiver: number };
}

const L = SIM.pitch.length;
const W = SIM.pitch.width;

const sign = (v: number): -1 | 1 => (v < 0 ? -1 : 1);
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** What a ball that went out gives. `x`, `y` is where it crossed; `touchTeam` the team that touched it last; `attackDir[t]` the way team t attacks along x. */
export interface OutRestart {
  kind: RestartKind;
  team: 0 | 1;
  x: number;
  y: number;
  side: -1 | 0 | 1;
  cornerSide: -1 | 1;
}

export function restartForBallOut(x: number, y: number, touchTeam: 0 | 1, attackDir: readonly [number, number]): OutRestart {
  const other = (touchTeam === 0 ? 1 : 0) as 0 | 1;
  const overGoalLine = Math.abs(x) - L / 2 >= Math.abs(y) - W / 2;
  if (!overGoalLine) {
    const half = L / 2 - 0.5;
    return { kind: 'throwIn', team: other, x: clamp(x, -half, half), y: sign(y) * (W / 2 - RESTART.throwInInset), side: 0, cornerSide: sign(y) };
  }
  const side = sign(x);
  // the team that attacks towards this goal line is the attackers; the other defends it
  const attackers = (attackDir[0] === side ? 0 : 1) as 0 | 1;
  const defenders = (attackers === 0 ? 1 : 0) as 0 | 1;
  if (touchTeam === attackers) {
    return goalKickFor(defenders, side, y);
  }
  return cornerFor(attackers, side, sign(y));
}

/** A goal kick to team `team` (the defenders) at the goal end `side`, the ball in the goal area on the side `y` is on. */
export function goalKickFor(team: 0 | 1, side: -1 | 1, y: number): OutRestart {
  return { kind: 'goalKick', team, x: side * (L / 2 - RESTART.goalKickDepth), y: clamp(y, -4, 4), side, cornerSide: sign(y) };
}

/** A corner to team `team` at the goal end `side`, on the pitch side `cornerSide`. */
export function cornerFor(team: 0 | 1, side: -1 | 1, cornerSide: -1 | 1): OutRestart {
  return { kind: 'corner', team, x: side * (L / 2 - RESTART.cornerInset), y: cornerSide * (W / 2 - RESTART.cornerInset), side, cornerSide };
}

/** Is `(x, y)` inside the penalty area of the goal on `side`? */
export function inPenaltyArea(side: number, x: number, y: number): boolean {
  return side * x >= L / 2 - SIM.keeper.areaDepth && Math.abs(y) <= SIM.keeper.areaHalfWidth;
}

/** How far a player has to go to be legal: the distance he is short of (m), 0 when he stands where the laws allow. */
export function shortBy(sp: Pick<SetPiece, 'kind' | 'team' | 'x' | 'y' | 'side' | 'taker'>, index: number, team: number, x: number, y: number): number {
  switch (sp.kind) {
    case 'kickoff': {
      // in his own half (the ball is on the halfway line, x = 0; `sp.side` is the way the kicking team attacks), and an opponent of the
      // kicking team outside the circle too
      const over = Math.max(0, team === sp.team ? x * sp.side : -x * sp.side);
      if (team === sp.team) return over;
      return Math.max(over, KICKOFF.circle - Math.hypot(x - sp.x, y - sp.y));
    }
    case 'throwIn':
      return team === sp.team ? 0 : Math.max(0, RESTART.throwInDistance - Math.hypot(x - sp.x, y - sp.y));
    case 'corner':
      return team === sp.team ? 0 : Math.max(0, RESTART.cornerDistance - Math.hypot(x - sp.x, y - sp.y));
    case 'droppedBall':
      return index === sp.taker ? 0 : Math.max(0, RESTART.droppedDistance - Math.hypot(x - sp.x, y - sp.y));
    case 'freeKick': {
      if (team === sp.team) return 0;
      // a man standing on his own goal line between the posts is allowed (Law 13) wherever the ball is
      const onLine = Math.abs(Math.abs(x) - L / 2) <= RESTART.keeperLineSlack && Math.abs(y) <= SIM.goal.width / 2;
      if (onLine) return 0;
      // inside a penalty area (sp.side is that goal's end): everybody else stays outside it
      let short = 0;
      if (sp.side !== 0 && inPenaltyArea(sp.side, x, y)) {
        const toFront = x * sp.side - (L / 2 - SIM.keeper.areaDepth);
        const toSide = SIM.keeper.areaHalfWidth - Math.abs(y);
        short = Math.min(toFront, toSide) + 1e-6;
      }
      return Math.max(short, RESTART.freeKickDistance - Math.hypot(x - sp.x, y - sp.y));
    }
    case 'penalty': {
      if (index === sp.taker) return 0;
      const mark = sp.side * sp.x;
      if (index % 11 === 0 && team !== sp.team) {
        // the defending keeper stands on his line between the posts
        const off = Math.max(0, L / 2 - sp.side * x - RESTART.keeperLineSlack) + Math.max(0, Math.abs(y) - SIM.goal.width / 2);
        return off > 0 ? off + 1e-6 : 0;
      }
      let short = 0;
      if (inPenaltyArea(sp.side, x, y)) {
        const toFront = x * sp.side - (L / 2 - SIM.keeper.areaDepth);
        const toSide = SIM.keeper.areaHalfWidth - Math.abs(y);
        short = Math.min(toFront, toSide) + 1e-6;
      }
      short = Math.max(short, RESTART.penaltyDistance - Math.hypot(x - sp.x, y - sp.y));
      // behind the mark: further from the goal line than the ball
      short = Math.max(short, x * sp.side - mark > 0 ? x * sp.side - mark + 1e-6 : 0);
      return short > 0 ? short : 0;
    }
    case 'goalKick': {
      if (team === sp.team) return 0;
      if (!inPenaltyArea(sp.side, x, y)) return 0;
      // how far to the nearest edge of the area
      const toFront = x * sp.side - (L / 2 - SIM.keeper.areaDepth);
      const toSide = SIM.keeper.areaHalfWidth - Math.abs(y);
      return Math.min(toFront, toSide) + 1e-6;
    }
  }
}
