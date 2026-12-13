/**
 * The player brain. Two parts:
 *  - `decide`: at his decision tick (10 a second, staggered by his index) a player picks ONE state from what the team
 *    brain gave him and the situation, and the point he heads for.
 *  - `steer`: every step he turns that point into a SimInput (stick and sprint), exactly what a human's phone would send.
 * A computer player acts through nothing else: no teleporting, no speed of his own. Passing, shooting and tackling are
 * `ball.ts` (step 3); the goalkeeper's saves are step 4.
 */
import { STARTERS } from '../../data/team';
import { pathOf } from '../ballphysics';
import { SIM } from '../config';
import type { Rng } from '../rng';
import { wrapPi, type Player, type SimInput } from '../world';
import { ballUp, meetPoint } from './air';
import { carrierDecide, considerTackle, isReceiver } from './ball';
import { defenceOf, pressDecide } from './defend';
import { keeperDecide } from './keeper';
import { setMove } from './steer';
import type { PlayerBrain, AiMatch, TeamBrain } from './team';
import { AI, STYLE } from './tuning';

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Would a man of the other side meet the ball in the air before `at.t` (Round 8)? The outfield opponents near the place (within the
 * distance a sprinter covers in that time) are asked where they would meet it.
 */
function contestedBefore(m: AiMatch, team: number, at: { x: number; y: number; t: number }): boolean {
  const w = m.world;
  const reach = SIM.player.sprintSpeed * at.t + 2;
  for (let s = 1; s < STARTERS; s++) {
    const q = w.players[(1 - team) * STARTERS + s]!;
    if (!q.active || Math.hypot(q.x - at.x, q.y - at.y) > reach) continue;
    const o = meetPoint(m, q);
    if (o.ok && o.t <= at.t) return true;
  }
  return false;
}

/** Picks the state and the target of player `slot` of the team. */
export function decide(t: TeamBrain, slot: number, m: AiMatch, rng: Rng): void {
  const w = m.world;
  const dir = m.attackDir[t.team] as number;
  const pb = t.players[slot] as PlayerBrain;
  const index = t.base + slot;
  const ball = w.ball;

  // Step 3's ball play (passing, shooting, tackling, receiving) is switched on by `ballPlay`; without it the carrier runs the
  // step-2 stand-in dribble and nobody tackles, which the step-2 tests (a carrier held for minutes, hand-overs by script) rely on.
  const play = m.ballPlay === true;
  const carry = play ? carrierDecide : standInCarry;
  if (ball.owner !== index) {
    pb.hadBall = false;
    if (pb.act && pb.act.phase === 'wait') pb.act = null;
  }

  if (slot === 0 && play) return keeperDecide(t, pb, index, m, rng);
  if (slot === 0) {
    // without ball play the keeper is the step-2 stand-in: he holds a place on the line between the ball and the middle of his goal
    pb.state = ball.owner === index ? 'carry' : 'keeper';
    if (pb.state === 'carry') return carry(t, pb, index, m, rng);
    pb.tx = pb.spotX;
    pb.ty = pb.spotY;
    return;
  }

  if (ball.owner === index) return carry(t, pb, index, m, rng);

  // the receiver of a pass: to where the ball is going to be
  if (play && isReceiver(t, index) && ball.owner !== index) {
    pb.state = 'chase';
    if (ball.owner < 0) {
      const me = w.players[index]!;
      let at = meetPoint(m, me, t.pass?.cross !== true);
      // a ball in the air that a man of theirs would meet first, up at his head (Round 8): he attacks it at the earliest place he can (his
      // head too), not where it would come down to his chest
      if (t.pass?.cross !== true && ballUp(m)) {
        const head = meetPoint(m, me);
        if (head.ok && head.t < at.t - 0.05 && contestedBefore(m, t.team, at)) at = head;
      }
      pb.tx = at.x;
      pb.ty = at.y;
    } else {
      pb.tx = (t.pass as { x: number }).x;
      pb.ty = (t.pass as { y: number }).y;
    }
    return;
  }

  if (ball.owner < 0) {
    if (t.chaser === slot) {
      pb.state = 'chase';
      if (play) {
        // a loose ball: run to where he can meet it (in the air, where his head or his chest can)
        const at = meetPoint(m, w.players[index]!);
        pb.tx = at.x;
        pb.ty = at.y;
      } else {
        // run to where it will be a moment from now
        const ahead = Math.min(0.5, Math.hypot(ball.x - w.players[index]!.x, ball.y - w.players[index]!.y) / SIM.player.sprintSpeed);
        const path = pathOf(ball);
        const i = Math.round(ahead / SIM.dt);
        path.upTo(i);
        pb.tx = clamp(path.x[i] as number, -SIM.pitch.length / 2 - 1, SIM.pitch.length / 2 + 1);
        pb.ty = clamp(path.y[i] as number, -SIM.pitch.width / 2 - 1, SIM.pitch.width / 2 + 1);
      }
      return;
    }
    if (play && t.second === slot) {
      // a ball in the air: to where the second ball will drop (Round 8)
      pb.state = 'support';
      pb.tx = t.secondX;
      pb.ty = t.secondY;
      return;
    }
    return hold(pb);
  }

  const owner = w.players[ball.owner]!;
  if (owner.team === t.team) {
    if (slot >= STARTERS - 2 && makeRun(t, pb, m, rng, dir)) return;
    if (t.supports[slot]) return support(t, pb, owner, dir);
    return hold(pb);
  }

  // they have the ball
  const ownGoalX = -(SIM.pitch.length / 2) * dir;
  const gx = ownGoalX - owner.x;
  const gy = -owner.y;
  const gd = Math.hypot(gx, gy) || 1;
  const ux = gx / gd; // from the carrier towards our goal
  const uy = gy / gd;
  if (play) considerTackle(t, pb, index, m, rng);
  if (t.presser === slot || t.helper === slot) {
    const me = w.players[index]!;
    if (play) {
      // he sets off a moment after the new man has the ball (his reaction); until then he holds his place between him and the goal
      if ((m.steps - t.watchedAt) * SIM.dt < defenceOf(m, t.team).setOff && Math.hypot(me.x - owner.x, me.y - owner.y) > 4) {
        hold(pb);
        pb.state = 'press';
        return;
      }
      return pressDecide(t, slot, pb, me, owner, m);
    }
    // without ball play (the step-2 scenes): the old stand-off, a fixed 1.5 m goal side, a quarter of a second ahead of him
    pb.state = 'press';
    pb.tx = owner.x + Math.cos(owner.heading) * owner.speed * 0.25 + ux * 1.5;
    pb.ty = owner.y + Math.sin(owner.heading) * owner.speed * 0.25 + uy * 1.5;
    pb.flow = 0;
    return;
  }
  if (t.cover === slot) {
    // stand behind the presser, goal side, off to the side the cover is already on, so the carrier cannot go round
    const me = w.players[index]!;
    const side = (me.x - owner.x) * -uy + (me.y - owner.y) * ux >= 0 ? 1 : -1;
    pb.state = 'cover';
    pb.tx = owner.x + ux * AI.cover.behind + -uy * AI.cover.aside * side;
    pb.ty = owner.y + uy * AI.cover.behind + ux * AI.cover.aside * side;
    return;
  }
  const marked = t.marks[slot] as number;
  if (marked >= 0) {
    // between his man and our goal, but only part of the way from his place, so the block stays together
    const op = w.players[marked]!;
    const mx = ownGoalX - op.x;
    const my = -op.y;
    const md = Math.hypot(mx, my) || 1;
    const px = op.x + (mx / md) * AI.mark.goalSide;
    const py = op.y + (my / md) * AI.mark.goalSide;
    pb.state = 'mark';
    // ... a step over towards the line from the ball to him, so the pass to him is not free (how far, and how tight, by difficulty)
    const D = defenceOf(m, t.team);
    const bx = ball.x - op.x;
    const by = ball.y - op.y;
    const bl = Math.hypot(bx, by) || 1;
    const lane = play ? D.lane : 0;
    const blend = play ? (t.countering(m) ? Math.max(D.markBlend, AI.mark.hunt) : clamp(D.markBlend + STYLE.deepMark * 2 * (0.5 - t.style.lineHeight), 0.3, 0.9)) : AI.mark.blend;
    pb.tx = pb.spotX + (px + (bx / bl) * lane - pb.spotX) * blend;
    pb.ty = pb.spotY + (py + (by / bl) * lane - pb.spotY) * blend;
    return;
  }
  hold(pb);
}

function hold(pb: PlayerBrain): void {
  pb.state = 'hold';
  pb.flow = 0;
  pb.tx = pb.spotX;
  pb.ty = pb.spotY;
}

/** Offer a pass: stand where the team brain's support plan put him (open lane, a sensible distance and angle: support.ts). */
function support(t: TeamBrain, pb: PlayerBrain, carrier: Player, dir: number): void {
  if (pb.supRole !== null) {
    pb.state = 'support';
    pb.tx = pb.supX;
    pb.ty = pb.supY;
    return;
  }
  let dx = pb.spotX - carrier.x;
  let dy = pb.spotY - carrier.y;
  const d = Math.hypot(dx, dy);
  let x = pb.spotX;
  let y = pb.spotY;
  if (d < AI.support.minDistance) {
    if (d < 0.5) {
      dx = dir;
      dy = pb.jitterV >= 0 ? 1 : -1;
    }
    const k = AI.support.minDistance / (d < 0.5 ? Math.hypot(dx, dy) : d);
    x = carrier.x + dx * k;
    y = carrier.y + dy * k;
  }
  const u = clamp(x * dir, t.backLine, t.frontLine);
  const reach = t.half + AI.shape.jitter;
  const v = clamp(y * dir, t.shift - reach, t.shift + reach);
  pb.state = 'support';
  pb.tx = u * dir;
  pb.ty = v * dir;
}

/**
 * A striker now and then makes a run: on past the front line, towards the middle, for a few seconds. Returns true while
 * he is running. (The team brain does not ask a running striker to offer himself as support.)
 */
function makeRun(t: TeamBrain, pb: PlayerBrain, m: AiMatch, rng: Rng, dir: number): boolean {
  const R = AI.run;
  if (pb.behind && pb.runUntil > m.steps) {
    // a run in behind the defence (support.ts): sprint to the place the team brain found
    pb.state = 'run';
    pb.tx = pb.runX;
    pb.ty = pb.runY;
    return true;
  }
  if (pb.runUntil <= m.steps && m.world.ball.x * dir > R.ballDepth && rng.chance(R.chance)) {
    pb.runUntil = m.steps + Math.round(rng.range(R.minSeconds, R.maxSeconds) / SIM.dt);
  }
  if (pb.runUntil <= m.steps) return false;
  pb.state = 'run';
  const u = pb.spotX * dir + R.advance * t.len;
  const v = pb.spotY * dir * (1 - R.centring);
  pb.tx = u * dir;
  pb.ty = v * dir;
  return true;
}

/**
 * The stand-in dribble of the ball carrier (a human-free placeholder until step 3): jog towards a point in the
 * attacking part of the pitch, take a new point on arrival or after a few seconds.
 */
function standInCarry(t: TeamBrain, pb: PlayerBrain, index: number, m: AiMatch, rng: Rng): void {
  const dir = m.attackDir[t.team] as number;
  const me = m.world.players[index]!;
  const C = AI.carry;
  const arrived = Math.hypot(t.wpX - me.x, t.wpY - me.y) < C.reached;
  if (t.wpFor !== index || arrived || m.steps >= t.wpUntil) {
    const fromU = me.x * dir;
    const u = fromU > C.frontLimit - 8 ? rng.range(5, C.frontLimit - 8) : clamp(fromU + rng.range(6, 16), C.backLimit, C.frontLimit);
    const v = rng.range(-C.sideLimit, C.sideLimit);
    t.wpX = u * dir;
    t.wpY = v * dir;
    t.wpFor = index;
    t.wpUntil = m.steps + Math.round(C.maxSeconds / SIM.dt);
  }
  pb.state = 'carry';
  pb.tx = t.wpX;
  pb.ty = t.wpY;
  pb.speedCmd = C.speed;
}

/** Every step: turn the state and target into stick and sprint. `closeSpeed`: the most a presser chooses to run at. */
export function steer(pb: PlayerBrain, me: Player, out: SimInput, closeSpeed: number = SIM.player.sprintSpeed): void {
  const S = AI.steer;
  const dx = pb.tx - me.x;
  const dy = pb.ty - me.y;
  const d = Math.hypot(dx, dy);
  const flow = pb.state === 'press' ? pb.flow : 0;
  if ((pb.moving ? d < S.stop : d < S.start) && flow < 0.5) pb.moving = false;
  else pb.moving = true;
  if (!pb.moving) {
    setMove(out, 0, 0, 0);
    return;
  }

  if (me.stamina < S.tired) pb.tired = true;
  else if (me.stamina > S.rested) pb.tired = false;

  const eager = pb.state === 'press' || pb.state === 'chase' || (pb.state === 'run' && pb.behind);
  let speed: number;
  if (pb.state === 'carry') {
    // dribbling: at the speed he chose, but a tired player jogs, and a sharp turn is taken at a jog (at full sprint it would knock the ball loose)
    speed = pb.tired ? Math.min(pb.speedCmd, SIM.player.jogSpeed) : pb.speedCmd;
    if (speed > SIM.player.jogSpeed && Math.abs(wrapPi(Math.atan2(dy, dx) - me.heading)) > 1) speed = SIM.player.jogSpeed;
  }
  else if (pb.state === 'press') speed = pb.tired ? Math.max(SIM.player.jogSpeed, Math.min(S.fastSpeed, flow)) : closeSpeed;
  else if (eager) speed = pb.tired ? SIM.player.jogSpeed : SIM.player.sprintSpeed;
  else if (pb.tired) speed = SIM.player.jogSpeed;
  else speed = d >= S.sprintFrom ? SIM.player.sprintSpeed : d >= S.fastFrom ? S.fastSpeed : SIM.player.jogSpeed;
  // arrive: slow down so he can stop on the spot
  // (a player going for a ball does not stop on its place: he runs on through it and takes it as it comes, `chaseDecelFactor` times as hard a stop;
  // slowing to stop on the spot put a receiver a step short of a pass that was meant to reach him)
  speed = Math.min(speed, Math.sqrt(2 * S.arriveDecel * (pb.state === 'chase' ? S.chaseDecelFactor : 1) * Math.max(0, d - S.stop)) + flow);
  setMove(out, dx / (d || 1), dy / (d || 1), speed);
}
