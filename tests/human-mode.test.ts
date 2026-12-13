import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { ButtonLabels } from '../src/input/labels';
import { BTN } from '../src/net/protocol';
import { SIM } from '../src/sim/config';
import { Match } from '../src/sim/match';
import { MODE, ModeTracker, type Holder } from '../src/sim/mode';
import { NO_INPUT, World, type SimInput } from '../src/sim/world';

/**
 * The buttons that change meaning with possession (PRD section 6) must not flicker next to a computer carrier (bug report of
 * 2026-12-12: "when I get close to him, it switches between attack and defence all the time, and I can't do anything").
 * Causes found by reproduction: (1) the host sent the raw ball owner, which flips with every pass in flight (loose = "attack"), every
 * interception and every tackle; (2) a duel swapped the ball every 0.4 to 1 s, because a ball won by a tackle was protected for only
 * 0.5 s and one won by interception not at all; (3) a held button changed meaning with the ball. Everything here is the simulation
 * alone, with fixed seeds.
 */

const inp = (o: Partial<SimInput>): SimInput => ({ ...NO_INPUT, ...o });

describe('ModeTracker: the settled meaning of the buttons', () => {
  const run = (t: ModeTracker, holder: Holder, steps: number): void => {
    for (let i = 0; i < steps; i++) t.update(holder);
  };

  it('starts in attack; defence only after the other team has held the ball for 0.25 s in a row', () => {
    const t = new ModeTracker();
    expect(t.mode).toBe('attack');
    run(t, 'theirs', MODE.defendSteps - 1);
    expect(t.mode).toBe('attack');
    run(t, 'theirs', 1);
    expect(t.mode).toBe('defence');
  });

  it('a blip of the other team on the ball changes nothing', () => {
    const t = new ModeTracker();
    run(t, 'ours', 100);
    for (let k = 0; k < 20; k++) {
      run(t, 'theirs', 5);
      run(t, 'ours', 5);
    }
    expect(t.mode).toBe('attack');
    expect(t.changes).toBe(0);
  });

  it('back to attack once our team has held it for 0.1 s; a loose ball keeps the mode, and the count that was running', () => {
    const t = new ModeTracker();
    run(t, 'theirs', 40);
    expect(t.mode).toBe('defence');
    run(t, 'loose', 300);
    expect(t.mode).toBe('defence');
    run(t, 'ours', MODE.attackSteps - 1);
    expect(t.mode).toBe('defence');
    run(t, 'loose', 20);
    expect(t.mode).toBe('defence');
    run(t, 'ours', 1);
    expect(t.mode).toBe('attack');
  });

  it('never changes twice within the dwell time, however the ball goes', () => {
    const t = new ModeTracker();
    const at: number[] = [];
    let prev = t.mode;
    // the other team and ours alternate every 8 steps (a ball swapped faster than anyone can read it)
    for (let i = 0; i < 3000; i++) {
      t.update(Math.floor(i / 8) % 2 === 0 ? 'theirs' : 'ours');
      if (t.mode !== prev) {
        at.push(i);
        prev = t.mode;
      }
    }
    for (let k = 1; k < at.length; k++) expect(at[k]! - at[k - 1]!).toBeGreaterThanOrEqual(MODE.dwellSteps);
  });
});

describe('the phone labels', () => {
  it('follow the host’s mode, but a button under a thumb keeps the words it was pressed with', () => {
    const l = new ButtonLabels();
    expect([l.text('pass'), l.text('shoot'), l.text('through'), l.text('long')]).toEqual(['Pass', 'Shoot', 'Through', 'Long']);
    // Pass is held; the host says defence: the three others change at once, Pass keeps its word until it is let go
    l.setMode('defence', BTN.pass);
    expect([l.text('pass'), l.text('shoot'), l.text('through'), l.text('long')]).toEqual(['Pass', 'Tackle', 'Switch', 'Help']);
    l.refresh(0);
    expect(l.text('pass')).toBe('Press');
    // and the other way round: Tackle held while the mode goes back to attack
    l.setMode('attack', BTN.shoot);
    expect([l.text('pass'), l.text('shoot')]).toEqual(['Pass', 'Tackle']);
    l.refresh(0);
    expect(l.text('shoot')).toBe('Shoot');
  });

  it('a mode that did not change changes no label', () => {
    const l = new ButtonLabels();
    l.setMode('attack', 0);
    l.setMode('attack', BTN.pass | BTN.long);
    expect(l.changes).toBe(0);
  });
});

describe('possession does not ping-pong', () => {
  it('after a tackle nobody on the old owner’s team (he, or a team-mate) tackles it back for the cooldown', () => {
    // players 0 (A) and 2 (C) are one team, player 1 (B) the other
    const w = new World([
      { team: 0, x: 0, y: 0, heading: 0 },
      { team: 1, x: 1.6, y: 0, heading: Math.PI },
      { team: 0, x: 0.3, y: 0.6, heading: 0 },
    ]);
    for (let i = 0; i < 3; i++) w.setActive(i, true);
    w.placeBall(0.4, 0);
    w.step([NO_INPUT, NO_INPUT, NO_INPUT]);
    expect(w.ball.owner).toBe(0);
    // B tackles from the front
    w.step([NO_INPUT, inp({ shoot: true }), NO_INPUT]);
    expect(w.ball.owner).toBe(1);
    const n = Math.round(SIM.possession.regainCooldown / SIM.dt);
    // A and C now both hold the Tackle button right in front of him, every step, for the whole cooldown
    let owner = 1;
    let firstBack = -1;
    for (let s = 0; s < n + 90; s++) {
      w.step([inp({ shoot: true }), NO_INPUT, inp({ shoot: true })]);
      if (w.ball.owner !== 1 && owner === 1) firstBack = s;
      owner = w.ball.owner;
    }
    // (the old owner's team got it back, but not before the cooldown: B kept it for at least 1.5 s less the step it was won on)
    expect(firstBack).toBeGreaterThanOrEqual(n - 2);
    expect(firstBack).toBeGreaterThan(0);
  });

  it('a ball that changes teams by a loose ball is protected like a tackled one', () => {
    const w = new World([
      { team: 0, x: -5, y: 0, heading: 0 },
      { team: 1, x: 0, y: 0, heading: Math.PI },
      { team: 0, x: 1.4, y: 0, heading: Math.PI },
    ]);
    for (let i = 0; i < 3; i++) w.setActive(i, true);
    w.placeBall(0.4, 0);
    w.ball.lastTouch = 0; // team 0 played it; team 1's player gets it
    w.step([NO_INPUT, NO_INPUT, NO_INPUT]);
    expect(w.ball.owner).toBe(1);
    // the team-mate of the passer, in front of him, tackles at once and every step: nothing for the cooldown
    for (let s = 0; s < Math.round(SIM.possession.regainCooldown / SIM.dt) - 5; s++) {
      w.step([NO_INPUT, NO_INPUT, inp({ shoot: true })]);
      expect(w.ball.owner).toBe(1);
    }
  });
});

describe('a button keeps the meaning it had when it was pressed', () => {
  /** One human on the home team, everybody else still. Player 20 (away) holds the ball 6 m in front of him, or he does himself. */
  function setup() {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 3, kickoffTeam: 0, difficulty: 'easy', brains: false, humans: [{ team: 0 }] });
    const me = m.controlled(0);
    m.world.placePlayer(me, 0, 0, 0);
    m.world.placePlayer(20, 6, 0, Math.PI);
    m.world.placeBall(5.6, 0);
    m.world.step([]); // player 20 gets the ball
    expect(m.world.ball.owner).toBe(20);
    m.control!.refocus(m);
    return { m, me };
  }
  /** What the world is given for the human's player on this step. */
  const given = (m: Match, me: number, hin: SimInput): SimInput => m.control!.apply(m, [], [hin])[me] as SimInput;

  it('pressed while the other team holds the ball: Press, steering at him; and it stays used up when the ball turns over', () => {
    const { m, me } = setup();
    const a = given(m, me, inp({ pass: true }));
    expect(a.pass).toBe(false); // not a kick
    expect(a.x).toBeGreaterThan(0.5); // Press: steered towards the carrier (the stick is at rest)
    // he wins it; the button is still down
    m.world.ball.owner = me;
    const b = given(m, me, inp({ pass: true }));
    expect(b.pass).toBe(false);
    expect(b.x).toBe(0);
    // let go, press again: now it is a pass
    given(m, me, NO_INPUT);
    expect(given(m, me, inp({ pass: true })).pass).toBe(true);
  });

  it('pressed while his own team holds the ball: a kick; if he loses the ball it does not turn into Press', () => {
    const { m, me } = setup();
    m.world.ball.owner = me;
    expect(given(m, me, inp({ pass: true, y: 1 })).pass).toBe(true);
    m.world.ball.owner = 20;
    const o = given(m, me, inp({ pass: true, y: 1 }));
    expect(o.pass).toBe(false); // never starts a kick when the ball changes hands
    expect(o.x).toBe(0); // and is not Press: the stick is still his own (Press would steer him at the carrier)
    expect(o.y).toBe(1);
  });

  it('the settled mode (the labels) does not follow a pass in flight or a blip', () => {
    const { m } = setup();
    for (let s = 0; s < 40; s++) given(m, m.controlled(0), NO_INPUT);
    expect(m.control!.modeOf(0)).toBe('defence');
    m.world.ball.owner = -1; // a pass in flight: loose
    for (let s = 0; s < 120; s++) given(m, m.controlled(0), NO_INPUT);
    expect(m.control!.modeOf(0)).toBe('defence');
    expect(m.control!.modeChanges(0)).toBe(1);
  });
});

describe('a close duel with the computer', () => {
  /**
   * Whole matches at Normal against the computer, the human always running at the ball (and, in the second script, holding Press
   * and tapping Tackle every 0.4 s), so he is next to the ball whenever the other team has it. Counted: the raw signal the host
   * used to send (the other team owns the ball: defence, anything else: attack) and the settled mode.
   */
  function duel(seed: number, press: boolean) {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed, kickoffTeam: 1, difficulty: 'normal', brains: true, humans: [{ team: 0 }] });
    const naiveAt: number[] = [];
    const modeAt: number[] = [];
    let prevNaive = 'attack';
    let prevMode = 'attack';
    for (let s = 0; s < 60 * 120; s++) {
      const me = m.world.players[m.controlled(0)]!;
      const b = m.world.ball;
      const dx = b.x - me.x;
      const dy = b.y - me.y;
      const d = Math.hypot(dx, dy) || 1;
      const hin: SimInput = { ...NO_INPUT, x: dx / d, y: dy / d, sprint: d > 4 ? 1 : 0 };
      if (press) {
        hin.pass = true;
        hin.shoot = s % 24 < 6;
      }
      m.step([], [hin]);
      const naive = b.owner >= 0 && m.teamOf(b.owner) !== 0 ? 'defence' : 'attack';
      if (naive !== prevNaive) naiveAt.push(s);
      prevNaive = naive;
      const mode = m.control!.modeOf(0);
      if (mode !== prevMode) modeAt.push(s);
      prevMode = mode;
    }
    return { naiveAt, modeAt };
  }
  /** The most changes in any 10-second stretch. */
  const worst10s = (at: number[]): number => {
    let best = 0;
    for (let i = 0; i < at.length; i++) {
      let c = 0;
      for (let j = i; j < at.length && at[j]! < at[i]! + 600; j++) c++;
      best = Math.max(best, c);
    }
    return best;
  };

  for (const press of [false, true]) {
    // 2026-12-13 (the computer defends): the bar was 6 changes in any 10 s. The computer now closes down and tackles, so the ball really
    // changes hands more often in this duel (the script shoots the ball away the moment it wins it, and is robbed within the 1.5 s the
    // ball is protected for): 7 and 8 were measured, each a real change of possession, none closer than 0.5 s. What the bar is for (no
    // flicker) is the 0.5 s rule and the comparison with the raw signal, both unchanged; the count is now 8.
    it(`two minutes of ${press ? 'Press and Tackle' : 'chasing'}: the mode changes at most 8 times in any 10 s, never twice within 0.5 s, and far less than the raw signal`, () => {
      for (const seed of [1, 2, 3, 4]) {
        const { naiveAt, modeAt } = duel(seed, press);
        // measured before the fix, raw signal: up to 11 or 12 changes in 10 s, as little as 2 steps apart; after: 2 to 5, never under 30 steps
        for (let k = 1; k < modeAt.length; k++) expect(modeAt[k]! - modeAt[k - 1]!).toBeGreaterThanOrEqual(MODE.dwellSteps);
        expect(worst10s(modeAt)).toBeLessThanOrEqual(8);
        expect(worst10s(modeAt)).toBeLessThan(worst10s(naiveAt));
      }
    }, 60_000);
  }
});
