import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { SIM } from '../src/sim/config';
import { Match } from '../src/sim/match';
import { KNOCKOUT, ShootoutTally, takerOrders } from '../src/sim/rules/knockout';
import type { SetPiece } from '../src/sim/rules/restarts';
import { NO_INPUT, type SimInput } from '../src/sim/world';

/**
 * Cup mode's knockout matches (src/sim/rules/knockout.ts): extra time and kicks from the penalty mark. The clock is moved on by hand to
 * the end of a half (`stepInHalf` is the match's own counter), so each path is reached in a few steps; the kicks themselves are real
 * penalties of the match, taken by the computer or by a scripted person.
 */

const L = SIM.pitch.length;
const inp = (o: Partial<SimInput>): SimInput => ({ ...NO_INPUT, ...o });
const ko = (m: Match) => m.knockout!;

/** The clock to the last step of the second half: the next step ends the ninety minutes. */
function endOfNinety(m: Match): void {
  m.half = 2;
  m.stepInHalf = m.halfSteps - 1;
}
/** The clock to the last step of the half of extra time being played. */
function endOfExtraHalf(m: Match): void {
  m.stepInHalf = ko(m).periodSteps - 1;
}

/** A knockout match moved on to the start of the shoot-out at 0-0. */
function toShootout(seed: number, humans?: { team: 0 | 1 }[]): Match {
  const m = new Match(HOME_TEST, AWAY_TEST, { seed, knockout: true, ...(humans ? { humans } : {}) });
  endOfNinety(m);
  m.step();
  endOfExtraHalf(m);
  m.step();
  endOfExtraHalf(m);
  m.step();
  expect(ko(m).inShootout).toBe(true);
  return m;
}

/** The Laws' rule, written out again: the number of kicks after which a shoot-out with these results is decided (null: not yet). */
function decidedAfter(kicks: readonly { team: 0 | 1; scored: boolean }[], rounds = 5): number | null {
  const taken = [0, 0];
  const goals = [0, 0];
  for (let k = 0; k < kicks.length; k++) {
    const { team, scored } = kicks[k]!;
    taken[team]!++;
    if (scored) goals[team]!++;
    const [a, b] = goals as [number, number];
    const [ta, tb] = taken as [number, number];
    if (ta + tb < 2 * rounds) {
      if (a > b + (rounds - tb) || b > a + (rounds - ta)) return k + 1;
    } else if (ta === tb && a !== b) return k + 1;
  }
  return null;
}

/**
 * Plays a shoot-out to the end. `shoots(team, kickOfTeam)` says whether the person on that team strikes his kick (a person who does not
 * never presses Shoot: the set-up gives up and it is a miss). People in goal never dive. Watches every step and returns what it saw.
 */
function playShootout(m: Match, shoots: (team: 0 | 1, nth: number) => boolean = () => true, maxSteps = 120_000) {
  const s = ko(m).shootout!;
  const seen = { ends: new Set<number>(), score: [m.score[0], m.score[1]], clock: '', kickers: [] as number[], moved: 0, aimedBy: [] as number[], keeperDived: 0 };
  let placedAt: Array<{ x: number; y: number }> | null = null;
  const hold = [0, 0];
  for (let step = 0; step < maxSteps && !m.finished; step++) {
    const sp = m.setPiece as SetPiece | null;
    const humans: SimInput[] = [];
    for (let h = 0; h < (m.control?.seats.length ?? 0); h++) {
      const team = m.control!.seats[h]!.team;
      const taking = sp && sp.kind === 'penalty' && m.controlled(h) === sp.taker;
      if (taking && shoots(team, s.tally.taken[team]) && sp.goStep >= 0) {
        // aim towards the right-hand post with the stick for a moment, then hold Shoot and let go
        hold[h]!++;
        humans.push(inp({ x: 0.8, shoot: hold[h]! > 20 && hold[h]! < 20 + 30 }));
      } else humans.push(inp({}));
      if (!taking) hold[h] = 0;
    }
    if (sp && sp.kind === 'penalty') seen.ends.add(sp.side);
    const before = s.kicks.length;
    const phase = s.phase;
    m.step([], humans);
    if (m.lastAimShot && m.lastAimShot.step === m.steps - 1 && m.control && m.control.humanOf(m.lastAimShot.taker) >= 0) seen.aimedBy.push(m.lastAimShot.taker);
    // nobody but the taker and the keeper moves while a kick is on
    if (s.phase === 'flight' && phase === 'setup') placedAt = m.world.players.map((p) => ({ x: p.x, y: p.y }));
    if (placedAt && (s.phase === 'flight' || s.kicks.length > before)) {
      m.world.players.forEach((p, i) => {
        if (i === s.taker || i === s.keeper || !p.active) return;
        seen.moved = Math.max(seen.moved, Math.hypot(p.x - placedAt![i]!.x, p.y - placedAt![i]!.y));
      });
    }
    if (s.kicks.length > before) {
      placedAt = null;
      seen.kickers.push(s.kicks.at(-1)!.taker);
    }
  }
  seen.clock = `${m.clock.minute}:${m.clock.second}`;
  return seen;
}

describe('the shoot-out tally, by the Laws', () => {
  const play = (first: 0 | 1, results: string): ShootoutTally => {
    const t = new ShootoutTally(first);
    for (const r of results) t.record(r === 'o');
    return t;
  };

  it('the teams kick alternately, the first team first', () => {
    const t = new ShootoutTally(1);
    const order: number[] = [];
    for (let k = 0; k < 6; k++) {
      order.push(t.next);
      t.record(true);
    }
    expect(order).toEqual([1, 0, 1, 0, 1, 0]);
  });

  it('stops early once one side cannot be caught: 3 goals to none after three kicks each', () => {
    // o = scored, x = missed; team 0 first: 0 o, 1 x, 0 o, 1 x, 0 o (3-0, team 1 still has 3 left: not yet), 1 x (3-0 with 2 left: decided)
    const t = new ShootoutTally(0);
    for (const [k, r] of [...'oxoxo'].entries()) {
      t.record(r === 'o');
      expect(t.winner, `after kick ${k + 1}`).toBe(-1);
    }
    t.record(false);
    expect(t.winner).toBe(0);
    expect(t.kicks.length).toBe(6);
  });

  it('the side that kicks second can win before its fifth kick is needed, and the other way round', () => {
    // team 1 first and scores all; team 0 misses twice, then scores: 3-1 after three each is not decided (team 0 could reach 3), 4-1 is
    expect(play(1, 'oxoxoo').winner).toBe(-1);
    const t = play(1, 'oxoxooo');
    expect(t.winner).toBe(1);
    expect(t.taken).toEqual([3, 4]);
    // and a further kick changes nothing
    t.record(true);
    expect(t.kicks.length).toBe(7);
    // team 0 kicks second and wins 3-0 after three each, with team 1's last two never needed
    const second = play(1, 'xoxoxo');
    expect(second.winner).toBe(0);
    expect(second.taken).toEqual([3, 3]);
  });

  it('4-3 after five each wins; level after five goes to sudden death, decided after a pair that differ', () => {
    expect(play(0, 'ooooooooox').winner).toBe(0); // 5-4 after ten kicks
    const level = play(0, 'oooooooooo'); // 5-5
    expect(level.winner).toBe(-1);
    expect(level.inFirstRound).toBe(false);
    level.record(true); // 6-5, team 1 still to kick
    expect(level.winner).toBe(-1);
    level.record(true); // 6-6
    expect(level.winner).toBe(-1);
    level.record(false);
    level.record(true); // 6-7
    expect(level.winner).toBe(1);
    expect(level.kicks.length).toBe(14);
  });

  it('agrees with the rule written out again, for every sequence of the first twelve kicks', () => {
    for (let mask = 0; mask < 1 << 12; mask++) {
      const results = Array.from({ length: 12 }, (_, k) => ((mask >> k) & 1) === 1);
      const t = new ShootoutTally((mask & 1) as 0 | 1);
      const kicks: { team: 0 | 1; scored: boolean }[] = [];
      for (const r of results) {
        if (t.winner >= 0) break;
        kicks.push({ team: t.next, scored: r });
        t.record(r);
      }
      const want = decidedAfter(kicks);
      expect(t.winner >= 0 ? t.kicks.length : null).toBe(want);
    }
  });
});

describe('a knockout match', () => {
  it('is the same match as an ordinary one with the same seed before the ninety minutes are up', () => {
    const a = new Match(HOME_TEST, AWAY_TEST, { seed: 7, addedTime: true, computerSubs: true });
    const b = new Match(HOME_TEST, AWAY_TEST, { seed: 7, addedTime: true, computerSubs: true, knockout: true });
    expect(a.knockout).toBeNull();
    for (let s = 0; s < 4000; s++) {
      a.step();
      b.step();
    }
    const sa = a.snapshot();
    const sb = b.snapshot();
    expect(sb.rngState).toBe(sa.rngState);
    expect(sb.world).toEqual(sa.world);
    expect(sb.score).toEqual(sa.score);
  });

  it('won in the ninety minutes: full time as ever, no extra time', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 3, knockout: true });
    endOfNinety(m);
    m.score[0] = 2;
    m.score[1] = 1;
    m.step();
    expect(m.finished).toBe(true);
    expect(m.lastEvents.fullTime).toBe(true);
    expect(ko(m).period).toBe(0);
    expect(ko(m).decidedIn).toBe('normal');
    expect(ko(m).winner(m)).toBe(0);
    expect(ko(m).penalties).toBeNull();
    expect(m.clock).toEqual({ minute: 90, second: 0 });
  });

  it('an ordinary match level at full time simply ends', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 3 });
    endOfNinety(m);
    m.step();
    expect(m.finished).toBe(true);
  });

  it('level after ninety minutes: two halves of extra time, a third of a half each, the sides changing ends, and won in extra time', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 4, knockout: true, halfMinutes: 3 });
    expect(ko(m).periodSteps).toBe(Math.round(m.halfSteps / 3));
    endOfNinety(m);
    const dir = [m.attackDir[0], m.attackDir[1]];
    m.step();
    expect(m.finished).toBe(false);
    expect(m.lastEvents.fullTime).toBe(false);
    expect(ko(m).period).toBe(1);
    expect(m.lastEvents.restart).toBe('kickoff');
    expect(m.attackDir).toEqual([-dir[0]!, -dir[1]!]);
    expect(m.clock).toEqual({ minute: 90, second: 0 });
    // the clock runs at the speed of the ninety minutes: half the period is 7:30 of match time
    for (let s = 0; s < ko(m).periodSteps / 2; s++) m.step();
    expect(m.clock.minute).toBe(97);
    expect(m.addedMinutes).toBe(0);
    endOfExtraHalf(m);
    const kicked = m.kickoffTeam;
    m.step();
    expect(ko(m).period).toBe(2);
    expect(m.kickoffTeam).toBe(1 - kicked);
    expect(m.attackDir).toEqual(dir);
    expect(m.clock).toEqual({ minute: 105, second: 0 });
    m.score[1] = 1;
    endOfExtraHalf(m);
    m.step();
    expect(m.finished).toBe(true);
    expect(ko(m).decidedIn).toBe('extra');
    expect(ko(m).winner(m)).toBe(1);
    expect(m.clock).toEqual({ minute: 120, second: 0 });
  });

  it('extra time is played for real: the players play on through both halves', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 5, knockout: true, halfMinutes: 3, addedTime: true, computerSubs: true });
    endOfNinety(m);
    m.step();
    const ball0 = { x: m.world.ball.x, y: m.world.ball.y };
    let travelled = 0;
    for (let s = 0; s < ko(m).periodSteps * 2 + 2000 && !m.finished && !ko(m).inShootout; s++) {
      const b = m.world.ball;
      const x = b.x;
      const y = b.y;
      m.step();
      travelled += Math.hypot(m.world.ball.x - x, m.world.ball.y - y);
    }
    expect(travelled).toBeGreaterThan(300);
    expect(ball0).toEqual({ x: 0, y: 0 });
    expect(m.finished || ko(m).inShootout).toBe(true);
    if (m.finished) expect(ko(m).decidedIn).toBe('extra');
  }, 30_000);
});

describe('kicks from the penalty mark', () => {
  it('level after extra time: the clock stops at 120:00, everybody is put in the centre circle, and the first kick is a penalty at the chosen goal', () => {
    const m = toShootout(11);
    const s = ko(m).shootout!;
    expect(m.clock).toEqual({ minute: 120, second: 0 });
    expect(s.phase).toBe('start');
    for (let i = 0; i < 300 && s.phase === 'start'; i++) m.step();
    expect(s.phase).toBe('setup');
    const sp = m.setPiece as SetPiece;
    expect(sp.kind).toBe('penalty');
    expect(sp.side).toBe(s.end);
    expect(sp.team).toBe(s.tally.first);
    expect(sp.taker).toBe(s.order[sp.team]![0]);
    // the defending keeper is in that goal; everybody else but the taker waits in or near the centre circle, the other keeper outside the area
    expect(Math.abs(m.world.players[sp.keeper]!.x)).toBeGreaterThan(L / 2 - 1);
    expect(Math.sign(m.world.players[sp.keeper]!.x)).toBe(s.end);
    m.world.players.forEach((p, i) => {
      if (i === sp.taker || i === sp.keeper || !p.active) return;
      if (i % 11 === 0) expect(Math.abs(p.x)).toBeLessThan(L / 2 - SIM.keeper.areaDepth);
      else expect(Math.hypot(p.x, p.y)).toBeLessThan(9.15);
    });
    expect(m.clock).toEqual({ minute: 120, second: 0 });
  });

  it('the order of takers: the men on the pitch, best finishers first, the keeper last, the same number on each side', () => {
    const m = toShootout(12);
    m.world.setActive(13, false); // a man of team 1 is off the pitch
    const [a, b] = takerOrders(m);
    expect(b!.length).toBe(10);
    expect(a!.length).toBe(10);
    expect(b).not.toContain(13);
    expect(a!.at(-1)).toBe(0);
    expect(b!.at(-1)).toBe(11);
    const shoot = (i: number) => (m.world.players[i]!.ratings.shooting ?? 75) * 2 + (m.world.players[i]!.ratings.shotPower ?? 75);
    for (let k = 1; k < a!.length - 1; k++) expect(shoot(a![k - 1]!)).toBeGreaterThanOrEqual(shoot(a![k]!));
  });

  it('a computer shoot-out: the Laws hold, it ends the match and it is the same every time with the same seed', () => {
    const run = () => {
      const m = toShootout(21);
      const seen = playShootout(m);
      return { m, seen };
    };
    const { m, seen } = run();
    const s = ko(m).shootout!;
    expect(m.finished).toBe(true);
    expect(m.lastEvents.fullTime).toBe(true);
    expect(ko(m).decidedIn).toBe('penalties');
    expect(s.winner).toBeGreaterThanOrEqual(0);
    expect(ko(m).winner(m)).toBe(s.winner);
    // every kick at one goal, the teams alternating, each team's takers in its order, and it stopped the moment it was decided
    expect([...seen.ends]).toEqual([s.end]);
    s.kicks.forEach((k, n) => expect(k.team).toBe(n % 2 === 0 ? s.tally.first : 1 - s.tally.first));
    const nth = [0, 0];
    for (const k of s.kicks) {
      const list = s.order[k.team]!;
      expect(k.taker).toBe(list[nth[k.team]! % list.length]);
      nth[k.team]!++;
    }
    expect(s.kicks.length).toBe(decidedAfter(s.kicks));
    // shoot-out goals are not goals of the match; the clock stayed at 120:00; nobody else moved while a kick was on
    expect([m.score[0], m.score[1]]).toEqual(seen.score);
    expect(seen.clock).toBe('120:0');
    expect(seen.moved).toBeLessThan(0.05);
    // the same seed: the same kicks
    const again = run();
    expect(ko(again.m).shootout!.kicks).toEqual(s.kicks);
  }, 60_000);

  it('early finish with people: one side scores, the other never shoots, and the shoot-out stops as soon as it is decided', () => {
    const m = toShootout(31, [{ team: 0 }, { team: 1 }]);
    const seen = playShootout(m, (team) => team === 0);
    const s = ko(m).shootout!;
    expect(m.finished).toBe(true);
    expect(s.winner).toBe(0);
    // team 1's kicks were never taken: all misses
    for (const k of s.kicks) if (k.team === 1) expect(k.scored).toBe(false);
    expect(s.kicks.length).toBe(decidedAfter(s.kicks));
    // the person's kicks went through the penalty aiming (the aim mark), struck by his own taker
    expect(seen.aimedBy.length).toBeGreaterThan(0);
    for (const t of seen.aimedBy) expect(m.teamOf(t)).toBe(0);
    if (s.tally.scored[0] >= 3 && s.kicks.slice(0, 6).filter((k) => k.team === 0 && k.scored).length === 3) expect(s.kicks.length).toBeLessThan(10);
  }, 60_000);

  it('sudden death: nobody scores in the first five each, then the first pair that differ decides it', () => {
    const m = toShootout(41, [{ team: 0 }, { team: 1 }]);
    playShootout(m, (team, nth) => team === 0 && nth >= KNOCKOUT.kicks);
    const s = ko(m).shootout!;
    expect(m.finished).toBe(true);
    expect(s.winner).toBe(0);
    expect(s.kicks.length).toBeGreaterThanOrEqual(12);
    expect(s.kicks.length % 2).toBe(0);
    expect(s.kicks.slice(0, 10).every((k) => !k.scored)).toBe(true);
    const last = s.kicks.slice(-2);
    expect(last.find((k) => k.team === 0)!.scored).toBe(true);
    expect(last.find((k) => k.team === 1)!.scored).toBe(false);
    // in sudden death every taker has kicked once before anybody kicks twice
    const zero = s.kicks.filter((k) => k.team === 0).map((k) => k.taker);
    expect(new Set(zero.slice(0, s.order[0]!.length)).size).toBe(Math.min(zero.length, s.order[0]!.length));
  }, 60_000);

  it('a person in goal dives with the stick at a computer kick, as at any penalty', () => {
    const m = toShootout(51, [{ team: 0 }]);
    const s = ko(m).shootout!;
    let dived = false;
    for (let step = 0; step < 40_000 && !m.finished && !dived; step++) {
      const sp = m.setPiece as SetPiece | null;
      const keeping = s.team === 1 && (s.phase === 'setup' || s.phase === 'flight') && m.controlled(0) === s.keeper;
      const kickOn = keeping && (s.phase === 'flight' || (sp !== null && (m.world.players[sp.taker]!.kick.active || m.world.lastKick.step >= 0)));
      m.step([], [inp({ x: kickOn ? -1 : 0 })]);
      if (keeping && m.world.players[s.keeper]!.keeper.mode === 'diving') dived = true;
    }
    expect(dived).toBe(true);
  }, 60_000);
});

describe('a whole knockout match from the kick-off', () => {
  it('ends with a winner, however it is decided', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 9, knockout: true, halfMinutes: 3, addedTime: true, computerSubs: true });
    for (let s = 0; s < 200_000 && !m.finished; s++) m.step();
    expect(m.finished).toBe(true);
    const k = ko(m);
    expect(k.winner(m)).toBeGreaterThanOrEqual(0);
    if (k.decidedIn === 'normal') expect(m.score[0]).not.toBe(m.score[1]);
    if (k.decidedIn === 'extra') expect(m.clock.minute).toBe(120);
    if (k.decidedIn === 'penalties') expect(k.penalties![0]).not.toBe(k.penalties![1]);
  }, 60_000);
});
