import { describe, expect, it } from 'vitest';
import { BTN, isHostMessage } from '../src/net/protocol';
import type { HostMessage, PadMessage } from '../src/net/protocol';
import { Room } from '../src/net/room';
import type { ControllerLink, HostTransport } from '../src/net/transport';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { SIM } from '../src/sim/config';
import { Match } from '../src/sim/match';
import { NO_INPUT, type SimInput } from '../src/sim/world';
import { Lesson } from '../src/ui/menu/lesson';
import { Pairing, RETRY_AFTER_MS, SLOW_AFTER_MS } from '../src/ui/menu/pairing';
import { MatchStats } from '../src/ui/menu/stats';
import { allTeams, awayKitFor, characterLine, contrast, inkOn, marksFor, teamBars, wearing } from '../src/ui/menu/teams';
import { playBalanced } from '../tools/balance-lib';

describe('getting a room code', () => {
  /** A pairing service worked by hand, and a clock. */
  function rig() {
    const timers: { at: number; fn: () => void }[] = [];
    let now = 0;
    const tries: { ok: (code: string) => void; fail: () => void; closed: boolean }[] = [];
    const opened: string[] = [];
    const p = new Pairing({
      transport: () => {
        const t = { ok: (_: string) => {}, fail: () => {}, closed: false };
        tries.push(t);
        return { onLink: () => {}, onError: () => {}, open: () => new Promise<string>((res, rej) => { t.ok = res; t.fail = () => rej(new Error('no')); }), close: () => { t.closed = true; } } satisfies HostTransport;
      },
      opened: (c) => opened.push(c),
      changed: () => {},
      after: (ms, fn) => void timers.push({ at: now + ms, fn }),
    });
    const wait = async (ms: number) => {
      now += ms;
      for (const t of timers.splice(0).filter((x) => x.at <= now || (timers.push(x), false))) t.fn();
      await Promise.resolve();
      await Promise.resolve();
    };
    return { p, tries, opened, wait };
  }

  it('says so in plain words after a few seconds without a code, and takes the code whenever it comes', async () => {
    const { p, tries, opened, wait } = rig();
    p.start();
    expect(p.status).toBe('searching');
    await wait(SLOW_AFTER_MS);
    expect(p.status).toBe('slow');
    tries[0]!.ok('HBNK');
    await wait(0);
    expect([p.status, p.code, opened]).toEqual(['open', 'HBNK', ['HBNK']]);
  });

  it('keeps trying by itself after a failure', async () => {
    const { p, tries, wait } = rig();
    p.start();
    tries[0]!.fail();
    await wait(0);
    expect(p.status).toBe('slow');
    expect(tries.length).toBe(1);
    await wait(RETRY_AFTER_MS);
    expect(tries.length).toBe(2);
    expect(tries[0]!.closed).toBe(true);
  });

  it('Retry starts a new attempt at once; the first to answer wins and the other room is closed', async () => {
    const { p, tries, opened, wait } = rig();
    p.start();
    await wait(SLOW_AFTER_MS);
    p.retry();
    expect([p.status, tries.length]).toEqual(['searching', 2]);
    tries[1]!.ok('NEWW');
    await wait(0);
    tries[0]!.ok('OLDD');
    await wait(0);
    expect([p.code, opened]).toEqual(['NEWW', ['NEWW']]);
    expect([tries[0]!.closed, tries[1]!.closed]).toEqual([true, false]);
    p.retry();
    expect(tries.length).toBe(2);
  });
});

describe('the phone in a menu', () => {
  const link = () => {
    const sent: HostMessage[] = [];
    const l = { id: 'x', open: true, channelKind: 'none', onMessage: () => {}, onState: () => {}, onClose: () => {}, sendControl: (m) => void sent.push(m), candidateType: () => Promise.resolve('unknown'), close: () => {} } as ControllerLink;
    return { l, sent, menus: () => sent.filter((m) => m.t === 'menu') };
  };
  const room = () => new Room({ onJoin: () => {}, onDrop: () => {}, onFeint: () => {}, onPause: () => {}, onCalibrated: () => {} }, () => 0);

  it('is told when the menus open and close, once each, and a phone that joins a menu is told right after its welcome', () => {
    const r = room();
    const a = link();
    r.handleLink(a.l);
    a.l.onMessage({ t: 'hello', token: 'a' } as PadMessage);
    expect(a.menus()).toEqual([]);
    r.setMenu(true);
    r.setMenu(true);
    const b = link();
    r.handleLink(b.l);
    b.l.onMessage({ t: 'hello', token: 'b' } as PadMessage);
    r.setMenu(false);
    expect(a.menus()).toEqual([{ t: 'menu', on: true }, { t: 'menu', on: false }]);
    expect(b.sent.map((m) => m.t).slice(0, 2)).toEqual(['welcome', 'menu']);
  });

  it('the message is valid, and a damaged one is not', () => {
    expect(isHostMessage({ t: 'menu', on: true })).toBe(true);
    expect(isHostMessage({ t: 'menu' })).toBe(false);
    // a phone from before this message drops every `t` it does not know (the default of the same check)
    expect(isHostMessage({ t: 'something newer', on: true })).toBe(false);
    expect(BTN.pass).toBe(1); // OK in a menu is the Pass bit: nothing new is sent by the phone
  });
});

describe('the teams in the menus', () => {
  it('uses TEAMS when the team files have it, else the two test teams', () => {
    expect(allTeams({ TEAMS: [AWAY_TEST, HOME_TEST, AWAY_TEST], HOME_TEST, AWAY_TEST }).length).toBe(3);
    expect(allTeams({ HOME_TEST, AWAY_TEST }).map((t) => t.id)).toEqual([HOME_TEST.id, AWAY_TEST.id]);
    expect(allTeams().length).toBeGreaterThanOrEqual(2);
  });

  it('the three bars follow the ratings of the line they are for', () => {
    const better = { ...HOME_TEST, players: HOME_TEST.players.map((p) => (p.position === 'ST' ? { ...p, ratings: { ...p.ratings, shooting: 99, shotPower: 99, pace: 99, dribbling: 99 } } : p)) };
    const [a, b] = [teamBars(HOME_TEST), teamBars(better)];
    expect(b.attack).toBeGreaterThan(a.attack);
    expect([b.midfield, b.defence]).toEqual([a.midfield, a.defence]);
    for (const n of Object.values(a)) expect(marksFor(n)).toBeGreaterThan(0);
    expect(marksFor(99)).toBe(10);
  });

  it('shows the file\'s own line when there is one', () => {
    expect(characterLine({ ...HOME_TEST, character: 'Never passes.' })).toBe('Never passes.');
    expect(characterLine(HOME_TEST).length).toBeGreaterThan(5);
  });

  it('the other side changes shirt only when the two could be mistaken for each other', () => {
    expect(awayKitFor(HOME_TEST, 'home', AWAY_TEST)).toBe('home');
    expect(awayKitFor(HOME_TEST, 'home', HOME_TEST)).toBe('away');
    const w = wearing(HOME_TEST, 'away');
    expect(w.kits.home).toEqual(HOME_TEST.kits.away);
    expect(wearing(HOME_TEST, 'home')).toBe(HOME_TEST);
  });

  it('text on a team colour can be read (4.5 to 1) on any kit', () => {
    for (const c of ['#3b82f6', '#ef4444', '#ffd400', '#0b3d91', '#ffffff', '#101010', '#7a1fa2', '#1fa36b', '#75aadb']) expect(contrast(c, inkOn(c))).toBeGreaterThan(4.4);
  });
});

describe('the numbers of a match', () => {
  it('agree with the balance tool on shots, passes and cards, with the score, and with themselves', () => {
    for (const seed of [11]) {
      const m = new Match(HOME_TEST, AWAY_TEST, { seed, halfMinutes: 3, difficulty: 'normal', addedTime: true, computerSubs: true });
      const st = new MatchStats(m);
      while (!m.finished) {
        m.step();
        st.step();
      }
      const n = st.numbers();
      const r = playBalanced(seed, { halfMinutes: 3, difficulty: 'normal', addedTime: true, computerSubs: true });
      const sum = (k: 'shots' | 'passes' | 'passesDone' | 'yellows' | 'reds' | 'onTarget') => n.sides[0][k] + n.sides[1][k];
      // a pass or a cross that went in is a shot here
      expect(sum('shots')).toBeGreaterThanOrEqual(r.shots);
      expect(sum('shots')).toBeLessThanOrEqual(r.shots + r.goals);
      expect([sum('passes'), sum('passesDone')]).toEqual([r.passes, r.passesDone]);
      expect([sum('yellows'), sum('reds')]).toEqual([r.yellows, r.reds + r.secondYellows]);
      expect(sum('onTarget')).toBeLessThanOrEqual(sum('shots'));
      expect(n.sides[0].possession + n.sides[1].possession).toBe(100);
      expect([0, 1].map((t) => n.goals.filter((g) => g.team === t).length)).toEqual([...m.score]);
      for (const g of n.goals) expect(g.name !== '' && g.minute >= 1 && g.minute <= 100).toBe(true);
      expect(n.best?.name).toBeTruthy();
    }
  }, 60_000);
});

describe('the lesson', () => {
  const D: SimInput = { ...NO_INPUT, x: 1 };
  /** Somebody who does what the card says, a little slowly. Returns the seconds it took. */
  function play(hand: (l: Lesson, second: number) => SimInput, limit = 90): { l: Lesson; seconds: number } {
    const l = new Lesson();
    let n = 0;
    let at = 0;
    let key = '';
    while (!l.finished && n * SIM.dt < limit) {
      const k = `${l.index}${l.good}`;
      if (k !== key) {
        key = k;
        at = n;
      }
      const you = l.good ? { ...NO_INPUT } : hand(l, (n - at) * SIM.dt);
      l.world.step(l.inputs(you));
      l.after(you);
      n++;
    }
    return { l, seconds: n * SIM.dt };
  }
  /** Reads the card for a second and a half, then does it. */
  const follows = (l: Lesson, s: number): SimInput => {
    if (s < 1.5) return { ...NO_INPUT };
    const t = s - 1.5;
    switch (l.step) {
      case 'run':
        return { ...D, sprint: 1 };
      case 'pass':
        return { ...D, pass: t > 0.3 && t < 0.5 };
      case 'shoot':
        return { ...D, shoot: t > 0.3 && t < 0.8 };
      case 'tackle':
        return { ...D, shoot: t % 0.6 > 0.3 };
    }
  };

  it('is done in under half a minute by somebody who does what the card says', () => {
    const { l, seconds } = play(follows);
    expect(l.finished).toBe(true);
    expect(seconds).toBeLessThan(30);
  });

  it('asks for a sprint when the ball was reached without one', () => {
    const { l } = play((x, s) => (x.step === 'run' ? { ...D } : follows(x, s)), 5);
    expect(l.step).toBe('run');
    expect(l.needSprint).toBe(true);
  });

  it('nothing happens by itself, and a wrong kick is set up again instead of getting stuck', () => {
    const idle = play(() => ({ ...NO_INPUT }), 40).l;
    expect([idle.index, idle.finished]).toEqual([0, false]);
    // a pass straight up the pitch finds nobody; afterwards the step can still be done
    let tried = false;
    const { l } = play((x, s) => {
      if (x.step !== 'pass') return follows(x, s);
      if (!tried) {
        tried = s > 2.4;
        return { ...NO_INPUT, y: 1, pass: s > 1.8 && s < 2.2 };
      }
      return s < 7 ? { ...NO_INPUT } : { ...D, pass: s % 2 > 0.4 && s % 2 < 0.6 };
    });
    expect(l.finished).toBe(true);
  });
});
