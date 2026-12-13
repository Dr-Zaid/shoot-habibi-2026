/**
 * The computer players of a match: one team brain per side and one player brain for each of the 22. They act only by
 * producing a SimInput per player per step. Deterministic: the only random numbers come from the generator they are given
 * (the match's own), drawn in a fixed order.
 */
import { STARTERS } from '../../data/team';
import type { Rng } from '../rng';
import type { SimInput } from '../world';
import { airAct } from './air';
import { applyBall } from './ball';
import { defenceOf } from './defend';
import { keeperAct } from './keeper';
import { limitedTarget } from './onside';
import { decide, steer } from './player';
import { blankInput } from './steer';
import { TeamBrain, type AiMatch, type HumanInputs } from './team';
import { AI } from './tuning';

export { AI, DIFFICULTIES, DIFFICULTY, type Difficulty } from './tuning';
export type { AiMatch, HumanInputs, PlayerState } from './team';
export { TeamBrain, PlayerBrain } from './team';

const t2 = (i: number) => (i < STARTERS ? 0 : 1);

export class Brains {
  readonly teams: readonly [TeamBrain, TeamBrain];
  /** The team in its attacking phase: the one whose player had the ball last. */
  possTeam: 0 | 1;
  /** Every player's input for this step (the computer's own, or the human's where one is given). */
  private readonly merged: Array<SimInput | null | undefined> = [];
  private readonly own: SimInput[] = [];
  private everything = true;
  /** Where the ball was when it last moved more than `AI.scrum.radius` (or play restarted), and the step: the scrum timer. */
  private anchorX = 0;
  private anchorY = 0;
  private anchorStep = 0;
  private anchorFresh = true;
  /** How often the ball has changed teams in that place, and the team that had it last. */
  private swaps = 0;
  private anchorSide = -1;
  private readonly rng: Rng;

  constructor(m: AiMatch, rng: Rng) {
    this.rng = rng;
    this.teams = [new TeamBrain(0, m.teams[0].formation, rng), new TeamBrain(1, m.teams[1].formation, rng)];
    this.possTeam = m.kickoffTeam;
    for (let i = 0; i < 2 * STARTERS; i++) {
      this.own.push(blankInput());
      this.merged.push(null);
    }
  }

  /** A restart: the team taking it is in its attacking phase, and everybody thinks again at once. */
  kickoff(team: 0 | 1): void {
    this.possTeam = team;
    this.everything = true;
    this.anchorFresh = true;
    for (const t of this.teams) {
      t.pass = null;
      for (const p of t.players) {
        p.act = null;
        p.hadBall = false;
        p.dive = false;
        p.through = false;
        p.tackleGate = false;
        p.rash = false;
        p.slideSince = -1;
        p.chanceSince = -1;
        p.air = null;
      }
    }
  }

  /** A restart has been taken and play goes on: the scrum timer starts afresh. */
  resume(): void {
    this.anchorFresh = true;
  }

  /** Everybody thinks again on the next step (the taker of a restart is let go). */
  thinkAgain(): void {
    this.everything = true;
  }

  /**
   * One step. Plans the teams and lets each player decide when his turn comes, then steers every player that no human has.
   * Returns the inputs to give the world: a human's where there is one, the computer's otherwise.
   */
  step(m: AiMatch, human: HumanInputs): ReadonlyArray<SimInput | null | undefined> {
    const w = m.world;
    const owner = w.ball.owner;
    if (owner >= 0) this.possTeam = (w.players[owner]!.team === 0 ? 0 : 1) as 0 | 1;
    // the scrum timer (step 5): how long the ball has stayed in one small place in live play, a tackle after tackle with nobody able to get it away
    const b = w.ball;
    if (this.anchorFresh || b.outTimer > 0 || b.inNet !== 0 || Math.hypot(b.x - this.anchorX, b.y - this.anchorY) > AI.scrum.radius) {
      this.anchorX = b.x;
      this.anchorY = b.y;
      this.anchorStep = m.steps;
      this.anchorFresh = false;
      this.swaps = 0;
    }
    if (owner >= 0 && m.steps > 0) {
      const side = owner < STARTERS ? 0 : 1;
      if (this.anchorSide >= 0 && side !== this.anchorSide) this.swaps++;
      this.anchorSide = side;
    }
    for (const t of this.teams) {
      t.scrumSteps = m.steps - this.anchorStep;
      t.scrum = this.swaps >= AI.defend.scrumSwaps;
      t.watch(m);
    }
    const all = this.everything;
    this.everything = false;
    const n = AI.decisionSteps;

    for (let t = 0; t < 2; t++) {
      if (all || (m.steps + t * (n / 2)) % n === 0) (this.teams[t] as TeamBrain).plan(m, this.possTeam, human);
    }
    for (let i = 0; i < 2 * STARTERS; i++) {
      // a man who is off the pitch (sent off, or replaced and not yet on the pitch) does not think
      if (!(w.players[i] as { active: boolean }).active) {
        this.merged[i] = null;
        continue;
      }
      const hi = human[i];
      if (hi != null) {
        this.merged[i] = hi;
        continue;
      }
      const team = this.teams[i < STARTERS ? 0 : 1] as TeamBrain;
      const slot = i - team.base;
      if (all || (m.steps + i) % n === 0) decide(team, slot, m, this.rng);
      const out = this.own[i] as SimInput;
      out.pass = false;
      out.shoot = false;
      out.through = false;
      out.long = false;
      out.tackle = false;
      out.slide = false;
      // offside and the back line (onside.ts) limit where he walks, not what he plans
      const pb = team.players[slot]!;
      const limited = limitedTarget(team, slot, m);
      const planX = pb.tx;
      const planY = pb.ty;
      if (limited) {
        pb.tx = limited.x;
        pb.ty = limited.y;
      }
      steer(pb, w.players[i]!, out, defenceOf(m, t2(i)).closeSpeed);
      pb.tx = planX;
      pb.ty = planY;
      if (m.ballPlay === true) {
        applyBall(m, team, slot, i, out, this.rng);
        airAct(m, team, slot, i, out, this.rng);
        if (slot === 0) keeperAct(team, team.players[0]!, i, m, this.rng, out);
      }
      this.merged[i] = out;
    }
    return this.merged;
  }

}
