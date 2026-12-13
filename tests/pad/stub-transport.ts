/**
 * A stand-in for `src/net/transport.ts` on the phone page, used only by the headless pad checks (tests/pad/*.mjs swap it in through a
 * Vite plugin; it is never part of a build). No broker and no internet: the "computer" is a real `Room` running in the same page, so the
 * packets go through the real encoder, the real sequence tracker and the real seat logic. `window.__stub` drives it and reads its log.
 */
import { decodeAim, decodeState, encodeAim, encodeState } from '../../src/net/protocol';
import type { HostMessage, PadAim, PadMessage, PadState } from '../../src/net/protocol';
import { Room } from '../../src/net/room';
import { NO_PATH_MESSAGE } from '../../src/net/transport';
import type { CandidateType, ChannelKind, ControllerLink, PadLink, PadTransport } from '../../src/net/transport';

interface Sent {
  t: number;
  s: PadState;
}

const stub = {
  /** What the next `connect` does: link, fail as the broker would, fail as a wrong room would, or never answer. */
  // a page that boots and joins by itself (a remembered game) is told what to answer before it loads: `window.__stubAnswer`
  answer: ((window as unknown as { __stubAnswer?: string }).__stubAnswer ?? 'ok') as 'ok' | 'broker' | 'room' | 'network' | 'never',
  connects: 0,
  /** Milliseconds each `connect` takes. */
  delay: 30,
  sent: [] as Sent[],
  aims: 0,
  control: [] as PadMessage[],
  /** While true nothing reaches the computer and no pings come back (the Wi-Fi went away without a word). */
  silent: false,
  events: [] as string[],
  links: [] as PairLink[],
  room: null as unknown as Room,
  say(m: HostMessage): void {
    stub.links.at(-1)?.toPad(m);
  },
  /** The link drops, as when the computer or the Wi-Fi goes away. */
  drop(): void {
    stub.links.at(-1)?.die();
  },
  /** Fills the second seat or both, so the next phone is told the room is full. */
  fill(): void {
    for (const id of ['x', 'y']) {
      const l = new PairLink(id);
      stub.room.handleLink(l.host);
      l.host.onMessage({ t: 'hello', token: id });
    }
  },
};

class PairLink {
  open = true;
  readonly host: ControllerLink;
  readonly pad: PadLink;
  constructor(readonly id: string) {
    const self = this;
    this.host = {
      id,
      get open() {
        return self.open;
      },
      channelKind: 'unreliable' as ChannelKind,
      onMessage: () => {},
      onState: () => {},
      onAim: () => {},
      onClose: () => {},
      sendControl: (m) => self.toPad(m),
      candidateType: async (): Promise<CandidateType> => 'host',
      close: () => self.die(),
    };
    this.pad = {
      get open() {
        return self.open;
      },
      channelKind: 'unreliable' as ChannelKind,
      onMessage: () => {},
      onClose: () => {},
      sendControl: (m) => {
        stub.control.push(m);
        if (!stub.silent) self.host.onMessage(m);
      },
      sendState: (s) => {
        stub.sent.push({ t: performance.now(), s: { ...s } });
        if (stub.silent) return;
        const d = decodeState(encodeState(s));
        if (d) self.host.onState(d);
      },
      sendAim: (a: PadAim) => {
        stub.aims++;
        const d = decodeAim(encodeAim(a));
        if (d && !stub.silent) self.host.onAim?.(d);
      },
      close: () => self.die(true),
    };
  }
  toPad(m: HostMessage): void {
    if (stub.silent || !this.open) return;
    // through JSON, as the real control channel sends it
    const copy = JSON.parse(JSON.stringify(m)) as HostMessage;
    setTimeout(() => this.open && this.pad.onMessage(copy), 0);
  }
  die(quiet = false): void {
    if (!this.open) return;
    this.open = false;
    this.host.onClose();
    if (!quiet) this.pad.onClose();
  }
}

stub.room = new Room(
  {
    onJoin: (p, r) => stub.events.push(`join ${p}${r ? ' again' : ''}`),
    onDrop: (p) => stub.events.push(`drop ${p}`),
    onFeint: (p, d) => stub.events.push(`feint ${p} ${d}`),
    onPause: (p) => stub.events.push(`pause ${p}`),
    onCalibrated: (p) => stub.events.push(`calibrated ${p}`),
  },
  () => performance.now(),
);
setInterval(() => stub.room.update(), 100);

export class PeerPadTransport implements PadTransport {
  async connect(_room: string, hello: PadMessage): Promise<PadLink> {
    stub.connects++;
    const answer = stub.answer;
    await new Promise((r) => setTimeout(r, stub.delay));
    if (answer === 'never') return new Promise(() => {});
    // the words the real one uses (src/net/transport.ts)
    if (answer === 'broker') throw new Error('Link error (network): Lost connection to server.');
    if (answer === 'room') throw new Error('That room was not found. Check the code on the computer screen.');
    // the words the real one uses when the pairing service found the room but no path could be made (different networks)
    if (answer === 'network') throw new Error(NO_PATH_MESSAGE);
    const l = new PairLink(`pad-${stub.connects}`);
    stub.links.push(l);
    stub.room.handleLink(l.host);
    setTimeout(() => l.pad.sendControl(hello), 0);
    return l.pad;
  }
}

(window as unknown as { __stub: unknown }).__stub = stub;
