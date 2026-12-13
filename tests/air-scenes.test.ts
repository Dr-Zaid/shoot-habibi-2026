/**
 * Round 8 (docs/plans/m8-runs-headers.md): the ball in the air read by everyone, duels in the air, the throw-in run. Scenes
 * in a real `Match` from tools/air-lib.ts (the tool tools/air.mjs prints the same numbers over more seeds). Normal difficulty, seeds 1 to 10.
 */
import { describe, expect, it } from 'vitest';
import { duelTrial, kickScene, type Scene, type SceneResult } from '../tools/air-lib';

const SEEDS = Array.from({ length: 10 }, (_, i) => i + 1);
const run = (scene: Scene): SceneResult[] => SEEDS.map((s) => kickScene(scene, 'normal', s)).filter((r) => r.valid);
const count = (rs: SceneResult[], f: (r: SceneResult) => boolean) => rs.filter(f).length;

describe('a lofted ball is read by both sides', () => {
  it('a cross from either wing with nobody in mind: an attacker is at the spot when it comes down in at least 7 of 10, and it is attacked (touched before it bounces) in at least 8 of 10', () => {
    for (const scene of ['crossL', 'crossR'] as const) {
      const rs = run(scene);
      expect(rs.length).toBe(10);
      expect(count(rs, (r) => r.atSpot), scene).toBeGreaterThanOrEqual(7);
      expect(count(rs, (r) => r.touched), scene).toBeGreaterThanOrEqual(8);
    }
  }, 60_000);

  it("a keeper's long kick with nobody in mind: an attacker is now at the spot in some of them (none before Round 8), and it is attacked in at least 8 of 10", () => {
    const rs = run('keeper');
    expect(rs.length).toBe(10);
    expect(count(rs, (r) => r.atSpot)).toBeGreaterThanOrEqual(3);
    expect(count(rs, (r) => r.touched)).toBeGreaterThanOrEqual(8);
  }, 60_000);

  it("a person's long ball to a forward with a man of theirs on him: the forward goes to meet it by himself, is first to it and his side keeps it in at least 7 of 10", () => {
    const rs = run('pLong');
    expect(rs.length).toBe(10);
    expect(count(rs, (r) => r.atSpot)).toBeGreaterThanOrEqual(7);
    expect(count(rs, (r) => r.receiverFirst)).toBeGreaterThanOrEqual(7);
    // and his side has the ball (or touched it last) a moment after that first touch
    expect(count(rs, (r) => r.kept)).toBeGreaterThanOrEqual(7);
  }, 60_000);

  it("a person's keeper kick and cross, each at a man with a marker: an attacker at the spot and the ball attacked in at least 8 of 10", () => {
    for (const scene of ['pKeeper', 'pCross'] as const) {
      const rs = run(scene);
      expect(rs.length).toBe(10);
      expect(count(rs, (r) => r.atSpot), scene).toBeGreaterThanOrEqual(8);
      expect(count(rs, (r) => r.touched), scene).toBeGreaterThanOrEqual(8);
    }
  }, 60_000);

  it("a person's throw-in down the line: a teammate is on the move to throw to in some of them, and his side keeps it in at least 7 of 10", () => {
    const rs = run('pThrow');
    expect(rs.length).toBeGreaterThanOrEqual(9);
    expect(count(rs, (r) => r.option)).toBeGreaterThanOrEqual(3);
    expect(count(rs, (r) => r.kept)).toBeGreaterThanOrEqual(Math.ceil(0.7 * rs.length));
  }, 60_000);
});

describe('two men under one high ball', () => {
  const trials = Array.from({ length: 40 }, (_, i) => duelTrial('normal', i + 1));
  it('both jump in at least 3 of 4; one of the two wins it nearly always; nobody passes through the other (the bodies never closer than 0.6 m)', () => {
    expect(trials.filter((d) => d.bothJumped).length).toBeGreaterThanOrEqual(30);
    expect(trials.filter((d) => d.winner >= 0).length).toBeGreaterThanOrEqual(36);
    for (const d of trials) expect(d.minGap, `seed ${d.seed}`).toBeGreaterThanOrEqual(0.6);
  }, 60_000);

  it('the better header (88 against 62) wins more often, and so does the man in front on the ball’s line', () => {
    for (const by of ['rating', 'place'] as const) {
      const ds = trials.filter((d) => d.by === by && d.winner >= 0);
      expect(ds.filter((d) => d.winner === d.better).length, by).toBeGreaterThan(ds.length * 0.6);
    }
  }, 60_000);
});
