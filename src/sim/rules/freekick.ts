/**
 * Free kicks and penalties (Milestone 4, step 3; Laws 13 and 14, research section 11.2 and 11.3). Pure and deterministic: where the ball
 * goes, who stands where, how big the wall is. The match (src/sim/match.ts) runs the set-up, the computer players' walking is in
 * src/sim/ai/setpiece.ts, and the computer taker's and keeper's choices are in src/sim/ai/freekick.ts.
 *
 *  - A foul that is a direct free kick offence (every challenge the referee calls is one) is a penalty when it happened inside the
 *    penalty area of the team that committed it, otherwise a direct free kick at the spot; the offences the laws give an indirect free
 *    kick for (offside, later) are indirect wherever they happen.
 *  - A direct free kick within `FK.wallRange` m of the goal gets a wall: 2 to 5 players of the defending side by distance and angle, in a
 *    line across the way to the near post, `FK.wallDistance` m (9.15 plus a margin) from the ball, covering the near post, with the
 *    keeper standing to cover the open side. Attackers keep 1 m from a wall of three or more.
 *  - A penalty: the ball on the mark 11 m from the goal line; the keeper on his line; everybody else outside the area, 9.15 m from the
 *    mark and behind it.
 */
import { SIM } from '../config';
import { AIM } from '../aim';
import { RESTART } from './restarts';

const L = SIM.pitch.length;
const W = SIM.pitch.width;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export const FK = {
  /** Law 1: the penalty mark is this far from the goal line (m). */
  penaltyMark: 11,
  /** A direct free kick this near the middle of the goal (m) gets a wall (and a human's is aimed: `AIM.freeKickRange`). */
  wallRange: AIM.freeKickRange,
  /** The wall stands this far (m) from the ball: 9.15 plus a margin so the end men are never short. */
  wallDistance: RESTART.freeKickDistance + 0.35,
  /** Wall men stand this far apart (m): wider than two bodies (`SIM.player.bodyRadius`), so they are never pushed apart. */
  wallSpacing: 0.8,
  /** The wall has this many men at these distances (m) from the goal's middle: 5 up to the first, then 4, 3 and 2; a kick at a wide angle has one fewer. */
  sizeAt: [20, 24, 28] as readonly number[],
  wideAngle: (45 * Math.PI) / 180,
  /** Computer attackers are sent this far (m) from the wall (the law asks 1). */
  attackerClear: 1.5,
  /** The keeper covering the open side stands this far (m) in front of his line and no further across than this (m) from the middle. */
  keeperOut: 1,
  keeperAcross: 3,
  /** Penalty: all others stand at least this deep (m from the goal line) in the open, or at the arc's edge. */
  penaltyOthersDepth: 21,
  penaltyArcDepth: 17.3,
  penaltyArcWidth: 7.5,
  /** The wall counts as built when every man is within this far (m) of his place, or after this long (s) from the set-up. */
  wallSettleDistance: 1.8,
  wallSettleSeconds: 7,
  /** A person who keeps goal at a penalty dives at a tilt of this many degrees from neutral, or one turning this fast (degrees a second); or at a stick pushed this far. The tilt that means fully forward (degrees). */
  diveTilt: 12,
  diveRate: 90,
  diveStick: 0.6,
  fullUpTilt: 14,
  /** Which way a dive's left and right are seen: -1 as the kicker's camera sees them (the PRD's low camera behind the kicker: a tilt to the right is a dive to the right of the screen, the keeper's left), +1 in the keeper's own view. One flip. */
  diveView: -1,
  /** The penalty's keeper is watched this long after the kick begins (s). */
  watchSeconds: 3,
} as const;

export interface Pt {
  x: number;
  y: number;
}

/** What a foul gives: a penalty when it was a direct free kick offence in the penalty area of the team that committed it. */
export function restartForFoul(inFoulersArea: boolean, direct: boolean): 'penalty' | 'freeKick' {
  return inFoulersArea && direct ? 'penalty' : 'freeKick';
}

/** The penalty mark of the goal at the end `side` (-1 or 1). */
export function penaltyMark(side: -1 | 1): Pt {
  return { x: side * (L / 2 - FK.penaltyMark), y: 0 };
}

/** The distance from a point to the middle of the goal at the end `side`, and the angle (rad, 0..pi/2 and more) off the goal's own axis the shot has to the middle. */
export function goalGeometry(x: number, y: number, side: -1 | 1): { dist: number; angle: number } {
  const dx = side * (L / 2) - x;
  return { dist: Math.hypot(dx, y), angle: Math.abs(Math.atan2(Math.abs(y), Math.abs(dx))) };
}

/** Is a free kick here a shot at goal, one that is worth a wall? (Direct, within range of the goal at the end `side`.) */
export function nearGoal(x: number, y: number, side: -1 | 1): boolean {
  return goalGeometry(x, y, side).dist <= FK.wallRange;
}

/** How many men the wall has: by distance (5 close in, down to 2 at the far end of the range) and one fewer at a wide angle; never fewer than 2. */
export function wallSize(dist: number, angle: number): number {
  let n = 2;
  if (dist <= FK.sizeAt[0]!) n = 5;
  else if (dist <= FK.sizeAt[1]!) n = 4;
  else if (dist <= FK.sizeAt[2]!) n = 3;
  if (angle >= FK.wideAngle) n -= 1;
  return Math.max(2, n);
}

export interface WallPlan {
  /** The places of the wall's men, from the end covering the near post to the end nearer the goal's middle. */
  pts: Pt[];
  /** The middle of the wall. */
  centre: Pt;
  /** Where the keeper stands to cover the side the wall does not. */
  keeper: Pt;
}

/**
 * The wall for a ball at (x, y) in front of the goal at the end `side`, `n` men: on the line from the ball to the near post (the post
 * on the side of the pitch the ball is on), turned towards the middle of the goal so that the wall's outer end just covers that post's
 * line, `FK.wallDistance` m away, in a line across it. The keeper stands on the line from the middle of the open side to the ball.
 */
export function planWall(x: number, y: number, side: -1 | 1, n: number): WallPlan {
  const goalX = side * (L / 2);
  const nearSign = y < 0 ? -1 : 1;
  const postY = nearSign * (SIM.goal.width / 2);
  const R = FK.wallDistance;
  const thetaPost = Math.atan2(postY - y, goalX - x);
  const thetaMid = Math.atan2(-y, goalX - x);
  let diff = thetaMid - thetaPost;
  while (diff > Math.PI) diff -= 2 * Math.PI;
  while (diff < -Math.PI) diff += 2 * Math.PI;
  const turn = Math.atan2((n * FK.wallSpacing) / 2, R) * (diff >= 0 ? 1 : -1);
  const theta = thetaPost + turn;
  const cx = x + Math.cos(theta) * R;
  const cy = y + Math.sin(theta) * R;
  // along the wall: perpendicular to the line from the ball, pointing from the outer end (near post) towards the middle of the goal
  const tx = -Math.sin(theta) * (diff >= 0 ? 1 : -1);
  const ty = Math.cos(theta) * (diff >= 0 ? 1 : -1);
  const half = L / 2 - 0.5;
  const halfY = W / 2 - 0.5;
  const pts: Pt[] = [];
  for (let k = 0; k < n; k++) {
    const off = (k - (n - 1) / 2) * FK.wallSpacing;
    pts.push({ x: clamp(cx + tx * off, -half, half), y: clamp(cy + ty * off, -halfY, halfY) });
  }
  // the keeper covers the open side: from where the line through the wall's inner end meets the goal line to the far post
  const ex = cx + tx * ((n * FK.wallSpacing) / 2);
  const ey = cy + ty * ((n * FK.wallSpacing) / 2);
  const dxe = ex - x;
  const yHit = Math.abs(dxe) > 1e-6 ? y + ((goalX - x) / dxe) * (ey - y) : 0;
  const farY = -nearSign * (SIM.goal.width / 2);
  const mid = (clamp(yHit, -SIM.goal.width / 2, SIM.goal.width / 2) + farY) / 2;
  return {
    pts,
    centre: { x: cx, y: cy },
    keeper: { x: goalX - side * FK.keeperOut, y: clamp(mid, -FK.keeperAcross, FK.keeperAcross) },
  };
}

/** How far a man at (x, y) is short of the metre the law asks of an attacker from a wall (m; 0 when he is clear or the wall has fewer than three men). */
export function wallGapShort(wall: readonly Pt[], x: number, y: number): number {
  if (wall.length < 3) return 0;
  let nearest = Infinity;
  for (const w of wall) nearest = Math.min(nearest, Math.hypot(x - w.x, y - w.y));
  return Math.max(0, RESTART.wallGap - nearest);
}

/** Pushes a point out to at least `d` metres from every point of `pts` (a few passes), so attackers are not sent into the wall. */
export function pushFromPoints(p: Pt, pts: readonly Pt[], d: number): Pt {
  let x = p.x;
  let y = p.y;
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    for (const w of pts) {
      const dx = x - w.x;
      const dy = y - w.y;
      const dist = Math.hypot(dx, dy);
      if (dist >= d) continue;
      if (dist < 1e-6) {
        x = w.x;
        y = w.y + d;
      } else {
        x = w.x + (dx / dist) * d;
        y = w.y + (dy / dist) * d;
      }
      moved = true;
    }
    if (!moved) break;
  }
  return { x, y };
}
