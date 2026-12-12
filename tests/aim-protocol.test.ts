import { describe, expect, it } from 'vitest';
import { TiltProcessor, lateralOf } from '../src/input/tilt';
import { inputFromPad } from '../src/sim/input';
import type { TiltOutput } from '../src/input/tilt';
import {
  AIM_PACKET_BYTES,
  AIM_TWIST_UNIT,
  PACKET_BYTES,
  aimFromArray,
  aimToArray,
  decodeAim,
  decodeState,
  encodeAim,
  encodeState,
  isPadMessage,
} from '../src/net/protocol';
import type { HostMessage, PadAim, PadMessage, PadState } from '../src/net/protocol';
import { Room, STALE_INPUT_MS } from '../src/net/room';
import type { RoomEvents } from '../src/net/room';
import type { CandidateType, ChannelKind, ControllerLink } from '../src/net/transport';

/**
 * Milestone 4, step 3: what the phone sends for aiming (the 6-byte aiming packet, beside the 8-byte state packet, backward compatible),
 * how the tilt processor measures the sideways tilt and the twist from gravity, and how the room keeps the packet.
 */

const sample: PadAim = { seq: 7, lateral: -12, pitch: 9, twist: 240, clock: 1234 };

describe('the aiming packet', () => {
  it('is 6 bytes and round-trips (the twist in units of 8 degrees a second)', () => {
    const buf = encodeAim(sample);
    expect(buf.byteLength).toBe(AIM_PACKET_BYTES);
    expect(AIM_PACKET_BYTES).toBe(6);
    expect(decodeAim(buf)).toEqual(sample);
    // a twist that is not a multiple of the unit rounds to it
    expect(decodeAim(encodeAim({ ...sample, twist: 243 }))!.twist).toBe(240);
    expect(decodeAim(encodeAim({ ...sample, twist: -243 }))!.twist).toBe(-240);
  });

  it('clamps to what the bytes hold and wraps the sequence number and the clock', () => {
    const d = decodeAim(encodeAim({ seq: 256 + 3, lateral: 500, pitch: -500, twist: 99999, clock: 65536 + 9 }))!;
    expect(d.seq).toBe(3);
    expect(d.lateral).toBe(90);
    expect(d.pitch).toBe(-90);
    expect(d.twist).toBe(127 * AIM_TWIST_UNIT);
    expect(d.clock).toBe(9);
  });

  it('backward compatible: it is not a state packet, and a state packet is not an aiming packet', () => {
    // an old host reading the 6 bytes as a state packet gets nothing (it ignores it); a new host reading an 8-byte packet as aim gets nothing
    expect(decodeState(encodeAim(sample))).toBeNull();
    const state: PadState = { seq: 1, stickX: 5, stickY: -5, buttons: 3, tilt: 20, rawTilt: 10, clock: 77 };
    expect(encodeState(state).byteLength).toBe(PACKET_BYTES);
    expect(PACKET_BYTES).toBe(8);
    expect(decodeAim(encodeState(state))).toBeNull();
    expect(decodeState(encodeState(state))).toEqual(state);
    expect(decodeAim(new ArrayBuffer(5))).toBeNull();
    expect(decodeAim(new ArrayBuffer(7))).toBeNull();
  });

  it('has a JSON fallback (the same 6 bytes as numbers) that the control channel accepts', () => {
    const via = JSON.parse(JSON.stringify(aimToArray(sample)));
    expect(aimFromArray(via)).toEqual(sample);
    expect(aimFromArray([1, 2, 3])).toBeNull();
    expect(aimFromArray('x')).toBeNull();
    expect(aimFromArray([1, 2, 3, 4, 5, 'x'])).toBeNull();
    const msg: PadMessage = { t: 'aim', a: aimToArray(sample) };
    expect(isPadMessage(JSON.parse(JSON.stringify(msg)))).toBe(true);
    expect(isPadMessage({ t: 'aim' })).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------- the tilt maths

const G = 9.81;
const rad = (d: number) => (d * Math.PI) / 180;

/**
 * Gravity as a phone held in landscape reports it: `flat` degrees flatter than upright, `lat` degrees with the right edge down, on the
 * landscape side `side` (+1: the phone's top points left of the player, -1: right), as an Android (+1) or an iPhone (-1) signs it.
 * The vector is built in the player's own axes (right, up, out of the screen) and then put into the device's.
 */
function gravity(flat: number, lat: number, side: 1 | -1 = 1, sign: 1 | -1 = 1): [number, number, number] {
  const n = G * Math.sin(rad(flat));
  const v = G * Math.cos(rad(flat)) * Math.cos(rad(lat));
  const u = -G * Math.cos(rad(flat)) * Math.sin(rad(lat)); // the reaction vector leans to the high side: left, when the right edge is down
  return [sign * side * v, sign * -side * u, sign * n];
}

class Rig {
  t = 1000;
  p = new TiltProcessor();
  last!: TiltOutput;
  constructor(
    side: 1 | -1 = 1,
    public sign: 1 | -1 = 1,
  ) {
    this.p.landscapeSide = side;
  }
  hold(flat: number, lat: number, ms = 800): TiltOutput {
    const end = this.t + ms;
    while (this.t < end) {
      this.t += 16;
      const [x, y, z] = gravity(flat, lat, this.p.landscapeSide, this.sign);
      this.last = this.p.update(x, y, z, this.t);
    }
    return this.last;
  }
}

describe('the sideways tilt', () => {
  it('lateralOf gives the right edge down as positive, on both landscape sides and both platform signs', () => {
    for (const side of [1, -1] as const) {
      for (const sign of [1, -1] as const) {
        expect(lateralOf(...gravity(20, 0, side, sign), side, sign)).toBeCloseTo(0, 6);
        expect(lateralOf(...gravity(20, 15, side, sign), side, sign)).toBeCloseTo(15, 6);
        expect(lateralOf(...gravity(20, -15, side, sign), side, sign)).toBeCloseTo(-15, 6);
      }
    }
  });

  it('from the neutral set at pairing: 0 there, the tilt after it, whichever way the platform signs gravity', () => {
    for (const side of [1, -1] as const) {
      for (const sign of [1, -1] as const) {
        const r = new Rig(side, sign);
        r.hold(25, 3); // the hand is a little off true at pairing
        expect(r.p.setNeutral().ok).toBe(true);
        const o = r.hold(25, 3);
        expect(o.aimLateral).toBeCloseTo(0, 1);
        expect(o.aimPitch).toBeCloseTo(0, 1);
        expect(r.hold(25, 3 + 12).aimLateral).toBeCloseTo(12, 0);
        expect(r.hold(25, 3 - 12).aimLateral).toBeCloseTo(-12, 0);
        // forward is flatter, back is more upright
        expect(r.hold(25 + 10, 3).aimPitch).toBeCloseTo(10, 0);
        expect(r.hold(25 - 10, 3).aimPitch).toBeCloseTo(-10, 0);
      }
    }
  });

  it('the signs are one flip each in the config (the real phone decides)', () => {
    const r = new Rig();
    r.hold(25, 0);
    r.p.setNeutral();
    const before = r.hold(25, 10).aimLateral;
    const cfg = r.p.config.aim as { lateralSign: 1 | -1 };
    cfg.lateralSign = -1;
    const flipped = r.hold(25, 10).aimLateral;
    cfg.lateralSign = 1;
    expect(flipped).toBeCloseTo(-before, 2);
  });
});

describe('the twist, as a yaw rate from the gyroscope', () => {
  /**
   * Holds the phone at neutral, then turns it about the vertical (yaw) at `omega` deg/s (positive: to the left, counter-clockwise from above),
   * as the gyroscope reports it in the device's axes (beta about x, gamma about y, alpha about z): the vertical is the phone's up on its
   * screen, the device x axis times the landscape side.
   */
  function yaw(omega: number, side: 1 | -1, sign: 1 | -1): TiltOutput {
    const r = new Rig(side, sign);
    r.hold(5, 0);
    r.p.setNeutral();
    r.hold(5, 0, 400);
    const [x, y, z] = gravity(5, 0, side, sign);
    r.p.setRotation(side * omega, 0, 0);
    return r.p.update(x, y, z, (r.t += 16));
  }

  it('a pure yaw is a twist (positive to the right) and no sideways tilt, on both platforms and both landscape sides', () => {
    for (const side of [1, -1] as const) {
      for (const sign of [1, -1] as const) {
        const right = yaw(-400, side, sign);
        expect(right.aimTwist).toBeGreaterThan(380);
        expect(right.aimTwist).toBeLessThan(420);
        expect(Math.abs(right.aimLateral)).toBeLessThan(0.5);
        expect(yaw(400, side, sign).aimTwist).toBeLessThan(-380);
        expect(yaw(0, side, sign).aimTwist).toBeCloseTo(0, 6);
      }
    }
  });

  it("a pure roll (the steering-wheel turn, about the screen's normal) moves the mark and is no twist", () => {
    const r = new Rig();
    r.hold(2, 0);
    r.p.setNeutral();
    r.hold(2, 0, 400);
    // the phone is being rolled to the right: the gyroscope turns about z only
    r.p.setRotation(0, 0, 300);
    const [x, y, z] = gravity(2, 14);
    const o = r.p.update(x, y, z, (r.t += 16));
    expect(o.aimLateral).toBeGreaterThan(1.5); // one smoothed sample of a 14 degree roll
    expect(Math.abs(o.aimTwist)).toBeLessThan(40);
  });

  it('without a gyroscope there is no twist, and the sign is one flip in the config', () => {
    const r = new Rig();
    r.hold(5, 0);
    r.p.setNeutral();
    r.p.setRotation(null, null, null);
    const [x, y, z] = gravity(5, 0);
    expect(r.p.update(x, y, z, (r.t += 16)).aimTwist).toBe(0);
    r.p.setRotation(-300, 0, 0);
    const before = r.p.update(x, y, z, (r.t += 16)).aimTwist;
    const cfg = r.p.config.aim as { twistSign: 1 | -1 };
    cfg.twistSign = -1;
    const flipped = r.p.update(x, y, z, (r.t += 16)).aimTwist;
    cfg.twistSign = 1;
    expect(flipped).toBeCloseTo(-before, 6);
    expect(before).toBeGreaterThan(250);
  });
});

// ---------------------------------------------------------------------------------------------------------------- the room keeps it

class FakeLink implements ControllerLink {
  open = true;
  channelKind: ChannelKind = 'unreliable';
  sent: HostMessage[] = [];
  onMessage: (m: PadMessage) => void = () => {};
  onState: (s: PadState) => void = () => {};
  onAim?: (a: PadAim) => void;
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
}

describe('the room and the aiming packet', () => {
  function setup() {
    let now = 1000;
    const events: RoomEvents = { onJoin: () => {}, onDrop: () => {}, onFeint: () => {}, onPause: () => {}, onCalibrated: () => {} };
    const room = new Room(events, () => now);
    const link = new FakeLink('peer-a');
    room.handleLink(link);
    return { room, link, advance: (ms: number) => (now += ms) };
  }

  it('keeps the newest packet of a phone that has said hello, forgets it when stale or dropped, and has none for an old phone', () => {
    const { room, link, advance } = setup();
    expect(room.getAim(0)).toBeNull();
    link.onMessage({ t: 'hello', token: 'a' });
    expect(room.getAim(0)).toBeNull(); // an old phone never sends one
    link.onAim?.(sample);
    expect(room.getAim(0)).toEqual(sample);
    advance(STALE_INPUT_MS - 10);
    expect(room.getAim(0)).toEqual(sample);
    advance(20);
    expect(room.getAim(0)).toBeNull();
    link.onAim?.({ ...sample, seq: 8 });
    expect(room.getAim(0)?.seq).toBe(8);
    link.onClose();
    expect(room.getAim(0)).toBeNull();
    expect(room.getAim(1)).toBeNull();
  });

  it("hands the aiming packet to the host with the state, so inputFromPad makes the input's tilt (no host change needed)", () => {
    const { room, link, advance } = setup();
    link.onMessage({ t: 'hello', token: 'a' });
    link.onState({ seq: 1, stickX: 10, stickY: 0, buttons: 0, tilt: 0, rawTilt: 0, clock: 0 });
    expect(room.getInput(0)!.stickX).toBe(10);
    expect(inputFromPad(room.getInput(0)!).aim).toBeUndefined();
    link.onAim?.(sample);
    expect(inputFromPad(room.getInput(0)!).aim).toEqual({ x: sample.lateral, y: sample.pitch, twist: sample.twist });
    advance(STALE_INPUT_MS + 10);
    link.onState({ seq: 2, stickX: 11, stickY: 0, buttons: 0, tilt: 0, rawTilt: 0, clock: 0 });
    expect(inputFromPad(room.getInput(0)!).aim).toBeUndefined(); // the packet is stale: the stick aims
  });

  it('ignores an aiming packet from a link that has not said hello', () => {
    const { room, link } = setup();
    // before hello the link has no onAim hook at all: nothing is kept
    expect(link.onAim).toBeUndefined();
    expect(room.getAim(0)).toBeNull();
  });
});
