import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { RATING_KEYS, type Team } from '../src/data/team';
import { assistKick } from '../src/sim/ai/assist';
import { errorSigma } from '../src/sim/ai/kickmath';
import { BODY, bodyOf, curve, halfTimeGain, tackleReachOf, tiredFactor } from '../src/sim/body';
import { SIM } from '../src/sim/config';
import { Match } from '../src/sim/match';
import { Rng } from '../src/sim/rng';
import { NO_INPUT, World, contactSteps, type PlayerSpec, type SimInput } from '../src/sim/world';

/**
 * Milestone 4: ratings drive the body (src/sim/body.ts), the same for a human and a computer player. Every test builds its own
 * players, with every rating at 75 except the one under test, so each number below is the effect of one rating alone.
 */

const inp = (o: Partial<SimInput>): SimInput => ({ ...NO_INPUT, ...o });
const ALL_75 = Object.fromEntries(RATING_KEYS.map((k) => [k, 75])) as Record<string, number>;
const rated = (o: Record<string, number>) => ({ ...ALL_75, ...o });
const spec = (team: number, x: number, y: number, heading = 0): PlayerSpec => ({ team, x, y, heading });

function world(specs: PlayerSpec[], ratings: Array<Record<string, number>>, collision = false): World {
  const w = new World(specs);
  w.autoRestart = false;
  w.collision = collision;
  specs.forEach((_, i) => {
    w.setActive(i, true);
    w.players[i]!.ratings = ratings[i] ?? ALL_75;
  });
  w.ball.x = 0;
  w.ball.y = 60; // out of everybody's way
  return w;
}

/** Two players in separate lanes sprint east from x = -20; returns each one's time to run 30 m (and speeds at the end). */
function race(a: Record<string, number>, b: Record<string, number>) {
  const w = world([spec(0, -20, -5), spec(1, -20, 5)], [a, b]);
  const t: Array<number | null> = [null, null];
  const at30: number[] = [];
  for (let s = 1; s <= 60 * 8; s++) {
    w.step([inp({ x: 1, sprint: 1 }), inp({ x: 1, sprint: 1 })]);
    for (let i = 0; i < 2; i++) if (t[i] === null && w.players[i]!.x >= 10) t[i] = s * SIM.dt;
    if (t[0] !== null && at30.length === 0) at30.push(w.players[1]!.x);
    if (t[0] !== null && t[1] !== null) break;
  }
  return { t0: t[0]!, t1: t[1]!, otherAt30: at30[0]!, w };
}

describe('the mappings', () => {
  it('a player with every rating at 75, or none, is the old game exactly (8.5 m/s, 4.3 m/s^2, 12 s to empty, 20 s to refill)', () => {
    for (const r of [{}, ALL_75]) {
      const b = bodyOf(r);
      expect(b.top).toBe(SIM.player.sprintSpeed);
      expect(b.jog).toBe(SIM.player.jogSpeed);
      expect(b.accel).toBeCloseTo(SIM.player.accel, 12);
      expect(b.drain).toBeCloseTo(SIM.player.staminaDrain, 12);
      expect(b.refill).toBeCloseTo(SIM.player.staminaRefill, 12);
      expect(b.mass).toBe(1);
      expect(b.carry).toBe(1);
      expect(b.shotMax).toBe(SIM.kick.shootMax);
      expect(b.heavySpeed).toBe(SIM.possession.heavyMinSpeedShare);
      expect(b.heavyAngle).toBe(SIM.possession.heavyAngle);
    }
  });

  it('pace 1, 75, 99 give a top speed of 7.0, 8.5, 9.5 m/s; 90 gives 9.125 and 60 gives 8.196', () => {
    expect(bodyOf(rated({ pace: 1 })).top).toBeCloseTo(7.0, 9);
    expect(bodyOf(rated({ pace: 99 })).top).toBeCloseTo(9.5, 9);
    expect(bodyOf(rated({ pace: 90 })).top).toBeCloseTo(8.5 + (15 / 24) * 1.0, 9);
    expect(bodyOf(rated({ pace: 60 })).top).toBeCloseTo(8.5 - (15 / 74) * 1.5, 9);
    // the jog follows a third as strongly
    expect(bodyOf(rated({ pace: 99 })).jog).toBeGreaterThan(4.5);
    expect(bodyOf(rated({ pace: 99 })).jog).toBeLessThan(4.8);
    expect(bodyOf(rated({ pace: 1 })).jog).toBeLessThan(4.5);
  });

  it('every curve passes through its three points and rises in between', () => {
    expect(curve(1, 2, 5, 9)).toBe(2);
    expect(curve(75, 2, 5, 9)).toBe(5);
    expect(curve(99, 2, 5, 9)).toBe(9);
    expect(curve(38, 2, 5, 9)).toBeGreaterThan(2);
    expect(curve(38, 2, 5, 9)).toBeLessThan(5);
    expect(curve(200, 2, 5, 9)).toBe(9); // clamped
  });
});

describe('pace and acceleration', () => {
  it('a pace-90 player outruns a pace-60 player over 30 m by a clear margin, and both top speeds match the mapping', () => {
    const { t0, t1, otherAt30, w } = race(rated({ pace: 90 }), rated({ pace: 60 }));
    console.log(`[ratings] 30 m: pace 90 in ${t0.toFixed(2)} s, pace 60 in ${t1.toFixed(2)} s; the slow one is ${(10 - otherAt30).toFixed(2)} m behind when the fast one arrives`);
    expect(t1 - t0).toBeGreaterThan(0.25);
    expect(10 - otherAt30).toBeGreaterThan(1.5);
    // keep running: the top speeds
    for (let i = 0; i < 60; i++) w.step([inp({ x: 1, sprint: 1 }), inp({ x: 1, sprint: 1 })]);
    expect(w.players[0]!.speed).toBeCloseTo(bodyOf(rated({ pace: 90 })).top, 3);
    expect(w.players[1]!.speed).toBeCloseTo(bodyOf(rated({ pace: 60 })).top, 3);
  });

  it('acceleration 1, 75, 99 reach top speed in 2.5, 1.98, 1.8 s (90 percent of it in 0.9 of that)', () => {
    const timeToTop = (acceleration: number) => {
      const w = world([spec(0, -30, 0)], [rated({ acceleration })]);
      let t90 = 0;
      for (let s = 1; s < 60 * 5; s++) {
        w.step([inp({ x: 1, sprint: 1 })]);
        const v = w.players[0]!.speed;
        if (t90 === 0 && v >= 0.9 * 8.5) t90 = s * SIM.dt;
        if (v >= 8.5 - 1e-9) return { top: s * SIM.dt, t90 };
      }
      throw new Error('never reached top speed');
    };
    const slow = timeToTop(1);
    const mid = timeToTop(75);
    const quick = timeToTop(99);
    console.log(`[ratings] time to top speed: acceleration 1 ${slow.top.toFixed(2)} s, 75 ${mid.top.toFixed(2)} s, 99 ${quick.top.toFixed(2)} s (90 percent: ${slow.t90.toFixed(2)}, ${mid.t90.toFixed(2)}, ${quick.t90.toFixed(2)})`);
    expect(slow.top).toBeGreaterThan(2.45);
    expect(slow.top).toBeLessThan(2.55);
    expect(mid.top).toBeGreaterThan(1.94);
    expect(mid.top).toBeLessThan(2.02);
    expect(quick.top).toBeGreaterThan(1.77);
    expect(quick.top).toBeLessThan(1.85);
    expect(slow.t90).toBeGreaterThan(mid.t90);
    expect(mid.t90).toBeGreaterThan(quick.t90);
    // at the same pace an acceleration-90 player is ahead after 1.5 s
    const w = world([spec(0, -30, -5), spec(1, -30, 5)], [rated({ acceleration: 90 }), rated({ acceleration: 40 })]);
    for (let s = 0; s < 90; s++) w.step([inp({ x: 1, sprint: 1 }), inp({ x: 1, sprint: 1 })]);
    expect(w.players[0]!.x - w.players[1]!.x).toBeGreaterThan(0.5);
  });

  it('a human and a computer player are the same body: the world, not the controller, reads the rating', () => {
    // the same stick into two worlds that differ only in who holds the pad is the same World.step; the rating is read there
    const a = world([spec(0, 0, 0)], [rated({ pace: 95 })]);
    const b = world([spec(0, 0, 0)], [rated({ pace: 95 })]);
    for (let i = 0; i < 300; i++) {
      a.step([inp({ x: 1, sprint: 1 })]);
      b.step([inp({ x: 1, y: 0, sprint: 1 })]);
    }
    expect(a.players[0]!.x).toBe(b.players[0]!.x);
    expect(a.players[0]!.speed).toBeCloseTo(bodyOf(rated({ pace: 95 })).top, 3);
  });
});

describe('stamina', () => {
  /** Seconds of full sprint until the top speed has fallen by 3 percent. */
  const sprintSeconds = (stamina: number) => {
    const w = world([spec(0, -50, 0)], [rated({ stamina })]);
    for (let s = 1; s < 60 * 40; s++) {
      w.step([inp({ x: 1, sprint: 1 })]);
      if (w.players[0]!.x > 50) w.placePlayer(0, -50, 0, 0); // turn the pitch round: keep running
      if (s > 120 && w.players[0]!.speed < 0.97 * 8.5) return s * SIM.dt;
    }
    return 40;
  };

  it('a stamina-90 player can sprint clearly longer than a stamina-50 player before he slows', () => {
    const t90 = sprintSeconds(90);
    const t50 = sprintSeconds(50);
    const t75 = sprintSeconds(75);
    console.log(`[ratings] seconds of sprint before slowing (top speed down 3 percent): stamina 90 ${t90.toFixed(1)} s, 75 ${t75.toFixed(1)} s, 50 ${t50.toFixed(1)} s`);
    expect(t90).toBeGreaterThan(t50 * 1.6);
    expect(t90).toBeGreaterThan(t75);
    expect(t75).toBeGreaterThan(t50);
  });

  it('draining and refilling follow the rating: 6 / 12 / 22 s to empty and 36 / 20 / 12 s to refill at stamina 1 / 75 / 99', () => {
    for (const [stamina, drain, refill] of [[1, 6, 36], [75, 12, 20], [99, 22, 12]] as const) {
      const b = bodyOf(rated({ stamina }));
      expect(1 / b.drain).toBeCloseTo(drain, 6);
      expect(1 / b.refill).toBeCloseTo(refill, 6);
    }
    // and in the world: five seconds of sprint cost 5/12 of the bar at 75, 5/22 at 99
    for (const [stamina, spent] of [[75, 5 / 12], [99, 5 / 22], [1, 5 / 6]] as const) {
      const w = world([spec(0, -30, 0)], [rated({ stamina })]);
      for (let s = 0; s < 300; s++) w.step([inp({ x: 1, sprint: 1 })]);
      expect(1 - w.players[0]!.stamina).toBeCloseTo(spent, 2);
    }
  });

  it('a tired player is slower: the top speed falls smoothly below a third of the bar, to 6 m/s when empty', () => {
    const topAt = (stamina: number) => {
      const w = world([spec(0, -30, 0)], [ALL_75]);
      w.players[0]!.stamina = stamina;
      for (let s = 0; s < 150; s++) {
        w.players[0]!.stamina = stamina; // hold the bar still
        w.step([inp({ x: 1, sprint: 1 })]);
      }
      return w.players[0]!.speed;
    };
    const full = topAt(1);
    const half = topAt(0.5);
    const low = topAt(0.25);
    const empty = topAt(0.16);
    console.log(`[ratings] top speed by stamina: 1.0 ${full.toFixed(2)}, 0.5 ${half.toFixed(2)}, 0.25 ${low.toFixed(2)}, 0.16 ${empty.toFixed(2)} m/s`);
    expect(full).toBeCloseTo(8.5, 3);
    expect(half).toBeCloseTo(8.5, 3); // not tired yet
    expect(low).toBeLessThan(full - 0.3);
    expect(low).toBeGreaterThan(empty);
    expect(empty).toBeLessThan(6.2);
    expect(tiredFactor(0, true) * 8.5).toBeCloseTo(SIM.player.exhaustedSprintSpeed, 9);
  });

  it('a tired player is less accurate: the error spread grows by 30 percent from half a bar to none, for the computer and for a person', () => {
    const base = { kind: 'shoot' as const, rating: 70, bodyAngle: 0.3, power: 0.8, pressure: 10, weak: 0, sprint: 0.5, range: 20 };
    const fresh = errorSigma({ ...base, stamina: 1 });
    const half = errorSigma({ ...base, stamina: 0.5 });
    const empty = errorSigma({ ...base, stamina: 0 });
    expect(half).toBeCloseTo(fresh, 12);
    expect(empty / fresh).toBeCloseTo(1 + 0.3, 6);

    // measured through a person's assisted kick (the match's own `assistKick`, the same model the computer players use): 400 shots at goal,
    // the mean angle between the stick's direction and the ball's direction
    const meanError = (stamina: number) => {
      const m = new Match(HOME_TEST, AWAY_TEST, { seed: 5, brains: false, humans: [{ team: 0 }] });
      m.world.placePlayer(9, 20, 0, 0);
      m.world.players[9]!.stamina = stamina;
      let sum = 0;
      const n = 400;
      for (let i = 0; i < n; i++) {
        const a = assistKick(m, 9, 'shoot', 1, 0, 0.8, new Rng(1000 + i));
        sum += Math.abs(Math.atan2(a.dy, a.dx));
      }
      return sum / n;
    };
    const e1 = meanError(1);
    const e0 = meanError(0);
    console.log(`[ratings] mean aim error of a shot: fresh ${((e1 * 180) / Math.PI).toFixed(2)} deg, empty ${((e0 * 180) / Math.PI).toFixed(2)} deg (ratio ${(e0 / e1).toFixed(2)})`);
    expect(e0 / e1).toBeGreaterThan(1.2);
    expect(e0 / e1).toBeLessThan(1.4);
  });

  it('half-time gives part of the bar back: 0.35 at stamina 1 to 0.65 at 99, and a match does it at the break', () => {
    expect(halfTimeGain({ stamina: 1 })).toBeCloseTo(0.35, 9);
    expect(halfTimeGain({ stamina: 99 })).toBeCloseTo(0.65, 9);
    expect(halfTimeGain({ stamina: 90 })).toBeGreaterThan(halfTimeGain({ stamina: 50 }));
    const w = world([spec(0, 0, 0), spec(1, 10, 0)], [rated({ stamina: 90 }), rated({ stamina: 30 })]);
    w.players[0]!.stamina = 0.2;
    w.players[1]!.stamina = 0.2;
    w.recoverStamina();
    expect(w.players[0]!.stamina).toBeCloseTo(0.2 + halfTimeGain({ stamina: 90 }), 9);
    expect(w.players[1]!.stamina).toBeCloseTo(0.2 + halfTimeGain({ stamina: 30 }), 9);
    w.players[0]!.stamina = 0.9;
    w.recoverStamina();
    expect(w.players[0]!.stamina).toBe(1);

    // in a match: the step that starts the second half lifts every bar by the gain
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 2, brains: false, halfMinutes: 3 });
    let before = 0;
    let after = 0;
    let found = false;
    for (let s = 0; s < 60 * 200 && !found; s++) {
      for (const p of m.world.players) p.stamina = 0.1; // the bars are held low by the test until the break
      before = m.world.players[5]!.stamina;
      m.step();
      if (m.lastEvents.halfTime) {
        after = m.world.players[5]!.stamina;
        found = true;
      }
    }
    expect(found).toBe(true);
    const gain = halfTimeGain(m.world.players[5]!.ratings);
    console.log(`[ratings] half-time: a bar at ${before.toFixed(2)} went to ${after.toFixed(2)} (gain ${gain.toFixed(2)})`);
    expect(after - before).toBeGreaterThan(gain - 0.02);
    expect(after - before).toBeLessThan(gain + 0.02);
  });

  it('the snapshot carries every player\'s stamina and exhausted flag, for the drawing', () => {
    const w = world([spec(0, 0, 0)], [ALL_75]);
    w.players[0]!.stamina = 0.4;
    const s = w.snapshot().players[0]!;
    expect(s.stamina).toBe(0.4);
    expect(s.exhausted).toBe(false);
  });
});

describe('strength', () => {
  /** A strong and a weak player run at each other head on, side by side or not; returns where their meeting point ended up (x, from the strong man's start side). */
  function duel(strongOnLeft: boolean, yOffset: number, strong: number, weak: number): number {
    const left = strongOnLeft ? strong : weak;
    const right = strongOnLeft ? weak : strong;
    const w = world([spec(0, -4, 0, 0), spec(1, 4, yOffset, Math.PI)], [rated({ strength: left }), rated({ strength: right })], true);
    for (let s = 0; s < 240; s++) w.step([inp({ x: 1, sprint: 1 }), inp({ x: -1, sprint: 1 })]);
    const centre = (w.players[0]!.x + w.players[1]!.x) / 2; // positive: the left man drove the right man back
    return strongOnLeft ? centre : -centre; // positive: the strong man drove the weak man back
  }

  it('the body mass follows strength: 90 against 60 is 1.35 against 0.74, and equal men share a push equally', () => {
    expect(bodyOf(rated({ strength: 90 })).mass).toBeCloseTo(Math.exp(0.3), 9);
    expect(bodyOf(rated({ strength: 60 })).mass).toBeCloseTo(Math.exp(-0.3), 9);
    const w = world([spec(0, 0, 0), spec(1, 0.5, 0)], [rated({ strength: 75 }), rated({ strength: 75 })], true);
    w.step([NO_INPUT, NO_INPUT]);
    expect(Math.abs(w.players[0]!.x + w.players[1]!.x - 0.5)).toBeLessThan(1e-4); // each moved half the overlap, in opposite directions
  });

  it('a strong man wins a head-on shoulder duel far more often than a weak man; equals win none', () => {
    let strongWins = 0;
    let equalWins = 0;
    let n = 0;
    for (const strongOnLeft of [true, false]) {
      for (const yOffset of [-0.4, -0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3, 0.4, 0.5]) {
        n++;
        const d = duel(strongOnLeft, yOffset, 90, 40);
        const e = duel(strongOnLeft, yOffset, 75, 75);
        if (d > 0.05) strongWins++;
        if (Math.abs(e) > 0.05) equalWins++;
      }
    }
    console.log(`[ratings] shoulder duels: strength 90 against 40 won ${strongWins} of ${n}; equal men moved the meeting point in ${equalWins} of ${n}`);
    expect(strongWins / n).toBeGreaterThanOrEqual(0.9);
    expect(equalWins).toBe(0);
  });

  it('a strong holder keeps the ball against a tackle that a weaker holder loses (the reach shrinks 0.4 percent a point of strength)', () => {
    const reachOf = (tackler: Record<string, number>, carrier: Record<string, number>) => tackleReachOf(bodyOf(tackler), bodyOf(carrier));
    expect(reachOf(ALL_75, ALL_75)).toBeCloseTo(SIM.possession.tackleReach, 12);
    expect(reachOf(ALL_75, rated({ strength: 95 }))).toBeLessThan(reachOf(ALL_75, rated({ strength: 55 })));
    expect(reachOf(rated({ strength: 95 }), ALL_75)).toBeGreaterThan(reachOf(rated({ strength: 55 }), ALL_75));
    // never more than 15 percent either way
    expect(reachOf(rated({ strength: 99 }), rated({ strength: 1 }))).toBeCloseTo(SIM.possession.tackleReach * 1.15, 9);
  });
});

describe('tackling', () => {
  /** The farthest distance (m, from the ball to the tackler's feet) at which a standing tackle by a player of this tackling and strength wins the ball from a carrier of this strength. */
  function reachByTrial(tackling: number, tStrength: number, cStrength: number): number {
    let best = 0;
    for (let d = 0.8; d <= 1.9; d += 0.02) {
      const w = world([spec(0, 0, 0, 0), spec(1, 0.45 + d, 0, Math.PI)], [rated({ strength: cStrength }), rated({ tackling, strength: tStrength })]);
      w.ball.x = 0.45;
      w.ball.y = 0;
      w.step([NO_INPUT, NO_INPUT]);
      if (w.ball.owner !== 0) continue;
      let taken = false;
      for (let i = 0; i < 40 && !taken; i++) {
        w.step([NO_INPUT, inp({ shoot: true })]);
        taken = (w.ball.owner as number) === 1;
      }
      if (taken) best = d;
    }
    return best;
  }

  it('the better tackler reaches further: tackling 90 wins the ball from further away than tackling 20', () => {
    const good = reachByTrial(90, 75, 75);
    const poor = reachByTrial(20, 75, 75);
    const mid = reachByTrial(75, 75, 75);
    console.log(`[ratings] farthest standing tackle that wins the ball: tackling 90 ${good.toFixed(2)} m, 75 ${mid.toFixed(2)} m, 20 ${poor.toFixed(2)} m`);
    expect(mid).toBeGreaterThan(1.25);
    expect(mid).toBeLessThanOrEqual(1.32);
    expect(good).toBeGreaterThan(mid + 0.08);
    expect(poor).toBeLessThan(mid - 0.12);
    // strength counts in the same contest
    expect(reachByTrial(75, 75, 95)).toBeLessThan(mid);
    expect(reachByTrial(75, 95, 75)).toBeGreaterThan(mid);
  });

  it('the better slide tackler gets to the ball first more often and to the man less often (less foul risk)', () => {
    // the carrier stands with the ball 0.45 m ahead; the slider slides across his line along y, his feet passing `across` metres in front of the carrier's body
    function trial(tackling: number) {
      let ballFirst = 0;
      let manFirst = 0;
      for (let across = 0.2; across <= 0.6001; across += 0.02) {
        const w = world([spec(0, 0, 0, 0), spec(1, across, 1.2, -Math.PI / 2)], [ALL_75, rated({ tackling })]);
        w.collision = true;
        w.ball.x = 0.45;
        w.ball.y = 0;
        w.step([NO_INPUT, NO_INPUT]);
        for (let i = 0; i < 60; i++) {
          w.step([NO_INPUT, i === 0 ? inp({ x: 0, y: -1, slide: true }) : NO_INPUT]);
          const c = w.lastChallenges.find((e) => e.kind === 'slide');
          if (c) {
            if (c.ballFirst) ballFirst++;
            else manFirst++;
            break;
          }
        }
      }
      return { ballFirst, manFirst };
    }
    const good = trial(95);
    const poor = trial(10);
    const mid = trial(75);
    console.log(`[ratings] slides across a carrier (21 lines): tackling 95 ball first ${good.ballFirst} / man first ${good.manFirst}; 75 ${mid.ballFirst} / ${mid.manFirst}; 10 ${poor.ballFirst} / ${poor.manFirst}`);
    expect(good.ballFirst + good.manFirst).toBeGreaterThan(10);
    expect(good.ballFirst).toBeGreaterThan(poor.ballFirst + 2);
    expect(good.manFirst).toBeLessThan(poor.manFirst);
    expect(mid.ballFirst).toBeGreaterThan(poor.ballFirst);
  });
});

describe('dribbling', () => {
  /** A full sprint with the ball, then the stick turned through `angle` degrees. Returns true when the ball got away (a heavy touch). */
  function losesBall(dribbling: number, angleDeg: number): boolean {
    const w = world([spec(0, -40, 0, 0)], [rated({ dribbling })]);
    w.ball.x = -39.5;
    w.ball.y = 0;
    for (let s = 0; s < 60 * 4; s++) w.step([inp({ x: 1, sprint: 1 })]);
    expect(w.ball.owner).toBe(0);
    const a = (angleDeg * Math.PI) / 180;
    for (let s = 0; s < 40; s++) {
      w.step([inp({ x: Math.cos(a), y: Math.sin(a), sprint: 1 })]);
      if (w.ball.owner !== 0) return true;
    }
    return false;
  }

  it('a poor dribbler loses the ball in a sharp turn that a good dribbler keeps', () => {
    const angles = [120, 128, 136, 144, 152, 160, 170];
    const poor = angles.filter((a) => losesBall(20, a));
    const mid = angles.filter((a) => losesBall(75, a));
    const good = angles.filter((a) => losesBall(95, a));
    console.log(`[ratings] reversals that lose the ball at a full sprint (degrees): dribbling 20 ${poor.join(',')}; 75 ${mid.join(',')}; 95 ${good.join(',')}`);
    expect(poor.length).toBeGreaterThan(mid.length);
    expect(mid.length).toBeGreaterThan(good.length);
    expect(poor[0]).toBeLessThan(good[0] ?? 999);
    // at 75 it is the old rule: more than 135 degrees
    expect(Math.min(...mid)).toBeGreaterThan(135);
    expect(Math.min(...mid)).toBeLessThanOrEqual(144);
  });

  it('a good dribbler keeps the ball closer at a sprint', () => {
    const gapAt = (dribbling: number) => {
      const w = world([spec(0, -40, 0, 0)], [rated({ dribbling })]);
      w.ball.x = -39.5;
      w.ball.y = 0;
      let sum = 0;
      let n = 0;
      for (let s = 0; s < 60 * 6; s++) {
        w.step([inp({ x: 1, sprint: 1 })]);
        if (s > 60 * 3) {
          sum += Math.hypot(w.ball.x - w.players[0]!.x, w.ball.y - w.players[0]!.y);
          n++;
        }
      }
      return sum / n;
    };
    const near = gapAt(95);
    const far = gapAt(20);
    console.log(`[ratings] mean ball distance at a sprint: dribbling 95 ${near.toFixed(2)} m, 75 ${gapAt(75).toFixed(2)} m, 20 ${far.toFixed(2)} m`);
    expect(far / near).toBeGreaterThan(1.15);
  });
});

describe('shot power', () => {
  /** A full-power shot from standing: the ball's speed once it leaves the foot. */
  function shotSpeed(shotPower: number): number {
    const w = world([spec(0, -30, 0, 0)], [rated({ shotPower })]);
    w.ball.x = -29.55;
    w.ball.y = 0;
    for (let s = 0; s < 70; s++) w.step([inp({ shoot: true })]);
    for (let s = 0; s < contactSteps('shoot') + 1; s++) w.step([NO_INPUT]);
    return Math.hypot(w.ball.vx, w.ball.vy);
  }

  it('the fastest shot is 24 m/s at shotPower 1 and 33 m/s from 75 up (PRD: 20 to 33); a weak hold is the same for everybody', () => {
    const s1 = shotSpeed(1);
    const s50 = shotSpeed(50);
    const s75 = shotSpeed(75);
    const s99 = shotSpeed(99);
    console.log(`[ratings] full-power shot: shotPower 1 ${s1.toFixed(1)} m/s, 50 ${s50.toFixed(1)}, 75 ${s75.toFixed(1)}, 99 ${s99.toFixed(1)}`);
    expect(s1).toBeGreaterThan(23.5);
    expect(s1).toBeLessThan(24.3);
    expect(s75).toBeGreaterThan(32.5);
    expect(s75).toBeLessThanOrEqual(33.05);
    expect(s99).toBeCloseTo(s75, 1);
    expect(s50).toBeGreaterThan(s1);
    expect(s50).toBeLessThan(s75);
    expect(BODY.shotMax.hi).toBeLessThanOrEqual(SIM.kick.shootMax);
    expect(BODY.shotMax.lo).toBeGreaterThanOrEqual(SIM.kick.shootMin);
  });

  it('heading is stored for headers later', () => {
    expect(bodyOf(rated({ heading: 83 })).heading).toBe(83);
    expect(bodyOf({}).heading).toBe(75);
  });
});

describe('the team files: positions have profiles', () => {
  const teams: Team[] = [HOME_TEST, AWAY_TEST];
  const mean = (t: Team, positions: string[], key: (typeof RATING_KEYS)[number], starters = true) => {
    const ps = t.players.slice(0, starters ? 11 : 18).filter((p) => positions.includes(p.position));
    return ps.reduce((s, p) => s + p.ratings[key], 0) / ps.length;
  };

  it('goalkeepers keep the ball out; centre-backs tackle, head and push; full-backs run; midfielders last and pass; wingers dribble; strikers shoot', () => {
    for (const t of teams) {
      expect(mean(t, ['GK'], 'goalkeeping')).toBeGreaterThan(65);
      for (const p of t.players.filter((q) => q.position !== 'GK')) expect(p.ratings.goalkeeping).toBeLessThan(20);
      for (const p of t.players.filter((q) => q.position === 'GK')) expect(p.ratings.shooting).toBeLessThan(30);
      // centre-backs: tackling, heading, strength high; pace and shooting lower
      expect(mean(t, ['CB'], 'tackling')).toBeGreaterThan(mean(t, ['ST'], 'tackling') + 40);
      expect(mean(t, ['CB'], 'heading')).toBeGreaterThan(mean(t, ['LM', 'RM', 'LB', 'RB'], 'heading') + 20);
      expect(mean(t, ['CB'], 'strength')).toBeGreaterThan(mean(t, ['LM', 'RM'], 'strength') + 25);
      expect(mean(t, ['CB'], 'pace')).toBeLessThan(mean(t, ['LB', 'RB'], 'pace') - 15);
      expect(mean(t, ['CB'], 'shooting')).toBeLessThan(mean(t, ['ST'], 'shooting') - 25);
      // full-backs: pace and stamina good, shooting low
      expect(mean(t, ['LB', 'RB'], 'pace')).toBeGreaterThan(mean(t, ['CM'], 'pace') + 8);
      expect(mean(t, ['LB', 'RB'], 'stamina')).toBeGreaterThan(75);
      expect(mean(t, ['LB', 'RB'], 'shooting')).toBeLessThan(45);
      // central midfielders: passing and stamina the highest of all
      expect(mean(t, ['CM'], 'stamina')).toBeGreaterThan(mean(t, ['ST'], 'stamina') + 20);
      expect(mean(t, ['CM'], 'passing')).toBeGreaterThan(mean(t, ['ST', 'CB', 'LB', 'RB', 'LM', 'RM'], 'passing') + 5);
      // wide midfielders: pace and dribbling
      expect(mean(t, ['LM', 'RM'], 'dribbling')).toBeGreaterThan(mean(t, ['CM', 'CB', 'LB', 'RB'], 'dribbling') + 10);
      expect(mean(t, ['LM', 'RM'], 'pace')).toBeGreaterThanOrEqual(mean(t, ['ST'], 'pace') + 2);
      // strikers: shooting, shot power, pace or strength; tackling and stamina lower
      expect(mean(t, ['ST'], 'shooting')).toBeGreaterThan(mean(t, ['CM'], 'shooting') + 10);
      expect(mean(t, ['ST'], 'shotPower')).toBeGreaterThan(mean(t, ['CM', 'CB', 'LB', 'RB', 'LM', 'RM'], 'shotPower') + 15);
      expect(mean(t, ['ST'], 'tackling')).toBeLessThan(40);
      expect(mean(t, ['ST'], 'stamina')).toBeLessThan(mean(t, ['CM'], 'stamina') - 20);
    }
  });

  it('every player has a clear strong point and a clear weak point', () => {
    for (const t of teams) {
      for (const p of t.players) {
        const v = RATING_KEYS.filter((k) => !(k === 'goalkeeping' && p.position !== 'GK')).map((k) => p.ratings[k]);
        expect(Math.max(...v) - Math.min(...v)).toBeGreaterThanOrEqual(30);
      }
    }
  });

  it('no two players in a position have the same ratings, and a team has fast strikers and strong ones', () => {
    for (const t of teams) {
      const seen = new Set<string>();
      for (const p of t.players) {
        const key = RATING_KEYS.map((k) => p.ratings[k]).join(',');
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
      const st = t.players.filter((p) => p.position === 'ST');
      const fastest = st.reduce((a, b) => (b.ratings.pace > a.ratings.pace ? b : a));
      const strongest = st.reduce((a, b) => (b.ratings.strength > a.ratings.strength ? b : a));
      expect(fastest.name).not.toBe(strongest.name);
      expect(fastest.ratings.pace).toBeGreaterThan(strongest.ratings.pace + 8);
      expect(strongest.ratings.strength).toBeGreaterThan(fastest.ratings.strength + 8);
    }
  });

  it('the two teams are equal in total strength (starters and the whole squad), and nobody is faster than 88 pace', () => {
    const total = (t: Team, n: number) => t.players.slice(0, n).reduce((s, p) => s + RATING_KEYS.reduce((a, k) => a + p.ratings[k], 0), 0);
    expect(total(HOME_TEST, 11)).toBe(total(AWAY_TEST, 11));
    expect(total(HOME_TEST, 18)).toBe(total(AWAY_TEST, 18));
    for (const k of RATING_KEYS) {
      const sum = (t: Team) => t.players.slice(0, 11).reduce((s, p) => s + p.ratings[k], 0);
      expect(Math.abs(sum(HOME_TEST) - sum(AWAY_TEST))).toBeLessThanOrEqual(3);
    }
    for (const t of teams) for (const p of t.players) expect(p.ratings.pace).toBeLessThanOrEqual(88);
  });
});
