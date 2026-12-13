/**
 * The phone page: connect, calibrate, stick, buttons, tilt, sounds, settings.
 */
import { isValidRoomCode, normaliseRoomCode } from '../net/protocol';
import type { HostMessage, PadAim, PadState, Possession } from '../net/protocol';
import { PeerPadTransport } from '../net/transport';
import type { PadLink } from '../net/transport';
import { TiltProcessor, landscapeSideFromAngle } from '../input/tilt';
import type { Sensitivity } from '../input/tilt';
import { ButtonLabels } from '../input/labels';

type MotionState = 'pending' | 'granted' | 'denied' | 'unsupported';

interface Settings {
  sensitivity: Sensitivity;
  tiltOn: boolean;
  sound: boolean;
  twistFlipped: boolean;
  /** "Lift the phone towards you" slows the player into close control. Off by default: the stick does that now. */
  liftClose: boolean;
}

const STICK_RADIUS = 60;
/** Where the stick sits at rest, as a share of the screen. */
const STICK_HOME = { x: 0.3, y: 0.62 };
const DOUBLE_TAP_MS = 350;
const SEND_INTERVAL_MS = 1000 / 60;

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

// ------------------------------------------------------------------ settings

const SETTINGS_KEY = 'shoothabibi-pad-settings';
function loadSettings(): Settings {
  const d: Settings = { sensitivity: 'normal', tiltOn: true, sound: true, twistFlipped: false, liftClose: false };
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
const token = tabToken();

// ------------------------------------------------------------------ app state

const tilt = new TiltProcessor();
let link: PadLink | null = null;
let room = normaliseRoomCode(new URLSearchParams(location.search).get('room') ?? '');
let player = 0;
let motion: MotionState = 'pending';
let motionListening = false;
let calibrated = false;
let inPlay = false;
let reconnecting = false;
let seq = 0;
let aimSeq = 0;
let possession: Possession = 'attack';
const labels = new ButtonLabels();
/** The big screen shows a menu: the stick moves the focus, Pass is OK and Shoot is Back. */
let menuOn = false;
let tiltValue = 0;
let rawTilt = 0;
let lastTiltOut = { value: 0, rawTilt: 0, lateral: 0, pitch: 0, twist: 0 };
const stick = { x: 0, y: 0 };
let buttons = 0;
let audioCtx: AudioContext | null = null;
let wakeLock: { release: () => Promise<void> } | null = null;
let sendTimer: number | undefined;

// ------------------------------------------------------------------ screens

const screens = ['connect', 'calibrate', 'full', 'play'] as const;
function show(name: (typeof screens)[number]): void {
  for (const s of screens) $(s).classList.toggle('on', s === name);
  inPlay = name === 'play';
}

function setPlayerBadges(): void {
  for (const id of ['calBadge', 'playerTag']) {
    const el = $(id);
    el.textContent = `Player ${player + 1}`;
    el.classList.toggle('p2', player === 1);
  }
}

function overlay(text: string | null): void {
  const el = $('overlayMsg');
  el.textContent = text ?? '';
  el.classList.toggle('on', text !== null);
  el.classList.toggle('paused', text === 'Paused');
}

// ------------------------------------------------------------------ sound

function ensureAudio(): void {
  if (!audioCtx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctor) audioCtx = new Ctor();
  }
  if (audioCtx && audioCtx.state !== 'running') void audioCtx.resume();
}

/** A 15 ms click. iPhone cannot vibrate, so every press gets a sound and a flash. */
function click(): void {
  if (!settings.sound || !audioCtx || audioCtx.state !== 'running') return;
  const t = audioCtx.currentTime;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = 'square';
  osc.frequency.value = 1400;
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.25, t + 0.002);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.015);
  osc.connect(gain).connect(audioCtx.destination);
  osc.start(t);
  osc.stop(t + 0.02);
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
  if (out.feint !== 0 && settings.tiltOn && inPlay) {
    const dir = (settings.twistFlipped ? -out.feint : out.feint) as -1 | 1;
    link?.sendControl({ t: 'feint', dir });
  }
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

function setMotion(s: MotionState): void {
  motion = s;
  const help = $('motionHelp');
  const note = $('motionNote');
  let text = '';
  if (s === 'denied') {
    text =
      'Motion was not allowed. The controller still works with a Sprint button. To allow motion again, close this tab and open the link again, or clear this site in Settings > Safari > Advanced > Website Data.';
  } else if (s === 'unsupported') {
    text = 'This phone or browser gives no motion data. The controller works with a Sprint button.';
  }
  help.textContent = text;
  note.textContent = s === 'denied' ? 'No motion: use Sprint' : s === 'unsupported' ? 'No motion data' : '';
  applyTiltMode();
}

function applyTiltMode(): void {
  const useButton = !settings.tiltOn || motion === 'denied' || motion === 'unsupported';
  $('sprintBtn').classList.toggle('show', useButton);
  document.body.classList.toggle('sprint-button', useButton);
}

// ------------------------------------------------------------------ connect

function connectMsg(text: string, warn = false): void {
  const el = $('connectMsg');
  el.textContent = text;
  el.classList.toggle('warn', warn);
}

/** The tap handler. The first two calls must happen before any await, or Safari refuses them. */
function onConnectTap(): void {
  // 1. Motion permission (iOS 13+). Keep the promise, await it later.
  const dme = (window as unknown as { DeviceMotionEvent?: MotionApi }).DeviceMotionEvent;
  const permission: Promise<'granted' | 'denied'> | null =
    dme && typeof dme.requestPermission === 'function' ? dme.requestPermission() : null;
  // 2. Audio.
  ensureAudio();
  // 3. Everything else, asynchronously.
  void connectFlow(permission);
}

async function connectFlow(permission: Promise<'granted' | 'denied'> | null): Promise<void> {
  const btn = $<HTMLButtonElement>('connectBtn');
  btn.disabled = true;
  if (!room) {
    room = normaliseRoomCode($<HTMLInputElement>('roomInput').value);
  }
  if (!isValidRoomCode(room)) {
    connectMsg('Type the 4 letters from the computer screen.', true);
    btn.disabled = false;
    return;
  }

  // Motion
  if (permission) {
    let result: 'granted' | 'denied' = 'denied';
    try {
      result = await permission;
    } catch {
      result = 'denied';
    }
    if (result === 'granted') {
      startMotionListening();
      setMotion('pending');
      void settleMotion();
    } else {
      setMotion('denied');
    }
  } else {
    startMotionListening();
    setMotion('pending');
    void settleMotion();
  }

  // Wake lock
  try {
    const nav = navigator as unknown as { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
    if (nav.wakeLock) wakeLock = await nav.wakeLock.request('screen');
  } catch {
    // not available or refused: not fatal
  }

  connectMsg('Connecting to the computer...');
  await openLink(false);
  btn.disabled = false;
}

/** Gives the sensor a moment to deliver its first sample. Later samples can still upgrade the state. */
async function settleMotion(): Promise<void> {
  await new Promise((r) => setTimeout(r, 1500));
  if (motion === 'pending') setMotion('unsupported');
}

async function openLink(isReconnect: boolean): Promise<void> {
  try {
    const l = await new PeerPadTransport().connect(room, { t: 'hello', token });
    link = l;
    l.onMessage = onHostMessage;
    l.onClose = onLinkClosed;
    startSending();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (isReconnect) {
      setTimeout(() => void openLink(true), 2000);
    } else {
      connectMsg(message, true);
    }
  }
}

function onLinkClosed(): void {
  if (reconnecting) return;
  link = null;
  stopSending();
  if (!inPlay && !$('calibrate').classList.contains('on')) return;
  reconnecting = true;
  overlay('Connection lost. Reconnecting...');
  void (async () => {
    // keep trying until a link opens
    while (!link) {
      try {
        const l = await new PeerPadTransport().connect(room, { t: 'hello', token });
        link = l;
        l.onMessage = onHostMessage;
        l.onClose = onLinkClosed;
        startSending();
      } catch {
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
    reconnecting = false;
  })();
}

function onHostMessage(m: HostMessage): void {
  switch (m.t) {
    case 'welcome':
      player = m.player;
      setMenuOn(false); // a computer with a menu open says so right after this
      setPlayerBadges();
      overlay(null);
      if (m.reconnect && calibrated) {
        show('play');
      } else {
        $('calMsg').textContent = '';
        show('calibrate');
      }
      break;
    case 'full':
      show('full');
      link?.close();
      link = null;
      stopSending();
      break;
    case 'ping':
      link?.sendControl({ t: 'pong', id: m.id });
      break;
    case 'possession':
      possession = m.v;
      labels.setMode(possession, buttons);
      applyLabels();
      break;
    case 'pause':
      overlay(m.paused ? 'Paused' : null);
      break;
    case 'menu':
      setMenuOn(m.on);
      break;
  }
}

function setMenuOn(on: boolean): void {
  menuOn = on;
  document.body.classList.toggle('menu', on);
  applyLabels();
}

/** The words on the buttons: the host's settled mode, but a button under a thumb keeps the words it was pressed with. */
function applyLabels(): void {
  $('bPass').textContent = menuOn ? 'OK' : labels.text('pass');
  $('bShoot').textContent = menuOn ? 'Back' : labels.text('shoot');
  $('bThrough').textContent = labels.text('through');
  $('bLong').textContent = labels.text('long');
}

// ------------------------------------------------------------------ calibrate

function onSetTap(): void {
  const msg = $('calMsg');
  if (settings.tiltOn && motion === 'granted' && tilt.ready) {
    const r = tilt.setNeutral();
    if (!r.ok) {
      msg.textContent = 'Hold it a little more upright, then tap Set again.';
      msg.classList.add('warn');
      return;
    }
  }
  msg.classList.remove('warn');
  calibrated = true;
  link?.sendControl({ t: 'calibrated' });
  show('play');
}

// ------------------------------------------------------------------ sending

function currentState(): PadState {
  const useTilt = settings.tiltOn && motion === 'granted';
  tiltValue = useTilt ? lastTiltOut.value : 0;
  // With "lift for close control" off, the phone sends sprint only; close control comes from how far the stick is pushed.
  if (!settings.liftClose && tiltValue < 0) tiltValue = 0;
  rawTilt = useTilt ? lastTiltOut.rawTilt : 0;
  return {
    seq: seq++ & 0xff,
    stickX: Math.round(stick.x * 127),
    stickY: Math.round(stick.y * 127),
    buttons,
    tilt: tiltValue,
    rawTilt,
    clock: Math.round(performance.now()) & 0xffff,
  };
}

/**
 * The aiming packet (Milestone 4, step 3): the tilt from the neutral set at pairing, for aiming a penalty or a free kick and for a
 * goalkeeper's dive. Sent beside every state packet while the motion is on; a phone without motion sends none (the stick aims then).
 */
function currentAim(): PadAim {
  return { seq: aimSeq++ & 0xff, lateral: lastTiltOut.lateral, pitch: lastTiltOut.pitch, twist: lastTiltOut.twist, clock: Math.round(performance.now()) & 0xffff };
}

function startSending(): void {
  if (sendTimer !== undefined) return;
  sendTimer = window.setInterval(() => {
    if (!link || !link.open) return;
    link.sendState(currentState());
    if (settings.tiltOn && motion === 'granted' && calibrated) link.sendAim?.(currentAim());
    updateTiltBar();
  }, SEND_INTERVAL_MS);
}

function stopSending(): void {
  if (sendTimer !== undefined) {
    clearInterval(sendTimer);
    sendTimer = undefined;
  }
}

function updateTiltBar(): void {
  const fill = $('tiltFill');
  const v = tiltValue / 127; // -1..1
  fill.style.left = v >= 0 ? '50%' : `${50 + v * 50}%`;
  fill.style.width = `${Math.abs(v) * 50}%`;
  fill.style.background = v >= 0 ? 'var(--accent)' : 'var(--warn)';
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
    if (a && a.id === e.pointerId && a.target === e.target && e.target instanceof HTMLElement) fn(e.target);
  });
}

// ------------------------------------------------------------------ touch: stick

function setupStick(): void {
  const zone = $('stickZone');
  const base = $('stickBase');
  const knob = $('stickKnob');
  let id = -1;
  let ox = 0;
  let oy = 0;

  const put = (el: HTMLElement, x: number, y: number) => {
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
  };
  /** At rest: base at its home position, knob in the middle of it. */
  const goHome = (animate: boolean) => {
    base.classList.toggle('rest', animate);
    knob.classList.toggle('rest', animate);
    const hx = window.innerWidth * STICK_HOME.x;
    const hy = window.innerHeight * STICK_HOME.y;
    put(base, hx, hy);
    put(knob, hx, hy);
  };

  const move = (e: PointerEvent) => {
    let dx = e.clientX - ox;
    let dy = e.clientY - oy;
    const len = Math.hypot(dx, dy);
    if (len > STICK_RADIUS) {
      dx = (dx / len) * STICK_RADIUS;
      dy = (dy / len) * STICK_RADIUS;
    }
    // The raw offset (0..1 of the radius). The host shapes it: dead zone 12 percent, full from 92 percent.
    stick.x = dx / STICK_RADIUS;
    stick.y = -dy / STICK_RADIUS; // up on the screen is positive
    put(knob, ox + dx, oy + dy);
  };
  const release = () => {
    id = -1;
    stick.x = 0;
    stick.y = 0;
    goHome(true);
  };

  zone.addEventListener('pointerdown', (e) => {
    if (id !== -1) return;
    e.preventDefault();
    id = e.pointerId;
    zone.setPointerCapture(id);
    ox = e.clientX;
    oy = e.clientY;
    base.classList.remove('rest');
    knob.classList.remove('rest');
    put(base, ox, oy);
    put(knob, ox, oy);
    move(e);
  });
  zone.addEventListener('pointermove', (e) => {
    if (e.pointerId === id) {
      e.preventDefault();
      move(e);
    }
  });
  const up = (e: PointerEvent) => {
    if (e.pointerId === id) release();
  };
  zone.addEventListener('pointerup', up);
  zone.addEventListener('pointercancel', up);
  zone.addEventListener('lostpointercapture', up);

  goHome(false);
  const onResize = () => {
    if (id === -1) goHome(false);
  };
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);
}

// ------------------------------------------------------------------ touch: buttons

function setupButtons(): void {
  const holders = new Map<number, HTMLElement>();
  const els = [...document.querySelectorAll<HTMLElement>('.btn[data-bit]')];
  for (const el of els) {
    const bit = Number(el.dataset.bit);
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      holders.set(e.pointerId, el);
      buttons |= bit;
      el.classList.add('down');
      el.classList.remove('flash');
      void el.offsetWidth;
      el.classList.add('flash');
      click();
    });
    const up = (e: PointerEvent) => {
      if (holders.get(e.pointerId) !== el) return;
      holders.delete(e.pointerId);
      // another finger may still hold the same button
      let stillHeld = false;
      for (const h of holders.values()) if (h === el) stillHeld = true;
      if (!stillHeld) {
        buttons &= ~bit;
        el.classList.remove('down');
        labels.refresh(buttons);
        applyLabels();
      }
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', up);
  }
}

// ------------------------------------------------------------------ settings UI

function setupSettings(): void {
  const panel = $('settings');
  const segs: Record<string, () => string> = {
    sensSeg: () => settings.sensitivity,
    tiltSeg: () => (settings.tiltOn ? 'on' : 'off'),
    liftSeg: () => (settings.liftClose ? 'on' : 'off'),
    soundSeg: () => (settings.sound ? 'on' : 'off'),
    twistSeg: () => (settings.twistFlipped ? 'flipped' : 'normal'),
  };
  const refresh = () => {
    for (const [id, get] of Object.entries(segs)) {
      for (const b of $(id).querySelectorAll('button')) b.classList.toggle('on', b.dataset.v === get());
    }
    tilt.sensitivity = settings.sensitivity;
    applyTiltMode();
  };
  // The panel's buttons use pointerup, like the rest of the play screen.
  onTap($('sensSeg'), (t) => {
    const v = t.dataset.v as Sensitivity | undefined;
    if (v) settings.sensitivity = v;
    saveSettings();
    refresh();
  });
  onTap($('tiltSeg'), (t) => {
    if (t.dataset.v) settings.tiltOn = t.dataset.v === 'on';
    saveSettings();
    refresh();
  });
  onTap($('liftSeg'), (t) => {
    if (t.dataset.v) settings.liftClose = t.dataset.v === 'on';
    saveSettings();
    refresh();
  });
  onTap($('soundSeg'), (t) => {
    if (t.dataset.v) settings.sound = t.dataset.v === 'on';
    saveSettings();
    refresh();
    click();
  });
  onTap($('twistSeg'), (t) => {
    if (t.dataset.v) settings.twistFlipped = t.dataset.v === 'flipped';
    saveSettings();
    refresh();
  });
  onTap($('gearBtn'), () => panel.classList.add('on'));
  onTap($('closeSettings'), () => panel.classList.remove('on'));
  refresh();
}

// ------------------------------------------------------------------ zoom guard

let zoomed = false;
let zoomTimer: number | undefined;
let lastHeal = -Infinity;
/** Meta rewrites in this zoom episode; capped so a stuck offset cannot make the page rewrite its meta for ever. */
let healAttempts = 0;
const MAX_HEALS = 3;

function setZoomMessage(on: boolean): void {
  zoomed = on;
  $('zoomMsg').classList.toggle('on', on);
}

/** Rewrite the viewport meta (a `maximum-scale=1` variant, then back) so Safari snaps back to scale 1. */
function healViewport(): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta) return;
  const original = meta.content;
  meta.content = 'width=device-width, initial-scale=1.0, minimum-scale=1.0, maximum-scale=1.0, viewport-fit=cover';
  window.setTimeout(() => {
    meta.content = original;
  }, 80);
}

/**
 * Safari keeps a zoom even after a refresh. If the visual viewport is scaled (or shifted), force it back to scale 1.
 * If it is still scaled 300 ms later, tell him how to pinch out.
 */
function checkZoom(): void {
  const vv = window.visualViewport;
  if (!vv) return;
  const scaled = vv.scale > 1.01;
  const shifted = Math.abs(vv.offsetLeft) > 0.5 || Math.abs(vv.offsetTop) > 0.5;
  if (!scaled && !shifted) healAttempts = 0;
  if (!scaled) {
    if (zoomTimer !== undefined) {
      clearTimeout(zoomTimer);
      zoomTimer = undefined;
    }
    if (zoomed) setZoomMessage(false);
  }
  // A shifted viewport with the keyboard open on the room input is normal: leave it alone.
  const typing = document.activeElement instanceof HTMLInputElement;
  if (!scaled && !(shifted && !typing)) return;
  const now = performance.now();
  // While the message is up he is pinching: do not fight his fingers with another rewrite.
  if (!zoomed && now - lastHeal > 250 && healAttempts < MAX_HEALS) {
    lastHeal = now;
    healAttempts++;
    healViewport();
    window.scrollTo(0, 0);
  }
  if (scaled && zoomTimer === undefined && !zoomed) {
    zoomTimer = window.setTimeout(() => {
      zoomTimer = undefined;
      const v = window.visualViewport;
      if (v && v.scale > 1.01) setZoomMessage(true);
    }, 300);
  }
}

function setupZoomGuard(): void {
  let lastTouchEnd = -Infinity;
  const inText = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA');
  const inSettings = (t: EventTarget | null) => t instanceof Element && t.closest('#settings') !== null;

  // While the "screen is zoomed" message shows, every guard steps aside so a pinch can undo the zoom.
  for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(ev, (e) => {
      if (!zoomed) e.preventDefault();
    });
  }
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault());
  // Non-passive touchstart: on the play screen, and on any screen when more than one finger is down.
  // Pointer events still fire; `click` does not, so the play screen's controls use pointerup.
  document.addEventListener(
    'touchstart',
    (e) => {
      if (zoomed || !e.cancelable) return;
      if (e.touches.length > 1 || (inPlay && !inSettings(e.target))) e.preventDefault();
    },
    { passive: false },
  );
  // A second tap within 350 ms is a double-tap zoom: cancel it (not in text inputs).
  document.addEventListener(
    'touchend',
    (e) => {
      const now = performance.now();
      if (!zoomed && e.cancelable && !inText(e.target) && now - lastTouchEnd < DOUBLE_TAP_MS) e.preventDefault();
      lastTouchEnd = now;
    },
    { passive: false },
  );
  // No page scroll, except inside the settings panel.
  document.addEventListener(
    'touchmove',
    (e) => {
      if (zoomed) return;
      if (!inSettings(e.target)) e.preventDefault();
    },
    { passive: false },
  );

  const vv = window.visualViewport;
  vv?.addEventListener('resize', checkZoom);
  vv?.addEventListener('scroll', checkZoom);
  window.addEventListener('pageshow', checkZoom);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkZoom();
  });
  checkZoom(); // Safari restores the old zoom after a refresh
}

// ------------------------------------------------------------------ boot

function boot(): void {
  setupZoomGuard();

  if (isValidRoomCode(room)) {
    $('roomLabel').textContent = `Room ${room}`;
  } else {
    $('roomRow').style.display = 'block';
  }
  // Connect stays a plain `click`: the motion permission call must be made synchronously inside this handler,
  // and it is the handler that is proven on the iPhone. The earlier screens do not cancel touchstart, so click works.
  $('connectBtn').addEventListener('click', onConnectTap);
  onTap($('setBtn'), onSetTap);
  onTap($('recalBtn'), () => {
    calibrated = false;
    $('calMsg').textContent = '';
    show('calibrate');
  });
  onTap($('pauseBtn'), () => link?.sendControl({ t: 'pause' }));
  setupStick();
  setupButtons();
  setupSettings();
  applyLabels();
  updateLandscapeSide();
  window.addEventListener('orientationchange', updateLandscapeSide);
  screen.orientation?.addEventListener?.('change', updateLandscapeSide);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && wakeLock === null && link) {
      const nav = navigator as unknown as { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
      nav.wakeLock?.request('screen').then((w) => (wakeLock = w)).catch(() => {});
    }
  });

  // For the headless test and for debugging on the phone.
  (window as unknown as { __pad: unknown }).__pad = {
    get state() {
      return {
        player,
        motion,
        calibrated,
        room,
        linkOpen: !!link?.open,
        channel: link?.channelKind ?? 'none',
        stick: { ...stick },
        buttons,
        tilt: tiltValue,
        rawTilt,
        neutral: tilt.neutral,
        flatness: tilt.flatness,
        possession,
        menu: menuOn,
        zoomMessage: zoomed,
        liftClose: settings.liftClose,
      };
    },
  };
}

boot();
