import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST, teamById } from '../src/data/teams';
import { DEFENCE } from '../src/sim/ai/tuning';
import { DIFFICULTIES } from '../src/sim/ai';
import { SIM } from '../src/sim/config';
import { Match } from '../src/sim/match';
import { judge } from '../src/sim/rules/referee';
import { NO_INPUT, World, type SimInput } from '../src/sim/world';
import { carrierTrial, teamMatch, type Carrier, type CarrierResult } from '../tools/defend-lib';

/**
 * Defending (2026-12-13, "the computer is just watching me"): the standing tackle, the computer that closes down and challenges by
 * difficulty, the teams' styles, and a person's four defending buttons. The big tables are tools/defend.mjs; these are the small versions.
 */

const inp = (o: Partial<SimInput>): SimInput => ({ ...NO_INPUT, ...o });
const S = SIM.stand;

/** Player 0 has the ball at (0, 0) facing `heading`; player 1 (the other team) stands at (x, y) facing him. */
function duel(x: number, y: number, heading = 0, ratings: [Record<string, number>, Record<string, number>] = [{}, {}]): World {
  const w = new World([
    { team: 0, x: 0, y: 0, heading },
    { team: 1, x, y, heading: Math.atan2(-y, -x) },
  ]);
  w.setActive(0, true);
  w.setActive(1, true);
  w.collision = true;
  w.players[0]!.ratings = ratings[0];
  w.players[1]!.ratings = ratings[1];
  w.placeBall(Math.cos(heading) * 0.45, Math.sin(heading) * 0.45);
  w.step([NO_INPUT, NO_INPUT]);
  expect(w.ball.owner).toBe(0);
  return w;
}
const poke = (w: World, steps: number, stick: Partial<SimInput> = {}): void => {
  for (let s = 0; s < steps; s++) w.step([NO_INPUT, inp({ tackle: s === 0, ...(s === 0 ? stick : {}) })]);
};

describe('the standing tackle', () => {
  it('from the front: a step, the foot out after 7 steps, the ball at the tackler’s feet; he never leaves his feet', () => {
    const w = duel(1.5, 0);
    for (let s = 0; s < S.reachFrom - 1; s++) {
      w.step([NO_INPUT, inp({ tackle: s === 0 })]);
      expect(w.players[1]!.stand.active).toBe(true);
      expect(w.ball.owner).toBe(0);
    }
    poke(w, 8);
    expect(w.ball.owner).toBe(1);
    expect(w.stands.won).toBe(1);
    expect(w.players[1]!.slide.active).toBe(false);
    // and it is his: a few steps later he can play on
    poke(w, S.wonSteps);
    expect(w.players[1]!.stand.active).toBe(false);
  });

  it('a miss costs him: he cannot tackle again or run for about half a second', () => {
    const w = duel(4, 0);
    poke(w, S.reachUntil + 1);
    expect(w.stands.miss).toBe(1);
    expect(w.ball.owner).toBe(0);
    let down = 0;
    while (w.players[1]!.stand.active) {
      w.step([NO_INPUT, inp({ x: 1, sprint: 1 })]);
      down++;
      expect(w.players[1]!.speed).toBeLessThan(SIM.player.jogSpeed);
    }
    expect(down * SIM.dt).toBeGreaterThan(0.35);
    expect(w.canTackle(1)).toBe(false);
  });

  it('a carrier with his back in the way keeps the ball: the leg is blocked, and it is no foul at walking pace', () => {
    const w = duel(-0.8, 0);
    poke(w, 12);
    expect(w.ball.owner).toBe(0);
    expect(w.stands.blocked).toBe(1);
    expect(w.lastChallenges).toHaveLength(0);
  });

  it('through the man at speed is a challenge on the man, and the referee gives a foul for it', () => {
    const w = duel(-6, 0);
    let c = null;
    w.players[1]!.speed = 7.5; // he comes in at a sprint
    for (let s = 0; s < 60 && !c; s++) {
      const d = Math.abs(w.players[1]!.x);
      w.step([NO_INPUT, inp({ x: 1, sprint: 1, tackle: d < 1.9 })]);
      if (w.lastChallenges.length) c = { ...w.lastChallenges[0]! };
    }
    expect(c).not.toBeNull();
    expect(c!).toMatchObject({ kind: 'stand', ballFirst: false, victimHadBall: true });
    expect(judge(c!, { victimDir: 1, defendersBetween: 5, inArea: false }).foul).toBe(true);
  });

  it('a better tackler wins what a worse one does not: clean, loose or kept is measured, not drawn', () => {
    const order = ['kept', 'loose', 'won'] as const;
    const outcome = (tackling: number, dribbling: number): number => {
      const w = duel(1.6, 0.3, 0, [{ dribbling, strength: 75 }, { tackling, strength: 75 }]);
      poke(w, 12);
      return order.findIndex((k) => w.stands[k] === 1);
    };
    expect(outcome(90, 40)).toBe(2);
    expect(outcome(35, 95)).toBeLessThan(outcome(90, 40));
    expect(outcome(60, 60)).toBe(outcome(60, 60));
  });
});

// ------------------------------------------------------------------ the computer

const N = 14;
const trials = new Map<string, CarrierResult[]>();
const run = (carrier: Carrier, level: (typeof DIFFICULTIES)[number]): CarrierResult[] => {
  const key = `${carrier}/${level}`;
  let r = trials.get(key);
  if (!r) trials.set(key, (r = Array.from({ length: N }, (_, i) => carrierTrial(carrier, level, i + 1))));
  return r;
};
const mean = (r: CarrierResult[], pick: (x: CarrierResult) => number): number => r.reduce((s, x) => s + (Number.isNaN(pick(x)) ? 15 : pick(x)), 0) / r.length;

describe('the computer defends', () => {
  it('a person who stands still is challenged about a second after a defender gets to him on Normal, and has lost it soon after at every level', () => {
    const r = run('still', 'normal');
    expect(mean(r, (x) => x.challenge - x.near)).toBeLessThan(1.2);
    for (const level of DIFFICULTIES) expect(run('still', level).filter((x) => !Number.isNaN(x.lost)).length).toBeGreaterThanOrEqual(N - 1);
  }, 120_000);

  it('a person who shields the ball with his back is gone round: most lose it on Normal', () => {
    expect(run('shield', 'normal').filter((x) => !Number.isNaN(x.lost) || x.foul).length).toBeGreaterThan(N / 2);
  }, 120_000);

  it('the first challenge comes sooner from level to level, whatever he does with the ball', () => {
    const t = DIFFICULTIES.map((level) => (['still', 'jog', 'turns', 'shield'] as const).reduce((s, c) => s + mean(run(c, level), (x) => x.challenge), 0) / 4);
    for (let i = 1; i < t.length; i++) expect(t[i]!).toBeLessThan(t[i - 1]!);
    expect(t[0]! - t[3]!).toBeGreaterThan(1.5);
  }, 240_000);

  it('difficulty changes decisions and timing only: no speed above a sprint, no reach', () => {
    for (const level of DIFFICULTIES) expect(DEFENCE[level].closeSpeed).toBeLessThanOrEqual(SIM.player.sprintSpeed);
    expect(Object.keys(DEFENCE.normal).some((k) => /reach|stamina|chance/i.test(k))).toBe(false);
  });

  it('a person’s own teammates play at Normal, the opponent at the chosen level; two people, or none, share it', () => {
    const at = (humans?: Array<{ team: 0 | 1 }>) => new Match(HOME_TEST, AWAY_TEST, { seed: 1, difficulty: 'legend', humans }).levels;
    expect(at([{ team: 0 }])).toEqual(['normal', 'legend']);
    expect(at([{ team: 1 }])).toEqual(['legend', 'normal']);
    expect(at([{ team: 0 }, { team: 0 }])).toEqual(['normal', 'legend']);
    expect(at([{ team: 0 }, { team: 1 }])).toEqual(['legend', 'legend']);
    expect(at()).toEqual(['legend', 'legend']);
  });
});

describe('the teams play their own way', () => {
  it('Prompt United hold a line well above Italy’s and win the ball higher up', () => {
    let line = 0;
    let high = 0;
    for (const seed of [1, 2]) {
      const [a, b] = teamMatch('prompt-united', 'italy', seed, 'normal');
      line += a.line / a.lineN - b.line / b.lineN;
      const share = (x: typeof a) => (x.won[1] + x.won[2]) / (x.won[0] + x.won[1] + x.won[2]);
      high += share(a) - share(b);
    }
    expect(line / 2).toBeGreaterThan(6);
    expect(high / 2).toBeGreaterThan(0);
  }, 120_000);

  it('late in the match a side that is behind pushes up and one that is ahead sits back', () => {
    const italy = teamById('italy')!;
    const m = new Match(italy, teamById('spain')!, { seed: 1 });
    const t = m.brains!.teams[0];
    const read = (minute: number, score: [number, number]) => {
      t.plan({ world: m.world, steps: 0, attackDir: m.attackDir, teams: m.teams, kickoffTeam: 0, ballPlay: true, score, matchSeconds: minute * 60 } as never, 1, []);
      return { ...t.style };
    };
    const level = read(85, [1, 1]);
    expect(read(20, [0, 2])).toEqual(level); // not early
    expect(read(85, [0, 1]).lineHeight).toBeGreaterThan(level.lineHeight + 0.1);
    expect(read(85, [0, 1]).pressing).toBeGreaterThan(level.pressing + 0.1);
    expect(read(85, [1, 0]).lineHeight).toBeLessThan(level.lineHeight);
  });
});

// ------------------------------------------------------------------ a person defends

describe('a person’s defending buttons', () => {
  /** Away player 20 has the ball at (x, y), running where `carrier` says; the person has home player `me`. Nobody else moves. */
  function scene(me: number, mx: number, my: number, x = 0, y = 0): Match {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 5, kickoffTeam: 0, brains: false, humans: [{ team: 0 }] });
    for (let i = 1; i < 22; i++) if (i % 11 !== 0) m.world.placePlayer(i, i < 11 ? -48 : 48, -30 + (i % 11) * 5.5, 0);
    m.world.placePlayer(20, x, y, Math.PI);
    m.world.placePlayer(me, mx, my, 0);
    m.world.placeBall(x - 0.45, y);
    m.step([], [NO_INPUT]);
    expect(m.world.ball.owner).toBe(20);
    m.control!.ctrl[0] = me;
    return m;
  }
  const gap = (m: Match, i: number) => Math.hypot(m.world.players[i]!.x - m.world.players[20]!.x, m.world.players[i]!.y - m.world.players[20]!.y);

  it('Press held: his man gets to a running carrier, stays within tackling distance, goal side; a Tackle tap then takes the ball', () => {
    const m = scene(6, -14, 5, 10, 0);
    const run: Array<SimInput | null> = new Array(22).fill(null);
    run[20] = inp({ x: -0.8 });
    let near = 0;
    let goalSide = 0;
    let n = 0;
    for (let s = 0; s < 300 && m.world.ball.owner === 20; s++) {
      m.step(run, [inp({ pass: true })]);
      if (s < 150) continue;
      n++;
      if (gap(m, 6) < 2) near++;
      if (m.world.players[6]!.x < m.world.players[20]!.x) goalSide++;
    }
    expect(n).toBeGreaterThan(60); // he kept the ball for the whole time it was measured: Press alone stood on him, it did not win it
    expect(near / n).toBeGreaterThan(0.75);
    expect(goalSide / n).toBeGreaterThan(0.85);
    for (let s = 0; s < 5; s++) m.step(run, [inp({ pass: true, shoot: true })]);
    for (let s = 0; s < 20; s++) m.step(run, [inp({ pass: true })]);
    expect(m.world.ball.owner).not.toBe(20);
    expect(m.world.players[6]!.slide.active).toBe(false);
  });

  it('Switch goes to the best placed man (a little further, but goal side), and pressed again at once to the next, not back', () => {
    const m = scene(9, 30, 0);
    m.world.placePlayer(7, 6, 0, 0); // nearest, but the carrier is running away from him
    m.world.placePlayer(3, -8, 0, 0);
    m.world.placePlayer(4, -11, 4, 0);
    const tap = () => {
      m.step([], [inp({ through: true })]);
      m.step([], [NO_INPUT]);
    };
    tap();
    expect(m.controlled(0)).toBe(3);
    tap();
    const second = m.controlled(0);
    expect([4, 7]).toContain(second);
    tap();
    expect(m.controlled(0)).not.toBe(3);
    expect(m.controlled(0)).not.toBe(second);
  });

  it('control is not taken away while he holds Press on the carrier or has Tackle down', () => {
    for (const held of [{ pass: true }, { shoot: true }] as const) {
      const m = scene(6, 3.5, 0);
      for (let s = 0; s < 40; s++) m.step([], [NO_INPUT]);
      m.control!.ctrl[0] = 6;
      m.step([], [inp(held)]);
      m.world.placePlayer(7, -0.9, 0.2, 0); // nearer, goal side
      for (let s = 0; s < 12; s++) m.step([], [inp(held)]);
      expect(m.controlled(0)).toBe(6);
    }
  });

  it('Help: the second man goes while it is held, and stops soon after it is let go', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 5, kickoffTeam: 1, humans: [{ team: 0 }] });
    const tb = m.brains!.teams[0];
    for (let s = 0; s < 600 && m.kickoffSetup; s++) m.step([], [NO_INPUT]); // (Round 7: the kick-off is played first)
    for (let s = 0; s < 30; s++) m.step([], [NO_INPUT]);
    expect(m.world.ball.owner).toBeGreaterThan(10);
    let second = 0;
    for (let s = 0; s < 60; s++) {
      m.step([], [inp({ long: true })]);
      if (m.world.ball.owner > 10 && tb.helper >= 1 && tb.players[tb.helper]!.state === 'press') second++;
    }
    expect(tb.helpUntil).toBeGreaterThan(m.steps);
    if (m.world.ball.owner > 10) expect(second).toBeGreaterThan(20);
    for (let s = 0; s < 40; s++) m.step([], [NO_INPUT]);
    expect(tb.helpUntil).toBeLessThan(m.steps);
  });

  it('his teammates cover him while he is on the carrier, and go themselves when he is not', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 5, kickoffTeam: 1, humans: [{ team: 0 }] });
    const w = m.world;
    for (let s = 0; s < 600 && m.kickoffSetup; s++) m.step([], [NO_INPUT]); // (Round 7: the kick-off is played first)
    for (let s = 0; s < 30; s++) m.step([], [NO_INPUT]);
    const tb = m.brains!.teams[0];
    const c = w.ball.owner;
    expect(c).toBeGreaterThan(10);
    const o = w.players[c]!;
    const me = m.controlled(0);
    w.placePlayer(me, o.x - 3, o.y, 0);
    let on = 0;
    for (let s = 0; s < 24; s++) {
      m.step([], [inp({ pass: true })]);
      if (w.ball.owner === c && tb.personOn && tb.presser === -1) on++;
    }
    expect(on).toBeGreaterThan(6);
  });
});

describe('determinism', () => {
  it('the same seed and the same buttons give the same match, tackles included', () => {
    const play = () => {
      const m = new Match(teamById('prompt-united')!, teamById('brazil')!, { seed: 9, difficulty: 'hard', humans: [{ team: 0 }] });
      for (let s = 0; s < 3600; s++) m.step([], [inp({ x: Math.sin(s / 50), y: Math.cos(s / 70), pass: s % 90 < 60, shoot: s % 70 < (s % 3 === 0 ? 20 : 6) })]);
      return JSON.stringify([m.snapshot(), m.world.stands]);
    };
    expect(play()).toBe(play());
  }, 60_000);
});
