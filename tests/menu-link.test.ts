import { describe, expect, it } from 'vitest';
import { initialState, reduce, rowsOf, type Facts, type MenuEvent, type MenuState, type Screen } from '../src/ui/menu/machine';
import { DEFAULTS, type Options } from '../src/ui/menu/options';
import { lk } from '../src/ui/menu/link-texts';

const facts = (over: Partial<Facts> = {}): Facts => ({
  room: 'open', phones: [false, false], teams: ['brazil', 'italy'], playing: null, canSubstitute: false, graphics: 'Auto', players: 'realistic',
  sound: [], canZoom: false, canRecolour: false, cup: [], cupMatch: false, ...over,
});
const LEARNED: Options = { ...DEFAULTS, learned: true, lastInput: 'keyboard' };
const open = (screen: Screen, f: Facts): { s: MenuState; effects: string[]; send: (e: MenuEvent) => void } => {
  const m = { s: initialState(LEARNED, 'none'), effects: [] as string[], send: (e: MenuEvent) => void 0 };
  m.send = (e) => {
    const r = reduce(m.s, e, f);
    m.s = r.state;
    m.effects.push(...r.effects.map((x) => x.e));
  };
  m.send({ t: 'open', screen });
  return m;
};
const ids = (s: MenuState, f: Facts): string[] => rowsOf(s, f).flat().map((i) => i.id);

describe('the full screen button', () => {
  it('is on the main menu and the pause menu when the browser can do it, and nowhere when it cannot', () => {
    const can = facts({ fullscreen: 'off' });
    expect(ids(open('main', can).s, can)).toContain('fullscreen');
    expect(ids(open('pause', facts({ ...can, playing: 'match' })).s, facts({ ...can, playing: 'match' }))).toContain('fullscreen');
    expect(ids(open('pause', facts({ ...can, playing: 'practice' })).s, facts({ ...can, playing: 'practice' }))).toContain('fullscreen');
    const cannot = facts();
    expect(ids(open('main', cannot).s, cannot)).not.toContain('fullscreen');
    expect(ids(open('pause', facts({ playing: 'match' })).s, facts({ playing: 'match' }))).not.toContain('fullscreen');
  });

  it('pressing it asks the page for full screen and leaves the menu where it is', () => {
    const f = facts({ fullscreen: 'off' });
    const m = open('main', f);
    m.send({ t: 'press', id: 'fullscreen' });
    expect(m.effects).toContain('fullscreen');
    expect(m.s.screen).toBe('main');
    // by keyboard too: focus it with the arrows and press Enter
    const k = open('main', f);
    for (let i = 0; i < 30 && k.s.focus !== 'fullscreen'; i++) k.send({ t: 'key', key: i < 1 ? 'down' : 'right', by: 0 });
    expect(k.s.focus).toBe('fullscreen');
    k.send({ t: 'key', key: 'confirm', by: 0 });
    expect(k.effects.filter((e) => e === 'fullscreen').length).toBe(1);
  });

  it('says what it will do: Full screen, then Exit full screen', () => {
    expect(lk.fullscreen).toBe('Full screen');
    expect(lk.exitFullscreen).toBe('Exit full screen');
  });
});

describe('Help has a page for game controllers', () => {
  it('Controls leads to it and Back comes back to Controls', () => {
    const f = facts();
    const m = open('controls', f);
    expect(ids(m.s, f)).toContain('gamepad');
    m.send({ t: 'press', id: 'gamepad' });
    expect(m.s.screen).toBe('gamepad');
    expect(ids(m.s, f)).toEqual(['back']);
    m.send({ t: 'key', key: 'back', by: 0 });
    expect(m.s.screen).toBe('controls');
  });

  it('a controller can reach every button of Controls with the d-pad (the four directions)', () => {
    const f = facts({ playing: null });
    const m = open('controls', f);
    const seen = new Set<string>([m.s.focus]);
    for (let i = 0; i < 6; i++) {
      m.send({ t: 'key', key: 'right', by: 0 });
      seen.add(m.s.focus);
    }
    expect([...seen].sort()).toEqual(['back', 'gamepad', 'lesson']);
  });
});
