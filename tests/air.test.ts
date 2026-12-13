import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { flightSeconds, headHeight, jumpHeight, liftAt, noise, riseSeconds } from '../src/sim/air';
import { SIM } from '../src/sim/config';
import { Match } from '../src/sim/match';
import { World } from '../src/sim/world';
import { airWorld, dropPoint, input, launch } from './air-harness';

/**
 * The ball in the air (Track P, mechanics step 1): headers, chest and thigh control, volleys, and the duel for a ball two men go up for.
 * Everything is the simulation alone (src/sim/air.ts, `World.airTouch`), on fixed scenes. The drawing of the same touches is
 * tests/motion/air-guard.test.ts.
 */

/** A ball coming along +x at `speed` from `from` m short of (tx, ty) whose middle comes down through z there; returns the steps it takes. */
function ballAt(w: World, tx: number, ty: number, z: number, from = 18, speed = 14, z0 = 0.11): number {
  for (let up = z0 > 1 ? -3 : 2; up < 12; up += 0.05) {
    launch(w, tx - from, ty, z0, speed, 0, up);
    const d = dropPoint(w, z - 0.03, z + 0.03);
    if (d && Math.abs(d.x - tx) < 0.4) return d.i;
  }
  throw new Error('no flight found');
}

/** One man at the origin facing the ball, another far away. */
const alone = () => airWorld([{ team: 0, x: 0, y: 0, heading: Math.PI }, { team: 1, x: 0, y: 30, heading: 0 }]);

/** Presses `button` from `press` steps before the ball arrives for `hold` steps, the stick on (ax, ay), and runs on `after` steps. */
function press(w: World, arrive: number, button: 'shoot' | 'pass' | 'long' | 'through', pressAt: number, hold: number, ax: number, ay: number, after = 60): void {
  for (let s = 0; s < arrive + after; s++) {
    const down = s >= arrive - pressAt && s < arrive - pressAt + hold;
    const letGo = s === arrive - pressAt + hold;
    w.step([down ? input({ [button]: true, x: ax, y: ay }) : letGo ? input({ x: ax, y: ay }) : input(), null]);
  }
}

describe('the jump', () => {
  it('rises with the heading rating (research 10.9: 36 to 42 cm countermovement jumps), and its time in the air follows from the height', () => {
    expect(jumpHeight(1)).toBeLessThan(jumpHeight(75));
    expect(jumpHeight(75)).toBeLessThan(jumpHeight(99));
    expect(jumpHeight(75)).toBeCloseTo(0.45, 5);
    // a 45 cm jump: 0.30 s up, 0.61 s off the ground, and at its top after the rise
    expect(riseSeconds(0.45)).toBeCloseTo(0.303, 2);
    expect(flightSeconds(0.45)).toBeCloseTo(0.606, 2);
    expect(liftAt(0.45, riseSeconds(0.45))).toBeCloseTo(0.45, 3);
    expect(liftAt(0.45, flightSeconds(0.45) + 0.01)).toBe(0);
  });

  it('the scatter is a pure function of its numbers, spread over -1 to 1', () => {
    expect(noise(5, 7, 11)).toBe(noise(5, 7, 11));
    let lo = 1;
    let hi = -1;
    let sum = 0;
    for (let i = 0; i < 4000; i++) {
      const n = noise(i, 3, 9);
      lo = Math.min(lo, n);
      hi = Math.max(hi, n);
      sum += n;
    }
    expect(lo).toBeLessThan(-0.95);
    expect(hi).toBeGreaterThan(0.95);
    expect(Math.abs(sum / 4000)).toBeLessThan(0.05);
  });
});

describe('a header', () => {
  it('a ball over his head: Shoot as it comes is a jumping header that goes back the way he aims, as a shot', () => {
    const w = alone();
    const arrive = ballAt(w, 0, 0, 2.15);
    press(w, arrive, 'shoot', 46, 8, -1, 0);
    expect(w.lastAir.kind).toBe('header');
    expect(w.lastAir.player).toBe(0);
    expect(w.lastKick.part).toBe('header');
    expect(w.lastKick.kind).toBe('shoot');
    expect(w.ball.lastTouch).toBe(0);
    // it went back: the ball came along +x
    expect(w.ball.x).toBeLessThan(-2);
  });

  it('his feet leave the ground only as high as the ball needs, timed so the top of the jump is the touch', () => {
    const w = alone();
    const arrive = ballAt(w, 0, 0, 2.15);
    let maxLift = 0;
    let liftAtTouch = -1;
    for (let s = 0; s < arrive + 40; s++) {
      const down = s >= arrive - 46 && s < arrive - 38;
      w.step([down ? input({ shoot: true, x: -1 }) : s === arrive - 38 ? input({ x: -1 }) : input(), null]);
      const a = w.players[0]!.air;
      maxLift = Math.max(maxLift, a.active ? a.lift : 0);
      if (w.lastAir.step === w.steps - 1) liftAtTouch = a.lift;
    }
    const need = 2.15 - (headHeight(1.8) + 0.12);
    expect(maxLift).toBeGreaterThan(need - 0.08);
    expect(maxLift).toBeLessThanOrEqual(jumpHeight(75) + 1e-9);
    expect(liftAtTouch).toBeGreaterThan(maxLift - 0.06);
  });

  it('pressed too late for the jump it would need, he cannot get up to it (he meets it lower, as it comes down); pressed early, he waits for it and still goes (the timing costs a little)', () => {
    const late = alone();
    const arrive = ballAt(late, 0, 0, 2.3);
    let lift = 0;
    for (let s = 0; s < arrive + 60; s++) {
      const down = s >= arrive - 6 && s < arrive - 3;
      late.step([down ? input({ shoot: true, x: -1 }) : s === arrive - 3 ? input({ x: -1 }) : input(), null]);
      lift = Math.max(lift, late.players[0]!.air.lift);
    }
    expect(lift).toBeLessThan(2.3 - (headHeight(1.8) + 0.12) - 0.05);

    const early = alone();
    ballAt(early, 0, 0, 2.15);
    const a2 = ballAt(early, 0, 0, 2.15);
    press(early, a2, 'shoot', 80, 4, -1, 0);
    expect(early.lastAir.kind).toBe('header');
    const good = alone();
    const a3 = ballAt(good, 0, 0, 2.15);
    press(good, a3, 'shoot', 46, 8, -1, 0);
    expect(good.lastAir.kind).toBe('header');
    expect(early.lastAir.quality).toBeLessThanOrEqual(good.lastAir.quality);
  });

  it('Pass heads it on softly, Long clears it high and far, Shoot is the hardest along the ground', () => {
    const speeds: Record<string, { h: number; vz: number }> = {};
    for (const b of ['shoot', 'pass', 'long'] as const) {
      const w = alone();
      const arrive = ballAt(w, 0, 0, 2.15);
      let out = { h: 0, vz: 0 };
      for (let s = 0; s < arrive + 20; s++) {
        const down = s >= arrive - 46 && s < arrive - 38;
        w.step([down ? input({ [b]: true, x: -1 }) : s === arrive - 38 ? input({ x: -1 }) : input(), null]);
        if (w.lastAir.step === w.steps - 1) out = { h: Math.hypot(w.ball.vx, w.ball.vy), vz: w.ball.vz };
      }
      expect(w.lastAir.intent).toBe(b);
      speeds[b] = out;
    }
    expect(speeds.long!.vz).toBeGreaterThan(speeds.pass!.vz);
    expect(speeds.long!.vz).toBeGreaterThan(speeds.shoot!.vz);
    expect(speeds.shoot!.h).toBeGreaterThan(speeds.pass!.h);
  });

  it('a better header of the ball is more accurate: over a spread of balls, the shots of a 95 land nearer the aim than those of a 40', () => {
    const spread = (rating: number) => {
      let sum = 0;
      for (let k = 0; k < 24; k++) {
        const w = alone();
        w.players[0]!.ratings = { heading: rating };
        const arrive = ballAt(w, 0, k * 0.02, 2.0 + (k % 4) * 0.05, 16 + (k % 3), 13 + (k % 2));
        let dir = 0;
        for (let s = 0; s < arrive + 10; s++) {
          const down = s >= arrive - 44 && s < arrive - 37;
          w.step([down ? input({ shoot: true, x: -1 }) : s === arrive - 37 ? input({ x: -1 }) : input(), null]);
          if (w.lastAir.step === w.steps - 1) dir = Math.atan2(w.ball.vy, -w.ball.vx);
        }
        sum += Math.abs(dir);
      }
      return sum / 24;
    };
    expect(spread(95)).toBeLessThan(spread(40));
  });
});

describe('two men up for one ball', () => {
  /** An attacker and a defender side by side under a cross, both pressing; the defender's ratings given. */
  function duel(defHeading: number, defStrength: number, seedShift: number): { winner: number; duels: number; fouls: number } {
    const w = airWorld([
      { team: 0, x: 0, y: -0.45, heading: Math.PI },
      { team: 1, x: 0, y: 0.45, heading: Math.PI },
    ]);
    w.players[0]!.ratings = { heading: 70, strength: 70 };
    w.players[1]!.ratings = { heading: defHeading, strength: defStrength };
    const arrive = ballAt(w, 0, seedShift * 0.03, 2.1);
    for (let s = 0; s < arrive + 30; s++) {
      const down = s >= arrive - 44 && s < arrive - 37;
      const i = down ? input({ shoot: true, x: -1 }) : s === arrive - 37 ? input({ x: -1 }) : input();
      w.step([i, { ...i, shoot: down, long: false }]);
    }
    return { winner: w.lastAir.player, duels: w.airDuels, fouls: w.airFouls };
  }

  it('they contest it: one of them gets it, and the better header and the stronger man wins it more often', () => {
    let strongWins = 0;
    let weakWins = 0;
    let duels = 0;
    for (let k = 0; k < 16; k++) {
      const a = duel(95, 95, k);
      const b = duel(20, 20, k);
      duels += a.duels + b.duels;
      if (a.winner === 1) strongWins++;
      if (b.winner === 1) weakWins++;
    }
    expect(duels).toBeGreaterThan(16);
    expect(strongWins).toBeGreaterThan(weakWins);
  });

  it('a foul in the air is rare', () => {
    let fouls = 0;
    let duels = 0;
    for (let k = 0; k < 40; k++) {
      const r = duel(60, 60, k);
      fouls += r.fouls;
      duels += r.duels;
    }
    expect(duels).toBeGreaterThan(20);
    expect(fouls).toBeLessThanOrEqual(Math.ceil(duels * 0.25));
  });
});

describe('chest and thigh control, and the volley', () => {
  it('a ball dropping on his chest is cushioned by itself and he has it at his feet a moment later', () => {
    const w = alone();
    const arrive = ballAt(w, 0.2, 0, 1.32, 7, 9, 2.4);
    let owned = -1;
    for (let s = 0; s < arrive + 90 && owned < 0; s++) {
      // after the touch he steps to it
      w.step([s > arrive + 5 ? input({ x: -0.3 }) : input(), null]);
      if (w.ball.owner === 0) owned = s;
    }
    expect(w.airTouches.chest).toBe(1);
    expect(owned).toBeGreaterThan(arrive - 3);
    expect(owned).toBeLessThan(arrive + 60);
  });

  it('the first touch goes where the stick points', () => {
    const ends: number[] = [];
    for (const sy of [1, -1]) {
      const w = alone();
      const arrive = ballAt(w, 0.2, 0, 1.32, 7, 9, 2.4);
      let vy = 0;
      for (let s = 0; s < arrive + 10; s++) {
        w.step([input({ y: s > arrive - 30 ? sy * 0.3 : 0 }), null]);
        if (w.lastAir.step === w.steps - 1) vy = w.ball.vy;
      }
      ends.push(vy);
    }
    expect(ends[0]!).toBeGreaterThan(0);
    expect(ends[1]!).toBeLessThan(0);
  });

  it('a hard ball (faster than a cushion takes) is not cushioned: it hits him', () => {
    const w = alone();
    launch(w, -6, 0, 1.3, 22, 0, 1.6);
    for (let s = 0; s < 40; s++) w.step([input(), null]);
    expect(w.airTouches.chest + w.airTouches.thigh).toBe(0);
    expect(w.bodyHits).toBeGreaterThan(0);
  });

  it('a low lob that never gets up to his chest is taken on the thigh', () => {
    const w = alone();
    const arrive = ballAt(w, 0.2, 0, 0.8, 4, 8);
    for (let s = 0; s < arrive + 20; s++) w.step([input(), null]);
    expect(w.airTouches.thigh).toBe(1);
  });

  it('a clean cushion drops the ball at his feet: it first lands within his reach (0.9 m), off the chest and off the thigh', () => {
    for (const [z, from, speed, z0] of [
      [1.32, 7, 9, 2.4],
      [0.8, 4, 8, 0.11],
    ] as const) {
      const w = alone();
      const arrive = ballAt(w, 0.2, 0, z, from, speed, z0);
      let touched = false;
      let landed = -1;
      for (let s = 0; s < arrive + 90 && landed < 0; s++) {
        w.step([input(), null]);
        if (w.lastAir.step === w.steps - 1) touched = true;
        else if (touched && w.ball.z <= SIM.ball.radius + 0.02 && w.ball.owner < 0) landed = Math.hypot(w.ball.x - w.players[0]!.x, w.ball.y - w.players[0]!.y);
        else if (touched && w.ball.owner === 0) landed = 0;
      }
      expect(w.lastAir.quality).toBeGreaterThan(0.5);
      expect(landed).toBeGreaterThanOrEqual(0);
      expect(landed).toBeLessThan(SIM.possession.gainReach);
    }
  });

  it('Shoot on a ball at hip height is a volley: fast, back the way he aims', () => {
    const w = alone();
    const arrive = ballAt(w, -0.5, 0.15, 0.6, 14, 11);
    let speed = 0;
    for (let s = 0; s < arrive + 20; s++) {
      const down = s >= arrive - 30 && s < arrive - 24;
      w.step([down ? input({ shoot: true, x: -1, y: -0.3 }) : s === arrive - 24 ? input({ x: -1, y: -0.3 }) : input(), null]);
      if (w.lastAir.step === w.steps - 1) speed = Math.hypot(w.ball.vx, w.ball.vy, w.ball.vz);
    }
    expect(w.lastAir.kind).toBe('volley');
    expect(w.lastKick.part).toBe('volley');
    expect(speed).toBeGreaterThan(15);
    expect(w.ball.vx).toBeLessThan(0);
  });
});

describe('in a match', () => {
  it('the same match twice is the same, step for step (headers, cushions and duels draw no random numbers)', () => {
    const run = () => {
      const m = new Match(HOME_TEST, AWAY_TEST, { seed: 7, halfMinutes: 3, addedTime: true, computerSubs: true });
      while (!m.finished) m.step();
      const w = m.world;
      return JSON.stringify({ s: m.score, steps: m.steps, t: w.airTouches, d: w.airDuels, f: w.airFouls, b: [w.ball.x, w.ball.y, w.ball.z] });
    };
    expect(run()).toBe(run());
  });

  it('the computer heads, cushions and crosses: over a few matches there are headers, chest controls and crosses', () => {
    let headers = 0;
    let cushions = 0;
    let crosses = 0;
    for (const seed of [3, 4]) {
      const m = new Match(HOME_TEST, AWAY_TEST, { seed, halfMinutes: 3, addedTime: true, computerSubs: true });
      while (!m.finished) m.step();
      headers += m.world.airTouches.header;
      cushions += m.world.airTouches.chest + m.world.airTouches.thigh;
      for (const t of m.brains!.teams) crosses += t.chosen.cross ?? 0;
    }
    expect(headers).toBeGreaterThan(4);
    expect(cushions).toBeGreaterThan(2);
    expect(crosses).toBeGreaterThan(1);
  });

  it("a person's Shoot under the other side's ball in the air is a header, not a tackle", () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 1, kickoffTeam: 0, brains: false, humans: [{ team: 0 }] });
    const w = m.world;
    // everybody far away but his man, who stands under a ball the other side sent up
    w.players.forEach((_, i) => w.placePlayer(i, -45 + (i % 11) * 3, i < 11 ? 33 : -33, 0));
    const me = 5;
    w.placePlayer(me, 10, 0, Math.PI);
    // he is the one controlled
    m.step([], [input()]);
    m.control!.ctrl[0] = me;
    const arrive = ballAt(w, 10, 0, 2.15);
    w.ball.lastTouch = w.ball.lastContact = 15;
    for (let s = 0; s < arrive + 20; s++) {
      const down = s >= arrive - 46 && s < arrive - 38;
      m.step([], [down ? input({ shoot: true, x: -1 }) : s === arrive - 38 ? input({ x: -1 }) : input()]);
    }
    expect(w.lastAir.kind).toBe('header');
    expect(w.lastAir.player).toBe(me);
    expect(w.players[me]!.slide.active).toBe(false);
  });
});

describe('the body under a jump', () => {
  it('his body is lifted with him: in the air the ball meets his legs higher up', () => {
    const w = new World();
    expect(SIM.air.jump.mid).toBe(jumpHeight(75));
    w.setActive(0, true);
    expect(w.players[0]!.air.lift).toBe(0);
  });
});
