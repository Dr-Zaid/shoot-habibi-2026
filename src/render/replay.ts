/**
 * The goal moment: the celebration, the replay, and back to the kick-off. The host page owns one of these in a match and asks it three things:
 * how fast the match may run (`pace`, `holding`), whether it draws this frame itself (`frame`), and whether a button skips (`buttons`).
 * Everything that decides something lives in pure files beside this one: replay-record (the memory), replay-time (slow motion),
 * replay-director (the cameras), replay-sequence (the order, and skipping). This one ties them to the stage and the page.
 */
import { J } from '../motion';
import { SIM } from '../sim/config';
import type { Match } from '../sim/match';
import { Director, hidden, lensFor, scorerPlace, staticHit, tellGoal, viewAt, type GoalFacts, type ScorerPlace, type Shot, type View } from './replay-director';
import { ReplayOverlay, type ReplayCaption } from './replay-overlay';
import { GoalSequence, SkipGate, TIMING } from './replay-sequence';
import type { Recorder } from './replay-record';
import type { Stage } from './stage';

/** Frames of the recording a goal needs after the ball crosses the line (the net has to bulge). */
const AFTER = 34;

export class GoalShow {
  private readonly seq = new GoalSequence(Math.round(SIM.ball.goalResetSeconds / SIM.dt));
  private readonly gate = new SkipGate();
  private readonly overlay: ReplayOverlay;
  private readonly still: boolean;
  private facts: GoalFacts | null = null;
  private shots: Shot[] = [];
  /** The cameras being planned, a piece a frame, while the scorer runs off. */
  private planning: Generator<Shot[] | null> | null = null;
  private shot = 0;
  private shotT = 0;
  private runner: ScorerCamera | null = null;
  private later: (() => void)[] = [];
  private readonly view = {} as View;

  /** `who`: how a player is named in the caption (his number), and his team's short name and colour. */
  constructor(
    private readonly stage: Stage,
    private readonly who: (match: Match, player: number, team: 0 | 1) => Pick<ReplayCaption, 'number' | 'team' | 'colour'>,
  ) {
    this.still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.overlay = new ReplayOverlay(this.still);
  }

  get active(): boolean {
    return this.seq.active;
  }

  /** The replay is on: the match must not be stepped. */
  get holding(): boolean {
    return this.seq.holding;
  }

  /** The celebration was skipped: the match runs through the rest of it at once. */
  get skipping(): boolean {
    return this.seq.phase === 'flush';
  }

  /** The match time (s) owed for `dt` seconds on the wall: less during the celebration, a burst when it is skipped. */
  pace(dt: number): number {
    return this.seq.pace(dt);
  }

  /** What the debug tools and the screenshot tool read. */
  get state() {
    const shot = this.shots[this.shot];
    return {
      phase: this.seq.phase, t: this.seq.t, length: this.seq.length, wipe: this.seq.wipe,
      shot: this.seq.holding && shot ? { kind: shot.kind, index: this.shot, u: this.shotT, duration: shot.curve.duration, rate: shot.curve.rateAt(shot.curve.at(this.shotT)), cost: shot.cost } : null,
      shots: this.shots.map((s) => ({ kind: s.kind, duration: s.curve.duration, cost: s.cost })),
      bytes: this.stage.recorder?.bytes ?? 0,
      hit: this.seq.holding && shot && (shot.kind === 'mouth' || shot.kind === 'net') ? this.hitAt(shot) : -1,
    };
  }

  /** When the net bulges, in seconds into this shot. */
  private hitAt(shot: Shot): number {
    return shot.curve.when(tellGoal(this.stage.recorder!, this.facts!).hit + 5);
  }

  /** Call after every step of the match, once the stage has seen it. */
  stepped(m: Match): void {
    const rec = this.stage.recorder;
    if (!rec) return;
    const ev = m.lastEvents;
    const reset = ev.halfTime || ev.restart === 'kickoff';
    // the realistic players' files not in yet: this goal is seen from the match camera, not close up with the old bodies
    if (ev.goal >= 0 && !this.seq.active && !this.stage.closeUpsReady()) return;
    if (ev.goal >= 0) {
      const last = rec.newest - (reset ? 1 : 0);
      const team = ev.goal as 0 | 1;
      const toucher = this.stage.lastToucher;
      const ownGoal = toucher >= 0 && m.teamOf(toucher) !== team;
      const mid = [0, 0, 0];
      rec.ballAt(last, mid);
      this.facts = { frame: last, last, side: mid[0]! < 0 ? -1 : 1, scorer: toucher, ownGoal };
      this.overlay.caption({ ...this.who(m, toucher, ownGoal && toucher >= 0 ? m.teamOf(toucher) : team), minute: minuteText(m), ownGoal });
      this.seq.goal();
      this.runner = null;
      this.planning = null;
      this.shots = [];
      this.stage.warmClose();
    } else if (this.seq.active) this.seq.stepped();
    if (!this.seq.active || m.state === 'goal' || !this.facts) return;
    if (!this.seq.over()) return;
    this.cut(rec.newest - (reset ? 1 : 0));
  }

  /** Cuts the replay together from the recording, and starts it. */
  private cut(last: number): void {
    const rec = this.stage.recorder!;
    const facts = this.facts!;
    rec.trim(last);
    while (this.planning && this.shots.length === 0) this.planStep(Infinity);
    if (this.shots.length === 0) this.planNow(last);
    this.shot = 0;
    this.shotT = 0;
    this.seq.length = this.shots.reduce((a, s) => a + s.curve.duration, 0);
    this.overlay.tagged(true);
  }

  /** The goal came so late in the half that there was no time to plan (or no pictures to plan with). */
  private planNow(last: number): void {
    const rec = this.stage.recorder!;
    const facts = this.facts!;
    // the half ended almost as the ball went in: what is missing is carried on from the last picture
    if (last < facts.frame + AFTER) this.stage.carryOn(facts.side, facts.frame + AFTER - last);
    facts.last = rec.newest;
    this.shots = new Director(rec, this.stage.skeletons, this.still).direct(tellGoal(rec, facts));
  }

  /** Some of the planning (for at most `ms` milliseconds), as soon as the recording holds everything a replay shows. */
  private planStep(ms: number): void {
    const rec = this.stage.recorder!;
    const facts = this.facts!;
    if (this.shots.length > 0 || rec.newest < facts.frame + AFTER) return;
    if (!this.planning) {
      facts.last = rec.newest;
      this.planning = new Director(rec, this.stage.skeletons, this.still).plan(tellGoal(rec, facts));
      return;
    }
    const until = performance.now() + ms;
    do {
      const next = this.planning.next();
      if (!next.done && next.value) this.shots = next.value;
    } while (this.shots.length === 0 && performance.now() < until);
  }

  /** Runs `then` now, or when the replay is over if one is showing (the half-time and full-time messages wait for it). */
  after(then: () => void): void {
    if (this.seq.holding) this.later.push(then);
    else then();
  }

  private finish(): void {
    this.gate.keep();
    this.overlay.tagged(false);
    this.runner = null;
    this.shots = [];
    this.stage.snapCamera();
    for (const f of this.later.splice(0)) f();
  }

  /** Drops whatever is showing (a new match, another mode, a test taking over). */
  cancel(): void {
    if (!this.seq.active) return;
    this.later.length = 0;
    this.seq.cancel();
    this.finish();
    this.overlay.wipe(-1);
  }

  /** The skip itself, from a key press (Enter, Space). True when the key was used. */
  skip(): boolean {
    if (!this.seq.active || this.seq.phase === 'back') return false;
    if (this.seq.since >= TIMING.deaf && this.seq.skip()) this.finish();
    return true;
  }

  /**
   * Every frame, for every controller: the kick buttons down now (`source`: 0 and 1 the phones, 2 the keyboard). A fresh press skips, not while
   * paused. Returns the buttons the match may see: one that skipped is kept from it until it has been let go.
   */
  buttons(source: number, down: number, paused: boolean): number {
    if (this.gate.press(source, down) && !paused) this.skip();
    return this.gate.pass(source, down);
  }

  /**
   * Call once per drawn frame. `between`: how far the wall clock is past the last step of the match (0..1). While paused the picture stands
   * still and the match display is back (it says why: a phone that dropped, say). True when it has drawn the frame.
   */
  frame(seconds: number, between: number, paused: boolean): boolean {
    const dt = paused ? 0 : seconds;
    this.overlay.hideDisplay(this.seq.holding && !paused);
    const was = this.seq.phase;
    const now = this.seq.tick(dt);
    if (now === 'back' && was === 'replay') this.finish();
    this.overlay.wipe(this.seq.wipe);
    if (this.seq.phase === 'celebrate') return this.drawScorer(dt, between);
    if (this.seq.phase === 'replay') return this.drawShot(dt);
    // (behind the shut wipe, and while it opens, the match camera stands on the kick-off instead of gliding to it from the goal)
    if (this.seq.phase === 'flush' || (this.seq.phase === 'back' && this.seq.wipe < 0.2)) this.stage.snapCamera();
    return false;
  }

  private drawShot(dt: number): boolean {
    let shot = this.shots[this.shot]!;
    this.shotT += dt;
    while (this.shotT >= shot.curve.duration && this.shot < this.shots.length - 1) {
      this.shotT -= shot.curve.duration;
      shot = this.shots[++this.shot]!;
    }
    this.stage.drawRecorded(shot.curve.at(this.shotT), viewAt(shot, this.shotT, this.view), this.still ? -1 : this.shotT + 7 * this.shot);
    return true;
  }

  private drawScorer(dt: number, between: number): boolean {
    this.planStep(2.5);
    const rec = this.stage.recorder!;
    const moment = rec.newest - 1 + Math.max(0, Math.min(1, between));
    if (!this.runner) {
      const f = this.facts!;
      this.runner = new ScorerCamera(this.stage, f.ownGoal ? this.nearestWinner(f, moment) : f.scorer, moment);
    }
    this.stage.drawRecorded(moment, this.runner.look(dt, moment, this.view, this.still), this.still ? -1 : this.seq.t);
    return true;
  }

  /** After an own goal the camera goes to the nearest man of the team that has scored. */
  private nearestWinner(f: GoalFacts, moment: number): number {
    const rec = this.stage.recorder!;
    const p = [0, 0, 0];
    let best = f.scorer;
    let near = Infinity;
    for (let i = 0; i < rec.players; i++) {
      if (i < 11 === f.scorer < 11 || !rec.shown(i, Math.floor(moment))) continue;
      rec.hipsAt(i, moment, p);
      const d = Math.hypot(p[0]! - (f.side * SIM.pitch.length) / 2, p[1]!);
      if (d < near) {
        near = d;
        best = i;
      }
    }
    return best;
  }
}

/** The match minute as a caption says it: the 23rd minute is 22:00 to 22:59, and added time is 45+2. */
export function minuteText(m: Pick<Match, 'clock' | 'half' | 'inAddedTime'>): string {
  const end = m.half * 45;
  const minute = m.clock.minute + 1;
  return m.inAddedTime && minute > end ? `${end}+${minute - end}'` : `${Math.min(minute, end)}'`;
}

/** The close camera that runs with the scorer. It is live (the next step is not known yet), so it follows with a soft lag and leads him a little. */
class ScorerCamera {
  /** Where the camera is round him, and where it is drifting to. */
  private readonly place: ScorerPlace;
  private want: ScorerPlace;
  private checked = 0;
  private facing = 0;
  /** Looks in a row at which somebody stood in front of him, and the time of the last cut. */
  private blocked = 0;
  private cutAt = 0;
  private readonly at = [0, 0, 0];
  private readonly soft = [0, 0, 0];
  private age = 0;

  constructor(
    private readonly stage: Stage,
    private readonly who: number,
    moment: number,
  ) {
    const rec = stage.recorder!;
    this.want = this.choose(this.director(rec), moment);
    this.place = { ...this.want };
    rec.hipsAt(who, moment, this.soft);
  }

  /** (A new one each time: it remembers the bodies of the moments it has looked at, and here they are always new ones.) */
  private director(rec: Recorder): Director {
    return new Director(rec, this.stage.skeletons);
  }

  /** The best place for what he does now. */
  private choose(director: Director, moment: number): ScorerPlace {
    const bodies = director.bodies(moment);
    const j = bodies.joints[bodies.who.indexOf(this.who)];
    // the way his chest faces: square to the line through his shoulders
    this.facing = j ? Math.atan2(j[J.shoulderR * 3]! - j[J.shoulderL * 3]!, -(j[J.shoulderR * 3 + 1]! - j[J.shoulderL * 3 + 1]!)) : 0;
    return scorerPlace(director, this.stage.recorder!, moment, this.who, this.facing);
  }

  /** How much of him is covered from a place. */
  private covered(director: Director, moment: number, p: ScorerPlace): number {
    const [x, y] = this.soft as [number, number];
    const cam = [x + Math.cos(p.round) * p.away, y + Math.sin(p.round) * p.away, p.height];
    return staticHit(cam) ? 1 : hidden(cam, [x, y, 1.35], 0.25, director.bodies(moment), this.who, true);
  }

  /** Somebody stopped in front of him: cut to another side, as a director would, if there is a clear one. */
  private cutAway(director: Director, moment: number): void {
    this.blocked = this.covered(director, moment, this.place) > 0.55 ? this.blocked + 1 : 0;
    if (this.blocked < 2 || this.age - this.cutAt < 0.7) return;
    const next = this.choose(director, moment);
    if (Math.abs(wrap(next.round - this.place.round)) < 0.5 || this.covered(director, moment, next) > 0.2) return;
    Object.assign(this.place, next);
    this.want = next;
    this.cutAt = this.age;
    this.blocked = 0;
  }

  look(dt: number, moment: number, v: View, still: boolean): View {
    const rec = this.stage.recorder!;
    rec.hipsAt(this.who, moment, this.at);
    const k = this.age === 0 ? 1 : 1 - Math.exp(-dt * 9);
    this.age += dt;
    for (let i = 0; i < 2; i++) this.soft[i]! += (this.at[i]! - this.soft[i]!) * k;
    const p = this.place;
    if (this.age - this.checked > 0.12 && !still) {
      this.checked = this.age;
      const director = this.director(rec);
      this.want = scorerPlace(director, rec, moment, this.who, 0, p);
      this.cutAway(director, moment);
    }
    const drift = 1 - Math.exp(-dt * 2.4);
    p.round += wrap(this.want.round - p.round) * drift;
    p.height += (this.want.height - p.height) * drift;
    const away = p.away * (still ? 1 : 1 - 0.12 * Math.sin(Math.min(1, this.age / 2.6) * Math.PI / 2) ** 2);
    v.x = this.soft[0]! + Math.cos(p.round) * away;
    v.y = this.soft[1]! + Math.sin(p.round) * away;
    v.z = p.height;
    v.tx = this.soft[0]!;
    v.ty = this.soft[1]!;
    v.tz = 1.19 + .10 * (1 - Math.exp(-this.age * 1.2));
    v.fx = this.at[0]!;
    v.fy = this.at[1]!;
    v.fz = 1.2;
    v.fov = lensFor(2.25, p.away);
    // room on the side he faces
    v.sx = 0.16 * Math.sin(p.round - this.facing);
    v.sy = -0.02;
    v.blur = 0.03;
    return v;
  }
}

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
