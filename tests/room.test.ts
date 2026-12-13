import { describe, expect, it } from 'vitest';
import type { HostMessage, PadMessage, PadState } from '../src/net/protocol';
import { Room, DEAD_AFTER_MS, STALE_INPUT_MS } from '../src/net/room';
import type { RoomEvents } from '../src/net/room';
import type { CandidateType, ChannelKind, ControllerLink } from '../src/net/transport';

class FakeLink implements ControllerLink {
  open = true;
  channelKind: ChannelKind = 'unreliable';
  sent: HostMessage[] = [];
  onMessage: (m: PadMessage) => void = () => {};
  onState: (s: PadState) => void = () => {};
  onClose: () => void = () => {};
  constructor(readonly id: string) {}
  sendControl(m: HostMessage): void {
    this.sent.push(m);
  }
  async candidateType(): Promise<CandidateType> {
    return 'host';
  }
  close(): void {
    this.open = false;
  }
  // test helpers
  say(m: PadMessage): void {
    this.onMessage(m);
  }
  state(seq: number, x = 0): void {
    this.onState({ seq, stickX: x, stickY: 0, buttons: 0, tilt: 0, rawTilt: 0, clock: 0 });
  }
}

function setup() {
  let now = 1000;
  const log: string[] = [];
  const events: RoomEvents = {
    onJoin: (p, r) => log.push(`join ${p}${r ? ' again' : ''}`),
    onDrop: (p) => log.push(`drop ${p}`),
    onFeint: (p, d) => log.push(`feint ${p} ${d}`),
    onPause: (p, on) => log.push(`pause ${p}${on === undefined ? '' : on ? ' on' : ' off'}`),
    onGear: (p, open) => log.push(`gear ${p} ${open ? 'open' : 'closed'}`),
    onCalibrated: (p) => log.push(`cal ${p}`),
  };
  const room = new Room(events, () => now);
  const add = (token: string) => {
    const l = new FakeLink(`peer-${token}`);
    room.handleLink(l);
    l.say({ t: 'hello', token });
    return l;
  };
  return { room, log, add, advance: (ms: number) => (now += ms), now: () => now };
}

describe('room', () => {
  it('first phone is Player 1, second is Player 2, third gets "full"', () => {
    const { room, add, log, advance } = setup();
    const a = add('a');
    const b = add('b');
    expect(a.sent[0]).toEqual({ t: 'welcome', player: 0, reconnect: false });
    expect(b.sent[0]).toEqual({ t: 'welcome', player: 1, reconnect: false });
    const c = add('c');
    expect(c.sent).toEqual([{ t: 'full' }]);
    expect(log).toEqual(['join 0', 'join 1']);
    advance(500);
    room.update();
    expect(c.open).toBe(false);
  });

  it('keeps only the newest input and ignores input before hello', () => {
    const { room, add } = setup();
    const raw = new FakeLink('x');
    room.handleLink(raw);
    raw.state(1, 100);
    expect(room.getInput(0)).toBeNull();
    const a = add('a');
    a.state(5, 50);
    a.state(4, 99); // older: dropped
    a.state(7, 70);
    expect(room.getInput(0)?.stickX).toBe(70);
    expect(room.info(0).lostPercent).toBeGreaterThan(0); // 6 was skipped
  });

  it('a silent phone gives no input (the player stops) and is flagged stale', () => {
    const { room, add, advance } = setup();
    const a = add('a');
    a.state(1, 100);
    expect(room.getInput(0)).not.toBeNull();
    advance(STALE_INPUT_MS + 10);
    expect(room.getInput(0)).toBeNull();
    room.update();
    expect(room.info(0).stale).toBe(true);
  });

  it('measures delay as round trip / 2 from ping and pong', () => {
    const { room, add, advance } = setup();
    const a = add('a');
    room.update(); // sends ping 1
    const ping = a.sent.find((m) => m.t === 'ping');
    expect(ping).toBeTruthy();
    advance(30);
    a.say({ t: 'pong', id: (ping as { id: number }).id });
    expect(room.info(0).delayMs).toBeCloseTo(15);
  });

  it('drops a link that stops answering pings, and the same phone gets its number back', () => {
    const { room, add, advance, log } = setup();
    const a = add('a');
    add('b');
    for (let i = 0; i < DEAD_AFTER_MS / 500 + 2; i++) {
      advance(500);
      room.update();
    }
    expect(room.isConnected(0)).toBe(false);
    expect(log).toContain('drop 0');
    expect(room.isReserved(0)).toBe(true);
    expect(a.open).toBe(false);
    // a stranger cannot take the reserved slot, the same phone can
    const again = add('a');
    expect(again.sent[0]).toEqual({ t: 'welcome', player: 0, reconnect: true });
    expect(room.isConnected(0)).toBe(true);
  });

  it('does not drop phones when the host page itself was frozen (hidden tab)', () => {
    const { room, add, advance } = setup();
    add('a');
    room.update();
    advance(DEAD_AFTER_MS + 4000); // the host did not run at all
    room.update();
    expect(room.isConnected(0)).toBe(true);
    // but a phone that stays silent while the host runs normally is still dropped
    for (let i = 0; i < DEAD_AFTER_MS / 500 + 2; i++) {
      advance(500);
      room.update();
    }
    expect(room.isConnected(0)).toBe(false);
  });

  it('a link that closes drops its player at once', () => {
    const { room, add, log } = setup();
    const a = add('a');
    a.onClose();
    expect(room.isConnected(0)).toBe(false);
    expect(log).toContain('drop 0');
    expect(room.getInput(0)).toBeNull();
  });

  it('a reconnect replaces a still-open old link without a drop event for the new one', () => {
    const { room, add, log } = setup();
    const old = add('a');
    const fresh = add('a');
    expect(old.open).toBe(false);
    expect(fresh.sent[0]).toEqual({ t: 'welcome', player: 0, reconnect: true });
    expect(log.filter((l) => l.startsWith('drop'))).toEqual([]);
    fresh.state(1, 20);
    expect(room.getInput(0)?.stickX).toBe(20);
  });

  it('forwards feint, pause and calibrated, and sends possession only on change', () => {
    const { room, add, log } = setup();
    const a = add('a');
    a.say({ t: 'calibrated' });
    a.say({ t: 'feint', dir: -1 });
    a.say({ t: 'pause' });
    expect(log).toEqual(['join 0', 'cal 0', 'feint 0 -1', 'pause 0']);
    room.setPossession(0, 'defence');
    room.setPossession(0, 'defence');
    room.setPossession(0, 'attack');
    expect(a.sent.filter((m) => m.t === 'possession')).toEqual([
      { t: 'possession', v: 'defence' },
      { t: 'possession', v: 'attack' },
    ]);
  });

  it('a phone is ready only once it has tapped Ready on this link: a reloaded phone on its ready screen is not (finding 1a)', () => {
    const { room, add } = setup();
    const a = add('a');
    expect(room.isConnected(0)).toBe(true);
    expect(room.isReady(0)).toBe(false);
    a.say({ t: 'calibrated' });
    expect(room.isReady(0)).toBe(true);
    a.onClose();
    expect(room.isReady(0)).toBe(false);
    // the same phone, its page reloaded: linked again, not ready until it says so again
    const again = add('a');
    expect(again.sent[0]).toEqual({ t: 'welcome', player: 0, reconnect: true });
    expect(room.isReady(0)).toBe(false);
    again.say({ t: 'calibrated' });
    expect(room.isReady(0)).toBe(true);
  });

  it('passes on what a pause asks for, and the settings panel opening and closing', () => {
    const { add, log } = setup();
    const gear: string[] = [];
    const a = add('a');
    a.say({ t: 'pause', on: true });
    a.say({ t: 'pause', on: false });
    a.say({ t: 'gear', open: true });
    a.say({ t: 'gear', open: false });
    expect(log.slice(-4)).toEqual(['pause 0 on', 'pause 0 off', 'gear 0 open', 'gear 0 closed']);
    void gear;
  });

  it('after a reload of the computer page the phones of the page before get their own numbers back, in any order (finding 2)', () => {
    const { room, add, advance } = setup();
    room.restore(['phone-a', 'phone-b']);
    expect(room.isReserved(0) && room.isReserved(1)).toBe(true);
    expect(room.isConnected(0)).toBe(false);
    const b = add('phone-b'); // player 2 is quicker
    const a = add('phone-a');
    expect(b.sent[0]).toEqual({ t: 'welcome', player: 1, reconnect: true });
    expect(a.sent[0]).toEqual({ t: 'welcome', player: 0, reconnect: true });
    expect(room.tokens()).toEqual(['phone-a', 'phone-b']);
    // a stranger meanwhile gets "full"; a kept number nobody comes back for is freed like any drop
    const { room: r2, add: add2, advance: adv2 } = setup();
    r2.restore(['gone', null]);
    adv2(61_000);
    r2.update();
    expect(r2.isReserved(0)).toBe(false);
    expect(add2('new').sent[0]).toEqual({ t: 'welcome', player: 0, reconnect: false });
    void advance;
  });

  it('closes a link that never says hello', () => {
    const { room, advance } = setup();
    const l = new FakeLink('mute');
    room.handleLink(l);
    advance(6000);
    room.update();
    expect(l.open).toBe(false);
  });
});
