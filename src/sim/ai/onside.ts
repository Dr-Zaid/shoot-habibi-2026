/**
 * Offside, from the computer players' side (Milestone 4, step 4). Only the numbers and the three small jobs live here; the law is
 * src/sim/rules/offside.ts and the computer reads the same `offsideLine`, so "level" means the same to him as to the referee.
 *
 *  - ATTACKERS stay onside. While his team holds the ball, an outfield player who is not the carrier and not the receiver of a pass in
 *    flight has his target held inside the line (`limitedTarget`): the striker sent on a run in behind (support.ts) hovers just level with
 *    the second-last defender until the ball is played, then goes (the pass makes him its receiver, or the ball being loose lifts the
 *    hold). Supporters never stand offside. How far inside he stays is `margin`, by difficulty: the line can move most of a metre
 *    between two decisions, so the margin is what covers that; the Easy player has none and is caught now and then.
 *  - The CARRIER does not pick out a teammate who is offside when he lets go (`receiverOffside`), judged where the teammate will be a
 *    moment later (he is moving), with the same margin.
 *  - The DEFENCE holds a line (`limitedTarget`): the back four, while their team does not have the ball, stand level (the same depth, not a
 *    ruler-straight line of jittered places) and a marking defender does not step above it; one who is marking may drop deeper with
 *    his man. The line is the shape's own: it follows the ball (team.ts), a modest height, not a trap.
 */
import { STARTERS } from '../../data/team';
import { FORMATIONS } from '../formations';
import { offsideLine, OFFSIDE } from '../rules/offside';
import type { Player } from '../world';
import { levelOf, type AiMatch, type PlayerBrain, type TeamBrain } from './team';
import type { Difficulty } from './tuning';

export const ONSIDE = {
  /** How far (m) an attacker keeps inside the line, by difficulty: the line can move most of a metre between two decisions, and the sharper player leaves more room. Never negative: nobody stands offside on purpose. */
  margin: { easy: 0, normal: 0.2, hard: 0.9, legend: 1.3 } satisfies Record<Difficulty, number>,
  /** How far beyond the line (m) a man can be before the passer sees it, by difficulty: a negative number rules out even a man a little inside it. A man within it gets the ball and is flagged. */
  tolerance: { easy: 1.5, normal: 1, hard: 0.1, legend: -0.2 } satisfies Record<Difficulty, number>,
  /** A player's place is his middle: his extent (see OFFSIDE) can be this much beyond it when he faces the goal. */
  bodyReach: OFFSIDE.torso + OFFSIDE.foot,
  /** The passer judges the receiver where he will be this long (s) from the decision, at most (the kick takes a moment to be let go), by difficulty: the sharper he is, the further he looks. */
  lookAhead: { easy: 0, normal: 0.12, hard: 0.25, legend: 0.35 } satisfies Record<Difficulty, number>,
  /** A marking defender may not stand higher than the line by more than this (m). */
  markSlack: 0,
  /**
   * A run in behind (Round 8): he runs flat out until he is this many seconds of his forward speed (plus half a metre) short of his
   * limit, then bends along the line, aiming this many metres across.
   */
  runCheck: 0.4,
  runBend: 6,
};

const marginOf = (m: AiMatch, team: number): number => ONSIDE.margin[levelOf(m, team)];

/** The back line of a formation: which outfield slots are on the deepest line (within a hair of the smallest depth), and the one depth they all stand at (the deepest line's own, a share of the team's length). */
const backLines = new Map<string, { flags: readonly boolean[]; depth: number }>();
function backLineOf(t: TeamBrain): { flags: readonly boolean[]; depth: number } {
  let line = backLines.get(t.formation);
  if (!line) {
    const shape = FORMATIONS[t.formation].play;
    let low = Infinity;
    for (let s = 1; s < STARTERS; s++) low = Math.min(low, shape[s]!.depth);
    const flags = shape.map((e, s) => s >= 1 && e.depth <= low + 0.05);
    let n = 0;
    flags.forEach((f) => {
      if (f) n++;
    });
    line = { flags, depth: n > 0 ? low : 0 };
    backLines.set(t.formation, line);
  }
  return line;
}

/**
 * Before a player steers each step: where his target must be held to for offside and the back line, or null to leave it. The brain's
 * own target (`pb.tx`, `pb.ty`: where he would like to be) is left alone; the caller steers to the one returned and puts the brain's
 * back, so planning and the tests that read it see the plan, and only the walking is limited. An attacker (his team has the ball, he
 * is not the carrier and not the receiver of a pass in flight) is held inside the line; the back four, while the other team has the
 * ball or it is loose, stand level.
 */
export function limitedTarget(t: TeamBrain, slot: number, m: AiMatch): { x: number; y: number } | null {
  if (m.offsideOn !== true || m.ballPlay !== true || slot === 0) return null;
  const w = m.world;
  const pb = t.players[slot] as PlayerBrain;
  const index = t.base + slot;
  const dir = m.attackDir[t.team] as number;
  const ball = w.ball;
  const ownerTeam = ball.owner >= 0 ? (w.players[ball.owner] as Player).team : -1;
  if (ownerTeam === t.team) {
    if (ball.owner === index || (t.pass !== null && t.pass.to === index && t.pass.from !== index)) return null;
    // an attacker: inside the line (his target's furthest part, not his middle)
    const line = offsideLine(w, t.team, dir);
    const limit = line.u - marginOf(m, t.team) - ONSIDE.bodyReach;
    if (pb.behind && pb.runUntil > m.steps && pb.tx * dir > limit) {
      // a run in behind (Round 8): he goes at full speed while he is short of the line by more than he needs to check his run; then, the
      // ball not played, he bends along the line (across, towards the gap he was running for) instead of pulling up on it
      const me = w.players[index] as Player;
      const vu = Math.max(0, Math.cos(me.heading) * me.speed * dir);
      if (me.x * dir < limit - ONSIDE.runCheck * vu - 0.5) return null;
      const side = pb.ty - me.y >= 0 ? 1 : -1;
      return { x: limit * dir, y: me.y + side * ONSIDE.runBend };
    }
    return pb.tx * dir > limit ? { x: limit * dir, y: pb.ty } : null;
  }
  // the other team has the ball, or it is loose: the back four stand level
  const back = backLineOf(t);
  if (back.flags[slot] !== true) return null;
  const level = t.backLine + back.depth * t.len;
  if (pb.state === 'hold') return { x: level * dir, y: pb.ty };
  if (pb.state === 'mark' && pb.tx * dir > level + ONSIDE.markSlack) return { x: (level + ONSIDE.markSlack) * dir, y: pb.ty };
  return null;
}

/** Would a pass to `mate` leave him offside when it is let go? Judged where he will be a moment on (the kick takes `releaseSeconds`, at most `lookAhead`), allowing the difficulty's tolerance for misjudging the line. */
export function receiverOffside(m: AiMatch, t: TeamBrain, mate: Player, releaseSeconds: number): boolean {
  if (m.offsideOn !== true) return false;
  const dir = m.attackDir[t.team] as number;
  const w = m.world;
  const line = offsideLine(w, t.team, dir);
  const look = Math.min(ONSIDE.lookAhead[levelOf(m, t.team)], releaseSeconds);
  const ux = Math.cos(mate.heading) * mate.speed;
  const x = mate.x + ux * look;
  const extent = x * dir + ONSIDE.bodyReach;
  return extent > line.u + ONSIDE.tolerance[levelOf(m, t.team)] + OFFSIDE.epsilon;
}
