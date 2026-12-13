/**
 * The ear: looks at the match after every simulation step and says what is to be heard, as a list of cues. Pure logic: it plays nothing and
 * never changes the match, so the same match sounds the same and a match with the sound off is the same match.
 *
 * Every cue is made once, on the step the thing happened. Crowd cues carry a `delay`: people need a moment to react, and a ring from the
 * post must be heard before the "ooh" it causes.
 */
import { SIM } from '../sim/config';
import type { Match } from '../sim/match';
import type { World } from '../sim/world';
import { excitementOf } from './excitement';
import { NetWatch, frameHits, secondsToNetAlong, type BallState, type FramePart } from './goal';

export type WhistleCall = 'kickOff' | 'foul' | 'offside' | 'restart' | 'card' | 'penalty' | 'halfTime' | 'fullTime';
export type Reaction = 'goalHome' | 'goalAway' | 'ooh' | 'protest' | 'applause';

export type Cue =
  | { kind: 'kick'; style: 'strike' | 'pass'; speed: number; x: number; y: number }
  | { kind: 'tap'; speed: number; x: number; y: number }
  | { kind: 'frame'; part: FramePart; speed: number; x: number; y: number }
  | { kind: 'net'; speed: number; x: number; y: number }
  | { kind: 'whistle'; call: WhistleCall }
  /** `strength` 0..1; `delay` in seconds from now. */
  | { kind: 'crowd'; reaction: Reaction; strength: number; delay: number };

/** When several decisions fall on one step the referee blows once, for the weightiest. */
const RANK: Record<WhistleCall, number> = { restart: 1, kickOff: 2, offside: 3, foul: 4, card: 5, penalty: 6, halfTime: 7, fullTime: 8 };
export const whistleRank = (call: WhistleCall): number => RANK[call];

const STEPS = 60;
/** Two dribble touches closer together than this are heard as one (steps). */
const TAP_GAP = 13;
/** One chance, one "ooh": a shot that is saved, then hits the post, then goes out is gasped at once (steps). */
const OOH_GAP = 1.6 * STEPS;

const copy = (b: BallState): BallState => ({ x: b.x, y: b.y, z: b.z, vx: b.vx, vy: b.vy, vz: b.vz });

/** The ball's own sounds: kicks, dribble touches, the frame, the net. Works on the practice pitch too. */
export class BallEar {
  private before: BallState;
  private wasIn: number;
  private kickStep: number;
  private pushStep: number;
  private lastTap = -Infinity;
  private readonly net = new NetWatch();
  private readonly rang = new Map<string, number>();

  constructor(world: World) {
    this.before = copy(world.ball);
    this.wasIn = world.ball.inNet;
    this.kickStep = world.lastKick.step;
    this.pushStep = world.lastPush.step;
  }

  observe(world: World): Cue[] {
    const out: Cue[] = [];
    const b = world.ball;
    const now = world.steps;
    const speed = Math.hypot(b.vx, b.vy, b.vz);

    const k = world.lastKick;
    if (k.step !== this.kickStep) {
      this.kickStep = k.step;
      // a throw (the keeper's, a throw-in) leaves the hands without a thump
      if (k.step >= 0 && k.kind !== 'throw') out.push({ kind: 'kick', style: k.kind === 'shoot' ? 'strike' : 'pass', speed, x: k.x, y: k.y });
    }
    const p = world.lastPush;
    if (p.step !== this.pushStep) {
      this.pushStep = p.step;
      if (p.step >= 0 && now - this.lastTap >= TAP_GAP) {
        this.lastTap = now;
        out.push({ kind: 'tap', speed: world.players[p.player]?.speed ?? 3, x: b.x, y: b.y });
      }
    }
    for (const h of frameHits(this.before, b, this.wasIn)) {
      if (now - (this.rang.get(h.id) ?? -Infinity) < 5) continue; // the same contact, still settling
      this.rang.set(h.id, now);
      out.push({ kind: 'frame', part: h.part, speed: h.speed, x: h.x, y: h.y });
    }
    const caught = this.net.observe(this.before, b, this.wasIn, b.inNet);
    if (caught > 0) out.push({ kind: 'net', speed: caught, x: b.x, y: b.y });

    this.before = copy(b);
    this.wasIn = b.inNet;
    return out;
  }
}

/** A whole match: the ball, the referee and the crowd. One for each match; give it every step. */
export class MatchEar {
  /** How excited the play is right now, 0 to 1 (see excitement.ts). */
  target: number;
  private readonly ball: BallEar;
  private readonly refKeys: string[] = [];
  private readonly protested = new Set<number>();
  private opened: boolean;
  private kickOffAfterBreak = false;
  private goSeen: unknown = null;
  private subs: number;
  private saveStep: number;
  private outBefore: boolean;
  private shot: { team: 0 | 1; step: number } | null = null;
  private lastOoh = -Infinity;
  private lastApplause = -Infinity;

  constructor(m: Match) {
    this.ball = new BallEar(m.world);
    this.opened = m.steps > 0;
    this.subs = m.squads.book.made.length;
    this.saveStep = m.world.lastSave.step;
    this.outBefore = m.world.ball.outTimer > 0;
    for (const e of m.refEvents) this.refKeys.push(`${e.card}|${e.advantage}`);
    this.target = this.excitement(m);
  }

  /** Call once after every `match.step`. */
  observe(m: Match): Cue[] {
    const w = m.world;
    const out = this.ball.observe(w);
    const ev = m.lastEvents;
    const calls: WhistleCall[] = [];

    // ---- the referee
    if (!this.opened) {
      this.opened = true;
      calls.push('kickOff');
    }
    if (this.kickOffAfterBreak) {
      // the first step after half time: the sides are ready and play starts now
      this.kickOffAfterBreak = false;
      calls.push('kickOff');
    }
    if (ev.halfTime) {
      calls.push('halfTime');
      this.kickOffAfterBreak = true;
    } else if (ev.restart === 'kickoff') calls.push('kickOff');
    if (ev.fullTime) calls.push('fullTime');
    for (let i = 0; i < m.refEvents.length; i++) {
      const e = m.refEvents[i]!;
      const key = `${e.card}|${e.advantage}`;
      const first = this.refKeys[i] === undefined;
      if (!first && this.refKeys[i] === key) continue;
      this.refKeys[i] = key;
      // the whistle is for play that is stopped: advantage is played on in silence, and so is the card that follows it
      if (ev.foul && e.advantage !== 'played' && e.advantage !== 'kept') {
        if (e.kind === 'offside') calls.push('offside');
        else if (e.inArea) calls.push('penalty');
        else if (e.card !== 'none') calls.push('card');
        else calls.push('foul');
      }
      if (e.kind !== 'offside' && e.fouledTeam === 0 && !this.protested.has(i)) {
        this.protested.add(i);
        out.push({ kind: 'crowd', reaction: 'protest', strength: e.inArea || e.card !== 'none' ? 1 : 0.65, delay: 0.25 });
      }
    }
    // the sign that a kick everybody waits for may be taken, and a restart lost by waiting too long
    const sp = m.setPiece;
    if (sp && sp.goStep >= 0 && sp !== this.goSeen) {
      this.goSeen = sp;
      if (sp.kind === 'penalty' || (sp.kind === 'freeKick' && sp.wall.length > 0)) calls.push('restart');
    }
    if (ev.restart !== null && sp && (sp.cause === 'late' || sp.cause === 'keeperHold') && sp.startStep >= m.steps - 1) calls.push('restart');
    const call = calls.reduce<WhistleCall | null>((best, c) => (best === null || RANK[c] > RANK[best] ? c : best), null);
    if (call) out.push({ kind: 'whistle', call });

    // ---- the crowd
    const kick = w.lastKick;
    if (out.some((c) => c.kind === 'kick' && c.style === 'strike') && kick.player >= 0) this.shot = { team: m.teamOf(kick.player), step: m.steps };
    else if (out.some((c) => c.kind === 'kick')) this.shot = null;
    if (this.shot && (m.steps - this.shot.step > 2.5 * STEPS || m.state !== 'play')) this.shot = null;

    if (ev.goal >= 0) {
      // ring, then net, then roar: the stands wait for the net, but not for a ball that only rolls over the line
      const wait = Math.min(0.6, secondsToNetAlong(w.ball) + 0.14);
      out.push({ kind: 'crowd', reaction: ev.goal === 0 ? 'goalHome' : 'goalAway', strength: 1, delay: Math.max(0.16, wait) });
      this.lastOoh = m.steps;
    } else if (m.state !== 'goal') this.chances(m, out);
    this.saveStep = w.lastSave.step;
    this.outBefore = w.ball.outTimer > 0;

    const made = m.squads.book.made.length;
    if (made > this.subs && m.steps - this.lastApplause > 4 * STEPS) {
      this.lastApplause = m.steps;
      out.push({ kind: 'crowd', reaction: 'applause', strength: 0.7, delay: 0.3 });
    }
    this.subs = made;
    if (ev.fullTime) out.push({ kind: 'crowd', reaction: 'applause', strength: 1, delay: 1.1 });

    this.target = this.excitement(m);
    return out;
  }

  /** A chance that came to nothing: the frame, a save, a shot just past. */
  private chances(m: Match, out: Cue[]): void {
    const w = m.world;
    const b = w.ball;
    let strength = 0;
    let delay = 0.2;
    const ring = out.find((c) => c.kind === 'frame');
    if (ring && ring.kind === 'frame' && ring.speed > 2) {
      strength = 1;
      delay = 0.28; // the ring leads, the gasp follows
    }
    const s = w.lastSave;
    // his hands on a ball that was shot hard (picking up a loose or a dead ball is no save)
    if (!strength && s.step !== this.saveStep && s.kind !== 'beaten' && s.speed >= 11 && this.shot && this.shot.team !== m.teamOf(s.player)) {
      strength = s.diving ? 0.85 : 0.6;
      delay = 0.14;
    }
    const L = SIM.pitch.length / 2;
    if (!strength && !this.outBefore && b.outTimer > 0 && Math.abs(b.x) > L && this.shot && m.attackDir[this.shot.team] === Math.sign(b.x)) {
      const beside = Math.max(0, Math.abs(b.y) - SIM.goal.width / 2);
      const above = Math.max(0, b.z - SIM.goal.height);
      const miss = Math.hypot(beside, above);
      if (miss < 4) strength = 1 - 0.14 * miss;
      // a soft ring off the frame on its way out still comes first: the gasp follows it
      delay = ring ? 0.28 : 0.1;
    }
    if (!strength || m.steps - this.lastOoh < OOH_GAP) return;
    this.lastOoh = m.steps;
    if (this.shot?.team === 1) strength *= 0.8;
    out.push({ kind: 'crowd', reaction: 'ooh', strength, delay });
  }

  private excitement(m: Match): number {
    const b = m.world.ball;
    const on = b.owner >= 0 ? b.owner : b.lastTouch;
    const sp = m.setPiece;
    return excitementOf({
      state: m.state,
      ballX: b.x,
      ballY: b.y,
      ballVx: b.owner >= 0 ? (m.world.players[b.owner]?.speed ?? 0) * Math.cos(m.world.players[b.owner]?.heading ?? 0) : b.vx,
      team: sp ? sp.team : on >= 0 ? m.teamOf(on) : -1,
      attackDir: m.attackDir,
      shotBy: this.shot ? this.shot.team : -1,
      restart: sp ? sp.kind : null,
    });
  }
}
