/**
 * Round 7, builder D: Arabic. Every English text has an Arabic one of the same shape, the Arabic is Arabic (letters, no long dash), what is
 * sent to a phone fits the link, the first visit follows the browser, the arrows turn round in a mirrored row, and the menu makes its three sounds.
 */
import { describe, expect, it } from 'vitest';
import { TEAMS } from '../src/data/teams';
import { PadFeed } from '../src/host/padfeed';
import { LABELS } from '../src/input/labels';
import { NOTE_MAX, isHostMessage } from '../src/net/protocol';
import type { HostMessage, HudMessage } from '../src/net/protocol';
import { ar as padAr, en as padEn, WORDS as PAD_WORDS } from '../src/pad/words';
import { detectLang, getLang, isRtl } from '../src/ui/lang';
import { coachHtml, momentNote } from '../src/ui/menu/coach';
import { cupAr } from '../src/ui/menu/cup-texts-ar';
import { CUP_TEXTS, cupEn } from '../src/ui/menu/cup-texts';
import { initialState, reduce, type Effect, type Facts, type MenuEvent, type NavKey, type Screen } from '../src/ui/menu/machine';
import { DEFAULTS, OptionsStore, parseOptions, type Options } from '../src/ui/menu/options';
import { characterLine } from '../src/ui/menu/teams';
import { TEXTS, en, t, useLang } from '../src/ui/menu/texts';
import { LINK_TEXTS, lk } from '../src/ui/menu/link-texts';
import { ar } from '../src/ui/menu/texts-ar';
import { keyRatings, limitsText } from '../src/host/pause';

const ARABIC = /[؀-ۿ]/;
// the long dashes: em dash, en dash and the horizontal bar
const LONG_DASH = /[—–―]/;

/** The shape of a texts object: its keys, the kind of each leaf, a function's number of arguments, a list's length. */
function shape(v: unknown, path = ''): string[] {
  if (typeof v === 'function') return [`${path}: function/${v.length}`];
  if (Array.isArray(v)) return [`${path}: list/${v.length}`, ...v.flatMap((x, i) => shape(x, `${path}[${i}]`))];
  if (v !== null && typeof v === 'object')
    return Object.keys(v)
      .sort()
      .flatMap((k) => shape((v as Record<string, unknown>)[k], path ? `${path}.${k}` : k));
  return [`${path}: ${typeof v}`];
}

/** Every text a texts object can say: its strings, and what each function says for a few sample arguments. */
function everyText(v: unknown, path = ''): { path: string; text: string }[] {
  if (typeof v === 'string') return [{ path, text: v }];
  if (typeof v === 'function') {
    const f = v as (...a: unknown[]) => unknown;
    const samples: unknown[][] = [[1, 'Name', 'Team'], [2, 'Name', 'Team'], [5, 'Name', 'Team'], [12, 'Name', 'Team']];
    return samples.map((a) => ({ path: `${path}(${a[0]})`, text: String(f(...a.slice(0, f.length))) }));
  }
  if (Array.isArray(v)) return v.flatMap((x, i) => everyText(x, `${path}[${i}]`));
  if (v !== null && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => everyText(x, path ? `${path}.${k}` : k));
  return [];
}

/** Texts that are meant to be Latin in the Arabic file: the name of the other language, a licence, an address. */
const LATIN_OK = new Set(['settings.langNames.en']);

describe('the language of the first visit', () => {
  it('follows the browser: the first of Arabic and English in its list decides, anything else is English', () => {
    expect(detectLang(['ar-IQ', 'en-US'])).toBe('ar');
    expect(detectLang(['ar'])).toBe('ar');
    expect(detectLang(['en-GB', 'ar'])).toBe('en');
    expect(detectLang(['fr-FR', 'ar-EG'])).toBe('ar');
    expect(detectLang(['fr-FR', 'de'])).toBe('en');
    expect(detectLang([])).toBe('en');
    expect(detectLang(undefined)).toBe('en');
  });

  it('a stored choice beats the browser, a damaged one does not count, and the choice is remembered', () => {
    expect(parseOptions(null, ['ar-IQ']).lang).toBe('ar');
    expect(parseOptions(null, ['en-US']).lang).toBe('en');
    expect(parseOptions(JSON.stringify({ lang: 'en' }), ['ar-IQ']).lang).toBe('en');
    expect(parseOptions(JSON.stringify({ lang: 'ar' }), ['en-US']).lang).toBe('ar');
    expect(parseOptions(JSON.stringify({ lang: 'klingon' }), ['ar-IQ']).lang).toBe('ar');
    expect(parseOptions(JSON.stringify({ half: 8 }), ['ar-IQ']).lang).toBe('ar'); // options saved before there was a language
    const kept: Record<string, string> = {};
    const store = new OptionsStore({ getItem: (k) => kept[k] ?? null, setItem: (k, v) => void (kept[k] = v) }, ['ar-IQ']);
    const first = store.load();
    expect(first.lang).toBe('ar');
    store.save({ ...first, lang: 'en' });
    expect(new OptionsStore({ getItem: (k) => kept[k] ?? null, setItem: () => {} }, ['ar-IQ']).load().lang).toBe('en');
    expect(DEFAULTS.lang).toBe('en'); // no browser, no storage: English
  });

  it('Arabic is read right to left, English is not', () => {
    expect(isRtl('ar')).toBe(true);
    expect(isRtl('en')).toBe(false);
  });
});

describe('the words of the computer', () => {
  it('every English text has an Arabic one of the same shape (keys, functions and their arguments, lists and their lengths)', () => {
    const a = shape(ar).filter((x) => !x.startsWith('teamLines.'));
    const e = shape(en).filter((x) => !x.startsWith('teamLines.'));
    expect(a).toEqual(e);
    expect(shape(cupAr)).toEqual(shape(cupEn));
    // Round 7 merge: full screen and game controllers (builder C)
    expect(shape(LINK_TEXTS.ar)).toEqual(shape(LINK_TEXTS.en));
  });

  it('the full screen and controller words follow the language, in Arabic letters with no long dash (button names and symbols aside)', () => {
    useLang('ar');
    expect(lk).toBe(LINK_TEXTS.ar);
    const latin = new Set(['gamepad.r2', 'gamepad.l2', 'gamepad.options', 'gamepad.cross', 'gamepad.square', 'gamepad.triangle', 'gamepad.circle']);
    for (const { path, text } of everyText(LINK_TEXTS.ar)) {
      expect(LONG_DASH.test(text), path).toBe(false);
      if (!latin.has(path)) expect(text, path).toMatch(ARABIC);
    }
    useLang('en');
    expect(lk).toBe(LINK_TEXTS.en);
  });

  it('every Arabic text has Arabic letters (but for the few meant to be Latin) and none has a long dash', () => {
    const bad: string[] = [];
    for (const [name, source] of [['texts', ar], ['cup', cupAr]] as const) {
      for (const { path, text } of everyText(source)) {
        if (LONG_DASH.test(text)) bad.push(`${name}.${path} has a long dash: ${text}`);
        if (!ARABIC.test(text) && !LATIN_OK.has(path) && text.trim() !== '') bad.push(`${name}.${path} has no Arabic letters: ${text}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('no English text has a long dash either, and the two languages do not share a text by mistake', () => {
    expect(everyText(en).filter(({ text }) => LONG_DASH.test(text))).toEqual([]);
    const same = everyText(ar)
      .filter(({ text }) => !ARABIC.test(text))
      .map((x) => x.path);
    expect(same.filter((p) => !LATIN_OK.has(p))).toEqual([]);
  });

  it('every team with a line of its own in its file has an Arabic one', () => {
    for (const team of TEAMS) {
      const own = (team as unknown as { character?: string }).character;
      if (typeof own === 'string' && own.trim() !== '') expect(ar.teamLines[team.id], team.id).toMatch(ARABIC);
    }
  });

  it('useLang switches the words, and back, and `t` is the one the screens read', () => {
    try {
      useLang('ar');
      expect(t.main.quick).toBe(ar.main.quick);
      expect(getLang()).toBe('ar');
      expect(CUP_TEXTS.ar.rounds[0]).toBe(cupAr.rounds[0]);
      expect(characterLine({ ...TEAMS[0]!, character: 'English line' } as Parameters<typeof characterLine>[0])).toBe(ar.teamLines[TEAMS[0]!.id]);
      expect(t.settings.language).toBe(en.settings.language); // the same in both: a player in the wrong language can find it
    } finally {
      useLang('en');
    }
    expect(t.main.quick).toBe(en.main.quick);
    expect(getLang()).toBe('en');
    expect(TEXTS.en).toBe(en);
  });

  it('the plurals are right: one, two, three to ten, eleven and more', () => {
    expect(ar.result.goals(1)).toBe('هدف');
    expect(ar.result.goals(2)).toBe('هدفان');
    expect(ar.result.goals(3)).toBe('3 أهداف');
    expect(ar.result.goals(10)).toBe('10 أهداف');
    expect(ar.result.goals(11)).toBe('11 هدفاً');
    expect(ar.result.tackles(4)).toBe('4 تدخلات ناجحة');
  });

  it('the English limits text and rating names are what the substitution tests expect (English is untouched)', () => {
    expect(limitsText({ changesMade: 0, windowsUsed: 0, queued: 1 } as Parameters<typeof limitsText>[0])).toBe('Changes 0 of 5 · stoppages used 0 of 3 · 1 waiting for the next stoppage');
  });

  it('the substitution list in Arabic names the positions and ratings in Arabic', () => {
    try {
      useLang('ar');
      expect(keyRatings({ position: 'ST', ratings: { shooting: 80, shotPower: 70, pace: 60 } } as Parameters<typeof keyRatings>[0])).toBe('تسديد 80  ركلة 70  سرعة 60');
      for (const p of ['GK', 'LB', 'CB', 'RB', 'LM', 'CM', 'RM', 'ST']) expect(t.subs.positions[p], p).toMatch(ARABIC);
    } finally {
      useLang('en');
    }
  });
});

describe('what is sent to a phone fits the link, in both languages', () => {
  /** A hud message is dropped whole by a phone if one text is too long: `name` and `line` 40, `note` and a pause line 60. */
  const fits = (m: HostMessage): boolean => isHostMessage(JSON.parse(JSON.stringify(m)));

  for (const lang of ['en', 'ar'] as const) {
    it(`${lang}: the notes, the lines under a moment and the pause lines are accepted`, () => {
      try {
        useLang(lang);
        const notes = [t.phone.kick, t.phone.leftOut, t.phone.watch, ct().hud.watch.slice(0, NOTE_MAX)];
        for (const kind of ['taker', 'keeper', 'skip'] as const) for (const tilt of [true, false]) notes.push(momentNote({ kind, tilt }));
        for (const note of notes) {
          expect(note.length, note).toBeLessThanOrEqual(NOTE_MAX);
          expect(fits({ t: 'hud', note }), note).toBe(true);
        }
        expect(fits({ t: 'hud', line: t.hud.number(99) })).toBe(true);
        expect(t.hud.number(99).length).toBeLessThanOrEqual(40);
        const lines = [t.hud.backIn(3), t.hud.waitingFor(2), t.hud.inSettings(2), t.hud.pausedBy(2), t.hud.hiddenTab, t.hud.pausedHere];
        for (const line of lines) expect(fits({ t: 'pause', paused: true, line }), line).toBe(true);
        // the language itself goes in the hud message
        expect(fits({ t: 'hud', lang })).toBe(true);
      } finally {
        useLang('en');
      }
    });
  }

  it('the hud message takes a language and refuses any other', () => {
    expect(isHostMessage({ t: 'hud', lang: 'ar' })).toBe(true);
    expect(isHostMessage({ t: 'hud', lang: 'en' })).toBe(true);
    expect(isHostMessage({ t: 'hud', lang: 'fr' })).toBe(false);
    expect(isHostMessage({ t: 'hud', lang: 3 })).toBe(false);
  });

  it('the feed tells a phone the language when it joins and again only when it changes', () => {
    const sent: HudMessage[] = [];
    const feed = new PadFeed({ info: () => ({ connected: true, delayMs: 10, lostPercent: 0 }), sendHud: (_p, m) => void sent.push(m) });
    const facts = () => ({ menu: false });
    try {
      useLang('ar');
      feed.joined(0);
      feed.frame(1000, facts);
      expect(sent.at(-1)?.lang).toBe('ar');
      const n = sent.length;
      feed.frame(2000, facts);
      expect(sent.length).toBe(n); // nothing changed, nothing sent
      useLang('en');
      feed.frame(3000, facts);
      expect(sent.at(-1)?.lang).toBe('en');
    } finally {
      useLang('en');
    }
  });

  it('the reminder in the corner says its words in Arabic', () => {
    try {
      useLang('ar');
      expect(coachHtml(null, 'attack', true)).toContain(ar.controls.pass);
      expect(coachHtml(null, 'defence', false)).toContain(ar.controls.tackle);
    } finally {
      useLang('en');
    }
  });
});

/** The cup words in use (a function, so the test reads them after `useLang`). */
function ct() {
  return CUP_TEXTS[getLang()];
}

describe('the words of the phone page', () => {
  it('the Arabic page has every word the English one has, in the same shape', () => {
    expect(shape(padAr)).toEqual(shape(padEn));
    expect(PAD_WORDS.ar).toBe(padAr);
  });

  it('every Arabic word of the phone is Arabic and has no long dash', () => {
    const bad = everyText(padAr).filter(({ text }) => !ARABIC.test(text) || LONG_DASH.test(text));
    expect(bad).toEqual([]);
    expect(everyText(padEn).filter(({ text }) => LONG_DASH.test(text))).toEqual([]);
  });

  it('every word the button labels can give has a word in both languages, and so do the two words of a menu', () => {
    const keys = new Set<string>(['Slide', 'OK', 'Back']);
    for (const set of Object.values(LABELS)) for (const word of Object.values(set)) keys.add(word);
    for (const k of keys) {
      expect(padEn.buttons[k], k).toBeTruthy();
      expect(padAr.buttons[k], k).toMatch(ARABIC);
    }
  });
});

describe('the menus in Arabic', () => {
  const facts = (over: Partial<Facts> = {}): Facts => ({
    room: 'open', phones: [false, false], teams: ['brazil', 'italy', 'spain', 'argentina'], playing: null, canSubstitute: false, graphics: 'Auto', players: 'realistic',
    sound: [{ id: 'on', kind: 'switch', value: 1 }, { id: 'volume0', kind: 'level', value: 6 }], canZoom: true, canRecolour: true, cup: [], cupMatch: false, ...over,
  });
  const run = (options: Options, screen: Screen, keys: NavKey[], focus?: string) => {
    let s = initialState(options, screen);
    if (focus) s = { ...s, focus };
    else s = reduce(s, { t: 'facts' }, facts()).state; // the focus settles on the first item of the screen
    const effects: Effect[] = [];
    for (const key of keys) {
      const r = reduce(s, { t: 'key', key, by: 0 } satisfies MenuEvent, facts());
      s = r.state;
      effects.push(...r.effects);
    }
    return { s, effects };
  };
  const learned = (lang: 'en' | 'ar'): Options => ({ ...DEFAULTS, learned: true, lastInput: 'keyboard', lang });

  it('in a mirrored row the arrow that points right goes to the item on the right (the one before); in English it is the next', () => {
    // the main menu's top row is quick, exhibition, cup, practice; Arabic draws it from the right
    expect(run(learned('en'), 'main', ['right']).s.focus).toBe('exhibition');
    expect(run(learned('ar'), 'main', ['left']).s.focus).toBe('exhibition');
    expect(run(learned('ar'), 'main', ['right']).s.focus).toBe('quick');
    // a choice: Easy Normal Hard Legend from the right
    const at = (lang: 'en' | 'ar', key: NavKey) => run({ ...learned(lang), difficulty: 'normal' }, 'setup', [key], 'difficulty').s.options.difficulty;
    expect(at('en', 'right')).toBe('hard');
    expect(at('ar', 'right')).toBe('easy');
    expect(at('ar', 'left')).toBe('hard');
  });

  it('the volume bars and the crests are not mirrored', () => {
    const bar = (lang: 'en' | 'ar') => reduce({ ...initialState(learned(lang), 'settings'), tab: 'sound', focus: 'sound:volume0' }, { t: 'key', key: 'right', by: 0 }, facts()).effects;
    expect(bar('ar')).toEqual(bar('en'));
    expect(bar('ar')).toContainEqual({ e: 'sound', id: 'volume0', value: 7 });
    const pick = (lang: 'en' | 'ar') => run(learned(lang), 'teams', ['right']).s.pick.cursor[0];
    expect(pick('ar')).toBe(pick('en'));
  });

  it('the language is a choice in Settings, first on the Match tab, and choosing it is saved', () => {
    const r = run(learned('en'), 'settings', ['down', 'confirm']);
    expect(r.s.options.lang).toBe('ar');
    expect(r.effects).toContainEqual({ e: 'save' });
  });

  it('every move of the focus, every OK and every Back says its sound', () => {
    const down = run(learned('en'), 'main', ['down']);
    expect(down.effects.map((e) => e.e)).toContain('move');
    const ok = run(learned('en'), 'main', ['confirm']);
    expect(ok.effects.map((e) => e.e)).toContain('accept');
    // Back from Settings: one Back sound, and not an OK as well
    const back = run(learned('en'), 'settings', ['back']);
    expect(back.effects.filter((e) => e.e === 'back')).toHaveLength(1);
    expect(back.effects.filter((e) => e.e === 'accept')).toHaveLength(0);
    // pressing the Back button is the same
    const press = reduce({ ...initialState(learned('en'), 'settings'), trail: [{ screen: 'main', focus: 'settings' }] }, { t: 'press', id: 'back' }, facts());
    expect(press.effects.map((e) => e.e)).toEqual(expect.arrayContaining(['back']));
    expect(press.effects.map((e) => e.e)).not.toContain('accept');
    // a press on the main menu that goes nowhere (Back where nothing is behind) is silent
    expect(run(learned('en'), 'main', ['back']).effects.map((e) => e.e)).not.toContain('back');
  });
});
