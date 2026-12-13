/**
 * The menus as a pure state machine: which screen is open, where the focus is, and what a press does. No page, no simulation, no storage:
 * `reduce` takes the state, one event and the facts of the moment (who is connected, which teams exist) and returns the new state and a list
 * of effects for the page to carry out. Everything is driven the same way by a phone, the keyboard and the mouse.
 *
 * A screen is a list of rows, a row a list of items (`rowsOf`). Up and down change row, left and right change item, or the value when the
 * item is a choice. Confirm presses the item (a choice goes to its next value), back goes to the screen before.
 */
import type { PauseKey } from '../../host/pause';
import { isRtl } from '../lang';
import { CHOICES, choiceValue, isChoice, withChoice, withNextCamera, type ChoiceId, type Options } from './options';

export type Screen =
  /** Nothing on screen: the game is being played. */
  | 'none'
  /** The compact start card of an address with parameters (?mode=, ?seed= ...): no menus, the first stick push or Enter starts. */
  | 'ready'
  | 'title'
  | 'connect'
  | 'welcome'
  | 'main'
  | 'cup'
  | 'teams'
  | 'setup'
  | 'lineup'
  | 'settings'
  | 'controls'
  /** Help's page for game controllers (reached from Controls). */
  | 'gamepad'
  | 'credits'
  | 'lesson'
  | 'lessonDone'
  | 'pause'
  /** The half-time card (and the one before extra time in the cup): the score, a few numbers, Substitutions and Continue. */
  | 'halftime'
  | 'result';

export const SETTINGS_TABS = ['match', 'controls', 'picture', 'sound', 'access'] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];
export const GRAPHICS_CHOICES = ['Auto', 'Low', 'Medium', 'High', 'Ultra'] as const;
/** The players drawn: the realistic people or the first, simpler bodies (src/render/human, `PLAYER_STYLES`). */
export const PLAYER_CHOICES = ['realistic', 'classic'] as const;

export type NavKey = PauseKey;

/** A control another part of the game hands to the Sound page: a level from 0 to 10, or an on and off switch. See `Front.addSound`. */
export interface SoundFact {
  id: string;
  kind: 'level' | 'switch';
  value: number;
}

/** What the machine needs to know about the world outside it. */
export interface Facts {
  /** The pairing service: still asking, slow to answer (said in plain words, with a Retry), or a code is on screen. */
  room: 'searching' | 'slow' | 'open';
  phones: readonly [boolean, boolean];
  /** The ids of the teams, in the order they are shown. */
  teams: readonly string[];
  /** What is being played behind the menus. */
  playing: 'match' | 'practice' | null;
  canSubstitute: boolean;
  graphics: string;
  /** Realistic or classic players (src/render/human). */
  players: string;
  sound: readonly SoundFact[];
  /** The 3D scene can zoom its camera, and can recolour its markers (both need a hook in src/render/stage.ts). */
  canZoom: boolean;
  canRecolour: boolean;
  /** The items of the Cup screen; empty until Cup mode is plugged in. */
  cup: readonly (readonly string[])[];
  /** The match just played was one of the cup's: its result leads back to the cup. */
  cupMatch: boolean;
  /** A cup is in progress (saved, not over): the round you play next (0 quarter-final, 1 semi-final, 2 final), else null. */
  cupWaiting?: number | null;
  /** Full screen on the computer: left out where the browser cannot do it, else whether it is on now. */
  fullscreen?: 'on' | 'off';
}

export interface Item {
  id: string;
  kind: 'button' | 'choice';
  values?: readonly string[];
}
export type Row = readonly Item[];

export interface TeamPick {
  /** Each side's place in the list of teams, and whether it is settled. */
  cursor: readonly [number, number];
  ready: readonly [boolean, boolean];
}

export interface MenuState {
  screen: Screen;
  focus: string;
  /** The screens to go back to, newest last, each with the focus it had. */
  trail: readonly { screen: Screen; focus: string }[];
  tab: SettingsTab;
  pick: TeamPick;
  /** The team whose line-up is shown. */
  side: 0 | 1;
  /** A button that asks twice (restart, quit), pressed once. */
  armed: string | null;
  options: Options;
}

export type MenuEvent =
  /** `by`: the player whose controller it came from (the keyboard is player 0). */
  | { t: 'key'; key: NavKey; by: 0 | 1 }
  /** The mouse is over an item. */
  | { t: 'focus'; id: string }
  /** The mouse pressed an item, or one value of a choice. */
  | { t: 'press'; id: string; value?: string }
  /** The page opens a screen by itself (a pause, full time, the menus after a match). `trail: 'keep'` lets back return to the present one. */
  | { t: 'open'; screen: Screen; trail?: 'keep' }
  /** Something outside changed (a phone joined): the focus is checked again. */
  | { t: 'facts' }
  /** The V key or a controller's View button: the match camera turns to its next angle, from any screen. */
  | { t: 'camera' };

export type Effect =
  | { e: 'kickOff' }
  /** The same two teams, kits, half length and difficulty as the match just played. */
  | { e: 'rematch' }
  | { e: 'start' }
  | { e: 'practice' }
  | { e: 'lesson' }
  | { e: 'lessonEnd' }
  | { e: 'resume' }
  /** The half-time card's Continue: the second half (or extra time) kicks off. */
  | { e: 'secondHalf' }
  | { e: 'restart' }
  | { e: 'quit' }
  | { e: 'substitutions'; by: 0 | 1 }
  | { e: 'retryRoom' }
  | { e: 'save' }
  | { e: 'graphics'; value: string }
  | { e: 'players'; value: string }
  | { e: 'sound'; id: string; value: number }
  | { e: 'bench' }
  | { e: 'fullscreen' }
  | { e: 'cup'; id: string }
  | { e: 'move' }
  | { e: 'accept' }
  /** A step back (a screen closes, a ready team is taken back): the Back sound. */
  | { e: 'back' };

export interface Step {
  state: MenuState;
  effects: Effect[];
}

export function initialState(options: Options, screen: Screen): MenuState {
  return {
    screen,
    focus: screen === 'ready' ? 'start' : '',
    trail: [],
    tab: 'match',
    pick: { cursor: [0, 1], ready: [false, false] },
    side: 0,
    armed: null,
    options,
  };
}

/** Screens that take the controllers' presses. In the others the presses belong to the game (or to the lesson). */
export const capturesInput = (s: Screen): boolean => s !== 'none' && s !== 'lesson' && s !== 'ready';

const b = (id: string): Item => ({ id, kind: 'button' });
const c = (id: ChoiceId): Item => ({ id, kind: 'choice', values: CHOICES[id] });
const each = (...ids: string[]): Row[] => ids.map((id) => [b(id)]);

/** The lesson is played on the practice pitch, so it is not offered while a match is waiting behind the menus. */
const lesson = (f: Facts): Row[] => (f.playing === 'match' ? [] : each('lesson'));

function settingsRows(tab: SettingsTab, f: Facts): Row[] {
  switch (tab) {
    case 'match':
      return [[c('lang')], [c('half')], [c('difficulty')]];
    case 'controls':
      return [[c('hints')], [b('controls')], ...lesson(f)];
    case 'picture':
      return [[{ id: 'graphics', kind: 'choice', values: GRAPHICS_CHOICES }], [{ id: 'players', kind: 'choice', values: PLAYER_CHOICES }], ...(f.canZoom ? [[c('zoom')], [c('camera')]] : []), [c('showFps')], [b('bench')]];
    case 'sound':
      return f.sound.map((s) => [{ id: `sound:${s.id}`, kind: 'choice', values: s.kind === 'switch' ? ['off', 'on'] : LEVELS }]);
    case 'access':
      return [[c('reducedMotion')], ...(f.canRecolour ? [[c('safeMarkers')]] : []), [c('bigHud')]];
  }
}
const LEVELS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10'];

/** The rows of the open screen. The team screen has none: its two cursors are in `pick`. */
export function rowsOf(s: MenuState, f: Facts): Row[] {
  switch (s.screen) {
    case 'none':
    case 'lesson':
    case 'title':
    case 'teams':
      return [];
    case 'ready':
      return each('start');
    case 'connect':
      return f.room === 'slow' ? [[b('play'), b('retry')]] : each('play');
    case 'welcome':
      return [[b('lesson'), b('skip')]];
    case 'main':
      return [
        [b('quick'), b('exhibition'), b('cup'), b('practice')],
        [b('phones'), b('controls'), b('settings'), ...(f.fullscreen ? [b('fullscreen')] : []), b('credits')],
      ];
    case 'cup':
      return [...f.cup.map((r) => r.map(b)), [b('back')]];
    case 'setup':
      return [[c('half')], [c('difficulty')], [c('kit')], [b('kickOff'), b('lineup')]];
    case 'lineup':
      return [[b('side0'), b('side1')], [b('back')]];
    case 'settings':
      return [[{ id: 'tab', kind: 'choice', values: SETTINGS_TABS }], ...settingsRows(s.tab, f), [b('back')]];
    case 'controls':
      return [[b('back'), ...lesson(f).flat(), b('gamepad')]];
    case 'gamepad':
      return each('back');
    case 'credits':
      return each('back');
    case 'lessonDone':
      return [[b('quick'), b('practice'), b('main')]];
    case 'pause':
      // (a match: the camera's angle can be changed here, without going into Settings)
      return f.playing === 'practice'
        ? each('resume', 'lesson', 'controls', 'settings', ...(f.fullscreen ? ['fullscreen'] : []), 'quit')
        : [...each('resume', ...(f.canSubstitute ? ['subs'] : []), 'settings', 'controls'), ...(f.canZoom ? [[c('camera')]] : []), ...each(...(f.fullscreen ? ['fullscreen'] : []), 'restart', 'quit')];
    case 'halftime':
      return [[b('secondHalf'), ...(f.canSubstitute ? [b('subs')] : [])]];
    case 'result':
      return f.cupMatch ? each('toCup') : [[b('rematch'), b('changeTeams'), b('menu')]];
  }
}

/** Where the focus starts. The button that gets a returning player to the match is the first one under his thumb. */
function firstFocus(s: MenuState, f: Facts): string {
  if (s.screen === 'setup') return 'kickOff';
  if (s.screen === 'lineup') return `side${s.side}`;
  // a cup is waiting for you (a reload in the middle of one): the Cup poster is where you are going
  if (s.screen === 'main' && f.cupWaiting !== undefined && f.cupWaiting !== null) return 'cup';
  return rowsOf(s, f)[0]?.[0]?.id ?? '';
}

function find(rows: readonly Row[], id: string): [number, number] | null {
  for (let r = 0; r < rows.length; r++) {
    const col = rows[r]!.findIndex((i) => i.id === id);
    if (col >= 0) return [r, col];
  }
  return null;
}

/** The present value of a choice, as text. */
export function valueOf(s: MenuState, f: Facts, id: string): string {
  if (isChoice(id)) return choiceValue(s.options, id);
  if (id === 'tab') return s.tab;
  if (id === 'graphics') return f.graphics;
  if (id === 'players') return f.players;
  const snd = f.sound.find((x) => `sound:${x.id}` === id);
  return snd ? (snd.kind === 'switch' ? (snd.value ? 'on' : 'off') : String(Math.round(snd.value))) : '';
}

/** The two sides' starting places in the list: the last choice if those teams still exist, else the first two. Never the same team twice. */
export function startPick(o: Options, teams: readonly string[]): TeamPick {
  const h = Math.max(0, teams.indexOf(o.home ?? ''));
  let a = teams.indexOf(o.away ?? '');
  if (a < 0) a = (h + 1) % Math.max(1, teams.length);
  return { cursor: [h, a], ready: [false, false] };
}

/** The ids a quick match is played with. */
export function quickTeams(o: Options, teams: readonly string[]): [string, string] {
  const [h, a] = startPick(o, teams).cursor;
  return [teams[h] ?? '', teams[a] ?? ''];
}

/** The side a press from this controller chooses for: one player settles his own team, then the opponent; two players each have their own. */
export const pickSide = (p: TeamPick, f: Facts, by: 0 | 1): 0 | 1 => (f.phones[1] ? by : p.ready[0] ? 1 : 0);

export function reduce(state: MenuState, ev: MenuEvent, f: Facts): Step {
  const effects: Effect[] = [];
  let s = state;

  const enter = (screen: Screen, trail: MenuState['trail']): void => {
    s = { ...s, screen, trail, armed: null };
    if (screen === 'teams') s = { ...s, pick: startPick(s.options, f.teams) };
    s = { ...s, focus: firstFocus(s, f) };
  };
  const go = (screen: Screen): void => enter(screen, s.screen === 'none' ? [] : [...s.trail, { screen: s.screen, focus: s.focus }]);
  const option = (patch: Partial<Options>): void => {
    s = { ...s, options: { ...s.options, ...patch } };
    effects.push({ e: 'save' });
  };
  const play = (e: Effect): void => {
    if (f.phones[0] || f.phones[1]) option({ lastInput: 'phone' });
    else option({ lastInput: 'keyboard' });
    effects.push(e);
    enter(e.e === 'lesson' ? 'lesson' : 'none', []);
  };
  const goBack = (): void => {
    switch (s.screen) {
      case 'title':
      case 'ready':
      case 'halftime':
      case 'result':
      case 'main':
      case 'none':
        return; // nothing behind these: a stray press must not throw a result away or leave the menus
      case 'pause':
        effects.push({ e: 'back' }, { e: 'resume' });
        enter('none', []);
        return;
      case 'lesson':
        option({ learned: true });
        effects.push({ e: 'back' }, { e: 'lessonEnd' });
        enter('main', []);
        return;
      case 'welcome':
        option({ learned: true });
        effects.push({ e: 'back' });
        enter('main', []);
        return;
      default: {
        effects.push({ e: 'back' });
        const last = s.trail.at(-1);
        if (!last) return enter('main', []);
        s = { ...s, screen: last.screen, trail: s.trail.slice(0, -1), armed: null, focus: last.focus };
        if (last.screen === 'teams') s = { ...s, pick: { ...s.pick, ready: [f.phones[1] ? false : s.pick.ready[0], false] } };
      }
    }
  };
  const setValue = (id: string, value: string): void => {
    if (value === valueOf(s, f, id)) return;
    if (isChoice(id)) {
      s = { ...s, options: withChoice(s.options, id, value) };
      effects.push({ e: 'save' });
    } else if (id === 'tab') s = { ...s, tab: value as SettingsTab };
    else if (id === 'graphics') effects.push({ e: 'graphics', value });
    else if (id === 'players') effects.push({ e: 'players', value });
    else if (id.startsWith('sound:')) effects.push({ e: 'sound', id: id.slice(6), value: value === 'on' ? 1 : value === 'off' ? 0 : Number(value) });
  };
  /** Restart and quit throw a match away, so they ask once more. */
  const sure = (id: string, then: () => void): void => {
    if (f.playing !== 'match' || s.armed === id) then();
    else s = { ...s, armed: id };
  };

  const press = (id: string, by: 0 | 1): void => {
    // Back and Skip say their own sound in `goBack`
    if (id !== 'back' && id !== 'skip') effects.push({ e: 'accept' });
    switch (id) {
      case 'play':
        if (s.trail.at(-1)?.screen === 'main') goBack();
        else if (s.options.learned) enter('main', []);
        else enter('welcome', [{ screen: 'connect', focus: 'play' }]);
        break;
      case 'retry':
        effects.push({ e: 'retryRoom' });
        break;
      case 'start':
        effects.push({ e: 'start' });
        enter('none', []);
        break;
      case 'skip':
      case 'back':
        goBack();
        break;
      case 'lesson':
        play({ e: 'lesson' });
        break;
      case 'quick': {
        const [home, away] = quickTeams(s.options, f.teams);
        option({ home, away });
        play({ e: 'kickOff' });
        break;
      }
      case 'exhibition':
        go('teams');
        break;
      case 'changeTeams':
        enter('teams', [{ screen: 'main', focus: 'exhibition' }]);
        effects.push({ e: 'quit' });
        break;
      case 'cup':
        go('cup');
        break;
      case 'practice':
        play({ e: 'practice' });
        break;
      case 'phones':
        go('connect');
        break;
      case 'controls':
      case 'gamepad':
      case 'settings':
      case 'credits':
      case 'lineup':
        go(id);
        break;
      case 'fullscreen':
        effects.push({ e: 'fullscreen' });
        break;
      case 'main':
      case 'menu':
        effects.push({ e: 'quit' });
        enter('main', []);
        break;
      case 'kickOff':
        play({ e: 'kickOff' });
        break;
      case 'rematch':
        play({ e: 'rematch' });
        break;
      case 'toCup':
        effects.push({ e: 'quit' });
        enter('cup', [{ screen: 'main', focus: 'cup' }]);
        break;
      case 'side0':
      case 'side1':
        s = { ...s, side: id === 'side0' ? 0 : 1, focus: id };
        break;
      case 'bench':
        effects.push({ e: 'bench' });
        break;
      case 'resume':
        effects.push({ e: 'resume' });
        enter('none', []);
        break;
      case 'subs':
        effects.push({ e: 'substitutions', by });
        break;
      case 'secondHalf':
        effects.push({ e: 'secondHalf' });
        enter('none', []);
        break;
      case 'restart':
        sure(id, () => {
          effects.push({ e: 'restart' });
          enter('none', []);
        });
        break;
      case 'quit':
        sure(id, () => {
          effects.push({ e: 'quit' });
          enter('main', []);
        });
        break;
      default:
        if (s.screen === 'cup') effects.push({ e: 'cup', id });
    }
  };

  // ---------------------------------------------------------------- the team screen

  const settle = (side: 0 | 1): void => {
    const ready: [boolean, boolean] = [...s.pick.ready];
    ready[side] = true;
    s = { ...s, pick: { ...s.pick, ready } };
    effects.push({ e: 'accept' });
    if (ready[0] && ready[1]) {
      option({ home: f.teams[s.pick.cursor[0]] ?? null, away: f.teams[s.pick.cursor[1]] ?? null });
      const pick = s.pick;
      go('setup');
      s = { ...s, pick };
    }
  };
  const teamKey = (key: NavKey, by: 0 | 1): void => {
    const side = pickSide(s.pick, f, by);
    if (key === 'back') {
      if (f.phones[1] ? s.pick.ready[side] : s.pick.ready[0]) {
        s = { ...s, pick: { ...s.pick, ready: f.phones[1] ? (side === 0 ? [false, s.pick.ready[1]] : [s.pick.ready[0], false]) : [false, false] } };
        effects.push({ e: 'back' });
      } else goBack();
      return;
    }
    if (s.pick.ready[side]) return;
    if (key === 'confirm') return settle(side);
    const n = f.teams.length;
    if (n === 0) return;
    const cursor: [number, number] = [...s.pick.cursor];
    cursor[side] = (cursor[side] + (key === 'right' || key === 'down' ? 1 : n - 1)) % n;
    s = { ...s, pick: { ...s.pick, cursor } };
    effects.push({ e: 'move' });
  };

  // ---------------------------------------------------------------- the events

  switch (ev.t) {
    case 'open':
      enter(ev.screen, ev.trail === 'keep' ? [...s.trail, { screen: s.screen, focus: s.focus }] : []);
      break;
    case 'facts':
      break;
    case 'camera':
      if (f.canZoom) {
        s = { ...s, options: withNextCamera(s.options) };
        effects.push({ e: 'save' });
      }
      break;
    case 'focus':
      if (s.focus !== ev.id && find(rowsOf(s, f), ev.id)) s = { ...s, focus: ev.id, armed: null };
      break;
    case 'press':
      if (s.screen === 'teams') {
        const at = f.teams.indexOf(ev.id.replace(/^team:/, ''));
        if (ev.id === 'back') teamKey('back', 0);
        else if (at >= 0) {
          const side = pickSide(s.pick, f, 0);
          const cursor: [number, number] = [...s.pick.cursor];
          // a press on the team already under the cursor settles it, a press on another one shows it first
          if (cursor[side] === at) settle(side);
          else {
            cursor[side] = at;
            s = { ...s, pick: { ...s.pick, cursor } };
            effects.push({ e: 'move' });
          }
        }
        break;
      }
      if (s.screen === 'title') {
        openFromTitle();
        break;
      }
      if (ev.id === 'back' && !find(rowsOf(s, f), 'back')) {
        goBack();
        break;
      }
      {
        const rows = rowsOf(s, f);
        const at = find(rows, ev.id);
        if (!at) break;
        s = { ...s, focus: ev.id };
        if (ev.value !== undefined) setValue(ev.id, ev.value);
        else if (rows[at[0]]![at[1]]!.kind === 'button') press(ev.id, 0);
      }
      break;
    case 'key': {
      if (s.screen === 'title') {
        if (ev.key !== 'back') openFromTitle();
        break;
      }
      if (s.screen === 'teams') {
        teamKey(ev.key, ev.by);
        break;
      }
      if (ev.key === 'back') {
        if (s.armed) s = { ...s, armed: null };
        else goBack();
        break;
      }
      const rows = rowsOf(s, f);
      const at = find(rows, s.focus);
      if (!at) {
        s = { ...s, focus: firstFocus(s, f) };
        break;
      }
      const [r, col] = at;
      const item = rows[r]![col]!;
      if (ev.key === 'confirm') {
        if (item.kind === 'button') press(item.id, ev.by);
        else {
          const v = item.values ?? [];
          setValue(item.id, v[(v.indexOf(valueOf(s, f, item.id)) + 1) % v.length] ?? '');
          effects.push({ e: 'move' });
        }
        break;
      }
      const before = s;
      if (ev.key === 'up' || ev.key === 'down') {
        const next = rows[r + (ev.key === 'down' ? 1 : -1)];
        // straight up or down: the item at the same share of the row
        if (next) s = { ...s, armed: null, focus: next[Math.min(next.length - 1, Math.round((col / Math.max(1, rows[r]!.length - 1)) * (next.length - 1)))]!.id };
      } else {
        // Arabic draws a row from the right: the arrow that points right goes to the item on the right, which is the one before. The volume
        // bars and the cup (a bracket and a strip of crests, drawn left to right in both languages) are not mirrored.
        const mirrored = isRtl(s.options.lang) && s.screen !== 'cup' && !(item.kind === 'choice' && (item.values?.length ?? 0) > 6);
        const d = (ev.key === 'right' ? 1 : -1) * (mirrored ? -1 : 1);
        if (item.kind === 'choice') {
          const v = item.values ?? [];
          const to = v[v.indexOf(valueOf(s, f, item.id)) + d];
          if (to !== undefined) setValue(item.id, to);
          if (to !== undefined) effects.push({ e: 'move' });
        } else {
          const next = rows[r]![col + d];
          if (next) s = { ...s, armed: null, focus: next.id };
          if (next && s.screen === 'lineup') s = { ...s, side: next.id === 'side1' ? 1 : 0 };
        }
      }
      if (s !== before && s.focus !== before.focus) effects.push({ e: 'move' });
      break;
    }
  }

  function openFromTitle(): void {
    effects.push({ e: 'accept' });
    // a returning keyboard player needs no pairing screen: the main menu shows the code too
    if (s.options.learned && s.options.lastInput === 'keyboard' && !f.phones[0]) enter('main', []);
    else enter('connect', [{ screen: 'title', focus: '' }]);
  }

  // the focus always sits on something that is there (a Retry button that has gone, a sound that is not plugged in)
  const rows = rowsOf(s, f);
  if (rows.length > 0 && !find(rows, s.focus)) s = { ...s, focus: firstFocus(s, f) };
  return { state: s, effects };
}
