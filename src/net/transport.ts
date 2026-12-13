/**
 * Everything that touches the phone link sits here, behind two small interfaces.
 * The game only sees `HostTransport` and `ControllerLink`. PeerJS is one adapter.
 *
 * Two channels per phone:
 *  - control: the PeerJS DataConnection, reliable, JSON
 *  - input: a second NEGOTIATED data channel (id 50, unordered, maxRetransmits 0) made on
 *    `conn.peerConnection` by both sides. PeerJS's own channel always retransmits, so
 *    the fast 60 Hz input cannot ride on it without queueing behind lost packets.
 */
import { Peer } from 'peerjs';
import type { DataConnection } from 'peerjs';
import {
  INPUT_CHANNEL,
  AIM_PACKET_BYTES,
  aimFromArray,
  aimToArray,
  decodeAim,
  decodeState,
  encodeAim,
  hostPeerId,
  isHostMessage,
  isPadMessage,
  makeRoomCode,
  stateFromArray,
  stateToArray,
  encodeState,
} from './protocol';
import type { HostMessage, PadAim, PadMessage, PadState } from './protocol';

/** What the packets really arrived on, not what was created. */
export type ChannelKind = 'none' | 'unreliable' | 'fallback';

export type CandidateType = 'host' | 'srflx' | 'prflx' | 'relay' | 'unknown';

// ---------------------------------------------------------------- interfaces

export interface ControllerLink {
  /** The phone's peer id on the broker. */
  readonly id: string;
  readonly open: boolean;
  /** Which channel the newest input packet came in on. */
  readonly channelKind: ChannelKind;
  onMessage: (m: PadMessage) => void;
  onState: (s: PadState) => void;
  /** The phone's aiming packet (Milestone 4, step 3), when it sends one. Optional so a link that knows nothing of it still fits. */
  onAim?: (a: PadAim) => void;
  onClose: () => void;
  sendControl(m: HostMessage): void;
  candidateType(): Promise<CandidateType>;
  close(): void;
}

export interface HostTransport {
  /** Registers a room on the broker. Resolves with the room code. */
  open(): Promise<string>;
  onLink: (link: ControllerLink) => void;
  onError: (message: string) => void;
  close(): void;
}

export interface PadLink {
  readonly open: boolean;
  /** The input channel type in use. */
  readonly channelKind: ChannelKind;
  onMessage: (m: HostMessage) => void;
  onClose: () => void;
  sendControl(m: PadMessage): void;
  /** Sends on the fast channel, or on the control channel as a fallback. Old packets are never queued. */
  sendState(s: PadState): void;
  /** Sends the aiming packet (Milestone 4, step 3) the same way. Optional so a link that knows nothing of it still fits. */
  sendAim?(a: PadAim): void;
  close(): void;
}

export interface PadTransport {
  connect(room: string, hello: PadMessage): Promise<PadLink>;
}

// ---------------------------------------------------------------- shared helpers

function makeInputChannel(pc: RTCPeerConnection): RTCDataChannel | null {
  try {
    const ch = pc.createDataChannel(INPUT_CHANNEL.label, {
      negotiated: true,
      id: INPUT_CHANNEL.id,
      ordered: false,
      maxRetransmits: 0,
    });
    ch.binaryType = 'arraybuffer';
    return ch;
  } catch (err) {
    console.warn('input channel could not be created, falling back to the control channel', err);
    return null;
  }
}

async function selectedCandidateType(pc: RTCPeerConnection): Promise<CandidateType> {
  try {
    const stats = await pc.getStats();
    const byId = new Map<string, Record<string, unknown>>();
    stats.forEach((r: Record<string, unknown>) => byId.set(String(r.id), r));
    let pairId: string | undefined;
    byId.forEach((r) => {
      if (r.type === 'transport' && typeof r.selectedCandidatePairId === 'string') {
        pairId = r.selectedCandidatePairId;
      }
    });
    let pair = pairId ? byId.get(pairId) : undefined;
    if (!pair) {
      byId.forEach((r) => {
        if (r.type === 'candidate-pair' && (r.selected === true || (r.nominated === true && r.state === 'succeeded'))) {
          pair = r;
        }
      });
    }
    const local = pair ? byId.get(String(pair.localCandidateId)) : undefined;
    const t = local?.candidateType;
    if (t === 'host' || t === 'srflx' || t === 'prflx' || t === 'relay') return t;
  } catch {
    // fall through
  }
  return 'unknown';
}

// ---------------------------------------------------------------- host side

class PeerControllerLink implements ControllerLink {
  readonly id: string;
  channelKind: ChannelKind = 'none';
  onMessage: (m: PadMessage) => void = () => {};
  onState: (s: PadState) => void = () => {};
  onAim: (a: PadAim) => void = () => {};
  onClose: () => void = () => {};
  private input: RTCDataChannel | null;
  private closed = false;

  constructor(private readonly conn: DataConnection) {
    this.id = conn.peer;
    this.input = makeInputChannel(conn.peerConnection);
    if (this.input) {
      this.input.onmessage = (ev: MessageEvent) => {
        const buf = ev.data as ArrayBuffer;
        if (buf.byteLength === AIM_PACKET_BYTES) {
          const a = decodeAim(buf);
          if (a) this.onAim(a);
          return;
        }
        const s = decodeState(buf);
        if (!s) return;
        this.channelKind = 'unreliable';
        this.onState(s);
      };
    }
    conn.on('data', (data: unknown) => {
      if (!isPadMessage(data)) return;
      if (data.t === 'aim') {
        const a = aimFromArray(data.a);
        if (a) this.onAim(a);
        return;
      }
      if (data.t === 'state') {
        const s = stateFromArray(data.a);
        if (s) {
          this.channelKind = 'fallback';
          this.onState(s);
        }
        return;
      }
      this.onMessage(data);
    });
    const finish = () => {
      if (this.closed) return;
      this.closed = true;
      this.onClose();
    };
    conn.on('close', finish);
    conn.on('error', finish);
    conn.on('iceStateChanged', (st) => {
      if (st === 'failed' || st === 'closed') finish();
    });
  }

  get open(): boolean {
    return !this.closed && this.conn.open;
  }

  sendControl(m: HostMessage): void {
    if (!this.conn.open) return;
    void this.conn.send(m);
  }

  candidateType(): Promise<CandidateType> {
    return selectedCandidateType(this.conn.peerConnection);
  }

  close(): void {
    if (!this.closed) {
      this.closed = true;
    }
    try {
      this.input?.close();
      this.conn.close();
    } catch {
      // already closed
    }
  }
}

/**
 * Registers a room: the kept code first (again while the broker still says it is taken, see `KEEP_TRIES`), then new codes. Pure apart from
 * the `register` it is handed, so it is tested without the broker (tests/room-keep.test.ts).
 */
export async function registerRoom(
  register: (code: string) => Promise<'ok' | 'taken' | string>,
  makeCode: () => string,
  keep: string | null,
  wait: (ms: number) => Promise<void>,
): Promise<string> {
  if (keep) {
    for (let i = 0; i < KEEP_TRIES; i++) {
      const result = await register(keep);
      if (result === 'ok') return keep;
      if (result !== 'taken') throw new Error(result);
      if (i < KEEP_TRIES - 1) await wait(KEEP_WAIT_MS);
    }
  }
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = makeCode();
    const result = await register(code);
    if (result === 'ok') return code;
    if (result !== 'taken') throw new Error(result);
  }
  throw new Error('Could not find a free room code. Reload the page.');
}

/** A reloaded page asks for its old code this many times, this far apart (about 8 s in all), before it takes a new one. */
export const KEEP_TRIES = 6;
export const KEEP_WAIT_MS = 1500;

export class PeerHostTransport implements HostTransport {
  onLink: (link: ControllerLink) => void = () => {};
  onError: (message: string) => void = () => {};
  private peer: Peer | null = null;

  /**
   * `keep`: the code this page had before it was reloaded (sessionStorage). It is asked for first, and again for a few seconds while the broker
   * still holds it for the page that went away, so the phones of that page find this one by themselves. Then a new code.
   */
  constructor(
    private readonly makeCode: () => string = makeRoomCode,
    private readonly keep: string | null = null,
    private readonly wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  open(): Promise<string> {
    return registerRoom((code) => this.tryRegister(code), this.makeCode, this.keep, this.wait);
  }

  private tryRegister(code: string): Promise<'ok' | 'taken' | string> {
    return new Promise((resolve) => {
      const peer = new Peer(hostPeerId(code), { debug: 1 });
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        peer.destroy();
        resolve('The pairing broker did not answer in 15 seconds. Check the internet connection and reload.');
      }, 15000);
      peer.on('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.peer = peer;
        peer.on('connection', (conn) => {
          conn.on('open', () => this.onLink(new PeerControllerLink(conn)));
        });
        peer.on('disconnected', () => {
          // The broker connection dropped. Existing phone links keep working; try to get the room code back.
          if (!peer.destroyed) {
            try {
              peer.reconnect();
            } catch {
              // ignore
            }
          }
        });
        resolve('ok');
      });
      peer.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          peer.destroy();
          resolve(err.type === 'unavailable-id' ? 'taken' : `Broker error (${err.type}): ${err.message}`);
          return;
        }
        this.onError(`Broker error (${err.type}): ${err.message}`);
      });
    });
  }

  close(): void {
    this.peer?.destroy();
    this.peer = null;
  }
}

// ---------------------------------------------------------------- pad side

class PeerPadLink implements PadLink {
  channelKind: ChannelKind = 'none';
  onMessage: (m: HostMessage) => void = () => {};
  onClose: () => void = () => {};
  private input: RTCDataChannel | null;
  private closed = false;
  private readonly sendBuf = new ArrayBuffer(8);
  private readonly aimBuf = new ArrayBuffer(AIM_PACKET_BYTES);

  constructor(
    private readonly conn: DataConnection,
    private readonly peer: Peer,
  ) {
    this.input = makeInputChannel(conn.peerConnection);
    if (this.input) {
      this.input.onopen = () => {
        this.channelKind = 'unreliable';
      };
      if (this.input.readyState === 'open') this.channelKind = 'unreliable';
    } else {
      this.channelKind = 'fallback';
    }
    conn.on('data', (data: unknown) => {
      if (isHostMessage(data)) this.onMessage(data);
    });
    const finish = () => {
      if (this.closed) return;
      this.closed = true;
      this.onClose();
    };
    conn.on('close', finish);
    conn.on('error', finish);
    conn.on('iceStateChanged', (st) => {
      if (st === 'failed' || st === 'closed') finish();
    });
  }

  get open(): boolean {
    return !this.closed && this.conn.open;
  }

  sendControl(m: PadMessage): void {
    if (!this.conn.open) return;
    void this.conn.send(m);
  }

  sendState(s: PadState): void {
    if (!this.conn.open) return;
    const ch = this.input;
    if (ch && ch.readyState === 'open') {
      if (ch.bufferedAmount > 512) return; // never queue: drop this one, the next is newer
      encodeState(s, this.sendBuf);
      ch.send(this.sendBuf);
      this.channelKind = 'unreliable';
    } else {
      this.channelKind = 'fallback';
      void this.conn.send({ t: 'state', a: stateToArray(s) } satisfies PadMessage);
    }
  }

  sendAim(a: PadAim): void {
    if (!this.conn.open) return;
    const ch = this.input;
    if (ch && ch.readyState === 'open') {
      if (ch.bufferedAmount > 512) return;
      encodeAim(a, this.aimBuf);
      ch.send(this.aimBuf);
    } else {
      void this.conn.send({ t: 'aim', a: aimToArray(a) } satisfies PadMessage);
    }
  }

  close(): void {
    this.closed = true;
    try {
      this.input?.close();
      this.conn.close();
      this.peer.destroy();
    } catch {
      // already closed
    }
  }
}

/**
 * What the phone is told when the pairing service found the computer's room but the two could not make a path for the packets (the ICE
 * checks failed or never finished). The usual cause is a phone and a computer on different networks. The list of servers is PeerJS's default
 * (docs/research.md, "Different networks": its two free relays no longer exist), so there is no relay to fall back to. `troubleOf`
 * (src/pad/joiner.ts) reads it by its words.
 */
export const NO_PATH_MESSAGE = 'No path to the computer. Is the game page still open on it? If the phone is on mobile data or a different network, put it on the same Wi-Fi as the computer.';
/** The pairing service never answered the phone at all. */
export const NO_BROKER_MESSAGE = 'The pairing broker did not answer in 20 seconds. Check the phone\'s internet connection.';
/** The pad waits this long for a link before it gives an attempt up. */
export const PAD_PATIENCE_MS = 20000;

export class PeerPadTransport implements PadTransport {
  connect(room: string, hello: PadMessage): Promise<PadLink> {
    return new Promise((resolve, reject) => {
      const peer = new Peer({ debug: 1 });
      let settled = false;
      /** The link to the room, once the pairing service has passed the phone's offer on. */
      let made: DataConnection | null = null;
      const fail = (msg: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          peer.destroy();
        } catch {
          // ignore
        }
        reject(new Error(msg));
      };
      // the room was found (a link was made) but nothing came of it: no path between the two. Never even reached the service: the service.
      const timer = setTimeout(() => fail(made ? NO_PATH_MESSAGE : NO_BROKER_MESSAGE), PAD_PATIENCE_MS);
      peer.on('error', (err) => {
        if (err.type === 'peer-unavailable') fail('That room was not found. Check the code on the computer screen.');
        else fail(`Link error (${err.type}): ${err.message}`);
      });
      peer.on('open', () => {
        const conn = peer.connect(hostPeerId(room), { reliable: true, serialization: 'json' });
        made = conn;
        // the browser says the checks failed (often long after the patience is over, but when it is sooner, say so sooner)
        conn.on('iceStateChanged', (st) => {
          if (st === 'failed') fail(NO_PATH_MESSAGE);
        });
        conn.on('open', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const link = new PeerPadLink(conn, peer);
          link.sendControl(hello);
          resolve(link);
        });
        // a link to a room that is not there also closes; the broker's "not found" comes a moment later and is the true reason, so it wins
        // (the phone tells a computer that started a new game apart from a bad link by it: src/pad/joiner.ts)
        const later = (msg: string) => setTimeout(() => fail(msg), 600);
        conn.on('error', (err) => later(`Link error (${err.type}): ${err.message}`));
        conn.on('close', () => later('The computer closed the link.'));
      });
    });
  }
}
