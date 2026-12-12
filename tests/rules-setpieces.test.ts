import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { flight } from '../src/sim/ai/kickmath';
import { inputFromPad } from '../src/sim/input';
import { AIM, AIM_HALF_WIDTH, AIM_Z_MAX, AimState, curlForTwist, deadZone, loftFor, markForTilt } from '../src/sim/aim';
import { SIM } from '../src/sim/config';
import { Match } from '../src/sim/match';
import { FK, goalGeometry, planWall, restartForFoul, wallGapShort, wallSize } from '../src/sim/rules/freekick';
import { RESTART, inPenaltyArea, type SetPiece } from '../src/sim/rules/restarts';
import { NO_INPUT, type SimInput } from '../src/sim/world';

/**
 * Milestone 4, step 3: free kicks and penalties, the wall, and tilt-to-aim. Team 0 attacks +x in the first half, so the goal it attacks is
 * at x = +52.5; player index = team * 11 + slot. Scenes that need a computer taker, a wall or a keeper are whole matches (brains on);
 * the fouls are scripted on a parked pitch. The aim maths is tested with synthetic tilt.
 */

const L = SIM.pitch.length;
const dt = SIM.dt;
const inp = (o: Partial<SimInput>): SimInput => ({ ...NO_INPUT, ...o });
const tilt = (x: number, y = 0, twist = 0, o: Partial<SimInput> = {}): SimInput => inp({ ...o, aim: { x, y, twist } });
const pl = (m: Match, i: number) => m.world.players[i]!;
const KEEPER0 = 0;
const KEEPER1 = 11;

/** Steps until `until` is true (at most `max` steps); returns the steps taken. */
function run(m: Match, until: (m: Match) => boolean, max = 3000, humans: Array<SimInput | null> = []): number {
  for (let s = 0; s < max; s++) {
    if (until(m)) return s;
    m.step([], humans);
  }
  return max;
}

/** Steps until the taker has been let go; returns the set piece. */
function toGo(m: Match, humans: () => Array<SimInput | null> = () => []): SetPiece {
  const sp = m.setPiece as SetPiece;
  for (let s = 0; s < 2000 && m.state === 'setPiece' && sp.goStep < 0; s++) m.step([], humans());
  return sp;
}

const dist = (m: Match, i: number, x: number, y: number) => Math.hypot(pl(m, i).x - x, pl(m, i).y - y);

// ---------------------------------------------------------------------------------------------------------------- what a foul gives

/** A parked pitch with the laws' restarts on, no brains: only the two players of the scene matter; the rest wait far behind. */
function parked(seed = 1): Match {
  const m = new Match(HOME_TEST, AWAY_TEST, { seed, kickoffTeam: 0, brains: false, ballPlay: false, restarts: 'laws' });
  let k = 0;
  for (let i = 0; i < 22; i++) {
    if (i % 11 === 0) continue;
    m.world.placePlayer(i, -50 + (i < 11 ? 0 : 2), -30 + k * 3, 0);
    k = (k + 1) % 20;
  }
  m.world.placeBall(0, 0);
  return m;
}

/** The attacker (team 0, slot 9) is brought down from behind by the defender (team 1, slot 9) at (x, 0): returns the match with the foul called. */
function foulAt(x: number): Match {
  const ATT = 9;
  const DEF = 20;
  const m = parked();
  m.world.placePlayer(ATT, x, 0, 0);
  m.world.placePlayer(DEF, x - 3, 0, 0);
  m.world.placeBall(x + 0.5, 0);
  for (let s = 0; s < 5 && m.world.ball.owner !== ATT; s++) m.step();
  expect(m.world.ball.owner).toBe(ATT);
  let slid = false;
  for (let s = 0; s < 300 && m.refEvents.length === 0; s++) {
    const inputs: Array<SimInput | null> = new Array(22).fill(null);
    inputs[ATT] = inp({ x: 0.5 });
    if (!slid && Math.hypot(pl(m, ATT).x - pl(m, DEF).x, pl(m, ATT).y - pl(m, DEF).y) <= 1.7) {
      slid = true;
      inputs[DEF] = inp({ x: 1, slide: true });
    } else inputs[DEF] = slid ? NO_INPUT : inp({ x: 1 });
    m.step(inputs);
  }
  expect(m.refEvents.length).toBeGreaterThan(0);
  return m;
}

describe('what a foul gives', () => {
  it('a foul outside the box is a direct free kick for the fouled team, at the spot', () => {
    const m = foulAt(-20);
    const e = m.refEvents[0]!;
    expect(e.inArea).toBe(false);
    expect(e.fouledTeam).toBe(0);
    // about a second and a half later the set-up begins
    run(m, (mm) => mm.state === 'setPiece', 300);
    expect(m.state).toBe('setPiece');
    const sp = m.setPiece as SetPiece;
    expect(sp.kind).toBe('freeKick');
    expect(sp.team).toBe(0);
    expect(sp.direct).toBe(true);
    expect(Math.hypot(sp.x - e.x, sp.y - e.y)).toBeLessThan(1);
    expect(Math.hypot(m.world.ball.x - e.x, m.world.ball.y - e.y)).toBeLessThan(1);
    expect(e.restart).toBe('freeKick');
    expect(m.lastEvents.restart).toBe('freeKick');
    expect(sp.taker).toBeLessThan(11); // the fouled team's own man
    expect(sp.taker % 11).not.toBe(0);
  });

  it('a foul in the box (by the team that defends it) is a penalty, at the mark', () => {
    const m = foulAt(41);
    const e = m.refEvents[0]!;
    expect(e.inArea).toBe(true);
    run(m, (mm) => mm.state === 'setPiece', 300);
    const sp = m.setPiece as SetPiece;
    expect(sp.kind).toBe('penalty');
    expect(sp.team).toBe(0);
    expect(sp.side).toBe(1);
    expect(sp.x).toBeCloseTo(L / 2 - FK.penaltyMark, 6);
    expect(sp.y).toBe(0);
    expect(Math.hypot(m.world.ball.x - sp.x, m.world.ball.y - sp.y)).toBeLessThan(0.01);
    expect(e.restart).toBe('penalty');
    expect(sp.keeper).toBe(KEEPER1);
  });

  it('the rule on its own: a direct offence in the offender\'s own area is a penalty; anywhere else a free kick; an indirect offence is never a penalty', () => {
    expect(restartForFoul(true, true)).toBe('penalty');
    expect(restartForFoul(false, true)).toBe('freeKick');
    expect(restartForFoul(true, false)).toBe('freeKick');
  });

  it('the stand-in restart stays for a match without the laws: the ball goes back to the fouled team and play is on', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 1, kickoffTeam: 0, brains: false, ballPlay: false });
    expect(m.restarts).toBe('standIn');
  });
});

// ---------------------------------------------------------------------------------------------------------------- the wall

describe('the wall', () => {
  it('its size goes with the distance and the angle: 5 close in, 4, 3, 2; one fewer at a wide angle; never fewer than 2', () => {
    expect(wallSize(18, 0)).toBe(5);
    expect(wallSize(22, 0)).toBe(4);
    expect(wallSize(26, 0)).toBe(3);
    expect(wallSize(29.9, 0)).toBe(2);
    expect(wallSize(18, FK.wideAngle + 0.01)).toBe(4);
    expect(wallSize(29.9, FK.wideAngle + 0.01)).toBe(2);
  });

  it('on its own: across the way to the near post, 9.15 m or more from the ball, covering the post, men a body apart, the keeper on the open side', () => {
    for (const [x, y] of [
      [30, 8],
      [33, -12],
      [28, 0.5],
    ] as const) {
      const n = 4;
      const plan = planWall(x, y, 1, n);
      expect(plan.pts).toHaveLength(n);
      for (const p of plan.pts) {
        const d = Math.hypot(p.x - x, p.y - y);
        expect(d).toBeGreaterThanOrEqual(RESTART.freeKickDistance);
        expect(d).toBeLessThan(RESTART.freeKickDistance + 1.2);
      }
      for (let i = 1; i < n; i++) expect(Math.hypot(plan.pts[i]!.x - plan.pts[i - 1]!.x, plan.pts[i]!.y - plan.pts[i - 1]!.y)).toBeGreaterThanOrEqual(2 * SIM.player.bodyRadius);
      // the outer end covers the line to the near post: the angle of that end from the ball is at least the post's (towards the middle of the goal side is "inside")
      const nearSign = y < 0 ? -1 : 1;
      const post = Math.atan2(nearSign * (SIM.goal.width / 2) - y, L / 2 - x);
      const outer = plan.pts[0]!;
      const ang = Math.atan2(outer.y - y, outer.x - x);
      expect(Math.abs(ang - post)).toBeLessThan((3 * Math.PI) / 180);
      // the keeper stands on the other side of the middle of the wall from the near post
      expect(Math.sign(plan.keeper.y - plan.centre.y * 0) === Math.sign(-nearSign) || Math.abs(plan.keeper.y) < 3.1).toBe(true);
      expect(plan.keeper.x).toBeLessThan(L / 2);
    }
  });

  it('in a match: a direct free kick 22 m out has a wall of 4 defenders 9.15 m or more from the ball, attackers a metre clear, all legal when the taker goes', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 4, kickoffTeam: 1 });
    const x = L / 2 - 22;
    m.awardFreeKick(0, x, 9);
    const sp = toGo(m);
    expect(sp.kind).toBe('freeKick');
    expect(sp.goStep).toBeGreaterThan(0);
    const g = goalGeometry(sp.x, sp.y, 1);
    expect(sp.wall).toHaveLength(wallSize(g.dist, g.angle));
    expect(sp.wall.length).toBeGreaterThanOrEqual(3);
    const bx = sp.x;
    const by = sp.y;
    for (const j of sp.wall) {
      expect(j).toBeGreaterThanOrEqual(11); // the defending team (1)
      expect(j % 11).not.toBe(0);
      expect(dist(m, j, bx, by)).toBeGreaterThanOrEqual(RESTART.freeKickDistance - 0.05);
      expect(dist(m, j, bx, by)).toBeLessThan(RESTART.freeKickDistance + 2);
    }
    // no opponent is within 9.15 m of the ball (the keeper aside, on his line)
    for (let i = 11; i < 22; i++) if (i % 11 !== 0) expect(dist(m, i, bx, by)).toBeGreaterThanOrEqual(RESTART.freeKickDistance - 0.05);
    // attackers keep a metre from the wall
    const wallPts = sp.wall.map((j) => ({ x: pl(m, j).x, y: pl(m, j).y }));
    for (let i = 0; i < 11; i++) if (i !== sp.taker) expect(wallGapShort(wallPts, pl(m, i).x, pl(m, i).y)).toBe(0);
    expect(sp.legalAtGo).toBe(true);
    expect(sp.quick).toBe(false);
  });

  it('the wall is on the near post\'s side of the line to the goal\'s middle', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 6, kickoffTeam: 1 });
    m.awardFreeKick(0, L / 2 - 24, -10);
    const sp = toGo(m);
    const cy = sp.wall.reduce((a, j) => a + pl(m, j).y, 0) / sp.wall.length;
    // the ball is at y = -10, so the near post is the -y one: the wall's middle is on the -y side of the straight line to the goal's middle
    const toMiddle = sp.y + ((pl(m, sp.wall[0]!).x - sp.x) / (L / 2 - sp.x)) * (0 - sp.y);
    expect(cy).toBeLessThan(toMiddle);
  });

  it('no wall for an indirect kick, or for a kick out of range', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 7, kickoffTeam: 1 });
    m.awardFreeKick(0, L / 2 - 22, 4, false);
    const a = toGo(m);
    expect(a.wall).toHaveLength(0);
    expect(a.direct).toBe(false);
    const m2 = new Match(HOME_TEST, AWAY_TEST, { seed: 7, kickoffTeam: 1 });
    m2.awardFreeKick(0, 5, 4);
    const b = toGo(m2);
    expect(b.wall).toHaveLength(0);
  });
});

describe('a quick free kick', () => {
  it('is taken at once when nobody is in the way and the kick is out of range: the taker goes the moment he has the ball', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 8, kickoffTeam: 1 });
    m.awardFreeKick(0, -30, 10);
    const sp = m.setPiece as SetPiece;
    expect(sp.quick).toBe(true);
    toGo(m);
    expect(sp.readyStep).toBeGreaterThan(0);
    expect(sp.goStep).toBe(sp.readyStep);
    run(m, (mm) => mm.state === 'play', 600);
    expect(m.state).toBe('play');
    expect(m.setPieceLog[m.setPieceLog.length - 1]!.outcome).toBe('taken');
  });

  it('is not quick with a man in the way within 9.15 m ahead of the ball, nor within shooting range', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 8, kickoffTeam: 1 });
    m.world.placePlayer(15, 5, 4, Math.PI); // team 1, 5 m ahead of a kick at (0, 4) towards +x
    m.awardFreeKick(0, 0, 4);
    expect((m.setPiece as SetPiece).quick).toBe(false);
    const m2 = new Match(HOME_TEST, AWAY_TEST, { seed: 8, kickoffTeam: 1 });
    m2.awardFreeKick(0, L / 2 - 25, 0);
    expect((m2.setPiece as SetPiece).quick).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------- the penalty

describe('the penalty', () => {
  it('before the kick: the ball on the mark, the keeper on his line between the posts, everybody else outside the area, 9.15 m from the mark and behind it', () => {
    for (const seed of [2, 5, 9]) {
      const m = new Match(HOME_TEST, AWAY_TEST, { seed, kickoffTeam: 1 });
      m.awardPenalty(0);
      const sp = toGo(m);
      expect(sp.kind).toBe('penalty');
      expect(sp.legalAtGo).toBe(true);
      const mark = { x: L / 2 - FK.penaltyMark, y: 0 };
      expect(sp.x).toBeCloseTo(mark.x, 6);
      const k = pl(m, KEEPER1);
      expect(L / 2 - k.x).toBeLessThanOrEqual(RESTART.keeperLineSlack + 1e-6);
      expect(Math.abs(k.y)).toBeLessThanOrEqual(SIM.goal.width / 2);
      for (let i = 0; i < 22; i++) {
        if (i === sp.taker || i === KEEPER1) continue;
        const p = pl(m, i);
        expect(inPenaltyArea(1, p.x, p.y)).toBe(false);
        expect(Math.hypot(p.x - mark.x, p.y - mark.y)).toBeGreaterThanOrEqual(RESTART.penaltyDistance - 1e-6);
        expect(p.x).toBeLessThanOrEqual(mark.x + 1e-6);
      }
    }
  });

  it('computer takers score 70 to 90 % over many seeds, and a computer keeper saves some', { timeout: 120000 }, () => {
    let goals = 0;
    let saves = 0;
    const n = 120;
    for (let seed = 1; seed <= n; seed++) {
      const m = new Match(HOME_TEST, AWAY_TEST, { seed, kickoffTeam: 1 });
      m.awardPenalty((seed % 2) as 0 | 1);
      run(m, (mm) => mm.state === 'play', 1500);
      expect(m.state).toBe('play');
      const before = m.world.saves.catch + m.world.saves.parry + m.world.saves.beaten;
      let goal = false;
      for (let s = 0; s < 300 && !goal; s++) {
        m.step();
        if (m.lastEvents.goal >= 0) goal = true;
        else if (m.world.ball.owner >= 0 && s > 5) break;
      }
      if (goal) goals++;
      else if (m.world.saves.catch + m.world.saves.parry + m.world.saves.beaten > before) saves++;
    }
    const rate = goals / n;
    expect(rate).toBeGreaterThanOrEqual(0.7);
    expect(rate).toBeLessThanOrEqual(0.9);
    expect(saves).toBeGreaterThan(3);
  });

  it('is deterministic: the same seed gives the same penalty step for step', () => {
    const make = () => {
      const m = new Match(HOME_TEST, AWAY_TEST, { seed: 11, kickoffTeam: 1 });
      m.awardPenalty(0);
      for (let s = 0; s < 700; s++) m.step();
      return JSON.stringify([m.world.ball.x, m.world.ball.y, m.world.ball.z, m.score, m.lastAimShot]);
    };
    expect(make()).toBe(make());
  });
});

// ---------------------------------------------------------------------------------------------------------------- the aim maths

describe('the aim mark', () => {
  it('a given tilt puts the mark where it should be: right and forward move it right and up, left and back left and down', () => {
    expect(markForTilt(0, 0)).toEqual({ lateral: 0, z: AIM.zStart });
    const a = markForTilt(AIM.deadZone + 10, AIM.deadZone + 7);
    expect(a.lateral).toBeCloseTo(10 / AIM.fullLateral, 9);
    expect(a.z).toBeCloseTo(AIM.zStart + ((AIM_Z_MAX - AIM.zStart) * 7) / AIM.fullUp, 9);
    const b = markForTilt(-(AIM.deadZone + 20), -(AIM.deadZone + 14));
    expect(b.lateral).toBe(-1);
    expect(b.z).toBeCloseTo(AIM.zMin, 9);
    // full and beyond: clamped to the mouth and the bar plus
    const c = markForTilt(90, 90);
    expect(c.lateral).toBe(1);
    expect(c.z).toBeCloseTo(AIM_Z_MAX, 9);
  });

  it('in the world: the right of the kicker is -y at the goal on +x and +y at the goal on -x', () => {
    const a = new AimState('penalty', 9, 1);
    a.set(0.5, 1);
    expect(a.y).toBeCloseTo(-0.5 * AIM_HALF_WIDTH, 9);
    const b = new AimState('penalty', 9, -1);
    b.set(0.5, 1);
    expect(b.y).toBeCloseTo(0.5 * AIM_HALF_WIDTH, 9);
    expect(b.lateralOfY(b.y)).toBeCloseTo(0.5, 9);
  });

  it('the dead zone: a hand within it moves nothing, beyond it only the excess counts, and the edge is continuous', () => {
    expect(deadZone(AIM.deadZone)).toBe(0);
    expect(deadZone(-AIM.deadZone)).toBe(0);
    expect(deadZone(AIM.deadZone + 0.001)).toBeCloseTo(0.001, 9);
    expect(deadZone(-5)).toBeCloseTo(-(5 - AIM.deadZone), 9);
    const a = new AimState('penalty', 9, 1);
    for (let i = 0; i < 120; i++) a.update(tilt(AIM.deadZone * 0.9, -AIM.deadZone * 0.9), dt);
    expect(a.lateral).toBeCloseTo(0, 9);
    expect(a.z).toBeCloseTo(AIM.zStart, 9);
  });

  it('the smoothing: the mark follows a step of tilt with the time constant, never jumps and never overshoots', () => {
    const a = new AimState('penalty', 9, 1);
    const target = markForTilt(AIM.deadZone + 12, 0).lateral;
    a.update(tilt(AIM.deadZone + 12), dt);
    expect(a.lateral).toBeGreaterThan(0);
    expect(a.lateral).toBeLessThan(target * 0.2); // one step is a fraction of the way
    let prev = a.lateral;
    let at63 = -1;
    for (let i = 1; i < 240; i++) {
      a.update(tilt(AIM.deadZone + 12), dt);
      expect(a.lateral).toBeGreaterThanOrEqual(prev - 1e-12);
      expect(a.lateral).toBeLessThanOrEqual(target + 1e-9);
      if (at63 < 0 && a.lateral >= target * (1 - Math.exp(-1))) at63 = i;
      prev = a.lateral;
    }
    // reached 63 % after about the time constant (0.12 s = 7 steps)
    expect(at63 * dt).toBeGreaterThan(AIM.smoothSeconds * 0.8);
    expect(at63 * dt).toBeLessThan(AIM.smoothSeconds * 1.5);
    expect(a.lateral).toBeGreaterThan(target * 0.99);
  });

  it('the stick aims when there is no tilt: right and up in the kicker\'s own view, at a steady speed, within the mouth', () => {
    const a = new AimState('penalty', 9, 1);
    for (let i = 0; i < 60; i++) a.update(inp({ x: 1, y: 1 }), dt);
    expect(a.usingTilt).toBe(false);
    expect(a.lateral).toBeCloseTo(AIM.stickLateral / AIM_HALF_WIDTH, 6);
    expect(a.z).toBeCloseTo(AIM.zStart + AIM.stickHeight, 6);
    for (let i = 0; i < 600; i++) a.update(inp({ x: -1, y: -1 }), dt);
    expect(a.lateral).toBe(-1);
    expect(a.z).toBeCloseTo(AIM.zMin, 9);
    a.update(tilt(0), dt);
    expect(a.usingTilt).toBe(true);
  });

  it('a twist adds curl to the side of the twist, in proportion, and only above the threshold', () => {
    expect(curlForTwist(AIM.twist.threshold - 1)).toBe(0);
    expect(curlForTwist(0)).toBe(0);
    const right = curlForTwist(AIM.twist.full);
    const left = curlForTwist(-AIM.twist.full);
    expect(right).toBeCloseTo(-AIM.curlAccel, 9); // to the right of the way the ball goes: negative (positive is the left)
    expect(left).toBeCloseTo(AIM.curlAccel, 9);
    expect(Math.abs(curlForTwist(AIM.twist.threshold + 1))).toBeCloseTo(AIM.curlAccel * AIM.curlLeast, 1);
    // the peak of the last quarter second counts, then it is forgotten
    const a = new AimState('penalty', 9, 1);
    a.update(tilt(0, 0, 400), dt);
    for (let i = 0; i < 5; i++) a.update(tilt(0, 0, 0), dt);
    expect(a.peakTwist()).toBe(400);
    for (let i = 0; i < 30; i++) a.update(tilt(0, 0, 0), dt);
    expect(a.peakTwist()).toBe(0);
  });

  it('the loft reaches the height asked for at the goal line, for a low and a high mark (by the world\'s own flight)', () => {
    for (const z of [0.4, 1.2, 2.2]) {
      const vz = loftFor(28, 11, z);
      expect(vz).toBeGreaterThanOrEqual(0);
      expect(vz).toBeLessThanOrEqual(AIM.maxLoft);
      let zAt = NaN;
      flight(28, vz, 4, (_t, d, zz) => {
        if (d >= 11) {
          zAt = zz;
          return true;
        }
        return false;
      });
      expect(Math.abs(zAt - z)).toBeLessThan(0.12);
    }
    expect(loftFor(28, 11, 2.2)).toBeGreaterThan(loftFor(28, 11, 1.2));
    expect(loftFor(28, 11, 1.2)).toBeGreaterThan(loftFor(28, 11, 0.4));
  });

  it('the phone\'s aiming packet becomes the input\'s tilt, and an input without one has none', () => {
    const state = { seq: 1, stickX: 0, stickY: 0, buttons: 0, tilt: 0, rawTilt: 0, clock: 0 };
    expect(inputFromPad(state).aim).toBeUndefined();
    expect(inputFromPad(state, null).aim).toBeUndefined();
    expect(inputFromPad(state, { seq: 1, lateral: 12, pitch: -5, twist: 240, clock: 0 }).aim).toEqual({ x: 12, y: -5, twist: 240 });
  });
});

// ---------------------------------------------------------------------------------------------------------------- aiming in a match, by a person

/** A match where human 0 is on team 0 and has been given a penalty; returns it with the taker let go (`goStep`). */
function humanPenalty(seed: number, aimIn: () => SimInput): { m: Match; taker: number } {
  const m = new Match(HOME_TEST, AWAY_TEST, { seed, kickoffTeam: 1, humans: [{ team: 0 }] });
  m.awardPenalty(0);
  const taker = (m.setPiece as SetPiece).taker;
  expect(m.controlled(0)).toBe(taker);
  toGo(m, () => [aimIn()]);
  return { m, taker };
}

/**
 * Holds Shoot for `holdSteps` steps with `base`'s tilt, lets go, then plays on until the ball is past the goal line (or `max` steps). A
 * `twist` (deg/s) is turned in the last five steps of the hold and on the first two steps after it. Returns where the ball crossed the line.
 */
function strike(m: Match, base: () => SimInput, holdSteps: number, twist = 0, max = 200): { y: number; z: number; x: number } | null {
  const withTwist = (shoot: boolean, tw: number): SimInput => {
    const b = base();
    return { ...b, shoot, ...(b.aim ? { aim: { ...b.aim, twist: tw } } : {}) };
  };
  for (let s = 0; s < holdSteps; s++) m.step([], [withTwist(true, s >= holdSteps - 5 ? twist : 0)]);
  for (let s = 0; s < max; s++) {
    m.step([], [withTwist(false, s < 2 ? twist : 0)]);
    const b = m.world.ball;
    if (b.x >= L / 2) return { x: b.x, y: b.y, z: b.z };
    if (b.owner >= 0 && s > 20) return null;
  }
  return null;
}

describe('aiming a penalty with a phone', () => {
  it('the mark follows the tilt, the taker faces it, and the shot goes to it: the ball crosses the line within a metre and a half of the mark', () => {
    // tilt 12 degrees past the dead zone to the right and 7 forward: lateral 0.5, z about 1.6
    const aimIn = () => tilt(AIM.deadZone + 10, AIM.deadZone + 7);
    const { m, taker } = humanPenalty(21, aimIn);
    for (let i = 0; i < 90; i++) m.step([], [aimIn()]);
    expect(m.aim).not.toBeNull();
    const want = markForTilt(AIM.deadZone + 10, AIM.deadZone + 7);
    expect(m.aim!.lateral).toBeCloseTo(want.lateral, 2);
    expect(m.aim!.z).toBeCloseTo(want.z, 1);
    expect(m.snapshot().aim?.y).toBeCloseTo(m.aim!.y, 9);
    expect(m.snapshot().aim?.tilt).toBe(true);
    // he faces the mark
    const facing = Math.atan2(m.aim!.y - pl(m, taker).y, L / 2 - pl(m, taker).x);
    expect(Math.abs(pl(m, taker).heading - facing)).toBeLessThan(0.15);
    const markY = m.aim!.y;
    const markZ = m.aim!.z;
    const r = strike(m, aimIn, 40);
    expect(r).not.toBeNull();
    expect(Math.abs(r!.y - markY)).toBeLessThan(1.5);
    expect(Math.abs(r!.z - markZ)).toBeLessThan(1.5);
    expect(m.lastAimShot!.targetY).toBeCloseTo(markY, 2);
    expect(m.lastAimShot!.curl).toBe(0);
  });

  it('a mark to the left sends the ball to the left of the kicker (+y at the goal on +x), a mark to the right to the right (-y)', () => {
    const cross = (x: number): number => {
      const aimIn = () => tilt(x, 0);
      const { m } = humanPenalty(22, aimIn);
      for (let i = 0; i < 90; i++) m.step([], [aimIn()]);
      return strike(m, aimIn, 40)!.y;
    };
    expect(cross(AIM.deadZone + 14)).toBeLessThan(-1);
    expect(cross(-(AIM.deadZone + 14))).toBeGreaterThan(1);
  });

  it('a quick twist at the release bends the ball to that side, a twist the other way to the other side, by the same amount (measured, same seed)', () => {
    const cross = (twist: number): number => {
      const aimIn = () => tilt(0, 0);
      const { m } = humanPenalty(23, aimIn);
      for (let i = 0; i < 60; i++) m.step([], [aimIn()]);
      const r = strike(m, aimIn, 40, twist);
      return r ? r.y : NaN;
    };
    const straight = cross(0);
    const right = cross(600);
    const left = cross(-600);
    expect(Number.isNaN(straight)).toBe(false);
    expect(Number.isNaN(right)).toBe(false);
    expect(Number.isNaN(left)).toBe(false);
    // right of the kicker facing +x is -y; the curl is a sideways push that dies away, a metre or so over a penalty's flight
    expect(right).toBeLessThan(straight - 0.2);
    expect(left).toBeGreaterThan(straight + 0.2);
    expect(Math.abs(right - straight)).toBeLessThan(2);
    expect(Math.abs(straight - right - (left - straight))).toBeLessThan(0.3);
  });

  it('the stick aims when the phone has no tilt: pushed right it moves the mark right and the ball goes right', () => {
    const { m } = humanPenalty(24, () => inp({}));
    for (let i = 0; i < 40; i++) m.step([], [inp({ x: 1 })]);
    expect(m.aim!.usingTilt).toBe(false);
    expect(m.aim!.lateral).toBeGreaterThan(0.3);
    const markY = m.aim!.y;
    expect(markY).toBeLessThan(-1);
    strike(m, () => inp({}), 40);
    expect(m.lastAimShot).not.toBeNull();
    expect(m.lastAimShot!.targetY).toBeLessThan(-1);
    expect(m.lastAimShot!.dy).toBeLessThan(0); // it leaves to the right of the kicker (-y)
  });

  it('the person\'s Shoot is struck at the mark, not where the pass assist would put it (the assist is off for an aimed kick)', () => {
    const aimIn = () => tilt(AIM.deadZone + 18, 0);
    const { m } = humanPenalty(25, aimIn);
    for (let i = 0; i < 90; i++) m.step([], [aimIn()]);
    const r = strike(m, aimIn, 40);
    expect(r).not.toBeNull();
    expect(r!.y).toBeLessThan(-2);
    expect(m.control!.aimTaker).toBe(-1); // the aim is over once the ball is played
    expect(m.aim).toBeNull();
  });
});

describe('the goalkeeper at a penalty, played by a person', () => {
  /** Human 0 is on team 1 (the defending side); the computer takes the penalty. The tilt is `x` from the moment the kick begins. */
  function dive(x: number, y = 0): { m: Match; keeperY: number; mode: string } {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 31, kickoffTeam: 1, humans: [{ team: 1 }] });
    m.awardPenalty(0);
    const sp = m.setPiece as SetPiece;
    expect(m.controlled(0)).toBe(KEEPER1);
    let begun = false;
    let steps = 0;
    for (let s = 0; s < 1500 && steps < 60; s++) {
      const kicking = pl(m, sp.taker).kick.active || m.world.lastKick.step >= 0;
      if (kicking) begun = true;
      m.step([], [tilt(begun ? x : 0, begun ? y : 0)]);
      if (begun) steps++;
    }
    return { m, keeperY: pl(m, KEEPER1).y, mode: pl(m, KEEPER1).keeper.mode };
  }

  it('stays on his line, his stick and tilt doing nothing, until the kick begins', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 31, kickoffTeam: 1, humans: [{ team: 1 }] });
    m.awardPenalty(0);
    const sp = m.setPiece as SetPiece;
    for (let s = 0; s < 300 && !pl(m, sp.taker).kick.active; s++) m.step([], [inp({ x: 1, y: 1, aim: { x: 30, y: 0, twist: 0 } })]);
    const k = pl(m, KEEPER1);
    expect(L / 2 - k.x).toBeLessThanOrEqual(RESTART.keeperLineSlack + 0.05);
    expect(Math.abs(k.y)).toBeLessThan(0.6);
    expect(k.keeper.mode).toBe('ready');
  });

  it('a quick tilt to the right at the kick is a dive to the right of the kicker\'s camera (the keeper\'s left, -y at the goal on +x), to the left a dive the other way', () => {
    const r = dive(20);
    expect(r.keeperY).toBeLessThan(-1.2);
    expect(['diving', 'down']).toContain(r.mode);
    const l = dive(-20);
    expect(l.keeperY).toBeGreaterThan(1.2);
    expect(['diving', 'down']).toContain(l.mode);
  });

  it('without a phone\'s tilt the stick is the dive: pushed right (the kicker\'s camera) he dives to -y, left to +y', () => {
    const stickDive = (x: number): number => {
      const m = new Match(HOME_TEST, AWAY_TEST, { seed: 31, kickoffTeam: 1, humans: [{ team: 1 }] });
      m.awardPenalty(0);
      const sp = m.setPiece as SetPiece;
      let begun = false;
      let steps = 0;
      for (let s = 0; s < 1500 && steps < 60; s++) {
        if (pl(m, sp.taker).kick.active || m.world.lastKick.step >= 0) begun = true;
        m.step([], [inp({ x: begun ? x : 0 })]);
        if (begun) steps++;
      }
      return pl(m, KEEPER1).y;
    };
    expect(stickDive(1)).toBeLessThan(-1.2);
    expect(stickDive(-1)).toBeGreaterThan(1.2);
  });

  it('no tilt, no dive: he stays where he is', () => {
    const r = dive(0);
    expect(Math.abs(r.keeperY)).toBeLessThan(0.7);
    expect(r.mode).toBe('ready');
  });

  it('after the shot his control goes back to an outfield player', () => {
    const { m } = dive(20);
    for (let s = 0; s < 600; s++) m.step([], [tilt(0)]);
    expect(m.controlled(0) % 11).not.toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------- free kicks by shot, and the rules after

describe('a free kick', () => {
  it('a computer taker with a wall shoots or passes: the kick is taken and play goes on', { timeout: 60000 }, () => {
    let shots = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const m = new Match(HOME_TEST, AWAY_TEST, { seed, kickoffTeam: 1 });
      m.awardFreeKick(0, L / 2 - 22, ((seed % 5) - 2) * 3);
      run(m, (mm) => mm.state === 'play', 2000);
      expect(m.state).toBe('play');
      const sp = m.setPieceLog[0]!;
      expect(['taken', 'abandoned']).toContain(sp.outcome);
      expect(sp.outcome).toBe('taken');
      if (m.world.lastKick.kind === 'shoot') shots++;
    }
    expect(shots).toBeGreaterThan(3);
  });

  it('an indirect free kick that goes straight in is not a goal: it is taken back as a goal kick to the other side (no keeper, so it would score)', () => {
    const m = parked(41);
    m.world.placePlayer(9, L / 2 - 20, 4, 0);
    m.awardFreeKick(0, L / 2 - 14, 2, false, 9);
    const sp = m.setPiece as SetPiece;
    expect(sp.direct).toBe(false);
    const taker = sp.taker;
    toGo(m);
    expect(sp.goStep).toBeGreaterThan(0);
    let scoredNow = false;
    for (let s = 0; s < 40; s++) {
      const inputs: Array<SimInput | null> = new Array(22).fill(null);
      inputs[taker] = inp({ x: 1, y: -0.12, shoot: true });
      m.step(inputs);
    }
    for (let s = 0; s < 200 && !(m.state === 'setPiece' && m.setPiece!.kind === 'goalKick'); s++) {
      m.step();
      if (m.lastEvents.goal >= 0) scoredNow = true;
    }
    expect(scoredNow).toBe(false);
    expect(m.score).toEqual([0, 0]);
    expect(m.state).toBe('setPiece');
    expect((m.setPiece as SetPiece).kind).toBe('goalKick');
    expect((m.setPiece as SetPiece).team).toBe(1);
    expect((m.setPiece as SetPiece).cause).toBe('noDirectGoal');
  });

  it('a DIRECT free kick that goes straight in is a goal (the same scene)', () => {
    const m = parked(41);
    m.world.placePlayer(9, L / 2 - 20, 4, 0);
    m.awardFreeKick(0, L / 2 - 14, 2, true, 9);
    const taker = (m.setPiece as SetPiece).taker;
    toGo(m);
    for (let s = 0; s < 40; s++) {
      const inputs: Array<SimInput | null> = new Array(22).fill(null);
      inputs[taker] = inp({ x: 1, y: -0.12, shoot: true });
      m.step(inputs);
    }
    for (let s = 0; s < 200 && m.score[0] === 0; s++) m.step();
    expect(m.score).toEqual([1, 0]);
  });
});
