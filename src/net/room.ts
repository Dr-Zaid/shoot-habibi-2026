/**
 * A room holds up to two controllers. Pure logic over the `ControllerLink` interface:
 * no PeerJS, no browser APIs, so it is tested with fake links in Node.
 */
import { DelayEstimator, MAX_CONTROLLERS, RateCounter, SeqTracker } from './protocol';
import type { PadAim, PadMessage, PadState, Possession } from './protocol';
import type { CandidateType, ChannelKind, ControllerLink } from './transport';

export const PING_INTERVAL_MS = 1000;
export const DEAD_AFTER_MS = 6000;
export const HELLO_TIMEOUT_MS = 5000;
export const STALE_INPUT_MS = 500;
export const FREE_SLOT_AFTER_MS = 60000;
export const CANDIDATE_INTERVAL_MS = 2000;
/** A gap this long between update() calls means the host page was frozen, not that the phones went quiet. */
export const FROZEN_GAP_MS = 2500;

export interface ControllerInfo {
  player: number; // 0 or 1
  connected: boolean;
  calibrated: boolean;
  channel: ChannelKind;
  candidate: CandidateType;
  delayMs: number | null;
  packetsPerSecond: number;
  lostPercent: number;
  stale: boolean;
  state: PadState | null;
}

export interface RoomEvents {
  onJoin: (player: number, reconnect: boolean) => void;
  onDrop: (player: number) => void;
  onFeint: (player: number, dir: -1 | 1) => void;
  onPause: (player: number) => void;
  onCalibrated: (player: number) => void;
}

interface Slot {
  token: string | null;
  link: ControllerLink | null;
  state: PadState | null;
  lastStateAt: number;
  /** The newest aiming packet (Milestone 4, step 3) and when it came; null until the phone sends one (an old phone never does). */
  aim: PadAim | null;
  lastAimAt: number;
  calibrated: boolean;
  tracker: SeqTracker;
  delay: DelayEstimator;
  rate: RateCounter;
  pingSent: Map<number, number>;
  lastPongAt: number;
  droppedAt: number;
  possession: Possession | null;
  candidate: CandidateType;
  nextCandidateAt: number;
}

interface Pending {
  link: ControllerLink;
  since: number;
}

export class Room {
  private readonly slots: Slot[] = [];
  private readonly pending: Pending[] = [];
  private readonly closeQueue: { link: ControllerLink; at: number }[] = [];
  private pingId = 0;
  private nextPingAt = 0;
  private lastNow = 0;
  private lastUpdateAt = -1;
  /** The menus are open on the big screen: told to every phone, and to one that joins. */
  private menu = false;

  constructor(
    private readonly events: RoomEvents,
    private readonly now: () => number,
  ) {
    for (let i = 0; i < MAX_CONTROLLERS; i++) {
      this.slots.push({
        token: null,
        link: null,
        state: null,
        lastStateAt: 0,
        aim: null,
        lastAimAt: 0,
        calibrated: false,
        tracker: new SeqTracker(),
        delay: new DelayEstimator(5),
        rate: new RateCounter(),
        pingSent: new Map(),
        lastPongAt: 0,
        droppedAt: 0,
        possession: null,
        candidate: 'unknown',
        nextCandidateAt: 0,
      });
    }
  }

  /** A phone opened a link. It is a controller only after its `hello`. */
  handleLink(link: ControllerLink): void {
    const entry: Pending = { link, since: this.now() };
    this.pending.push(entry);
    link.onMessage = (m) => this.onPadMessage(link, m);
    link.onClose = () => this.onLinkClosed(link);
    link.onState = () => {}; // ignored until the phone has said hello
  }

  private onPadMessage(link: ControllerLink, m: PadMessage): void {
    if (m.t === 'hello') {
      this.handleHello(link, m.token);
      return;
    }
    const idx = this.slots.findIndex((s) => s.link === link);
    const slot = idx >= 0 ? this.slots[idx] : undefined;
    if (!slot) return;
    switch (m.t) {
      case 'pong': {
        const sent = slot.pingSent.get(m.id);
        if (sent !== undefined) {
          slot.delay.addRoundTrip(this.now() - sent);
          slot.pingSent.delete(m.id);
        }
        slot.lastPongAt = this.now();
        break;
      }
      case 'calibrated':
        slot.calibrated = true;
        this.events.onCalibrated(idx);
        break;
      case 'feint':
        this.events.onFeint(idx, m.dir);
        break;
      case 'pause':
        this.events.onPause(idx);
        break;
      default:
        break;
    }
  }

  private handleHello(link: ControllerLink, token: string): void {
    const pi = this.pending.findIndex((p) => p.link === link);
    if (pi >= 0) this.pending.splice(pi, 1);
    const now = this.now();

    let idx = this.slots.findIndex((s) => s.token === token);
    let reconnect = false;
    if (idx >= 0) {
      reconnect = true;
      const old = this.slots[idx]?.link;
      if (old && old !== link) {
        old.onClose = () => {};
        old.onState = () => {};
        old.onAim = undefined;
        old.onMessage = () => {};
        old.close();
      }
    } else {
      idx = this.slots.findIndex((s) => s.token === null);
      if (idx < 0) {
        link.sendControl({ t: 'full' });
        this.closeQueue.push({ link, at: now + 400 });
        return;
      }
    }
    const slot = this.slots[idx];
    if (!slot) return;
    slot.token = token;
    slot.link = link;
    slot.state = null;
    slot.lastStateAt = 0;
    slot.aim = null;
    slot.lastAimAt = 0;
    slot.calibrated = reconnect ? slot.calibrated : false;
    slot.tracker.reset();
    slot.delay.reset();
    slot.pingSent.clear();
    slot.lastPongAt = now;
    slot.possession = null;
    slot.nextCandidateAt = now + 500;
    link.onState = (s) => {
      if (slot.link !== link) return;
      if (!slot.tracker.accept(s.seq)) return;
      slot.state = s;
      slot.lastStateAt = this.now();
      slot.rate.tick();
    };
    link.onAim = (a) => {
      if (slot.link !== link) return;
      slot.aim = a;
      slot.lastAimAt = this.now();
    };
    link.sendControl({ t: 'welcome', player: idx, reconnect });
    if (this.menu) link.sendControl({ t: 'menu', on: true });
    this.events.onJoin(idx, reconnect);
  }

  private onLinkClosed(link: ControllerLink): void {
    const pi = this.pending.findIndex((p) => p.link === link);
    if (pi >= 0) this.pending.splice(pi, 1);
    const idx = this.slots.findIndex((s) => s.link === link);
    if (idx < 0) return;
    this.dropSlot(idx);
  }

  private dropSlot(idx: number): void {
    const slot = this.slots[idx];
    if (!slot || !slot.link) return;
    slot.link = null;
    slot.state = null;
    slot.aim = null;
    slot.droppedAt = this.now();
    slot.possession = null;
    this.events.onDrop(idx);
  }

  /** Call every frame or at least every 100 ms. */
  update(): void {
    const now = this.now();
    this.lastNow = now;
    // If the host page itself was frozen (hidden tab), no pings went out. Give every phone a fresh start instead of dropping it.
    if (this.lastUpdateAt >= 0 && now - this.lastUpdateAt > FROZEN_GAP_MS) {
      for (const s of this.slots) if (s.link) s.lastPongAt = now;
    }
    this.lastUpdateAt = now;

    for (let i = this.pending.length - 1; i >= 0; i--) {
      const p = this.pending[i];
      if (p && now - p.since > HELLO_TIMEOUT_MS) {
        this.pending.splice(i, 1);
        p.link.onClose = () => {};
        p.link.close();
      }
    }
    for (let i = this.closeQueue.length - 1; i >= 0; i--) {
      const c = this.closeQueue[i];
      if (c && now >= c.at) {
        this.closeQueue.splice(i, 1);
        c.link.onClose = () => {};
        c.link.close();
      }
    }

    const sendPing = now >= this.nextPingAt;
    if (sendPing) this.nextPingAt = now + PING_INTERVAL_MS;

    this.slots.forEach((slot, idx) => {
      const link = slot.link;
      if (!link) {
        if (slot.token !== null && now - slot.droppedAt > FREE_SLOT_AFTER_MS) {
          slot.token = null;
          slot.calibrated = false;
        }
        return;
      }
      if (now - slot.lastPongAt > DEAD_AFTER_MS) {
        // The phone went quiet (screen off, tab closed, Wi-Fi gone). Drop it so the same phone can reconnect.
        link.onClose = () => {};
        link.close();
        this.dropSlot(idx);
        return;
      }
      slot.rate.sample(now);
      if (sendPing) {
        const id = ++this.pingId;
        slot.pingSent.set(id, now);
        if (slot.pingSent.size > 10) {
          const first = slot.pingSent.keys().next().value;
          if (first !== undefined) slot.pingSent.delete(first);
        }
        link.sendControl({ t: 'ping', id });
      }
      if (now >= slot.nextCandidateAt) {
        slot.nextCandidateAt = now + CANDIDATE_INTERVAL_MS;
        void link.candidateType().then((c) => {
          slot.candidate = c;
        });
      }
    });
  }

  /** Tell a phone whether its player has the ball. Sent only on change. */
  setPossession(player: number, v: Possession): void {
    const slot = this.slots[player];
    if (!slot || !slot.link || slot.possession === v) return;
    slot.possession = v;
    slot.link.sendControl({ t: 'possession', v });
  }

  /** Tell the phones whether their stick and buttons drive the menus. Sent only on change. */
  setMenu(on: boolean): void {
    if (this.menu === on) return;
    this.menu = on;
    for (const s of this.slots) s.link?.sendControl({ t: 'menu', on });
  }

  broadcastPause(paused: boolean): void {
    for (const s of this.slots) s.link?.sendControl({ t: 'pause', paused });
  }

  /** The newest input for a player, or null when the phone is gone or silent. */
  getInput(player: number): PadState | null {
    const slot = this.slots[player];
    if (!slot || !slot.link || !slot.state) return null;
    if (this.now() - slot.lastStateAt > STALE_INPUT_MS) return null;
    // a fresh aiming packet rides along (the host hands the state to `inputFromPad`, which reads it)
    if (slot.aim && this.now() - slot.lastAimAt <= STALE_INPUT_MS) return { ...slot.state, aim: slot.aim };
    return slot.state;
  }

  /**
   * The newest aiming packet for a player (the phone's tilt for penalties, free kicks and the goalkeeper's dive), or null when the phone
   * is gone, silent, or an older one that never sends it. For `inputFromPad`.
   */
  getAim(player: number): PadAim | null {
    const slot = this.slots[player];
    if (!slot || !slot.link || !slot.aim) return null;
    if (this.now() - slot.lastAimAt > STALE_INPUT_MS) return null;
    return slot.aim;
  }

  isConnected(player: number): boolean {
    return !!this.slots[player]?.link;
  }

  /** True when the player number has been taken by a phone at some point (even if it dropped). */
  isReserved(player: number): boolean {
    return this.slots[player]?.token != null;
  }

  info(player: number): ControllerInfo {
    const slot = this.slots[player];
    const now = this.lastNow || this.now();
    if (!slot) throw new Error('no such player');
    return {
      player,
      connected: !!slot.link,
      calibrated: slot.calibrated,
      channel: slot.link ? slot.link.channelKind : 'none',
      candidate: slot.candidate,
      delayMs: slot.delay.delayMs,
      packetsPerSecond: slot.rate.rate,
      lostPercent: slot.tracker.lostPercent,
      stale: !!slot.link && now - slot.lastStateAt > STALE_INPUT_MS,
      state: slot.state,
    };
  }

  close(): void {
    for (const s of this.slots) {
      if (s.link) {
        s.link.onClose = () => {};
        s.link.close();
      }
    }
    for (const p of this.pending) p.link.close();
  }
}
