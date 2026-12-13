import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { DIFFICULTIES } from '../src/sim/ai';
import { BODY, bodyOf } from '../src/sim/body';
import { SIM } from '../src/sim/config';
import { Match } from '../src/sim/match';
import { NO_INPUT, World, type SimInput } from '../src/sim/world';
import { laneTrial, sprintTrial, SPRINT_DEFENDERS, SPRINT_LANES, type SprintDefender, type SprintLane } from '../tools/defend-lib';

/**
 * Round 7, section A (docs/plans/m7-gameplay.md): "the computer defends and helps". Measured on 2026-12-13: against the computer alone
 * a sprinter from halfway was stopped about 9 times in 10, but with a person also on the defending side he reached the box 20 times in
 * 20: the person's computer teammates stopped going for the ball. The big tables are `node tools/defend.mjs --only sprints` and
 * `--only lanes`; these are the bars.
 */

const inp = (o: Partial<SimInput>): SimInput => ({ ...NO_INPUT, ...o });

/** One man runs 5 s along +x with the stick at full and the given sprint and close control; with the ball at his feet or without. */
function topSpeed(ball: boolean, ratings: Record<string, number> = {}, o: Partial<SimInput> = { sprint: 1 }): number {
  const w = new World();
  w.setActive(0, true);
  const p = w.players[0]!;
  p.ratings = ratings;
  p.x = -40;
  p.y = 0;
  p.heading = 0;
  // without the ball it is put out of his way (the world starts with it on the centre spot)
  w.placeBall(ball ? -39.6 : 0, ball ? 0 : 30);
  w.step([NO_INPUT]);
  if (ball) expect(w.ball.owner).toBe(0);
  for (let s = 0; s < 5 * 60; s++) w.step([inp({ x: 1, ...o })]);
  if (ball) expect(w.ball.owner).toBe(0);
  return p.speed;
}

describe('the ball costs speed', () => {
  it('with the ball at his feet his top speed is a share of his own, set by his dribbling: 0.90 in the middle, about 0.86 low, 0.95 high', () => {
    expect(topSpeed(false)).toBeCloseTo(SIM.player.sprintSpeed, 6);
    expect(topSpeed(true)).toBeCloseTo(SIM.player.sprintSpeed * 0.9, 6);
    for (const [dribbling, share] of [[1, 0.86], [99, 0.95]] as const) {
      const r = { dribbling, stamina: 99 };
      const top = bodyOf(r).top;
      expect(bodyOf(r).carryTop).toBeCloseTo(share, 6);
      expect(topSpeed(true, r)).toBeCloseTo(top * share, 2);
      expect(topSpeed(false, r)).toBeCloseTo(top, 6);
    }
    expect(BODY.carryTop.mid).toBe(0.9);
  });

  it('close control and the jog are unchanged with the ball', () => {
    expect(topSpeed(true, {}, { sprint: 0 })).toBeCloseTo(topSpeed(false, {}, { sprint: 0 }), 6);
    expect(topSpeed(true, {}, { sprint: 0, close: 1 })).toBeCloseTo(topSpeed(false, {}, { sprint: 0, close: 1 }), 6);
  });

  it('a defender at full sprint gains on a carrier at full sprint (he could never catch him before)', () => {
    expect(topSpeed(false) - topSpeed(true)).toBeGreaterThan(0.8);
  });
});

// ------------------------------------------------------------------ the sprint from halfway

const SEEDS = 40;
const table = new Map<string, number>();
/** Of `SEEDS` sprints from halfway (tools/defend-lib.ts `sprintTrial`), how many carried the ball into the penalty area. */
function reached(level: (typeof DIFFICULTIES)[number], lane: SprintLane, defender: SprintDefender): number {
  const key = `${level}/${lane}/${defender}`;
  let n = table.get(key);
  if (n === undefined) {
    n = 0;
    for (let seed = 1; seed <= SEEDS; seed++) if (sprintTrial(defender, lane, level, seed).outcome === 'box') n++;
    table.set(key, n);
  }
  return n;
}
const level = (l: (typeof DIFFICULTIES)[number]): number => SPRINT_LANES.reduce((s, lane) => s + SPRINT_DEFENDERS.reduce((t, d) => t + reached(l, lane, d), 0), 0);

describe('a sprint from halfway at goal, with or without a person defending', () => {
  it('on Normal the sprinter reaches the box in fewer than 1 in 4 trials: middle and wing, the computer alone, a person idle, a person chasing', () => {
    const rows: string[] = [];
    for (const lane of SPRINT_LANES)
      for (const d of SPRINT_DEFENDERS) {
        const n = reached('normal', lane, d);
        rows.push(`${lane} ${d}: ${n}/${SEEDS}`);
        expect(n, `${lane} ${d}`).toBeLessThan(SEEDS / 4);
      }
    console.log(`[defend-r7] normal, reached the box: ${rows.join(', ')}`);
  }, 300_000);

  it('fewer on Hard and Legend, more on Easy', () => {
    const n = Object.fromEntries(DIFFICULTIES.map((l) => [l, level(l)]));
    console.log(`[defend-r7] reached the box of ${SPRINT_LANES.length * SPRINT_DEFENDERS.length * SEEDS}: ${JSON.stringify(n)}`);
    expect(n.easy).toBeGreaterThan(n.normal!);
    expect(n.hard).toBeLessThan(n.normal!);
    expect(n.legend).toBeLessThanOrEqual(n.hard!);
    expect(n.legend).toBeLessThan(n.normal!);
  }, 600_000);
});

// ------------------------------------------------------------------ the person on the defending side

describe('a person on the defending side never stops his team defending', () => {
  /** The away striker (20) runs at the home goal with the ball; the home person has man `me` at (x, y), doing what `person` says. */
  function scene(me: number, x: number, y: number): Match {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 4, kickoffTeam: 1, humans: [{ team: 0 }] });
    for (let s = 0; s < 3; s++) m.step([], [NO_INPUT]);
    const dir = m.attackDir[0] as number;
    m.world.placePlayer(20, 0, 0, dir > 0 ? Math.PI : 0);
    m.world.placeBall(-0.45 * dir, 0);
    m.world.ball.lastTouch = 20;
    m.world.placePlayer(me, x * dir, y, 0);
    m.step([], [NO_INPUT]);
    m.control!.ctrl[0] = me;
    return m;
  }
  const run = (m: Match) => {
    const o = m.world.players[20]!;
    const dir = m.attackDir[0] as number;
    const a = Math.atan2(-o.y, -(SIM.pitch.length / 2) * dir - o.x);
    return inp({ x: Math.cos(a), y: Math.sin(a), sprint: 1 });
  };

  it('a person chasing the carrier from behind is not "on him": a computer teammate presses', () => {
    const m = scene(6, 4, 1); // 4 m behind him, on the wrong side
    const tb = m.brains!.teams[0];
    let on = 0;
    let pressed = 0;
    for (let s = 0; s < 60 && m.world.ball.owner === 20; s++) {
      const me = m.world.players[m.controlled(0)]!;
      const o = m.world.players[20]!;
      const a = Math.atan2(o.y - me.y, o.x - me.x);
      const ins: Array<SimInput | null> = new Array(22).fill(null);
      ins[20] = run(m);
      m.step(ins, [inp({ x: Math.cos(a), y: Math.sin(a), sprint: 1 })]);
      if (tb.personOn) on++;
      if (tb.presser >= 1) pressed++;
    }
    expect(on).toBe(0);
    expect(pressed).toBeGreaterThan(30);
  });

  it('a person standing on him goal side with Press held still is: his teammates cover and leave the ball to him', () => {
    const m = scene(6, -2.5, 0);
    const tb = m.brains!.teams[0];
    let on = 0;
    for (let s = 0; s < 24; s++) {
      m.step([], [inp({ pass: true })]);
      if (m.world.ball.owner === 20 && tb.personOn && tb.presser === -1) on++;
    }
    expect(on).toBeGreaterThan(6);
  });

  it('a person who is not steering is not handed the teammate the computer has sent at the carrier', () => {
    const m = scene(2, -30, 20); // far off and idle
    const tb = m.brains!.teams[0];
    let taken = 0;
    for (let s = 0; s < 240 && m.world.ball.owner === 20; s++) {
      const ins: Array<SimInput | null> = new Array(22).fill(null);
      ins[20] = run(m);
      const presser = tb.presser >= 1 ? tb.presser : -1;
      m.step(ins, [NO_INPUT]);
      if (presser >= 1 && m.controlled(0) === presser) taken++;
    }
    expect(taken).toBe(0);
  });

  it('... and the moment he touches the stick, the automatic switch works as before: he gets the man pressing', () => {
    const m = scene(2, -30, 20);
    const tb = m.brains!.teams[0];
    let s = 0;
    const ins: Array<SimInput | null> = new Array(22).fill(null);
    // idle until the computer's presser is close to the carrier
    for (; s < 240 && m.world.ball.owner === 20; s++) {
      ins[20] = run(m);
      m.step(ins, [NO_INPUT]);
      const p = tb.presser >= 1 ? m.world.players[tb.presser]! : null;
      const o = m.world.players[20]!;
      if (p && Math.hypot(p.x - o.x, p.y - o.y) < 6) break;
    }
    expect(m.world.ball.owner).toBe(20);
    // he touches the stick (towards the carrier): within a second control is on a man who is pressing him
    let onHim = false;
    for (let k = 0; k < 60 && m.world.ball.owner === 20 && !onHim; k++) {
      const presser = tb.presser;
      ins[20] = run(m);
      const me = m.world.players[m.controlled(0)]!;
      const o = m.world.players[20]!;
      const a = Math.atan2(o.y - me.y, o.x - me.x);
      m.step(ins, [inp({ x: Math.cos(a), y: Math.sin(a) })]);
      const c = m.controlled(0);
      if (c === presser || Math.hypot(m.world.players[c]!.x - o.x, m.world.players[c]!.y - o.y) < 3) onHim = true;
    }
    expect(onHim).toBe(true);
  });
});

// ------------------------------------------------------------------ teammates help in attack

describe('teammates help a sprinting carrier', () => {
  it('during a person’s sprint through midfield at least two teammates offer a clear pass lane on average', () => {
    let samples = 0;
    let open = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const r = laneTrial('normal', seed);
      samples += r.samples;
      open += r.open;
    }
    console.log(`[defend-r7] open lanes during a sprint through midfield: ${(open / samples).toFixed(2)} on average over ${samples} samples`);
    expect(samples).toBeGreaterThan(100);
    expect(open / samples).toBeGreaterThanOrEqual(2);
  }, 120_000);
});
