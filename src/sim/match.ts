/**
 * A match: 22 players on a World, two teams, a clock, a score, kick-offs, halves and a stand-in restart. The World moves
 * the players and the ball; everything about the match (who scored, when the half ends, who kicks off) lives here.
 * Pure and deterministic: no three.js, no browser APIs, no wall clock. Randomness comes only from the match's own seeded
 * generator, so the same seed and the same inputs give the same match, step for step.
 *
 * Player index = team * 11 + slot, slot being the place in the formation (0 = goalkeeper). Team 0 is the home side and
 * attacks towards +x in the first half; the sides change ends at half-time.
 *
 * The clock: 90 match minutes over two halves of `halfMinutes` real minutes (default 5, so the clock runs 9 times
 * faster than real time). It counts every step, goal pauses and restarts included, as a stadium clock does.
 */
import { FORMATION_SLOTS, STARTERS, type Team } from '../data/team';
import { SIM } from './config';
import { AI, Brains, type Difficulty } from './ai';
import { AimState, aimSigma, planAimedShot, type AimedShot } from './aim';
import { keeperGuess, planTakerShot, FREEKICK, type TakerShot } from './ai/freekick';
import { aimFrom } from './ai/kickmath';
import { startPassTo } from './ai/ball';
import { chooseTaker, planSetPiece, walkInput } from './ai/setpiece';
import { setMove } from './ai/steer';
import { FORMATIONS } from './formations';
import { HumanControl, type HumanSeat, type PassPreview } from './human';
import { Rng } from './rng';
import { AdvantagePlay, cardAfterAdvantage, contextFor, judge, offersAdvantage, type Card, type CardReason, type Decision, type FoulContext, type Offence } from './rules/referee';
import { FK, nearGoal, penaltyMark, restartForFoul, wallGapShort } from './rules/freekick';
import { OffsideWatch, offsideLine, type OffsideCall } from './rules/offside';
import { KICKOFF, RESTART, cornerFor, goalKickFor, inPenaltyArea, restartForBallOut, shortBy, type RestartKind, type SetPiece } from './rules/restarts';
import { Squads } from './rules/squads';
import { ADDED } from './rules/stoppage';
import { Knockout } from './rules/knockout';
import { NO_INPUT, World, type ChallengeEvent, type Player, type PlayerSpec, type SimInput } from './world';

export const PLAYERS_PER_TEAM = STARTERS;
export const HALF_MINUTES_OPTIONS = [3, 5, 8] as const;
export type HalfMinutes = (typeof HALF_MINUTES_OPTIONS)[number];

/** A match is 90 minutes: 45 per half, however long the half takes in real time. */
const MATCH_MINUTES_PER_HALF = 45;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
/** How far from the touchline or the goal line the stand-in restart puts the ball, and how close a player may stand to it. */
const RESTART_INSET = 0.5;
const RESTART_CLEARANCE = 1.5;
/** How long play stays stopped at a foul before the stand-in restart (s): long enough for the tackler's second on the ground to run out, short of the PRD's 3 s cut. */
const FOUL_PAUSE_SECONDS = 1.5;
/** The most referee events kept (a match has a handful). */
const MAX_REF_EVENTS = 500;
/** The most restarts kept in `setPieceLog` (a match has about fifty). */
const MAX_SET_PIECES = 500;

export interface MatchOptions {
  /** Seeds the match's random numbers. Default 1. */
  seed?: number;
  /** Real minutes per half: 3, 5 (default) or 8. */
  halfMinutes?: HalfMinutes;
  /** Which team kicks off the first half. Left out, the seeded generator tosses for it. */
  kickoffTeam?: 0 | 1;
  /**
   * Computer players for every player that is given no input in `step` (default true: the full game; `false` makes players
   * without an input stand still, as in the step-1 tests). They act only through a SimInput, like a human.
   */
  brains?: boolean;
  /** How well the computer players play: 'easy', 'normal' (default), 'hard' or 'legend'. It changes their judgement and reactions, never their speed or stamina. */
  difficulty?: Difficulty;
  /**
   * Step 3's ball play for the computer players: passing, dribbling into space, shooting, clearing, tackling and
   * receiving, and (with brains) the two real goalkeepers of step 4. Default true: the full game. `false` gives the
   * step-2 stand-in dribble, nobody tackles and a stand-in keeper (the step-2 tests hold a carrier for minutes and hand
   * the ball over by script, which real play would not allow).
   */
  ballPlay?: boolean;
  /**
   * The people who play (step 6): one or two, each on a team. Each controls one outfield player of his team at a time
   * (`controlled`), and every other player is run by the brains. Their inputs go to `step`'s second argument. Left out: nobody.
   */
  humans?: readonly HumanSeat[];
  /**
   * What happens when the ball goes out of play: 'laws' (Milestone 4, step 2: a throw-in, goal kick or corner, taken by a player who
   * walks to the spot while the others take their places) or 'standIn' (the ball goes back at once, a player placed beside it:
   * Milestone 3's stand-in). Left out: 'laws' for the full game (computer players with ball play), 'standIn' for a match without them (nobody
   * could take the restart).
   */
  restarts?: 'laws' | 'standIn';
  /**
   * Offside (Milestone 4, step 4; src/sim/rules/offside.ts): a teammate in an offside position when the ball is played who then becomes
   * involved gives the other team an indirect free kick where he became involved (with 'standIn' restarts, the stand-in instead). Left out: on for the full game
   * (`restarts: 'laws'`), off otherwise, so the older scripted tests, which move players about by hand, are not disturbed.
   */
  offside?: boolean;
  /**
   * Added (injury) time (Milestone 4, step 5): a half runs on for the minutes the stoppages cost (goals, fouls, cards, substitutions, slow
   * restarts) and ends after them. Left out: off, so every match built without it ends at exactly 45:00 and 90:00 (the older tests count steps),
   * except that, with the laws' restarts, a half always runs on until a penalty given in it is completed (Law 7, `penaltyToComplete`).
   * The host page and the balance tool turn it on; the clock then stops at 45:00 and 90:00 while the added time runs, and `addedMinutes` (the
   * "+N" of the display) says how long.
   */
  addedTime?: boolean;
  /**
   * The computer changes the players of a team nobody plays (Milestone 4, step 6): tired men from about the 55th minute, a forward for a
   * defender when it is losing late. Left out: off (a match built without it changes nobody, as before). The host page and the balance tool turn it
   * on. A person's own changes (`requestSubstitution`) always work.
   */
  computerSubs?: boolean;
  /**
   * A knockout match (Cup mode; src/sim/rules/knockout.ts): level at full time, two halves of extra time, then kicks from the penalty mark.
   * Left out: off, and nothing of it is made (an ordinary match ends at full time whatever the score).
   */
  knockout?: boolean;
}

/**
 * 'play': the ball is live. 'goal': the ball is in the net and the goal is shown, until the restart. 'foul': the referee has
 * stopped play for a foul (Milestone 4, step 1) and the restart comes in about a second and a half. 'setPiece': a throw-in, goal kick,
 * corner or dropped ball is being set up (Milestone 4, step 2): the taker walks to the ball and the others take their places; the clock
 * runs. 'stoppage': play is stopped while a man sent off or a man replaced walks off the pitch (steps 5 and 6) and the restart that
 * was coming waits for him, or (Round 7) the players walk back to their places for the kick-off after a goal (`kickoffSetup`); the clock
 * runs. 'fullTime': over; `step` does nothing.
 */
export type MatchState = 'play' | 'goal' | 'foul' | 'setPiece' | 'stoppage' | 'fullTime';

/** One foul the referee called (Milestone 4, step 1): when, who, what grade, which card (after advantage), and what advantage came of it. */
export interface RefereeEvent {
  step: number;
  half: 1 | 2;
  /** The clock as the screen shows it when it happened. */
  clock: { minute: number; second: number };
  kind: 'slide' | 'stand' | 'air' | 'offside';
  /** The man who committed the offence: the tackler of a foul, the offside man of an offside (then `victim` is -1). */
  tackler: number;
  victim: number;
  foulingTeam: 0 | 1;
  fouledTeam: 0 | 1;
  /** Where it happened (the man's place), where the restart goes. */
  x: number;
  y: number;
  offence: Offence;
  /** The referee's severity score of the challenge (see `severity` in rules/referee.ts). */
  severity: number;
  /** The card shown: 'none' while advantage is still being played. A second yellow shows as a red with `secondYellow`. */
  card: Card;
  cardReason: CardReason;
  secondYellow: boolean;
  dogso: boolean;
  promising: boolean;
  inArea: boolean;
  /** 'none': play stopped at once. 'played': advantage is being played. 'kept': it ensued. 'calledBack': it did not and play came back to the foul. */
  advantage: 'none' | 'played' | 'kept' | 'calledBack';
  /** What the foul gave: a free kick or a penalty (Milestone 4, step 3) in a match with the laws' restarts, else the stand-in (the ball to the fouled team at the spot). */
  restart: 'standIn' | 'freeKick' | 'penalty';
  /** For an offside (`kind: 'offside'`): the call (who played the ball, how he became involved). The fouls' fields above are blank for it: `fouledTeam` is the team that gets the indirect free kick. */
  offside?: OffsideCall;
}

/** What happened on the last step. */
export interface MatchEvents {
  /** The team that scored on this step, or -1. */
  goal: -1 | 0 | 1;
  /** The first half ended on this step: the sides changed ends and the other team kicked off. */
  halfTime: boolean;
  fullTime: boolean;
  /** A restart was set up on this step: the kick-off after a goal or at the start of a half, a throw-in, goal kick, corner or dropped ball (Milestone 4, step 2), or the stand-in restart after a foul (or after the ball went out, in a match with 'standIn' restarts). */
  restart: 'kickoff' | 'outOfPlay' | 'foul' | RestartKind | null;
  /** A throw-in, goal kick or corner was taken on this step (the taker played the ball), or a dropped ball was let go: its kind. */
  taken: RestartKind | null;
  /** Play was stopped for a foul on this step (or an advantage was called back). */
  foul: boolean;
}

export class Match {
  readonly world: World;
  readonly teams: readonly [Team, Team];
  readonly rng: Rng;
  /** Seeds the two keepers' own generators at each kick-off; made from the match's seed, so the match's own sequence is not touched. */
  private readonly keeperSeeds: Rng;
  readonly halfMinutes: HalfMinutes;
  /** Steps in one half: halfMinutes * 60 seconds * 60 steps. */
  readonly halfSteps: number;
  readonly score: [number, number] = [0, 0];
  /** The computer players, when the match was built with `brains: true`. */
  readonly brains: Brains | null = null;
  /** How well the computer players play. */
  readonly difficulty: Difficulty;
  /**
   * The level each team's computer players play at. The chosen difficulty is the OPPONENT's: a person's own teammates always play at Normal,
   * or Legend would give him ten better teammates too (measured: a scripted person won 40 % on Easy and 85 % on Legend). With a person on
   * each side, or none, both teams play at the chosen level.
   */
  readonly levels: readonly [Difficulty, Difficulty];
  /** Step 3's ball play is on (see `MatchOptions.ballPlay`). */
  readonly ballPlay: boolean;
  /** The two goalkeepers have hands, dives and a hold (step 4): on when the match is built with `brains` and `ballPlay`. */
  readonly keepers: boolean;
  /** The humans' control (step 6): who each controls, the switching rules and the pass assist. Null when nobody plays. */
  readonly control: HumanControl | null;
  readonly lastEvents: MatchEvents = { goal: -1, halfTime: false, fullTime: false, restart: null, taken: null, foul: false };
  /** Every foul the referee called, in order (Milestone 4, step 1), and the offsides (`kind: 'offside'`, step 4) among them. */
  readonly refEvents: RefereeEvent[] = [];
  /** How many of `refEvents` are fouls and how many offsides (the list is capped, these are not). */
  foulCount = 0;
  offsideCount = 0;
  /** Offside is judged (see `MatchOptions.offside`), and the watch that does it. */
  readonly offsideOn: boolean;
  readonly offsideWatch: OffsideWatch;
  /** Challenges that made contact and were judged fair (a ball-first slide, a standing tackle). */
  cleanChallenges = 0;
  /** How often a goalkeeper put the ball down at his feet to play it along the ground (Round 7: never a throw by hand). */
  keeperPutDowns = 0;
  /** What happens when the ball goes out: 'laws' (the real restarts) or 'standIn' (see `MatchOptions.restarts`). */
  readonly restarts: 'laws' | 'standIn';
  /** The restart being set up (a throw-in, goal kick, corner or dropped ball), or null in open play; read-only outside the match. */
  setPiece: SetPiece | null = null;
  /** The kick-off being set up and taken (Round 7), or null; its own, not `setPiece` (see `beginKickoff`). */
  private kickoffSp: SetPiece | null = null;
  /** The kick-off being set up, until the taker has played the ball (read-only; null otherwise). For the tests and the drawing. */
  get kickoffSetup(): Readonly<SetPiece> | null {
    return this.kickoffSp;
  }
  /** Every restart set up so far, in order (the targets are dropped once it is over). Capped. */
  readonly setPieceLog: SetPiece[] = [];
  /** The cards each player has (index = team * 11 + slot): yellows, and whether a red was shown (a second yellow is a red). Recorded only: sending off is step 5. */
  readonly yellowCards: number[] = new Array<number>(2 * PLAYERS_PER_TEAM).fill(0);
  readonly redCards: boolean[] = new Array<boolean>(2 * PLAYERS_PER_TEAM).fill(false);

  /** The two squads: who is on the pitch, the men sent off, the substitutions and the added time (Milestone 4, steps 5 and 6). */
  readonly squads: Squads;
  /** Added time and the computer's substitutions are on (see `MatchOptions`). */
  readonly addedTime: boolean;
  readonly computerSubs: boolean;
  /** Extra time and the shoot-out (see `MatchOptions.knockout`), or null in an ordinary match. */
  readonly knockout: Knockout | null;

  /** 1 or 2. */
  half: 1 | 2 = 1;
  /** Steps played in this half. */
  stepInHalf = 0;
  /** Steps played in the whole match. */
  steps = 0;
  state: MatchState = 'play';
  /** The direction each team attacks along x: +1 towards the right-hand goal. Swapped at half-time. */
  readonly attackDir: [number, number] = [1, -1];
  /** The team that took (or will take) the latest kick-off. */
  kickoffTeam: 0 | 1;
  readonly firstKickoffTeam: 0 | 1;

  private restartIn = 0;
  /** What happens when the men walking off have gone (the restart that was waiting), while the state is 'stoppage'. */
  private afterStoppage: (() => void) | null = null;
  private skipDefer = false;
  private readonly stopPlan: Array<SimInput | null | undefined> = [];
  private concedingTeam: 0 | 1 = 0;
  /** Advantage being played, if any: the clock of it, the foul it belongs to, and what the referee judged. */
  private advantage: { play: AdvantagePlay; event: RefereeEvent; decision: Decision; fouledTeam: 0 | 1; shot: boolean } | null = null;
  /** The restart after a foul: who gets the ball and where. */
  private foulRestart: { team: 0 | 1; x: number; y: number; inArea: boolean; event: RefereeEvent } | null = null;
  /** True while the ball is outside the lines; where it went out and which team touched it last then. */
  private wasOut = false;
  private outX = 0;
  private outY = 0;
  private outTouchTeam: 0 | 1 = 0;
  /** After a throw-in, goal kick or corner has been taken: the taker's rule about goals (no goal directly from a throw-in; none into his own goal) holds until another player touches the ball. */
  private direct: { kind: RestartKind; taker: number; team: 0 | 1; indirect?: boolean } | null = null;
  /** Steps each keeper has held the ball in his hands in open play (the 8-second rule). */
  private readonly keeperHold: [number, number] = [0, 0];
  /** The inputs the set-up gives (scratch): the director's own, and the list handed to the brains and the world. */
  private readonly dirIn: SimInput[] = [];
  private readonly plan: Array<SimInput | null> = [];
  /** The set-piece random numbers (Milestone 4, step 3): the free kick and penalty takers' choices and errors and the penalty keeper's guess. Its own generator, made from the seed, so the match's own sequence is not touched. */
  private readonly setPieceRng: Rng;
  /** The aim mark of the penalty or free kick being taken by a person or a computer who shoots, or null (read-only outside the match: `snapshot().aim`). */
  aim: AimState | null = null;
  /** What the computer taker of a penalty or a free kick has planned (null until he is ready) and how far through his hold he is. */
  private kickPlan: { decided: boolean; shot: TakerShot | null; holdLeft: number; released: boolean } = { decided: false, shot: null, holdLeft: 0, released: false };
  /** The input a computer taker's script gives (scratch). */
  private readonly scriptIn: SimInput = { ...NO_INPUT };
  /** The last shot an aim made (for the tests and the drawing): the direction, loft, curl and the aim error that was added. */
  lastAimShot: (AimedShot & { step: number; taker: number; power: number }) | null = null;
  /** The penalty's keeper is watched until the shot is over: who he is, his human (or -1), whether the kick has begun, whether he has dived, and the step the watch ends. */
  private keeperWatch: { keeper: number; human: number; kickSeen: boolean; dived: boolean; until: number; prevAimX: number } | null = null;

  constructor(home: Team, away: Team, opts: MatchOptions = {}) {
    const halfMinutes = opts.halfMinutes ?? 5;
    if (!HALF_MINUTES_OPTIONS.includes(halfMinutes)) throw new Error(`halfMinutes must be one of ${HALF_MINUTES_OPTIONS.join(', ')}, got ${String(halfMinutes)}`);
    this.halfMinutes = halfMinutes;
    this.difficulty = opts.difficulty ?? 'normal';
    const seats = opts.humans ?? [];
    const mates = (team: number): Difficulty => (seats.some((s) => s.team === team) && !seats.some((s) => s.team !== team) ? 'normal' : this.difficulty);
    this.levels = [mates(0), mates(1)];
    const brains = opts.brains ?? true;
    this.ballPlay = opts.ballPlay ?? true;
    this.keepers = brains && this.ballPlay;
    this.restarts = opts.restarts ?? (brains && this.ballPlay ? 'laws' : 'standIn');
    this.offsideOn = opts.offside ?? this.restarts === 'laws';
    this.offsideWatch = new OffsideWatch(2 * PLAYERS_PER_TEAM);
    // Added time and the computer's changes default to off: the older tests build matches without them and count exact steps to 45:00
    // and 90:00 (and a change would move a body they script). The full game turns both on: the host page (src/host/main.ts) and the
    // balance tool (tools/balance.mjs) pass `addedTime: true, computerSubs: true`. The laws' restarts and offside need no option: they are
    // on by default whenever the computer players play (brains and ball play), as on the host page.
    this.addedTime = opts.addedTime ?? false;
    this.computerSubs = opts.computerSubs ?? false;
    for (let i = 0; i < 2 * PLAYERS_PER_TEAM; i++) {
      this.dirIn.push({ ...NO_INPUT });
      this.plan.push(null);
      this.stopPlan.push(null);
    }
    this.halfSteps = Math.round((halfMinutes * 60) / SIM.dt);
    this.teams = [home, away];
    this.rng = new Rng(opts.seed ?? 1);
    this.control = opts.humans && opts.humans.length > 0 ? new HumanControl(opts.humans, opts.seed ?? 1) : null;
    this.keeperSeeds = new Rng(((opts.seed ?? 1) ^ 0x5bd1e995) >>> 0);
    this.setPieceRng = new Rng((((opts.seed ?? 1) ^ 0x3c6ef372) >>> 0) || 1);
    const toss = this.rng.int(2) as 0 | 1;
    this.firstKickoffTeam = opts.kickoffTeam ?? toss;
    this.kickoffTeam = this.firstKickoffTeam;

    const specs: PlayerSpec[] = [];
    for (let team = 0; team < 2; team++) for (let slot = 0; slot < PLAYERS_PER_TEAM; slot++) specs.push({ team, x: 0, y: 0, heading: 0 });
    this.world = new World(specs);
    this.world.autoRestart = false;
    this.world.collision = true;
    this.teams.forEach((t, team) => {
      t.players.slice(0, PLAYERS_PER_TEAM).forEach((tp, slot) => {
        const index = team * PLAYERS_PER_TEAM + slot;
        const p = this.world.players[index]!;
        p.height = tp.height;
        p.strongFoot = tp.strongFoot;
        p.ratings = tp.ratings;
        this.world.setActive(index, true);
      });
    });
    this.squads = new Squads(this, opts.seed ?? 1);
    this.knockout = opts.knockout ? new Knockout(this.halfSteps, opts.seed ?? 1) : null;
    this.setUpKickoff(this.kickoffTeam);
    if (brains) this.brains = new Brains(this, this.rng);
  }

  /** The team (0 or 1) of a player index. */
  teamOf(index: number): 0 | 1 {
    return index < PLAYERS_PER_TEAM ? 0 : 1;
  }

  /** True once the second half has ended. */
  get finished(): boolean {
    return this.state === 'fullTime';
  }

  /** Match seconds played: 0 to 5400, running 45 match minutes per half whatever the half's real length. */
  get matchSeconds(): number {
    // (the clock stops at the end of regular time while the added time runs: 45:00 or 90:00)
    const inHalf = Math.min(MATCH_MINUTES_PER_HALF * 60, Math.floor((this.stepInHalf * MATCH_MINUTES_PER_HALF * 60) / this.halfSteps));
    // extra time (knockout): 90:00 to 105:00, then 105:00 to 120:00, where the clock stops for the shoot-out
    const ko = this.knockout?.period ?? 0;
    if (ko > 0) return 2 * MATCH_MINUTES_PER_HALF * 60 + Math.min((ko - 1) * 15 * 60 + inHalf, ko * 15 * 60);
    return (this.half === 2 ? MATCH_MINUTES_PER_HALF * 60 : 0) + inHalf;
  }

  /** The clock as the screen shows it: minute 0 to 90 and second 0 to 59. Full time reads 90:00. */
  get clock(): { minute: number; second: number } {
    const s = this.matchSeconds;
    return { minute: Math.floor(s / 60), second: s % 60 };
  }

  /** How many times faster than real time the match clock runs: 9 at 5-minute halves. */
  get clockSpeed(): number {
    return MATCH_MINUTES_PER_HALF / this.halfMinutes;
  }

  /**
   * Who a Pass, a Through and a Long from human `h`'s controlled player would go to if he let go now (player indices, -1 for nobody).
   * Every step while his team has the ball and his player holds it; -1 otherwise. It is the assist's own choice, with a steadiness
   * rule (see `HumanControl.updatePreview`), and the release uses it, so the player named is the one who gets the ball.
   */
  passPreview(h: number): PassPreview {
    return this.control ? this.control.previewOf(h) : { pass: -1, through: -1, long: -1 };
  }

  /** The player index human `h` controls now (step 6), or -1 when the match has no such human. For the drawing and the tests. */
  controlled(h: number): number {
    return this.control ? (this.control.ctrl[h] ?? -1) : -1;
  }

  /**
   * One fixed step. `inputs[i]` is player i's controller, a script's; a player with none is played by the computer brains
   * when the match has them, and stands still otherwise. `humanInputs[h]` is human h's controller (a match built with
   * `humans`): it drives the player he controls, whatever `inputs` says for that player. Does nothing after full time.
   */
  step(inputs: ReadonlyArray<SimInput | null | undefined> = [], humanInputs: ReadonlyArray<SimInput | null | undefined> = []): void {
    const ev = this.lastEvents;
    ev.goal = -1;
    ev.halfTime = false;
    ev.fullTime = false;
    ev.restart = null;
    ev.taken = null;
    ev.foul = false;
    if (this.state === 'fullTime') return;
    this.squads.tick();

    // the kick-off (Round 7): until the taker has played the ball the match directs everybody (`stepKickoff`); after a goal the walk back is
    // a stoppage, the whistle turns it to play. A scene set up by hand (a test or a tool: an input given for a player, the ball put somewhere
    // else or taken by another man) ends it: play goes on from there
    if (this.kickoffSp && (this.state === 'play' || this.state === 'stoppage')) {
      if (this.kickoffInterrupted(inputs)) this.endKickoff('abandoned');
      else {
        this.stepKickoff(humanInputs);
        this.tickClock();
        return;
      }
    }

    if (this.state === 'stoppage') {
      this.stepStoppage();
      this.tickClock();
      return;
    }

    if (this.state === 'setPiece') {
      this.stepSetPiece(inputs, humanInputs);
      this.tickClock();
      return;
    }

    if (this.state === 'foul') {
      // play is stopped: everybody runs out his momentum (a slide ends, a fall ends), the ball stays where it is
      this.world.step([]);
      this.steps++;
      this.restartIn--;
      if (this.restartIn <= 0) this.restartAfterFoul();
      this.tickClock();
      return;
    }

    const given = this.control ? this.control.apply(this, inputs, humanInputs) : inputs;
    if (this.keeperWatch) this.watchKeeper(given, humanInputs);
    const shootout = this.knockout?.inShootout ? this.knockout.shootout : null;
    const moves = shootout ? shootout.inputs(given) : given;
    const final = this.brains ? this.brains.step(this, moves) : moves;
    this.keeperPutDown(final);
    this.world.step(final);
    this.steps++;
    // the shoot-out (knockout): only the kick is judged, no fouls, no restarts, no clock
    if (shootout) {
      if (shootout.afterStep(this)) this.finishMatch();
      return;
    }

    if (this.state === 'play') {
      if (this.direct && this.world.ball.lastContact >= 0 && this.world.ball.lastContact !== this.direct.taker) this.direct = null;
      // offside is judged before a goal counts: a flagged man's touch that goes in on this very step is no goal
      const offside = this.offsideOn ? this.offsideWatch.observe(this.world, this.attackDir) : null;
      if (this.world.lastEvents.goal > 0) {
        if (offside) {
          this.world.undoGoal();
          this.callOffside(offside);
        } else if (!this.disallowDirectGoal()) this.scored();
      } else {
        this.judgeChallenges();
        if (this.state === 'play') this.tickAdvantage();
        if (offside && this.state === 'play') this.callOffside(offside);
        if (this.state === 'play') this.watchBall();
        if (this.state === 'play') this.watchKeeperHold();
        if (this.state === 'play') this.tickWatch();
      }
    } else if (this.state === 'goal') {
      this.restartIn--;
      // (Round 7: the players walk back to their places for the kick-off, nobody is put there)
      if (this.restartIn <= 0 && !this.deferForDepartures(() => this.setUpKickoff(this.concedingTeam, true))) this.setUpKickoff(this.concedingTeam, true);
    }
    this.tickClock();
  }

  // ------------------------------------------------------------------ the stoppage: men leaving the pitch (Milestone 4, steps 5 and 6)

  /**
   * Called where a restart is about to be set up (a throw-in, a free kick, the kick-off after a goal): if a man sent off or a man to be
   * replaced has to leave first, play stays stopped (state 'stoppage') while he walks off, and `next` is run when he is gone. Returns true
   * when it waits (the caller must do nothing more), false when nothing was in the way (the caller goes on).
   */
  private deferForDepartures(next: () => void): boolean {
    if (this.skipDefer || this.state === 'fullTime' || this.knockout?.inShootout) return false;
    if (!this.squads.begin(false)) return false;
    this.afterStoppage = next;
    this.state = 'stoppage';
    this.world.setDead(true);
    return true;
  }

  private stepStoppage(): void {
    const plan = this.stopPlan;
    plan.fill(null);
    this.squads.inputs(plan);
    const walkers = this.world.walkers;
    for (let i = 0; i < 2 * PLAYERS_PER_TEAM; i++) walkers[i] = plan[i] != null;
    this.world.step(plan);
    this.steps++;
    this.squads.afterStep();
    if (this.squads.departures.length === 0) {
      walkers.fill(false);
      const next = this.afterStoppage;
      this.afterStoppage = null;
      this.state = 'play';
      this.world.setDead(false);
      this.skipDefer = true;
      try {
        next?.();
      } finally {
        this.skipDefer = false;
      }
    }
  }

  /** The nearest the squads have to a count of what is still to walk off (for the tests and the display). */
  get leaving(): number {
    return this.squads.departures.length;
  }

  /** A fresh seed for a goalkeeper's own generator (a substitute or a new keeper: see `setUpKickoff`). */
  nextKeeperSeed(): number {
    return this.keeperSeeds.int(0x7fffffff);
  }

  /**
   * A person asks for a substitution: the man in `slot` of `team` comes off and bench man `bench` (a team-file index from 11 to 17) comes on at
   * the next stoppage. Up to five changes in three stoppages plus half-time; refused with the reason when the limits say no.
   */
  requestSubstitution(team: 0 | 1, slot: number, bench: number) {
    return this.squads.request(team, slot, bench);
  }

  /** The added time of the half being played, in whole match minutes as the board shows them: 0 while nothing has been lost. */
  get addedMinutes(): number {
    return this.addedTime && !this.knockout?.period ? this.squads.added.minutes(this.half) : 0;
  }

  /** The regular time of this half is over and the match is playing on for the added time. */
  get inAddedTime(): boolean {
    return this.addedTime && this.state !== 'fullTime' && this.stepInHalf >= this.halfSteps && this.addedMinutes > 0;
  }

  /** The steps this half is added to: its added minutes as match time, turned into real time by the clock speed. */
  private addedSteps(): number {
    return Math.round((this.addedMinutes * 60) / this.clockSpeed / SIM.dt);
  }

  /** The clock: one more step of the half; at the end of the half the sides change, at the end of the second the match is over. */
  private tickClock(): void {
    if (this.knockout?.inShootout) return; // the clock has stopped for the shoot-out
    const ev = this.lastEvents;
    this.stepInHalf++;
    const end = this.knockout?.period ? this.knockout.periodSteps : this.halfSteps + (this.addedTime ? this.addedSteps() : 0);
    if (this.stepInHalf >= end && !this.penaltyToComplete()) {
      if (this.half === 1) {
        this.squads.begin(true);
        this.half = 2;
        this.stepInHalf = 0;
        this.world.recoverStamina(); // the break: part of the bar is back
        this.attackDir[0] = -1;
        this.attackDir[1] = 1;
        this.setUpKickoff(this.firstKickoffTeam === 0 ? 1 : 0);
        ev.halfTime = true;
      } else if (!this.knockout?.goOn(this, (team) => this.setUpKickoff(team))) this.finishMatch();
    }
  }

  /** Full time: whatever play was left is settled and the match is over. */
  private finishMatch(): void {
    this.finishAdvantage('kept', false);
    this.squads.finishNow();
    this.world.walkers.fill(false);
    this.world.setDead(false);
    this.clearSetPiece();
    this.foulRestart = null;
    this.state = 'fullTime';
    this.lastEvents.fullTime = true;
  }

  /**
   * Law 7: a half is extended until a penalty that has been given is completed. True from the foul that gives it (the pause, a man walking
   * off) through the set-up until the shot is dealt with (the keeper's watch ends, the ball goes out, or a goal). Each stage is bounded in
   * time (the foul pause, `LEAVE.maxSeconds`, `RESTART.maxSetupSeconds`, `FK.watchSeconds`), so the half always ends.
   */
  private penaltyToComplete(): boolean {
    if (this.restarts !== 'laws') return false;
    if (this.setPiece) return this.setPiece.kind === 'penalty';
    if (this.state === 'foul' || this.state === 'stoppage') {
      const r = this.foulRestart;
      return r !== null && r.inArea && r.event.kind !== 'offside';
    }
    return this.state === 'play' && this.keeperWatch !== null && this.keeperWatch.kickSeen;
  }

  /** A goal: the team attacking the end the ball is in scores (an own goal counts for the other side). The conceding side kicks off. */
  private scored(): void {
    const side = this.world.ball.inNet;
    const scorer: 0 | 1 = this.attackDir[0] === side ? 0 : 1;
    this.offsideWatch.clear(this.world);
    this.finishAdvantage('kept', scorer === this.advantage?.fouledTeam);
    this.score[scorer]++;
    this.squads.added.add(this.half, ADDED.goal);
    this.concedingTeam = scorer === 0 ? 1 : 0;
    this.state = 'goal';
    this.restartIn = Math.max(1, Math.round(SIM.ball.goalResetSeconds / SIM.dt));
    this.lastEvents.goal = scorer;
  }

  // ------------------------------------------------------------------ the referee (Milestone 4, step 1)

  /**
   * Judges the challenges that made contact on this step. A fair one (a ball-first slide, a standing tackle) is only counted. A
   * foul is called: if the fouled team keeps a good chance the referee plays advantage, otherwise play stops at once. If two
   * fouls come on one step the worse one (card, then severity) is the one called.
   */
  private judgeChallenges(): void {
    const list = this.world.lastChallenges;
    if (list.length === 0) return;
    let worst: { c: ChallengeEvent; d: Decision; ctx: FoulContext } | null = null;
    for (const c of list) {
      const victimTeam = this.teamOf(c.victim);
      const ctx = contextFor(this.world, c, this.attackDir[victimTeam] as number);
      const d = judge(c, ctx);
      if (!d.foul) {
        this.cleanChallenges++;
        continue;
      }
      const rank = (x: Decision) => (x.card === 'red' ? 2 : x.card === 'yellow' ? 1 : 0) * 10 + x.severity;
      if (!worst || rank(d) > rank(worst.d)) worst = { c, d, ctx };
    }
    if (worst) this.callFoul(worst.c, worst.d);
  }

  private callFoul(c: ChallengeEvent, d: Decision): void {
    const fouledTeam = this.teamOf(c.victim);
    const foulingTeam = this.teamOf(c.tackler);
    // an advantage still running is settled first, as it stands now
    if (this.advantage) this.settleAdvantage();
    const alreadyStopped = this.state === 'foul';
    const event: RefereeEvent = {
      step: this.steps,
      half: this.half,
      clock: this.clock,
      kind: c.kind,
      tackler: c.tackler,
      victim: c.victim,
      foulingTeam,
      fouledTeam,
      x: c.x,
      y: c.y,
      offence: d.offence,
      severity: d.severity,
      card: 'none',
      cardReason: 'none',
      secondYellow: false,
      dogso: d.dogso,
      promising: d.promising,
      inArea: d.inArea,
      advantage: 'none',
      restart: 'standIn',
    };
    if (this.refEvents.length < MAX_REF_EVENTS) this.refEvents.push(event);
    this.foulCount++;
    if (alreadyStopped) {
      // the first foul's advantage was called back on this very step: play is already stopped, so this one is only booked, and the restart goes to where it happened
      this.giveCard(event, d.card, d.cardReason);
      this.foulRestart = { team: fouledTeam, x: c.x, y: c.y, inArea: d.inArea, event };
      return;
    }
    if (offersAdvantage(this.world, d, c, fouledTeam, this.attackDir[fouledTeam] as number)) {
      event.advantage = 'played';
      this.advantage = { play: new AdvantagePlay(this.steps, fouledTeam), event, decision: d, fouledTeam, shot: false };
      return;
    }
    this.giveCard(event, d.card, d.cardReason);
    this.stopForFoul(event);
  }

  /** Advantage is being played: every step, see how it is going. */
  private tickAdvantage(): void {
    const a = this.advantage;
    if (!a) return;
    const w = this.world;
    const b = w.ball;
    const k = w.lastKick;
    if (k.step === w.steps - 1 && k.kind === 'shoot' && this.teamOf(k.player) === a.fouledTeam) a.shot = true;
    const res = a.play.update({
      step: this.steps,
      ownerTeam: b.owner >= 0 ? this.teamOf(b.owner) : -1,
      lastTouchTeam: b.lastTouch >= 0 ? this.teamOf(b.lastTouch) : -1,
      out: b.outTimer > 0,
      goal: -1,
      shot: a.shot,
    });
    if (res !== 'play') this.finishAdvantage(res, false);
  }

  /** The advantage window is cut short by another foul: it counts as it stands (ensued if the fouled team has the ball now, else called back). */
  private settleAdvantage(): void {
    const a = this.advantage;
    if (!a) return;
    const b = this.world.ball;
    const mine = b.owner >= 0 ? this.teamOf(b.owner) === a.fouledTeam : b.lastTouch >= 0 && this.teamOf(b.lastTouch) === a.fouledTeam;
    this.finishAdvantage(mine ? 'kept' : 'calledBack', false);
  }

  /**
   * Ends the advantage. Kept: the card goes by `cardAfterAdvantage` (with `goal` when the fouled team scored). Called back: the
   * decision stands in full and play comes back to the foul, with the restart at the spot.
   */
  private finishAdvantage(result: 'kept' | 'calledBack', goal: boolean): void {
    const a = this.advantage;
    if (!a) return;
    this.advantage = null;
    a.event.advantage = result;
    if (result === 'kept') {
      this.giveCard(a.event, cardAfterAdvantage(a.decision, goal || a.play.goal), a.decision.cardReason);
    } else {
      this.giveCard(a.event, a.decision.card, a.decision.cardReason);
      this.stopForFoul(a.event);
    }
  }

  /** The card book: a yellow, a second yellow (which is a red) or a red. A red sends the man off at the next stoppage (`Squads.noteRed`), and a card adds to the added time. */
  private giveCard(event: RefereeEvent, card: Card, reason: CardReason): void {
    if (card === 'none') return;
    const p = event.tackler;
    event.cardReason = reason;
    if (card === 'yellow') {
      this.yellowCards[p] = (this.yellowCards[p] as number) + 1;
      event.card = 'yellow';
      this.squads.added.add(this.half, ADDED.yellow);
      if ((this.yellowCards[p] as number) >= 2) {
        event.card = 'red';
        event.secondYellow = true;
        this.redCards[p] = true;
        this.squads.noteRed(p, true);
        this.squads.added.add(this.half, ADDED.red - ADDED.yellow);
      }
    } else {
      event.card = 'red';
      this.redCards[p] = true;
      this.squads.noteRed(p, false);
      this.squads.added.add(this.half, ADDED.red);
    }
  }

  /**
   * The referee gives an offside (Milestone 4, step 4): play stops and the other team gets an indirect free kick where the man became
   * involved (Law 11; `restartAfterFoul` gives it through `awardFreeKick(team, x, y, false)`, so a goal straight from it is no goal).
   * A match with the stand-in restarts (no computer takers) gives the stand-in instead. An advantage still running is settled first,
   * as for a foul; if that sends play back to a foul, the foul stands and the offside is dropped. Its card and severity fields are blank.
   */
  private callOffside(c: OffsideCall): void {
    if (this.advantage) this.settleAdvantage();
    if (this.state !== 'play') return;
    const defenders = (c.team === 0 ? 1 : 0) as 0 | 1;
    const event: RefereeEvent = {
      step: this.steps,
      half: this.half,
      clock: this.clock,
      kind: 'offside',
      tackler: c.offender,
      victim: -1,
      foulingTeam: c.team,
      fouledTeam: defenders,
      x: c.x,
      y: c.y,
      offence: 'none',
      severity: 0,
      card: 'none',
      cardReason: 'none',
      secondYellow: false,
      dogso: false,
      promising: false,
      inArea: false,
      advantage: 'none',
      restart: this.restarts === 'laws' ? 'freeKick' : 'standIn',
      offside: c,
    };
    if (this.refEvents.length < MAX_REF_EVENTS) this.refEvents.push(event);
    this.offsideCount++;
    this.stopForFoul(event);
  }

  /** Play stops for the foul: the ball and the kicks freeze, and the restart is set for the fouled team at the spot. */
  private stopForFoul(event: RefereeEvent): void {
    this.offsideWatch.clear(this.world);
    this.state = 'foul';
    this.world.setDead(true);
    this.foulRestart = { team: event.fouledTeam, x: event.x, y: event.y, inArea: event.inArea, event };
    this.restartIn = Math.max(1, Math.round(FOUL_PAUSE_SECONDS / SIM.dt));
    this.wasOut = false;
    this.lastEvents.foul = true;
    this.squads.added.add(this.half, ADDED.foul);
  }

  /**
   * The restart after a foul. In a match with the laws' restarts: a penalty when the foul was inside the penalty area of the team that
   * committed it, otherwise a direct free kick at the spot (Milestone 4, step 3). Otherwise the stand-in: the ball to the fouled team
   * at the spot, play on, the computer players thinking afresh.
   */
  private restartAfterFoul(): void {
    // a man sent off, or to be replaced, leaves first
    if (this.deferForDepartures(() => this.restartAfterFoul())) return;
    const r = this.foulRestart;
    this.foulRestart = null;
    this.world.setDead(false);
    if (!r) {
      this.state = 'play';
      return;
    }
    if (this.restarts === 'laws') {
      // an offside is an indirect free kick wherever it happened (Law 11); a foul is a direct one, or a penalty in the offender's own area
      const direct = r.event.kind !== 'offside';
      const kind = restartForFoul(r.inArea, direct);
      r.event.restart = kind;
      if (kind === 'penalty') this.awardPenalty(r.team);
      else this.awardFreeKick(r.team, r.x, r.y, direct);
      return;
    }
    this.placeRestart(r.x, r.y, r.team);
    this.lastEvents.restart = 'foul';
    this.brains?.kickoff(r.team);
  }

  /** The stand-in restart: the ball outside the lines for the World's `outOfPlaySeconds` goes back, to the side that did not touch it last. */
  private watchBall(): void {
    const b = this.world.ball;
    if (b.outTimer <= 0) {
      this.wasOut = false;
      return;
    }
    if (!this.wasOut) {
      // the first step outside: this is the spot, and the touch that counts
      this.wasOut = true;
      this.offsideWatch.clear(this.world);
      this.outX = b.x;
      this.outY = b.y;
      this.outTouchTeam = b.lastContact >= 0 ? this.teamOf(b.lastContact) : b.lastTouch >= 0 ? this.teamOf(b.lastTouch) : this.kickoffTeam;
    }
    if (this.restarts === 'laws') {
      if (b.outTimer >= RESTART.startDelaySeconds - 1e-6) {
        this.wasOut = false;
        const r = restartForBallOut(this.outX, this.outY, this.outTouchTeam, this.attackDir);
        this.beginSetPiece(r.kind, r.team, r.x, r.y, r.side, r.cornerSide, 'out');
      }
      return;
    }
    if (b.outTimer >= SIM.ball.outOfPlaySeconds - 1e-6) {
      this.wasOut = false;
      this.restartOutOfPlay();
    }
  }

  private restartOutOfPlay(): void {
    // a man sent off, or to be replaced, leaves first
    if (this.deferForDepartures(() => this.restartOutOfPlay())) return;
    this.placeRestart(this.outX, this.outY, this.outTouchTeam === 0 ? 1 : 0);
    this.lastEvents.restart = 'outOfPlay';
  }

  /**
   * The stand-in restart: the ball at (x, y) pulled inside the lines, the nearest outfield player of `team` beside it facing into
   * the pitch, everybody else at least `RESTART_CLEARANCE` away, play on. Steps 2 and 3 replace it with the real restarts.
   */
  private placeRestart(x: number, y: number, team: 0 | 1): void {
    const w = this.world;
    const half = { x: SIM.pitch.length / 2 - RESTART_INSET, y: SIM.pitch.width / 2 - RESTART_INSET };
    const sx = Math.min(half.x, Math.max(-half.x, x));
    const sy = Math.min(half.y, Math.max(-half.y, y));
    w.placeBall(sx, sy);

    // the nearest outfield player of that team takes it, standing just outside the spot, facing into the pitch
    let taker = -1;
    let best = Infinity;
    for (let slot = 1; slot < PLAYERS_PER_TEAM; slot++) {
      const i = team * PLAYERS_PER_TEAM + slot;
      const p = w.players[i]!;
      if (!p.active) continue;
      const d = Math.hypot(p.x - sx, p.y - sy);
      if (d < best) {
        best = d;
        taker = i;
      }
    }
    let ix = -sx;
    let iy = -sy;
    const il = Math.hypot(ix, iy);
    if (il < 1e-6) {
      ix = 1;
      iy = 0;
    } else {
      ix /= il;
      iy /= il;
    }
    w.placePlayer(taker, sx - ix * 0.5, sy - iy * 0.5, Math.atan2(iy, ix));
    // nobody else stands within reach of the ball, so the taker is the one who gets it
    w.players.forEach((p, i) => {
      if (i === taker || !p.active) return;
      const dx = p.x - sx;
      const dy = p.y - sy;
      const d = Math.hypot(dx, dy);
      if (d >= RESTART_CLEARANCE) return;
      const ux = d < 1e-6 ? -ix : dx / d;
      const uy = d < 1e-6 ? -iy : dy / d;
      w.placePlayer(i, sx + ux * RESTART_CLEARANCE, sy + uy * RESTART_CLEARANCE, p.heading);
    });
    this.state = 'play';
    this.offsideWatch.clear(w);
    this.control?.refocus(this);
  }

  /**
   * Kick-off: the ball on the centre spot, both teams in the 4-4-2 shape in their own halves, the kicking team's two takers at the ball.
   * At the start of a half (and of extra time) everybody is put in his place. After a goal (`walk`, Round 7) nobody is put anywhere: the
   * players walk or jog back to their places from wherever the celebration left them, and the whistle goes when all are legal and there
   * (`stepSetPiece`). With the laws' restarts the kick-off is a set-up like the other restarts (`SetPiece` kind 'kickoff'): the taker has the
   * ball pinned until the whistle and must play it, nobody else enters the circle or the other half until he has. A match with the
   * stand-in restarts (no computer takers) keeps the old kick-off: everybody placed and play on at once.
   */
  private setUpKickoff(team: 0 | 1, walk = false): void {
    const w = this.world;
    this.kickoffTeam = team;
    this.finishAdvantage('kept', false);
    w.setDead(false);
    this.clearSetPiece();
    this.foulRestart = null;
    this.keeperWatch = null;
    if (this.control) this.control.hold = false;
    this.afterStoppage = null;
    w.walkers.fill(false);
    this.state = 'play';
    this.wasOut = false;
    w.placeBall(0, 0);
    const real = this.restarts === 'laws';
    const spots = this.kickoffSpots(team);
    const toward = (i: number) => (this.attackDir[this.teamOf(i)] as number) > 0 ? 0 : Math.PI;
    if (!(real && walk)) {
      for (let i = 0; i < 2 * PLAYERS_PER_TEAM; i++) {
        const s = spots[i];
        if (s) w.placePlayer(i, s.x, s.y, toward(i));
      }
    }
    if (this.keepers) {
      // each keeper stands in his goal for this half (the sides change at half-time), with his own random numbers: a second generator
      // made from the match's seed (so it never draws from the match's own sequence, which the brains and the other tests rely on)
      for (let t = 0; t < 2; t++) w.setKeeper(t * PLAYERS_PER_TEAM, (-(this.attackDir[t] as number)) as -1 | 1, this.keeperSeeds.int(0x7fffffff));
    }
    this.offsideWatch.clear(w);
    if (!real) {
      this.lastEvents.restart = 'kickoff';
      this.brains?.kickoff(team);
      this.control?.refocus(this);
      return;
    }
    const shape = FORMATIONS[this.teams[team]!.formation];
    const takers = this.kickoffTakers(team, shape.kickoffTaker);
    const taker = team * PLAYERS_PER_TEAM + (takers[0]?.[0] ?? 9);
    const partner = takers[1] ? team * PLAYERS_PER_TEAM + takers[1][0] : -1;
    // the taker stands over the ball looking at his partner (so a Pass with the stick at rest goes to him, as a real kick-off does)
    if (!walk && partner >= 0) {
      const t = w.players[taker]!;
      const q = w.players[partner]!;
      w.placePlayer(taker, t.x, t.y, Math.atan2(q.y - t.y, q.x - t.x));
    }
    this.beginSetPiece('kickoff', team, 0, 0, this.attackDir[team] as -1 | 1, 1, 'awarded', { taker, kickoff: { walk, partner, spots } });
  }

  /** Where each player stands for a kick-off by `team` (null: off the pitch): the formation's kick-off shape, the kicking team's two takers at the ball. */
  private kickoffSpots(team: 0 | 1): Array<{ x: number; y: number } | null> {
    const w = this.world;
    const out: Array<{ x: number; y: number } | null> = [];
    for (let t = 0; t < 2; t++) {
      const dir = this.attackDir[t] as number;
      const shape = FORMATIONS[this.teams[t]!.formation];
      // the kick-off takers are the two most advanced men on the pitch when the slots of the formation's own takers are empty (a sending-off)
      const takers = t === team ? this.kickoffTakers(t, shape.kickoffTaker) : [];
      for (let slot = 0; slot < PLAYERS_PER_TEAM; slot++) {
        if (!w.players[t * PLAYERS_PER_TEAM + slot]!.active) {
          out.push(null);
          continue;
        }
        let spot = shape.kickoff[slot]!;
        if (t === team) {
          const taker = takers.find(([s]) => s === slot);
          if (taker) spot = taker[1];
        }
        out.push({ x: spot.x * dir, y: spot.y * dir });
      }
    }
    return out;
  }


  /** The kick-off takers of a team: its formation's own slots, or, when one of them was sent off, the most advanced man left takes his place. */
  private kickoffTakers(team: number, own: ReadonlyArray<readonly [number, { x: number; y: number }]>): Array<readonly [number, { x: number; y: number }]> {
    const w = this.world;
    const on = (slot: number) => w.players[team * PLAYERS_PER_TEAM + slot]!.active;
    const out: Array<readonly [number, { x: number; y: number }]> = [];
    const used = new Set<number>();
    const brain = this.brains?.teams[team];
    for (const [slot, spot] of own) {
      if (on(slot)) {
        out.push([slot, spot]);
        used.add(slot);
        continue;
      }
      // the most advanced man left (by his place in the shape, then the higher slot)
      let best = -1;
      let bestDepth = -Infinity;
      for (let s = PLAYERS_PER_TEAM - 1; s >= 1; s--) {
        if (!on(s) || used.has(s) || own.some(([o]) => o === s && on(o))) continue;
        const depth = brain ? (brain.spots[s]?.depth ?? 0) : s;
        if (depth > bestDepth) {
          bestDepth = depth;
          best = s;
        }
      }
      if (best >= 0) {
        out.push([best, spot]);
        used.add(best);
      }
    }
    return out;
  }

  // ------------------------------------------------------------------ restarts (Milestone 4, step 2)

  /**
   * Stops play and sets up a restart: a throw-in, goal kick or corner for `team` at (x, y), or a dropped ball. For a goal kick or a
   * corner `side` is the goal end (-1 or 1) and `cornerSide` the side of the pitch (the sign of y). The ball is put at the spot, the
   * taker is chosen (the keeper takes a goal kick, the nearest outfield player the rest) and everybody walks to his place; play goes
   * on when the taker has played the ball (see `stepSetPiece`).
   */
  awardRestart(kind: RestartKind, team: 0 | 1, x: number, y: number): void {
    this.beginSetPiece(kind, team, x, y, kind === 'goalKick' || kind === 'corner' ? (x < 0 ? -1 : 1) : 0, y < 0 ? -1 : 1);
  }

  /**
   * A dropped ball where the ball is now, after a stoppage that is no foul and no ball out of play. Inside a penalty area it goes to that
   * area's keeper; elsewhere to `team`, by default the team that holds the ball or touched it last (research 11.10); everybody else is 4 m away.
   */
  dropBall(team?: 0 | 1): void {
    const b = this.world.ball;
    const x = Math.min(SIM.pitch.length / 2 - 0.5, Math.max(-SIM.pitch.length / 2 + 0.5, b.x));
    const y = Math.min(SIM.pitch.width / 2 - 0.5, Math.max(-SIM.pitch.width / 2 + 0.5, b.y));
    let t: 0 | 1 = team ?? (b.owner >= 0 ? this.teamOf(b.owner) : b.lastContact >= 0 ? this.teamOf(b.lastContact) : b.lastTouch >= 0 ? this.teamOf(b.lastTouch) : this.kickoffTeam);
    for (const side of [-1, 1] as const) {
      // the keeper of the goal this area belongs to gets it: the team that defends that end (it attacks the other way)
      if (inPenaltyArea(side, x, y)) t = (this.attackDir[0] === -side ? 0 : 1) as 0 | 1;
    }
    this.beginSetPiece('droppedBall', t, x, y, 0, y < 0 ? -1 : 1);
  }

  /**
   * A free kick for `team` at (x, y) (Milestone 4, step 3): direct (a goal may be scored from it) unless `direct` is false (an indirect
   * kick, for the offences the laws give one: a goal that goes in untouched is a goal kick). Opponents keep 9.15 m away; a kick near
   * enough to goal gets a wall; a kick with nobody near and out of shooting range is taken quickly. Public for the other referee rules
   * (offside) and the tests.
   */
  awardFreeKick(team: 0 | 1, x: number, y: number, direct = true, taker?: number): void {
    const half = { x: SIM.pitch.length / 2 - RESTART_INSET, y: SIM.pitch.width / 2 - RESTART_INSET };
    const sx = Math.min(half.x, Math.max(-half.x, x));
    const sy = Math.min(half.y, Math.max(-half.y, y));
    this.beginSetPiece('freeKick', team, sx, sy, 0, sy < 0 ? -1 : 1, 'awarded', { direct, taker });
  }

  /** A penalty for `team`, at the mark of the goal it attacks (Milestone 4, step 3). `taker` picks the man (default: the best shooter). */
  awardPenalty(team: 0 | 1, taker?: number): void {
    const side = this.attackDir[team] as -1 | 1;
    const mark = penaltyMark(side);
    this.beginSetPiece('penalty', team, mark.x, mark.y, side, 1, 'awarded', { direct: true, taker });
  }

  private beginSetPiece(
    kind: RestartKind,
    team: 0 | 1,
    x: number,
    y: number,
    side: -1 | 0 | 1,
    cornerSide: -1 | 1,
    cause: SetPiece['cause'] = 'awarded',
    opts: { direct?: boolean; taker?: number; kickoff?: { walk: boolean; partner: number; spots: ReadonlyArray<{ x: number; y: number } | null> } } = {},
  ): void {
    if (kind === 'kickoff') return this.beginKickoff(team, side as -1 | 1, opts.taker as number, opts.kickoff!);
    this.kickoffSp = null;
    // a man sent off, or to be replaced, leaves first (Milestone 4, steps 5 and 6)
    if (this.deferForDepartures(() => this.beginSetPiece(kind, team, x, y, side, cornerSide, cause, opts))) return;
    if (kind === 'throwIn' || kind === 'goalKick' || kind === 'corner') this.squads.added.add(this.half, ADDED.restart);
    const w = this.world;
    const keeperGets = kind === 'droppedBall' && (inPenaltyArea(-1, x, y) || inPenaltyArea(1, x, y));
    // a taker named in advance who has since left the pitch (sent off while the set-up waited for him) is chosen again
    const named = opts.taker !== undefined && w.players[opts.taker]?.active === true ? opts.taker : undefined;
    const taker = named ?? (keeperGets ? team * PLAYERS_PER_TEAM : chooseTaker(this, kind, team, x, y));
    // a free kick inside a penalty area keeps the opponents outside it: `side` is that goal's end
    if (kind === 'freeKick') side = inPenaltyArea(-1, x, y) ? -1 : inPenaltyArea(1, x, y) ? 1 : 0;
    const direct = kind === 'penalty' || (kind === 'freeKick' && opts.direct !== false);
    let quick = false;
    if (kind === 'freeKick') {
      // quick: out of shooting range and no opponent in the way, within 9.15 m of the ball and not behind it (the man who fouled, behind
      // the play, is not in the way): the taker plays at once, as the laws allow
      const dirT = this.attackDir[team] as number;
      quick = !nearGoal(x, y, dirT as -1 | 1);
      for (let i = 0; i < w.players.length && quick; i++) {
        const p = w.players[i] as (typeof w.players)[number];
        if (p.active && this.teamOf(i) !== team && Math.hypot(p.x - x, p.y - y) < RESTART.freeKickDistance && (p.x - x) * dirT > -1) quick = false;
      }
    }
    const sp: SetPiece = {
      kind,
      team,
      x,
      y,
      side,
      cornerSide,
      taker,
      cause,
      startStep: this.steps,
      readyStep: -1,
      goStep: -1,
      takenStep: -1,
      outcome: '',
      legalAtGo: false,
      targets: [],
      moving: new Array<boolean>(2 * PLAYERS_PER_TEAM).fill(false),
      direct,
      quick,
      wall: [],
      keeper: -1,
    };
    this.wasOut = false;
    this.direct = null;
    this.keeperHold[0] = this.keeperHold[1] = 0;
    this.aim = null;
    this.kickPlan = { decided: false, shot: null, holdLeft: 0, released: false };
    this.keeperWatch = null;
    w.placeBall(x, y);
    planSetPiece(this, sp);
    w.setRestartLock(taker, kind === 'throwIn');
    this.setPiece = sp;
    this.offsideWatch.clear(w);
    if (this.setPieceLog.length < MAX_SET_PIECES) this.setPieceLog.push(sp);
    this.state = 'setPiece';
    this.lastEvents.restart = kind;
    this.brains?.kickoff(team);
    this.control?.beginRestart(this, taker, kind === 'throwIn', kind === 'penalty' ? sp.keeper : -1);
    if (kind === 'penalty') {
      const k = sp.keeper;
      this.keeperWatch = { keeper: k, human: this.control ? this.control.humanOf(k) : -1, kickSeen: false, dived: false, until: Infinity, prevAimX: 0 };
    }
    // the aim mark: a person aims any penalty and any direct free kick near goal; the computer's mark is made when he plans his shot
    const humanTaker = this.control !== null && this.control.humanOf(taker) >= 0;
    if ((kind === 'penalty' || (kind === 'freeKick' && direct && nearGoal(x, y, this.attackDir[team] as -1 | 1))) && humanTaker) {
      this.aim = new AimState(kind, taker, this.attackDir[team] as -1 | 1);
      if (this.control) this.control.aimTaker = taker;
    }
  }

  /**
   * The kick-off as a set-up (Round 7; called by `setUpKickoff`, which has already let the men walking off go and put the ball on the spot).
   * It is the match's own (`kickoffSetup`), not `setPiece`, and not in `setPieceLog` (the restart statistics are about the ball going out and
   * fouls). The state is 'stoppage' while the players walk back after a goal and 'play' from the whistle (nothing else is judged until the
   * ball is played). Placed (the start of a half): the whistle goes at
   * once, and the 'kickoff' event (the host page waits for a person's first touch on it, the renderer takes it as a placement) is on this step.
   * Walked back (after a goal): no event now; it comes with the whistle, when everybody is in his place.
   */
  private beginKickoff(team: 0 | 1, attack: -1 | 1, taker: number, ko: { walk: boolean; partner: number; spots: ReadonlyArray<{ x: number; y: number } | null> }): void {
    const w = this.world;
    const sp: SetPiece = {
      kind: 'kickoff',
      team,
      x: 0,
      y: 0,
      side: attack,
      cornerSide: 1,
      taker,
      cause: 'awarded',
      startStep: this.steps,
      readyStep: -1,
      goStep: -1,
      takenStep: -1,
      outcome: '',
      legalAtGo: false,
      targets: ko.spots.map((s) => (s ? { x: s.x, y: s.y } : null)),
      moving: new Array<boolean>(2 * PLAYERS_PER_TEAM).fill(false),
      direct: true,
      quick: false,
      wall: [],
      keeper: -1,
      kickoff: { walk: ko.walk, partner: ko.partner, playAt: -1, receiver: -1 },
    };
    this.direct = null;
    this.keeperHold[0] = this.keeperHold[1] = 0;
    this.aim = null;
    this.kickPlan = { decided: false, shot: null, holdLeft: 0, released: false };
    this.keeperWatch = null;
    w.setRestartLock(taker, false);
    this.kickoffSp = sp;
    this.offsideWatch.clear(w);
    // the walk back after a goal is a stoppage (play is stopped, the clock runs, as while a man walks off); the whistle makes it play
    this.state = ko.walk ? 'stoppage' : 'play';
    w.setDead(false);
    this.lastEvents.restart = ko.walk ? null : 'kickoff';
    this.brains?.kickoff(team);
    this.control?.beginRestart(this, taker, false, -1);
  }

  /** A scene set up by hand during a kick-off: a scripted input for any player, or the ball moved off the spot or taken by another man. */
  private kickoffInterrupted(inputs: ReadonlyArray<SimInput | null | undefined>): boolean {
    const sp = this.kickoffSp as SetPiece;
    for (let i = 0; i < inputs.length; i++) if (inputs[i] != null) return true;
    const b = this.world.ball;
    // the taker's ball is pinned to the spot until he plays it, so his ball anywhere else was put there by hand
    if (b.owner >= 0) return b.owner !== sp.taker || Math.hypot(b.x - sp.x, b.y - sp.y) > 1.5;
    return Math.hypot(b.x - sp.x, b.y - sp.y) > 0.01 || b.inNet !== 0;
  }

  /** The kick-off is over: the ball was played (`taken`), or a scene was set up by hand. Play is on, nobody is directed any more. */
  private endKickoff(outcome: 'taken' | 'abandoned'): void {
    const sp = this.kickoffSp as SetPiece;
    sp.outcome = outcome;
    if (outcome === 'taken') sp.takenStep = this.steps;
    sp.targets = [];
    this.kickoffSp = null;
    this.state = 'play';
    this.world.clearRestartLock();
    this.control?.endRestart();
    this.wasOut = false;
    // straight into his own goal from the kick-off is a corner for the other side (Law 8): the same rule as a throw-in's, until somebody else touches it
    this.direct = outcome === 'taken' ? { kind: 'kickoff', taker: sp.taker, team: sp.team } : null;
    this.offsideWatch.clear(this.world);
    this.brains?.resume();
  }

  /**
   * One step of a kick-off. Everybody but the taker is walked to his place and kept there (a person's man too) until the ball is played:
   * nobody crosses into the other half or, of the other side, into the circle. The taker walks to the ball (after a goal), then is his
   * person's (pinned to it, his buttons live from the whistle) or plays the computer's pass. The whistle goes when everybody is legal and,
   * after a goal, has come to his place.
   */
  private stepKickoff(humanInputs: ReadonlyArray<SimInput | null | undefined>): void {
    const sp = this.kickoffSp as SetPiece;
    const ko = sp.kickoff!;
    const w = this.world;
    const b = w.ball;
    if (this.control?.gate) this.control.gate.open = sp.goStep >= 0;
    const given = this.control ? this.control.apply(this, [], humanInputs) : [];
    const humanTaker = this.control ? this.control.humanOf(sp.taker) : -1;
    // the computer's kick-off: once he has looked up, the pass to a teammate (-2: none could be made, his own brain decides). A person who has
    // not played his kick-off `KICKOFF.humanWait` s after the whistle has it played for him the same way (the host page taps Pass for him sooner)
    const late = humanTaker >= 0 && sp.goStep >= 0 && this.steps - sp.goStep >= Math.round(KICKOFF.humanWait / SIM.dt);
    if (sp.goStep >= 0 && (humanTaker < 0 || late) && ko.receiver === -1 && ko.playAt >= 0 && this.steps >= ko.playAt && b.owner === sp.taker && !(w.players[sp.taker] as Player).kick.active) {
      this.kickoffPass(sp);
      if (ko.receiver < 0) ko.receiver = -2;
    }
    for (let i = 0; i < 2 * PLAYERS_PER_TEAM; i++) {
      const g = given[i];
      if (i !== sp.taker) this.plan[i] = this.directInput(sp, i);
      else if (humanTaker >= 0 && !(late && ko.receiver !== -1)) this.plan[i] = sp.readyStep >= 0 && g != null ? g : this.directInput(sp, i);
      else this.plan[i] = ko.receiver !== -1 && this.brains !== null ? null : this.directInput(sp, i);
    }
    w.step(this.brains ? this.brains.step(this, this.plan) : this.plan);
    this.steps++;
    b.outTimer = 0;
    const k = w.lastKick;
    const played = k.step >= 0 && k.step === w.steps - 1 ? k.player : -1;
    if (sp.readyStep < 0 && b.owner === sp.taker) sp.readyStep = this.steps;
    const elapsed = this.steps - sp.startStep;
    if (sp.goStep < 0 && sp.readyStep >= 0) {
      // the whistle: everybody legal (in his own half, the opponents outside the circle) and, after a goal, come to his place; a set-up that
      // drags on is whistled once all are legal, and one that cannot become legal is whistled anyway at the very end (a safety net)
      const legal = this.allLegal(sp);
      const settled = !ko.walk || this.kickoffSettled(sp) || elapsed >= Math.round(KICKOFF.settleSeconds / SIM.dt);
      if ((legal && settled) || elapsed >= Math.round(KICKOFF.maxSeconds / SIM.dt)) {
        sp.goStep = this.steps;
        sp.legalAtGo = legal;
        this.state = 'play';
        if (this.control?.gate) this.control.gate.open = true;
        this.brains?.thinkAgain();
        this.kickoffWhistle(sp);
      }
    }
    if (played >= 0) return this.endKickoff(sp.goStep >= 0 && played === sp.taker ? 'taken' : 'abandoned');
    if (sp.goStep >= 0) {
      const grace = humanTaker >= 0 ? RESTART.humanGraceSeconds : RESTART.graceSeconds;
      if (this.steps - sp.goStep >= Math.round(grace / SIM.dt)) this.endKickoff('abandoned');
    } else if (elapsed >= Math.round(KICKOFF.maxSeconds / SIM.dt)) this.endKickoff('abandoned');
  }

  /** Back to his place for a kick-off after a goal: a run (never a sprint) when he is far from it, a jog nearer, slowing to stop on the spot. */
  private kickoffWalk(p: Player, tx: number, ty: number, out: SimInput, moving: boolean): boolean {
    const S = AI.steer;
    const dx = tx - p.x;
    const dy = ty - p.y;
    const d = Math.hypot(dx, dy);
    out.pass = out.shoot = out.through = out.long = false;
    out.slide = out.tackle = false;
    out.close = 0;
    if (!(moving ? d >= S.stop : d >= S.start)) {
      setMove(out, 0, 0, 0);
      return false;
    }
    let speed: number = d >= KICKOFF.runFrom ? KICKOFF.backRun : SIM.player.jogSpeed;
    speed = Math.min(speed, Math.sqrt(2 * S.arriveDecel * Math.max(0, d - S.stop)));
    setMove(out, dx / d, dy / d, speed);
    return true;
  }

  /** Has everybody come to his kick-off place (near it and standing, or nearly)? */
  private kickoffSettled(sp: SetPiece): boolean {
    const ps = this.world.players;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i] as Player;
      const t = sp.targets[i];
      if (!p.active || !t || i === sp.taker) continue;
      if (Math.hypot(p.x - t.x, p.y - t.y) > KICKOFF.settleDistance || p.speed > KICKOFF.stillSpeed) return false;
    }
    return true;
  }

  /**
   * The whistle for a kick-off. Walked back: everybody is stood where he is (the renderer's cut is at this placement; nobody moves) and the
   * 'kickoff' event comes now. The computer taker's look-up time is drawn.
   */
  private kickoffWhistle(sp: SetPiece): void {
    const w = this.world;
    const ko = sp.kickoff!;
    if (ko.walk) {
      for (let i = 0; i < w.players.length; i++) {
        const p = w.players[i] as Player;
        if (!p.active) continue;
        let heading = p.heading;
        if (i === sp.taker && ko.partner >= 0) {
          const q = w.players[ko.partner] as Player;
          heading = Math.atan2(q.y - p.y, q.x - p.x);
        }
        w.placePlayer(i, p.x, p.y, heading);
      }
      this.lastEvents.restart = 'kickoff';
    }
    ko.playAt = this.steps + Math.round(this.setPieceRng.range(KICKOFF.thinkMin, KICKOFF.thinkMax) / SIM.dt);
  }

  /**
   * The computer's kick-off (Round 7): a pass to a teammate, never a ball forward into nobody. To the partner beside the ball, or back to the
   * nearer central midfielder (a seeded choice); if that pass cannot be made, the other; failing both, the taker's own brain decides.
   */
  private kickoffPass(sp: SetPiece): void {
    const ko = sp.kickoff!;
    const brains = this.brains;
    if (!brains) return;
    const w = this.world;
    const team = sp.team;
    const base = team * PLAYERS_PER_TEAM;
    const me = w.players[sp.taker] as Player;
    const dir = this.attackDir[team] as number;
    // the central midfielder: the nearest outfield man behind the taker and within 14 m of the middle (not the partner)
    let back = -1;
    let backD = Infinity;
    for (let s = 1; s < PLAYERS_PER_TEAM; s++) {
      const i = base + s;
      const p = w.players[i] as Player;
      if (i === sp.taker || i === ko.partner || !p.active || Math.abs(p.y) > 14 || (p.x - me.x) * dir > -8) continue;
      const d = Math.hypot(p.x - me.x, p.y - me.y);
      if (d < backD) {
        backD = d;
        back = i;
      }
    }
    const first = this.setPieceRng.next() < KICKOFF.partnerShare ? ko.partner : back;
    const order = first === ko.partner ? [ko.partner, back] : [back, ko.partner];
    const tb = brains.teams[team];
    for (const r of order) {
      if (r < 0 || !(w.players[r] as Player).active) continue;
      if (startPassTo(this, tb, sp.taker - base, r)) {
        ko.receiver = r;
        return;
      }
    }
  }

  /** The input the set-up gives a computer player who has none: walk to his spot, or stand still. */
  private directInput(sp: SetPiece, i: number): SimInput {
    const w = this.world;
    const p = w.players[i] as (typeof w.players)[number];
    const out = this.dirIn[i] as SimInput;
    // a throw-in's runner goes once the throw is given the go (Round 8)
    const t = sp.run && sp.run.i === i && sp.goStep >= 0 ? sp.run : sp.targets[i];
    if (!t || p.slide.active || p.knocked > 0 || (i === sp.taker && w.ball.owner === i)) {
      walkInput(p, p.x, p.y, out, false);
      sp.moving[i] = false;
      return out;
    }
    // the taker walks all the way: standing where he was when the kick was given, a step from his place, he used to stay there out of reach of the
    // ball until the restart was given up (seed 11, step 5920: 0.94 m from the ball, his feet reach 0.9)
    const moving = sp.moving[i] === true || i === sp.taker;
    sp.moving[i] = sp.kind === 'kickoff' ? this.kickoffWalk(p, t.x, t.y, out, moving) : walkInput(p, t.x, t.y, out, moving);
    return out;
  }

  /** Is everybody the laws ask to keep away where the laws want him? */
  private allLegal(sp: SetPiece): boolean {
    const ps = this.world.players;
    // a wall of three or more: the attackers keep a metre from it (Law 13)
    const wall = sp.kind === 'freeKick' && sp.wall.length >= 3 ? sp.wall.map((j) => ps[j] as (typeof ps)[number]) : null;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i] as (typeof ps)[number];
      if (!p.active) continue;
      if (shortBy(sp, i, this.teamOf(i), p.x, p.y) > 1e-6) return false;
      if (wall && this.teamOf(i) === sp.team && i !== sp.taker && wallGapShort(wall, p.x, p.y) > 1e-6) return false;
    }
    return true;
  }

  /** A corner waits for its box to fill: most of the players sent to a place (at least four) are within 3 m of it, or `settleSeconds` have gone. Everything else needs no waiting. */
  private settled(sp: SetPiece): boolean {
    if (sp.kind === 'freeKick' && sp.wall.length > 0) {
      // the wall is built: every man of it is at his place, or `FK.wallSettleSeconds` have gone
      if (this.steps - sp.startStep >= Math.round(FK.wallSettleSeconds / SIM.dt)) return true;
      for (const j of sp.wall) {
        const t = sp.targets[j];
        const p = this.world.players[j] as (typeof this.world.players)[number];
        if (t && Math.hypot(p.x - t.x, p.y - t.y) > FK.wallSettleDistance) return false;
      }
      return true;
    }
    if (sp.kind !== 'corner') return true;
    if (this.steps - sp.startStep >= Math.round(RESTART.settleSeconds / SIM.dt)) return true;
    let there = 0;
    let sent = 0;
    for (let i = 0; i < sp.targets.length; i++) {
      const t = sp.targets[i];
      const p = this.world.players[i] as (typeof this.world.players)[number];
      if (!t || i === sp.taker || i % PLAYERS_PER_TEAM === 0 || this.teamOf(i) !== sp.team) continue;
      // only the places in the box count (the rest of the team keeps its shape, which is anywhere)
      if (Math.abs(t.x - sp.side * (SIM.pitch.length / 2)) > 22) continue;
      sent++;
      if (Math.hypot(p.x - t.x, p.y - t.y) < 3) there++;
    }
    return sent === 0 || there >= Math.ceil(sent * 0.7);
  }

  /** One step of a set-up: everybody walks to his place, the taker gets the ball, and when all is clear he plays. */
  private stepSetPiece(inputs: ReadonlyArray<SimInput | null | undefined>, humanInputs: ReadonlyArray<SimInput | null | undefined>): void {
    const sp = this.setPiece as SetPiece;
    const w = this.world;
    const b = w.ball;
    if (this.control?.gate) this.control.gate.open = sp.goStep >= 0;
    const given = this.control ? this.control.apply(this, inputs, humanInputs) : inputs;
    const aimedKind = sp.kind === 'penalty' || sp.kind === 'freeKick';
    const humanTaker = this.control ? this.control.humanOf(sp.taker) : -1;
    // a penalty or a free kick: the aim mark, and the computer taker's scripted shot (null: the ordinary taker logic, or a person's own input)
    const scripted = aimedKind ? this.aimStep(sp, given, humanInputs, humanTaker) : null;
    if (this.keeperWatch) this.watchKeeper(given, humanInputs);
    const watch = this.keeperWatch;
    const brainTakes = sp.goStep >= 0 && this.brains !== null;
    for (let i = 0; i < 2 * PLAYERS_PER_TEAM; i++) {
      const g = given[i];
      // a human's taker is walked to the ball by the match until he has it (his stick is his own once he stands at the ball)
      const walked = i === sp.taker && sp.readyStep < 0 && this.control !== null && this.control.humanOf(i) >= 0;
      if (i === sp.taker && scripted) this.plan[i] = scripted;
      else if (watch && watch.kickSeen && i === watch.keeper && watch.human < 0 && this.brains) this.plan[i] = null; // a computer keeper reads the shot
      else if (watch && i === watch.keeper && watch.human >= 0 && !watch.dived) this.plan[i] = this.directInput(sp, i); // a person's keeper is walked to his line and stays there
      else if (g != null && !walked) this.plan[i] = g;
      else if (i === sp.taker && brainTakes) this.plan[i] = null;
      else this.plan[i] = this.directInput(sp, i);
    }
    w.step(this.brains ? this.brains.step(this, this.plan) : this.plan);
    this.steps++;
    b.outTimer = 0;
    // a goal kick is a placed ball kicked off the ground: the keeper who walks to it does not take it in his hands (Round 7)
    if (sp.kind === 'goalKick' && b.owner === sp.taker) (w.players[sp.taker] as Player).keeper.holding = false;

    const k = w.lastKick;
    const played = k.step >= 0 && k.step === w.steps - 1 ? k.player : -1;
    const taker = w.players[sp.taker] as (typeof w.players)[number];
    // the penalty's kick has begun: the keeper may guess (a computer's) or dive (a person's, see `watchKeeper`)
    if (watch && !watch.kickSeen && (taker.kick.active || played >= 0)) {
      watch.kickSeen = true;
      watch.until = this.steps + Math.round(FK.watchSeconds / SIM.dt);
      if (watch.human < 0) this.guessDive(watch.keeper);
    }
    if (sp.readyStep < 0 && b.owner === sp.taker) sp.readyStep = this.steps;
    const elapsed = this.steps - sp.startStep;
    if (sp.goStep < 0 && sp.readyStep >= 0) {
      const legal = this.allLegal(sp);
      const settled = this.settled(sp);
      const wait = aimedKind ? RESTART.fkLegalWaitSeconds : RESTART.legalWaitSeconds;
      if (settled && (legal || sp.quick || this.steps - sp.readyStep >= Math.round(wait / SIM.dt))) {
        sp.goStep = this.steps;
        sp.legalAtGo = legal;
        if (this.control?.gate) this.control.gate.open = true;
        this.brains?.thinkAgain();
      }
    }

    if (sp.goStep >= 0 && sp.kind === 'droppedBall') return this.endSetPiece('taken');
    if (played >= 0) return this.endSetPiece(sp.goStep >= 0 && played === sp.taker ? 'taken' : 'abandoned');
    const countdown = sp.kind === 'throwIn' || sp.kind === 'goalKick';
    if (sp.goStep >= 0) {
      const after = this.steps - sp.goStep;
      if (countdown && after >= Math.round(RESTART.countdownSeconds / SIM.dt)) return this.lateRestart(sp);
      const grace = humanTaker >= 0 && aimedKind ? RESTART.humanGraceSeconds : aimedKind ? RESTART.fkGraceSeconds : RESTART.graceSeconds;
      if (!countdown && after >= Math.round(grace / SIM.dt)) return this.endSetPiece('abandoned');
    } else if (elapsed >= Math.round(RESTART.maxSetupSeconds / SIM.dt)) return this.endSetPiece('abandoned');
  }

  // ------------------------------------------------------------------ free kicks and penalties (Milestone 4, step 3)

  /** The unit direction from the taker's kick spot to the aim mark, without the aim error (what he faces while he aims). */
  private markDirection(taker: number): { x: number; y: number } {
    const aim = this.aim as AimState;
    const w = this.world;
    const p = w.players[taker] as (typeof w.players)[number];
    const goalX = aim.goalSide * (SIM.pitch.length / 2);
    const a = aimFrom({ x: p.x, y: p.y, heading: p.heading, speed: 0, strongFoot: p.strongFoot, shotMax: w.bodyOf(p).shotMax }, 'shoot', goalX, aim.y);
    return { x: a.dx, y: a.dy };
  }

  /**
   * The taker lets go of Shoot on this step: the shot is struck at the aim mark with the power the hold gave, plus the aim error and the
   * curl of a twist. Puts the direction on the stick it gives the world and the loft and curl into the world's one-step hook.
   */
  private armAimedShot(taker: number, input: SimInput, errorScale = 1): void {
    const aim = this.aim as AimState;
    const w = this.world;
    const p = w.players[taker] as (typeof w.players)[number];
    const power = Math.min(1, p.hold.shoot / SIM.kick.shootHold);
    const goalX = aim.goalSide * (SIM.pitch.length / 2);
    const body = { x: p.x, y: p.y, heading: p.heading, speed: 0, strongFoot: p.strongFoot, shotMax: w.bodyOf(p).shotMax };
    const sigma = errorScale * aimSigma(p.ratings.shooting ?? AI.error.defaultRating, power, Math.hypot(goalX - p.x, p.y), p.stamina);
    const shot = planAimedShot(body, goalX, aim.y, aim.z, power, sigma, this.setPieceRng, aim.curl());
    input.x = shot.dx * 0.5;
    input.y = shot.dy * 0.5;
    input.sprint = 0;
    input.close = 0;
    w.aimPlayer = taker;
    w.aimVz = shot.vz;
    w.aimCurl = shot.curl;
    this.lastAimShot = { ...shot, step: this.steps, taker, power };
  }

  /**
   * The aim for this step. A person (his phone's tilt, or his stick): the mark follows it, he faces it, and when he lets go of Shoot the
   * shot is struck at it. Returns null: his own (changed) input goes to the world. The computer taker: once he has the ball and all is
   * clear he plans his shot (`planTakerShot`; a pass, for a free kick, goes to the ordinary taker logic and null comes back), puts the mark
   * where he wants it, and returns the input that holds Shoot for his power and lets go.
   */
  private aimStep(sp: SetPiece, given: ReadonlyArray<SimInput | null | undefined>, humanInputs: ReadonlyArray<SimInput | null | undefined>, h: number): SimInput | null {
    const w = this.world;
    const taker = sp.taker;
    const tp = w.players[taker] as (typeof w.players)[number];
    if (h >= 0) {
      const built = given[taker];
      if (!this.aim || !built) return null;
      // another button in use (a pass): the mark is left where it is and his stick is his own
      const other = built.pass || built.through || built.long || tp.prev.pass || tp.prev.through || tp.prev.long;
      if (other || sp.readyStep < 0) return null;
      this.aim.update(humanInputs[h] ?? NO_INPUT, SIM.dt);
      const d = this.markDirection(taker);
      built.x = d.x * 0.3;
      built.y = d.y * 0.3;
      built.sprint = 0;
      built.close = 0;
      if (tp.prev.shoot && !built.shoot && w.canKick(taker, 'shoot')) this.armAimedShot(taker, built);
      return null;
    }
    // the computer's taker
    if (sp.goStep < 0 || w.ball.owner !== taker) return null;
    const kp = this.kickPlan;
    if (!kp.decided) {
      kp.decided = true;
      const wallPts = sp.wall.map((j) => ({ x: (w.players[j] as (typeof w.players)[number]).x, y: (w.players[j] as (typeof w.players)[number]).y }));
      kp.shot = sp.kind === 'freeKick' && !sp.direct ? null : planTakerShot(this, this.setPieceRng, sp.kind as 'freeKick' | 'penalty', taker, this.attackDir[sp.team] as -1 | 1, wallPts);
      if (kp.shot) {
        this.aim = new AimState(sp.kind as 'freeKick' | 'penalty', taker, this.attackDir[sp.team] as -1 | 1);
        this.aim.set(kp.shot.lateral, kp.shot.z);
        kp.holdLeft = kp.shot.steps;
      }
    }
    if (!kp.shot || !this.aim) return null;
    const si = this.scriptIn;
    si.x = si.y = 0;
    si.pass = si.shoot = si.through = si.long = false;
    si.sprint = si.close = 0;
    const d = this.markDirection(taker);
    si.x = d.x * 0.3;
    si.y = d.y * 0.3;
    if (kp.holdLeft > 0) {
      si.shoot = true;
      kp.holdLeft--;
    } else if (!kp.released) {
      kp.released = true;
      if (tp.prev.shoot && w.canKick(taker, 'shoot')) this.armAimedShot(taker, si, sp.kind === 'freeKick' ? FREEKICK.errorScale : 1);
    }
    return si;
  }

  /** A computer penalty keeper's guess, at the moment the kick begins: sometimes he commits to a side before he can have seen the ball. */
  private guessDive(keeper: number): void {
    const g = keeperGuess(this.setPieceRng, this.levels[this.teamOf(keeper)]);
    if (g === 0) return;
    const w = this.world;
    const k = w.players[keeper] as (typeof w.players)[number];
    // his right is +y at the goal on +x (he faces -x) and -y at the other
    w.keeperDive(keeper, k.x, k.y + g * k.keeper.side * SIM.keeper.diveRange, FREEKICK.guessZ, FREEKICK.guessDown);
  }

  /**
   * A person who is the penalty's goalkeeper: he stays on his line (stick and buttons do nothing), and a quick tilt to the left or right (as the kicker's camera sees them, `FK.diveView`) once
   * the kick has begun is the dive (his phone tilted `FK.diveTilt` degrees from neutral, or turned `FK.diveRate` degrees a second; without a
   * phone's tilt the stick, left or right, in his own view). Tilting forward sends him high, back low. The watch ends `FK.watchSeconds` after the kick.
   */
  private watchKeeper(given: ReadonlyArray<SimInput | null | undefined>, humanInputs: ReadonlyArray<SimInput | null | undefined>): void {
    const wk = this.keeperWatch;
    if (!wk || wk.human < 0) return;
    const w = this.world;
    const k = w.players[wk.keeper] as (typeof w.players)[number];
    const g = given[wk.keeper];
    if (g) {
      if (!wk.dived) {
        g.x = 0;
        g.y = 0;
        g.sprint = 0;
        g.close = 0;
      }
      g.pass = g.shoot = g.through = g.long = false;
    }
    const hin = humanInputs[wk.human] ?? NO_INPUT;
    const t = hin.aim;
    let side = 0;
    let up = 0;
    if (t) {
      const rate = (t.x - wk.prevAimX) / SIM.dt;
      wk.prevAimX = t.x;
      if (Math.abs(t.x) >= FK.diveTilt) side = Math.sign(t.x);
      else if (Math.abs(rate) >= FK.diveRate) side = Math.sign(rate);
      up = t.y;
    } else if (Math.abs(hin.x) >= FK.diveStick) {
      side = Math.sign(hin.x);
      up = hin.y * FK.fullUpTilt;
    }
    if (side === 0 || !wk.kickSeen || wk.dived || k.keeper.mode !== 'ready') return;
    wk.dived = true;
    const tz = clamp(FREEKICK.guessZ + (up / FK.fullUpTilt) * 1.0, 0.3, SIM.goal.height);
    w.keeperDive(wk.keeper, k.x, k.y + side * FK.diveView * k.keeper.side * SIM.keeper.diveRange, tz, FREEKICK.guessDown);
  }

  /** The keeper's watch is over (the shot is dealt with): control moves on by the usual rules. */
  private endWatch(): void {
    const wk = this.keeperWatch;
    this.keeperWatch = null;
    if (!this.control) return;
    this.control.hold = false;
    if (wk && wk.human >= 0) this.control.refocus(this);
  }

  /** Every step in open play: the penalty's watch ends when the time is up or somebody has the ball. */
  private tickWatch(): void {
    const wk = this.keeperWatch;
    if (!wk || !wk.kickSeen || this.setPiece) return;
    if (this.steps >= wk.until || this.world.ball.owner >= 0) this.endWatch();
  }

  /** The restart is over: the lock goes, control moves again, and play is on. `taken`: the taker played the ball (a goal directly from it may be disallowed). */
  private endSetPiece(outcome: 'taken' | 'abandoned' | 'late'): void {
    const sp = this.setPiece as SetPiece;
    const w = this.world;
    sp.outcome = outcome;
    // a set-up that took longer than a few seconds adds the rest to the half
    const took = (this.steps - sp.startStep) * SIM.dt;
    if (took > ADDED.setupGrace) this.squads.added.add(this.half, (took - ADDED.setupGrace) * this.clockSpeed);
    if (outcome === 'taken') {
      sp.takenStep = this.steps;
      this.lastEvents.taken = sp.kind;
    }
    sp.targets = [];
    this.clearSetPiece();
    this.state = 'play';
    this.wasOut = false;
    w.ball.outTimer = 0;
    this.direct = outcome === 'taken' && sp.kind !== 'droppedBall' ? { kind: sp.kind, taker: sp.taker, team: sp.team, indirect: sp.kind === 'freeKick' && !sp.direct } : null;
    // nobody is offside directly from a throw-in, a goal kick or a corner: the taker's kick starts no judgement
    this.offsideWatch.clear(w);
    this.brains?.resume();
    // a penalty's person-goalkeeper stays his until the shot is dealt with
    if (this.keeperWatch && this.control) {
      if (outcome === 'taken' && this.keeperWatch.human >= 0) this.control.hold = true;
      else this.endWatch();
    }
  }

  /** The countdown ran out with the taker ready: a throw-in goes to the opponents, a goal kick gives them a corner. */
  private lateRestart(sp: SetPiece): void {
    const opp = (sp.team === 0 ? 1 : 0) as 0 | 1;
    this.endSetPiece('late');
    if (sp.kind === 'throwIn') this.beginSetPiece('throwIn', opp, sp.x, sp.y, 0, sp.cornerSide, 'late');
    else {
      const c = cornerFor(opp, sp.side as -1 | 1, sp.cornerSide);
      this.beginSetPiece('corner', opp, c.x, c.y, c.side, c.cornerSide, 'late');
    }
  }

  /** Drops whatever is set up: the lock on the ball, the control lock and the set-up itself. */
  private clearSetPiece(): void {
    this.kickoffSp = null;
    this.world.clearRestartLock();
    this.control?.endRestart();
    this.setPiece = null;
    this.aim = null;
  }

  /**
   * No goal directly from a throw-in, and none into the taker's own goal from a goal kick or a corner (Laws 15, 16, 17): while nobody
   * else has touched the ball, the goal is taken back. Into the opponents' goal from a throw-in: a goal kick for the defenders; into his
   * own: a corner for the opponents. Returns true when the goal was disallowed (the restart is set up).
   */
  private disallowDirectGoal(): boolean {
    const d = this.direct;
    if (!d) return false;
    const side = this.world.ball.inNet;
    if (side === 0) return false;
    const attackers = (this.attackDir[0] === side ? 0 : 1) as 0 | 1;
    const ownGoal = attackers !== d.team;
    if (!(d.kind === 'throwIn' || ownGoal || d.indirect)) return false;
    const y = this.world.ball.y;
    this.world.undoGoal();
    this.direct = null;
    const r = ownGoal ? cornerFor(attackers, side, y < 0 ? -1 : 1) : goalKickFor((attackers === 0 ? 1 : 0) as 0 | 1, side, y);
    this.beginSetPiece(r.kind, r.team, r.x, r.y, r.side, r.cornerSide, 'noDirectGoal');
    return true;
  }

  /**
   * Round 7: a goalkeeper never throws or rolls the ball out by hand. With the ball in his hands, a Pass or a Through pressed (the computer's
   * or a person's) is first the ball put down at his feet: he plays it along the ground with his foot, and from then on it is an ordinary
   * ball at his feet (no more hands, no 8-second count; an opponent may challenge for it, which is why the computer only plays short when
   * nobody is near). Long and Shoot stay a kick out of his hands (the ball is dropped onto the foot as he kicks: a volley or half-volley).
   * A goal kick is a placed ball (`stepSetPiece`). Counted in `keeperPutDowns`.
   */
  private keeperPutDown(inputs: ReadonlyArray<SimInput | null | undefined>): void {
    if (!this.keepers) return;
    const w = this.world;
    const o = w.ball.owner;
    if (o < 0 || o % PLAYERS_PER_TEAM !== 0) return;
    const k = w.players[o] as Player;
    if (!k.keeper.holding || k.keeper.mode !== 'ready' || k.kick.active) return;
    const inp = inputs[o];
    if (!inp || !(inp.pass || inp.through)) return;
    k.keeper.holding = false;
    this.keeperPutDowns++;
  }

  /** The 8-second rule (2026/27): a keeper who has held the ball in his hands in open play for more than 8 seconds concedes a corner. */
  private watchKeeperHold(): void {
    if (!this.keepers || this.restarts !== 'laws') return;
    const w = this.world;
    for (let t = 0; t < 2; t++) {
      const gk = w.players[t * PLAYERS_PER_TEAM] as (typeof w.players)[number];
      const held = gk.keeper.side !== 0 && gk.keeper.holding && w.ball.owner === t * PLAYERS_PER_TEAM ? (this.keeperHold[t] as number) + 1 : 0;
      this.keeperHold[t] = held;
      if (held > Math.round(RESTART.keeperHoldSeconds / SIM.dt)) {
        const opp = (t === 0 ? 1 : 0) as 0 | 1;
        const c = cornerFor(opp, gk.keeper.side as -1 | 1, w.ball.y < 0 ? -1 : 1);
        this.beginSetPiece('corner', opp, c.x, c.y, c.side, c.cornerSide, 'keeperHold');
        return;
      }
    }
  }

  /** The formation's position name for a player index (for the screen and the tests). */
  positionOf(index: number): string {
    const team = this.teams[this.teamOf(index)]!;
    return FORMATION_SLOTS[team.formation][index % PLAYERS_PER_TEAM] as string;
  }

  /** Plain copy of everything that changes, for the tests. */
  snapshot() {
    return {
      steps: this.steps,
      half: this.half,
      stepInHalf: this.stepInHalf,
      state: this.state,
      clock: this.clock,
      score: [this.score[0], this.score[1]] as [number, number],
      attackDir: [this.attackDir[0], this.attackDir[1]] as [number, number],
      kickoffTeam: this.kickoffTeam,
      rngState: this.rng.state,
      events: { ...this.lastEvents },
      offside: { on: this.offsideOn, lines: [offsideLine(this.world, 0, this.attackDir[0] as number).x, offsideLine(this.world, 1, this.attackDir[1] as number).x] as [number, number], flagged: this.offsideWatch.flaggedList(), judgements: this.offsideWatch.judgements, called: this.offsideCount },
      referee: { fouls: this.foulCount, clean: this.cleanChallenges, yellows: this.yellowCards.slice(), reds: this.redCards.slice() },
      /** The aim mark of a penalty or free kick being aimed (null otherwise): where it is across and up the goal, and whether the phone's tilt moves it. */
      aim: this.aim ? this.aim.snapshot(this.world.players[this.aim.taker]?.power ?? 0) : null,
      /** Added time (Milestone 4, step 5): the whole minutes the half runs on for (the "+N" of the display), whether regular time is over, and the match seconds lost in each half. */
      added: { minutes: this.addedMinutes, inAddedTime: this.inAddedTime, lost: [this.squads.added.lost[0], this.squads.added.lost[1]] as [number, number] },
      /** Who is on the pitch (Milestone 4, steps 5 and 6): the men sent off, the changes made, the windows used, and each place's team-file index (-1 empty). */
      squads: {
        onPitch: [this.squads.roster[0].slice(), this.squads.roster[1].slice()],
        sentOff: this.squads.dismissals.map((d) => ({ team: d.team, roster: d.roster, step: d.step })),
        changes: [this.squads.book.changes[0], this.squads.book.changes[1]] as [number, number],
        windows: [this.squads.book.windows[0], this.squads.book.windows[1]] as [number, number],
        queued: [this.squads.book.queue[0].length, this.squads.book.queue[1].length] as [number, number],
        leaving: this.squads.departures.length,
      },
      setPiece: this.setPiece ? { kind: this.setPiece.kind, team: this.setPiece.team, taker: this.setPiece.taker, startStep: this.setPiece.startStep, readyStep: this.setPiece.readyStep, goStep: this.setPiece.goStep, direct: this.setPiece.direct, quick: this.setPiece.quick, wall: this.setPiece.wall.slice() } : null,
      setPieces: this.setPieceLog.length,
      world: this.world.snapshot(),
      controlled: this.control ? this.control.snapshot() : [],
      /** For each human, who a Pass, Through and Long would go to now (player index, -1 none): the drawing marks that player. */
      passPreview: this.control ? this.control.previewSnapshot() : [],
    };
  }
}
