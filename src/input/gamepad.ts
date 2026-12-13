/**
 * Game controllers on the computer page (PS4, PS5, Xbox, most others, USB or Bluetooth) through the browser's Gamepad API.
 *
 * A controller is a player like a phone. The `GamepadLink` is a stand-in for a phone's link: the room (src/net/room.ts) cannot tell it from
 * one, so seats, the two-player limit, menus, pausing, reconnecting and the match display all work unchanged, with phones and controllers
 * mixed. Everything here is pure over a `PadLike` (the shape of a browser `Gamepad`), so it is tested with fake ones (tests/gamepad.test.ts).
 *
 * Layout (the "standard" mapping, the same on every make; the names are the PlayStation's, then Xbox's):
 *   left stick or d-pad  move              R2 / RT   sprint, as far as it is pushed
 *   Cross    / A         pass, press       L2 / LT   close control, as far as it is pushed
 *   Square   / X         shoot, tackle     R1 / RB   with Shoot: finesse (curls the way the right stick is pushed)
 *   Triangle / Y         through, switch   L1 / LB   with Shoot: chip
 *   Circle   / B         long ball, help   right stick  aims penalties and free kicks, and the keeper's dive
 *   Options  / Menu      pause             View / Share / Select   the next camera angle
 * In a menu the same controller is arrows, OK (Cross / A) and Back (Circle / B), like a phone.
 */
import { AIM } from '../sim/aim';
import { BTN, shotStyleBits } from '../net/protocol';
import type { HostMessage, PadAim, PadMessage, PadState } from '../net/protocol';
import type { CandidateType, ChannelKind, ControllerLink } from '../net/transport';

/** The shape of a browser `Gamepad`, and nothing more, so a test can hand in a plain object. */
export interface PadLike {
  index: number;
  id: string;
  connected: boolean;
  mapping: string;
  buttons: ArrayLike<{ pressed: boolean; value: number }>;
  axes: ArrayLike<number>;
}

/** Button numbers of the standard mapping. */
export const GP = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, lt: 6, rt: 7, select: 8, start: 9, l3: 10, r3: 11, up: 12, down: 13, left: 14, right: 15, home: 16 } as const;

/** A stick's dead centre (share of its travel), and the least a trigger must be pushed to count. */
export const DEAD = { stick: 0.18, aim: 0.25, trigger: 0.06 } as const;
/** A right stick pushed sideways this far (after its dead zone) chooses the finesse shot's curl side. */
export const CURL_PUSH = 0.35;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/**
 * A stick, up positive: inside the dead centre nothing, outside it the push counted from the edge of the dead centre, so there is no jump
 * where it starts, and never longer than 1.
 */
export function stickOf(rawX: number, rawY: number, dead: number = DEAD.stick): { x: number; y: number } {
  const x = Number.isFinite(rawX) ? rawX : 0;
  const y = Number.isFinite(rawY) ? 0 - rawY : 0; // the browser has down positive; the game has up positive
  const len = Math.hypot(x, y);
  if (len <= dead) return { x: 0, y: 0 };
  const k = Math.min(1, (len - dead) / (1 - dead)) / len;
  return { x: x * k, y: y * k };
}

/** A button's analogue amount: a trigger gives `value`, a plain button 0 or 1. */
function amount(pad: PadLike, n: number): number {
  const b = pad.buttons[n];
  if (!b) return 0;
  const v = b.value > 0 ? b.value : b.pressed ? 1 : 0;
  return v;
}
const down = (pad: PadLike, n: number): boolean => !!pad.buttons[n]?.pressed || amount(pad, n) > 0.5;

export interface Mapped {
  stickX: number;
  stickY: number;
  buttons: number;
  tilt: number;
  /** The right stick as the phone's tilt would say it, or null while the right stick rests. */
  aim: { lateral: number; pitch: number } | null;
  /** Something is being used: a button down, or a stick pushed (a controller that has not joined yet being used). */
  any: boolean;
  /** A button is down (sticks do not count): what must be let go once before a controller that has just joined is believed. */
  held: boolean;
  /** Options is down. */
  start: boolean;
  /** View / Share / Select is down (button 8 of the standard mapping): the camera's next angle. */
  select: boolean;
}

/** What a controller says right now. `menu`: the screen is a menu, where Cross is OK and Circle is Back. */
export function mapGamepad(pad: PadLike, menu: boolean): Mapped {
  let { x, y } = stickOf(pad.axes[0] ?? 0, pad.axes[1] ?? 0);
  // the d-pad moves too, when the stick is at rest
  if (x === 0 && y === 0) {
    x = (down(pad, GP.right) ? 1 : 0) - (down(pad, GP.left) ? 1 : 0);
    y = (down(pad, GP.up) ? 1 : 0) - (down(pad, GP.down) ? 1 : 0);
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
  }
  let buttons = 0;
  let tilt = 0;
  const right = stickOf(pad.axes[2] ?? 0, pad.axes[3] ?? 0, DEAD.aim);
  if (menu) {
    if (down(pad, GP.a)) buttons |= BTN.pass; // OK
    if (down(pad, GP.b)) buttons |= BTN.shoot; // Back
  } else {
    if (down(pad, GP.a)) buttons |= BTN.pass;
    if (down(pad, GP.x)) buttons |= BTN.shoot;
    if (down(pad, GP.y)) buttons |= BTN.through;
    if (down(pad, GP.b)) buttons |= BTN.long;
    // the shot's style is told only while Shoot is held: it is what is there when Shoot is let go that counts
    if (buttons & BTN.shoot) {
      if (down(pad, GP.lb)) buttons |= BTN.chip;
      // finesse: the right stick sideways picks the curl (the kicker's left or right), at rest the natural curl back to the far post
      else if (down(pad, GP.rb)) buttons |= shotStyleBits('finesse', right.x < -CURL_PUSH ? 1 : right.x > CURL_PUSH ? -1 : 0);
    }
    const run = amount(pad, GP.rt);
    const close = amount(pad, GP.lt);
    if (run > DEAD.trigger && run >= close) tilt = clamp(Math.round(run * 127), 1, 127);
    else if (close > DEAD.trigger) tilt = -clamp(Math.round(close * 127), 1, 127);
  }
  // the right stick as a tilt: a full push sends the mark to the edge of the goal's mouth, as a full tilt does (src/sim/aim.ts)
  const aimed = right.x !== 0 || right.y !== 0;
  const aim = aimed
    ? {
        lateral: right.x === 0 ? 0 : Math.sign(right.x) * (AIM.deadZone + Math.abs(right.x) * AIM.fullLateral),
        pitch: right.y === 0 ? 0 : Math.sign(right.y) * (AIM.deadZone + Math.abs(right.y) * (right.y > 0 ? AIM.fullUp : AIM.fullDown)),
      }
    : null;
  let held = false;
  for (let i = 0; i < pad.buttons.length && !held; i++) held = down(pad, i);
  const any = held || Math.hypot(pad.axes[0] ?? 0, pad.axes[1] ?? 0) > 0.5 || aimed;
  return { stickX: Math.round(x * 127) || 0, stickY: Math.round(y * 127) || 0, buttons, tilt, aim, any, held, start: down(pad, GP.start), select: down(pad, GP.select) };
}

/** PlayStation, Xbox, Nintendo or some other make, from the id string the browser gives (the vendor number is the dependable part). */
export type PadFamily = 'playstation' | 'xbox' | 'nintendo' | 'other';
export function padFamily(id: string): PadFamily {
  const s = id.toLowerCase();
  // Xbox first: "Xbox Wireless Controller" also has "wireless controller" in it, which is what a PlayStation pad calls itself
  if (/\bxbox\b|xinput|vendor:\s*045e|^045e-/.test(s)) return 'xbox';
  if (/playstation|dualshock|dualsense|vendor:\s*054c|^054c-|wireless controller/.test(s)) return 'playstation';
  if (/nintendo|vendor:\s*057e|^057e-|pro controller|joy-con/.test(s)) return 'nintendo';
  return 'other';
}

// ------------------------------------------------------------------ the link

/** What the room sees of a controller: a link that answers pings, takes its seat and reads its menu state from the host's messages. */
export class GamepadLink implements ControllerLink {
  readonly id: string;
  open = true;
  channelKind: ChannelKind = 'unreliable';
  onMessage: (m: PadMessage) => void = () => {};
  onState: (s: PadState) => void = () => {};
  onAim: (a: PadAim) => void = () => {};
  onClose: () => void = () => {};
  /** The seat it was given (0 or 1), or -1. */
  player = -1;
  /** The room said the two seats are taken. */
  full = false;
  /** The seat was this controller's before (it was unplugged and plugged back in). */
  reconnect = false;
  /** The computer says the pad is driving a menu now: Cross is OK and Circle is Back. */
  menu = false;
  private seq = 0;
  private aimSeq = 0;

  constructor(
    id: string,
    readonly token: string,
  ) {
    this.id = id;
  }

  sendControl(m: HostMessage): void {
    switch (m.t) {
      case 'ping':
        this.onMessage({ t: 'pong', id: m.id });
        break;
      case 'welcome':
        this.player = m.player;
        this.reconnect = m.reconnect;
        break;
      case 'full':
        this.full = true;
        break;
      case 'hud':
        if (m.menu !== undefined) this.menu = m.menu;
        break;
      default:
        break;
    }
  }

  async candidateType(): Promise<CandidateType> {
    return 'host';
  }

  close(): void {
    this.open = false;
  }

  /** Says something to the room as the controller (hello, calibrated, pause). */
  say(m: PadMessage): void {
    if (this.open) this.onMessage(m);
  }

  push(s: Omit<PadState, 'seq' | 'rawTilt' | 'clock'>, nowMs: number): void {
    if (!this.open) return;
    this.onState({ ...s, seq: this.seq++ & 0xff, rawTilt: 0, clock: Math.round(nowMs) & 0xffff });
  }

  pushAim(a: { lateral: number; pitch: number }, nowMs: number): void {
    if (!this.open) return;
    this.onAim({ seq: this.aimSeq++ & 0xff, lateral: a.lateral, pitch: a.pitch, twist: 0, clock: Math.round(nowMs) & 0xffff });
  }
}

// ------------------------------------------------------------------ the hub

/** Something the player should be told about a controller coming or going. */
export type PadEvent =
  | { kind: 'joined'; player: number; family: PadFamily; reconnect: boolean }
  | { kind: 'left'; player: number; family: PadFamily }
  | { kind: 'full' }
  | { kind: 'unsupported' };

interface Entry {
  pad: PadLike;
  link: GamepadLink | null;
  /**
   * Buttons held at the moment of joining count for nothing until they are let go once (a press must not be both "join" and "OK"). The same
   * after the screen changes between a menu and play: Circle is Back in a menu and the long ball in play, so a Circle that was pressed for one
   * must not count as the other. Sticks and Options are never held back.
   */
  armed: boolean;
  /** The menu state the buttons were last read in. */
  menuSeen: boolean;
  /** The Options button was down at the last look. */
  startWas: boolean;
  /** The View / Share / Select button was down at the last look. */
  selectWas: boolean;
  told: 'full' | 'unsupported' | null;
}

export interface HubHooks {
  /** The room (`Room.handleLink`). */
  join(link: GamepadLink): void;
  /** The pads the browser knows right now (`navigator.getGamepads()`), by index. */
  pads(): ArrayLike<PadLike | null>;
  notify(e: PadEvent): void;
  /** A seated controller's View / Share / Select was pressed (the camera's next angle). Like Options, never held back. */
  view?(player: number): void;
}

export class GamepadHub {
  private readonly entries = new Map<number, Entry>();

  constructor(private readonly hooks: HubHooks) {}

  /** Browser events: a controller was plugged in (or woke by a press), or went. */
  attach(win: Pick<Window, 'addEventListener'>): void {
    win.addEventListener('gamepadconnected', (e) => this.connected((e as GamepadEvent).gamepad));
    win.addEventListener('gamepaddisconnected', (e) => this.disconnected((e as GamepadEvent).gamepad.index));
  }

  /** True when this seat is held by a controller. */
  isController(player: number): boolean {
    for (const e of this.entries.values()) if (e.link?.open && e.link.player === player) return true;
    return false;
  }

  /** How many controllers are sitting in a seat. */
  get seated(): number {
    let n = 0;
    for (const e of this.entries.values()) if (e.link?.open && e.link.player >= 0) n++;
    return n;
  }

  connected(pad: PadLike): void {
    this.entries.set(pad.index, this.entries.get(pad.index) ?? { pad, link: null, armed: false, menuSeen: false, startWas: false, selectWas: false, told: null });
    this.tryJoin(pad.index, pad);
  }

  disconnected(index: number): void {
    const e = this.entries.get(index);
    if (!e) return;
    this.entries.delete(index);
    const link = e.link;
    if (!link || !link.open) return;
    const player = link.player;
    link.close();
    link.onClose();
    this.hooks.notify({ kind: 'left', player, family: padFamily(e.pad.id) });
  }

  private tryJoin(index: number, pad: PadLike): void {
    const e = this.entries.get(index);
    if (!e || (e.link && e.link.open)) return;
    if (pad.mapping !== 'standard') {
      if (e.told !== 'unsupported') this.hooks.notify({ kind: 'unsupported' });
      e.told = 'unsupported';
      return;
    }
    const link = new GamepadLink(`pad-${index}`, `pad:${index}:${pad.id.slice(0, 48)}`);
    this.hooks.join(link);
    link.say({ t: 'hello', token: link.token });
    if (link.full || link.player < 0) {
      link.close();
      if (e.told !== 'full') this.hooks.notify({ kind: 'full' });
      e.told = 'full';
      e.link = null;
      return;
    }
    e.told = null;
    e.link = link;
    e.armed = false;
    e.menuSeen = link.menu;
    e.pad = pad;
    // a controller needs no steadying: it is ready as soon as it is in
    link.say({ t: 'calibrated' });
    this.hooks.notify({ kind: 'joined', player: link.player, family: padFamily(pad.id), reconnect: link.reconnect });
  }

  /** Every frame, before the game reads the room's inputs. */
  poll(nowMs: number): void {
    const pads = this.hooks.pads();
    for (let i = 0; i < pads.length; i++) {
      const pad = pads[i];
      if (!pad || !pad.connected) continue;
      let e = this.entries.get(pad.index);
      if (!e) {
        // a controller the browser showed us without the event (a page that loaded with it already awake)
        this.entries.set(pad.index, (e = { pad, link: null, armed: false, menuSeen: false, startWas: false, selectWas: false, told: null }));
        this.tryJoin(pad.index, pad);
        e = this.entries.get(pad.index)!;
      }
      e.pad = pad;
      const m = mapGamepad(pad, e.link?.menu ?? false);
      if (!e.link || !e.link.open) {
        // not in a seat (the room was full, or it was closed under us): a press tries again, and a freed seat takes it
        if (m.any && e.told !== 'unsupported') {
          e.link = null;
          this.tryJoin(pad.index, pad);
        }
        continue;
      }
      const link = e.link;
      // the computer says menu or play: what is held now was pressed for the other one, so it counts for nothing until let go
      if (link.menu !== e.menuSeen) {
        e.menuSeen = link.menu;
        e.armed = false;
      }
      if (!e.armed && !m.held) e.armed = true;
      const live = e.armed;
      link.push({ stickX: m.stickX, stickY: m.stickY, buttons: live ? m.buttons : 0, tilt: live ? m.tilt : 0 }, nowMs);
      if (m.aim) link.pushAim(m.aim, nowMs);
      if (m.start && !e.startWas) link.say({ t: 'pause' });
      e.startWas = m.start;
      if (m.select && !e.selectWas) this.hooks.view?.(link.player);
      e.selectWas = m.select;
    }
  }
}
