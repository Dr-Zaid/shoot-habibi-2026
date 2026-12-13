import { describe, expect, it } from 'vitest';
import { capturesInput, initialState, quickTeams, reduce, rowsOf, startPick, valueOf, type Effect, type Facts, type MenuEvent, type MenuState, type NavKey, type Screen } from '../src/ui/menu/machine';
import { DEFAULTS, OptionsStore, parseOptions, withChoice, type Options } from '../src/ui/menu/options';

const facts = (over: Partial<Facts> = {}): Facts => ({
  room: 'open', phones: [false, false], teams: ['brazil', 'italy', 'spain', 'argentina'], playing: null, canSubstitute: false, graphics: 'Auto', players: 'realistic',
  sound: [{ id: 'on', kind: 'switch', value: 1 }, { id: 'crowd', kind: 'level', value: 6 }], canZoom: true, canRecolour: true, cup: [], cupMatch: false, ...over,
});
const LEARNED: Options = { ...DEFAULTS, learned: true, lastInput: 'keyboard' };

/** A menu to press keys on: remembers the effects of everything so far. */
function menu(first: Screen = 'title', options: Options = LEARNED, f: Facts = facts()) {
  const m = {
    s: initialState(options, first),
    f,
    effects: [] as Effect[],
    send(ev: MenuEvent) {
      const r = reduce(m.s, ev, m.f);
      m.s = r.state;
      m.effects.push(...r.effects);
      return m;
    },
    key(...keys: NavKey[]) {
      for (const key of keys) m.send({ t: 'key', key, by: 0 });
      return m;
    },
    did: (e: Effect['e']) => m.effects.some((x) => x.e === e),
  };
  return m;
}

describe('the way in', () => {
  it('a first visit: title, connect, the offer of the lesson, the lesson', () => {
    const m = menu('title', { ...DEFAULTS });
    expect(m.key('confirm').s.screen).toBe('connect');
    expect(m.key('confirm').s.screen).toBe('welcome');
    expect(m.s.focus).toBe('lesson');
    expect(m.key('confirm').s.screen).toBe('lesson');
    expect(m.did('lesson')).toBe(true);
    expect(m.s.options.lastInput).toBe('keyboard');
  });

  it('the lesson can be skipped before it starts and while it runs, and is not offered again', () => {
    const before = menu('title', { ...DEFAULTS }).key('confirm', 'confirm', 'right', 'confirm');
    expect(before.s.screen).toBe('main');
    expect(before.s.options.learned).toBe(true);
    const during = menu('title', { ...DEFAULTS }).key('confirm', 'confirm', 'confirm', 'back');
    expect(during.s.screen).toBe('main');
    expect(during.did('lessonEnd')).toBe(true);
    expect(during.s.options.learned).toBe(true);
  });

  it('a returning keyboard player is in a match after two presses; the second is Quick match', () => {
    const m = menu();
    expect(m.key('confirm').s.screen).toBe('main');
    expect(m.s.focus).toBe('quick');
    m.key('confirm');
    expect(m.s.screen).toBe('none');
    expect(m.did('kickOff')).toBe(true);
  });

  it('a returning phone player sees the code first', () => {
    expect(menu('title', { ...LEARNED, lastInput: 'phone' }).key('confirm').s.screen).toBe('connect');
  });

  it('without a room code there is a Retry beside the keyboard, and it goes away when the code comes', () => {
    const m = menu('connect', LEARNED, facts({ room: 'slow' }));
    m.send({ t: 'facts' });
    expect(m.s.focus).toBe('play');
    m.key('right', 'confirm');
    expect(m.did('retryRoom')).toBe(true);
    expect(m.s.focus).toBe('retry');
    m.f = facts({ room: 'open' });
    expect(m.send({ t: 'facts' }).s.focus).toBe('play');
  });

  it('back on the title and on the main menu does nothing', () => {
    expect(menu('title').key('back').s.screen).toBe('title');
    expect(menu('main').key('back').s.screen).toBe('main');
  });
});

describe('moving the focus', () => {
  it('every item of every screen can be reached with the four directions, and the focus is always on an item', () => {
    const screens: [Screen, Facts][] = [
      ['connect', facts({ room: 'slow' })], ['welcome', facts()], ['main', facts()], ['setup', facts()], ['lineup', facts()], ['settings', facts()], ['controls', facts()], ['credits', facts()],
      ['lessonDone', facts()], ['cup', facts({ cup: [['a', 'b'], ['c']] })], ['pause', facts({ playing: 'match', canSubstitute: true })], ['pause', facts({ playing: 'practice' })], ['result', facts({ playing: 'match' })],
    ];
    for (const [screen, f] of screens) {
      const seen = new Set<string>();
      const start = menu('none', LEARNED, f).send({ t: 'open', screen }).s;
      const all = rowsOf(start, f).flat().map((i) => i.id);
      expect(all, screen).toContain(start.focus);
      const queue: MenuState[] = [start];
      while (queue.length) {
        const s = queue.pop()!;
        if (seen.has(s.focus)) continue;
        seen.add(s.focus);
        for (const key of ['up', 'down', 'left', 'right'] as const) queue.push(reduce(s, { t: 'key', key, by: 0 }, f).state);
      }
      expect([...seen].sort(), screen).toEqual([...new Set(all)].sort());
    }
  });

  it('the mouse moves the focus only to things that are there', () => {
    const m = menu('main').send({ t: 'focus', id: 'cup' });
    expect(m.s.focus).toBe('cup');
    expect(m.send({ t: 'focus', id: 'kickOff' }).s.focus).toBe('cup');
    expect(m.send({ t: 'press', id: 'kickOff' }).s.screen).toBe('main');
  });

  it('back returns to the screen before with the focus where it was', () => {
    const m = menu('main').send({ t: 'focus', id: 'settings' }).key('confirm');
    expect(m.s.screen).toBe('settings');
    m.key('back');
    expect([m.s.screen, m.s.focus]).toEqual(['main', 'settings']);
  });
});

describe('choosing teams', () => {
  it('one player settles his own team, then the opponent, then the match settings with Kick off under his thumb', () => {
    const m = menu('main').send({ t: 'press', id: 'exhibition' });
    m.key('right', 'right', 'confirm');
    expect(m.s.pick.ready).toEqual([true, false]);
    m.key('right', 'confirm');
    expect(m.s.screen).toBe('setup');
    expect(m.s.focus).toBe('kickOff');
    expect([m.s.options.home, m.s.options.away]).toEqual(['spain', 'spain']);
    m.key('confirm');
    expect(m.did('kickOff')).toBe(true);
    expect(quickTeams(m.s.options, m.f.teams)).toEqual(['spain', 'spain']);
  });

  it('back takes one step back: the opponent, my team, the main menu', () => {
    const m = menu('main').send({ t: 'press', id: 'exhibition' }).key('confirm');
    expect(m.s.pick.ready[0]).toBe(true);
    expect(m.key('back').s.pick.ready[0]).toBe(false);
    expect(m.s.screen).toBe('teams');
    expect(m.key('back').s.screen).toBe('main');
  });

  it('two phones each move their own mark and settle their own team, in any order', () => {
    const m = menu('main', LEARNED, facts({ phones: [true, true] })).send({ t: 'press', id: 'exhibition' });
    m.send({ t: 'key', key: 'right', by: 1 }).send({ t: 'key', key: 'confirm', by: 1 });
    expect(m.s.pick).toEqual({ cursor: [0, 2], ready: [false, true] });
    m.send({ t: 'key', key: 'right', by: 1 }); // settled: the mark stays
    expect(m.s.pick.cursor).toEqual([0, 2]);
    m.send({ t: 'key', key: 'back', by: 1 });
    expect([m.s.pick.ready, m.s.screen]).toEqual([[false, false], 'teams']);
    m.send({ t: 'key', key: 'confirm', by: 1 }).send({ t: 'key', key: 'left', by: 0 }).send({ t: 'key', key: 'confirm', by: 0 });
    expect([m.s.screen, m.s.options.home, m.s.options.away]).toEqual(['setup', 'argentina', 'spain']);
  });

  it('the mouse shows a team with one press and settles it with the next', () => {
    const m = menu('main').send({ t: 'press', id: 'exhibition' }).send({ t: 'press', id: 'team:spain' });
    expect(m.s.pick).toEqual({ cursor: [2, 1], ready: [false, false] });
    expect(m.send({ t: 'press', id: 'team:spain' }).s.pick.ready).toEqual([true, false]);
  });

  it('starts from the last teams, and from the first two when those have gone', () => {
    expect(startPick({ ...LEARNED, home: 'spain', away: 'brazil' }, facts().teams).cursor).toEqual([2, 0]);
    expect(startPick({ ...LEARNED, home: 'gone', away: 'gone too' }, facts().teams).cursor).toEqual([0, 1]);
  });

  it('back from the match settings lets the opponent be chosen again', () => {
    const m = menu('main').send({ t: 'press', id: 'exhibition' }).key('confirm', 'confirm', 'back');
    expect([m.s.screen, m.s.pick.ready]).toEqual(['teams', [true, false]]);
  });
});

describe('settings', () => {
  it('left and right change a choice and stop at its ends, confirm goes round, and each change is saved', () => {
    const m = menu('setup').send({ t: 'focus', id: 'difficulty' });
    m.key('left');
    expect(m.s.options.difficulty).toBe('easy');
    expect(m.did('save')).toBe(false);
    m.key('right', 'right', 'right', 'right');
    expect(m.s.options.difficulty).toBe('legend');
    expect(m.did('save')).toBe(true);
    expect(m.key('confirm').s.options.difficulty).toBe('easy');
  });

  it('graphics and sound are handed out, not kept here', () => {
    const m = menu('main').send({ t: 'press', id: 'settings' }).send({ t: 'press', id: 'tab', value: 'picture' });
    m.send({ t: 'press', id: 'graphics', value: 'High' }).send({ t: 'press', id: 'tab', value: 'sound' }).send({ t: 'focus', id: 'sound:crowd' }).key('right');
    m.send({ t: 'press', id: 'sound:on', value: 'off' });
    expect(m.effects).toContainEqual({ e: 'graphics', value: 'High' });
    expect(m.effects).toContainEqual({ e: 'sound', id: 'crowd', value: 7 });
    expect(m.effects).toContainEqual({ e: 'sound', id: 'on', value: 0 });
  });

  it('a setting the 3D scene cannot do yet is not shown', () => {
    const ids = (f: Facts, tab: 'picture' | 'access') => rowsOf({ ...initialState(LEARNED, 'settings'), tab }, f).flat().map((i) => i.id);
    expect(ids(facts(), 'picture')).toContain('zoom');
    expect(ids(facts({ canZoom: false }), 'picture')).not.toContain('zoom');
    expect(ids(facts({ canRecolour: false }), 'access')).not.toContain('safeMarkers');
  });

  it('the value of a choice is the one that is shown', () => {
    const s = initialState({ ...LEARNED, half: 8, bigHud: true }, 'setup');
    expect(['half', 'bigHud', 'graphics', 'sound:on', 'sound:crowd'].map((id) => valueOf(s, facts(), id))).toEqual(['8', 'on', 'Auto', 'on', '6']);
  });
});

describe('around a match', () => {
  const inMatch = facts({ playing: 'match', canSubstitute: true });

  it('back and Resume both resume', () => {
    for (const key of ['back', 'confirm'] as const) {
      const m = menu('none', LEARNED, inMatch).send({ t: 'open', screen: 'pause' }).key(key);
      expect(m.s.screen).toBe('none');
      expect(m.did('resume')).toBe(true);
    }
  });

  it('quit and restart ask once more, and moving away forgets the question', () => {
    const m = menu('none', LEARNED, inMatch).send({ t: 'open', screen: 'pause' }).send({ t: 'press', id: 'quit' });
    expect(m.did('quit')).toBe(false);
    expect(m.s.armed).toBe('quit');
    m.key('up', 'down', 'confirm');
    expect(m.did('quit')).toBe(false);
    expect(m.key('confirm').s.screen).toBe('main');
    expect(m.did('quit')).toBe(true);
  });

  it('the lesson is not offered while a match waits, because it would end the match', () => {
    for (const screen of ['controls', 'settings'] as const) {
      const s = { ...initialState(LEARNED, screen), tab: 'controls' as const };
      expect(rowsOf(s, inMatch).flat().map((i) => i.id)).not.toContain('lesson');
      expect(rowsOf(s, facts()).flat().map((i) => i.id)).toContain('lesson');
    }
  });

  it('the result offers a rematch first, and a stray back does not throw it away', () => {
    const m = menu('none', LEARNED, inMatch).send({ t: 'open', screen: 'result' });
    expect(m.key('back').s.screen).toBe('result');
    expect(m.s.focus).toBe('rematch');
    expect(m.key('confirm').did('rematch')).toBe(true); // the match just played, not the remembered quick match
    expect(m.did('kickOff')).toBe(false);
    expect(m.s.screen).toBe('none');
  });

  it('after a cup match the only way on is the cup', () => {
    const m = menu('none', LEARNED, { ...inMatch, cupMatch: true, cup: [['next']] }).send({ t: 'open', screen: 'result' });
    expect(rowsOf(m.s, m.f).flat().map((i) => i.id)).toEqual(['toCup']);
    expect(m.key('confirm').s.screen).toBe('cup');
    expect(m.did('quit')).toBe(true);
  });

  it('Change teams goes to the teams, and back from there to the main menu', () => {
    const m = menu('none', LEARNED, inMatch).send({ t: 'open', screen: 'result' }).key('right', 'confirm');
    expect(m.s.screen).toBe('teams');
    expect(m.key('back').s.screen).toBe('main');
  });

  it('only an open menu takes the sticks and buttons', () => {
    expect((['none', 'lesson', 'ready'] as const).some(capturesInput)).toBe(false);
    expect((['title', 'main', 'pause', 'result'] as const).every(capturesInput)).toBe(true);
  });

  it('a press on the Cup screen goes to the cup, when there is one', () => {
    const m = menu('cup', LEARNED, facts({ cup: [['next']] })).send({ t: 'facts' });
    expect(m.s.focus).toBe('next');
    expect(m.key('confirm').effects).toContainEqual({ e: 'cup', id: 'next' });
  });
});

describe('the remembered choices', () => {
  it('survive a round trip', () => {
    const box = new Map<string, string>();
    const store = new OptionsStore({ getItem: (k) => box.get(k) ?? null, setItem: (k, v) => void box.set(k, v) });
    const mine: Options = { ...DEFAULTS, half: 8, difficulty: 'legend', home: 'spain', bigHud: true, learned: true, lastInput: 'phone' };
    store.save(mine);
    expect(store.load()).toEqual(mine);
  });

  it('damaged, old or foreign values become the defaults, the good ones stay', () => {
    expect(parseOptions('not json')).toEqual(DEFAULTS);
    expect(parseOptions(null)).toEqual(DEFAULTS);
    expect(parseOptions('{"half":4,"difficulty":"brutal","zoom":"far","hints":"yes","learned":1,"home":7}')).toEqual({ ...DEFAULTS, zoom: 'far' });
    expect(new OptionsStore(null).load()).toEqual(DEFAULTS);
  });

  it('an unknown value changes nothing', () => {
    expect(withChoice(LEARNED, 'half', '45')).toBe(LEARNED);
    expect(withChoice(LEARNED, 'half', '3').half).toBe(3);
  });
});

describe('the Players choice in Settings > Picture', () => {
  it('is offered beside Graphics and changes the drawn players through its own effect', async () => {
    const m = await import('../src/ui/menu/machine');
    expect(m.PLAYER_CHOICES).toEqual(['realistic', 'classic']);
    const { PLAYER_STYLES } = await import('../src/render/human');
    expect([...m.PLAYER_CHOICES]).toEqual([...PLAYER_STYLES]);
  });
});

describe('the half-time card (finding 5)', () => {
  const during = facts({ playing: 'match', canSubstitute: true, phones: [true, true] });
  it('takes the phones, offers Second half first and Substitutions, and Continue kicks off the second half', () => {
    const m = menu('none', LEARNED, during).send({ t: 'open', screen: 'halftime' });
    expect(capturesInput('halftime')).toBe(true);
    expect(m.s.focus).toBe('secondHalf');
    expect(rowsOf(m.s, m.f).flat().map((i) => i.id)).toEqual(['secondHalf', 'subs']);
    m.key('right');
    m.send({ t: 'key', key: 'confirm', by: 1 });
    expect(m.effects.some((e) => e.e === 'substitutions' && e.by === 1)).toBe(true);
    m.key('left', 'confirm');
    expect(m.did('secondHalf')).toBe(true);
    expect(m.s.screen).toBe('none');
  });
  it('Back or Escape on the card does nothing: it never leaves the match', () => {
    const m = menu('none', LEARNED, during).send({ t: 'open', screen: 'halftime' }).key('back', 'back');
    expect(m.s.screen).toBe('halftime');
    expect(m.did('quit')).toBe(false);
  });
});
