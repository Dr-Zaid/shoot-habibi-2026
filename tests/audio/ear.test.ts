import { beforeAll, describe, expect, it } from 'vitest';
import { whistleRank, MatchEar, type Cue } from '../../src/audio/ear';
import { QUIET_HIT } from '../../src/audio/goal';
import { AWAY_TEST, HOME_TEST } from '../../src/data/teams';
import { SIM } from '../../src/sim/config';
import { Match, type MatchEvents, type RefereeEvent } from '../../src/sim/match';

const HALF = SIM.pitch.length / 2;

/**
 * Whole matches, listened to step by step. What the ear says is compared with what the match itself recorded, so "once and only once" is a
 * count against the truth and not against the ear's own idea of it.
 */
interface Note {
  step: number;
  state: string;
  ev: MatchEvents;
  cues: Cue[];
  target: number;
  /** How far behind its goal line the ball is (m; 0 in front of it) and whether the match counts it as in the goal. */
  depth: number;
  inNet: number;
}
interface Heard {
  match: Match;
  notes: Note[];
  /** Every contact the simulation's own collision code made with a post or bar, with its speed into the metal. */
  frame: Array<{ step: number; speed: number }>;
}

const options = (seed: number) => ({ seed, halfMinutes: 3 as const, addedTime: true, computerSubs: true });

function listen(seed: number): Heard {
  const match = new Match(HOME_TEST, AWAY_TEST, options(seed));
  const frame: Heard['frame'] = [];
  const w = match.world as unknown as { collideSegment?: (...a: number[]) => void; ball: { vx: number; vy: number; vz: number } };
  const original = w.collideSegment;
  // without it there is no truth to compare with: if the simulation's post collision is renamed, name it here
  expect(original).toBeTypeOf('function');
  if (original) {
    w.collideSegment = function (...a: number[]) {
      const { vx, vy, vz } = w.ball;
      original.apply(match.world, a);
      const dv = Math.hypot(w.ball.vx - vx, w.ball.vy - vy, w.ball.vz - vz);
      if (dv > 1e-9) frame.push({ step: match.steps + 1, speed: dv / 1.6 });
    };
  }
  const ear = new MatchEar(match);
  const notes: Note[] = [];
  while (!match.finished) {
    match.step();
    const cues = ear.observe(match);
    notes.push({ step: match.steps, state: match.state, ev: { ...match.lastEvents }, cues, target: ear.target, depth: Math.max(0, Math.abs(match.world.ball.x) - HALF), inNet: match.world.ball.inNet });
  }
  return { match, notes, frame };
}

// (seed 1 added 2026-12-13, Track P: with headers and crosses none of the other nine matches hits the frame any more; the sim changed, not the ear)
const SEEDS = [1, 3, 8, 19, 24, 30, 46, 57, 62, 64];
let all: Heard[] = [];
beforeAll(() => {
  all = SEEDS.map(listen);
}, 240_000);

const of = <K extends Cue['kind']>(h: Heard, kind: K) => h.notes.flatMap((n) => n.cues.filter((c): c is Extract<Cue, { kind: K }> => c.kind === kind).map((c) => ({ ...c, step: n.step })));
const calls = (h: Heard, call: string) => of(h, 'whistle').filter((w) => w.call === call);

describe('the whistle', () => {
  it('never blows twice on one step', () => {
    for (const h of all) for (const n of h.notes) expect(n.cues.filter((c) => c.kind === 'whistle').length).toBeLessThanOrEqual(1);
  });

  it('blows once to start, once after every goal and once after the break, and once each for half time and full time', () => {
    for (const h of all) {
      const goals = h.match.score[0] + h.match.score[1];
      // a goal in the last two seconds of a half has no kick-off of its own
      const unanswered = h.notes.filter((n) => n.ev.goal >= 0).length - h.notes.filter((n) => n.ev.restart === 'kickoff' && !n.ev.halfTime).length;
      expect(calls(h, 'kickOff')).toHaveLength(2 + goals - unanswered);
      expect(calls(h, 'kickOff')[0]!.step).toBe(1);
      expect(calls(h, 'halfTime').map((c) => c.step)).toEqual(h.notes.filter((n) => n.ev.halfTime).map((n) => n.step));
      expect(calls(h, 'fullTime').map((c) => c.step)).toEqual([h.match.steps]);
      // the second half is whistled on when play starts again, not together with half time
      const half = calls(h, 'halfTime')[0]!.step;
      expect(calls(h, 'kickOff').some((c) => c.step === half + 1)).toBe(true);
    }
  });

  it('blows on the very step play is stopped for a foul or an offside, once, long for a card or a penalty', () => {
    let stops = 0;
    for (const h of all) {
      const stopped = h.notes.filter((n) => n.ev.foul);
      stops += stopped.length;
      const blown = of(h, 'whistle').filter((w) => ['foul', 'offside', 'card', 'penalty'].includes(w.call));
      expect(blown.map((w) => w.step)).toEqual(stopped.map((n) => n.step));
      for (const w of blown) {
        // what the referee wrote down: the call that stopped play on this step
        const e = h.match.refEvents.filter((r: RefereeEvent) => r.advantage !== 'kept' && (r.step === w.step || r.advantage === 'calledBack') && r.step <= w.step).at(-1)!;
        expect(w.call).toBe(e.kind === 'offside' ? 'offside' : e.inArea ? 'penalty' : e.card !== 'none' ? 'card' : 'foul');
      }
    }
    expect(stops).toBeGreaterThan(2);
  });

  it('puts the weightiest decision first', () => {
    expect(whistleRank('fullTime')).toBeGreaterThan(whistleRank('penalty'));
    expect(whistleRank('penalty')).toBeGreaterThan(whistleRank('card'));
    expect(whistleRank('card')).toBeGreaterThan(whistleRank('foul'));
    expect(whistleRank('foul')).toBeGreaterThan(whistleRank('kickOff'));
  });
});

describe('the goal, in real matches', () => {
  it('rings once for every real contact with the frame and never otherwise', () => {
    let hits = 0;
    for (const h of all) {
      const real = h.frame.filter((f) => f.speed >= QUIET_HIT).map((f) => f.step);
      hits += real.length;
      expect(of(h, 'frame').map((c) => c.step)).toEqual(real);
    }
    expect(hits).toBeGreaterThan(0);
  });

  it('sounds the net once for every goal that goes into it, before the roar, and never for a goal that does not', () => {
    // The truth is the simulation's own record of the ball: a goal whose ball goes on into the goal reaches the cords; a goal given for a
    // ball whose centre was only just over the line when the keeper or a body sent it back out never gets deep enough to touch them.
    let goals = 0;
    let netted = 0;
    let inTime = 0;
    let shallow = 0;
    for (const h of all) {
      const nets = of(h, 'net');
      const nettedBefore = netted;
      h.notes.forEach((n, at) => {
        if (n.ev.goal < 0) return;
        goals++;
        // the ball's way from the goal until it is out of the goal again (the restart puts it on the centre spot)
        let end = at + 1;
        while (end < h.notes.length && h.notes[end]!.inNet !== 0) end++;
        const until = h.notes[Math.min(end, h.notes.length - 1)]!.step;
        const deepest = Math.max(...h.notes.slice(at, end).map((x) => x.depth));
        const heard = nets.filter((c) => c.step > n.step && c.step <= until);
        const roar = n.cues.find((c) => c.kind === 'crowd' && (c.reaction === 'goalHome' || c.reaction === 'goalAway'));
        expect(roar).toMatchObject({ reaction: n.ev.goal === 0 ? 'goalHome' : 'goalAway' });
        if (deepest < 0.5) {
          shallow++;
          expect(heard, `goal at step ${n.step}, the ball no deeper than ${deepest.toFixed(2)} m`).toHaveLength(0);
          return;
        }
        netted++;
        expect(heard, `goal at step ${n.step}, the ball ${deepest.toFixed(2)} m deep`).toHaveLength(1);
        const netAfter = (heard[0]!.step - n.step) / 60;
        // the stands wait for the net up to 0.6 s: a ball that only trickles over the line is roared at before it has crept that far
        if (roar?.kind !== 'crowd') return;
        if (netAfter < 0.55) expect(roar.delay).toBeGreaterThan(netAfter);
        else expect(roar.delay).toBe(0.6);
        inTime += netAfter < 0.55 ? 1 : 0;
      });
      // and no net sound anywhere but after a goal that went in
      expect(nets).toHaveLength(netted - nettedBefore);
    }
    expect(goals).toBeGreaterThan(4);
    expect(shallow).toBeLessThan(goals / 4);
    expect(inTime / netted).toBeGreaterThan(0.75);
  });
});

describe('the crowd', () => {
  it('roars once for each goal and for nothing else', () => {
    for (const h of all) {
      const roars = of(h, 'crowd').filter((c) => c.reaction === 'goalHome' || c.reaction === 'goalAway');
      expect(roars.map((r) => [r.step, r.reaction === 'goalHome' ? 0 : 1])).toEqual(h.notes.filter((n) => n.ev.goal >= 0).map((n) => [n.step, n.ev.goal]));
    }
  });

  it('gasps once at a chance, never twice at the same one and never right after a goal', () => {
    let oohs = 0;
    for (const h of all) {
      const steps = of(h, 'crowd').filter((c) => c.reaction === 'ooh').map((c) => c.step);
      oohs += steps.length;
      for (let i = 1; i < steps.length; i++) expect(steps[i]! - steps[i - 1]!).toBeGreaterThanOrEqual(96);
      for (const n of h.notes) if (n.ev.goal >= 0) expect(steps.some((s) => s >= n.step && s < n.step + 96)).toBe(false);
    }
    expect(oohs / all.length).toBeGreaterThan(1);
    expect(oohs / all.length).toBeLessThan(15);
  });

  it('lets the ring lead the gasp', () => {
    for (const h of all) for (const n of h.notes) {
      const ring = n.cues.find((c) => c.kind === 'frame');
      const ooh = n.cues.find((c) => c.kind === 'crowd' && c.reaction === 'ooh');
      if (ring && ooh?.kind === 'crowd') expect(ooh.delay).toBeGreaterThanOrEqual(0.2);
    }
  });

  it('protests at most once for a foul on the home team, never for one by it', () => {
    for (const h of all) {
      const against = h.match.refEvents.filter((e) => e.kind !== 'offside' && e.fouledTeam === 0).length;
      const steps = of(h, 'crowd').filter((c) => c.reaction === 'protest').map((c) => c.step);
      expect(steps).toHaveLength(against);
      expect(steps).toEqual(h.match.refEvents.filter((e) => e.kind !== 'offside' && e.fouledTeam === 0).map((e) => e.step));
    }
  });

  it('claps substitutions and the end', () => {
    for (const h of all) {
      const claps = of(h, 'crowd').filter((c) => c.reaction === 'applause');
      expect(claps.at(-1)!.step).toBe(h.match.steps);
      if (h.match.squads.book.made.length > 0) expect(claps.length).toBeGreaterThan(1);
      expect(claps.length).toBeLessThanOrEqual(h.match.squads.book.made.length + 1);
    }
  });
});

describe('kicks', () => {
  it('are heard once for every ball struck, and a throw is not a kick', () => {
    // (seed 27, was 19, 20, 22 then 25: the test needs a match with a throw-in in it; seed 19 had none once the computer defended, seed 20 none once
    // nobody may stand still on the ball (2026-12-13), seed 22 none once the ball cost the carrier speed (Round 7), seed 25 none once both sides
    // went for the ball in the air (Round 8: the match runs another way from the first long ball on); the sim changed, not the ear)
    const m = new Match(HOME_TEST, AWAY_TEST, options(27));
    const ear = new MatchEar(m);
    let struck = 0;
    let thrown = 0;
    let heard = 0;
    while (!m.finished) {
      m.step();
      heard += ear.observe(m).filter((c) => c.kind === 'kick').length;
      if (m.world.lastEvents.kicks > 0 && m.world.lastKick.step === m.world.steps - 1) {
        if (m.world.lastKick.kind === 'throw') thrown++;
        else struck++;
      }
    }
    expect(struck).toBeGreaterThan(30);
    expect(thrown).toBeGreaterThan(0);
    expect(heard).toBe(struck);
  }, 60_000);
});

describe('excitement over a match', () => {
  it('is calm most of the time, high when somebody shoots, and at the top after a goal', () => {
    for (const h of all) {
      const sorted = h.notes.map((n) => n.target).sort((a, b) => a - b);
      expect(sorted[0]).toBeGreaterThan(0.1);
      expect(sorted.at(-1)).toBeLessThanOrEqual(1);
      expect(sorted[Math.floor(sorted.length / 2)]).toBeLessThan(0.4);
      for (const n of h.notes) if (n.state === 'goal') expect(n.target).toBe(1);
      const shots = h.notes.filter((n) => n.state === 'play' && n.cues.some((c) => c.kind === 'kick' && c.style === 'strike')).map((n) => n.target);
      const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
      if (shots.length > 2) expect(mean(shots)).toBeGreaterThan(mean(sorted) + 0.2);
    }
  });
});

describe('listening changes nothing', () => {
  it('the match with an ear on it is the same match, step for step', () => {
    for (const h of [all[0]!, all[7]!]) {
      const silent = new Match(HOME_TEST, AWAY_TEST, options(SEEDS[all.indexOf(h)]!));
      while (!silent.finished) silent.step();
      expect(JSON.stringify(h.match.snapshot())).toBe(JSON.stringify(silent.snapshot()));
      expect(h.match.refEvents).toEqual(silent.refEvents);
      expect(h.match.steps).toBe(silent.steps);
    }
  }, 60_000);

  it('a match made while the ear is there says the same things twice', () => {
    const again = listen(SEEDS[1]!);
    expect(again.notes.map((n) => n.cues)).toEqual(all[1]!.notes.map((n) => n.cues));
  }, 60_000);
});
