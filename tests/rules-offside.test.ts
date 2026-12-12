import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { limitedTarget, ONSIDE, receiverOffside } from '../src/sim/ai/onside';
import { SIM } from '../src/sim/config';
import { Match } from '../src/sim/match';
import { OFFSIDE, OffsideWatch, extentU, inOffsidePosition, offsideLine, type OffsideCall } from '../src/sim/rules/offside';
import { World, type PlayerSpec } from '../src/sim/world';

/**
 * Milestone 4, step 4: offside (Law 11, research section 11.4). The law itself (`OffsideWatch`) is tested on a bare world with exact
 * coordinates, one scripted case each, then the match's side of it (the stop, the indirect free kick for the other team where the
 * man became involved, the exceptions at the three restarts) and determinism. Team 0 attacks +x; player index = team * 11 + slot.
 */

const ATTACK = [1, -1] as const;
const P = 9; // team 0, plays the ball
const A = 10; // team 0, the man who may be offside
const B = 8; // team 0, an onside teammate
const KEEPER1 = 11;
const D = 12; // team 1, the outfield defender who is usually the second-last opponent
const D2 = 13;

interface Scene {
  w: World;
  watch: OffsideWatch;
}

const pl = (s: Scene, i: number) => s.w.players[i]!;

/**
 * A bare world: team 0's keeper at -50, the other team 0 outfield players parked in their own half, team 1's keeper at `keeper`, the
 * defender D at `d` (facing `dHeading`), the rest of team 1 parked deep in team 0's half where they can never be the second-last. The
 * attacker A stands at `a` facing the goal, the passer P at `ball`. Nothing moves unless a test moves it.
 */
function scene(o: { ball?: number; a?: number; d?: number; keeper?: number; dHeading?: number; aHeading?: number }): Scene {
  const specs: PlayerSpec[] = [];
  for (let i = 0; i < 22; i++) specs.push({ team: i < 11 ? 0 : 1, x: 0, y: 0, heading: 0 });
  const w = new World(specs);
  for (let i = 0; i < 22; i++) w.setActive(i, true);
  for (let i = 0; i < 22; i++) {
    if (i % 11 === 0) continue;
    w.placePlayer(i, i < 11 ? -45 : -44, -20 + (i % 11) * 3, i < 11 ? 0 : Math.PI);
  }
  w.placePlayer(0, -50, 0, 0);
  w.placePlayer(KEEPER1, o.keeper ?? 50.5, 0, Math.PI);
  const ball = o.ball ?? 10;
  w.placePlayer(P, ball, -6, 0);
  w.placeBall(ball, -6);
  w.placePlayer(A, o.a ?? 35, 6, o.aHeading ?? 0);
  w.placePlayer(D, o.d ?? 30, 0, o.dHeading ?? Math.PI);
  const watch = new OffsideWatch(22);
  watch.clear(w);
  return { w, watch };
}

/** Player `who` kicks the ball from where it lies (`ballX`): the world records the kick on this step. */
function kick(s: Scene, who: number, ballX: number = s.w.ball.x): OffsideCall | null {
  const w = s.w;
  w.steps += 1;
  w.lastKick.step = w.steps - 1;
  w.lastKick.player = who;
  w.lastKick.kind = 'pass';
  w.lastKick.x = ballX;
  w.lastKick.y = pl(s, who).y;
  w.ball.x = ballX;
  w.ball.y = pl(s, who).y;
  w.ball.owner = -1;
  w.ball.lastContact = w.ball.lastTouch = who;
  return s.watch.observe(w, ATTACK);
}
/** A step with nothing happening to the ball. */
const idle = (s: Scene): OffsideCall | null => {
  s.w.steps += 1;
  return s.watch.observe(s.w, ATTACK);
};
/** `who` takes control of the ball. */
function take(s: Scene, who: number): OffsideCall | null {
  const w = s.w;
  w.steps += 1;
  w.ball.owner = who;
  w.ball.lastContact = w.ball.lastTouch = who;
  w.ball.x = pl(s, who).x;
  w.ball.y = pl(s, who).y;
  return s.watch.observe(w, ATTACK);
}
/** `who` touches the ball without controlling it (a deflection or a parry). */
function deflect(s: Scene, who: number): OffsideCall | null {
  const w = s.w;
  w.steps += 1;
  w.ball.owner = -1;
  w.ball.lastContact = who;
  return s.watch.observe(w, ATTACK);
}

describe('the offside position (extent, line, level)', () => {
  it('the body extent is the middle plus the chest, plus the leading foot when he faces the way it is measured', () => {
    const facing = extentU({ x: 10, heading: 0 }, 1);
    const sideways = extentU({ x: 10, heading: Math.PI / 2 }, 1);
    const away = extentU({ x: 10, heading: Math.PI }, 1);
    expect(facing).toBeCloseTo(10 + OFFSIDE.torso + OFFSIDE.foot, 9);
    expect(sideways).toBeCloseTo(10 + OFFSIDE.torso, 9);
    expect(away).toBeCloseTo(10 + OFFSIDE.torso, 9);
    // the other goal: along -x
    expect(extentU({ x: -10, heading: Math.PI }, -1)).toBeCloseTo(10 + OFFSIDE.torso + OFFSIDE.foot, 9);
  });

  it('the line is the furthest forward of the halfway line, the ball and the second-last opponent (the keeper counts)', () => {
    const s = scene({ ball: 10, d: 30, keeper: 50.5 });
    const line = offsideLine(s.w, 0, 1);
    // the opponents: keeper at 50.5 (last), D at 30 facing the field (second-last); the extent of D facing away from his goal is his middle plus the chest
    expect(line.secondLast).toBe(D);
    expect(line.u).toBeCloseTo(30 + OFFSIDE.torso, 9);
    expect(line.x).toBeCloseTo(line.u, 9);
    // with the ball past him the ball is the line
    const s2 = scene({ ball: 40, d: 30 });
    expect(offsideLine(s2.w, 0, 1).u).toBe(40);
    // and the halfway line is the least it can be
    const s3 = scene({ ball: -30, d: -20, keeper: -50 });
    expect(offsideLine(s3.w, 0, 1).u).toBe(0);
    // the other team's attackers measure the other way
    expect(offsideLine(s.w, 1, -1).dir).toBe(-1);
  });
});

describe('Law 11, one scripted case each', () => {
  it('offside and involved: he is flagged when the ball is played and called when he takes it', () => {
    const s = scene({ ball: 10, a: 35, d: 30 });
    expect(kick(s, P)).toBeNull();
    expect(s.watch.active).toBe(true);
    expect(s.watch.flagged[A]).toBe(true);
    expect(s.watch.flaggedList()).toEqual([A]);
    expect(idle(s)).toBeNull();
    const call = take(s, A) as OffsideCall;
    expect(call).not.toBeNull();
    expect(call.offender).toBe(A);
    expect(call.team).toBe(0);
    expect(call.passer).toBe(P);
    expect(call.reason).toBe('touched');
    // where he became involved: where he stands
    expect(call.x).toBe(35);
    expect(call.y).toBe(6);
    // a call ends the judgement
    expect(s.watch.active).toBe(false);
    expect(idle(s)).toBeNull();
  });

  it('offside and involved by playing the ball: his own kick is "played", a touch off him is "touched"', () => {
    const s = scene({ ball: 10, a: 35, d: 30 });
    kick(s, P);
    pl(s, A).x = 35;
    const call = kick(s, A, 35.2) as OffsideCall;
    expect(call.reason).toBe('played');
    const s2 = scene({ ball: 10, a: 35, d: 30 });
    kick(s2, P);
    expect((deflect(s2, A) as OffsideCall).reason).toBe('touched');
  });

  it('offside and involved by challenging an opponent for the loose ball', () => {
    const s = scene({ ball: 10, a: 35, d: 30 });
    kick(s, P);
    // the ball is loose near him, and the defender is at it too, a metre from him
    s.w.ball.x = 36;
    s.w.ball.y = 6;
    s.w.placePlayer(D, 36, 6.9, Math.PI);
    const call = idle(s) as OffsideCall;
    expect(call).not.toBeNull();
    expect(call.reason).toBe('challenged');
    expect(call.offender).toBe(A);
    // the same with nobody else at the ball is no challenge
    const s2 = scene({ ball: 10, a: 35, d: 30 });
    kick(s2, P);
    s2.w.ball.x = 36;
    s2.w.ball.y = 6;
    expect(idle(s2)).toBeNull();
  });

  it('an offside position but not involved: a teammate who is onside takes the ball, so there is no offence', () => {
    const s = scene({ ball: 10, a: 35, d: 30 });
    kick(s, P);
    expect(s.watch.flagged[A]).toBe(true);
    s.w.placePlayer(B, 14, 0, 0);
    expect(take(s, B)).toBeNull();
    // the judgement is over: he can now stand where he likes and take it later
    expect(s.watch.active).toBe(false);
    expect(take(s, A)).toBeNull();
  });

  it('an offside position but not involved: the opponents deliberately play the ball (the keeper takes it, a defender kicks it), no offence', () => {
    const s = scene({ ball: 10, a: 35, d: 30 });
    kick(s, P);
    expect(take(s, KEEPER1)).toBeNull();
    expect(s.watch.active).toBe(false);
    expect(take(s, A)).toBeNull();
    const s2 = scene({ ball: 10, a: 35, d: 30 });
    kick(s2, P);
    expect(kick(s2, D, 30)).toBeNull();
    expect(take(s2, A)).toBeNull();
    // (the defender's kick starts a judgement of his own team's men, none of whom is offside)
    expect(s2.watch.team).toBe(1);
  });

  it('a deflection off an opponent or a keeper parry is not deliberate play: he is still offside when he gets it', () => {
    const s = scene({ ball: 10, a: 35, d: 30 });
    kick(s, P);
    expect(deflect(s, D)).toBeNull();
    expect(s.watch.active).toBe(true);
    expect(s.watch.flagged[A]).toBe(true);
    expect(deflect(s, KEEPER1)).toBeNull(); // a parry or a beaten save: the keeper's hand, no kick, no control
    expect(s.watch.active).toBe(true);
    expect((take(s, A) as OffsideCall).offender).toBe(A);
  });

  it('level is onside: level with the second-last opponent, and with the last two', () => {
    // same heading, same place: the same extent
    const s = scene({ ball: 10, a: 30, d: 30, aHeading: 0, dHeading: 0 });
    expect(extentU(pl(s, A), 1)).toBe(extentU(pl(s, D), 1));
    kick(s, P);
    expect(s.watch.flagged[A]).toBe(false);
    expect(take(s, A)).toBeNull();
    // a hair beyond is offside
    const s2 = scene({ ball: 10, a: 30.05, d: 30, aHeading: 0, dHeading: 0 });
    kick(s2, P);
    expect(s2.watch.flagged[A]).toBe(true);
    // level with the last two: D and the keeper on the same extent
    const s3 = scene({ ball: 10, a: 50.5, d: 50.5, keeper: 50.5, aHeading: 0, dHeading: Math.PI });
    s3.w.placePlayer(KEEPER1, 50.5, 0, 0);
    s3.w.placePlayer(D, 50.5, 3, 0);
    kick(s3, P);
    expect(s3.watch.flagged[A]).toBe(false);
  });

  it('in his own half: never offside, however far ahead of the defenders', () => {
    // everybody back: the second-last opponent at -30, the ball at -40, A at -5 facing the goal
    const s = scene({ ball: -40, a: -5, d: -30, keeper: -50 });
    kick(s, P);
    expect(s.watch.flagged[A]).toBe(false);
    // on the halfway line itself, facing the goal (his foot a hair over): the line is halfway, so he is flagged only past it
    const s2 = scene({ ball: -40, a: -0.4, d: -30, keeper: -50, aHeading: Math.PI });
    kick(s2, P);
    expect(s2.watch.flagged[A]).toBe(false); // extent -0.4 + 0.15 < 0
    const s3 = scene({ ball: -40, a: 0.2, d: -30, keeper: -50, aHeading: 0 });
    kick(s3, P);
    expect(s3.watch.flagged[A]).toBe(true); // across halfway, past everyone
  });

  it('behind the ball: onside however far ahead of the defence, because the ball is further forward', () => {
    const s = scene({ ball: 40, a: 35, d: 30 });
    kick(s, P);
    expect(s.watch.flagged[A]).toBe(false);
    expect(take(s, A)).toBeNull();
    // the same man a metre in front of the ball is offside
    const s2 = scene({ ball: 34, a: 35, d: 30 });
    kick(s2, P);
    expect(s2.watch.flagged[A]).toBe(true);
  });

  it('the second-last opponent can be the keeper: an outfield defender behind him is then the last', () => {
    // keeper off his line at 40, a defender goal-side of him at 51: the keeper is the second-last
    const s = scene({ ball: 10, a: 41, d: 51, keeper: 40 });
    s.w.placePlayer(D2, -30, 0, Math.PI); // (parked far back: not in it)
    kick(s, P);
    expect(offsideLine(s.w, 0, 1).secondLast).toBe(KEEPER1);
    expect(s.watch.flagged[A]).toBe(true);
    const s2 = scene({ ball: 10, a: 38, d: 51, keeper: 40 });
    kick(s2, P);
    expect(s2.watch.flagged[A]).toBe(false);
  });

  it('the second-last opponent can be an outfield player: the keeper alone behind him does not matter', () => {
    const s = scene({ ball: 10, a: 40, d: 30, keeper: 50.5 });
    kick(s, P);
    expect(offsideLine(s.w, 0, 1).secondLast).toBe(D);
    expect(s.watch.flagged[A]).toBe(true);
    // a man between the defender and the keeper is offside; one level with the defender is not
    const s2 = scene({ ball: 10, a: 29.9, d: 30, keeper: 50.5, aHeading: 0, dHeading: 0 });
    kick(s2, P);
    expect(s2.watch.flagged[A]).toBe(false);
  });

  it('is decided at the moment of the pass, not where he receives it', () => {
    // onside when the ball is played, runs past the defender, takes it: no offence
    const s = scene({ ball: 10, a: 25, d: 30 });
    kick(s, P);
    expect(s.watch.flagged[A]).toBe(false);
    pl(s, A).x = 40;
    expect(idle(s)).toBeNull();
    expect(take(s, A)).toBeNull();
    // offside when the ball is played, back in an onside place by the time he takes it: still offside
    const s2 = scene({ ball: 10, a: 35, d: 30 });
    kick(s2, P);
    pl(s2, A).x = 20;
    expect(idle(s2)).toBeNull();
    const call = take(s2, A) as OffsideCall;
    expect(call).not.toBeNull();
    expect(call.x).toBe(20); // the restart is where he became involved, not where he was flagged
  });

  it('a teammate who plays it again judges it afresh: the first man is no longer flagged when the second pass finds him onside', () => {
    const s = scene({ ball: 10, a: 35, d: 30 });
    kick(s, P);
    expect(s.watch.flagged[A]).toBe(true);
    pl(s, A).x = 20;
    pl(s, B).x = 14;
    // B kicks it on: now A is onside
    expect(kick(s, B, 14)).toBeNull();
    expect(s.watch.passer).toBe(B);
    expect(s.watch.flagged[A]).toBe(false);
    expect(take(s, A)).toBeNull();
  });

  it('the man who plays the ball is never offside himself, and the other side is judged the same way', () => {
    // team 1 attacks -x: its man at -35 beyond team 0's second-last (at -30 for them: team 0's players are parked at -45 for the test)
    const s = scene({ ball: 10, a: 35, d: 30 });
    for (let i = 1; i < 11; i++) s.w.placePlayer(i, 0, -20 + i * 3, 0);
    s.w.placePlayer(14, -35, 0, Math.PI);
    kick(s, 15 + 0, 5); // a team-1 man plays the ball at x = 5
    expect(s.watch.team).toBe(1);
    expect(s.watch.flagged[14]).toBe(true);
    expect(s.watch.flagged[15]).toBe(false);
  });

  it('a judgement is dropped after the longest time, and by clear (a stoppage)', () => {
    const s = scene({ ball: 10, a: 35, d: 30 });
    kick(s, P);
    s.watch.clear(s.w);
    expect(s.watch.active).toBe(false);
    expect(take(s, A)).toBeNull();
    const s2 = scene({ ball: 10, a: 35, d: 30 });
    kick(s2, P);
    s2.w.steps += Math.round((OFFSIDE.maxSeconds + 1) / SIM.dt);
    idle(s2);
    expect(s2.watch.active).toBe(false);
    expect(take(s2, A)).toBeNull();
  });
});

describe('the match: the stop, the free kick, the exceptions', () => {
  /** A match of scripted standing players (no computer brains), team 0 to attack +x, with the others parked out of the way. */
  function pitch(extra: { difficulty?: 'easy' } = {}): Match {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 1, kickoffTeam: 0, brains: false, ballPlay: false, offside: true, ...extra });
    for (let i = 0; i < 22; i++) {
      if (i % 11 === 0) continue;
      m.world.placePlayer(i, i < 11 ? -45 : -44, -20 + (i % 11) * 3, i < 11 ? 0 : Math.PI);
    }
    m.world.placePlayer(0, -50, 0, 0);
    m.world.placePlayer(KEEPER1, 50.5, 0, Math.PI);
    return m;
  }
  const inp = (o: Record<string, unknown>) => ({ x: 0, y: 0, pass: false, shoot: false, through: false, long: false, sprint: 0, close: 0, ...o });

  /** The passer P, 16 m behind A, plays a ground pass to him (A is beyond the second-last defender D). */
  function playPassToA(m: Match): void {
    m.world.placePlayer(P, 20, 6, 0);
    m.world.placeBall(20.5, 6);
    m.world.placePlayer(A, 36, 6, 0);
    m.world.placePlayer(D, 30, 0, Math.PI);
    for (let s = 0; s < 5 && m.world.ball.owner !== P; s++) m.step();
    expect(m.world.ball.owner).toBe(P);
    for (let s = 0; s < 22; s++) m.step([...Array(22)].map((_, k) => (k === P ? inp({ pass: true }) : null)));
    m.step([...Array(22)].map((_, k) => (k === P ? inp({ x: 1, y: 0 }) : null)));
  }

  it('offside and involved: play stops, the other team gets the free kick where he took it, near that spot', () => {
    const m = pitch();
    playPassToA(m);
    for (let s = 0; s < 40 && m.offsideWatch.judgements === 0; s++) m.step();
    expect(m.offsideWatch.active).toBe(true);
    expect(m.offsideWatch.flagged[A]).toBe(true);
    for (let s = 0; s < 300 && m.offsideCount === 0; s++) m.step();
    expect(m.offsideCount).toBe(1);
    const ev = m.refEvents.find((e) => e.kind === 'offside')!;
    expect(ev).toBeDefined();
    expect(ev.tackler).toBe(A);
    expect(ev.foulingTeam).toBe(0);
    expect(ev.fouledTeam).toBe(1); // the restart team: the defenders
    expect(ev.offside!.passer).toBe(P);
    expect(ev.x).toBeGreaterThan(30);
    expect(ev.card).toBe('none');
    expect(m.state).toBe('foul');
    expect(m.foulCount).toBe(0); // not counted as a foul
    expect(m.snapshot().referee.fouls).toBe(0);
    // the stand-in free kick: play on again, the ball at the spot, a team-1 outfield man beside it, and the clock / state recover
    for (let s = 0; s < 400 && m.state !== 'play'; s++) m.step();
    expect(m.state).toBe('play');
    const b = m.world.ball;
    expect(Math.hypot(b.x - Math.min(ev.x, SIM.pitch.length / 2 - 0.5), b.y - ev.y)).toBeLessThan(0.6);
    let nearest = -1;
    let best = Infinity;
    m.world.players.forEach((p, i) => {
      const d = Math.hypot(p.x - b.x, p.y - b.y);
      if (d < best) {
        best = d;
        nearest = i;
      }
    });
    expect(nearest).toBeGreaterThanOrEqual(12); // team 1, not the keeper
    expect(nearest).toBeLessThan(22);
    expect(best).toBeLessThan(1);
  });

  it('with offside switched off the same play is no offence', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 1, kickoffTeam: 0, brains: false, ballPlay: false, offside: false });
    for (let i = 0; i < 22; i++) if (i % 11 !== 0) m.world.placePlayer(i, i < 11 ? -45 : -44, -20 + (i % 11) * 3, 0);
    m.world.placePlayer(KEEPER1, 50.5, 0, Math.PI);
    m.world.placePlayer(P, 20, 6, 0);
    m.world.placeBall(20.5, 6);
    m.world.placePlayer(A, 36, 6, 0);
    m.world.placePlayer(D, 30, 0, Math.PI);
    for (let s = 0; s < 5; s++) m.step();
    for (let s = 0; s < 22; s++) m.step([...Array(22)].map((_, k) => (k === P ? inp({ pass: true }) : null)));
    m.step([...Array(22)].map((_, k) => (k === P ? inp({ x: 1, y: 0 }) : null)));
    for (let s = 0; s < 300; s++) m.step();
    expect(m.offsideCount).toBe(0);
    expect(m.offsideWatch.judgements).toBe(0);
  });

  it('the snapshot carries the offside line of each team, in pitch x', () => {
    const m = pitch();
    m.world.placePlayer(D, 30, 0, Math.PI);
    m.world.placeBall(10, 0);
    const o = m.snapshot().offside;
    expect(o.on).toBe(true);
    // team 0 attacks +x: the line is the second-last of team 1 (D), at its extent; team 1 attacks -x
    expect(o.lines[0]).toBeCloseTo(30 + OFFSIDE.torso, 6);
    expect(o.lines[1]).toBeLessThan(0);
  });

  /**
   * A restart at which a teammate of the taker stands beyond the line when it is taken: nobody can be offside directly from a
   * throw-in, a goal kick or a corner. The opponents are held back at x = -10 (the keeper of team 1 stays in his goal) so that the man
   * at x = 30 is beyond all but the keeper while the restart goes on; the taker's team is team 0.
   */
  function restartCase(kind: 'throwIn' | 'goalKick' | 'corner'): { m: Match; inPositionAtKick: boolean } {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 3, kickoffTeam: 0 });
    for (let s = 0; s < 5; s++) m.step();
    expect(m.offsideOn).toBe(true);
    const L = SIM.pitch.length;
    const W = SIM.pitch.width;
    // the taker starts a few metres from the ball (the awarded restart puts the ball where it is told, and a keeper already standing next to a goal-kick spot would not stir)
    if (kind === 'throwIn') {
      m.world.placePlayer(7, 4, W / 2 - 6, 0);
      m.awardRestart('throwIn', 0, 0, W / 2 - 0.02);
    } else if (kind === 'goalKick') {
      m.world.placePlayer(0, -42, 4, 0);
      m.awardRestart('goalKick', 0, -L / 2 + 3.5, 0);
    } else {
      m.world.placePlayer(9, L / 2 - 8, W / 2 - 8, 0);
      m.awardRestart('corner', 0, L / 2 - 0.3, W / 2 - 0.3);
    }
    const taker = (m.setPiece as { taker: number }).taker;
    const hold = () => {
      for (let i = 12; i < 22; i++) m.world.placePlayer(i, -10, -20 + (i - 12) * 4, Math.PI);
      if (taker !== A) m.world.placePlayer(A, kind === 'corner' ? L / 2 - 0.2 : 30, 3, 0);
    };
    let inPositionAtKick = false;
    for (let s = 0; s < 60 * 20 && m.lastEvents.taken === null; s++) {
      hold();
      m.step();
      if (m.lastEvents.taken !== null) {
        const line = offsideLine(m.world, 0, 1);
        inPositionAtKick = inOffsidePosition(extentU(m.world.players[A]!, 1), line);
      }
    }
    expect(m.lastEvents.taken).toBe(kind);
    return { m, inPositionAtKick };
  }

  for (const kind of ['throwIn', 'goalKick', 'corner'] as const) {
    it(`never offside directly from a ${kind === 'throwIn' ? 'throw-in' : kind === 'goalKick' ? 'goal kick' : 'corner'}: a teammate beyond the line is not flagged and takes the ball without an offence`, () => {
      const { m, inPositionAtKick } = restartCase(kind);
      expect(inPositionAtKick).toBe(true);
      expect(m.offsideWatch.active).toBe(false);
      expect(m.offsideWatch.flaggedCount).toBe(0);
      // he now takes the ball (as if it had come to him): no offence
      m.world.ball.owner = A;
      m.world.ball.lastContact = m.world.ball.lastTouch = A;
      m.step();
      expect(m.offsideCount).toBe(0);
      expect(m.state).not.toBe('foul');
    });
  }
});

describe('determinism and the whole game', () => {
  it('the same seed gives the same match, offsides included, step for step (easy computer players, who give the most)', () => {
    const run = () => {
      const m = new Match(HOME_TEST, AWAY_TEST, { seed: 7, kickoffTeam: 0, difficulty: 'easy' });
      for (let s = 0; s < 60 * 150; s++) m.step();
      return { snap: JSON.stringify(m.snapshot()), calls: JSON.stringify(m.refEvents.filter((e) => e.kind === 'offside')), judgements: m.offsideWatch.judgements };
    };
    const a = run();
    const b = run();
    expect(b.snap).toBe(a.snap);
    expect(b.calls).toBe(a.calls);
    expect(a.judgements).toBeGreaterThan(20);
  });
});

describe('the computer players and the line', () => {
  /** A full match, team 0's slot-8 player holding the ball in his half, team 1's outfield in a line at x = 30 (its keeper in goal). */
  function held(): Match {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 2, kickoffTeam: 0 });
    for (let s = 0; s < 5; s++) m.step();
    const w = m.world;
    for (let i = 12; i < 22; i++) w.placePlayer(i, 30, -18 + (i - 12) * 4, Math.PI);
    w.placePlayer(8, 5, 0, 0);
    w.placeBall(5.5, 0);
    for (let s = 0; s < 6 && w.ball.owner !== 8; s++) m.step();
    expect(w.ball.owner).toBe(8);
    return m;
  }

  it('an attacker whose plan is beyond the line is held just inside it; the carrier and the receiver of a pass are not', () => {
    const m = held();
    const t = m.brains!.teams[0];
    const line = offsideLine(m.world, 0, 1);
    const pb = t.players[9]!;
    pb.tx = line.u + 8;
    pb.ty = 3;
    const lim = limitedTarget(t, 9, m)!;
    expect(lim).not.toBeNull();
    expect(lim.x).toBeLessThanOrEqual(line.u - ONSIDE.margin.normal - ONSIDE.bodyReach + 1e-9);
    expect(lim.x).toBeGreaterThan(line.u - 3);
    expect(lim.y).toBe(3);
    // his plan itself is left alone
    expect(pb.tx).toBe(line.u + 8);
    // a target that is onside stays
    pb.tx = line.u - 4;
    expect(limitedTarget(t, 9, m)).toBeNull();
    // the carrier is not held, and neither is the man a pass is on its way to
    t.players[8]!.tx = line.u + 8;
    expect(limitedTarget(t, 8, m)).toBeNull();
    pb.tx = line.u + 8;
    t.pass = { from: 8, to: 9 + 0, x: 0, y: 0, until: m.steps + 60 };
    expect(limitedTarget(t, 9, m)).toBeNull();
    // and nobody of the team without the ball is held by this
    expect(limitedTarget(m.brains!.teams[1], 9, m)).toBeNull();
  });

  it('the back four stand level while the other team has the ball: one depth for all four, a marker does not step above it', () => {
    const m = held();
    const t = m.brains!.teams[1];
    const xs: number[] = [];
    for (const slot of [1, 2, 3, 4]) {
      const pb = t.players[slot]!;
      pb.state = 'hold';
      pb.tx = -10 * (slot + 1); // wherever they were planned to stand
      pb.ty = slot * 5;
      xs.push(limitedTarget(t, slot, m)!.x);
    }
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(1e-9);
    // a marker planned above the line is brought back to it, one planned deeper is left alone
    const high = t.players[2]!;
    high.state = 'mark';
    high.tx = xs[0]! + 6 * m.attackDir[1]!; // 6 m further up the pitch than the line (team 1 attacks -x)
    expect((limitedTarget(t, 2, m) as { x: number }).x).toBeCloseTo(xs[0]!, 9);
    high.tx = xs[0]! - 6 * m.attackDir[1]!;
    expect(limitedTarget(t, 2, m)).toBeNull();
  });

  it('the carrier does not play a teammate who is offside when it leaves his foot, and does play one who is level or back', () => {
    const m = held();
    const t = m.brains!.teams[0];
    const w = m.world;
    const line = offsideLine(w, 0, 1);
    // Hard difficulty looks furthest; use the match's own (normal): a man 3 m past the line is out, 3 m inside is not
    w.placePlayer(9, line.u + 3, 4, 0);
    expect(receiverOffside(m, t, w.players[9]!, 0.3)).toBe(true);
    w.placePlayer(9, line.u - 3, 4, 0);
    expect(receiverOffside(m, t, w.players[9]!, 0.3)).toBe(false);
    // a man a hair past it is let off (the passer cannot see it to that fineness: ONSIDE.tolerance), but the same man at a sprint is a metre further on a moment later
    w.placePlayer(9, line.u - 0.1, 4, 0);
    expect(receiverOffside(m, t, w.players[9]!, 0.3)).toBe(false);
    w.players[9]!.speed = 8;
    expect(receiverOffside(m, t, w.players[9]!, 0.3)).toBe(true);
  });
});
