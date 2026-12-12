import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { SIM } from '../src/sim/config';
import { Match } from '../src/sim/match';
import { median, runScripted, STEPS_PER_SECOND, type RunResult, type Sample } from './ai-harness';

/**
 * Milestone 3, step 2: the team brain. Computer against computer for 20 simulated minutes (two matches of 10: 5-minute
 * halves), the ball carried by the stand-in dribble and handed over by a script every 10 to 16 s (no tackling yet).
 * Every second each team's length and width are measured and compared with research section 10.6.
 */

/** The researched ranges (research section 10.6): in possession about 37-39 m long and 44-52 m wide; out of possession about 35-39 m long and 39-43 m wide. */
const RANGE = {
  in: { length: [37, 39], width: [44, 52] },
  out: { length: [35, 39], width: [39, 43] },
} as const;
/** The tolerance (m) either side of a researched range for a single sample, and the share of samples that must fall inside it. */
const TOLERANCE = 5;
const SHARE = 0.9;

const inside = (v: number, [lo, hi]: readonly [number, number] | readonly number[], tol = 0) => v >= (lo as number) - tol && v <= (hi as number) + tol;
const share = (xs: Sample[], pick: (s: Sample) => boolean) => xs.filter(pick).length / xs.length;

const runs: RunResult[] = [];
function results(): RunResult[] {
  // Twelve matches, not two: per match the share of samples inside the researched range scatters by about 2 points (87 to 94 % in possession),
  // so two matches put a 90 % bar within one standard error of the mean and it flipped with any change; twelve put it 2.5 errors from it.
  if (runs.length === 0) for (let seed = 11; seed <= 22; seed++) runs.push(runScripted({ seed, halfMinutes: 5 }));
  return runs;
}
const allSamples = () => results().flatMap((r) => r.samples);

/** Two more matches with a hand-over every 6 to 9 s, for the pressing bar (many receipts), and which states the players were seen in. */
let pressRuns: RunResult[] = [];
const seen = new Set<string>();
function pressResults(): RunResult[] {
  if (pressRuns.length === 0) {
    // Eight matches, not two: a bar on the share of 10 to 25 m receipts (26 of them in two matches, 109 in ten) and the ones on every receipt
    // were decided by a handful of receipts each.
    pressRuns = [13, 14, 15, 16, 17, 18, 19, 20].map((seed) =>
      runScripted({
        seed,
        halfMinutes: 5,
        turnoverEvery: [6, 9],
        each: (m, n) => {
          if (n % 6 !== 0) return;
          for (const t of m.brains!.teams) for (const p of t.players) seen.add(p.state);
        },
      }),
    );
  }
  return pressRuns;
}

describe('the team shape over 20 simulated minutes', () => {
  it('plays two full 10-minute matches of 36,000 steps each, with samples in and out of possession', () => {
    for (const r of results()) expect(r.match.steps).toBe(2 * 18000);
    const s = allSamples();
    expect(s.filter((x) => x.attack).length).toBeGreaterThan(1000);
    expect(s.filter((x) => !x.attack).length).toBeGreaterThan(1000);
  }, 180_000);

  for (const phase of ['in', 'out'] as const) {
    const attack = phase === 'in';
    it(`${phase} possession: length and width are inside the researched range (plus or minus ${TOLERANCE} m) in at least ${SHARE * 100} % of the samples`, () => {
      const s = allSamples().filter((x) => x.attack === attack);
      const r = RANGE[phase];
      const lengthShare = share(s, (x) => inside(x.length, r.length, TOLERANCE));
      const widthShare = share(s, (x) => inside(x.width, r.width, TOLERANCE));
      const bothShare = share(s, (x) => inside(x.length, r.length, TOLERANCE) && inside(x.width, r.width, TOLERANCE));
      console.log(
        `[shape ${phase}] ${s.length} samples; length median ${median(s.map((x) => x.length)).toFixed(1)} m (${(lengthShare * 100).toFixed(1)} % within ${r.length} +-${TOLERANCE}); ` +
          `width median ${median(s.map((x) => x.width)).toFixed(1)} m (${(widthShare * 100).toFixed(1)} % within ${r.width} +-${TOLERANCE}); both ${(bothShare * 100).toFixed(1)} %`,
      );
      expect(lengthShare).toBeGreaterThanOrEqual(SHARE);
      expect(widthShare).toBeGreaterThanOrEqual(SHARE);
      expect(bothShare).toBeGreaterThanOrEqual(SHARE);
    }, 180_000);

    it(`${phase} possession: the median length and width are inside the researched range itself, with no tolerance`, () => {
      const s = allSamples().filter((x) => x.attack === attack);
      expect(inside(median(s.map((x) => x.length)), RANGE[phase].length)).toBe(true);
      expect(inside(median(s.map((x) => x.width)), RANGE[phase].width)).toBe(true);
    }, 180_000);
  }

  it('the team is wider with the ball than without it, and its block sits higher up the pitch (pushes up in attack, drops in defence)', () => {
    const s = allSamples();
    const inn = s.filter((x) => x.attack);
    const out = s.filter((x) => !x.attack);
    expect(median(inn.map((x) => x.width)) - median(out.map((x) => x.width))).toBeGreaterThan(5);
    // relative to the ball, the deepest outfield player stands further back without the ball than with it, and the front man further forward in attack
    // (the block is anchored to the ball: in attack the ball is well inside it, in defence the front line is close to the ball)
    expect(median(inn.map((x) => x.deepestFromBall)) - median(out.map((x) => x.deepestFromBall))).toBeGreaterThan(4);
    expect(median(inn.map((x) => x.frontFromBall)) - median(out.map((x) => x.frontFromBall))).toBeGreaterThan(4);
  }, 180_000);

  it('nobody stands more than SIM.playerMargin outside the lines', () => {
    for (const r of results()) expect(r.worstOutside).toBeLessThanOrEqual(SIM.playerMargin);
  }, 180_000);

  it('no two players overlap by more than 5 cm after collision resolution', () => {
    for (const r of results()) expect(r.worstOverlap).toBeLessThanOrEqual(0.05);
  }, 180_000);
});

describe('pressing', () => {
  /**
   * From a standstill a defender covers about 17 m in 3 s (4.3 m/s^2 up to 8.5 m/s), and the stand-in carrier may be
   * dribbling straight away from him at 3.2 m/s for those 3 s (9.6 m), with the last 2 m of closing in on top. So the nearest
   * defender can only be certain to make it from 10 m or less, and the bar is asserted for every receipt that starts within
   * that. Beyond it the carrier's direction decides: a softer bar holds out to 25 m, and further than that is only reported.
   */
  const REACHABLE = 10;
  const FAR = 25;
  const receipts = () => pressResults().flatMap((r) => r.turnovers);

  it('the script hands the ball over near a defender, 10 to 25 m from one, and further (it tackles, intercepts, and finds the furthest man)', () => {
    const t = receipts();
    console.log(
      `[press] ${t.length} receipts: ${t.filter((x) => x.kind === 'tackle').length} tackles, ${t.filter((x) => x.kind === 'interception').length} interceptions, ${t.filter((x) => x.kind === 'far').length} far; ` +
        `${t.filter((x) => x.nearestAtReceive <= REACHABLE).length} start within ${REACHABLE} m, ${t.filter((x) => x.nearestAtReceive > REACHABLE && x.nearestAtReceive <= FAR).length} at ${REACHABLE}-${FAR} m, ${t.filter((x) => x.nearestAtReceive > FAR).length} beyond ${FAR} m`,
    );
    expect(t.length).toBeGreaterThan(150);
    expect(t.filter((x) => x.nearestAtReceive <= REACHABLE && x.kind !== 'tackle').length).toBeGreaterThan(30);
    expect(t.filter((x) => x.nearestAtReceive > REACHABLE && x.nearestAtReceive <= FAR).length).toBeGreaterThan(20);
  }, 180_000);

  it(`the nearest opponent is within 2 m of the carrier within 3 s of him receiving, for every receipt that starts within ${REACHABLE} m`, () => {
    const t = receipts().filter((x) => x.nearestAtReceive <= REACHABLE);
    const interceptions = t.filter((x) => x.kind === 'interception');
    const slowest = Math.max(...t.map((x) => x.secondsToContact));
    console.log(
      `[press] ${t.length} receipts start within ${REACHABLE} m (${interceptions.length} of them interceptions, the rest tackles with the old carrier alongside): slowest contact ${slowest.toFixed(2)} s; ` +
        `interceptions: median ${median(interceptions.map((x) => x.secondsToContact)).toFixed(2)} s`,
    );
    expect(t.length).toBeGreaterThan(50);
    for (const x of t) expect(x.secondsToContact).toBeLessThanOrEqual(3);
  }, 180_000);

  it('from 10 to 25 m away the nearest defender is on the carrier within 3 s in at least 70 % of receipts', () => {
    const t = receipts().filter((x) => x.nearestAtReceive > REACHABLE && x.nearestAtReceive <= FAR);
    expect(t.length).toBeGreaterThan(20);
    const within = t.filter((x) => x.secondsToContact <= 3).length / t.length;
    console.log(`[press] ${REACHABLE}-${FAR} m: ${t.length} receipts, ${(within * 100).toFixed(0)} % within 3 s`);
    expect(within).toBeGreaterThanOrEqual(0.7);
  }, 180_000);

  it('one second after the change of possession exactly one defender presses and one covers', () => {
    for (const x of receipts()) {
      expect(x.pressers).toBe(1);
      expect(x.covers).toBe(1);
    }
  }, 180_000);

  it('every state the brief names shows up in play over 20 minutes: hold, support, run, mark, press, cover (and carry, keeper)', () => {
    pressResults();
    for (const state of ['hold', 'support', 'run', 'mark', 'press', 'cover', 'carry', 'keeper']) expect(seen.has(state)).toBe(true);
  }, 180_000);
});

describe('the brains are deterministic', () => {
  const make = (seed: number) => new Match(HOME_TEST, AWAY_TEST, { seed, halfMinutes: 3, brains: true, ballPlay: false }); // step 5: the full game became the default; this test needs the step-2 stand-in carrier (no ball play)
  const states = (m: Match) => m.brains!.teams.map((t) => t.players.map((p) => `${p.state}:${p.tx.toFixed(6)},${p.ty.toFixed(6)}`));

  it('the same seed twice gives identical snapshots at every step of 30 seconds, and the same states and targets', () => {
    const a = make(7);
    const b = make(7);
    for (let i = 0; i < 30 * STEPS_PER_SECOND; i++) {
      a.step();
      b.step();
      expect(JSON.stringify(b.snapshot())).toBe(JSON.stringify(a.snapshot()));
      if (i % 30 === 0) expect(states(b)).toEqual(states(a));
    }
  }, 120_000);

  it('a different seed gives a different match', () => {
    const a = make(7);
    const b = make(8);
    for (let i = 0; i < 2000; i++) {
      a.step();
      b.step();
    }
    expect(JSON.stringify(b.snapshot())).not.toBe(JSON.stringify(a.snapshot()));
  }, 120_000);
});

describe('the time the brains take', () => {
  it('22 players think in under 1 ms per step (median, after warm-up) in Node', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 3, brains: true, ballPlay: false, kickoffTeam: 0 }); // step 5: the full game became the default; this test needs the step-2 stand-in carrier (no ball play)
    const w = m.world;
    const brains = m.brains!;
    const no: never[] = [];
    // warm up: the engine compiles the code and the match settles into its shape
    for (let i = 0; i < 1200; i++) m.step();
    const times: number[] = [];
    for (let i = 0; i < 1800; i++) {
      const t0 = performance.now();
      const inputs = brains.step(m, no);
      const t1 = performance.now();
      times.push(t1 - t0);
      w.step(inputs);
      m.steps++;
    }
    const med = median(times);
    const sorted = [...times].sort((a, b) => a - b);
    console.log(`[brain time] median ${(med * 1000).toFixed(1)} us per step, 99th percentile ${(sorted[Math.floor(sorted.length * 0.99)]! * 1000).toFixed(1)} us, worst ${(sorted[sorted.length - 1]! * 1000).toFixed(1)} us`);
    expect(med).toBeLessThan(1);
  }, 120_000);
});
