import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { pickReceiver } from '../src/sim/ai/assist';
import { AI } from '../src/sim/ai';
import { Match } from '../src/sim/match';
import { NO_INPUT } from '../src/sim/world';
import { carrierScene, LANE, playPasses, SECOND, stick, type PassEvent } from './ai-support-harness';

/**
 * "Teammates with purpose" (after Zaid's first match on his phone): when a teammate, above all a person, has the ball, two or three
 * teammates offer real passing options; a pass that is played to a teammate reaches him; the pass assist chooses an open teammate
 * and the preview shows who. Everything here is the simulation alone, with a scripted person (a stick and a Pass button, as a phone
 * sends them) and the computer for everybody else.
 */

const pct = (n: number, d: number) => (d === 0 ? 'n/a' : `${((100 * n) / d).toFixed(1)} %`);

describe('support play: a person has the ball and teammates offer options', () => {
  for (const mode of ['stand', 'dribble'] as const) {
    it(`${mode === 'stand' ? 'standing' : 'dribbling'} in midfield: at least two teammates 8 to 25 m away are in an open lane (no opponent within ${LANE} m of the line) in at least 80 % of the samples`, () => {
      let total = 0;
      let good = 0;
      let supporters = 0;
      for (let seed = 1; seed <= 40; seed++) {
        for (const s of carrierScene(seed, mode)) {
          total++;
          if (s.open >= 2) good++;
          supporters += s.supporters;
        }
      }
      console.log(`[support] ${mode}: ${good} of ${total} samples (${pct(good, total)}) had two or more open teammates 8 to 25 m away; on average ${(supporters / total).toFixed(2)} in the support state`);
      expect(total).toBeGreaterThan(200);
      expect(good / total).toBeGreaterThanOrEqual(0.8);
    }, 120_000);
  }

  it('the three supporters take the three roles (ahead, square, behind), at a sensible distance, one on each side of the carrier or spread', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 4, kickoffTeam: 0, humans: [{ team: 0 }] });
    const w = m.world;
    // (Round 7: the kick-off now waits for the whistle and its taker; the scene is set once it has been played, as it was before)
    for (let i = 0; i < 12 * SECOND && m.kickoffSetup; i++) m.step([], [NO_INPUT]);
    for (let i = 0; i < 20; i++) m.step([], [NO_INPUT]);
    const c = m.controlled(0);
    w.placePlayer(c, -5, 0, 0);
    w.placeBall(-4.4, 0);
    // (he stands still for four seconds: the defenders would have the ball off him by then, and this is about the men who offer themselves)
    for (let s = 0; s < 4 * SECOND; s++) {
      w.ball.protect = 1;
      m.step([], [NO_INPUT]);
    }
    expect(w.ball.owner).toBe(c);
    const tb = m.brains!.teams[0];
    const roles = tb.players.map((p, s) => ({ s, role: p.supRole })).filter((x) => x.role !== null);
    expect(roles.map((x) => x.role).sort()).toEqual(['ahead', 'back', 'square']);
    const me = w.players[c]!;
    for (const { s, role } of roles) {
      const p = w.players[s]!;
      const d = Math.hypot(p.x - me.x, p.y - me.y);
      expect(d).toBeGreaterThan(AI.support.minDistance - 1.5);
      expect(d).toBeLessThan(26);
      if (role === 'ahead') expect(p.x).toBeGreaterThan(me.x - 2);
      if (role === 'back') expect(p.x).toBeLessThan(me.x + 3);
    }
  });

  it('a human carrier is read exactly as a computer one: the same carrier, the same scene, the same three supporters in the same places', () => {
    const scene = (human: boolean) => {
      const m = new Match(HOME_TEST, AWAY_TEST, { seed: 6, kickoffTeam: 0, humans: human ? [{ team: 0 }] : undefined, ballPlay: false });
      const w = m.world;
      for (let i = 0; i < 20; i++) m.step([], human ? [NO_INPUT] : []);
      const c = 9; // the same player either way
      if (human) {
        w.placePlayer(c, -5, 0, 0);
        w.placeBall(-4.4, 0);
        m.control!.refocus(m);
        expect(m.controlled(0)).toBe(c);
      } else {
        w.placePlayer(c, -5, 0, 0);
        w.placeBall(-4.4, 0);
      }
      const inputs = new Array(22).fill(null);
      if (!human) inputs[c] = { ...NO_INPUT }; // the stand-in carrier held still: a computer player given no stick
      for (let s = 0; s < 3 * SECOND; s++) m.step(inputs, human ? [NO_INPUT] : []);
      return m.brains!.teams[0].players.map((p, slot) => (p.supRole ? `${slot}:${p.supRole}@${Math.round(p.supX)},${Math.round(p.supY)}` : '')).filter((x) => x);
    };
    const person = scene(true);
    expect(person).toHaveLength(3);
    expect(scene(false)).toEqual(person);
  });

  it('a marked supporter moves towards the ball (a check): given an opponent on his shoulder he steps in, never within the minimum distance', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 8, kickoffTeam: 0, humans: [{ team: 0 }] });
    const w = m.world;
    for (let i = 0; i < 20; i++) m.step([], [NO_INPUT]);
    const c = m.controlled(0);
    w.placePlayer(c, -5, 0, 0);
    w.placeBall(-4.4, 0);
    const keep = () => {
      w.ball.protect = 1; // (he stands still for twelve seconds: nobody may take the ball off him meanwhile, this is about his teammates)
    };
    for (let s = 0; s < 8 * SECOND; s++) {
      keep();
      m.step([], [NO_INPUT]);
    }
    const tb = m.brains!.teams[0];
    // an opponent shadows each of the three supporters (put on his shoulder at every step): they are all marked wherever they go
    const sup = tb.players.map((q, i) => (q.supRole !== null ? i : -1)).filter((i) => i > 0);
    expect(sup).toHaveLength(3);
    let checked = false;
    for (let s = 0; s < 4 * SECOND; s++) {
      sup.forEach((i, k) => {
        const p = w.players[i]!;
        w.placePlayer(14 + k, p.x + 1.2, p.y + 1.0, Math.PI);
      });
      keep();
      m.step([], [NO_INPUT]);
      if (tb.players.some((q) => q.supRole !== null && q.checking)) checked = true;
    }
    expect(checked).toBe(true);
    for (const q of tb.players) {
      if (q.supRole !== null && q.checking) expect(Math.hypot(q.supX - w.players[c]!.x, q.supY - w.players[c]!.y)).toBeGreaterThanOrEqual(AI.support.minDistance - 0.01);
    }
  });
});

describe('a forward runs in behind the defensive line when there is space', () => {
  /** The home carrier (human) holds the ball at (-2, 0); the away outfield stands in a line at `lineX` (their last man), spread across. */
  function line(lineX: number, seed = 3): { m: Match; states: Array<{ state: string; behind: boolean; tx: number; ty: number; last: number }> } {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed, kickoffTeam: 0, humans: [{ team: 0 }] });
    const w = m.world;
    for (let i = 0; i < 20; i++) m.step([], [NO_INPUT]);
    w.placePlayer(6, -2, 0, 0); // a midfielder has the ball (the forwards are free to run)
    w.placeBall(-1.4, 0);
    m.control!.refocus(m);
    // the away outfield in two lines of five at lineX and 7 m before it (towards the middle), the home forwards just ahead of the ball
    for (let k = 0; k < 10; k++) w.placePlayer(11 + 1 + k, lineX - (k < 5 ? 0 : 7), -24 + (k % 5) * 12, Math.PI);
    w.placePlayer(9, 8, 12, 0);
    w.placePlayer(10, 8, -12, 0);
    const states: Array<{ state: string; behind: boolean; tx: number; ty: number; last: number }> = [];
    for (let s = 0; s < 1.5 * SECOND; s++) {
      m.step([], [NO_INPUT]);
      for (const slot of [9, 10]) {
        const p = m.brains!.teams[0].players[slot]!;
        states.push({ state: p.state, behind: p.behind, tx: p.tx, ty: p.ty, last: Math.max(...Array.from({ length: 10 }, (_, k) => w.players[12 + k]!.x)) });
      }
    }
    return { m, states };
  }

  it('a high line leaves space: a forward sprints to a place just beyond the last defender, not far past him', () => {
    let runs = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const { m, states } = line(14, seed);
      const run = states.find((x) => x.state === 'run' && x.behind);
      if (!run) continue;
      runs++;
      // beyond the last defender (x = 14) by a few metres, and short of the far end
      expect(run.tx).toBeGreaterThan(run.last);
      expect(run.tx).toBeLessThan(run.last + AI.support.behind.past + 2);
      expect(run.tx).toBeLessThanOrEqual(AI.support.behind.limit + 0.01);
      // and he really goes there: one of the forwards has moved on towards it
      const moved = [9, 10].some((s) => m.world.players[s]!.x > 10);
      expect(moved).toBe(true);
    }
    console.log(`[run in behind] ${runs} of 12 seeds sent a forward in behind a line at 14 m`);
    expect(runs).toBeGreaterThanOrEqual(10);
  });

  it('no space (the last defender is back on his goal line): nobody is sent', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const { states } = line(46, seed);
      expect(states.some((x) => x.behind)).toBe(false);
    }
  });
});

describe('a pass that is played reaches the teammate it was meant for', () => {
  it('free lanes: at least 85 % of scripted passes (stick roughly at a teammate, typical holds) arrive at him; the pressured rate is reported', () => {
    const all: PassEvent[] = [];
    // 75 seeds (60 before the ball physics round of 2026-12-13): which lanes are free depends on the run of play, and 60 gave 142 to 145 where more than 150 are wanted
    for (let seed = 1; seed <= 75; seed++) all.push(...playPasses(seed, 60).events);
    // a kick that never happened (he was tackled while winding up) is no pass; a kick an opponent snatched at once is a failed one
    const left = all.filter((e) => e.kicked);
    const free = left.filter((e) => e.clearance >= 3);
    const pressed = left.filter((e) => e.clearance < 3);
    const arrived = (a: PassEvent[]) => a.filter((e) => e.receiver === e.target).length;
    console.log(
      `[passes] ${all.length} scripted passes, ${left.length} were kicked (${all.length - left.length} tackled in the wind-up): free lane (no opponent within 3 m of the line) ${arrived(free)} of ${free.length} arrived at the intended teammate (${pct(arrived(free), free.length)}); ` +
        `pressured ${arrived(pressed)} of ${pressed.length} (${pct(arrived(pressed), pressed.length)}); the rest were taken by the other team, went out, or nobody got them`,
    );
    expect(free.length).toBeGreaterThan(150);
    expect(arrived(free) / free.length).toBeGreaterThanOrEqual(0.85);
    expect(arrived(pressed) / pressed.length).toBeGreaterThanOrEqual(0.3);
  }, 180_000);

  it('the receiver moves to meet the ball: he sets off at once, comes towards it rather than waiting, and takes it', () => {
    let got = 0;
    let n = 0;
    let met = 0;
    for (let seed = 1; seed <= 24; seed++) {
      const m = new Match(HOME_TEST, AWAY_TEST, { seed, kickoffTeam: 0, humans: [{ team: 0 }], difficulty: 'normal' });
      const w = m.world;
      for (let i = 0; i < 20; i++) m.step([], [NO_INPUT]);
      const c = m.controlled(0);
      w.placePlayer(c, -14, 0, 0);
      w.placeBall(-13.4, 0);
      w.placePlayer(7, 0, 12 - (seed % 4) * 5, 0); // a teammate 15 to 22 m away, standing
      for (let i = 11; i < 22; i++) {
        const p = w.players[i]!;
        if (Math.hypot(p.x + 14, p.y) < 10) w.placePlayer(i, p.x + 12, p.y, p.heading);
      }
      const t = w.players[7]!;
      const aim = Math.atan2(t.y - 0, t.x + 14);
      let released = -1;
      let from = 0;
      let startedAt = -1;
      for (let s = 0; s < 6 * SECOND; s++) {
        const hin = s >= 25 && s < 37 ? stick(Math.cos(aim), Math.sin(aim), { pass: true }) : s >= 37 && s < 40 ? stick(Math.cos(aim), Math.sin(aim)) : NO_INPUT;
        m.step([], [hin]);
        if (released < 0 && s === 37) {
          released = s;
          from = Math.hypot(t.x - w.players[c]!.x, t.y - w.players[c]!.y);
        }
        if (released >= 0 && startedAt < 0 && t.speed > 1.5) startedAt = s - released;
        if (released >= 0 && w.ball.owner >= 0 && w.ball.owner !== c && s > released + 10) {
          n++;
          if (w.ball.owner === 7) got++;
          // he came towards the passer: nearer the place the ball left from than where he stood, by at least half a metre, and he was on the move within 0.4 s
          const passer = w.players[c]!;
          if (Math.hypot(t.x - passer.x, t.y - passer.y) < from - 0.5 && startedAt >= 0 && startedAt <= 24) met++;
          break;
        }
      }
    }
    console.log(`[receiving] ${n} passes to a standing teammate 15 to 22 m away: ${got} taken by him, he came to meet the ball (moving within 0.4 s, nearer the passer by the time it came) in ${met}`);
    expect(n).toBeGreaterThanOrEqual(20);
    expect(got / n).toBeGreaterThanOrEqual(0.8);
    expect(met / n).toBeGreaterThanOrEqual(0.7);
  });
});

describe('the pass-target preview', () => {
  it('the previewed player is the one who receives the pass on release: at least 95 % over many seeds; the pass record always names him', () => {
    const all: PassEvent[] = [];
    for (let seed = 1; seed <= 60; seed++) all.push(...playPasses(seed, 60).events);
    const received = all.filter((e) => e.mine);
    const agree = received.filter((e) => e.preview === e.receiver);
    const named = all.filter((e) => e.preview >= 0 && e.flight > 3); // (a pass whose ball was taken off him in the same step never got a record)
    const recordSame = named.filter((e) => e.aimedAt === e.preview);
    const disagree = received.filter((e) => e.preview !== e.receiver).map((e) => `seed ${e.seed} step ${e.step}: preview ${e.preview}, got ${e.receiver}, aimed at ${e.aimedAt}`);
    console.log(`[preview] ${received.length} passes received by a teammate: the previewed player received it in ${agree.length} (${pct(agree.length, received.length)}); the pass the assist aimed always matched the preview in ${recordSame.length} of ${named.length}; disagreements: ${disagree.length === 0 ? 'none' : disagree.join('; ')}`);
    expect(received.length).toBeGreaterThan(200);
    expect(agree.length / received.length).toBeGreaterThanOrEqual(0.95);
    expect(recordSame.length).toBe(named.length);
  }, 180_000);

  it('is -1 for every kind when he does not hold the ball (and the snapshot carries it)', () => {
    let steps = 0;
    let holding = 0;
    let wasHolding = true;
    playPasses(3, 40, {
      each: (m) => {
        steps++;
        const pv = m.passPreview(0);
        const c = m.controlled(0);
        // the preview is worked out at the start of a step: on the step he loses the ball it still shows the last one, on the next it is -1
        const holds = m.world.ball.owner === c;
        if (!holds && !wasHolding) expect(pv).toEqual({ pass: -1, through: -1, long: -1 });
        if (holds) holding++;
        wasHolding = holds;
        expect(m.snapshot().passPreview[0]).toEqual(pv);
      },
    });
    expect(steps).toBe(40 * SECOND);
    expect(holding).toBeGreaterThan(300);
    // and a match with nobody playing has none
    const bare = new Match(HOME_TEST, AWAY_TEST, { seed: 1 });
    expect(bare.passPreview(0)).toEqual({ pass: -1, through: -1, long: -1 });
  });

  it('with a steady stick and two teammates who keep swapping places in front of it, the target changes at most once in any quarter of a second (a plain pick flickers)', () => {
    let changes = 0;
    let naive = 0;
    let shortest = Infinity;
    for (let seed = 1; seed <= 12; seed++) {
      const m = new Match(HOME_TEST, AWAY_TEST, { seed, kickoffTeam: 0, humans: [{ team: 0 }] });
      const w = m.world;
      for (let i = 0; i < 20; i++) m.step([], [NO_INPUT]);
      w.placePlayer(6, -8, 0, 0);
      w.placeBall(-7.4, 0);
      m.control!.refocus(m);
      const c = m.controlled(0);
      w.placePlayer(7, 8, -4, 0);
      w.placePlayer(8, 8, 4, 0);
      let last = -1;
      let lastNaive = -1;
      let lastChange = -1e9;
      for (let s = 0; s < 4 * SECOND; s++) {
        // the two teammates run up and down across the stick's line, out of step with each other (so their scores keep crossing); he stands with the stick steady
        const inputs: Array<ReturnType<typeof stick> | null> = new Array(22).fill(null);
        inputs[7] = stick(0, Math.cos(s / 14) * 0.9);
        inputs[8] = stick(0, Math.cos(s / 14 + 1.0) * 0.9);
        m.step(inputs, [stick(1, 0, { close: 1 })]);
        if (w.ball.owner !== c) break;
        const now = m.passPreview(0).pass;
        const raw = pickReceiver(m, c, 0, 'pass');
        if (raw !== lastNaive && lastNaive >= 0 && raw >= 0) naive++;
        lastNaive = raw;
        if (now !== last && last >= 0 && now >= 0) {
          changes++;
          shortest = Math.min(shortest, s - lastChange);
          lastChange = s;
        }
        last = now;
      }
    }
    console.log(`[preview] with two teammates swapping places: ${changes} target changes (a plain pick would have made ${naive}); the shortest gap between two was ${Number.isFinite(shortest) ? `${shortest} steps` : 'n/a'}`);
    expect(naive).toBeGreaterThan(changes);
    expect(shortest === Infinity || shortest >= 15).toBe(true);
  });
});

describe('the same seed twice gives the same match', () => {
  it('scripted passes, supports and runs: identical events and identical snapshots', () => {
    // (seed 6, was 5, 2026-12-13 Track P: seed 5's scripted match now loses the ball after two passes; this wants more than two events)
    const a = playPasses(6, 70);
    const b = playPasses(6, 70);
    expect(a.events.length).toBeGreaterThan(2);
    expect(JSON.stringify(a.events)).toBe(JSON.stringify(b.events));
    expect(JSON.stringify(a.match.snapshot())).toBe(JSON.stringify(b.match.snapshot()));
    const sa = carrierScene(7, 'dribble');
    const sb = carrierScene(7, 'dribble');
    expect(sa).toEqual(sb);
    expect(sa.length).toBeGreaterThan(5);
  });
});
