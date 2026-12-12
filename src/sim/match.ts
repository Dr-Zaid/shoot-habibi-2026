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
import { Brains, type Difficulty } from './ai';
import { FORMATIONS } from './formations';
import { HumanControl, type HumanSeat } from './human';
import { Rng } from './rng';
import { World, type PlayerSpec, type SimInput } from './world';

export const PLAYERS_PER_TEAM = STARTERS;
export const HALF_MINUTES_OPTIONS = [3, 5, 8] as const;
export type HalfMinutes = (typeof HALF_MINUTES_OPTIONS)[number];

/** A match is 90 minutes: 45 per half, however long the half takes in real time. */
const MATCH_MINUTES_PER_HALF = 45;
/** How far from the touchline or the goal line the stand-in restart puts the ball, and how close a player may stand to it. */
const RESTART_INSET = 0.5;
const RESTART_CLEARANCE = 1.5;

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
}

/** 'play': the ball is live. 'goal': the ball is in the net and the goal is shown, until the restart. 'fullTime': over; `step` does nothing. */
export type MatchState = 'play' | 'goal' | 'fullTime';

/** What happened on the last step. */
export interface MatchEvents {
  /** The team that scored on this step, or -1. */
  goal: -1 | 0 | 1;
  /** The first half ended on this step: the sides changed ends and the other team kicked off. */
  halfTime: boolean;
  fullTime: boolean;
  /** A restart was set up on this step: the kick-off after a goal or at the start of a half, or the stand-in restart after the ball went out. */
  restart: 'kickoff' | 'outOfPlay' | null;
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
  /** Step 3's ball play is on (see `MatchOptions.ballPlay`). */
  readonly ballPlay: boolean;
  /** The two goalkeepers have hands, dives and a hold (step 4): on when the match is built with `brains` and `ballPlay`. */
  readonly keepers: boolean;
  /** The humans' control (step 6): who each controls, the switching rules and the pass assist. Null when nobody plays. */
  readonly control: HumanControl | null;
  readonly lastEvents: MatchEvents = { goal: -1, halfTime: false, fullTime: false, restart: null };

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
  private concedingTeam: 0 | 1 = 0;
  /** True while the ball is outside the lines; where it went out and which team touched it last then. */
  private wasOut = false;
  private outX = 0;
  private outY = 0;
  private outTouchTeam: 0 | 1 = 0;

  constructor(home: Team, away: Team, opts: MatchOptions = {}) {
    const halfMinutes = opts.halfMinutes ?? 5;
    if (!HALF_MINUTES_OPTIONS.includes(halfMinutes)) throw new Error(`halfMinutes must be one of ${HALF_MINUTES_OPTIONS.join(', ')}, got ${String(halfMinutes)}`);
    this.halfMinutes = halfMinutes;
    this.difficulty = opts.difficulty ?? 'normal';
    const brains = opts.brains ?? true;
    this.ballPlay = opts.ballPlay ?? true;
    this.keepers = brains && this.ballPlay;
    this.halfSteps = Math.round((halfMinutes * 60) / SIM.dt);
    this.teams = [home, away];
    this.rng = new Rng(opts.seed ?? 1);
    this.control = opts.humans && opts.humans.length > 0 ? new HumanControl(opts.humans, opts.seed ?? 1) : null;
    this.keeperSeeds = new Rng(((opts.seed ?? 1) ^ 0x5bd1e995) >>> 0);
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
    const inHalf = Math.floor((this.stepInHalf * MATCH_MINUTES_PER_HALF * 60) / this.halfSteps);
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
    if (this.state === 'fullTime') return;

    const given = this.control ? this.control.apply(this, inputs, humanInputs) : inputs;
    this.world.step(this.brains ? this.brains.step(this, given) : given);
    this.steps++;

    if (this.state === 'play') {
      if (this.world.lastEvents.goal > 0) this.scored();
      else this.watchBall();
    } else if (this.state === 'goal') {
      this.restartIn--;
      if (this.restartIn <= 0) this.setUpKickoff(this.concedingTeam);
    }

    this.stepInHalf++;
    if (this.stepInHalf >= this.halfSteps) {
      if (this.half === 1) {
        this.half = 2;
        this.stepInHalf = 0;
        this.attackDir[0] = -1;
        this.attackDir[1] = 1;
        this.setUpKickoff(this.firstKickoffTeam === 0 ? 1 : 0);
        ev.halfTime = true;
      } else {
        this.state = 'fullTime';
        ev.fullTime = true;
      }
    }
  }

  /** A goal: the team attacking the end the ball is in scores (an own goal counts for the other side). The conceding side kicks off. */
  private scored(): void {
    const side = this.world.ball.inNet;
    const scorer: 0 | 1 = this.attackDir[0] === side ? 0 : 1;
    this.score[scorer]++;
    this.concedingTeam = scorer === 0 ? 1 : 0;
    this.state = 'goal';
    this.restartIn = Math.max(1, Math.round(SIM.ball.goalResetSeconds / SIM.dt));
    this.lastEvents.goal = scorer;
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
      this.outX = b.x;
      this.outY = b.y;
      this.outTouchTeam = b.lastTouch >= 0 ? this.teamOf(b.lastTouch) : this.kickoffTeam;
    }
    if (b.outTimer >= SIM.ball.outOfPlaySeconds - 1e-6) {
      this.wasOut = false;
      this.restartOutOfPlay();
    }
  }

  private restartOutOfPlay(): void {
    const w = this.world;
    const half = { x: SIM.pitch.length / 2 - RESTART_INSET, y: SIM.pitch.width / 2 - RESTART_INSET };
    const sx = Math.min(half.x, Math.max(-half.x, this.outX));
    const sy = Math.min(half.y, Math.max(-half.y, this.outY));
    const team: 0 | 1 = this.outTouchTeam === 0 ? 1 : 0;
    w.placeBall(sx, sy);

    // the nearest outfield player of that team takes it, standing just outside the spot, facing into the pitch
    let taker = -1;
    let best = Infinity;
    for (let slot = 1; slot < PLAYERS_PER_TEAM; slot++) {
      const i = team * PLAYERS_PER_TEAM + slot;
      const p = w.players[i]!;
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
      if (i === taker) return;
      const dx = p.x - sx;
      const dy = p.y - sy;
      const d = Math.hypot(dx, dy);
      if (d >= RESTART_CLEARANCE) return;
      const ux = d < 1e-6 ? -ix : dx / d;
      const uy = d < 1e-6 ? -iy : dy / d;
      w.placePlayer(i, sx + ux * RESTART_CLEARANCE, sy + uy * RESTART_CLEARANCE, p.heading);
    });
    this.state = 'play';
    this.lastEvents.restart = 'outOfPlay';
    this.control?.refocus(this);
  }

  /** Kick-off: the ball on the centre spot, both teams in the 4-4-2 shape in their own halves, the kicking team's forwards at the ball. */
  private setUpKickoff(team: 0 | 1): void {
    const w = this.world;
    this.kickoffTeam = team;
    this.state = 'play';
    this.wasOut = false;
    w.placeBall(0, 0);
    for (let t = 0; t < 2; t++) {
      const dir = this.attackDir[t] as number;
      const shape = FORMATIONS[this.teams[t]!.formation];
      for (let slot = 0; slot < PLAYERS_PER_TEAM; slot++) {
        let spot = shape.kickoff[slot]!;
        if (t === team) {
          const taker = shape.kickoffTaker.find(([s]) => s === slot);
          if (taker) spot = taker[1];
        }
        w.placePlayer(t * PLAYERS_PER_TEAM + slot, spot.x * dir, spot.y * dir, dir > 0 ? 0 : Math.PI);
      }
    }
    if (this.keepers) {
      // each keeper stands in his goal for this half (the sides change at half-time), with his own random numbers: a second generator
      // made from the match's seed (so it never draws from the match's own sequence, which the brains and the other tests rely on)
      for (let t = 0; t < 2; t++) w.setKeeper(t * PLAYERS_PER_TEAM, (-(this.attackDir[t] as number)) as -1 | 1, this.keeperSeeds.int(0x7fffffff));
    }
    this.lastEvents.restart = 'kickoff';
    this.brains?.kickoff(team);
    this.control?.refocus(this);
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
      world: this.world.snapshot(),
      controlled: this.control ? this.control.snapshot() : [],
    };
  }
}
