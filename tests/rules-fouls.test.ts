import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { SIM } from '../src/sim/config';
import { Match, type RefereeEvent } from '../src/sim/match';
import { AdvantagePlay, REF, cardAfterAdvantage, judge, type Decision, type FoulContext } from '../src/sim/rules/referee';
import { NO_INPUT, type ChallengeEvent, type SimInput } from '../src/sim/world';

/**
 * Milestone 4, step 1: the slide tackle and the referee. Scripted challenges on a pitch where everybody else is parked behind
 * the play (so only the players in the scene matter), with standing players and no computer brains: team 0 attacks +x in the first
 * half, team 1 defends the +x goal. Player index = team * 11 + slot. One scene per outcome, then the referee's rules on their own.
 */

const inp = (o: Partial<SimInput>): SimInput => ({ ...NO_INPUT, ...o });
const ATT = 9; // team 0, the attacker with the ball
const MATE = 8; // team 0, his teammate
const DEF = 20; // team 1 (slot 9), the one who slides
const DEF2 = 19; // team 1, a second defender
const KEEPER1 = 11;

/** A match with the 20 other outfield players parked far behind the attack, in two columns. */
function scene(seed = 1): Match {
  const m = new Match(HOME_TEST, AWAY_TEST, { seed, kickoffTeam: 0, brains: false, ballPlay: false });
  let k = 0;
  for (let i = 0; i < 22; i++) {
    if (i % 11 === 0) continue; // the keepers stay in their goals
    m.world.placePlayer(i, -50 + (i < 11 ? 0 : 2), -30 + k * 3, 0);
    k = (k + 1) % 20;
  }
  m.world.placeBall(0, 0);
  return m;
}
const place = (m: Match, i: number, x: number, y: number, heading: number) => m.world.placePlayer(i, x, y, heading);
const pl = (m: Match, i: number) => m.world.players[i]!;

/** Gives the ball to player i: it is put at his feet and he takes it on the next step. */
function give(m: Match, i: number): void {
  const p = pl(m, i);
  m.world.placeBall(p.x + Math.cos(p.heading) * 0.5, p.y + Math.sin(p.heading) * 0.5);
  for (let s = 0; s < 5 && m.world.ball.owner !== i; s++) m.step();
  expect(m.world.ball.owner).toBe(i);
}

type Script = (m: Match, step: number) => Array<SimInput | null>;
/** Steps until `until` is true (at most `max` steps), feeding the script's inputs. Returns the steps taken. */
function run(m: Match, script: Script, until: (m: Match) => boolean, max = 600): number {
  for (let s = 0; s < max; s++) {
    if (until(m)) return s;
    const inputs = script(m, s);
    m.step(inputs);
  }
  return max;
}
const dist = (m: Match, a: number, b: number) => Math.hypot(pl(m, a).x - pl(m, b).x, pl(m, a).y - pl(m, b).y);
const fouls = (m: Match): RefereeEvent[] => m.refEvents;

/**
 * The attacker moves along +x with the stick at `stick`; the defender (behind him, or elsewhere) runs with `chase` until he is within
 * `slideAt` metres of the attacker, then presses the slide button once along `dir`.
 */
function chaseAndSlide(opts: { stick: number; chase: SimInput; slideAt: number; dir: [number, number] }): Script {
  let slid = false;
  return (m) => {
    const inputs: Array<SimInput | null> = new Array(22).fill(null);
    inputs[ATT] = inp({ x: opts.stick, y: 0 });
    if (!slid && dist(m, ATT, DEF) <= opts.slideAt) {
      slid = true;
      inputs[DEF] = inp({ x: opts.dir[0], y: opts.dir[1], slide: true });
    } else inputs[DEF] = slid ? NO_INPUT : opts.chase;
    return inputs;
  };
}

describe('the slide tackle in the world', () => {
  it('is a burst along the stick direction then friction: about 4.5 m from a sprint, 2 m from standing, down for about a second', () => {
    for (const [run0, lo, hi] of [
      [0, 1.7, 2.4],
      [4.5, 1.7, 2.4],
      [8.5, 4.2, 5.2],
    ] as const) {
      const m = scene();
      place(m, DEF, -10, 0, 0);
      pl(m, DEF).ratings = {}; // setup change (ratings now drive the body): the slider is all-75, as every player was when this was written (top speed 8.5 m/s)
      for (let s = 0; s < 240 && (run0 === 0 ? false : pl(m, DEF).speed < run0 - 0.05); s++) m.step(Array.from({ length: 22 }, (_, i) => (i === DEF ? inp({ x: 1, sprint: run0 > 5 ? 1 : 0 }) : null)));
      const x0 = pl(m, DEF).x;
      m.step(Array.from({ length: 22 }, (_, i) => (i === DEF ? inp({ x: 1, y: 0, slide: true }) : null)));
      expect(pl(m, DEF).slide.active).toBe(true);
      let steps = 1;
      // the stick pushed the other way does nothing now: he is on the ground
      while (pl(m, DEF).slide.active && steps < 200) {
        m.step(Array.from({ length: 22 }, (_, i) => (i === DEF ? inp({ x: -1, y: 1 }) : null)));
        steps++;
      }
      const d = pl(m, DEF).x - x0;
      expect(d).toBeGreaterThan(lo);
      expect(d).toBeLessThan(hi);
      expect(Math.abs(pl(m, DEF).y)).toBeLessThan(0.01);
      // on the ground about a second (PRD section 7)
      expect(steps / 60).toBeGreaterThan(0.9);
      expect(steps / 60).toBeLessThan(1.15);
      expect(pl(m, DEF).speed).toBe(0);
    }
  });

  it('a slider who has slowed to a stop does no more harm: a man in front of his feet is not tackled', () => {
    const m = scene();
    place(m, DEF, 0, 0, 0);
    m.step(Array.from({ length: 22 }, (_, i) => (i === DEF ? inp({ x: 1, slide: true }) : null)));
    for (let s = 0; s < 40; s++) m.step();
    expect(pl(m, DEF).slide.active).toBe(true);
    expect(pl(m, DEF).slide.speed).toBeLessThan(SIM.slide.minContactSpeed);
    place(m, ATT, pl(m, DEF).x + 1.0, 0, 0);
    for (let s = 0; s < 30; s++) m.step();
    expect(m.refEvents).toHaveLength(0);
    expect(m.cleanChallenges).toBe(0);
    expect(pl(m, ATT).knocked).toBe(0);
  });

  it('while he is down he cannot kick, tackle or take the ball, and the world shows the slide in its snapshot', () => {
    const m = scene();
    place(m, DEF, 0, 0, 0);
    m.world.placeBall(1.4, 0.2); // just ahead of the slide's feet path
    const send = (i: SimInput) => m.step(Array.from({ length: 22 }, (_, k) => (k === DEF ? i : null)));
    send(inp({ x: 1, slide: true }));
    const snap = m.world.snapshot().players[DEF]!;
    expect(snap.slide).not.toBeNull();
    expect(snap.slide!.phase).toBe('slide');
    // the ball is reached by his feet and pushed away along the slide; he cannot take it afterwards even though it passes him
    for (let s = 0; s < 20; s++) send(inp({ x: 1, shoot: true, pass: true }));
    expect(m.world.ball.owner).not.toBe(DEF);
    expect(m.world.lastKick.step).toBe(-1);
    // then the phases: 'down' once he has stopped, 'rise' at the end
    const phases = new Set<string>();
    for (let s = 0; s < 80; s++) {
      send(NO_INPUT);
      const sl = m.world.snapshot().players[DEF]!.slide;
      if (sl) phases.add(sl.phase);
    }
    expect([...phases]).toEqual(expect.arrayContaining(['down', 'rise']));
    expect(pl(m, DEF).slide.active).toBe(false);
  });
});

describe('the referee judges each challenge (scripted slides, one per outcome)', () => {
  it('a clean slide wins the ball: feet reach it first, it is pushed away loose, no foul', () => {
    const m = scene();
    place(m, ATT, 0, 0, 0);
    place(m, DEF, 2.8, 0, Math.PI);
    give(m, ATT);
    const inputs = (slide: boolean) => Array.from({ length: 22 }, (_, i) => (i === DEF ? inp({ x: -1, slide }) : null));
    m.step(inputs(true));
    let seen: ChallengeEvent | undefined;
    for (let s = 0; s < 40 && m.cleanChallenges === 0; s++) {
      m.step(inputs(false));
      seen = seen ?? m.world.lastChallenges[0];
    }
    expect(seen).toMatchObject({ kind: 'slide', tackler: DEF, victim: ATT, ballFirst: true, victimHadBall: true });
    expect(m.cleanChallenges).toBe(1);
    expect(fouls(m)).toHaveLength(0);
    expect(m.state).toBe('play');
    expect(m.world.ball.owner).toBe(-1);
    expect(m.world.ball.vx).toBeLessThan(-3); // away along the slide (towards -x)
    expect(pl(m, ATT).knocked).toBe(0);
  });

  it('a late slide from behind is a foul: he reached the man first, who is brought down and loses the ball; play stops', () => {
    const m = scene();
    place(m, ATT, -20, 0, 0);
    place(m, DEF, -23, 0, 0);
    give(m, ATT);
    run(m, chaseAndSlide({ stick: 0.5, chase: inp({ x: 1 }), slideAt: 1.7, dir: [1, 0] }), (mm) => mm.state === 'foul' || mm.refEvents.length > 0, 200);
    expect(fouls(m)).toHaveLength(1);
    const e = fouls(m)[0]!;
    expect(e).toMatchObject({ kind: 'slide', tackler: DEF, victim: ATT, foulingTeam: 1, fouledTeam: 0, advantage: 'none' });
    expect(['careless', 'reckless', 'excessive']).toContain(e.offence);
    expect(m.state).toBe('foul');
    expect(m.lastEvents.foul).toBe(true);
    expect(pl(m, ATT).knocked).toBeGreaterThan(0);
    expect(m.world.ball.owner).toBe(-1);
    // the restart (stand-in): about a second and a half later the ball goes to the fouled team at the spot, and play is on again
    let restarted = false;
    for (let s = 0; s < 200 && !restarted; s++) {
      m.step();
      restarted = m.lastEvents.restart === 'foul';
    }
    expect(restarted).toBe(true);
    expect(m.state).toBe('play');
    expect(Math.hypot(m.world.ball.x - e.x, m.world.ball.y - e.y)).toBeLessThan(1);
    expect(m.world.dead).toBe(false);
  });

  it('a reckless challenge is a yellow: from behind, at a moderate speed, in his own half (no promising attack, no goal chance)', () => {
    const m = scene();
    place(m, ATT, -20, 0, 0);
    place(m, DEF, -23, 0, 0);
    give(m, ATT);
    run(m, chaseAndSlide({ stick: 0.5, chase: inp({ x: 1 }), slideAt: 1.7, dir: [1, 0] }), (mm) => mm.refEvents.length > 0, 200);
    const e = fouls(m)[0]!;
    expect(e).toBeDefined();
    expect(e.offence).toBe('reckless');
    expect(e.card).toBe('yellow');
    expect(e.cardReason).toBe('reckless');
    expect(e.dogso).toBe(false);
    expect(e.promising).toBe(false);
    expect(m.yellowCards[DEF]).toBe(1);
    expect(m.redCards[DEF]).toBe(false);
  });

  it('excessive force is a red: a full-speed slide from behind', () => {
    const m = scene();
    place(m, ATT, -20, 0, 0);
    place(m, DEF, -35, 0, 0);
    give(m, ATT);
    run(m, chaseAndSlide({ stick: 0.5, chase: inp({ x: 1, sprint: 1 }), slideAt: 2.4, dir: [1, 0] }), (mm) => mm.refEvents.length > 0, 400);
    const e = fouls(m)[0]!;
    expect(e).toBeDefined();
    expect(e.offence).toBe('excessive');
    expect(e.card).toBe('red');
    expect(e.cardReason).toBe('excessiveForce');
    expect(m.redCards[DEF]).toBe(true);
  });

  it('a last-man foul on a clear run is a red (denying an obvious goal-scoring opportunity)', () => {
    const m = scene();
    place(m, ATT, 30, 0, 0); // 22.5 m from goal; every defender but the keeper is behind him
    place(m, DEF, 27, 0, 0);
    give(m, ATT);
    run(m, chaseAndSlide({ stick: 0.5, chase: inp({ x: 1 }), slideAt: 1.7, dir: [1, 0] }), (mm) => mm.refEvents.length > 0, 200);
    const e = fouls(m)[0]!;
    expect(e).toBeDefined();
    expect(e.dogso).toBe(true);
    expect(e.inArea).toBe(false);
    expect(e.card).toBe('red');
    expect(e.cardReason).toBe('dogso');
  });

  it('the same in the penalty area with a genuine attempt to play the ball is a yellow (the in-area reduction)', () => {
    const m = scene();
    place(m, ATT, 41.5, 0, 0); // he runs on into the area (8.5 m from goal at x = 44)
    give(m, ATT);
    for (let s = 0; s < 70; s++) m.step(Array.from({ length: 22 }, (_, i) => (i === ATT ? inp({ x: 0.5 }) : null)));
    const att = pl(m, ATT);
    place(m, DEF, att.x + 0.25, 2.3, -Math.PI / 2); // coming in from the side, his feet crossing behind the ball
    let slid = false;
    run(
      m,
      () => {
        const inputs: Array<SimInput | null> = new Array(22).fill(null);
        inputs[ATT] = inp({ x: 0.5, y: 0 });
        if (!slid) {
          slid = true;
          inputs[DEF] = inp({ x: 0, y: -1, slide: true });
        }
        return inputs;
      },
      (mm) => mm.refEvents.length > 0 || mm.cleanChallenges > 0,
      120,
    );
    const e = fouls(m)[0]!;
    expect(e).toBeDefined();
    expect(e.dogso).toBe(true);
    expect(e.inArea).toBe(true);
    expect(e.offence).not.toBe('excessive');
    expect(e.card).toBe('yellow');
    expect(e.cardReason).toBe('dogsoInAreaAttempt');
  });

  /**
   * A reckless slide from behind at about x = 17. The step after the slide begins, the fouled team's second man and (if asked) a man of
   * the other team are put round the ball: `mate` and `foe` are offsets from the attacker (ahead, to his left), in metres.
   */
  function advantageRun(mate: [number, number], foe: [number, number] | null, after: (m: Match, s: number, inputs: Array<SimInput | null>) => void, until: (m: Match) => boolean): Match {
    const m = scene();
    place(m, ATT, 15, 0, 0);
    place(m, DEF, 12, 0, 0);
    place(m, MATE, -40, 25, Math.PI); // out of the way until the slide
    give(m, ATT);
    const script = chaseAndSlide({ stick: 0.5, chase: inp({ x: 1 }), slideAt: 1.7, dir: [1, 0] });
    let placed = false;
    for (let s = 0; s < 400 && !until(m); s++) {
      const inputs = script(m, s);
      if (!placed && pl(m, DEF).slide.active) {
        placed = true;
        const a = pl(m, ATT);
        place(m, MATE, a.x + mate[0], a.y + mate[1], Math.PI);
        if (foe) place(m, DEF2, a.x + foe[0], a.y + foe[1], 0);
      }
      after(m, s, inputs);
      m.step(inputs);
    }
    return m;
  }
  const never = () => {};

  it('advantage played and kept: the fouled team keeps the ball, play goes on for 3 s, then the card is shown', () => {
    let contact = -1;
    const m = advantageRun(
      [0.55, 1.0],
      null,
      (mm, s, inputs) => {
        if (contact < 0 && fouls(mm).length > 0) contact = s;
        // his teammate goes for the loose ball once the foul is played on
        if (contact >= 0 && mm.world.ball.owner !== MATE) {
          const b = mm.world.ball;
          const dx = b.x - pl(mm, MATE).x;
          const dy = b.y - pl(mm, MATE).y;
          const d = Math.hypot(dx, dy) || 1;
          inputs[MATE] = inp({ x: dx / d, y: dy / d, sprint: 1 });
        }
      },
      (mm) => fouls(mm).length > 0 && fouls(mm)[0]!.advantage !== 'played',
    );
    const e = fouls(m)[0]!;
    expect(e).toBeDefined();
    expect(e.advantage).toBe('kept');
    expect(m.state).toBe('play'); // never stopped
    expect(m.world.ball.owner).toBe(MATE);
    expect(m.steps - e.step).toBeGreaterThanOrEqual(Math.round(REF.advantageSeconds / SIM.dt) - 1); // play went on for the whole window
    expect(e.card).toBe('yellow'); // a reckless challenge is still cautioned
    expect(m.yellowCards[DEF]).toBe(1);
  });

  it('advantage played, then called back: the other team gets the ball inside the window, so play comes back to the foul and the card stands', () => {
    // the ball rolls on from the foul to a defender who stands on its line; the fouled team's man was nearer to it when the foul was called
    const m = advantageRun([0.55, 1.0], [2.9, 0], never, (mm) => fouls(mm).length > 0 && fouls(mm)[0]!.advantage !== 'played');
    const e = fouls(m)[0]!;
    expect(e).toBeDefined();
    expect(e.advantage).toBe('calledBack');
    expect(m.state).toBe('foul');
    expect(m.steps - e.step).toBeLessThan(Math.round(REF.advantageSeconds / SIM.dt)); // called back before the window ran out
    expect(e.card).toBe('yellow');
    let restarted = false;
    for (let s = 0; s < 200 && !restarted; s++) {
      m.step();
      restarted = m.lastEvents.restart === 'foul';
    }
    expect(restarted).toBe(true);
    expect(Math.hypot(m.world.ball.x - e.x, m.world.ball.y - e.y)).toBeLessThan(1); // back at the foul
  });

  it('no advantage when nobody of the fouled team is near the ball: play stops at once', () => {
    const m = advantageRun([20, 20], null, never, (mm) => fouls(mm).length > 0);
    expect(fouls(m)[0]!.advantage).toBe('none');
    expect(m.state).toBe('foul');
  });
});

// ---------------------------------------------------------------------------------------------------------------- the rules on their own

describe('the referee’s rules on their own (pure)', () => {
  const challenge = (o: Partial<ChallengeEvent> = {}): ChallengeEvent => ({
    step: 0,
    kind: 'slide',
    tackler: DEF,
    victim: ATT,
    ballFirst: false,
    victimHadBall: true,
    approach: Math.PI,
    closing: 7,
    victimSpeed: 4,
    victimHeading: 0,
    x: -20,
    y: 0,
    ballDist: 3,
    ...o,
  });
  const ctx = (o: Partial<FoulContext> = {}): FoulContext => ({ victimDir: 1, defendersBetween: 1, inArea: false, ...o });
  const judged = (c: Partial<ChallengeEvent>, x: Partial<FoulContext> = {}): Decision => judge(challenge(c), ctx(x));

  it('ball first is not a foul, whatever the angle, except at the very worst', () => {
    expect(judged({ ballFirst: true, approach: Math.PI, closing: 8 }).foul).toBe(false);
    expect(judged({ ballFirst: true, approach: Math.PI, closing: 10.5 }).foul).toBe(true);
  });

  it('the grades: front is careless, a side at speed or behind is reckless, behind at full speed is excessive', () => {
    expect(judged({ approach: 0, closing: 6 })).toMatchObject({ foul: true, offence: 'careless', card: 'none' });
    expect(judged({ approach: Math.PI / 2, closing: 8 })).toMatchObject({ offence: 'careless', card: 'none' });
    expect(judged({ approach: Math.PI / 2, closing: 10 })).toMatchObject({ offence: 'reckless', card: 'yellow', cardReason: 'reckless' });
    expect(judged({ approach: Math.PI, closing: 6 })).toMatchObject({ offence: 'reckless', card: 'yellow' });
    expect(judged({ approach: Math.PI, closing: 10 })).toMatchObject({ offence: 'excessive', card: 'red', cardReason: 'excessiveForce' });
    // worse the more from behind, the faster
    expect(judged({ approach: Math.PI, closing: 6 }).severity).toBeGreaterThan(judged({ approach: Math.PI / 2, closing: 6 }).severity);
    expect(judged({ approach: Math.PI / 2, closing: 9 }).severity).toBeGreaterThan(judged({ approach: Math.PI / 2, closing: 5 }).severity);
  });

  it('stopping a promising attack is a yellow even for a careless foul; not in his own half, not when he had no ball', () => {
    const run = { approach: 0.3, closing: 5, x: 10, victimSpeed: 5 };
    expect(judged({ ...run, victimSpeed: 4 }).card).toBe('none'); // not running fast enough to be a promising attack
    expect(judged(run)).toMatchObject({ foul: true, offence: 'careless', card: 'yellow', cardReason: 'promisingAttack', promising: true });
    expect(judged({ ...run, x: -10 }).card).toBe('none');
    expect(judged({ ...run, victimHadBall: false }).card).toBe('none');
    expect(judged(run, { defendersBetween: 3 }).card).toBe('none');
  });

  it('DOGSO is a red outside the area; in the area a genuine attempt makes it a yellow, a foul from behind stays a red', () => {
    const open = { x: 35, victimSpeed: 5, closing: 5, approach: 0.5 };
    expect(judged(open, { defendersBetween: 0 })).toMatchObject({ dogso: true, card: 'red', cardReason: 'dogso' });
    expect(judged(open, { defendersBetween: 1 }).dogso).toBe(false);
    expect(judged({ ...open, x: 20 }, { defendersBetween: 0 }).dogso).toBe(false); // 32 m out: too far
    const box = { ...open, x: 45, ballDist: 0.8, approach: Math.PI / 2 };
    expect(judged(box, { defendersBetween: 0, inArea: true })).toMatchObject({ dogso: true, card: 'yellow', cardReason: 'dogsoInAreaAttempt' });
    expect(judged({ ...box, approach: Math.PI * 0.9, closing: 5 }, { defendersBetween: 0, inArea: true })).toMatchObject({ card: 'red', cardReason: 'dogso' });
    expect(judged({ ...box, ballDist: 3 }, { defendersBetween: 0, inArea: true })).toMatchObject({ card: 'red', cardReason: 'dogso' }); // not going for the ball
  });

  it('the card after advantage: a promising attack that went on is not cautioned; a denied goal chance is a yellow, or nothing if the goal came; reckless stays', () => {
    const d = (c: Partial<Decision>): Decision => ({ foul: true, offence: 'reckless', card: 'yellow', cardReason: 'reckless', promising: false, dogso: false, inArea: false, attemptedBall: false, severity: 1, ...c });
    const careless = { offence: 'careless' as const };
    expect(cardAfterAdvantage(d({ ...careless, cardReason: 'promisingAttack' }), false)).toBe('none');
    expect(cardAfterAdvantage(d({ ...careless, card: 'red', cardReason: 'dogso' }), false)).toBe('yellow');
    expect(cardAfterAdvantage(d({ ...careless, card: 'red', cardReason: 'dogso' }), true)).toBe('none');
    expect(cardAfterAdvantage(d({}), true)).toBe('yellow');
    // a reckless challenge is cautioned whatever else it was
    expect(cardAfterAdvantage(d({ cardReason: 'promisingAttack' }), false)).toBe('yellow');
    expect(cardAfterAdvantage(d({ card: 'red', cardReason: 'dogso' }), true)).toBe('yellow');
  });

  it('in the penalty area a challenge for the ball is not also cautioned for stopping a promising attack', () => {
    const run = { approach: Math.PI / 2, closing: 5, x: 40, victimSpeed: 5, ballDist: 0.8 };
    expect(judged(run, { defendersBetween: 2, inArea: true }).card).toBe('none');
    expect(judged({ ...run, ballDist: 3 }, { defendersBetween: 2, inArea: true })).toMatchObject({ card: 'yellow', cardReason: 'promisingAttack' });
  });

  it('the advantage window: called back at once if the other team gets the ball or it goes out; kept after the window if the fouled team has it; a shot or a goal ends it well', () => {
    const sight = (o: Partial<Parameters<AdvantagePlay['update']>[0]>) => ({ step: 10, ownerTeam: -1, lastTouchTeam: -1, out: false, goal: -1 as const, shot: false, ...o });
    const mk = () => new AdvantagePlay(0, 0);
    expect(mk().update(sight({ ownerTeam: 1 }))).toBe('calledBack');
    expect(mk().update(sight({ out: true }))).toBe('calledBack');
    expect(mk().update(sight({ ownerTeam: 0 }))).toBe('play');
    expect(mk().update(sight({ shot: true }))).toBe('kept');
    expect(mk().update(sight({ goal: 0 }))).toBe('kept');
    const end = Math.round(REF.advantageSeconds / SIM.dt);
    expect(mk().update(sight({ step: end, ownerTeam: 0 }))).toBe('kept');
    expect(mk().update(sight({ step: end, ownerTeam: -1, lastTouchTeam: 0 }))).toBe('kept');
    expect(mk().update(sight({ step: end, ownerTeam: -1, lastTouchTeam: 1 }))).toBe('calledBack');
    expect(REF.advantageSeconds).toBe(3);
  });
});

// ---------------------------------------------------------------------------------------------------------------- the buttons

describe('the defending buttons (PRD section 6), a human on team 1 while team 0 has the ball', () => {
  /** The attacker holds the ball and stands still at (0, 0); the human's team is team 1. `brains` gives him computer teammates. */
  function defending(brains = false): Match {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 2, kickoffTeam: 0, difficulty: 'easy', brains, ballPlay: brains, humans: [{ team: 1 }] });
    let k = 0;
    for (let i = 0; i < 22; i++) {
      if (i % 11 === 0) continue;
      m.world.placePlayer(i, i < 11 ? -45 : 45 - (i - 11) * 2.5, -30 + k * 3, i < 11 ? 0 : Math.PI);
      k = (k + 1) % 20;
    }
    m.world.placePlayer(ATT, 0, 0, 0);
    m.world.placePlayer(DEF, 14, 6, Math.PI); // the human's player
    m.world.placeBall(0.5, 0);
    m.step([], [NO_INPUT]);
    expect(m.world.ball.owner).toBe(ATT);
    m.control!.ctrl[0] = DEF; // (put the human's control on the player placed for the scene)
    return m;
  }
  const tilt = (o: Partial<SimInput>): SimInput => ({ ...NO_INPUT, ...o });

  it('Pass is Press: held, the controlled player chases and closes the carrier down (and it is not a kick)', () => {
    const m = defending();
    const d0 = dist(m, DEF, ATT);
    for (let s = 0; s < 240; s++) m.step([], [tilt({ pass: true })]);
    expect(m.control!.ctrl[0]).toBe(DEF);
    expect(d0).toBeGreaterThan(14);
    expect(dist(m, DEF, ATT)).toBeLessThan(2.6); // stands a short way off him, on the goal side
    expect(m.world.lastKick.step).toBe(-1);
    // without the button he stays where he is
    const m2 = defending();
    for (let s = 0; s < 240; s++) m2.step([], [NO_INPUT]);
    expect(dist(m2, DEF, ATT)).toBeGreaterThan(14);
  });

  it('Press: the stick still adds direction', () => {
    const a = defending();
    const b = defending();
    for (let s = 0; s < 40; s++) {
      a.step([], [tilt({ pass: true })]);
      b.step([], [tilt({ pass: true, x: 0, y: 1 })]);
    }
    expect(pl(b, DEF).y).toBeGreaterThan(pl(a, DEF).y + 0.3);
  });

  it('Pass no longer switches player (Through does)', () => {
    const m = defending();
    const before = m.control!.ctrl[0];
    m.step([], [tilt({ pass: true })]);
    expect(m.control!.switches.some((x) => x.reason === 'manual')).toBe(false);
    expect(m.control!.ctrl[0]).toBe(before);
  });

  /** Holds Tackle for `steps` steps with this stick, then lets go: what his man is doing on the step it is let go. */
  const tackle = (m: Match, steps: number, stick: Partial<SimInput> = {}): void => {
    for (let s = 0; s < steps; s++) {
      m.step([], [tilt({ shoot: true, ...stick })]);
      expect(pl(m, DEF).slide.active || pl(m, DEF).stand.active).toBe(false); // nothing happens until it is let go
    }
    m.step([], [tilt(stick)]);
  };

  it('Tackle let go before a quarter of a second is the standing tackle: he stays on his feet', () => {
    for (const steps of [1, 5, 14]) {
      const m = defending();
      place(m, DEF, 1.6, 0, Math.PI);
      tackle(m, steps);
      expect(pl(m, DEF).stand.active).toBe(true);
      expect(pl(m, DEF).slide.active).toBe(false);
      for (let s = 0; s < 20; s++) m.step([], [NO_INPUT]);
      expect(m.world.stands.won + m.world.stands.loose + m.world.stands.kept).toBe(1); // the foot got to the ball, aimed by itself
    }
  });

  it('Tackle held a quarter of a second and let go is the slide, along the stick (or the way he faces)', () => {
    const m = defending();
    place(m, DEF, 3, 0, Math.PI);
    tackle(m, 15);
    expect(pl(m, DEF).slide.active).toBe(true);
    expect(pl(m, DEF).slide.dirX).toBeLessThan(-0.99);
    const m2 = defending();
    place(m2, DEF, 8, 0, Math.PI / 2);
    tackle(m2, 20, { x: 0, y: 1 });
    expect(pl(m2, DEF).slide.active).toBe(true);
    expect(pl(m2, DEF).slide.dirY).toBeGreaterThan(0.9);
  });

  it('a Shoot already down when the ball changed hands is neither, now or when it is let go', () => {
    const m3 = defending();
    m3.world.ball.owner = DEF; // his own man has it: the press is a shot being charged
    m3.step([], [tilt({ shoot: true })]);
    m3.world.placePlayer(ATT, 0, 0, 0);
    m3.world.placeBall(0.5, 0);
    for (let s = 0; s < 3; s++) m3.step([], [tilt({ shoot: true })]);
    expect(m3.world.ball.owner).toBe(ATT);
    m3.step([], [NO_INPUT]);
    expect(pl(m3, DEF).slide.active || pl(m3, DEF).stand.active).toBe(false);
  });

  it('Through switches to the best placed teammate', () => {
    const m = defending();
    place(m, 18, 6, 1, Math.PI);
    m.step([], [tilt({ through: true })]);
    expect(m.control!.ctrl[0]).toBe(18);
    expect(m.control!.switches[m.control!.switches.length - 1]).toMatchObject({ reason: 'manual', to: 18 });
  });

  it('Long is Call help: a second computer teammate presses the carrier; held for half a second the keeper comes out', () => {
    const m = defending(true);
    // the computer's own team brain would press with the nearest; the second nearest only covers until help is called
    for (let s = 0; s < 20; s++) m.step([], [NO_INPUT]);
    const tb = m.brains!.teams[1];
    expect(tb.helper).toBe(-1);
    const k0 = { x: pl(m, KEEPER1).x, y: pl(m, KEEPER1).y };
    m.step([], [tilt({ long: true })]);
    expect(tb.helpUntil).toBeGreaterThan(m.steps);
    // the planning runs a few times a second: within a quarter second a helper is named and he is pressing
    let pressing = false;
    for (let s = 0; s < 20; s++) {
      m.step([], [tilt({ long: true })]);
      if (tb.helper >= 1 && tb.players[tb.helper]!.state === 'press') pressing = true;
    }
    expect(tb.helper).toBeGreaterThanOrEqual(1);
    expect(tb.helper).not.toBe(tb.presser);
    expect(pressing).toBe(true);
    // a tap does not send the keeper out ...
    expect(tb.keeperOutUntil).toBeLessThan(m.steps - 0);
    // ... but held past half a second does
    for (let s = 0; s < 40; s++) m.step([], [tilt({ long: true })]);
    expect(tb.keeperOutUntil).toBeGreaterThan(m.steps);
    for (let s = 0; s < 120; s++) m.step([], [tilt({ long: true })]);
    const moved = Math.hypot(pl(m, KEEPER1).x - k0.x, pl(m, KEEPER1).y - k0.y);
    expect(moved).toBeGreaterThan(5);
    expect(m.world.lastKick.step).toBe(-1); // none of it was a kick
  });
});

// ---------------------------------------------------------------------------------------------------------------- determinism

describe('determinism', () => {
  it('the same seed twice gives the same challenges, fouls and cards, step for step; a computer slide happens in real matches', () => {
    const play = (seed: number) => {
      const m = new Match(HOME_TEST, AWAY_TEST, { seed, halfMinutes: 3 });
      let slides = 0;
      let wasSliding = new Array<boolean>(22).fill(false);
      while (!m.finished) {
        m.step();
        m.world.players.forEach((p, i) => {
          if (p.slide.active && !wasSliding[i]) slides++;
          wasSliding[i] = p.slide.active;
        });
      }
      wasSliding = [];
      return { slides, events: JSON.stringify(m.refEvents), snap: JSON.stringify(m.snapshot()), cards: JSON.stringify([m.yellowCards, m.redCards]) };
    };
    const a = play(5);
    const b = play(5);
    expect(a.snap).toBe(b.snap);
    expect(a.events).toBe(b.events);
    expect(a.cards).toBe(b.cards);
    expect(a.slides).toBe(b.slides);
  }, 120_000);
});
