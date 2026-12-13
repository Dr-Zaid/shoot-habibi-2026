/**
 * The team brain. It runs a few times a second (not every step) and works out, for one team, where the block of ten
 * outfield players should stand and who does what: the shape slides and squeezes with the ball, then the roles (carry,
 * support, run, press, cover, mark, chase) are given out. The player brains (player.ts) turn that into steering.
 *
 * Coordinates: a team attacking towards +x has the pitch in "local" terms `u` (along, own goal line at -52.5, the
 * attacking goal line at +52.5) and `v` (across, the player's left is +). A team attacking towards -x is the mirror
 * image: world x and y are both multiplied by its direction (+1 or -1) to get u and v.
 */
import type { AirAct } from './air';
import { SIM } from '../config';
import { NEUTRAL_STYLE, STARTERS, type FormationName, type TeamStyle } from '../../data/team';
import { playSpots, type PlaySpot } from '../shorthanded';
import type { Rng } from '../rng';
import { wrapPi, type Player, type SimInput, type World } from '../world';
import { interceptPoint } from './ball';
import { ballUp, meetPoint, secondSpot } from './air';
import { personPresses } from './defend';
import { AI, DEFENCE, STYLE, type Difficulty } from './tuning';
import type { KickKind } from '../world';
import { keeperSpot } from './keeper';
import { planSupport } from './support';

/** What a supporting teammate offers the carrier: a forward option, a square one across, a safe one behind. */
export type SupportRole = 'ahead' | 'square' | 'back';

/** The seconds after he kicks a ball into the air in which the kicker himself is not sent after it (Round 8). */
const AIR_KICKER_REST = 0.8;

export type PlayerState = 'hold' | 'support' | 'run' | 'mark' | 'press' | 'cover' | 'carry' | 'chase' | 'keeper';

/** What the brains need to know about a match. `Match` fits it. */
export interface AiMatch {
  readonly world: World;
  /** Steps played so far in the whole match. */
  readonly steps: number;
  /** The direction each team attacks along x: +1 towards the right-hand goal. */
  readonly attackDir: readonly [number, number];
  readonly teams: readonly [{ readonly formation: FormationName; readonly style?: TeamStyle }, { readonly formation: FormationName; readonly style?: TeamStyle }];
  /** The score and the match clock in seconds (0 to 5400), for how a team plays late in the match. Left out: level, at the start. */
  readonly score?: readonly number[];
  readonly matchSeconds?: number;
  readonly kickoffTeam: 0 | 1;
  /** How well the computer players play (default 'normal'). It changes their judgement and reactions, never their speed or stamina. */
  readonly difficulty?: Difficulty;
  /** The level each team's computer players play at, when the two differ (a person's own teammates: see `Match.levels`). Left out: `difficulty` for both. */
  readonly levels?: readonly [Difficulty, Difficulty];
  /** Step 3's ball play (passing, shooting, tackling, receiving) is on (the default of `Match` since step 5). Off: the carrier runs the step-2 stand-in dribble and nobody tackles. */
  readonly ballPlay?: boolean;
  /** Offside is judged (Milestone 4, step 4): attackers hold the line, passers look for it, the back four stand level (onside.ts). */
  readonly offsideOn?: boolean;
  /** The restart being set up (Milestone 4, step 2), or null in open play. Its taker chooses his kick by the restart's own rules (no dribble, a throw for a throw-in). */
  /** The humans' control (Match has it): who plays each seat, so the brains can tell a teammate a person drives. */
  readonly control?: { humanOf(index: number): number } | null;
  /** The computer players' brains (Match has them), so the human's pass assist can read where a computer teammate is heading. */
  readonly brains?: { readonly teams: readonly [TeamBrain, TeamBrain] } | null;
  readonly setPiece?: { readonly kind: 'throwIn' | 'goalKick' | 'corner' | 'droppedBall' | 'freeKick' | 'penalty' | 'kickoff'; readonly taker: number } | null;
}

/** How well the computer players of `team` play. */
export const levelOf = (m: AiMatch, team: number): Difficulty => m.levels?.[team] ?? m.difficulty ?? 'normal';

export type HumanInputs = ReadonlyArray<SimInput | null | undefined>;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** A kick the carrier is making: the button is held for `steps` steps, then let go with the stick on the aim (with its error). */
export interface KickAct {
  kind: KickKind;
  /** 'charge': the button is down. 'wait': it was let go and the kick is on its way (the stick is still). */
  phase: 'charge' | 'wait';
  /** The match step the button went down, how many steps it is held, and the step it was let go (once it was). */
  start: number;
  steps: number;
  released: number;
  /** The aim: the receiver (world index, -1 for none), where the ball should arrive and how that point moves (for a lead). */
  receiver: number;
  tx: number;
  ty: number;
  tvx: number;
  tvy: number;
  /** A shot is aimed at a point of the goal line instead. */
  shot: boolean;
  /** A throw-in's throw: the button is Pass, the ball is led by the throw's own flight time. */
  thrown?: boolean;
  /** A cross (ai/air.ts): aimed at the planned point in the box, not led again from where the receiver is. */
  cross?: boolean;
  /** A shot struck as a finesse or a chip (Round 7, section F; absent: the power shot), and a finesse's way (+1 it bends left, -1 right). */
  style?: 'finesse' | 'chip';
  curl?: number;
}

/** A pass on its way (or about to be): who is meant to get it, and where. Read by the receiver and by the team's chaser choice. */
export interface PassRecord {
  from: number;
  to: number;
  x: number;
  y: number;
  /** The step after which it no longer counts. */
  until: number;
  /** A cross (ai/air.ts): the receiver attacks it with his head instead of letting it drop to his chest. */
  cross?: boolean;
}

/** What the goalkeeper remembers between steps (step 4): whether a shot is on its way, when he reacts to it, and what he decided. */
export interface KeeperMemory {
  /** How many times the ball had hit a body when he last looked (`World.bodyHits`): a shot that has been turned is a new shot. */
  hits: number;
  /** A shot on target is on its way (cached: found once when it appears, then only checked cheaply). */
  threat: boolean;
  /** The match step his dive (or step) starts: the moment the shot was seen plus his reaction time. */
  actAt: number;
  /** He has decided what to do about this shot. */
  decided: boolean;
  /** Without a dive he steps to this y to meet the ball (NaN: none). */
  setY: number;
  /** A dive decided but not yet started (it starts so he arrives as the ball does): the step, and where and how high, and the seconds he will lie after it. */
  pending: boolean;
  diveAt: number;
  diveY: number;
  diveZ: number;
  diveDown: number;
}

/** One computer player's own memory: what he is doing, where he is heading, and the little he needs to remember. */
export class PlayerBrain {
  state: PlayerState = 'hold';
  /** Where he is heading (world coordinates). */
  tx = 0;
  ty = 0;
  /** He is on the move (so the stop and start distances act as a hysteresis, not a jitter). */
  moving = false;
  tired = false;
  /** The step until which he is making a run (a striker). */
  runUntil = -1;
  /** His fixed offset from the shape (local u and v, metres). */
  jitterU = 0;
  jitterV = 0;
  /** Where his place in the shape is this update (world). */
  spotX = 0;
  spotY = 0;
  /** Support play (support.ts): the role he has this update (null: none) and the one he had at the update before, where he is to stand (world), and whether he is checking towards the ball (a marked supporter). */
  supRole: SupportRole | null = null;
  supRoleLast: SupportRole | null = null;
  supX = 0;
  supY = 0;
  checking = false;
  /** A run in behind the defence: where to (world), and whether the current run is one of these (he sprints it). */
  runX = 0;
  runY = 0;
  behind = false;

  // ---- on the ball (step 3)
  /** He held the ball at his last decision (so the thinking time starts when he gets it). */
  hadBall = false;
  /** The step he got the ball (set at his first decision with it): how long he has held it. */
  heldSince = 0;
  /** He does not pass, shoot or clear before this step: the time he takes to look up after getting the ball. */
  thinkUntil = 0;
  /** The speed (m/s) he dribbles at, and the direction (rad) he chose. */
  speedCmd = 3.2;
  dribbleDir = Number.NaN;
  /** The kick he is making, if any. */
  act: KickAct | null = null;
  /** A button held for a ball in the air (ai/air.ts), if any. */
  air: AirAct | null = null;
  // ---- defending
  /** At his last decision he sees a chance to tackle, dives in from too far (defend.ts), and how wrong he times his foot (s). */
  tackleGate = false;
  dive = false;
  through = false;
  timing = 0;
  /** The speed (m/s) he still wants when he gets to his target: the man he presses is moving. */
  flow = 0;
  /** The step the chance to tackle first appeared (-1: none now), and the step before which he does not press the button again. */
  chanceSince = -1;
  tackleAt = 0;
  /** The slide tackle (Milestone 4, step 1): he is a rash defender at his last decision (he slides in whatever the angle), the step a good chance to slide first appeared (-1 none), and the step before which he does not slide again. */
  rash = false;
  slideSince = -1;
  slideAt = 0;
  /** The goalkeeper's own memory (only slot 0 uses it). */
  readonly kp: KeeperMemory = { hits: 0, threat: false, actAt: -1, decided: false, setY: Number.NaN, pending: false, diveAt: -1, diveY: 0, diveZ: 0, diveDown: 1.5 };
}

export class TeamBrain {
  readonly team: 0 | 1;
  /** The index of this team's goalkeeper in the world's players (team * 11). */
  readonly base: number;
  readonly formation: FormationName;
  readonly players: PlayerBrain[] = [];

  /** The team has the ball (or had it last, while it is loose): it is in its attacking phase. */
  attack = false;
  /**
   * Who is on the pitch (slot 0 to 10, set by `sync`: a man sent off is not) and the place in the shape each outfield man has now. A full
   * team has the formation's own places; after a sending-off the men left are given the places of the shape for that many (Milestone 4,
   * step 5; `playSpots`), so the block keeps its length and thins its width instead of leaving a hole.
   */
  readonly alive: boolean[] = [];
  spots: PlaySpot[] = [];
  private aliveKey = '';
  /** The block, smoothed: where its deepest line is (u), its length, half its width and its sideways shift (v). */
  b = 0;
  len: number = AI.shape.lengthOut;
  half: number = AI.shape.widthOut / 2;
  shift = 0;
  private placed = false;

  /** The ball's owner (world index, -1 loose), and the roles of this update. Slots are 0 to 10 within the team, -1 for nobody. */
  owner = -1;
  presser = -1;
  cover = -1;
  chaser = -1;
  /**
   * A ball in the air this side played (Round 8): the man who goes for the second ball (where a header or a knock-down will drop), and the
   * place he goes to (world). -1: nobody.
   */
  second = -1;
  secondX = 0;
  secondY = 0;
  /**
   * A second teammate who also presses the carrier (a human's Call help, Milestone 4 step 1): the slot, or -1. While `helpUntil`
   * (a match step) has not passed, `plan` takes the cover and sends him at the carrier too, and gives the cover job to the next nearest.
   */
  helper = -1;
  helpUntil = -1;
  /** A person holds Press (until this step): his man is the one on the carrier. `personOn`: he counted as the presser at the last plan. */
  personPressUntil = -1;
  personOn = false;
  /** Watching the carrier (`watch`, every step): who he is and since when, since when a presser has been on him, since when he has been slow (-1: not), and when he last turned sharply. */
  private watched = -1;
  watchedAt = 0;
  engagedAt = -1;
  slowAt = -1;
  turnedAt = -1e9;
  private readonly headings: number[] = new Array<number>(15).fill(Number.NaN);
  /** The step this team last lost the ball to the other side, and whether it had it before. */
  lostAt = -1e9;
  private hadIt = false;
  /** How the team plays now: its file's style, pushed by the score late in the match and (pressing and line) by the difficulty. Each 0 to 1. */
  readonly style: TeamStyle = { ...NEUTRAL_STYLE };
  /** Beyond this depth (u) the team does not press the man on the ball (it shadows him). */
  engageU: number = STYLE.engageHigh;
  /** A human holds Call help: until this match step the keeper comes out towards an opponent's ball (see `keeperDecide`). */
  keeperOutUntil = -1;
  readonly supports: boolean[] = [];
  /** Where each of the three support roles stood at the last update (world), so a spot keeps its place unless another is clearly better. */
  readonly supLast: Array<{ x: number; y: number } | null> = [null, null, null];
  /** The striker making a run in behind the defence (slot, -1 none), and the step before which no new run is sent. */
  runnerSlot = -1;
  runRestUntil = 0;
  /** For each slot, the opponent (world index) he marks, or -1. */
  readonly marks: number[] = [];

  /** The stand-in dribble (step 2, used without `ballPlay`): where the carrier is heading (world), until when (step) and who it was chosen for. */
  wpX = 0;
  wpY = 0;
  wpUntil = -1;
  wpFor = -1;
  /** A pass on its way from this team's carrier, if any (null: none). */
  pass: PassRecord | null = null;
  /** The ball has gone back and forth between the teams in that place: a scrum, not a man standing with the ball (see `AI.defend.scrumSwaps`). */
  scrum = false;
  /** For how many steps the ball has stayed within `AI.scrum.radius` of one place in live play (the same number for both teams; `Brains` sets it). */
  scrumSteps = 0;
  /** How many times the carrier chose each kind of action so far (for tests and balance reports). */
  readonly chosen: Record<string, number> = { pass: 0, long: 0, shoot: 0, clear: 0, dribble: 0, cross: 0 };

  constructor(team: 0 | 1, formation: FormationName, rng: Rng) {
    this.team = team;
    this.base = team * STARTERS;
    this.formation = formation;
    for (let s = 0; s < STARTERS; s++) {
      const pb = new PlayerBrain();
      pb.jitterU = rng.range(-AI.shape.jitter, AI.shape.jitter);
      pb.jitterV = rng.range(-AI.shape.jitter, AI.shape.jitter);
      this.players.push(pb);
      this.supports.push(false);
      this.marks.push(-1);
      this.alive.push(true);
    }
    this.spots = playSpots(formation, this.alive);
  }

  /**
   * Looks at who is on the pitch (the world's `active` flags) and, when that changed (a sending-off), gives the men left their places in
   * the shape for that many. Cheap when nothing changed. The match calls it the moment a squad changes; `plan` calls it too.
   */
  sync(w: World): void {
    let key = '';
    for (let s = 0; s < STARTERS; s++) {
      const on = (w.players[this.base + s] as { active: boolean }).active;
      this.alive[s] = on;
      key += on ? '1' : '0';
    }
    if (key === this.aliveKey) return;
    this.aliveKey = key;
    this.spots = playSpots(this.formation, this.alive);
  }

  /** The number of outfield men on the pitch. */
  get outfieldCount(): number {
    let n = 0;
    for (let s = 1; s < STARTERS; s++) if (this.alive[s]) n++;
    return n;
  }

  /** A new man comes on in this slot (a substitute, or the outfield man who goes in goal): the brain forgets what the old one was doing. */
  resetSlot(slot: number): void {
    const old = this.players[slot] as PlayerBrain;
    const fresh = new PlayerBrain();
    fresh.jitterU = old.jitterU;
    fresh.jitterV = old.jitterV;
    this.players[slot] = fresh;
  }

  /** The deepest and most advanced line of the block (u), and its sideways limit (v from the middle, plus the shift). */
  get backLine(): number {
    return this.b;
  }
  get frontLine(): number {
    return this.b + this.len;
  }

  /** A player can be given a role: he is an outfield player, on the pitch, and no human has him. */
  eligible(slot: number, human: HumanInputs): boolean {
    if (slot < 1 || this.alive[slot] === false) return false;
    const i = this.base + slot;
    return human[i] == null;
  }

  /** Every step: what the man on the ball has been doing, so a defender can have a reason to go in. */
  watch(m: AiMatch): void {
    const w = m.world;
    const o = w.ball.owner;
    const H = this.headings;
    const k = m.steps % H.length;
    const owner = o >= 0 ? (w.players[o] as Player) : null;
    if (!owner || owner.team === this.team) {
      if (owner) this.hadIt = true;
      if (owner) this.watched = -1;
      this.engagedAt = -1;
      this.slowAt = -1;
      H.fill(Number.NaN);
      return;
    }
    if (this.hadIt) {
      this.hadIt = false;
      this.lostAt = m.steps;
    }
    if (this.watched !== o) {
      this.watched = o;
      this.watchedAt = m.steps;
      this.engagedAt = -1;
      this.slowAt = -1;
      H.fill(Number.NaN);
    }
    const before = H[k] as number;
    H[k] = owner.heading;
    if (!Number.isNaN(before) && owner.speed > 1 && Math.abs(wrapPi(owner.heading - before)) > AI.defend.turnAngle) this.turnedAt = m.steps;
    if (owner.speed >= AI.defend.slowSpeed) this.slowAt = -1;
    else if (this.slowAt < 0) this.slowAt = m.steps;
    let near = false;
    for (const s of [this.presser, this.helper]) {
      if (s < 1) continue;
      const p = w.players[this.base + s] as Player;
      const d = Math.hypot(p.x - owner.x, p.y - owner.y);
      if (d < AI.defend.engage || (this.engagedAt >= 0 && d < AI.defend.engage + 1.5)) near = true;
    }
    if (!near) this.engagedAt = -1;
    else if (this.engagedAt < 0) this.engagedAt = m.steps;
  }

  /**
   * The carrier dawdles: slower than `AI.defend.slowSpeed` for `dawdle` seconds (`dawdleBox` near either penalty area, `boxNear` m of its
   * line). Then he is closed down and challenged, however the side presses: nobody may stand still on the ball unchallenged.
   */
  dawdling(m: AiMatch, owner: Player, extra = 0): boolean {
    if (this.slowAt < 0 || owner.keeper.holding) return false;
    const D = DEFENCE[levelOf(m, this.team)];
    const box = SIM.pitch.length / 2 - Math.abs(owner.x) < SIM.keeper.areaDepth + AI.defend.boxNear && Math.abs(owner.y) < SIM.keeper.areaHalfWidth + AI.defend.boxNear;
    return (m.steps - this.slowAt) * SIM.dt >= (box ? D.dawdleBox : D.dawdle) + extra;
  }

  /** The style the team plays with now. */
  private readStyle(m: AiMatch): void {
    const own = m.teams[this.team].style ?? NEUTRAL_STYLE;
    const D = DEFENCE[levelOf(m, this.team)];
    const diff = m.score ? (m.score[this.team] as number) - (m.score[1 - this.team] as number) : 0;
    const late = clamp(((m.matchSeconds ?? 0) / 60 - STYLE.lateFrom) / (STYLE.lateFull - STYLE.lateFrom), 0, 1);
    const push = diff < 0 ? late * STYLE.chase : diff > 0 ? -late * STYLE.protect : 0;
    const s = this.style;
    s.pressing = clamp(own.pressing + D.boost + push, 0, 1);
    s.lineHeight = clamp(own.lineHeight + D.boost * 0.5 + push, 0, 1);
    s.tempo = clamp(own.tempo + push, 0, 1);
    s.directness = clamp(own.directness + Math.max(0, push) * 0.7, 0, 1);
    s.width = own.width;
    this.engageU = s.pressing >= STYLE.engageFull ? STYLE.engageHigh + 10 : STYLE.engageLow + ((STYLE.engageHigh - STYLE.engageLow) * s.pressing) / STYLE.engageFull;
  }

  /** The team is hunting the ball it has just lost (the counter-press). */
  countering(m: AiMatch): boolean {
    const span = clamp((this.style.pressing - STYLE.counterFrom) * STYLE.counterSeconds, 0, STYLE.counterMax);
    return !this.attack && (m.steps - this.lostAt) * SIM.dt < span;
  }

  /** The shape and the roles for this moment. `possTeam` is the team in its attacking phase. */
  plan(m: AiMatch, possTeam: number, human: HumanInputs): void {
    const w = m.world;
    const ball = w.ball;
    const dir = m.attackDir[this.team] as number;
    const T = AI.shape;
    this.attack = possTeam === this.team;
    this.sync(w);
    this.readStyle(m);
    const counter = this.countering(m);

    // ---- the block: where the ball is decides where it stands
    const L = this.attack ? T.lengthIn : T.lengthOut;
    const lean = this.style;
    const H = (this.attack ? T.widthIn + STYLE.widthIn * 2 * (lean.width - 0.5) : T.widthOut + STYLE.widthOut * 2 * (lean.width - 0.5)) / 2;
    const up = (lean.lineHeight - 0.5) * 2 * STYLE.line * (this.attack ? STYLE.lineIn : 1) + (this.attack ? 0 : (lean.pressing - 0.5) * 2 * STYLE.pressUp);
    // a runner coming at the block: it drops ahead of him, following where the ball will be; one of ours running at their goal: the team
    // goes forward with him, so the men ahead stay ahead of him (Round 7)
    const run = m.ballPlay === true ? (this.attack ? this.ownRunner(m, ball.owner) : this.runner(m, ball.owner)) : null;
    const ru = run ? Math.cos(run.heading) * run.speed * dir : 0;
    const bu = ball.x * dir + (run ? (this.attack ? Math.max(0, ru) * AI.support.pushLook : Math.min(0, ru) * AI.press.lineLook) : 0);
    const bv = ball.y * dir;
    const bTarget = clamp((this.attack ? bu - T.attackBallShare * L : T.defendFollow * bu + T.defendFrontAhead - L) + up, T.backLimit, T.frontLimit - L);
    const shiftTarget = clamp(T.sideShift * bv, -T.sideShiftMax, T.sideShiftMax);
    if (!this.placed) {
      this.b = bTarget;
      this.len = L;
      this.half = H;
      this.shift = shiftTarget;
      this.placed = true;
    } else {
      const a = T.smoothing;
      // (while it hunts the ball it has just lost, the team does not fall back)
      this.b += (bTarget - this.b) * (counter && bTarget < this.b ? a * 0.15 : a);
      this.len += (L - this.len) * a;
      this.half += (H - this.half) * a;
      this.shift += (shiftTarget - this.shift) * a;
    }

    // ---- everybody's place in it
    const shape = this.spots;
    const vLimit = SIM.pitch.width / 2 - T.sideInset;
    for (let s = 0; s < STARTERS; s++) {
      const pb = this.players[s] as PlayerBrain;
      if (s === 0 && m.ballPlay === true) {
        // the step-4 goalkeeper: on the line from the middle of his goal to the ball, out by how close and how central it is
        const spot = keeperSpot(ball.x, ball.y, -(SIM.pitch.length / 2) * dir);
        pb.spotX = spot.x;
        pb.spotY = spot.y;
        continue;
      }
      if (s === 0) {
        // the goalkeeper: on the line from the middle of his goal to the ball, a short way out
        const gx = -(SIM.pitch.length / 2) * dir;
        const dx = ball.x - gx;
        const dy = ball.y;
        const d = Math.hypot(dx, dy);
        const k = d < 1e-6 ? 0 : AI.keeper.depth / d;
        pb.spotX = gx + dx * k;
        pb.spotY = dy * k;
        continue;
      }
      const slot = shape[s] as { depth: number; wide: number };
      const u = this.b + slot.depth * this.len + pb.jitterU;
      const v = clamp(slot.wide * this.half + this.shift + pb.jitterV, -vLimit, vLimit);
      pb.spotX = u * dir;
      pb.spotY = v * dir;
    }

    // ---- the roles
    const prevPresser = this.presser;
    const prevCover = this.cover;
    const prevChaser = this.chaser;
    const prevSecond = this.second;
    this.owner = ball.owner;
    this.presser = -1;
    this.cover = -1;
    this.chaser = -1;
    this.second = -1;
    this.helper = -1;
    this.personOn = false;
    this.supports.fill(false);
    this.marks.fill(-1);

    // a pass that has been received, lost or has taken too long no longer counts
    if (this.pass && (m.steps > this.pass.until || (ball.owner >= 0 && ball.owner !== this.pass.from))) this.pass = null;

    if (ball.owner < 0) {
      // a loose ball: the nearest player of each team goes for it, everybody else keeps his place; the receiver of a pass in flight goes for it first
      const to = this.pass ? this.pass.to - this.base : -1;
      if (to >= 1 && to < STARTERS && this.eligible(to, human)) this.chaser = to;
      else this.chaser = this.reader(m, prevChaser, human);
      this.planSecond(m, prevSecond, human);
      return;
    }
    const owner = w.players[ball.owner]!;
    if (owner.team === this.team) {
      // we have it: three teammates offer an option each (support.ts), a striker may run in behind
      planSupport(this, m, owner, human);
      return;
    }

    // they have it: the nearest presses, the next covers him, the others mark whoever is dangerous near their place
    // the strikers stay up as outlets while the ball is behind them: they count as further from it, so the midfield and defence close it down
    const D = DEFENCE[levelOf(m, this.team)];
    const press = clamp((this.style.pressing - 0.5) * 2, 0, 1);
    // (not while the carrier dawdles: then the nearest man goes, a striker too)
    const penalty = ball.x * dir < this.frontLine - 3 && !this.dawdling(m, owner) ? AI.press.strikerPenalty * (1 - STYLE.strikersPress * press) : 0;
    let near = Infinity;
    for (let s = 1; s < STARTERS; s++) {
      if (!this.eligible(s, human)) continue;
      const p = w.players[this.base + s] as Player;
      near = Math.min(near, Math.hypot(p.x - owner.x, p.y - owner.y));
    }
    this.personOn = m.ballPlay === true && personPresses(m, this, owner, human, near);
    // a runner: the man best placed to meet him where he is going presses, a man he has gone past counts as further off (Round 7)
    const meet = run && !this.attack ? this.meetPoint(m, run) : null;
    if (this.personOn) {
      // a person's man is on him: his teammates cover him, and leave the ball to him
      this.cover = this.nearest(w, owner.x, owner.y, -1, prevCover, human, penalty, -1, meet);
    } else {
      this.presser = this.nearest(w, owner.x, owner.y, -1, prevPresser, human, penalty, -1, meet);
      this.cover = this.nearest(w, owner.x, owner.y, this.presser, prevCover, human, penalty, -1, meet);
    }
    // a second man goes in: a person's Call help, the hunt after losing the ball, or a carrier the first has been on for long enough
    const held = this.engagedAt >= 0 ? (m.steps - this.engagedAt) * SIM.dt : 0;
    const wait = D.double * (owner.x * dir > 15 ? 1 - STYLE.pairEarly * press : 1);
    const pair = m.ballPlay === true && !this.personOn && ball.protect <= 0.5 && !owner.keeper.holding && owner.x * dir <= this.engageU && (counter || held >= wait);
    if ((this.helpUntil > m.steps || pair) && this.cover >= 0) {
      // (a runner met by a goal-side man: the second man is the one still alongside him, gone past or level, if there is one; the cover stays)
      const by = meet && this.presser >= 0 && this.goalSide(w.players[this.base + this.presser] as Player, meet) ? this.alongside(w, owner, this.presser, human, meet) : -1;
      this.helper = by >= 0 && by !== this.cover ? by : this.cover;
      if (this.helper === this.cover) this.cover = this.nearest(w, owner.x, owner.y, this.presser, -1, human, penalty, this.helper, meet);
    }
    // the states follow the roles at once: the man who has just lost the press or the cover is no longer in it, and the man who takes it
    // is in it, not up to a decision tick later (a tenth of a second in which two men were seen covering and nobody pressing)
    for (let s = 1; s < STARTERS; s++) {
      const pb = this.players[s] as PlayerBrain;
      if (s === this.presser || s === this.helper) pb.state = 'press';
      else if (s === this.cover) pb.state = 'cover';
      else if (pb.state === 'press' || pb.state === 'cover') pb.state = 'hold';
    }
    const oppBase = (1 - this.team) * STARTERS;
    for (let s = 1; s < STARTERS; s++) {
      if (s === this.presser || s === this.cover || s === this.helper || !this.eligible(s, human)) continue;
      const pb = this.players[s] as PlayerBrain;
      let best = -1;
      let bestD: number = AI.mark.reach;
      for (let o = 1; o < STARTERS; o++) {
        const oi = oppBase + o;
        if (oi === ball.owner || this.marks.includes(oi)) continue;
        const op = w.players[oi] as (typeof w.players)[number];
        if (!op.active) continue;
        const d = Math.hypot(op.x - pb.spotX, op.y - pb.spotY);
        if (d < bestD) {
          bestD = d;
          best = oi;
        }
      }
      this.marks[s] = best;
    }
  }

  /**
   * Who goes for a loose ball. The nearest man to it, until the team has had the time to read where it is going (`DefenceValues.read`
   * after the kick); then the man who gets to it first.
   */
  private reader(m: AiMatch, previous: number, human: HumanInputs): number {
    const w = m.world;
    const ball = w.ball;
    const D = DEFENCE[levelOf(m, this.team)];
    const since = (w.steps - w.lastKick.step) * SIM.dt;
    const theirs = ball.lastTouch >= 0 && (w.players[ball.lastTouch] as Player).team !== this.team;
    // a ball in the air (Round 8): the side that played it knows at once where it comes down, the other side once it has read it (the
    // difficulty's `read`); both send the man who gets there first, by where it can be met (his head or his chest), not the nearest now
    const air = m.ballPlay === true && ballUp(m) && Math.hypot(ball.vx, ball.vy) >= 3;
    if (m.ballPlay !== true || (air ? theirs && since < D.read : !theirs || since < D.read || Math.hypot(ball.vx, ball.vy) < 3)) return this.nearest(w, ball.x, ball.y, -1, previous, human);
    let best = -1;
    let bestT = Infinity;
    let prevT = Infinity;
    for (let s = 1; s < STARTERS; s++) {
      if (!this.eligible(s, human)) continue;
      const p = w.players[this.base + s] as Player;
      if (p.slide.active || p.knocked > 0) continue;
      // (the man who has just played it is not the one to chase it)
      if (air && this.base + s === w.lastKick.player && since < AIR_KICKER_REST) continue;
      const at = air ? meetPoint(m, p) : interceptPoint(m, p);
      const t = at.ok ? at.t : 5 + Math.hypot(p.x - at.x, p.y - at.y) / 8;
      if (s === previous) prevT = t;
      if (t < bestT) {
        bestT = t;
        best = s;
      }
    }
    return previous >= 0 && prevT <= bestT + 0.15 ? previous : best;
  }

  /**
   * A ball in the air (Round 8): the second ball. The side that played it sends its best-placed man (not the chaser, not the kicker) to
   * where a header or a knock-down will drop, `AI.air.secondBack` m short of where the ball comes down along its way. (The other side keeps
   * its shape: a man of theirs sent goal side of that place stood in the lane of the knock-down, and a person's long ball to a marked
   * forward was kept 30 % of the time instead of 75 %.)
   */
  private planSecond(m: AiMatch, previous: number, human: HumanInputs): void {
    const w = m.world;
    const ball = w.ball;
    if (m.ballPlay !== true || this.chaser < 0 || !ballUp(m) || ball.lastTouch < 0 || Math.hypot(ball.vx, ball.vy) < 6) return;
    if ((w.players[ball.lastTouch] as Player).team !== this.team) return;
    const spot = secondSpot(m);
    if (!spot) return;
    const x = spot.x;
    const y = spot.y;
    let best = -1;
    let bestD = Infinity;
    let prevD = Infinity;
    for (let s = 1; s < STARTERS; s++) {
      if (s === this.chaser || !this.eligible(s, human) || this.base + s === w.lastKick.player) continue;
      const p = w.players[this.base + s] as Player;
      if (p.slide.active || p.knocked > 0) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (s === previous) prevD = d;
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    if (best < 0 || bestD > AI.air.secondReach) return;
    this.second = previous >= 0 && prevD <= bestD + AI.press.switchMargin && prevD <= AI.air.secondReach ? previous : best;
    this.secondX = x;
    this.secondY = y;
  }

  /** The other team's carrier is a runner: at speed, heading for the goal this team defends (Round 7). Null when not. */
  runner(m: AiMatch, owner: number): Player | null {
    if (owner < 0) return null;
    const p = m.world.players[owner] as Player;
    if (p.team === this.team || p.keeper.holding || p.speed < AI.press.runnerSpeed) return null;
    const goalX = -(SIM.pitch.length / 2) * (m.attackDir[this.team] as number);
    return Math.abs(wrapPi(Math.atan2(-p.y, goalX - p.x) - p.heading)) < AI.press.runnerAngle ? p : null;
  }

  /** This team's carrier is running at the other goal at speed (the same measure as `runner`). Null when not. */
  private ownRunner(m: AiMatch, owner: number): Player | null {
    if (owner < 0) return null;
    const p = m.world.players[owner] as Player;
    if (p.team !== this.team || p.keeper.holding || p.speed < AI.press.runnerSpeed) return null;
    const goalX = (SIM.pitch.length / 2) * (m.attackDir[this.team] as number);
    return Math.abs(wrapPi(Math.atan2(-p.y, goalX - p.x) - p.heading)) < AI.press.runnerAngle ? p : null;
  }

  /** Where a runner is met: where he will be a moment on (`runnerLead` s at most), and the way to this team's goal from him (unit). */
  private meetPoint(m: AiMatch, o: Player): { x: number; y: number; ox: number; oy: number; gx: number; gy: number } {
    const goalX = -(SIM.pitch.length / 2) * (m.attackDir[this.team] as number);
    const gl = Math.hypot(goalX - o.x, o.y) || 1;
    return { x: o.x, y: o.y, ox: Math.cos(o.heading) * o.speed, oy: Math.sin(o.heading) * o.speed, gx: (goalX - o.x) / gl, gy: -o.y / gl };
  }

  /** He is at least `goalSideNeed` m on the goal side of a runner (he can meet him; a man level with him or gone past cannot). */
  private goalSide(p: Player, meet: { x: number; y: number; gx: number; gy: number }): boolean {
    return (p.x - meet.x) * meet.gx + (p.y - meet.y) * meet.gy >= AI.press.goalSideNeed;
  }

  /** The eligible man (not `except`) nearest a runner within `alongside` m of him who is not goal side of him, or -1. */
  private alongside(w: World, owner: Player, except: number, human: HumanInputs, meet: { x: number; y: number; gx: number; gy: number }): number {
    let best = -1;
    let bestD: number = AI.press.alongside;
    for (let s = 1; s < STARTERS; s++) {
      if (s === except || !this.eligible(s, human)) continue;
      const p = w.players[this.base + s] as Player;
      if (p.slide.active || p.knocked > 0 || this.goalSide(p, meet)) continue;
      const d = Math.hypot(p.x - owner.x, p.y - owner.y);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  }

  /**
   * The eligible slot (not `except`) nearest the point, by where the players really are. The slot that held the job last
   * time keeps it unless another is `switchMargin` metres nearer, so the job does not flick between two players. With `meet` (a runner):
   * nearest to where he will be when this man gets there, a man on the wrong side of him counting as further off.
   */
  private nearest(w: World, x: number, y: number, except: number, previous: number, human: HumanInputs, strikerPenalty = 0, except2 = -1, meet: { x: number; y: number; ox: number; oy: number; gx: number; gy: number } | null = null): number {
    let best = -1;
    let bestD = Infinity;
    let prevD = Infinity;
    const P = AI.press;
    for (let s = 1; s < STARTERS; s++) {
      if (s === except || s === except2 || !this.eligible(s, human)) continue;
      const p = w.players[this.base + s]!;
      let d: number;
      if (meet) {
        const t = Math.min(P.runnerLead, Math.hypot(p.x - meet.x, p.y - meet.y) / 8);
        const behind = -((p.x - meet.x) * meet.gx + (p.y - meet.y) * meet.gy);
        const beaten = this.goalSide(p, meet) ? 0 : Math.min(P.beatenMax, P.beatenBase + (behind + P.goalSideNeed) * P.beatenCost);
        d = Math.hypot(p.x - meet.x - meet.ox * t, p.y - meet.y - meet.oy * t) + beaten;
      } else d = Math.hypot(p.x - x, p.y - y);
      d += s >= STARTERS - 2 ? strikerPenalty : 0;
      if (s === previous) prevD = d;
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    if (previous >= 0 && best !== previous && prevD <= bestD + AI.press.switchMargin) return previous;
    return best;
  }
}
