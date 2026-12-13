/**
 * Packet format and control messages shared by the phone and the computer.
 * Pure: no three.js, no browser APIs. Runs under vitest in Node.
 */

export const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export const ROOM_CODE_LENGTH = 4;
export const PEER_PREFIX = 'shoothabibi26-';
export const MAX_CONTROLLERS = 2;
export const INPUT_CHANNEL = { label: 'input', id: 50 } as const;

/** Button bits, byte 3 of the state packet. */
export const BTN = {
  pass: 1 << 0,
  shoot: 1 << 1,
  through: 1 << 2,
  long: 1 << 3,
  sprint: 1 << 4,
  /** Round 7, section F: how the shot is struck (see `shotStyleOf`). Sent with Shoot held and on the packet that lets it go. */
  finesse: 1 << 5,
  chip: 1 << 6,
  curlLeft: 1 << 7,
} as const;

/**
 * How a shot is struck, as the three shot bits say it. 'power' is the plain shot. A finesse curls one way: `curl` +1 bends it to the
 * kicker's LEFT (as he looks along the ball's way, not the screen's left), -1 to his right, 0 the natural way (back in towards the far
 * post: the simulation picks the side from where he shoots, for a keyboard or a controller that gives no side).
 *
 * The bits, with only three free: chip alone = chip; finesse alone = finesse, natural curl; finesse + curlLeft = curl left;
 * finesse + chip = curl right (the phone's slide to the right; a controller holding both shot modifiers gets that too).
 */
export type ShotStyle = 'power' | 'finesse' | 'chip';
export interface ShotBits {
  style: ShotStyle;
  curl: -1 | 0 | 1;
}

/** The shot bits of a buttons byte (the other bits untouched by the caller: OR the result in). */
export function shotStyleBits(style: ShotStyle, curl: -1 | 0 | 1 = 0): number {
  if (style === 'chip') return BTN.chip;
  if (style === 'finesse') return BTN.finesse | (curl > 0 ? BTN.curlLeft : curl < 0 ? BTN.chip : 0);
  return 0;
}

/** What the shot bits of a buttons byte say. */
export function shotStyleOf(buttons: number): ShotBits {
  const f = (buttons & BTN.finesse) !== 0;
  const c = (buttons & BTN.chip) !== 0;
  if (f && c) return { style: 'finesse', curl: -1 };
  if (f) return { style: 'finesse', curl: (buttons & BTN.curlLeft) !== 0 ? 1 : 0 };
  if (c) return { style: 'chip', curl: 0 };
  return { style: 'power', curl: 0 };
}

export const PACKET_BYTES = 8;

export interface PadState {
  seq: number;
  /** -127..127, right is positive. */
  stickX: number;
  /** -127..127, up on the phone screen is positive. */
  stickY: number;
  buttons: number;
  /** 1..127 sprint amount, -1..-127 close control amount, 0 neutral. */
  tilt: number;
  /** Raw tilt in degrees from neutral, -90..90. */
  rawTilt: number;
  /** Pad clock in ms, low 16 bits. */
  clock: number;
  /**
   * The phone's newest aiming packet (Milestone 4, step 3), attached by `Room.getInput` when it is fresh so the host needs no change:
   * `inputFromPad` turns it into `SimInput.aim`. Never in the 8 state bytes; absent from a decoded packet.
   */
  aim?: PadAim;
}

/**
 * The aiming packet (Milestone 4, step 3): what the phone's tilt says for aiming a penalty or a free kick and for a goalkeeper's dive.
 * It travels beside the 8-byte state packet and is told apart from it by its length (6 bytes), so an old phone (which never sends it)
 * and an old host (which would ignore it: `decodeState` gives null for any length but 8) both keep working.
 */
export const AIM_PACKET_BYTES = 6;
/** The twist's turning speed is sent in units of this many degrees a second (one signed byte: up to about 1000 deg/s either way). */
export const AIM_TWIST_UNIT = 8;

export interface PadAim {
  seq: number;
  /** Degrees the phone is tilted to the right of neutral, -90..90 (negative: left). */
  lateral: number;
  /** Degrees it is tilted forward (flatter, top edge away) from neutral, -90..90 (negative: back). */
  pitch: number;
  /** The turning speed of a twist in degrees a second, signed (positive: to the right); the packet keeps it in units of `AIM_TWIST_UNIT`. */
  twist: number;
  /** Pad clock in ms, low 16 bits. */
  clock: number;
}

const clampInt = (v: number, lo: number, hi: number): number => {
  const r = Math.round(v);
  return r < lo ? lo : r > hi ? hi : r;
};

export function encodeState(s: PadState, out: ArrayBuffer = new ArrayBuffer(PACKET_BYTES)): ArrayBuffer {
  const dv = new DataView(out);
  dv.setUint8(0, s.seq & 0xff);
  dv.setInt8(1, clampInt(s.stickX, -127, 127));
  dv.setInt8(2, clampInt(s.stickY, -127, 127));
  dv.setUint8(3, s.buttons & 0xff);
  dv.setInt8(4, clampInt(s.tilt, -127, 127));
  dv.setInt8(5, clampInt(s.rawTilt, -90, 90));
  dv.setUint16(6, s.clock & 0xffff, true);
  return out;
}

export function decodeState(buf: ArrayBuffer | ArrayBufferView): PadState | null {
  if (buf.byteLength !== PACKET_BYTES) return null;
  const dv = ArrayBuffer.isView(buf)
    ? new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
    : new DataView(buf);
  return {
    seq: dv.getUint8(0),
    stickX: dv.getInt8(1),
    stickY: dv.getInt8(2),
    buttons: dv.getUint8(3),
    tilt: dv.getInt8(4),
    rawTilt: dv.getInt8(5),
    clock: dv.getUint16(6, true),
  };
}

export function encodeAim(a: PadAim, out: ArrayBuffer = new ArrayBuffer(AIM_PACKET_BYTES)): ArrayBuffer {
  const dv = new DataView(out);
  dv.setUint8(0, a.seq & 0xff);
  dv.setInt8(1, clampInt(a.lateral, -90, 90));
  dv.setInt8(2, clampInt(a.pitch, -90, 90));
  dv.setInt8(3, clampInt(a.twist / AIM_TWIST_UNIT, -127, 127));
  dv.setUint16(4, a.clock & 0xffff, true);
  return out;
}

export function decodeAim(buf: ArrayBuffer | ArrayBufferView): PadAim | null {
  if (buf.byteLength !== AIM_PACKET_BYTES) return null;
  const dv = ArrayBuffer.isView(buf) ? new DataView(buf.buffer, buf.byteOffset, buf.byteLength) : new DataView(buf);
  return {
    seq: dv.getUint8(0),
    lateral: dv.getInt8(1),
    pitch: dv.getInt8(2),
    twist: dv.getInt8(3) * AIM_TWIST_UNIT,
    clock: dv.getUint16(4, true),
  };
}

export function aimToArray(a: PadAim): number[] {
  return Array.from(new Uint8Array(encodeAim(a)));
}

export function aimFromArray(a: unknown): PadAim | null {
  if (!Array.isArray(a) || a.length !== AIM_PACKET_BYTES) return null;
  const u8 = new Uint8Array(AIM_PACKET_BYTES);
  for (let i = 0; i < AIM_PACKET_BYTES; i++) {
    const v: unknown = a[i];
    if (typeof v !== 'number') return null;
    u8[i] = v & 0xff;
  }
  return decodeAim(u8.buffer);
}

/** Fallback encoding: the same 8 bytes as a plain number array, for the JSON control channel. */
export function stateToArray(s: PadState): number[] {
  return Array.from(new Uint8Array(encodeState(s)));
}

export function stateFromArray(a: unknown): PadState | null {
  if (!Array.isArray(a) || a.length !== PACKET_BYTES) return null;
  const u8 = new Uint8Array(PACKET_BYTES);
  for (let i = 0; i < PACKET_BYTES; i++) {
    const v: unknown = a[i];
    if (typeof v !== 'number') return null;
    u8[i] = v & 0xff;
  }
  return decodeState(u8.buffer);
}

/** True when sequence number a is newer than b, with 8-bit wrap. */
export function seqNewer(a: number, b: number): boolean {
  const d = (a - b) & 0xff;
  return d !== 0 && d < 128;
}

/**
 * Keeps only the newest packet and counts what arrives and what is lost.
 * Lost = sequence numbers skipped over. Older and duplicate packets are dropped.
 */
export class SeqTracker {
  last = -1;
  received = 0;
  lost = 0;
  dropped = 0;

  /** Returns true when the packet is newer and should be used. */
  accept(seq: number): boolean {
    if (this.last < 0) {
      this.last = seq;
      this.received++;
      return true;
    }
    if (!seqNewer(seq, this.last)) {
      this.dropped++;
      return false;
    }
    const gap = ((seq - this.last) & 0xff) - 1;
    this.lost += gap;
    this.received++;
    this.last = seq;
    return true;
  }

  get lostPercent(): number {
    const total = this.received + this.lost;
    return total === 0 ? 0 : (this.lost / total) * 100;
  }

  reset(): void {
    this.last = -1;
    this.received = 0;
    this.lost = 0;
    this.dropped = 0;
  }
}

/** Network delay = round trip / 2, smoothed over the last 5 samples. */
export class DelayEstimator {
  private samples: number[] = [];

  constructor(private readonly window = 5) {}

  addRoundTrip(rttMs: number): void {
    this.samples.push(rttMs / 2);
    if (this.samples.length > this.window) this.samples.shift();
  }

  get delayMs(): number | null {
    if (this.samples.length === 0) return null;
    return this.samples.reduce((a, b) => a + b, 0) / this.samples.length;
  }

  reset(): void {
    this.samples = [];
  }
}

/** Counts events and reports a per-second rate when sampled. */
export class RateCounter {
  private count = 0;
  private lastT = -1;
  rate = 0;

  tick(): void {
    this.count++;
  }

  sample(nowMs: number): number {
    if (this.lastT < 0) {
      this.lastT = nowMs;
      this.count = 0;
      return this.rate;
    }
    const dt = nowMs - this.lastT;
    if (dt >= 1000) {
      this.rate = (this.count * 1000) / dt;
      this.count = 0;
      this.lastT = nowMs;
    }
    return this.rate;
  }
}

// ---------------------------------------------------------------- control messages

export type Possession = 'attack' | 'defence';

/** Pad to host, on the reliable control channel. */
export type PadMessage =
  | { t: 'hello'; token: string; name?: string }
  | { t: 'pong'; id: number }
  | { t: 'calibrated' }
  | { t: 'feint'; dir: -1 | 1 }
  /**
   * The Pause button. `on` says what the phone wants (true: pause, false: resume); left out it is a toggle (an older phone). The host decides:
   * a pause made by a person stays until that person resumes it (src/host/holds.ts).
   */
  | { t: 'pause'; on?: boolean }
  /** The phone's settings panel opened (`open` true) or closed: the match waits while it is open. An older host ignores it. */
  | { t: 'gear'; open: boolean }
  | { t: 'state'; a: number[] } // fallback only: the 8 state bytes as numbers
  | { t: 'aim'; a: number[] }; // fallback only: the 6 aim bytes as numbers (Milestone 4, step 3)

/** Host to pad, on the reliable control channel. */
export type HostMessage =
  | { t: 'welcome'; player: number; reconnect: boolean }
  | { t: 'full' }
  | { t: 'ping'; id: number }
  | { t: 'possession'; v: Possession }
  /** `line`: why, or what happens next, in a few words ("Player 2 paused", "Back in 3"). An older phone ignores it. */
  | { t: 'pause'; paused: boolean; line?: string }
  | HudMessage;

/** Something worth feeling in the hand: your team scored, your player was booked, the half is over. */
export type Moment = 'goal' | 'yellow' | 'red' | 'half' | 'full';
const MOMENTS: readonly string[] = ['goal', 'yellow', 'red', 'half', 'full'] satisfies Moment[];

/**
 * What the phone shows about its player. Every field is optional and means "this changed"; what is left out stays as it was. An old phone
 * drops the whole message (`isHostMessage` did not know it) and an old host never sends it: both play on as before.
 */
export interface HudMessage {
  t: 'hud';
  /** The team's colour, '#rrggbb'. */
  colour?: string;
  /** Shirt number and name of the player being controlled. */
  number?: number;
  name?: string;
  /** 0..100 */
  stamina?: number;
  /** How good the link is: 3 good, 2 fair, 1 poor. */
  link?: number;
  /** True while the phone should drive a menu: arrows, OK (the Pass bit) and Back (the Shoot bit). */
  menu?: boolean;
  moment?: Moment;
  /** One short line under the moment, such as the score. */
  line?: string;
  /**
   * A message for this phone that stays until the next one replaces it ('' takes it away): "Press Pass to kick off", "The match started without
   * you". Up to 60 characters. An older phone ignores the field.
   */
  note?: string;
  /** The language of the computer's menus ('en' or 'ar'): the phone follows it. Left out by an older host: the phone keeps its own. */
  lang?: 'en' | 'ar';
}

const optional = (v: unknown, ok: (v: unknown) => boolean): boolean => v === undefined || ok(v);
const isNumber = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);
const isText = (v: unknown): boolean => typeof v === 'string' && v.length <= 40;
/** The longest `note` a phone takes. */
export const NOTE_MAX = 60;

function isHud(o: Record<string, unknown>): boolean {
  return (
    optional(o.colour, (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) &&
    optional(o.number, isNumber) &&
    optional(o.name, isText) &&
    optional(o.stamina, isNumber) &&
    optional(o.link, isNumber) &&
    optional(o.menu, (v) => typeof v === 'boolean') &&
    optional(o.moment, (v) => MOMENTS.includes(v as string)) &&
    optional(o.line, isText) &&
    optional(o.note, (v) => typeof v === 'string' && v.length <= NOTE_MAX) &&
    optional(o.lang, (v) => v === 'en' || v === 'ar')
  );
}

export function isPadMessage(m: unknown): m is PadMessage {
  if (typeof m !== 'object' || m === null) return false;
  const o = m as Record<string, unknown>;
  switch (o.t) {
    case 'hello':
      return typeof o.token === 'string';
    case 'pong':
      return typeof o.id === 'number';
    case 'calibrated':
      return true;
    case 'pause':
      return o.on === undefined || typeof o.on === 'boolean';
    case 'gear':
      return typeof o.open === 'boolean';
    case 'feint':
      return o.dir === -1 || o.dir === 1;
    case 'state':
    case 'aim':
      return Array.isArray(o.a);
    default:
      return false;
  }
}

export function isHostMessage(m: unknown): m is HostMessage {
  if (typeof m !== 'object' || m === null) return false;
  const o = m as Record<string, unknown>;
  switch (o.t) {
    case 'welcome':
      return typeof o.player === 'number';
    case 'full':
      return true;
    case 'ping':
      return typeof o.id === 'number';
    case 'possession':
      return o.v === 'attack' || o.v === 'defence';
    case 'pause':
      return typeof o.paused === 'boolean' && (o.line === undefined || (typeof o.line === 'string' && o.line.length <= NOTE_MAX));
    case 'hud':
      return isHud(o);
    default:
      return false;
  }
}

// ---------------------------------------------------------------- rooms

/** A room code of 4 letters. `rand` returns a number in [0, 1); pass a seeded one in tests. */
export function makeRoomCode(rand: () => number = Math.random): string {
  let s = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    s += ROOM_ALPHABET[Math.floor(rand() * ROOM_ALPHABET.length)] ?? 'A';
  }
  return s;
}

export function normaliseRoomCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z]/g, '').slice(0, ROOM_CODE_LENGTH);
}

export function isValidRoomCode(code: string): boolean {
  if (code.length !== ROOM_CODE_LENGTH) return false;
  for (const ch of code) if (!ROOM_ALPHABET.includes(ch)) return false;
  return true;
}

export function hostPeerId(code: string): string {
  return PEER_PREFIX + code;
}

/** `base` is the site's base path ('/' locally, '/shoot-habibi-2026/' on the public test link). */
export function padUrl(origin: string, code: string, base = '/'): string {
  const b = `/${base}/`.replace(/\/+/g, '/');
  return `${origin.replace(/\/$/, '')}${b}pad/?room=${code}`;
}
