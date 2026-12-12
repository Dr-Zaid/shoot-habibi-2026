/**
 * The computer page: lobby with QR, the room, the simulation loop, the scene, the debug overlay.
 */
import qrcode from 'qrcode-generator';
import { KeyboardController } from '../input/keyboard';
import { BTN, padUrl } from '../net/protocol';
import type { PadState } from '../net/protocol';
import { Room } from '../net/room';
import type { ControllerInfo } from '../net/room';
import { PeerHostTransport } from '../net/transport';
import { Stage } from '../render/stage';
import { SIM } from '../sim/config';
import { inputFromPad } from '../sim/input';
import type { SimInput } from '../sim/world';
import { World } from '../sim/world';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

// ------------------------------------------------------------------ state

const world = new World();
const keyboard = new KeyboardController();
keyboard.attach();
let paused = false;
let lobbyHidden = false;
let roomCode = '';
let pad = '';
let stage: Stage | null = null;
let stageError = '';
let fps = 0;
const dropped = [false, false];

const room = new Room(
  {
    onJoin: (player, reconnect) => {
      dropped[player] = false;
      if (reconnect && paused) {
        paused = false;
        room.broadcastPause(false);
      }
      renderPills();
    },
    onDrop: (player) => {
      dropped[player] = true;
      renderPills();
    },
    onFeint: (player, dir) => world.feint(player, dir),
    onPause: () => {
      paused = !paused;
      room.broadcastPause(paused);
    },
    onCalibrated: () => renderPills(),
  },
  () => performance.now(),
);

// ------------------------------------------------------------------ lobby

function showBanner(text: string | null): void {
  const b = $('banner');
  b.textContent = text ?? '';
  b.classList.toggle('on', text !== null);
}

/** The phone cannot reach "localhost" on this Mac, so a localhost page puts the LAN address into the QR code. */
function padOrigin(): string {
  const host = location.hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  if (isLocal && __LAN_ADDRESS__) {
    const port = location.port ? `:${location.port}` : '';
    return `${location.protocol}//${__LAN_ADDRESS__}${port}`;
  }
  return location.origin;
}

function renderQr(url: string): void {
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  $('qr').innerHTML = qr.createSvgTag({ cellSize: 6, margin: 0, scalable: true });
}

function renderPills(): void {
  for (let i = 0; i < 2; i++) {
    const el = $(`pill${i}`);
    const info = room.info(i);
    el.classList.remove('on', 'drop');
    if (info.connected) {
      el.textContent = `Player ${i + 1} connected`;
      el.classList.add('on');
    } else if (dropped[i]) {
      el.textContent = `Player ${i + 1} dropped, waiting to reconnect`;
      el.classList.add('drop');
    } else {
      el.textContent = `Player ${i + 1}: waiting`;
    }
  }
}

async function startRoom(): Promise<void> {
  const transport = new PeerHostTransport();
  transport.onLink = (link) => room.handleLink(link);
  transport.onError = (m) => showBanner(m);
  try {
    roomCode = await transport.open();
    pad = padUrl(padOrigin(), roomCode, import.meta.env.BASE_URL);
    $('roomCode').textContent = roomCode;
    $('padUrl').textContent = pad;
    renderQr(pad);
    showBanner(null);
  } catch (err) {
    $('roomCode').textContent = '----';
    showBanner(`Pairing is not available: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// ------------------------------------------------------------------ inputs

function keyboardSlot(): number {
  for (let i = 0; i < 2; i++) if (!room.isReserved(i)) return i;
  return -1;
}

function padToSim(s: PadState | null): SimInput | null {
  return s ? inputFromPad(s) : null;
}

function readInputs(now: number): (SimInput | null)[] {
  const kbSlot = keyboard.used ? keyboardSlot() : -1;
  const out: (SimInput | null)[] = [];
  for (let i = 0; i < 2; i++) {
    world.setActive(i, room.isReserved(i) || i === kbSlot);
    let state: PadState | null = null;
    if (room.isConnected(i)) state = room.getInput(i);
    else if (i === kbSlot) state = keyboard.read(now);
    out.push(padToSim(state));
    if (!lobbyHidden && state && (Math.abs(state.stickX) > 25 || Math.abs(state.stickY) > 25)) {
      lobbyHidden = true;
      $('lobby').classList.add('hidden');
    }
  }
  return out;
}

// ------------------------------------------------------------------ overlay

const fmt = (n: number, d = 1) => (n >= 0 ? '+' : '') + n.toFixed(d);

function buttonsText(b: number): string {
  return (
    (b & BTN.pass ? 'P' : '.') + (b & BTN.shoot ? 'S' : '.') + (b & BTN.through ? 'T' : '.') + (b & BTN.long ? 'L' : '.') + (b & BTN.sprint ? 'R' : '.')
  );
}

function controllerLines(i: number, info: ControllerInfo, kbSlot: number): string {
  const tag = `<span class="p${i + 1}">P${i + 1}</span>`;
  if (!info.connected) {
    if (i === kbSlot) return `${tag} Keyboard\n`;
    return `${tag} ${dropped[i] ? '<span class="bad">DROPPED, waiting to reconnect</span>' : 'no controller'}\n`;
  }
  const s = info.state;
  const channel =
    info.channel === 'unreliable' ? 'unreliable' : info.channel === 'fallback' ? '<span class="warn">fallback: reliable</span>' : 'none yet';
  const delay = info.delayMs === null ? 'n/a' : `${info.delayMs.toFixed(1)} ms`;
  return (
    `${tag} CONNECTED${info.calibrated ? '' : ' (not set yet)'}${info.stale ? ' <span class="bad">no input</span>' : ''}  channel: ${channel}  path: ${info.candidate}\n` +
    `   delay ${delay} <span class="h">(network only, round trip / 2)</span>  packets/s ${info.packetsPerSecond.toFixed(0)}  lost ${info.lostPercent.toFixed(1)}%\n` +
    `   stick ${s ? fmt(s.stickX / 127, 2) : '--'} ${s ? fmt(s.stickY / 127, 2) : '--'}  buttons ${s ? buttonsText(s.buttons) : '.....'}  raw tilt ${s ? fmt(s.rawTilt, 0) : '--'} deg  tilt value ${s ? fmt(s.tilt, 0) : '--'}\n`
  );
}

function renderOverlay(): void {
  const el = $('overlay');
  if (el.classList.contains('hidden')) return;
  const kbSlot = keyboard.used ? keyboardSlot() : -1;
  let text = `<span class="h">FPS</span> ${fps.toFixed(0)}   <span class="h">room</span> ${roomCode || '----'}${paused ? '   <span class="warn">PAUSED</span>' : ''}${stageError ? '   <span class="bad">3D off</span>' : ''}\n`;
  if (stage) {
    const m = stage.motionStats();
    text += `<span class="h">motion</span> ${m.avg.toFixed(2)} ms/frame  <span class="h">last</span> ${m.last.toFixed(2)}  <span class="h">highest (3 s)</span> ${m.max.toFixed(2)}  <span class="h">(movement solvers + pose copies, both players)</span>\n`;
  }
  for (let i = 0; i < 2; i++) text += controllerLines(i, room.info(i), kbSlot);
  el.innerHTML = text;
}

// ------------------------------------------------------------------ loop

let last = performance.now();
let acc = 0;
let frames = 0;
let fpsT = last;

function frame(nowMs: number): void {
  const frameDt = Math.min(0.1, (nowMs - last) / 1000);
  last = nowMs;
  room.update();
  if (!paused) {
    acc += frameDt;
    const inputs = readInputs(nowMs);
    while (acc >= SIM.dt) {
      world.step(inputs);
      stage?.afterStep(world);
      acc -= SIM.dt;
    }
  } else {
    acc = 0;
  }
  for (let i = 0; i < 2; i++) {
    if (!room.isConnected(i)) continue;
    room.setPossession(i, world.ball.owner >= 0 && world.ball.owner !== i ? 'defence' : 'attack');
  }
  stage?.draw(world, frameDt);

  frames++;
  if (nowMs - fpsT >= 500) {
    fps = (frames * 1000) / (nowMs - fpsT);
    frames = 0;
    fpsT = nowMs;
  }
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ boot

function boot(): void {
  try {
    stage = new Stage($<HTMLCanvasElement>('scene'));
  } catch (err) {
    stageError = err instanceof Error ? err.message : String(err);
    console.warn('3D scene could not start, the simulation and the link still run:', stageError);
    showBanner(`3D drawing is not available here (${stageError}). The link and simulation still run.`);
  }

  window.addEventListener('keydown', (e) => {
    // The plan says "D", but D is also "move right" on the keyboard controller, so the toggle is the ` key.
    if (e.code === 'Backquote' && !e.repeat) $('overlay').classList.toggle('hidden');
  });
  // Keyboard play hides the lobby too, through readInputs.
  renderPills();
  setInterval(renderOverlay, 200);
  // The frame loop stops in a hidden tab; the link keepalive must not.
  setInterval(() => room.update(), 250);
  void startRoom();
  requestAnimationFrame(frame);

  (window as unknown as { __game: unknown }).__game = {
    get sim() {
      return world.snapshot();
    },
    controllers: () => [room.info(0), room.info(1)],
    get roomCode() {
      return roomCode;
    },
    get padUrl() {
      return pad;
    },
    get paused() {
      return paused;
    },
    get fps() {
      return fps;
    },
    /** Milliseconds per frame in the movement solvers and pose copies (null while the 3D scene is off). */
    celebration: (i: number) => (stage ? stage.celebrationWeight(i) : 0),
    motion: () => (stage ? stage.motionStats() : null),
    get stageError() {
      return stageError;
    },
    get lobbyHidden() {
      return lobbyHidden;
    },
    world,
    /** Where the ball and each active player are on the screen, in pixels (null while the 3D scene is off). For the headless test. */
    screen: () => (stage ? stage.screenPositions(world) : null),
  };
}

boot();
