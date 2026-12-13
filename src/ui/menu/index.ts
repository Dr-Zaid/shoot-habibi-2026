/**
 * The front end: joins the menu machine (machine.ts) to the page and to the game. src/host/main.ts owns the match and the phones; it hands
 * over a `GamePort`, calls `poll` every frame, and passes key presses. Nothing here runs the simulation, and while a match is being played
 * the only work left is the button reminder, which changes the page when the ball changes hands.
 */
import { playerStyle, setPlayerStyle, type PlayerStyle } from '../../render/human';
import './menu.css';
import qrcode from 'qrcode-generator';
import type { Team } from '../../data/team';
import { PadNav, type PauseKey, type PauseMenu } from '../../host/pause';
import type { PadState } from '../../net/protocol';
import type { Difficulty } from '../../sim/ai';
import type { HalfMinutes, Match } from '../../sim/match';
import type { CameraAngle } from '../../render/camera-angles';
import { key as keycap } from './art';
import { patch } from './html';
import { Lesson } from './lesson';
import { capturesInput, initialState, quickTeams, reduce, type Effect, type Facts, type MenuEvent, type MenuState, type Screen, type SoundFact } from './machine';
import { OptionsStore, type Options } from './options';
import type { PairingStatus } from './pairing';
import { Pictures } from './pictures';
import { cup as cupScreen, type CupMode } from './screens/cup';
import { main as mainScreen } from './screens/main';
import { halftime, lesson, lessonDone, pause, result } from './screens/match';
import { gamepad } from './screens/gamepad';
import { controls, credits, settings } from './screens/settings';
import { connect, ready, title, welcome } from './screens/start';
import { lineup, setup, teams as teamScreen } from './screens/teams';
import { MatchStats, type MatchNumbers } from './stats';
import { allTeams, awayKitFor, wearing, type MenuTeam } from './teams';
import { isRtl } from '../lang';
import { t, useLang } from './texts';
import { ct } from './cup-texts';
import { coachHtml, type CoachMoment } from './coach';
export type { CoachMoment } from './coach';
import { cupWaiting } from './waiting-cup';
import type { PhoneFact, View } from './view';

export type { CupMode } from './screens/cup';

/** [cup] A knockout match decided after the ninety minutes says so on the result screen: "After extra time", "After penalties, 4-3". */
function afterNinety(m: Match): { after?: string } {
  const k = m.knockout;
  if (!k || !m.finished) return {};
  const p = k.penalties;
  if (p) return { after: `${ct.hud.afterPens}, ${p[0]}-${p[1]}` };
  return k.period > 0 ? { after: ct.hud.afterExtra } : {};
}

export interface MatchChoice {
  home: Team;
  away: Team;
  halfMinutes: HalfMinutes;
  difficulty: Difficulty;
  /** [cup] A cup match: a knockout (extra time, then penalties), one player, and its own seed. */
  knockout?: boolean;
  seed?: number;
}

/** Optional abilities of the 3D scene (src/render/stage.ts). A setting that needs one is shown only when the scene has it. */
export interface StageHooks {
  /** 1 is the normal view, smaller is nearer. */
  cameraZoom?: number;
  /** The match camera's angle (src/render/camera-rig.ts). */
  cameraAngle?: CameraAngle;
  /** True on the title: a slow drift round the stadium instead of following the ball. */
  flyover?: boolean;
  setMarkerColours?: (one: number, two: number) => void;
}

/** What the front end asks of the host page. */
export interface GamePort {
  /** Kick off a match between these two, now. */
  startMatch(c: MatchChoice): void;
  startPractice(): void;
  startLesson(l: Lesson): void;
  /** A computer match to look at behind the menus. */
  startBackdrop(home: Team, away: Team): void;
  /** The start card of an address with parameters was accepted. */
  start(): void;
  /** Resume, asked by phone 0 or 1 or by the computer's own keyboard and mouse (src/host/holds.ts decides whether that person may). */
  resume(by: 0 | 1 | 'computer'): void;
  /** The half-time card's Continue. */
  continueMatch(): void;
  substitutions(human: 0 | 1): void;
  retryRoom(): void;
  phones(): [PhoneFact, PhoneFact];
  pad(player: 0 | 1): PadState | null;
  /** Tells the phones that their stick and buttons drive the menus now (or no longer). */
  phonesInMenu(on: boolean): void;
  /** The match or practice being played; `playing` is null while only the backdrop runs. */
  now(): { playing: 'match' | 'practice' | null; match: Match | null; teams: readonly [Team, Team]; paused: boolean; canSubstitute: boolean };
  fps(): number;
  /** The moment the corner reminder should speak of instead of the attack or defence words (null in open play). */
  coach?(): CoachMoment | null;
  stage(): StageHooks | null;
  /** A menu sound: a move of the focus, an OK, a Back (src/audio). Optional: a page without sound goes on without. */
  uiSound?(kind: 'move' | 'ok' | 'back'): void;
  subs: PauseMenu;
  /** Full screen on the computer (src/host/fullscreen.ts); left out where the browser cannot do it. */
  fullscreen?: { active(): boolean; toggle(): void } | null;
}

/** A control for the Settings > Sound page. `get` and `set` work in the machine's units: 0 to 10 for a level, 0 or 1 for a switch. */
export interface SoundControl {
  id: string;
  /** Asked each time the page is drawn, so the words follow the language. */
  label: () => string;
  kind: 'level' | 'switch';
  get(): number;
  set(value: number): void;
}

const SCREENS: Partial<Record<Screen, (v: View) => string>> = {
  ready, title, connect, welcome, main: mainScreen, cup: cupScreen, teams: teamScreen, setup, lineup, settings, controls, gamepad, credits, lesson, lessonDone, pause, halftime, result,
};

const KEYS: Record<string, PauseKey> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right',
  Enter: 'confirm', NumpadEnter: 'confirm', Space: 'confirm', Escape: 'back', Backspace: 'back',
};
const ZOOMS = { near: 0.8, normal: 1, far: 1.3 } as const;
/** The last whistle is shown over the pitch this long before the result screen opens. */
const RESULT_AFTER_MS = 2600;
const CLOSE_MS = 470;

const el = (id: string): HTMLElement => {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing #${id}`);
  return e;
};

export class Front {
  state: MenuState;
  lesson: Lesson | null = null;
  private readonly root = el('menu');
  private readonly body: HTMLElement;
  private readonly coach = el('coach');
  private readonly fpsBox = el('fps');
  private readonly noticeBox = el('notice');
  private readonly store: OptionsStore;
  private readonly teams: readonly MenuTeam[] = allTeams();
  private readonly pictures = new Pictures(import.meta.env.BASE_URL, () => this.render());
  private readonly navs = [new PadNav(), new PadNav()] as const;
  private readonly sounds: SoundControl[] = [];
  private cup: CupMode | null = null;
  private cupPlaying = false;
  private room: { status: PairingStatus; code: string; url: string; qr: string } = { status: 'searching', code: '', url: '', qr: '' };
  private stats: MatchStats | null = null;
  private numbers: MatchNumbers | null = null;
  private fullTimeAt = 0;
  private whistle = false;
  private noticeUntil = 0;
  private coachKey = '';
  private coachAt = 0;
  private fpsAt = 0;
  private lessonKey = '';
  /** Buttons held down when a menu closed: they mean nothing to the game until they are let go. */
  private readonly held = [0, 0];
  private told: boolean | null = null;
  /** When somebody last pressed, clicked or pushed something in a menu (ms): the half-time card's 20 seconds start again from it. */
  inputAt = 0;
  /** Who made the press being handled: a phone, or the computer's own keyboard and mouse. */
  private source: 0 | 1 | 'computer' = 'computer';
  /** The break card shown: half time or the one before extra time. */
  private breakKind: 'half' | 'extra' = 'half';
  private closing = 0;
  private shown: Screen = 'none';
  private painted = false;
  private langShown: string = 'en';

  constructor(
    private readonly port: GamePort,
    first: Screen,
  ) {
    let storage: Storage | null = null;
    try {
      storage = window.localStorage;
    } catch {
      // private browsing
    }
    // a first visit follows the browser's languages; after that the choice in Settings is remembered
    this.store = new OptionsStore(storage, typeof navigator === 'undefined' ? [] : navigator.languages);
    const options = this.store.load();
    useLang(options.lang);
    this.state = initialState(options, first);
    this.root.innerHTML = '<div class="wallpic" aria-hidden="true"></div><div class="screen"></div><div class="awning" aria-hidden="true"></div>';
    this.body = this.root.querySelector('.screen')!;
    // the focus follows a mouse that moves, not a screen that appears under a resting pointer (the phone's and the keyboard's focus stays put)
    this.root.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse' && (Math.abs(e.movementX) + Math.abs(e.movementY) > 0 || e.clientX !== this.pointerAt.x || e.clientY !== this.pointerAt.y)) {
        this.pointerAt = { x: e.clientX, y: e.clientY };
        this.mouse(e, 'focus');
      }
    });
    this.root.addEventListener('click', (e) => this.mouse(e, 'press'));
    window.addEventListener('resize', () => this.placeTv());
  }

  /** Call once the host page has this object: it is asked for things from here on. */
  boot(): void {
    this.applyOptions();
    if (this.state.screen !== 'ready') this.backdrop();
    this.render();
  }

  // ------------------------------------------------------------------ what main.ts asks

  /** A menu is open over the game: the sticks and buttons are the menu's, and no match starts by itself. */
  get open(): boolean {
    return capturesInput(this.state.screen);
  }

  /** Nothing is on screen but the game. */
  get closed(): boolean {
    return this.state.screen === 'none' || this.state.screen === 'lesson';
  }

  /** A painted screen hides the pitch completely, so nothing behind it needs to move or be drawn. (The main menu shows it on its television.) */
  get covers(): boolean {
    return this.state.screen !== 'main' && !this.closed && this.root.classList.contains('atWall');
  }

  get options(): Options {
    return this.state.options;
  }

  show(screen: Screen): void {
    this.send({ t: 'open', screen });
  }

  /** A person paused: the pause screen, and his controller's held buttons count for nothing in it. */
  paused(): void {
    if (this.state.screen === 'none') this.show('pause');
  }

  close(): void {
    if (this.state.screen !== 'none') this.show('none');
  }

  /** The half-time card (or the one before extra time). */
  halftime(kind: 'half' | 'extra'): void {
    this.breakKind = kind;
    this.inputAt = 0;
    this.show('halftime');
  }

  roomStatus(status: PairingStatus, code = '', url = ''): void {
    let svg = '';
    if (status === 'open') {
      const qr = qrcode(0, 'M');
      qr.addData(url);
      qr.make();
      svg = qr.createSvgTag({ cellSize: 6, margin: 0, scalable: true });
    }
    this.room = { status, code, url, qr: svg };
    this.changed();
  }

  /** Something outside the menus changed (a phone came or went). */
  changed(): void {
    this.send({ t: 'facts' });
  }

  notice(text: string, ms: number): void {
    this.noticeBox.textContent = text;
    this.noticeBox.classList.toggle('on', text !== '');
    this.noticeUntil = text === '' ? 0 : performance.now() + ms;
  }

  matchStarted(m: Match): void {
    this.stats = new MatchStats(m);
    this.numbers = null;
    this.fullTimeAt = 0;
    this.whistle = false;
  }

  /** After every step of a match that is being played. */
  stepped(m: Match): void {
    this.stats?.step();
    if (m.lastEvents.fullTime && this.stats) {
      this.numbers = this.stats.numbers();
      if (this.cupPlaying) this.cup?.over([m.score[0], m.score[1]], this.numbers);
    }
  }

  /** The last whistle, once any replay of a late goal is over: the result opens in a moment. */
  fullTime(): void {
    this.whistle = true; // the time runs from the next frame: the step that ended the match may have been one of many
  }

  /** A press at full time goes on to the result. Not in the first moment: a thumb may still be on Shoot. */
  skipToResult(): void {
    if (this.fullTimeAt > 0 && performance.now() - this.fullTimeAt > 600) this.fullTimeAt = performance.now() - RESULT_AFTER_MS;
  }

  /** The state a phone sent, without the buttons that were pressed in a menu and are still down. */
  clean(player: 0 | 1, state: PadState): PadState {
    const h = (this.held[player]! &= state.buttons);
    return h === 0 ? state : { ...state, buttons: state.buttons & ~h };
  }

  /**
   * The V key or a controller's View button: the match camera turns to its next angle, and the choice is remembered. Returns the new angle,
   * or null when the scene has no camera to turn.
   */
  cycleCamera(): CameraAngle | null {
    const before = this.options.camera;
    this.send({ t: 'camera' });
    return this.options.camera === before ? null : this.options.camera;
  }

  /** A key on the keyboard. True: it was the menu's. */
  key(e: KeyboardEvent): boolean {
    const screen = this.state.screen;
    if (e.metaKey || e.ctrlKey || e.altKey || e.code === 'Backquote' || /^F\d/.test(e.code)) return false;
    if (screen === 'lesson') {
      if (e.code !== 'Escape') return false;
      this.send({ t: 'key', key: 'back', by: 0 });
      return true;
    }
    if (!this.open) return false;
    const k = KEYS[e.code] ?? (screen === 'title' && !/Shift|Tab|CapsLock/.test(e.code) ? 'confirm' : undefined);
    if (!k) return false;
    if (!e.repeat || (k !== 'confirm' && k !== 'back')) {
      this.source = 'computer';
      this.press(screen === 'title' ? 'confirm' : k, 0);
    }
    return true;
  }

  useCup(cup: CupMode): void {
    this.cup = cup;
    this.render();
  }

  /**
   * The volume row of src/audio/controls.ts, turned into settings a phone and the keyboard can reach: each of its sliders is a level, its
   * mute button a switch. The row itself stays off the page; it is worked as a hand would work it.
   */
  soundRow(row: HTMLElement): void {
    const mute = row.querySelector('button');
    if (mute) this.addSound({ id: 'on', label: () => t.settings.sounds.on, kind: 'switch', get: () => (mute.getAttribute('aria-pressed') === 'true' ? 0 : 1), set: (v) => void (v !== (mute.getAttribute('aria-pressed') === 'true' ? 0 : 1) && mute.click()) });
    row.querySelectorAll('input').forEach((input, i) =>
      this.addSound({
        id: `volume${i}`,
        label: () => t.settings.sounds.volumes[i] ?? input.getAttribute('aria-label') ?? '',
        kind: 'level',
        get: () => Number(input.value) / 10,
        set: (v) => {
          input.value = String(v * 10);
          input.dispatchEvent(new Event('input'));
        },
      }),
    );
  }

  addSound(...controls: SoundControl[]): void {
    this.sounds.push(...controls);
    if (this.told !== null) this.render();
  }

  /** Every frame, before the game reads its inputs. */
  poll(nowMs: number): void {
    if (this.open) {
      for (const i of [0, 1] as const) {
        const st = this.port.pad(i);
        if (!st) continue;
        for (const k of this.navs[i].read(st.stickX, st.stickY, st.buttons, nowMs)) {
          this.source = i;
          if (this.open) this.press(k, i);
        }
      }
    }
    if (this.lesson) this.pollLesson();
    if (this.whistle) {
      this.whistle = false;
      this.fullTimeAt = nowMs;
    }
    if (this.fullTimeAt > 0 && nowMs - this.fullTimeAt >= RESULT_AFTER_MS && this.state.screen === 'none') {
      this.fullTimeAt = 0;
      this.show('result');
    }
    if (this.noticeUntil > 0 && nowMs > this.noticeUntil) this.notice('', 0);
    if (this.closing > 0 && nowMs > this.closing) {
      this.closing = 0;
      this.root.classList.remove('closing', 'atWall');
      patch(this.body, '');
    }
    if (nowMs - this.coachAt > 100) {
      this.coachAt = nowMs;
      this.drawCoach();
    }
    if (this.options.showFps && nowMs - this.fpsAt > 400) {
      this.fpsAt = nowMs;
      this.fpsBox.textContent = `${Math.round(this.port.fps())} fps`;
    }
  }

  // ------------------------------------------------------------------ inside

  private press(k: PauseKey, by: 0 | 1): void {
    this.inputAt = performance.now();
    if (this.port.subs.isOpen) {
      // the substitutions list is a menu of its own: it makes the same three sounds
      this.port.uiSound?.(k === 'confirm' ? 'ok' : k === 'back' ? 'back' : 'move');
      this.port.subs.key(k);
    } else this.send({ t: 'key', key: k, by });
  }

  /** Where the mouse was last seen moving over the menus. */
  private pointerAt = { x: -1, y: -1 };

  private mouse(e: Event, what: 'focus' | 'press'): void {
    if (!(e.target instanceof Element)) return;
    const at = e.target.closest<HTMLElement>('[data-f]');
    if (this.state.screen === 'title') {
      if (what === 'press') this.send({ t: 'press', id: 'title' });
      return;
    }
    const id = at?.dataset.f;
    if (!id) return;
    this.source = 'computer';
    if (what === 'press') this.inputAt = performance.now();
    this.send(what === 'focus' ? { t: 'focus', id } : at.dataset.v === undefined ? { t: 'press', id } : { t: 'press', id, value: at.dataset.v });
  }

  private facts(): Facts {
    const now = this.port.now();
    const phones = this.port.phones();
    const stage = this.port.stage();
    return {
      room: this.room.status,
      // a phone counts in the menus once it is on its play screen: one that has not tapped Ready cannot press anything
      phones: [phones[0].ready, phones[1].ready],
      teams: this.teams.map((x) => x.id),
      playing: now.playing,
      canSubstitute: now.canSubstitute,
      graphics: document.querySelector<HTMLButtonElement>('#graphicsSeg button.on')?.value ?? 'Auto',
      players: playerStyle(),
      sound: this.sounds.map((s): SoundFact => ({ id: s.id, kind: s.kind, value: s.get() })),
      canZoom: stage?.cameraZoom !== undefined,
      canRecolour: stage?.setMarkerColours !== undefined,
      cup: this.cup?.rows() ?? [],
      cupMatch: this.cupPlaying,
      cupWaiting: cupWaiting(this.cup?.state ?? null),
      ...(this.port.fullscreen ? { fullscreen: this.port.fullscreen.active() ? ('on' as const) : ('off' as const) } : {}),
    };
  }

  /** One event for the menus. */
  send(ev: MenuEvent): void {
    const before = this.state;
    const { state, effects } = reduce(before, ev, this.facts());
    this.state = state;
    if (state.options !== before.options) this.applyOptions();
    if (state.screen !== before.screen) this.screenChanged(before.screen);
    for (const e of effects) this.carryOut(e);
    if (state !== before || ev.t === 'facts' || effects.length > 0) this.render();
  }

  private screenChanged(from: Screen): void {
    const closedNow = this.closed;
    if (closedNow && capturesInput(from)) for (const i of [0, 1] as const) this.held[i] = this.port.pad(i)?.buttons ?? 0;
    if (!closedNow && !capturesInput(from)) for (const i of [0, 1] as const) this.navs[i].reset(this.port.pad(i)?.buttons ?? 0);
  }

  private byId(id: string): MenuTeam {
    return this.teams.find((x) => x.id === id) ?? this.teams[0]!;
  }

  private matchChoice(home: MenuTeam, away: MenuTeam): MatchChoice {
    const o = this.options;
    return { home: wearing(home, o.kit), away: wearing(away, awayKitFor(home, o.kit, away)), halfMinutes: o.half, difficulty: o.difficulty };
  }

  private backdrop(): void {
    const [h, a] = quickTeams(this.options, this.teams.map((x) => x.id));
    const c = this.matchChoice(this.byId(h), this.byId(a));
    this.port.startBackdrop(c.home, c.away);
  }

  private carryOut(e: Effect): void {
    switch (e.e) {
      case 'kickOff': {
        this.cupPlaying = false;
        const [h, a] = quickTeams(this.options, this.teams.map((x) => x.id));
        this.port.startMatch(this.matchChoice(this.byId(h), this.byId(a)));
        break;
      }
      case 'rematch': {
        const { teams, match } = this.port.now();
        this.port.startMatch({ home: teams[0], away: teams[1], halfMinutes: match?.halfMinutes ?? this.options.half, difficulty: match?.difficulty ?? this.options.difficulty });
        break;
      }
      case 'cup': {
        const go = this.cup?.press(e.id);
        if (!go) break;
        this.cupPlaying = true;
        this.port.startMatch({ ...this.matchChoice(this.byId(go.play[0]), this.byId(go.play[1])), knockout: true, seed: go.seed }); // [cup]
        this.show('none');
        break;
      }
      case 'start':
        this.port.start();
        break;
      case 'practice':
        this.port.startPractice();
        break;
      case 'lesson':
        this.lesson = new Lesson();
        this.port.startLesson(this.lesson);
        break;
      case 'lessonEnd':
        this.lesson = null;
        this.backdrop();
        break;
      case 'resume':
        this.port.resume(this.source);
        break;
      case 'secondHalf':
        this.port.continueMatch();
        break;
      case 'restart': {
        const { teams } = this.port.now();
        // [cup] a cup match starts again as a cup match
        this.port.startMatch({ home: teams[0], away: teams[1], halfMinutes: this.options.half, difficulty: this.options.difficulty, ...(this.cupPlaying ? { knockout: true } : {}) });
        break;
      }
      case 'quit':
        this.cupPlaying = false;
        this.backdrop();
        break;
      case 'substitutions':
        this.port.substitutions(e.by);
        break;
      case 'retryRoom':
        this.port.retryRoom();
        break;
      case 'save':
        this.store.save(this.options);
        break;
      case 'graphics':
        document.querySelector<HTMLButtonElement>(`#graphicsSeg button[value="${e.value}"]`)?.click();
        break;
      case 'players':
        setPlayerStyle(e.value as PlayerStyle);
        break;
      case 'sound':
        this.sounds.find((s) => s.id === e.id)?.set(e.value);
        break;
      case 'bench':
        location.assign(`${location.pathname}?bench=1`);
        break;
      case 'fullscreen':
        this.port.fullscreen?.toggle();
        break;
      case 'move':
        this.port.uiSound?.('move');
        break;
      case 'accept':
        this.port.uiSound?.('ok');
        break;
      case 'back':
        this.port.uiSound?.('back');
        break;
    }
  }

  private pollLesson(): void {
    const l = this.lesson!;
    if (l.finished) {
      this.lesson = null;
      this.state = { ...this.state, options: { ...this.options, learned: true } };
      this.store.save(this.options);
      this.backdrop();
      this.show('lessonDone');
      return;
    }
    const k = `${l.index}${l.good}${l.needSprint}${l.missed}`;
    if (k !== this.lessonKey) {
      this.lessonKey = k;
      this.render();
    }
  }

  /** The language of the page: the words, the reading direction of the pieces that hold words, and the few words that sit in index.html. */
  private applyLanguage(): void {
    const lang = this.options.lang;
    useLang(lang);
    const rtl = isRtl(lang);
    const html = document.documentElement;
    html.lang = lang;
    html.classList.toggle('rtl', rtl);
    // `dir` on the pieces that hold words; the pitch, the score bar and the crests keep their own direction
    for (const id of ['menu', 'coach', 'notice', 'result', 'hudCaption']) document.getElementById(id)?.setAttribute('dir', rtl ? 'rtl' : 'ltr');
    const heading = document.querySelector('#result .t');
    if (heading && this.langShown !== lang && !document.getElementById('result')?.classList.contains('on')) heading.textContent = t.hud.fullTime;
    this.langShown = lang;
  }

  private applyOptions(): void {
    const o = this.options;
    this.applyLanguage();
    const page = document.documentElement.classList;
    page.toggle('calm', o.reducedMotion);
    page.toggle('safe', o.safeMarkers);
    page.toggle('bigHud', o.bigHud);
    this.fpsBox.classList.toggle('on', o.showFps);
    this.coachKey = '';
    const stage = this.port.stage();
    if (stage?.cameraZoom !== undefined) stage.cameraZoom = ZOOMS[o.zoom];
    if (stage?.cameraAngle !== undefined) stage.cameraAngle = o.camera;
    stage?.setMarkerColours?.(o.safeMarkers ? 0x56b4e9 : 0x3b82f6, o.safeMarkers ? 0xe69f00 : 0xef4444);
  }

  /** The small reminder of the buttons during a match, in the corner: it changes with the ball, like the buttons do. */
  private drawCoach(): void {
    const now = this.port.now();
    const on = this.state.screen === 'none' && now.playing === 'match' && this.options.hints && now.match !== null && !now.match.finished && now.match.control?.seats.length === 1;
    const phone = this.port.phones()[0].ready;
    const moment = on ? (this.port.coach?.() ?? null) : null;
    const mode = on ? (moment ? moment.kind : (now.match!.control!.modeOf(0) ?? 'attack')) : '';
    const k = `${on}${mode}${phone}${moment?.tilt ?? ''}`;
    if (k === this.coachKey) return;
    this.coachKey = k;
    this.coach.classList.toggle('on', on);
    if (!on) return;
    this.coach.className = `on ${moment ? 'attack moment' : mode}`;
    this.coach.innerHTML = coachHtml(moment, mode === 'attack' ? 'attack' : 'defence', phone);
  }

  /** The coffee shop's television (main menu): the live canvas, shrunk into the glass of the frame. Only CSS: the game draws as ever. */
  private placeTv(): void {
    const glass = this.state.screen === 'main' ? this.body.querySelector('.glass') : null;
    if (!glass) return;
    const r = glass.getBoundingClientRect();
    const [w, h] = [window.innerWidth, window.innerHeight];
    const scale = Math.max(r.width / w, r.height / h);
    const page = document.documentElement;
    const [cutX, cutY] = [(w - r.width / scale) / 2, (h - r.height / scale) / 2];
    page.style.setProperty('--tv', `translate(${r.left - cutX * scale}px, ${r.top - cutY * scale}px) scale(${scale})`);
    page.style.setProperty('--tvclip', `inset(${cutY}px ${cutX}px round ${(0.07 * r.height) / scale}px)`);
    page.classList.remove('tvout');
    page.classList.add('tv');
  }

  /** Into the match: the picture on the television grows until it is the screen. */
  private leaveTv(): void {
    const page = document.documentElement;
    if (!page.classList.contains('tv')) return;
    page.classList.remove('tv');
    if (page.classList.contains('calm')) return;
    page.classList.add('tvout');
    setTimeout(() => page.classList.remove('tvout'), 480);
  }

  private view(f: Facts): View {
    const now = this.port.now();
    const m = now.match;
    const c = m?.clock;
    return {
      s: this.state,
      f,
      teams: this.teams,
      pictures: this.pictures,
      room: this.room,
      phones: this.port.phones(),
      match: m ? { home: now.teams[0], away: now.teams[1], score: [m.score[0], m.score[1]], half: m.half, clock: `${String(c!.minute).padStart(2, '0')}:${String(c!.second).padStart(2, '0')}`, numbers: this.numbers, ...afterNinety(m) } : null,
      lesson: this.lesson,
      level: /(?:Auto → |Auto testing )(\w+)/.exec(document.getElementById('overlay')?.dataset.graphics ?? '')?.[1] ?? '',
      soundLabels: new Map(this.sounds.map((s) => [s.id, s.label()])),
      cupHtml: null,
      breakKind: this.breakKind,
      breakNumbers: this.state.screen === 'halftime' ? (this.stats?.numbers() ?? null) : null,
    };
  }

  render(): void {
    const screen = this.state.screen;
    const f = this.facts();
    const v = this.view(f);
    if (this.cup) v.cupHtml = screen === 'cup' ? this.cup.html(v) : '';
    if (this.told !== this.open) {
      this.told = this.open;
      this.port.phonesInMenu(this.open);
    }
    const stage = this.port.stage();
    if (stage?.flyover !== undefined) stage.flyover = screen === 'title';
    this.root.dataset.screen = screen;
    // the painted street is behind every menu, except over a match that waits (pause and what opens from it); `none` lets it fade first
    if (screen !== 'none') this.root.classList.toggle('atWall', screen === 'result' || (f.playing === null && !['title', 'ready', 'lesson'].includes(screen)));
    const street = this.pictures.get('menu/title.webp');
    if (street && !this.painted) {
      this.painted = true;
      this.root.querySelector<HTMLElement>('.wallpic')!.style.background = `#2a0b1c url("${street}") 0 62% / 236vmax auto no-repeat`;
    }
    if (screen === 'none' || screen === 'lesson') this.leaveTv();
    else if (screen !== 'main') document.documentElement.classList.remove('tv', 'tvout');
    if (screen === 'none') {
      if (this.shown !== 'none') {
        this.root.classList.add('closing');
        this.closing = performance.now() + (document.documentElement.classList.contains('calm') ? 0 : CLOSE_MS);
      }
      this.shown = screen;
      return;
    }
    this.closing = 0;
    this.root.classList.remove('closing');
    // a new screen starts clean, so its entrance plays; the same screen is only touched where it differs
    patch(this.body, `<div class="sc ${screen}" data-k="${screen}">${SCREENS[screen]?.(v) ?? ''}</div>`);
    this.shown = screen;
    if (screen === 'main') this.placeTv();
    const focused = this.body.querySelector<HTMLElement>('button.f');
    if (focused && document.activeElement !== focused) focused.focus({ preventScroll: true });
  }
}
