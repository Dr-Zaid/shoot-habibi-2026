/**
 * How a computer team defends the man on the ball, and how a person's Press does (human.ts uses the same `pressSpot`). In layers, the way
 * it is coached: get there fast, arrive slowly, stand an arm's length off on the goal side showing him away from the middle, and go in
 * when there is a reason: a heavy touch, a turn, a slow or standing man, a man running straight at him, or simply long enough. A second
 * man goes in with him when the carrier stalls. A carrier with his back in the way is gone round, not through.
 *
 * The difficulty (`DEFENCE`) changes when and how well he decides: how soon he sets off, how far off he stands, how long he waits, how
 * well he times the foot, how soon the second man comes. Never a speed limit, a reach or a chance of the tackle itself: those are the
 * world's (`SIM.stand`), the same for everybody. Everything ends in a SimInput.
 */
import { STARTERS } from '../../data/team';
import { SIM } from '../config';
import type { Rng } from '../rng';
import { wrapPi, type Player, type SimInput, type World } from '../world';
import { levelOf, type AiMatch, type PlayerBrain, type TeamBrain } from './team';
import { AI, DEFENCE, type DefenceValues } from './tuning';

const L = SIM.pitch.length;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const seconds = (s: number) => Math.round(s / SIM.dt);

export const defenceOf = (m: AiMatch, team: number): DefenceValues => DEFENCE[levelOf(m, team)];

/** Where to run, and the speed (m/s) still wanted on arrival (the carrier is moving: stopping on the spot would leave the presser behind). */
export interface PressSpot {
  x: number;
  y: number;
  flow: number;
}

export interface PressWish {
  /** How far off the carrier he stands (m). */
  standOff: number;
  /** He goes for the ball itself now. */
  hunt: boolean;
  /** The second man in: he comes from the other side of the carrier than the first (world index), so the carrier cannot turn away from both. */
  partner?: Player | null;
}

/** Where a man pressing `owner` goes now. `goalX` is the x of the goal he defends. */
export function pressSpot(w: World, goalX: number, me: Player, owner: Player, wish: PressWish): PressSpot {
  const P = AI.press;
  const b = w.ball;
  const ovx = Math.cos(owner.heading) * owner.speed;
  const ovy = Math.sin(owner.heading) * owner.speed;
  const flowTo = (x: number, y: number): number => {
    const dx = x - me.x;
    const dy = y - me.y;
    const d = Math.hypot(dx, dy);
    return d < 1e-6 ? 0 : Math.max(0, (ovx * dx + ovy * dy) / d);
  };
  if (wish.hunt) {
    const look = Math.min(P.huntLook, Math.hypot(b.x - me.x, b.y - me.y) / 8);
    const x = b.x + ovx * look;
    const y = b.y + ovy * look;
    if (!w.shielded(me, owner, b.x, b.y)) return { x, y, flow: flowTo(x, y) + P.huntSpeed };
    // his back is in the way: round him, on the side the ball is nearer to
    const rx = me.x - owner.x;
    const ry = me.y - owner.y;
    const rl = Math.hypot(rx, ry) || 1;
    const side = rx * (b.y - owner.y) - ry * (b.x - owner.x) >= 0 ? 1 : -1;
    const a = side * P.roundAngle;
    const ux = (rx * Math.cos(a) - ry * Math.sin(a)) / rl;
    const uy = (rx * Math.sin(a) + ry * Math.cos(a)) / rl;
    const tx = owner.x + ux * P.roundRadius + ovx * 0.2;
    const ty = owner.y + uy * P.roundRadius + ovy * 0.2;
    return { x: tx, y: ty, flow: flowTo(tx, ty) + P.huntSpeed };
  }
  let gx = goalX - owner.x;
  let gy = -owner.y;
  const gl = Math.hypot(gx, gy) || 1;
  gx /= gl;
  gy /= gl;
  // show him the outside: stand a little to the middle's side of the straight line to goal, more the wider he is
  const turn = P.showAngle * clamp(Math.abs(owner.y) / P.showFull, 0, 1) * (owner.y * gx >= 0 ? -1 : 1);
  let ox = gx * Math.cos(turn) - gy * Math.sin(turn);
  let oy = gx * Math.sin(turn) + gy * Math.cos(turn);
  if (wish.partner) {
    const qx = wish.partner.x - owner.x;
    const qy = wish.partner.y - owner.y;
    const s = gx * qy - gy * qx >= 0 ? -1 : 1; // the side of the line to goal the first man is not on
    const a = s * P.secondAngle;
    ox = gx * Math.cos(a) - gy * Math.sin(a);
    oy = gx * Math.sin(a) + gy * Math.cos(a);
  }
  const d = Math.hypot(owner.x - me.x, owner.y - me.y);
  // beaten (the carrier is between him and his goal): further ahead, so he gets back goal side before he does anything else
  const beaten = (me.x - owner.x) * gx + (me.y - owner.y) * gy < -0.3;
  const look = clamp(d * P.lookPerMetre, beaten ? P.lookBeaten : P.lookMin, P.lookMax);
  const x = owner.x + ovx * look + ox * wish.standOff;
  const y = owner.y + ovy * look + oy * wish.standOff;
  return { x, y, flow: flowTo(x, y) };
}

/** Where the ball and the tackler are when his foot gets there, `error` seconds wrong: is the ball within his reach, and which way is it? */
function footMeetsBall(w: World, me: Player, owner: Player, error: number): { reach: boolean; open: boolean; angle: number; near: number; rush: number } {
  const t = (SIM.stand.reachFrom + 1) * SIM.dt + error;
  const b = w.ball;
  const bx = b.x + Math.cos(owner.heading) * owner.speed * t;
  const by = b.y + Math.sin(owner.heading) * owner.speed * t;
  const angle = Math.atan2(by - me.y, bx - me.x);
  // his own way there: what is left of his run, turning into the step
  const keep = Math.max(0, Math.cos(wrapPi(angle - me.heading)));
  const v = Math.max(1.5, me.speed * keep);
  const go = Math.min(v * t, Math.max(0, Math.hypot(bx - me.x, by - me.y) - 0.5));
  const px = me.x + Math.cos(angle) * go;
  const py = me.y + Math.sin(angle) * go;
  const at = { x: owner.x + (bx - b.x), y: owner.y + (by - b.y) };
  const far = Math.hypot(bx - px, by - py);
  const full = w.standReach(me, owner);
  return {
    near: Math.min(1, far / full),
    rush: Math.hypot(Math.cos(angle) * v - Math.cos(owner.heading) * owner.speed, Math.sin(angle) * v - Math.sin(owner.heading) * owner.speed),
    reach: far <= full - 0.08 && Math.abs(wrapPi(angle - me.heading)) < SIM.stand.arc + 0.6,
    open: !w.shielded({ x: px, y: py }, at, bx, by),
    angle,
  };
}

/** The carrier gives him a reason to go in at once: the ball is off his feet, he has just turned, he is slow, or he runs straight at him. */
function cue(t: TeamBrain, m: AiMatch, me: Player, owner: Player): 'loose' | 'turn' | 'slow' | 'front' | null {
  const C = AI.defend;
  const b = m.world.ball;
  if (Math.hypot(b.x - owner.x, b.y - owner.y) > C.exposedFrom) return 'loose';
  if (m.steps - t.turnedAt <= seconds(C.turnSeconds)) return 'turn';
  if (owner.speed < C.slowSpeed) return 'slow';
  const front = Math.abs(wrapPi(Math.atan2(me.y - owner.y, me.x - owner.x) - owner.heading));
  return front < C.frontAngle ? 'front' : null;
}

/** How a presser is placed at his decision tick: his spot, and whether he is past standing off. */
export function pressDecide(t: TeamBrain, slot: number, pb: PlayerBrain, me: Player, owner: Player, m: AiMatch): void {
  const D = defenceOf(m, t.team);
  const C = AI.defend;
  const w = m.world;
  const dir = m.attackDir[t.team] as number;
  const goalX = -(L / 2) * dir;
  const d = Math.hypot(owner.x - me.x, owner.y - me.y);
  pb.state = 'press';
  const goalDist = Math.hypot(goalX - owner.x, owner.y);
  const danger = goalDist < C.dangerDistance;
  // a side that does not press high lets the other one have the ball far from its own goal: the presser only shadows him there
  // ... but not a man who stands or dawdles on it (`TeamBrain.dawdling`): him every side closes down
  const shadow = owner.x * dir > t.engageU && !danger && !t.dawdling(m, owner);
  if (owner.keeper.holding) {
    // the ball is in his hands: nothing to win, so cut off the way out
    const s = pressSpot(w, goalX, me, owner, { standOff: C.keeperStandOff, hunt: false });
    pb.tx = s.x;
    pb.ty = s.y;
    pb.flow = 0;
    return;
  }
  const wait = shadow ? 3 : 1;
  const engaged = t.engagedAt >= 0 ? (m.steps - t.engagedAt) * SIM.dt : 0;
  const slow = t.slowAt >= 0 ? (m.steps - t.slowAt) * SIM.dt : 0;
  const second = t.helper === slot;
  const away = Math.hypot(w.ball.x - owner.x, w.ball.y - owner.y);
  // (a man who has stood on the ball `stuckAfter` s past his dawdle point is gone for as well: a presser who waited at his shoulder put a
  // foot in from 1.4 m with the carrier's body between him and the ball, and missed it for 10 s on end: seed 3, Italy, Normal, Round 8)
  const hunt = w.ball.protect <= C.huntProtect && d < C.huntFrom && (engaged >= D.patience * wait || (slow > 0 && engaged >= D.wait * wait) || away > C.exposedFrom + 0.1 || second || t.dawdling(m, owner, C.stuckAfter));
  // a shot coming: the man in front throws himself on the line
  const shooting = danger && (owner.hold.shoot > 0 || (owner.kick.active && owner.kick.kind === 'shoot'));
  if (shooting && D.block > 0 && d > 1.5) {
    const k = Math.min(2, d * 0.5);
    pb.tx = w.ball.x + ((goalX - w.ball.x) / (goalDist || 1)) * k;
    pb.ty = w.ball.y + (-w.ball.y / (goalDist || 1)) * k;
    pb.flow = 2;
    return;
  }
  const standOff = danger ? Math.min(D.standOff, C.dangerStandOff) : D.standOff + (shadow ? C.shadowStandOff : 0);
  const first = second && t.presser >= 0 ? (w.players[t.base + t.presser] as Player) : null;
  const s = pressSpot(w, goalX, me, owner, { standOff, hunt, partner: first });
  pb.tx = s.x;
  pb.ty = s.y;
  pb.flow = s.flow;
}

/**
 * Every step: does this defender put his foot in? The ball has to be within his reach when the foot gets there and the carrier's body out of
 * the way (as he judges it: his timing is off by up to `timing` seconds); then he needs a reason and his reaction time. Returns true when he did.
 */
export function standTackle(m: AiMatch, t: TeamBrain, slot: number, pb: PlayerBrain, me: Player, index: number, owner: Player, out: SimInput): boolean {
  const w = m.world;
  const D = defenceOf(m, t.team);
  const C = AI.defend;
  const contact = (SIM.stand.reachFrom + 1) * SIM.dt;
  const none = () => {
    pb.chanceSince = -1;
    return false;
  };
  if (m.steps < pb.tackleAt || !w.canTackle(index) || owner.keeper.holding || w.ball.protect > contact) return none();
  if (Math.hypot(w.ball.x - me.x, w.ball.y - me.y) > C.look) return none();
  const pressing = t.presser === slot || t.helper === slot;
  const see = footMeetsBall(w, me, owner, pb.timing);
  // an impatient defender goes in from too far out, and is beaten; or without waiting for a clean chance (through the man, from behind, or
  // short of the ball as they meet): the world's own rules then decide, as for a person's tap, and often it is a foul
  // a man who has stood on the ball `stuckAfter` seconds past the point he counts as dawdling, his back turned to the presser at his
  // shoulder, gets a foot put in anyway (through him if need be: then it is a foul, a free kick to him); nobody stands on it for ever
  const stuck = pressing && see.near < 1 && Math.hypot(owner.x - me.x, owner.y - me.y) < C.stuckNear && t.dawdling(m, owner, C.stuckAfter);
  const dive = pressing && ((pb.dive || pb.through || stuck) && (pb.dive || see.reach || !see.open));
  if (!dive && (!see.reach || !see.open)) return none();
  if (pb.chanceSince < 0) pb.chanceSince = m.steps;
  const why = cue(t, m, me, owner);
  const engaged = t.engagedAt >= 0 ? (m.steps - t.engagedAt) * SIM.dt : 0;
  // the man at his back and everybody who is not pressing only go for a ball that is there to be had
  if (!dive && !pressing && why !== 'loose' && why !== 'slow') return false;
  if (!dive && why === null && engaged < D.patience) return false;
  if (!dive && why === 'slow' && engaged < D.wait && pressing) return false;
  if (!dive && engaged < D.patience + C.judgeSeconds && w.standScore(me, owner, see.near, see.rush) < D.judge) return false;
  if (!dive && (!pb.tackleGate || m.steps - pb.chanceSince < seconds(D.react))) return false;
  out.tackle = true;
  out.x = Math.cos(see.angle);
  out.y = Math.sin(see.angle);
  out.sprint = 0;
  pb.tackleAt = m.steps + seconds(D.again);
  pb.tackleGate = false;
  pb.dive = false;
  pb.through = false;
  pb.chanceSince = -1;
  return true;
}

/** At a decision tick, near the ball: the luck of this moment (does he see the chance, does he dive in, how well will he time it). Always the same number of draws. */
export function defendDraw(m: AiMatch, t: TeamBrain, pb: PlayerBrain, me: Player, owner: Player, rng: Rng): void {
  const D = defenceOf(m, t.team);
  const u = rng.range(-1, 1);
  const v = rng.next();
  pb.timing = u * D.timing;
  const d = Math.hypot(owner.x - me.x, owner.y - me.y);
  pb.through = v > 1 - D.through && d < AI.defend.look;
  pb.dive = v < D.dive && d < AI.defend.diveRange && owner.speed > 1;
}

/**
 * Is a person's man really engaging the carrier (Round 7: "the two-person hole")? Then his teammates cover, and leave the ball to him.
 * Only a man who is on the goal side of the carrier (not beaten) and near, and who is either running at him and closing the gap, or
 * standing on him and keeping up (moving, or holding Press). A person who stands idle, who chases from behind, or who has been gone past
 * never stops his team defending: his computer teammates press, cover and tackle as they do with no person.
 */
export function personPresses(m: AiMatch, t: TeamBrain, owner: Player, human: ReadonlyArray<SimInput | null | undefined>, nearestMate: number): boolean {
  const w = m.world;
  const P = AI.press;
  const dir = m.attackDir[t.team] as number;
  // from the carrier towards the goal this team defends
  let gx = -(L / 2) * dir - owner.x;
  let gy = -owner.y;
  const gl = Math.hypot(gx, gy) || 1;
  gx /= gl;
  gy /= gl;
  const ovx = Math.cos(owner.heading) * owner.speed;
  const ovy = Math.sin(owner.heading) * owner.speed;
  const pressing = t.personPressUntil >= m.steps;
  for (let s = 1; s < STARTERS; s++) {
    const i = t.base + s;
    if (human[i] == null || (m.control && m.control.humanOf(i) < 0)) continue;
    const p = w.players[i] as Player;
    if (!p.active || p.slide.active || p.knocked > 0) continue;
    const dx = owner.x - p.x;
    const dy = owner.y - p.y;
    const d = Math.hypot(dx, dy);
    if (d > nearestMate + P.personMargin || d > P.personRange) continue;
    // beaten: the carrier is between him and his goal
    if (-dx * gx - dy * gy < -P.personBeaten) continue;
    const ux = dx / (d || 1);
    const uy = dy / (d || 1);
    const pvx = Math.cos(p.heading) * p.speed;
    const pvy = Math.sin(p.heading) * p.speed;
    // his own speed at the carrier, and how fast the gap between them shrinks
    const own = pvx * ux + pvy * uy;
    const closing = (pvx - ovx) * ux + (pvy - ovy) * uy;
    if (own >= P.personRun && closing >= P.personClosing) return true;
    if (d <= P.personOnHim && (p.speed > 0.5 || pressing) && closing >= -P.personKeepUp) return true;
    if (pressing && closing >= P.personClosing * 0.5) return true;
  }
  return false;
}

/** The computer has sent this man at the carrier (the presser or the second man). An idle person's control does not jump onto him (human.ts): it would stop him dead. */
export function pressingMate(m: AiMatch, team: number, index: number): boolean {
  const t = m.brains?.teams[team];
  if (!t) return false;
  const s = index - t.base;
  return s >= 1 && s < STARTERS && (s === t.presser || s === t.helper);
}

/** For a person's man: which way to put his foot to meet the ball (rad), and whether it will be within his reach with the carrier's body out of the way. */
export function footAim(w: World, me: Player, owner: Player): { angle: number; on: boolean } {
  const see = footMeetsBall(w, me, owner, 0);
  return { angle: see.angle, on: see.reach && see.open };
}
