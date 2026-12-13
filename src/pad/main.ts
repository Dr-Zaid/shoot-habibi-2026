/**
 * The phone page: join, calibrate, stick, buttons, tilt, sounds, settings, and a menu state.
 *
 * The rule of this file: a touch changes numbers and sends them, at once, and nothing else. What the player sees is drawn afterwards,
 * once per picture, in `draw`. The thinking is in src/input/ (stick, buttons, labels, charge, tilt, steady) and has no page in it.
 */
import { BTN, isValidRoomCode, normaliseRoomCode } from '../net/protocol';
import type { HostMessage, HudMessage, Moment, PadAim, PadState, Possession } from '../net/protocol';
import { PeerPadTransport } from '../net/transport';
import { Thumbs, WireBits } from '../input/buttons';
import { SLIDE_MS, SWEET, fillTime, zoneOf } from '../input/charge';
import { BUTTON_NAMES, ButtonLabels } from '../input/labels';
import type { ButtonName } from '../input/labels';
import { ShotGesture } from '../input/shotgesture';
import { SteadyHold } from '../input/steady';
import { ThumbStick, arrowOf } from '../input/stick';
import { TiltProcessor, landscapeSideFromAngle } from '../input/tilt';
import type { Sensitivity } from '../input/tilt';
import { ICONS } from './icons';
import { fullscreenOffer, isIos, TIP_KEY, type PhoneFacts } from './install';
import { Joiner } from './joiner';
import type { JoinState } from './joiner';
import { chooseRoom, forgetRoom, saveRoom } from './memory';
import { PadAudio } from './sound';
import type { PadSound } from './sound';
import { isZoomed, setupZoomGuard } from './zoom';
import { LANG_KEY, W, applyStatic, setPadLang, startLang } from './words';

type MotionState = 'pending' | 'granted' | 'denied' | 'unsupported';

interface Settings {
  sensitivity: Sensitivity;
  tiltOn: boolean;
  sound: boolean;
  twistFlipped: boolean;
  /** "Lift the phone towards you" slows the player into close control. Off by default: the stick does that now. */
  liftClose: boolean;
  /** Which thumb has the stick. */
  stickSide: 'left' | 'right';
  buttonSize: 'normal' | 'large';
}

/** Where the stick sits at rest: this share of its own side of the screen, from the outer edge, and this share of the height. */
const STICK_HOME = { across: 0.6, down: 0.62 };
const BEAT_MS = 1000 / 60;
/** The steady beat skips a packet when one went out this recently. */
const BEAT_SKIP_MS = 12;
/** A moving stick sends at once, but not more often than this: some phones report a thumb 240 times a second. */
const STICK_GAP_MS = 7;
const TILT_PICTURE_MS = 3000;

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

// ------------------------------------------------------------------ settings

const SETTINGS_KEY = 'shoothabibi-pad-settings';
function loadSettings(): Settings {
  const d: Settings = { sensitivity: 'normal', tiltOn: true, sound: true, twistFlipped: false, liftClose: false, stickSide: 'left', buttonSize: 'normal' };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return { ...d, ...(JSON.parse(raw) as Partial<Settings>) };
  } catch {
    // ignore
  }
  return d;
}
const settings = loadSettings();
function saveSettings(): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore
  }
}

/** Stable id of this phone, so the same phone gets its player number back after a drop. */
function tabToken(): string {
  try {
    // localStorage, not sessionStorage: "close the tab and open the link again" must return the same phone to the same player.
    let t = localStorage.getItem('shoothabibi-token');
    if (!t) {
      t = Math.random().toString(36).slice(2) + Date.now().toString(36);
      localStorage.setItem('shoothabibi-token', t);
    }
    return t;
  } catch {
    return Math.random().toString(36).slice(2);
  }
}

// ------------------------------------------------------------------ state

const tilt = new TiltProcessor();
const steady = new SteadyHold();
const audio = new PadAudio();
const stick = new ThumbStick();
const thumbs = new Thumbs();
const wire = new WireBits();
const labels = new ButtonLabels();
/** Round 7, section F: the Shoot button's slide (up: chip; left or right: finesse curling that way). */
const gesture = new ShotGesture();
const joiner = new Joiner(new PeerPadTransport(), { t: 'hello', token: tabToken() }, () => performance.now());

/** localStorage, or nothing in private browsing: the remembered room and the dismissed tip. */
function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
// the room in the address (a scan, a link) wins; else the one this phone joined last, which it joins again by itself (src/pad/memory.ts)
const chosen = chooseRoom(location.search, storage());
let room = chosen.room;
let roomRemembered = chosen.remembered;
/** The computer answered and the phone is linked, but on iOS the motion question can only be asked from a tap: it waits for one. */
let waitingForStart = false;
let motionAsked = false;
let player = 0;
let motion: MotionState = 'pending';
let motionListening = false;
let calibrated = false;
let inPlay = false;
let menu = false;
/** The computer says the match is paused. */
let paused = false;
let pausedLine = '';
let seq = 0;
let aimSeq = 0;
let possession: Possession = 'attack';
let tiltValue = 0;
let rawTilt = 0;
/** A neutral angle has been taken. Until then the tilt says nothing (the first reading may come after the player has already tapped Ready). */
let neutralSet = false;
let lastTiltOut = { value: 0, rawTilt: 0, lateral: 0, pitch: 0, twist: 0 };
let steadyShare = 0;
let lastSent = -Infinity;
/** When each held button went down, and with which meaning; absent while it is up. */
const pressed = new Map<ButtonName, { at: number; mode: Possession }>();

// ------------------------------------------------------------------ screens

type Screen = 'connect' | 'calibrate' | 'full' | 'play';
const screens: readonly Screen[] = ['connect', 'calibrate', 'full', 'play'];
function show(name: Screen): void {
  for (const s of screens) $(s).classList.toggle('on', s === name);
  document.body.dataset.screen = name;
  inPlay = name === 'play';
  if (name !== 'play') letGo();
  if (name === 'calibrate') startSteady();
  if (name === 'play') layout();
}

/** "Paused", and nothing else, sits over the pad; `line` under it says why ("Player 2 paused", "Back in 3"). */
function overlay(text: string | null, line = ''): void {
  const el = $('overlayMsg');
  el.textContent = text ?? '';
  el.classList.toggle('on', text !== null);
  const l = $('overlayLine');
  l.textContent = text === null ? '' : line;
  l.classList.toggle('on', text !== null && line !== '');
}

/** A message from the computer that stays until it changes: "Tap Pass to kick off", "This match started without you". */
function note(text: string): void {
  const el = $('note');
  el.textContent = text;
  el.classList.toggle('on', text !== '');
}

/** Black or milk letters on a team colour. */
function inkOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 150 ? '#2A0B1C' : '#FFF6E4';
}

function setTeamColour(hex: string): void {
  const s = document.documentElement.style;
  s.setProperty('--team', hex);
  s.setProperty('--team-ink', inkOn(hex));
}

function welcomePlayer(n: number): void {
  player = n;
  // until the computer says more: the colours of the two test teams, and "Player 1"
  setTeamColour(n === 0 ? '#3b82f6' : '#ef4444');
  $('shirt').textContent = String(n + 1);
  whoNamed = false;
  $('who').textContent = W.play.player(n + 1);
  $('calNumber').textContent = String(n + 1);
}

/** What the computer says about this phone's player. Only what changed is in it. */
function onHud(m: HudMessage): void {
  if (m.colour) setTeamColour(m.colour);
  if (m.number !== undefined) $('shirt').textContent = String(m.number);
  if (m.lang) changeLang(m.lang);
  if (m.name !== undefined) {
    whoNamed = m.name !== '';
    $('who').textContent = m.name || W.play.player(player + 1);
  }
  if (m.stamina !== undefined) {
    const s = Math.min(100, Math.max(0, m.stamina));
    $('staminaFill').style.transform = `scaleX(${s / 100})`;
    $('stamina').classList.toggle('low', s <= 25);
    $('stamina').classList.add('on');
  }
  if (m.link !== undefined) $('link').dataset.bars = String(m.link);
  if (m.menu !== undefined && m.menu !== menu) setMenu(m.menu);
  if (m.moment) showMoment(m.moment, m.line);
  if (m.note !== undefined) note(m.note);
}

/** The name above the stamina is the player's own (from the computer), not the "Player 1" this page makes up. */
let whoNamed = false;
let momentTimer: number | undefined;
function showMoment(kind: Moment, line = ''): void {
  const el = $('moment');
  $('momentWord').textContent = W.moments[kind];
  $('momentLine').textContent = line;
  el.className = '';
  void el.offsetWidth; // start the animation again
  el.className = `on ${kind}`;
  audio.play(kind === 'goal' ? 'goal' : kind === 'yellow' || kind === 'red' ? 'card' : 'whistle');
  clearTimeout(momentTimer);
  momentTimer = window.setTimeout(() => (el.className = ''), kind === 'goal' ? 3200 : 2400);
}

/** The menu state: arrows on the stick's side, OK and Back on the other. The same stick and the same two bits go out. */
function setMenu(on: boolean): void {
  menu = on;
  document.body.classList.toggle('menu', on);
  letGo();
  layout();
}

// ------------------------------------------------------------------ the touch path: numbers in, a packet out

let stickId = -1;
/** Touch pointers only (a mouse has no touches to check against): where each was last, to find the ones Safari forgot to end. */
const touches = new Map<number, { x: number; y: number }>();
let seam = 0;
let cross = { x: 0, y: 0 };

const onStickSide = (x: number): boolean => (settings.stickSide === 'left' ? x < seam : x >= seam);
const linked = (): boolean => !!joiner.link?.open;

function sendNow(now: number): void {
  const link = joiner.link;
  if (!link?.open) return;
  link.sendState(currentState(now));
  lastSent = now;
}

function currentState(now: number): PadState {
  const useTilt = settings.tiltOn && motion === 'granted' && neutralSet;
  tiltValue = useTilt && !menu ? lastTiltOut.value : 0;
  // With "lift for close control" off, the phone sends sprint only; close control comes from how far the stick is pushed.
  if (!settings.liftClose && tiltValue < 0) tiltValue = 0;
  rawTilt = useTilt ? lastTiltOut.rawTilt : 0;
  return {
    seq: seq++ & 0xff,
    stickX: Math.round(stick.x * 127),
    stickY: Math.round(stick.y * 127),
    buttons: wire.bits,
    tilt: tiltValue,
    rawTilt,
    clock: Math.round(now) & 0xffff,
  };
}

/**
 * The aiming packet (Milestone 4, step 3): the tilt from the neutral set at pairing, for aiming a penalty or a free kick and for a
 * goalkeeper's dive. Sent beside the state while the motion is on; a phone without motion sends none (the stick aims then).
 */
function sendAim(now: number): void {
  if (!settings.tiltOn || motion !== 'granted' || !calibrated) return;
  const a: PadAim = { seq: aimSeq++ & 0xff, lateral: lastTiltOut.lateral, pitch: lastTiltOut.pitch, twist: lastTiltOut.twist, clock: Math.round(now) & 0xffff };
  joiner.link?.sendAim?.(a);
}

/** The buttons under the thumbs changed: the packet first, then the words, the sound and the light. */
function buttonsChanged(now: number): void {
  if (wire.update(thumbs.bits | gesture.bits(now), now)) {
    sendAim(now); // the computer strikes a free kick with the aim it has when Shoot is let go: make it the newest
    sendNow(now);
  }
  for (const n of BUTTON_NAMES) {
    const down = (thumbs.bits & BTN[n]) !== 0;
    const was = pressed.get(n);
    if (down && !was) {
      const mode = labels.modeOf(n);
      pressed.set(n, { at: now, mode });
      pressSound(n, mode);
    } else if (!down && was) {
      pressed.delete(n);
      releaseSound(n, was.mode, now - was.at);
    }
  }
  refreshLabels(now);
  redraw();
}

function pressSound(n: ButtonName, mode: Possession): void {
  if (menu) return audio.play(n === 'pass' ? 'ok' : 'back');
  if (mode === 'defence') return audio.play(({ pass: 'press', shoot: 'tick', through: 'switch', long: 'help' } satisfies Record<ButtonName, PadSound>)[n]);
  audio.play('tick');
  if (n === 'shoot') audio.charge(fillTime('shoot', 'attack'));
}

function releaseSound(n: ButtonName, mode: Possession, heldMs: number): void {
  if (n === 'shoot') audio.stopCharge();
  if (menu) return;
  if (mode === 'defence') {
    if (n === 'shoot' && heldMs < SLIDE_MS) audio.play('tackle');
    return;
  }
  audio.play(n === 'shoot' ? 'shot' : n, Math.min(1, heldMs / fillTime(n, mode)));
}

function refreshLabels(now: number): void {
  const before = labels.changes;
  const slidBefore = labels.text('shoot') === 'Slide';
  labels.refresh(thumbs.bits, now);
  if (labels.changes === before) return;
  if (!slidBefore && labels.text('shoot') === 'Slide') audio.play('slide');
  redraw();
}

function stickTo(x: number, y: number, now: number): void {
  if (menu) {
    const was = stick.x * 2 + stick.y;
    const a = arrowOf(x - cross.x, y - cross.y);
    stick.x = a.x;
    stick.y = a.y;
    if (a.x * 2 + a.y === was) return;
    if (a.x || a.y) audio.play('tick');
    sendNow(now);
  } else if (!stick.move(x, y)) {
    if (stick.held) redraw();
    return;
  } else if (now - lastSent >= STICK_GAP_MS) sendNow(now);
  redraw();
}

function onDown(e: PointerEvent): void {
  if (!inPlay || isZoomed() || (e.target as Element).closest?.('.ui')) return;
  const now = performance.now();
  const { pointerId: id, clientX: x, clientY: y } = e;
  if (e.pointerType === 'touch') touches.set(id, { x, y });
  if (onStickSide(x)) {
    if (stickId !== -1) return;
    stickId = id;
    if (menu) stickTo(x, y, now);
    else stick.down(x, y);
    redraw();
  } else {
    // Shoot with its attack meaning: the thumb stays Shoot wherever it slides, and the slide picks the shot (src/input/shotgesture.ts)
    if (thumbs.down(id, x, y) === BTN.shoot && !menu && labels.modeOf('shoot') === 'attack') gesture.begin(id, x, y);
    buttonsChanged(now);
  }
  hideTiltPicture();
}

function onMove(e: PointerEvent): void {
  const { pointerId: id, clientX: x, clientY: y } = e;
  const t = touches.get(id);
  if (t) {
    t.x = x;
    t.y = y;
  }
  if (id === stickId) stickTo(x, y, performance.now());
  else if (gesture.has(id)) {
    if (gesture.move(id, x, y)) {
      audio.play('tick'); // the thumb feels the shot change
      buttonsChanged(performance.now());
    }
  } else if (thumbs.has(id) && thumbs.move(id, x, y)) buttonsChanged(performance.now());
}

function lift(id: number): void {
  touches.delete(id);
  const now = performance.now();
  gesture.end(id, now);
  if (id === stickId) {
    stickId = -1;
    stick.up();
    sendNow(now);
    redraw();
  } else if (thumbs.up(id)) buttonsChanged(now);
}

/**
 * Safari sometimes takes a finger away without saying so (a notification pulled down, a system gesture). Every touch event carries
 * the list of the fingers that are really there, so any finger of ours that is not in it is let go.
 */
function reconcile(e: TouchEvent): void {
  if (touches.size <= e.touches.length) return;
  const left = new Set(touches.keys());
  for (const t of e.touches) {
    let best = -1;
    let bestD = Infinity;
    for (const id of left) {
      const p = touches.get(id)!;
      const d = Math.hypot(p.x - t.clientX, p.y - t.clientY);
      if (d < bestD) {
        bestD = d;
        best = id;
      }
    }
    left.delete(best);
  }
  for (const id of left) lift(id);
}

/** Everything up, now: the phone was put away, a call came in, the screen changed. */
function letGo(): void {
  const busy = stickId !== -1 || thumbs.bits !== 0 || wire.bits !== 0;
  touches.clear();
  thumbs.clear();
  gesture.clear();
  wire.clear();
  pressed.clear();
  stickId = -1;
  stick.up();
  audio.stopCharge();
  const now = performance.now();
  labels.refresh(0, now);
  if (busy) sendNow(now);
  redraw();
}

/** Sixty times a second, whatever the thumbs do. */
function beat(): void {
  const now = performance.now();
  const edge = wire.update(thumbs.bits | gesture.bits(now), now);
  if (edge || now - lastSent >= BEAT_SKIP_MS) {
    sendNow(now);
    if (linked()) sendAim(now);
  }
  refreshLabels(now);
  if (tiltValue !== drawn.tilt) redraw();
}

// ------------------------------------------------------------------ layout: measured when it changes, never in the touch path

const buttonEls: Record<ButtonName, HTMLElement> = { pass: $('bPass'), shoot: $('bShoot'), through: $('bThrough'), long: $('bLong') };
const sprintEl = $('sprintBtn');
let home = { x: 0, y: 0 };

function layout(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const left = settings.stickSide === 'left';
  document.body.classList.toggle('stick-right', !left);
  document.body.classList.toggle('big-buttons', settings.buttonSize === 'large');
  const stickW = $('stickZone').getBoundingClientRect().width || w / 2;
  seam = left ? stickW : w - stickW;
  home = { x: left ? stickW * STICK_HOME.across : w - stickW * STICK_HOME.across, y: h * STICK_HOME.down };
  stick.setScreen(w, h);
  const els = menu ? (['pass', 'shoot'] as const) : BUTTON_NAMES;
  const targets = els.map((n) => box(buttonEls[n], BTN[n]));
  if (!menu && sprintEl.classList.contains('show')) targets.push(box(sprintEl, BTN.sprint));
  thumbs.setTargets(targets);
  const c = $('arrows').getBoundingClientRect();
  cross = { x: c.left + c.width / 2, y: c.top + c.height / 2 };
  redraw();
}

function box(el: HTMLElement, bit: number) {
  const r = el.getBoundingClientRect();
  return { bit, left: r.left, top: r.top, right: r.right, bottom: r.bottom };
}

// ------------------------------------------------------------------ drawing: once per picture, only what changed

const baseEl = $('stickBase');
const knobEl = $('stickKnob');
const tiltFill = $('tiltFill');
const parts = Object.fromEntries(
  BUTTON_NAMES.map((n) => {
    const el = buttonEls[n];
    return [n, { el, icon: el.querySelector<HTMLElement>('.icon')!, word: el.querySelector<HTMLElement>('.word')!, fill: el.querySelector<SVGElement>('.fill')! }];
  }),
) as Record<ButtonName, { el: HTMLElement; icon: HTMLElement; word: HTMLElement; fill: SVGElement }>;
const drawn = { tilt: NaN, words: {} as Partial<Record<ButtonName, string>>, zone: 'fill' as string, dir: '' };
let drawing = 0;

function redraw(): void {
  if (!drawing) drawing = requestAnimationFrame(draw);
}

function draw(): void {
  drawing = 0;
  if (!inPlay) return;
  const now = performance.now();

  baseEl.classList.toggle('rest', !stick.held);
  knobEl.classList.toggle('rest', !stick.held);
  const bx = stick.held ? stick.baseX : home.x;
  const by = stick.held ? stick.baseY : home.y;
  baseEl.style.transform = `translate3d(${bx}px,${by}px,0)`;
  knobEl.style.transform = `translate3d(${bx + stick.knobX}px,${by + stick.knobY}px,0)`;
  if (menu) {
    const dir = stick.x > 0 ? 'right' : stick.x < 0 ? 'left' : stick.y > 0 ? 'up' : stick.y < 0 ? 'down' : '';
    if (dir !== drawn.dir) $('arrows').dataset.dir = drawn.dir = dir;
  }

  let more = false;
  for (const n of BUTTON_NAMES) {
    const p = parts[n];
    const word = menu ? (n === 'pass' ? 'OK' : 'Back') : (n === 'shoot' && gesture.word()) || labels.text(n);
    if (drawn.words[n] !== word) {
      drawn.words[n] = word;
      p.word.textContent = W.buttons[word] ?? word;
      p.icon.innerHTML = ICONS[word] ?? '';
      // Help held for half a second also brings the keeper off his line (CONTROL.keeperOutHold): the button says so
      p.el.dataset.hint = word === 'Help' ? W.play.helpHint : '';
    }
    p.el.classList.toggle('defence', !menu && labels.modeOf(n) === 'defence');
    p.el.classList.toggle('slide', word === 'Slide');
    // a finesse slid left bends the other way: its picture is mirrored
    if (n === 'shoot') p.icon.style.transform = word === 'Finesse' && gesture.zone === 'left' ? 'scaleX(-1)' : '';
    const hold = pressed.get(n);
    p.el.classList.toggle('down', !!hold);
    const full = hold && !menu ? fillTime(n, hold.mode) : 0;
    p.el.classList.toggle('charging', full > 0);
    if (hold && full > 0) {
      const share = Math.min(1, (now - hold.at) / full);
      p.fill.style.strokeDashoffset = String(100 - share * 100);
      if (n === 'shoot') {
        const zone = zoneOf(n, hold.mode, share);
        if (zone !== drawn.zone && zone === 'sweet') audio.play('sweet');
        p.el.dataset.zone = drawn.zone = zone;
      }
      if (share < 1) more = true;
    }
  }
  sprintEl.classList.toggle('down', (thumbs.bits & BTN.sprint) !== 0);

  if (tiltValue !== drawn.tilt) {
    drawn.tilt = tiltValue;
    const v = tiltValue / 127; // -1..1
    tiltFill.style.left = v >= 0 ? '50%' : `${50 + v * 50}%`;
    tiltFill.style.width = `${Math.abs(v) * 50}%`;
    tiltFill.classList.toggle('lift', v < 0);
    knobEl.style.setProperty('--run', String(Math.max(0, v)));
  }
  if (more) redraw();
}

// ------------------------------------------------------------------ motion

interface MotionApi {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

function onDeviceMotion(ev: DeviceMotionEvent): void {
  const g = ev.accelerationIncludingGravity;
  if (!g || g.x == null || g.y == null || g.z == null) {
    // No gravity data: this device or browser gives us no motion.
    if (motion === 'pending') setMotion('unsupported');
    return;
  }
  if (motion === 'pending' || motion === 'unsupported') setMotion('granted');
  const rr = ev.rotationRate;
  tilt.setRotation(rr?.beta, rr?.gamma, rr?.alpha);
  const out = tilt.update(g.x, g.y, g.z, performance.now());
  lastTiltOut = { value: out.value, rawTilt: out.rawTilt, lateral: out.aimLateral, pitch: out.aimPitch, twist: out.aimTwist };
  if (calibrated && !neutralSet) neutralSet = tilt.setNeutral().ok;
  if (out.feint !== 0 && settings.tiltOn && inPlay) {
    const dir = (settings.twistFlipped ? -out.feint : out.feint) as -1 | 1;
    joiner.link?.sendControl({ t: 'feint', dir });
  }
  if (document.body.dataset.screen === 'calibrate') watchSteady(out.flatness);
}

function startMotionListening(): void {
  if (motionListening) return;
  motionListening = true;
  window.addEventListener('devicemotion', onDeviceMotion);
}

function updateLandscapeSide(): void {
  const angle = screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 90;
  tilt.landscapeSide = landscapeSideFromAngle(angle);
}

function motionText(): string {
  return motion === 'denied' ? W.motion.denied : motion === 'unsupported' ? W.motion.unsupported : '';
}

function setMotion(s: MotionState): void {
  motion = s;
  $('motionHelp').textContent = motionText();
  applyTiltMode();
  refreshSettings();
  if (document.body.dataset.screen === 'calibrate') startSteady();
}

const usesTilt = (): boolean => settings.tiltOn && motion !== 'denied' && motion !== 'unsupported';

function applyTiltMode(): void {
  const useButton = !usesTilt();
  sprintEl.classList.toggle('show', useButton);
  document.body.classList.toggle('sprint-button', useButton);
  if (inPlay) layout();
}

// ------------------------------------------------------------------ joining

/** What the message on the first screen says, kept as a way to say it so a change of language can say it again. */
let connectSay: (() => string) | null = null;
function connectMsg(text: () => string, warn = false): void {
  connectSay = text;
  const el = $('connectMsg');
  el.textContent = text();
  el.classList.toggle('warn', warn);
}

/** The tap handler. The first calls must happen before any await, or Safari refuses them. */
function onConnectTap(): void {
  motionAsked = true;
  // 1. Motion permission (iOS 13+). Keep the promise, await it later.
  const dme = (window as unknown as { DeviceMotionEvent?: MotionApi }).DeviceMotionEvent;
  const permission: Promise<'granted' | 'denied'> | null =
    motion !== 'granted' && dme && typeof dme.requestPermission === 'function' ? dme.requestPermission() : null;
  // 2. Sound, and the screen kept awake.
  audio.wake();
  keepAwake();
  // 3. Everything else, asynchronously.
  void connectFlow(permission);
}

async function connectFlow(permission: Promise<'granted' | 'denied'> | null): Promise<void> {
  const typed = $<HTMLInputElement>('roomInput');
  if ($('roomRow').style.display === 'block') room = normaliseRoomCode(typed.value);
  if (!isValidRoomCode(room)) {
    connectMsg(() => W.connect.typeLetters, true);
    return;
  }
  typed.blur();
  // the link does not wait for the answer about motion: the two run side by side (a phone that joined by itself is linked already)
  if (joiner.state.s !== 'live') joiner.join(room);
  const go = () => {
    // a phone that joined by itself and waited for this tap goes on to its first screen now
    if (waitingForStart) {
      waitingForStart = false;
      show('calibrate');
    }
  };
  if (motion === 'granted') return go();
  let allowed = true;
  if (permission) allowed = (await permission.catch(() => 'denied')) === 'granted';
  if (!allowed) {
    setMotion('denied');
    return go();
  }
  beginMotion();
  go();
}

/** The sensor is listened to; it may take a moment to deliver its first sample, and a later one can still upgrade the state. */
function beginMotion(): void {
  startMotionListening();
  setMotion('pending');
  window.setTimeout(() => {
    if (motion === 'pending') setMotion('unsupported');
  }, 1500);
}

let lostGone = false;
function showLost(): void {
  $('lostHead').textContent = lostGone ? W.play.goneHead : W.play.lostHead;
  $('lostText').textContent = lostGone ? W.play.goneBody : W.play.lostBody;
  $('retryBtn').textContent = lostGone ? W.play.join : W.connect.tryAgain;
}

/** Needs a tap to ask about motion (iOS 13 and later): the join may happen by itself, the question may not. */
const motionNeedsTap = (): boolean => typeof (window as unknown as { DeviceMotionEvent?: MotionApi }).DeviceMotionEvent?.requestPermission === 'function';

/** Opened with a remembered game: join it now, with no tap and no scan (the motion question waits for a tap where the phone insists on one). */
function autoJoin(): void {
  if (!roomRemembered || !isValidRoomCode(room)) return;
  connectMsg(() => W.connect.joining);
  keepAwake(); // joining without a tap skips the one place that asks for it
  if (!motionNeedsTap()) beginMotion();
  joiner.join(room);
}

function onJoinState(s: JoinState): void {
  const btn = $<HTMLButtonElement>('connectBtn');
  btn.disabled = s.s === 'looking' || s.s === 'live';
  const lost = s.s === 'lost';
  document.body.classList.toggle('lost', lost);
  $('lostChip').classList.toggle('on', lost && !s.long);
  $('lostCard').classList.toggle('on', lost && s.long);
  // the computer started a new game with a new code: say so, and let him type the new letters (finding 2)
  const gone = lost && s.gone === true;
  $('lostCard').classList.toggle('gone', gone);
  lostGone = gone;
  showLost();
  if (lost) closeSettings(false);
  if (lost) $('link').dataset.bars = '0';
  if (s.s === 'looking') connectMsg(() => (s.slow ? W.connect.lookingSlow : W.connect.looking));
  if (s.s === 'failed') {
    btn.textContent = W.connect.tryAgain;
    btn.disabled = s.retrying === true;
    connectMsg(() => W.connect.trouble[s.why], true);
    // a wrong code can be typed afresh (the room label and "another game?" make way for the field, so the screen is not too tall)
    if (s.why === 'room') {
      $('roomRow').style.display = 'block';
      $('roomLabel').textContent = '';
      $('changeRoom').hidden = true;
    }
  }
}

function onHostMessage(m: HostMessage): void {
  switch (m.t) {
    case 'welcome':
      saveRoom(storage(), room); // joined: the next time this page opens, it joins this game by itself
      welcomePlayer(m.player);
      overlay(null);
      note('');
      closeSettings(false);
      if (menu) setMenu(false);
      // straight back to play: the computer counts a phone as ready only once it says so on this link, so say it again
      if (m.reconnect && calibrated) {
        show('play');
        joiner.link?.sendControl({ t: 'calibrated' });
      } else if (!motionAsked && motionNeedsTap()) {
        // joined by itself: iOS only takes the motion question from a tap, so the first screen waits for one (the Play button, now "Start")
        waitingForStart = true;
        show('connect');
        const btn = $<HTMLButtonElement>('connectBtn');
        btn.disabled = false;
        btn.textContent = W.connect.start;
        connectMsg(() => W.connect.connectedTapStart);
      } else show('calibrate');
      break;
    case 'full':
      joiner.leave();
      show('full');
      break;
    case 'ping':
      joiner.link?.sendControl({ t: 'pong', id: m.id });
      break;
    case 'possession':
      possession = m.v;
      labels.setMode(possession, thumbs.bits, performance.now());
      redraw();
      break;
    case 'pause':
      paused = m.paused;
      pausedLine = m.line ?? '';
      overlay(m.paused ? W.play.paused : null, pausedLine);
      break;
    case 'hud':
      onHud(m);
      break;
  }
}

let awake: { addEventListener: (n: 'release', f: () => void) => void } | null = null;
/** The screen stays on. The system takes this back whenever the page is hidden, so it is asked for again. */
function keepAwake(): void {
  const nav = navigator as unknown as { wakeLock?: { request: (t: 'screen') => Promise<NonNullable<typeof awake>> } };
  if (awake || document.visibilityState !== 'visible') return;
  nav.wakeLock
    ?.request('screen')
    .then((w) => {
      awake = w;
      w.addEventListener('release', () => (awake = null));
    })
    .catch(() => {}); // not available or refused: not fatal
}

// ------------------------------------------------------------------ calibrate

function startSteady(): void {
  steady.reset();
  setSteady(0);
  const tilts = usesTilt();
  $('calibrate').classList.toggle('no-tilt', !tilts);
  calTitleKey = tilts ? 'hold' : 'readyQ';
  $('calTitle').textContent = W.calibrate[calTitleKey];
  calMsg(tilts ? 'still' : 'noTilt');
}

let calTitleKey: 'hold' | 'readyQ' = 'hold';
let calKey: 'still' | 'noTilt' | 'upright' = 'still';
function calMsg(key: typeof calKey, warn = false): void {
  calKey = key;
  $('calMsg').textContent = W.calibrate[key];
  $('calMsg').classList.toggle('warn', warn);
}

function setSteady(share: number): void {
  steadyShare = share;
  $('steadyFill').style.strokeDashoffset = String(100 - share * 100);
}

/** Held still long enough, that angle becomes neutral by itself. */
function watchSteady(angle: number): void {
  if (!usesTilt()) return;
  // still upright in the hand: neutral, and which way is sideways, can only be taken the way the phone will be held
  if (window.innerHeight > window.innerWidth) return steady.reset();
  if (angle > tilt.config.maxNeutral) {
    steady.reset();
    setSteady(0);
    calMsg('upright', true);
    return;
  }
  const share = steady.update(angle, performance.now());
  if (Math.abs(share - steadyShare) > 0.01 || share === 1) setSteady(share);
  if (share > 0.1) calMsg('still');
  if (share === 1) onSetTap();
}

function onSetTap(): void {
  if (settings.tiltOn && motion === 'granted' && tilt.ready) {
    if (!tilt.setNeutral().ok) {
      calMsg('upright', true);
      steady.reset();
      return;
    }
    neutralSet = true;
  }
  const first = !calibrated && !pictureShown;
  calibrated = true;
  joiner.link?.sendControl({ t: 'calibrated' });
  audio.play('ok');
  show('play');
  if (first && settings.tiltOn && motion === 'granted') showTiltPicture();
}

// ---- the three-second picture of how tilting sprints. The pad under it is already alive; the first touch puts it away.

let pictureShown = false;
let pictureTimer: number | undefined;
function showTiltPicture(): void {
  pictureShown = true;
  $('tiltShow').classList.add('on');
  pictureTimer = window.setTimeout(hideTiltPicture, TILT_PICTURE_MS);
}
function hideTiltPicture(): void {
  if (pictureTimer === undefined) return;
  clearTimeout(pictureTimer);
  pictureTimer = undefined;
  $('tiltShow').classList.remove('on');
}

// ------------------------------------------------------------------ taps

/**
 * A tap on `el`, from pointer events. The play screen cancels `touchstart`, which stops the browser from
 * making a `click`, so every control there listens to `pointerup` instead. The press must also have started on the same element.
 */
function onTap(el: HTMLElement, fn: (target: HTMLElement) => void): void {
  let armed: { id: number; target: EventTarget | null } | null = null;
  el.addEventListener('pointerdown', (e) => {
    armed = { id: e.pointerId, target: e.target };
  });
  el.addEventListener('pointercancel', () => {
    armed = null;
  });
  el.addEventListener('pointerup', (e) => {
    const a = armed;
    armed = null;
    if (a && a.id === e.pointerId && a.target === e.target && e.target instanceof Element) fn((e.target.closest('button') ?? el) as HTMLElement);
  });
}

// ------------------------------------------------------------------ settings UI

function setupSettings(): void {
  const panel = $('settings');
  const segs: Record<string, { get: () => string; set: (v: string) => void }> = {
    sensSeg: { get: () => settings.sensitivity, set: (v) => (settings.sensitivity = v as Sensitivity) },
    tiltSeg: { get: () => (settings.tiltOn ? 'on' : 'off'), set: (v) => (settings.tiltOn = v === 'on') },
    liftSeg: { get: () => (settings.liftClose ? 'on' : 'off'), set: (v) => (settings.liftClose = v === 'on') },
    soundSeg: { get: () => (settings.sound ? 'on' : 'off'), set: (v) => (settings.sound = v === 'on') },
    twistSeg: { get: () => (settings.twistFlipped ? 'flipped' : 'normal'), set: (v) => (settings.twistFlipped = v === 'flipped') },
    handSeg: { get: () => settings.stickSide, set: (v) => (settings.stickSide = v as Settings['stickSide']) },
    sizeSeg: { get: () => settings.buttonSize, set: (v) => (settings.buttonSize = v as Settings['buttonSize']) },
  };
  const refresh = () => {
    // a phone that gives no tilt cannot sprint by tilting: the choice shows Button, Tilt is greyed, and the label says why
    const noTilt = motion === 'denied' || motion === 'unsupported';
    for (const [id, s] of Object.entries(segs))
      for (const b of $(id).querySelectorAll('button')) {
        const off = id === 'tiltSeg' && noTilt;
        b.classList.toggle('on', off ? b.dataset.v === 'off' : b.dataset.v === s.get());
        b.disabled = off && b.dataset.v === 'on';
      }
    $('tiltWhy').textContent = noTilt ? (motion === 'denied' ? W.motion.whyDenied : W.motion.whyNone) : '';
    tilt.sensitivity = settings.sensitivity;
    audio.on = settings.sound;
    applyTiltMode();
    layout();
  };
  for (const [id, s] of Object.entries(segs)) {
    onTap($(id), (t) => {
      if (!t.dataset.v) return;
      s.set(t.dataset.v);
      saveSettings();
      refresh();
      audio.play('tick');
    });
  }
  onTap($('gearBtn'), () => {
    letGo();
    refresh();
    panel.classList.add('on');
    // the match waits while the settings are open (finding 10); the computer decides whether it is a match being played
    if (inPlay) joiner.link?.sendControl({ t: 'gear', open: true });
  });
  onTap($('closeSettings'), () => closeSettings(true));
  refreshSettings = refresh;
  refresh();
}

let refreshSettings: () => void = () => {};

/** The settings panel closes (Done, or the link changed under it). `tell`: the computer is told, so the match goes on. */
function closeSettings(tell: boolean): void {
  const panel = $('settings');
  if (!panel.classList.contains('on')) return;
  panel.classList.remove('on');
  if (tell) joiner.link?.sendControl({ t: 'gear', open: false });
}

// ------------------------------------------------------------------ full screen, and the remembered game

function phoneFacts(): PhoneFacts {
  const d = document as Document & { webkitFullscreenEnabled?: boolean };
  const mq = (q: string): boolean => typeof matchMedia === 'function' && matchMedia(q).matches;
  return {
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints,
    standalone: (navigator as unknown as { standalone?: boolean }).standalone === true || mq('(display-mode: standalone)') || mq('(display-mode: fullscreen)'),
    canFullscreen: (d.fullscreenEnabled ?? d.webkitFullscreenEnabled) === true && typeof document.documentElement.requestFullscreen === 'function',
  };
}

/** The real Fullscreen API where there is one (Android Chrome, an iPad); a tip about Add to Home Screen where there is not (an iPhone's Safari). */
function setupFullscreen(): void {
  const facts = phoneFacts();
  const offer = fullscreenOffer(facts);
  const store = storage();
  if (offer === 'button') {
    const words = (): string => (document.fullscreenElement ? W.connect.leaveFullscreen : W.connect.fullscreen);
    const toggle = (): void => {
      if (document.fullscreenElement) void document.exitFullscreen();
      else {
        void document.documentElement.requestFullscreen({ navigationUI: 'hide' }).then(
          () => void screen.orientation?.lock?.('landscape').catch(() => {}), // a phone that cannot lock keeps the rotate prompt
          () => {},
        );
      }
    };
    const connectBtn = $('fsConnect');
    connectBtn.hidden = false;
    connectBtn.textContent = words();
    connectBtn.addEventListener('click', toggle);
    const playBtn = $('fsPlay');
    playBtn.hidden = false;
    onTap(playBtn, toggle);
    document.addEventListener('fullscreenchange', () => {
      connectBtn.textContent = words();
      playBtn.classList.toggle('on', !!document.fullscreenElement);
      layout();
    });
  } else if (offer === 'tip' && isIos(facts)) {
    let dismissed = false;
    try {
      dismissed = store?.getItem(TIP_KEY) === '1';
    } catch {
      // not remembered
    }
    if (!dismissed) {
      $('installTip').hidden = false;
      $('tipClose').addEventListener('click', () => {
        $('installTip').hidden = true;
        try {
          store?.setItem(TIP_KEY, '1');
        } catch {
          // not remembered
        }
      });
    }
  }
}

/** "Another game? Type its letters": forgets the remembered room and shows the field. */
function setupRoomChoice(): void {
  const change = $('changeRoom');
  change.hidden = !roomRemembered;
  change.addEventListener('click', () => {
    joiner.leave();
    waitingForStart = false;
    roomRemembered = false;
    forgetRoom(storage());
    room = '';
    $('roomLabel').textContent = '';
    $('roomRow').style.display = 'block';
    change.hidden = true;
    const btn = $<HTMLButtonElement>('connectBtn');
    btn.disabled = false;
    btn.textContent = W.connect.play;
    connectMsg(() => W.connect.typeLetters);
    show('connect');
  });
}

// ------------------------------------------------------------------ boot

function setupTouch(): void {
  const play = $('play');
  play.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  // Chrome hands over pointermove once per picture; this one comes as soon as the glass reports it. Safari does not have it.
  if ('onpointerrawupdate' in window) window.addEventListener('pointerrawupdate', onMove as EventListener);
  window.addEventListener('pointerup', (e) => {
    lift(e.pointerId);
    audio.wake(); // a lifted finger is what Safari accepts as a reason to make sound, also after a phone call
  });
  window.addEventListener('pointercancel', (e) => lift(e.pointerId));
  for (const ev of ['touchstart', 'touchend', 'touchcancel'] as const) window.addEventListener(ev, reconcile, { passive: true });
  // put away, called, covered: nothing may stay pressed
  window.addEventListener('blur', letGo);
  window.addEventListener('pagehide', letGo);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return letGo();
    keepAwake();
    joiner.woke();
  });
}

// ------------------------------------------------------------------ language

/** The phone starts in the language it kept, else its browser's; the computer's own (in its hud) overrides it and is kept for next time. */
function initLang(): void {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(LANG_KEY);
  } catch {
    // no storage: the browser's language, every visit
  }
  setPadLang(startLang(stored, navigator.languages));
  applyStatic();
  refreshWords();
}

function changeLang(lang: 'en' | 'ar'): void {
  if (!setPadLang(lang)) return;
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    // not kept: the computer says it again on the next visit
  }
  applyStatic();
  refreshWords();
}

/** Everything the page wrote with words of its own is written again in the language now in use. */
function refreshWords(): void {
  if (!whoNamed) $('who').textContent = W.play.player(player + 1);
  if (isValidRoomCode(room)) $('roomLabel').textContent = W.connect.room(room);
  if (connectSay) connectMsg(connectSay, $('connectMsg').classList.contains('warn'));
  else $('connectMsg').textContent = W.connect.intro;
  $('motionHelp').textContent = motionText();
  $('calTitle').textContent = W.calibrate[calTitleKey];
  $('calMsg').textContent = W.calibrate[calKey];
  showLost();
  if (paused) overlay(W.play.paused, pausedLine);
  drawn.words = {};
  refreshSettings();
  redraw();
}

function boot(): void {
  setupZoomGuard(() => inPlay);
  document.body.dataset.screen = 'connect';

  initLang();
  if (isValidRoomCode(room)) $('roomLabel').textContent = W.connect.room(room);
  else $('roomRow').style.display = 'block';

  joiner.onState = onJoinState;
  joiner.onMessage = onHostMessage;
  setupRoomChoice();
  setupFullscreen();
  if (typeof (window as unknown as { DeviceMotionEvent?: MotionApi }).DeviceMotionEvent?.requestPermission === 'function')
    connectMsg(() => W.connect.motionAsk);
  // Play stays a plain `click`: the motion permission call must be made synchronously inside this handler,
  // and it is the handler that is proven on the iPhone. The earlier screens do not cancel touchstart, so click works.
  $('connectBtn').addEventListener('click', onConnectTap);
  $('fullBtn').addEventListener('click', () => {
    show('connect');
    onConnectTap();
  });
  onTap($('setBtn'), onSetTap);
  onTap($('recalBtn'), () => show('calibrate'));
  onTap($('pauseBtn'), () => joiner.link?.sendControl({ t: 'pause' }));
  onTap($('retryBtn'), () => {
    const typed = normaliseRoomCode($<HTMLInputElement>('newRoomInput').value);
    if ($('lostCard').classList.contains('gone') && isValidRoomCode(typed)) {
      room = typed;
      $('roomLabel').textContent = W.connect.room(room);
      try {
        history.replaceState(null, '', `${location.pathname}?room=${room}`);
      } catch {
        // not allowed here: the address keeps the old code, nothing else changes
      }
      $<HTMLInputElement>('newRoomInput').blur();
    }
    joiner.join(room);
  });

  // the sweet zone is drawn from the same numbers that judge it
  buttonEls.shoot.querySelector<SVGElement>('.sweet')!.style.strokeDasharray = `0 ${SWEET.from * 100} ${(SWEET.to - SWEET.from) * 100} 100`;
  setupTouch();
  setupSettings();
  updateLandscapeSide();
  const turned = () => {
    updateLandscapeSide();
    layout();
  };
  window.addEventListener('resize', turned);
  window.addEventListener('orientationchange', () => {
    letGo();
    turned();
  });
  screen.orientation?.addEventListener?.('change', turned);
  window.setInterval(beat, BEAT_MS);
  window.setInterval(() => {
    if (document.visibilityState === 'visible') joiner.check();
  }, 1000);
  autoJoin();

  // For the headless tests and for debugging on the phone.
  (window as unknown as { __pad: unknown }).__pad = {
    get state() {
      return {
        player,
        motion,
        calibrated,
        room,
        roomRemembered,
        waitingForStart,
        standalone: phoneFacts().standalone,
        fullscreenOffer: fullscreenOffer(phoneFacts()),
        linkOpen: linked(),
        channel: joiner.link?.channelKind ?? 'none',
        join: joiner.state.s,
        stick: { x: stick.x, y: stick.y },
        buttons: thumbs.bits,
        wire: wire.bits,
        fingers: touches.size,
        tilt: tiltValue,
        rawTilt,
        neutral: tilt.neutral,
        flatness: tilt.flatness,
        possession,
        words: BUTTON_NAMES.map((n) => labels.text(n)),
        menu,
        charging: audio.charging,
        zoomMessage: isZoomed(),
        liftClose: settings.liftClose,
        paused,
        note: $('note').textContent,
        overlayLine: $('overlayLine').textContent,
        settingsOpen: $('settings').classList.contains('on'),
        lastError: joiner.lastError,
        lost: joiner.state.s === 'lost' ? (joiner.state.gone ? 'gone' : joiner.state.long ? 'long' : 'short') : '',
      };
    },
  };
}

boot();
