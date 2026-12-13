import { describe, expect, it } from 'vitest';
import { rollLaunchSpeed, setRolling } from '../src/sim/ballphysics';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { keeperSpot, reactionSeconds } from '../src/sim/ai/keeper';
import { launchSpeeds, stepsForPower } from '../src/sim/ai/kickmath';
import { SIM } from '../src/sim/config';
import { Match } from '../src/sim/match';
import { Rng } from '../src/sim/rng';
import { NO_INPUT, World, type SimInput } from '../src/sim/world';
import { playMatch, sum, type MatchStats } from './ai-ball-harness';

/**
 * Milestone 3, step 4: the goalkeeper. Scenes park every outfield player on the touchlines under a "human" input of nothing, so
 * only the players under test act. Shots go through the real kick path (a scripted button hold and a stick on the aim), so they
 * leave at the speeds the world gives them; each trial is run twice, once with no keeper (the shot must score, or it says nothing
 * about a save) and once with him. A save is counted only from the world's own record of his hands (`lastSave`).
 */

const STILL: SimInput = { ...NO_INPUT };
const SECOND = Math.round(1 / SIM.dt);
const GOAL_X = SIM.pitch.length / 2;
const KEEPER = 11; // the away goalkeeper, defending the right-hand goal in the first half
const SHOOTER = 9; // a home striker

interface Trial {
  /** The shot would have scored with nobody in goal. */
  wouldScore: boolean;
  scored: boolean;
  /** Counts of the keeper's hands touching the ball. */
  catches: number;
  parries: number;
  beaten: number;
  dived: boolean;
  /** Steps he spent in each 'down' spell (one entry per dive). */
  downSpells: number[];
  /** Steps he spent diving before going down. */
  diveSteps: number[];
  /** His place at each step while down never changed. */
  stayedPut: boolean;
  /** The ball's speed leaving the foot (m/s). */
  speed: number;
  /** The seconds from the ball leaving the foot to his dive starting. */
  reaction: number;
  /** The ball was inside his area whenever his hands met it. */
  handsInArea: boolean;
  /** The world's last record of his hands. */
  save: { kind: string; speed: number; stretch: number; diving: boolean } | null;
  /** A kick-off or a restart came after the shot (it ends a dive's spell on the ground early). */
  restarted: boolean;
}

interface ShotSpec {
  shooterX: number;
  shooterY: number;
  aimY: number;
  speed: number;
  keeper: boolean;
  seed?: number;
  /** His goalkeeping rating, if not the team file's. */
  rating?: number;
}

function runShot(sp: ShotSpec): Trial {
  const m = new Match(HOME_TEST, AWAY_TEST, { seed: sp.seed ?? 1, brains: true, ballPlay: true, kickoffTeam: 0 });
  const w = m.world;
  w.players.forEach((_, i) => w.placePlayer(i, -45 + (i % 11) * 3, i < 11 ? 31 : -31, 0));
  const inputs: Array<SimInput | null> = w.players.map((_, i) => (i === KEEPER && sp.keeper ? null : STILL));
  if (!sp.keeper) w.setActive(KEEPER, false);
  else if (sp.rating !== undefined) w.players[KEEPER]!.ratings = { ...w.players[KEEPER]!.ratings, goalkeeping: sp.rating };
  const spot = keeperSpot(sp.shooterX, sp.shooterY, GOAL_X);
  if (sp.keeper) w.placePlayer(KEEPER, spot.x, spot.y, Math.PI);
  const heading = Math.atan2(sp.aimY - sp.shooterY, GOAL_X - sp.shooterX);
  w.placePlayer(SHOOTER, sp.shooterX, sp.shooterY, heading);
  w.placeBall(sp.shooterX, sp.shooterY);
  for (let k = 0; k < 12; k++) m.step(inputs);
  if (w.ball.owner !== SHOOTER) throw new Error('the shooter did not get the ball');

  const power = Math.max(0, Math.min(1, (sp.speed - SIM.kick.shootMin) / (SIM.kick.shootMax - SIM.kick.shootMin)));
  const n = stepsForPower('shoot', power);
  const ax = GOAL_X - w.players[SHOOTER]!.x;
  const ay = sp.aimY - w.players[SHOOTER]!.y;
  const al = Math.hypot(ax, ay);
  const stick = { x: (ax / al) * 0.15, y: (ay / al) * 0.15 };
  const t: Trial = {
    wouldScore: false,
    scored: false,
    catches: 0,
    parries: 0,
    beaten: 0,
    dived: false,
    downSpells: [],
    diveSteps: [],
    stayedPut: true,
    speed: 0,
    reaction: NaN,
    handsInArea: true,
    save: null,
    restarted: false,
  };
  let kickStep = -1;
  const modes: string[] = [];
  let downAt: { x: number; y: number } | null = null;
  let lastSaveStep = -1;
  const total = n + 6 * SECOND;
  for (let k = 0; k < total; k++) {
    inputs[SHOOTER] = k < n ? { ...STILL, shoot: true, ...stick } : { ...STILL, ...stick };
    m.step(inputs);
    if (kickStep < 0 && w.lastEvents.kicks > 0) {
      kickStep = w.steps;
      t.speed = Math.hypot(w.ball.vx, w.ball.vy);
    }
    const kp = w.players[KEEPER]!.keeper;
    if (sp.keeper) {
      modes.push(kp.mode);
      if (kp.mode === 'down') {
        const kx = w.players[KEEPER]!.x;
        const ky = w.players[KEEPER]!.y;
        if (downAt === null) downAt = { x: kx, y: ky };
        else if (Math.abs(kx - downAt.x) > 1e-9 || Math.abs(ky - downAt.y) > 1e-9) t.stayedPut = false;
      } else downAt = null;
      if (kp.mode === 'diving' && !t.dived) {
        t.dived = true;
        t.reaction = kickStep >= 0 ? (w.steps - 1 - kickStep) * SIM.dt : NaN;
      }
      if (w.lastSave.step === w.steps - 1 && w.lastSave.step !== lastSaveStep) {
        lastSaveStep = w.lastSave.step;
        if (!w.inArea(1, w.lastSave.x, w.lastSave.y)) t.handsInArea = false;
      }
    }
    if (w.ball.inNet !== 0 || m.score[0] > 0) t.scored = true;
    if (m.lastEvents.restart !== null && kickStep >= 0) t.restarted = true;
    if (kp.holding && kickStep >= 0 && k > n + 3 * SECOND) break;
  }
  if (w.lastSave.step >= 0) t.save = { kind: w.lastSave.kind, speed: w.lastSave.speed, stretch: w.lastSave.stretch, diving: w.lastSave.diving };
  // the spells of diving and of lying down, in steps
  for (let i = 0; i < modes.length; ) {
    let j = i;
    while (j < modes.length && modes[j] === modes[i]) j++;
    if (modes[i] === 'down' && j < modes.length) t.downSpells.push(j - i); // only spells that ended (he got up) inside the run
    if (modes[i] === 'diving') t.diveSteps.push(j - i);
    i = j;
  }
  t.catches = w.saves.catch;
  t.parries = w.saves.parry;
  t.beaten = w.saves.beaten;
  return t;
}

function trials(n: number, make: (rng: Rng, i: number) => ShotSpec): { shots: Array<{ spec: ShotSpec; r: Trial }>; saved: number; counted: number } {
  const rng = new Rng(4242);
  const shots: Array<{ spec: ShotSpec; r: Trial }> = [];
  let counted = 0;
  let saved = 0;
  for (let i = 0; i < n; i++) {
    const spec = { ...make(rng, i), seed: 1000 + i };
    const base = runShot({ ...spec, keeper: false });
    if (!base.scored) continue; // it would not have scored: it says nothing about a save
    counted++;
    const r = runShot({ ...spec, keeper: true });
    r.wouldScore = true;
    if (!r.scored && r.catches + r.parries > 0) saved++;
    shots.push({ spec, r });
  }
  return { shots, saved, counted };
}

describe('keeper: where he stands', () => {
  it('on the line from the middle of his goal to the ball, out a little, further as the ball comes close and central', () => {
    const at = (bx: number, by: number) => {
      const s = keeperSpot(bx, by, GOAL_X);
      return { ...s, out: Math.hypot(s.x - GOAL_X, s.y), angle: Math.atan2(s.y, GOAL_X - s.x), ballAngle: Math.atan2(by, GOAL_X - bx) };
    };
    const far = at(0, 0);
    const mid = at(GOAL_X - 20, 0);
    const near = at(GOAL_X - 8, 0);
    const wide = at(GOAL_X - 4, 25);
    console.log(`[keeper spot] ball at the middle ${far.out.toFixed(1)} m out, 20 m central ${mid.out.toFixed(1)} m, 8 m central ${near.out.toFixed(1)} m, wide at the byline ${wide.out.toFixed(1)} m`);
    for (const s of [far, mid, near, wide]) {
      expect(Math.abs(s.angle - s.ballAngle)).toBeLessThan(1e-9); // on the line to the ball
      expect(s.out).toBeGreaterThanOrEqual(1.4);
      expect(s.out).toBeLessThanOrEqual(5.1);
    }
    expect(near.out).toBeGreaterThan(mid.out);
    expect(mid.out).toBeGreaterThan(wide.out);
    expect(near.out).toBeGreaterThan(wide.out + 2);
    // the other goal is the mirror image
    const m = keeperSpot(-(GOAL_X - 8), 0, -GOAL_X);
    expect(m.x).toBeCloseTo(-near.x, 9);
  });

  it('in a match, in both halves, a standing keeper is inside the penalty area of his own goal (the sides change at half-time)', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 3, brains: true, ballPlay: true, halfMinutes: 3 });
    const w = m.world;
    let worst = 0;
    let samples = 0;
    let secondHalf = 0;
    for (let i = 0; i < 260 * SECOND; i++) {
      m.step();
      if (i % 30 !== 0 || m.state !== 'play') continue;
      if (m.half === 2) secondHalf++;
      for (const gk of [0, 11]) {
        const p = w.players[gk]!;
        if (p.keeper.mode !== 'ready' || p.keeper.holding) continue;
        const goalX = -(m.attackDir[gk === 0 ? 0 : 1] as number) * GOAL_X;
        const s = keeperSpot(w.ball.x, w.ball.y, goalX);
        worst = Math.max(worst, Math.hypot(p.x - s.x, p.y - s.y));
        samples++;
        expect(Math.abs(p.x - goalX)).toBeLessThan(16.5);
      }
    }
    console.log(`[keeper place] over ${samples} samples (${secondHalf} of the second half) the keepers were at most ${worst.toFixed(1)} m from their spot`);
    expect(samples).toBeGreaterThan(100);
    expect(secondHalf).toBeGreaterThan(20);
  });
});

describe('keeper: reaction time', () => {
  it('runs from 0.30 s (rating 1) to 0.11 s (rating 99), and the difficulty scales it', () => {
    expect(reactionSeconds(1, 'normal')).toBeCloseTo(0.3 - (0.19 * 1) / 99, 6);
    expect(reactionSeconds(99, 'normal')).toBeCloseTo(0.11, 6);
    expect(reactionSeconds(74, 'normal')).toBeGreaterThan(0.15);
    expect(reactionSeconds(74, 'normal')).toBeLessThan(0.2);
    expect(reactionSeconds(74, 'easy')).toBeGreaterThan(reactionSeconds(74, 'normal'));
    expect(reactionSeconds(74, 'legend')).toBeLessThan(reactionSeconds(74, 'hard'));
  });
});

describe('keeper: scripted shots', () => {
  it('a central shot at about 20 m/s from 18 m is saved most of the time, a hard shot into the corner from 16 m usually is not', () => {
    const central = trials(120, (r) => ({
      shooterX: GOAL_X - 18,
      shooterY: r.range(-3, 3),
      aimY: r.range(-1.2, 1.2),
      speed: r.range(19.5, 22),
      keeper: true,
    }));
    const corner = trials(120, (r, i) => ({
      shooterX: GOAL_X - 16,
      shooterY: r.range(-4, 4),
      aimY: (i % 2 === 0 ? 1 : -1) * r.range(2.6, 3.3),
      speed: r.range(28, 31),
      keeper: true,
    }));
    const cs = central.saved / central.counted;
    const hs = corner.saved / corner.counted;
    const handsOn = (x: typeof central) => x.shots.filter((s) => s.r.catches + s.r.parries + s.r.beaten > 0).length;
    const dived = (x: typeof central) => x.shots.filter((s) => s.r.dived).length;
    console.log(
      `[keeper shots] central ~20 m/s from 18 m: ${central.saved} of ${central.counted} saved (${(cs * 100).toFixed(0)} %), hands on ball ${handsOn(central)}, dived ${dived(central)}; ` +
        `corner 28 to 31 m/s from 16 m: ${corner.saved} of ${corner.counted} saved (${(hs * 100).toFixed(0)} %), hands on ball ${handsOn(corner)}, dived ${dived(corner)}`,
    );
    expect(central.counted).toBeGreaterThanOrEqual(80);
    expect(corner.counted).toBeGreaterThanOrEqual(60);
    expect(cs).toBeGreaterThanOrEqual(0.8);
    expect(hs).toBeLessThanOrEqual(0.35);
    // the corner shots are not saved because he did nothing: he went for them
    expect(dived(corner) / corner.counted).toBeGreaterThan(0.6);
  }, 120_000);
});

describe('keeper: after a dive he is on the ground, and cannot move or save', () => {
  it('every dive is followed by 1.3 to 1.7 s on the ground, during which he does not move', () => {
    const t = trials(150, (r, i) => ({
      shooterX: GOAL_X - r.range(18, 24),
      shooterY: r.range(-4, 4),
      aimY: (i % 2 === 0 ? 1 : -1) * r.range(2.0, 3.3),
      speed: r.range(21, 26),
      keeper: true,
    }));
    const spells: number[] = [];
    const dives: number[] = [];
    let moved = 0;
    for (const { r } of t.shots) {
      if (r.restarted) continue; // a kick-off after a goal stands him up early; only whole spells count
      spells.push(...r.downSpells);
      dives.push(...r.diveSteps);
      if (!r.stayedPut) moved++;
    }
    const secs = spells.map((n) => n / SECOND);
    console.log(
      `[keeper down] ${spells.length} whole spells on the ground: ${Math.min(...secs).toFixed(2)} to ${Math.max(...secs).toFixed(2)} s, mean ${(secs.reduce((a, b) => a + b, 0) / secs.length).toFixed(2)} s; ` +
        `dives took ${(Math.min(...dives) / SECOND).toFixed(2)} to ${(Math.max(...dives) / SECOND).toFixed(2)} s`,
    );
    expect(spells.length).toBeGreaterThanOrEqual(40);
    for (const n of spells) {
      expect(n / SECOND).toBeGreaterThanOrEqual(1.3 - 1e-9);
      expect(n / SECOND).toBeLessThanOrEqual(1.7 + 1e-9);
    }
    expect(moved).toBe(0);
    // the dive itself: about 0.6 s for a side dive, up to about 1 s to the top corner (research 10.5)
    expect(Math.min(...dives) / SECOND).toBeGreaterThan(0.25);
    expect(Math.max(...dives) / SECOND).toBeLessThanOrEqual(1.05);
  }, 120_000);

  it('a keeper on the ground ignores the stick and a ball that rolls into him', () => {
    const w = new World([
      { team: 1, x: 40, y: 0, heading: Math.PI },
      { team: 0, x: 0, y: 25, heading: 0 },
    ]);
    w.autoRestart = false;
    w.setActive(0, true);
    w.setActive(1, true);
    w.setKeeper(0, 1, 77);
    expect(w.keeperDive(0, 40, 2.2, 0.4, 1.5)).toBe(true);
    const inp: SimInput = { ...NO_INPUT, x: -1, y: -1, sprint: 1, shoot: true, pass: true };
    let down = 0;
    for (let k = 0; k < 120 && w.players[0]!.keeper.mode !== 'down'; k++) w.step([inp, null]);
    expect(w.players[0]!.keeper.mode).toBe('down');
    const at = { x: w.players[0]!.x, y: w.players[0]!.y };
    // a ball rolled straight at him, slowly, 1 m away
    w.placeBall(at.x - 3, at.y);
    w.ball.vx = 6;
    for (let k = 0; k < 40 && w.players[0]!.keeper.mode === 'down'; k++) {
      w.step([inp, null]);
      down++;
      expect(w.players[0]!.x).toBe(at.x);
      expect(w.players[0]!.y).toBe(at.y);
      expect(w.players[0]!.keeper.holding).toBe(false);
    }
    expect(down).toBeGreaterThan(10);
    expect(w.lastSave.step).toBe(-1);
    expect(w.ball.owner).toBe(-1);
  });

  it('a keeper who is not marked as one (anybody else) never dives, and the practice pitch is untouched', () => {
    const w = new World();
    expect(w.keeperDive(0, 0, 1, 1, 1.5)).toBe(false);
    expect(w.players[0]!.keeper.side).toBe(0);
    expect(w.snapshot().players[0]!.keeper).toBeNull();
  });
});

describe('keeper: his hands work only inside his own penalty area', () => {
  it('a ball rolled at a marked keeper who stands outside his area is not saved, one inside it is', () => {
    const run = (x: number) => {
      const w = new World([
        { team: 1, x, y: 0, heading: Math.PI },
        { team: 0, x: 0, y: 28, heading: 0 },
      ]);
      w.autoRestart = false;
      w.setActive(0, true);
      w.setActive(1, true);
      w.setKeeper(0, 1, 5);
      w.placeBall(x - 6, 0.3);
      w.ball.vx = 12;
      for (let k = 0; k < 80; k++) w.step([null, null]);
      return w;
    };
    const outside = run(GOAL_X - SIM.keeper.areaDepth - 4);
    expect(outside.lastSave.step).toBe(-1);
    expect(outside.players[0]!.keeper.holding).toBe(false);
    const inside = run(GOAL_X - 6);
    expect(inside.lastSave.step).toBeGreaterThanOrEqual(0);
    expect(inside.players[0]!.keeper.holding).toBe(true);
    // the ball just outside the line, the keeper just inside it: still not his
    const edge = new World([
      { team: 1, x: GOAL_X - SIM.keeper.areaDepth + 0.5, y: 0, heading: Math.PI },
      { team: 0, x: 0, y: 28, heading: 0 },
    ]);
    edge.autoRestart = false;
    edge.setActive(0, true);
    edge.setActive(1, true);
    edge.setKeeper(0, 1, 5);
    edge.placeBall(GOAL_X - SIM.keeper.areaDepth - 1.5, 0.3);
    edge.ball.vx = 3;
    for (let k = 0; k < 20; k++) edge.step([{ ...NO_INPUT }, null]);
    expect(edge.ball.x).toBeLessThan(GOAL_X - SIM.keeper.areaDepth + 0.2);
    expect(edge.lastSave.step).toBe(-1);
  });
});

describe('keeper: coming out for a ball he can reach first', () => {
  function through(seed: number, keeper: boolean) {
    const rng = new Rng(900 + seed);
    const m = new Match(HOME_TEST, AWAY_TEST, { seed, brains: true, ballPlay: true, kickoffTeam: 0 });
    const w = m.world;
    w.players.forEach((_, i) => w.placePlayer(i, -45 + (i % 11) * 3, i < 11 ? 31 : -31, 0));
    const inputs: Array<SimInput | null> = w.players.map((_, i) => (i === KEEPER && keeper ? null : STILL));
    const y0 = rng.range(-6, 6);
    const bx = GOAL_X - rng.range(27, 31);
    const spot = keeperSpot(bx, y0, GOAL_X);
    w.placePlayer(KEEPER, spot.x, spot.y, Math.PI);
    // an attacker 5 m behind the ball, sprinting after it
    w.placePlayer(SHOOTER, bx - 5, y0, 0);
    inputs[SHOOTER] = { ...STILL, x: 1, y: 0, sprint: 1 };
    w.placeBall(bx, y0);
    // played so that it comes to rest 38 to 46 m from the middle of the pitch, inside his area (which starts at 36 m), 6.5 to 14.5 m from his goal line
    const rest = rng.range(38, 46);
    // physics fix (2026-12-12): the roll now includes air drag, so the launch speed comes from the shared roll model
    const speed = rollLaunchSpeed(0, rest - bx) + 0.3;
    const aim = Math.atan2(-y0 * 0.3, GOAL_X - bx);
    w.ball.vx = Math.cos(aim) * speed;
    w.ball.vy = Math.sin(aim) * speed;
    setRolling(w.ball); // a ball that already rolls, as `rollLaunchSpeed` means it
    w.ball.lastTouch = SHOOTER;
    let claimed = -1;
    let minX = spot.x;
    let attackerFirst = false;
    for (let k = 0; k < 6 * SECOND; k++) {
      m.step(inputs);
      minX = Math.min(minX, w.players[KEEPER]!.x);
      if (w.ball.owner === SHOOTER) attackerFirst = true;
      if (claimed < 0 && w.players[KEEPER]!.keeper.holding) claimed = k;
      if (claimed >= 0 || attackerFirst) break;
    }
    return { claimed: claimed >= 0, attackerFirst, cameOut: spot.x - minX, inArea: claimed >= 0 && w.inArea(1, w.ball.x, w.ball.y) };
  }

  it('a through ball he can reach first, inside his area, is claimed in most trials, and he leaves his line to do it', () => {
    const N = 60;
    let claimed = 0;
    let attacker = 0;
    let cameOut = 0;
    for (let s = 0; s < N; s++) {
      const r = through(s + 1, true);
      if (r.claimed) {
        claimed++;
        expect(r.inArea).toBe(true);
      }
      if (r.attackerFirst) attacker++;
      cameOut += r.cameOut;
    }
    console.log(`[keeper claims] ${claimed} of ${N} through balls claimed by the keeper, the attacker got to ${attacker}; he came out ${(cameOut / N).toFixed(1)} m on average`);
    expect(claimed / N).toBeGreaterThanOrEqual(0.8);
    expect(cameOut / N).toBeGreaterThan(1.5);
  });
});

describe('keeper: deterministic, and fast', () => {
  it('the same seed twice gives identical shots and identical keeper numbers; a different seed can differ', () => {
    const spec = (i: number): ShotSpec => ({ shooterX: GOAL_X - 17, shooterY: (i % 5) - 2, aimY: (i % 7) * 0.45 - 1.4, speed: 22 + (i % 6), keeper: true, seed: 300 + i });
    const a = Array.from({ length: 24 }, (_, i) => runShot(spec(i)));
    const b = Array.from({ length: 24 }, (_, i) => runShot(spec(i)));
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    const m1 = new Match(HOME_TEST, AWAY_TEST, { seed: 8, brains: true, ballPlay: true, halfMinutes: 3 });
    const m2 = new Match(HOME_TEST, AWAY_TEST, { seed: 8, brains: true, ballPlay: true, halfMinutes: 3 });
    for (let i = 0; i < 60 * SECOND; i++) {
      m1.step();
      m2.step();
      expect(JSON.stringify(m2.snapshot())).toBe(JSON.stringify(m1.snapshot()));
    }
  }, 120_000);

  it('22 players think in under 1 ms per step with the keepers working (median over two minutes)', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 23, halfMinutes: 3, brains: true, ballPlay: true });
    const brains = m.brains!;
    const no: never[] = [];
    for (let i = 0; i < 1200; i++) m.step();
    const times: number[] = [];
    for (let i = 0; i < 7200; i++) {
      const t0 = performance.now();
      const inputs = brains.step(m, no);
      const t1 = performance.now();
      times.push(t1 - t0);
      m.world.step(inputs);
      m.steps++;
    }
    const sorted = [...times].sort((x, y) => x - y);
    const med = sorted[Math.floor(sorted.length / 2)]!;
    const mean = times.reduce((x, y) => x + y, 0) / times.length;
    console.log(`[brain time, keepers on] median ${(med * 1000).toFixed(1)} us, mean ${(mean * 1000).toFixed(1)} us, worst ${(sorted[sorted.length - 1]! * 1000).toFixed(1)} us per step`);
    expect(med).toBeLessThan(1);
    expect(mean).toBeLessThan(1);
  }, 120_000);
});

describe('keeper: three whole computer matches with both keepers working', () => {
  const runs: MatchStats[] = [];
  const results = () => {
    if (runs.length === 0) for (const seed of [31, 32, 33]) runs.push(playMatch(seed));
    return runs;
  };

  it('runs to full time; the keepers handle the ball only inside their areas, hold it for a few seconds at most, and the numbers are reported', () => {
    for (const r of results()) {
      const t = sum(r.teams[0], r.teams[1]);
      const k = r.keepers;
      const catches = k[0].catches + k[1].catches;
      const parries = k[0].parries + k[1].parries;
      const beaten = k[0].beaten + k[1].beaten;
      const shotSaves = k[0].shotSaves + k[1].shotSaves;
      const saveShare = t.onTarget > 0 ? shotSaves / t.onTarget : NaN;
      console.log(
        `[keeper smoke seed ${r.seed}] score ${r.score[0]}-${r.score[1]}; goals ${t.goals}; shots ${t.shots}; on target ${t.onTarget} (${((100 * t.onTarget) / Math.max(1, t.shots)).toFixed(0)} %); ` +
          `goals per shot ${((100 * t.goals) / Math.max(1, t.shots)).toFixed(0)} %; keeper saves: ${catches} catches, ${parries} parries (${beaten} beaten); ` +
          `saves after a shot (catch or parry, rebounds counted again) ${shotSaves} for ${t.onTarget} on target = ${(saveShare * 100).toFixed(0)} %; on target but not a goal ${(((t.onTarget - t.goals) * 100) / Math.max(1, t.onTarget)).toFixed(0)} %; dives ${k[0].dives + k[1].dives}; longest hold ${(Math.max(k[0].longestHold, k[1].longestHold) / SECOND).toFixed(1)} s; ` +
          `longest dead ball ${(r.longestDead / SECOND).toFixed(2)} s`,
      );
      expect(r.steps).toBe(36000);
      expect(t.goals).toBe(r.score[0] + r.score[1]);
      expect(r.longestDead).toBeLessThan(600);
      for (const ks of k) {
        expect(ks.outsideArea).toBe(0);
        expect(ks.longestHold).toBeLessThanOrEqual(6 * SECOND);
      }
      expect(catches + parries).toBeGreaterThan(0);
    }
  }, 180_000);
});
