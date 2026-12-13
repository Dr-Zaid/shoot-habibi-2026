/**
 * The lesson: run, pass, shoot, tackle, each learned by doing it once, on the practice pitch. About half a minute. Pure: it places the men,
 * plays the two helpers and says when a step is done; the page draws the words (screens/lesson.ts) and the pitch.
 *
 * Every step starts from the same simple picture: you are on the left, you go right. A try that goes wrong is simply set up again.
 */
import { SIM } from '../../sim/config';
import { NO_INPUT, World, type SimInput } from '../../sim/world';

export const LESSON_STEPS = ['run', 'pass', 'shoot', 'tackle'] as const;
export type LessonStep = (typeof LESSON_STEPS)[number];

/** You, the opponent (red) and the teammate. */
const YOU = 0;
const OPPONENT = 1;
const MATE = 2;

/** Seconds the praise stays before the next step, and before a try that went nowhere is set up again. */
const PRAISE = 1.1;
const GIVE_UP = 3.2;
const SPRINT_FOR = 0.45;
/**
 * The tackle step (finding 12): a beginner wins the ball in a few seconds. A tap of Tackle this close to the carrier (m, centre to centre) wins
 * it, a little further than a match allows; the carrier walks slowly at you; a miss is set up again at once, with a hint.
 */
export const TACKLE_HELP_REACH = 2.6;
const OPPONENT_WALK = 0.3;
/** Seconds the hint stays before a missed tackle is set up again. */
const MISS_PAUSE = 0.9;

export class Lesson {
  readonly world = new World([
    { team: 0, x: 8, y: 0, heading: 0 },
    { team: 1, x: 40, y: 20, heading: Math.PI },
    { team: 0, x: 30, y: 10, heading: Math.PI },
  ]);
  index = 0;
  /** The step is done: the praise is showing. */
  good = false;
  finished = false;
  /** Running to the ball went without a sprint: ask for it. */
  needSprint = false;
  /** A tackle went wrong (pressed too far away, or he walked past): the card says how to do it. Stays until the step is done. */
  missed = false;
  /** Set when the men were put in new places, so the drawing cuts instead of sliding. The page reads and clears it. */
  moved = true;
  private clock = 0;
  private sprinted = 0;
  private kickedAt = -1;
  private seenKick = -1;
  /** The Tackle button was down on the last step (a tap is the step it goes down). */
  private tackleWas = false;
  /** When the miss being shown happened (lesson clock), or -1. */
  private missAt = -1;

  constructor() {
    this.world.autoRestart = false;
    this.setUp();
  }

  get step(): LessonStep {
    return LESSON_STEPS[Math.min(this.index, LESSON_STEPS.length - 1)]!;
  }

  private setUp(): void {
    const w = this.world;
    this.clock = 0;
    this.kickedAt = -1;
    this.missAt = -1;
    this.seenKick = w.lastKick.step;
    this.moved = true;
    const put = (you: number, ball: number, opponent: number | null, mate: number | null): void => {
      w.setActive(YOU, true);
      w.setActive(OPPONENT, opponent !== null);
      w.setActive(MATE, mate !== null);
      w.placePlayer(YOU, you, 0, 0);
      w.placePlayer(OPPONENT, opponent ?? 40, opponent === null ? 30 : 0, Math.PI);
      w.placePlayer(MATE, mate ?? 40, mate === null ? -30 : 0, Math.PI);
      w.placeBall(ball, 0);
    };
    switch (this.step) {
      case 'run':
        put(8, 24, null, null);
        break;
      case 'pass':
        put(14, 14.5, null, 27);
        break;
      case 'shoot':
        put(37, 37.5, null, null);
        break;
      case 'tackle':
        put(19, 26.5, 27, null);
        break;
    }
  }

  /** The three men's inputs for the next simulation step: yours, and the two helpers'. */
  inputs(you: SimInput | null): SimInput[] {
    const walking = this.step === 'tackle' && !this.good && this.missAt < 0;
    const opponent = walking ? { ...NO_INPUT, x: -OPPONENT_WALK } : { ...NO_INPUT };
    return [you ?? { ...NO_INPUT }, opponent, { ...NO_INPUT }];
  }

  /** Call after every simulation step. */
  after(you: SimInput | null): void {
    if (this.finished) return;
    const w = this.world;
    const p = w.players[YOU]!;
    const b = w.ball;
    this.clock += SIM.dt;
    if (this.good) {
      if (this.clock < PRAISE + (this.step === 'shoot' ? 0.7 : 0)) return;
      this.good = false;
      this.index++;
      if (this.index >= LESSON_STEPS.length) this.finished = true;
      else this.setUp();
      return;
    }
    const kicked = w.lastKick.step !== this.seenKick && w.lastKick.player === YOU ? w.lastKick.kind : null;
    if (kicked !== null && this.kickedAt < 0) this.kickedAt = this.clock;
    const waited = this.kickedAt >= 0 ? this.clock - this.kickedAt : 0;
    switch (this.step) {
      case 'run':
        if (you && you.sprint > 0.5 && Math.hypot(you.x, you.y) > 0.5) this.sprinted += SIM.dt;
        this.needSprint = b.owner === YOU && this.sprinted < SPRINT_FOR;
        if (b.owner === YOU && this.sprinted >= SPRINT_FOR) this.done();
        // the goal line is near and he still jogs: from the start again, the words already say sprint
        else if (p.x > 46 || Math.abs(p.y) > 30) this.setUp();
        break;
      case 'pass':
        if (b.owner === MATE) this.done();
        else if (waited > GIVE_UP || Math.hypot(p.x - 14, p.y) > 26) this.setUp();
        break;
      case 'shoot':
        if (kicked === 'shoot') this.done();
        else if (waited > GIVE_UP || Math.hypot(p.x - 37, p.y) > 24 || (b.owner < 0 && this.clock > 12)) this.setUp();
        break;
      case 'tackle': {
        const o = w.players[OPPONENT]!;
        const tap = !!you?.shoot && !this.tackleWas;
        this.tackleWas = !!you?.shoot;
        if (b.owner === YOU) {
          this.done();
          break;
        }
        if (this.missAt >= 0) {
          if (this.clock - this.missAt >= MISS_PAUSE) this.setUp();
          break;
        }
        const near = Math.hypot(b.x - p.x, b.y - p.y);
        if (tap && b.owner === OPPONENT && near <= TACKLE_HELP_REACH) {
          // the lesson's help: the ball comes loose at his feet and he takes it, as a tackle in a match does a little closer
          w.placeBall(p.x + (b.x - p.x) * 0.25, p.y + (b.y - p.y) * 0.25);
          break;
        }
        // too early: the hint ("Closer!"), and he keeps coming, so the next tap can win it
        if (tap && near > TACKLE_HELP_REACH) this.missed = true;
        // he walked past: the hint, and the same picture again in a moment
        if (o.x < p.x - 1.5 || o.x < -6) {
          this.missed = true;
          this.missAt = this.clock;
        }
        break;
      }
    }
  }

  private done(): void {
    this.good = true;
    this.needSprint = false;
    this.missed = false;
    this.clock = 0;
  }
}
