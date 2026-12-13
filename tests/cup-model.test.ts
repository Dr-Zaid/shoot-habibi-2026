import { describe, expect, it } from 'vitest';
import { TEAMS } from '../src/data/teams';
import { CUP_KEY, CUP_VERSION, CupStore, canPlay, isChampion, isOut, newCup, parseCup, teamsOf, tieSeed, tiesToSimulate, topScorer, winnerOf, withResult, withYourResult, yourRound, yourTie, type CupSave, type TieResult } from '../src/ui/menu/cup-model';
import { QuickSim, simulateTie } from '../src/ui/menu/cup-sim';

/** Cup mode's data (src/ui/menu/cup-model.ts) and its quick simulation (src/ui/menu/cup-sim.ts). */

const IDS = TEAMS.map((t) => t.id);
const win = (winner: 0 | 1, pens: [number, number] | null = null): TieResult => ({ score: pens ? [1, 1] : winner === 0 ? [2, 1] : [0, 1], pens, extra: pens !== null, winner });

/** A store over a plain object, as localStorage would be. */
function memory(): Storage & { data: Record<string, string> } {
  const data: Record<string, string> = {};
  return {
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => void (data[k] = v),
    removeItem: (k: string) => void delete data[k],
    clear: () => undefined,
    key: () => null,
    length: 0,
  } as Storage & { data: Record<string, string> };
}

/** Plays the computer's ties of the rounds reached, home always winning. */
function simulateAll(c: CupSave): CupSave {
  let next = c;
  for (let guard = 0; guard < 10; guard++) {
    const list = tiesToSimulate(next);
    if (list.length === 0) return next;
    for (const p of list) next = withResult(next, p.round, p.index, win(0));
  }
  return next;
}

describe('the draw', () => {
  it('puts all eight teams in four quarter-finals, the same way for the same seed and another way for another', () => {
    const a = newCup(IDS, 'brazil', 42);
    expect(a.order.slice().sort()).toEqual(IDS.slice().sort());
    expect(newCup(IDS, 'brazil', 42).order).toEqual(a.order);
    expect(newCup(IDS, 'brazil', 43).order).not.toEqual(a.order);
    for (let i = 0; i < 4; i++) expect(teamsOf(a, 0, i)).toEqual([a.order[2 * i], a.order[2 * i + 1]]);
    expect(teamsOf(a, 1, 0)).toEqual([null, null]);
  });

  it('gives every tie its own seed, the same each time', () => {
    const seeds = new Set<number>();
    for (let r = 0; r < 3; r++) for (let i = 0; i < 4; i++) seeds.add(tieSeed(42, r, i));
    expect(seeds.size).toBe(12);
    expect(tieSeed(42, 1, 1)).toBe(tieSeed(42, 1, 1));
    expect(tieSeed(42, 1, 1)).toBeGreaterThan(0);
  });
});

describe('going through the cup', () => {
  it('the winners meet in the next round; the player plays one tie a round; results show only up to his round', () => {
    let c = newCup(IDS, 'brazil', 7);
    const mine = yourTie(c)!;
    expect(mine.round).toBe(0);
    expect(canPlay(c)).toBe(true);
    // the three other quarter-finals are the computer's; no semi-final yet
    expect(tiesToSimulate(c).length).toBe(3);
    c = simulateAll(c);
    // the other half's semi-final is in a round he has not reached: not played yet
    expect(c.results[1]!.every((x) => x === null)).toBe(true);
    c = withYourResult(c, [3, 1], null, false, true, ['Kunafinho', 'Kunafinho', 'Falafelinho']);
    expect(yourRound(c)).toBe(1);
    expect(winnerOf(c, 0, mine.index)).toBe('brazil');
    // now the other semi-final can be played, and his opponent is the winner of the quarter-final next to his
    expect(tiesToSimulate(c).length).toBe(1);
    const sf = yourTie(c)!;
    expect(sf.round).toBe(1);
    expect(teamsOf(c, 1, sf.index)).toContain('brazil');
    c = simulateAll(c);
    c = withYourResult(c, [1, 1], [4, 3], true, true, ['Kunafinho']);
    expect(yourTie(c)!.round).toBe(2);
    c = withYourResult(c, [1, 0], null, false, true, ['Falafelinho']);
    expect(isChampion(c)).toBe(true);
    expect(isOut(c)).toBe(false);
    expect(yourTie(c)).toBeNull();
    expect(topScorer(c)).toEqual({ name: 'Kunafinho', goals: 3 });
  });

  it('the player\'s result goes into the draw the right way round, the shoot-out too, when he is the away team of the tie', () => {
    let c = newCup(IDS, 'brazil', 1);
    const t = yourTie(c)!;
    const away = teamsOf(c, t.round, t.index)[1] === 'brazil';
    c = withYourResult(c, [2, 2], [3, 5], true, false, []);
    const r = c.results[t.round]![t.index]!;
    expect(r.score).toEqual([2, 2]);
    expect(r.pens).toEqual(away ? [5, 3] : [3, 5]);
    expect(r.winner).toBe(away ? 0 : 1);
    expect(isOut(c)).toBe(true);
  });

  it('once he is out, the rest of the cup is played so it has a winner', () => {
    let c = newCup(IDS, 'brazil', 3);
    c = withYourResult(c, [0, 1], null, false, false, []);
    expect(isOut(c)).toBe(true);
    c = simulateAll(c);
    expect(winnerOf(c, 2, 0)).not.toBeNull();
    expect(winnerOf(c, 2, 0)).not.toBe('brazil');
  });

  it('a match left unfinished keeps the cup at that round', () => {
    const c = { ...newCup(IDS, 'spain', 9), left: true };
    expect(yourTie(c)!.round).toBe(0);
    expect(canPlay(c)).toBe(true);
    const done = withYourResult(c, [1, 0], null, false, true, []);
    expect(done.left).toBe(false);
  });
});

describe('the save', () => {
  it('survives a reload: what is stored is read back the same', () => {
    const store = new CupStore(memory(), IDS);
    let c = newCup(IDS, 'italy', 11);
    c = withYourResult(simulateAll(c), [1, 1], [5, 4], true, true, ['Lahmacini']);
    store.save(c);
    expect(store.load()).toEqual(c);
  });

  it('an old version, a damaged text, an unknown team or an impossible bracket is ignored, never thrown', () => {
    const good = newCup(IDS, 'italy', 11);
    expect(parseCup(JSON.stringify(good), IDS)).toEqual(good);
    expect(parseCup(null, IDS)).toBeNull();
    expect(parseCup('{not json', IDS)).toBeNull();
    expect(parseCup('42', IDS)).toBeNull();
    expect(parseCup(JSON.stringify({ ...good, v: CUP_VERSION + 1 }), IDS)).toBeNull();
    expect(parseCup(JSON.stringify({ ...good, v: 0 }), IDS)).toBeNull();
    expect(parseCup(JSON.stringify({ ...good, order: [...good.order.slice(0, 7), 'atlantis'] }), IDS)).toBeNull();
    expect(parseCup(JSON.stringify({ ...good, you: 'atlantis' }), IDS)).toBeNull();
    expect(parseCup(JSON.stringify({ ...good, results: [[], [], []] }), IDS)).toBeNull();
    expect(parseCup(JSON.stringify({ ...good, results: [good.results[0], [win(0), null], [null]] }), IDS)).toBeNull(); // a semi-final before its quarter-finals
    expect(parseCup(JSON.stringify({ ...good, results: [[{ score: [1, -1], pens: null, extra: false, winner: 0 }, null, null, null], [null, null], [null]] }), IDS)).toBeNull();
    // a store that throws (private browsing) gives nothing and takes nothing, quietly
    const broken = new CupStore({ getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => undefined }, IDS);
    expect(broken.load()).toBeNull();
    expect(() => broken.save(good)).not.toThrow();
  });

  it('is kept under its own key', () => {
    const mem = memory();
    new CupStore(mem, IDS).save(newCup(IDS, 'spain', 5));
    expect(Object.keys(mem.data)).toEqual([CUP_KEY]);
    new CupStore(mem, IDS).save(null);
    expect(Object.keys(mem.data)).toEqual([]);
  });
});

describe('the quick simulation of the other matches', () => {
  it('plays a real knockout match to a winner, and the same seed gives the same result in slices as at once', () => {
    const job = { home: 'brazil', away: 'italy', seed: 1234 };
    const t0 = performance.now();
    const once = simulateTie(job);
    const ms = performance.now() - t0;
    expect(once.winner === 0 || once.winner === 1).toBe(true);
    if (once.pens) expect(once.score[0]).toBe(once.score[1]);
    else if (!once.extra) expect(once.score[once.winner]).toBeGreaterThan(once.score[1 - once.winner]!);
    const sliced = new QuickSim(job);
    let r: TieResult | null = null;
    let clock = 0;
    for (let i = 0; i < 1e6 && !r; i++) r = sliced.run(1, () => (clock += 0.01));
    expect(r).toEqual(once);
    console.log(`one quick match: ${ms.toFixed(0)} ms`);
  }, 60_000);
});
