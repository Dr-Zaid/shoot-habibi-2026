/**
 * The phone page: connect, calibrate, stick, buttons, tilt, sounds, settings.
 */
import { isValidRoomCode, normaliseRoomCode } from '../net/protocol';
import type { HostMessage, PadState, Possession } from '../net/protocol';
import { PeerPadTransport } from '../net/transport';
import type { PadLink } from '../net/transport';
import { TiltProcessor, landscapeSideFromAngle } from '../input/tilt';
import type { Sensitivity } from '../input/tilt';

type MotionState = 'pending' | 'granted' | 'denied' | 'unsupported';

interface Settings {
  sensitivity: Sensitivity;
  tiltOn: boolean;
  sound: boolean;
  twistFlipped: boolean;
}

const STICK_RADIUS = 60;
const SEND_INTERVAL_MS = 1000 / 60;

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

// ------------------------------------------------------------------ settings

const SETTINGS_KEY = 'shoothabibi-pad-settings';
function loadSettings(): Settings {
  const d: Settings = { sensitivity: 'normal', tiltOn: true, sound: true, twistFlipped: false };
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
let possession: Possession = 'attack';
let tiltValue = 0;
let rawTilt = 0;
let lastTiltOut = { value: 0, rawTilt: 0 };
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
  const out = tilt.update(g.x, g.y, g.z, performance.now());
  lastTiltOut = { value: out.value, rawTilt: out.rawTilt };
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
      applyLabels();
      break;
    case 'pause':
      overlay(m.paused ? 'Paused' : null);
      break;
  }
}

function applyLabels(): void {
  const attack = possession === 'attack';
  $('bPass').textContent = attack ? 'Pass' : 'Press';
  $('bShoot').textContent = attack ? 'Shoot' : 'Tackle';
  $('bThrough').textContent = attack ? 'Through' : 'Switch';
  $('bLong').textContent = attack ? 'Long' : 'Help';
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

function startSending(): void {
  if (sendTimer !== undefined) return;
  sendTimer = window.setInterval(() => {
    if (!link || !link.open) return;
    link.sendState(currentState());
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

// ------------------------------------------------------------------ touch: stick

function setupStick(): void {
  const zone = $('stickZone');
  const base = $('stickBase');
  const knob = $('stickKnob');
  let id = -1;
  let ox = 0;
  let oy = 0;

  const move = (e: PointerEvent) => {
    let dx = e.clientX - ox;
    let dy = e.clientY - oy;
    const len = Math.hypot(dx, dy);
    if (len > STICK_RADIUS) {
      dx = (dx / len) * STICK_RADIUS;
      dy = (dy / len) * STICK_RADIUS;
    }
    stick.x = dx / STICK_RADIUS;
    stick.y = -dy / STICK_RADIUS; // up on the screen is positive
    knob.style.left = `${ox + dx}px`;
    knob.style.top = `${oy + dy}px`;
  };
  const release = () => {
    id = -1;
    stick.x = 0;
    stick.y = 0;
    base.style.display = 'none';
    knob.style.display = 'none';
  };

  zone.addEventListener('pointerdown', (e) => {
    if (id !== -1) return;
    e.preventDefault();
    id = e.pointerId;
    zone.setPointerCapture(id);
    ox = e.clientX;
    oy = e.clientY;
    base.style.left = `${ox}px`;
    base.style.top = `${oy}px`;
    base.style.display = 'block';
    knob.style.left = `${ox}px`;
    knob.style.top = `${oy}px`;
    knob.style.display = 'block';
    $('stickHint').style.display = 'none';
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
  $('sensSeg').addEventListener('click', (e) => {
    const v = (e.target as HTMLElement).dataset.v as Sensitivity | undefined;
    if (v) settings.sensitivity = v;
    saveSettings();
    refresh();
  });
  $('tiltSeg').addEventListener('click', (e) => {
    const v = (e.target as HTMLElement).dataset.v;
    if (v) settings.tiltOn = v === 'on';
    saveSettings();
    refresh();
  });
  $('soundSeg').addEventListener('click', (e) => {
    const v = (e.target as HTMLElement).dataset.v;
    if (v) settings.sound = v === 'on';
    saveSettings();
    refresh();
    click();
  });
  $('twistSeg').addEventListener('click', (e) => {
    const v = (e.target as HTMLElement).dataset.v;
    if (v) settings.twistFlipped = v === 'flipped';
    saveSettings();
    refresh();
  });
  $('gearBtn').addEventListener('click', () => panel.classList.add('on'));
  $('closeSettings').addEventListener('click', () => panel.classList.remove('on'));
  refresh();
}

// ------------------------------------------------------------------ boot

function boot(): void {
  // No pinch zoom, no double-tap zoom, no scroll.
  for (const ev of ['gesturestart', 'gesturechange', 'gestureend', 'contextmenu']) {
    document.addEventListener(ev, (e) => e.preventDefault());
  }
  document.addEventListener(
    'touchmove',
    (e) => {
      // no page scroll, except inside the settings panel
      if (!(e.target instanceof Element && e.target.closest('#settings'))) e.preventDefault();
    },
    { passive: false },
  );

  if (isValidRoomCode(room)) {
    $('roomLabel').textContent = `Room ${room}`;
  } else {
    $('roomRow').style.display = 'block';
  }
  $('connectBtn').addEventListener('click', onConnectTap);
  $('setBtn').addEventListener('click', onSetTap);
  $('recalBtn').addEventListener('click', () => {
    calibrated = false;
    $('calMsg').textContent = '';
    show('calibrate');
  });
  $('pauseBtn').addEventListener('click', () => link?.sendControl({ t: 'pause' }));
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
        possession,
      };
    },
  };
}

boot();
