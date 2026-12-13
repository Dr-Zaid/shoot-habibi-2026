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
  /** Set when the men were put in new places, so the drawing cuts instead of sliding. The page reads and clears it. */
  moved = true;
  private clock = 0;
  private sprinted = 0;
  private kickedAt = -1;
  private seenKick = -1;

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
        put(16, 28.5, 29, null);
        break;
    }
  }

  /** The three men's inputs for the next simulation step: yours, and the two helpers'. */
  inputs(you: SimInput | null): SimInput[] {
    const opponent = this.step === 'tackle' && !this.good ? { ...NO_INPUT, x: -0.45 } : { ...NO_INPUT };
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
      case 'tackle':
        if (b.owner === YOU) this.done();
        else if (w.players[OPPONENT]!.x < -6 || (kicked !== null && waited > GIVE_UP)) this.setUp();
        break;
    }
  }

  private done(): void {
    this.good = true;
    this.needSprint = false;
    this.clock = 0;
  }
}
