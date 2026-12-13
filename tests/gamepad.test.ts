import { describe, expect, it } from 'vitest';
import { GP, GamepadHub, mapGamepad, padFamily, stickOf, type PadEvent, type PadLike } from '../src/input/gamepad';
import type { GamepadLink } from '../src/input/gamepad';
import { AIM } from '../src/sim/aim';
import { BTN } from '../src/net/protocol';
import { inputFromPad } from '../src/sim/input';
import { Room } from '../src/net/room';
import type { PadState } from '../src/net/protocol';

/** A fake `Gamepad` with the standard mapping: 17 buttons and 4 axes. */
class FakePad implements PadLike {
  index: number;
  id: string;
  connected = true;
  mapping = 'standard';
  buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
  axes = [0, 0, 0, 0];
  constructor(index = 0, id = 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)') {
    this.index = index;
    this.id = id;
  }
  press(...n: number[]): this {
    for (const i of n) this.buttons[i] = { pressed: true, value: 1 };
    return this;
  }
  release(...n: number[]): this {
    for (const i of n) this.buttons[i] = { pressed: false, value: 0 };
    return this;
  }
  trigger(n: number, v: number): this {
    this.buttons[n] = { pressed: v > 0.5, value: v };
    return this;
  }
  stick(x: number, y: number): this {
    this.axes[0] = x;
    this.axes[1] = y;
    return this;
  }
  right(x: number, y: number): this {
    this.axes[2] = x;
    this.axes[3] = y;
    return this;
  }
}

describe('the gamepad mapping', () => {
  it('a stick has a dead centre, no jump where it ends, and up is positive', () => {
    expect(stickOf(0.1, 0.1)).toEqual({ x: 0, y: 0 });
    const s = stickOf(1, 0);
    expect(s.x).toBeCloseTo(1, 5);
    const up = stickOf(0, -1); // the browser's up is negative
    expect(up.y).toBeCloseTo(1, 5);
    // just outside the dead centre the push starts from zero, not from a lump
    expect(stickOf(0.2, 0).x).toBeLessThan(0.05);
    // never longer than a full push, even from a square-gated stick in the corner
    const c = stickOf(1, 1);
    expect(Math.hypot(c.x, c.y)).toBeCloseTo(1, 5);
    // nonsense from a broken pad is a rest
    expect(stickOf(NaN, Infinity)).toEqual({ x: 0, y: 0 });
  });

  it('left stick moves; the d-pad moves when the stick rests', () => {
    expect(mapGamepad(new FakePad().stick(1, 0), false)).toMatchObject({ stickX: 127, stickY: 0 });
    expect(mapGamepad(new FakePad().stick(0, -1), false)).toMatchObject({ stickX: 0, stickY: 127 });
    expect(mapGamepad(new FakePad().press(GP.left), false)).toMatchObject({ stickX: -127, stickY: 0 });
    const diag = mapGamepad(new FakePad().press(GP.up, GP.right), false);
    expect(Math.hypot(diag.stickX, diag.stickY)).toBeLessThanOrEqual(128);
    // a stick that is pushed wins over the d-pad
    expect(mapGamepad(new FakePad().stick(1, 0).press(GP.left), false).stickX).toBe(127);
  });

  it('the four face buttons are pass, shoot, through and long', () => {
    expect(mapGamepad(new FakePad().press(GP.a), false).buttons).toBe(BTN.pass);
    expect(mapGamepad(new FakePad().press(GP.x), false).buttons).toBe(BTN.shoot);
    expect(mapGamepad(new FakePad().press(GP.y), false).buttons).toBe(BTN.through);
    expect(mapGamepad(new FakePad().press(GP.b), false).buttons).toBe(BTN.long);
    expect(mapGamepad(new FakePad().press(GP.a, GP.y), false).buttons).toBe(BTN.pass | BTN.through);
  });

  it('R2 sprints as far as it is pushed, L2 is close control, and they come out as a phone tilt does', () => {
    expect(mapGamepad(new FakePad().trigger(GP.rt, 1), false).tilt).toBe(127);
    expect(mapGamepad(new FakePad().trigger(GP.rt, 0.5), false).tilt).toBe(64);
    expect(mapGamepad(new FakePad().trigger(GP.lt, 1), false).tilt).toBe(-127);
    expect(mapGamepad(new FakePad().trigger(GP.rt, 0.02), false).tilt).toBe(0);
    // both: the one pushed further wins
    expect(mapGamepad(new FakePad().trigger(GP.rt, 0.4).trigger(GP.lt, 0.9), false).tilt).toBeLessThan(0);
    // and the simulation reads it as it reads a phone
    const s = mapGamepad(new FakePad().trigger(GP.rt, 0.5), false);
    const input = inputFromPad({ seq: 0, stickX: 0, stickY: 0, buttons: s.buttons, tilt: s.tilt, rawTilt: 0, clock: 0 });
    expect(input.sprint).toBeCloseTo(0.5, 1);
    const c = mapGamepad(new FakePad().trigger(GP.lt, 1), false);
    expect(inputFromPad({ seq: 0, stickX: 0, stickY: 0, buttons: c.buttons, tilt: c.tilt, rawTilt: 0, clock: 0 }).close).toBeCloseTo(1, 1);
  });

  it('R1 with Shoot is a finesse, L1 with Shoot a chip, and only while Shoot is held', () => {
    expect(mapGamepad(new FakePad().press(GP.x, GP.rb), false).buttons).toBe(BTN.shoot | BTN.finesse);
    expect(mapGamepad(new FakePad().press(GP.x, GP.lb), false).buttons).toBe(BTN.shoot | BTN.chip);
    expect(mapGamepad(new FakePad().press(GP.rb), false).buttons).toBe(0);
    expect(mapGamepad(new FakePad().press(GP.lb), false).buttons).toBe(0);
    // both held: the chip
    expect(mapGamepad(new FakePad().press(GP.x, GP.lb, GP.rb), false).buttons).toBe(BTN.shoot | BTN.chip);
  });

  it('the finesse curls the way the right stick is pushed (right when it rests)', () => {
    expect(mapGamepad(new FakePad().press(GP.x, GP.rb).right(-1, 0), false).buttons & BTN.curlLeft).toBe(BTN.curlLeft);
    expect(mapGamepad(new FakePad().press(GP.x, GP.rb).right(1, 0), false).buttons & BTN.curlLeft).toBe(0);
    expect(mapGamepad(new FakePad().press(GP.x, GP.rb), false).buttons & BTN.curlLeft).toBe(0);
  });

  it('in a menu Cross is OK and Circle is Back, and nothing else presses', () => {
    expect(mapGamepad(new FakePad().press(GP.a), true).buttons).toBe(BTN.pass);
    expect(mapGamepad(new FakePad().press(GP.b), true).buttons).toBe(BTN.shoot);
    expect(mapGamepad(new FakePad().press(GP.x, GP.y, GP.rb), true).buttons).toBe(0);
    expect(mapGamepad(new FakePad().trigger(GP.rt, 1), true).tilt).toBe(0);
    expect(mapGamepad(new FakePad().stick(0, 1), true).stickY).toBe(-127); // down
  });

  it('the right stick says what a tilt would: a full push is the edge of the goal, up is up', () => {
    expect(mapGamepad(new FakePad(), false).aim).toBeNull();
    const full = mapGamepad(new FakePad().right(1, 0), false).aim!;
    expect(full.lateral).toBeCloseTo(AIM.deadZone + AIM.fullLateral, 1);
    expect(full.pitch).toBe(0);
    const up = mapGamepad(new FakePad().right(0, -1), false).aim!; // the browser's up is negative
    expect(up.pitch).toBeCloseTo(AIM.deadZone + AIM.fullUp, 1);
    const down = mapGamepad(new FakePad().right(-1, 1), false).aim!;
    expect(down.lateral).toBeLessThan(0);
    expect(down.pitch).toBeLessThan(0);
    // inside the dead centre nothing
    expect(mapGamepad(new FakePad().right(0.1, 0.1), false).aim).toBeNull();
  });

  it('says which make a controller is', () => {
    expect(padFamily('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)')).toBe('playstation');
    expect(padFamily('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)')).toBe('xbox');
    expect(padFamily('Xbox 360 Controller (XInput STANDARD GAMEPAD)')).toBe('xbox');
    expect(padFamily('057e-2009-Pro Controller')).toBe('nintendo');
    expect(padFamily('Some Pad')).toBe('other');
  });
});

// ------------------------------------------------------------------ the hub and the room

function setup() {
  let now = 1000;
  const pads: (FakePad | null)[] = [];
  const events: PadEvent[] = [];
  const log: string[] = [];
  const room = new Room(
    {
      onJoin: (p, r) => log.push(`join ${p}${r ? ' again' : ''}`),
      onDrop: (p) => log.push(`drop ${p}`),
      onFeint: () => {},
      onPause: (p, on) => log.push(`pause ${p}${on === undefined ? '' : on ? ' on' : ' off'}`),
      onCalibrated: (p) => log.push(`cal ${p}`),
    },
    () => now,
  );
  const hub = new GamepadHub({ join: (l: GamepadLink) => room.handleLink(l), pads: () => pads, notify: (e) => events.push(e) });
  const plug = (p: FakePad) => {
    pads[p.index] = p;
    hub.connected(p);
  };
  const tick = (ms = 16) => {
    now += ms;
    room.update();
    hub.poll(now);
  };
  return { room, hub, pads, events, log, plug, tick, now: () => now, advance: (ms: number) => (now += ms) };
}

describe('a controller is a player', () => {
  it('plugging one in takes the first seat and is ready at once', () => {
    const s = setup();
    s.plug(new FakePad(0));
    expect(s.log).toEqual(['join 0', 'cal 0']);
    expect(s.room.isReady(0)).toBe(true);
    expect(s.hub.isController(0)).toBe(true);
    expect(s.events).toEqual([{ kind: 'joined', player: 0, family: 'playstation', reconnect: false }]);
  });

  it('its stick and buttons reach the room as a phone state, and only once it has been let go after joining', () => {
    const s = setup();
    const pad = new FakePad(0).press(GP.a); // the press that woke it is still down
    s.plug(pad);
    s.tick();
    expect(s.room.getInput(0)?.buttons).toBe(0); // not an "OK" in the first menu
    pad.release(GP.a);
    s.tick();
    pad.stick(1, 0).press(GP.x);
    s.tick();
    const st = s.room.getInput(0) as PadState;
    expect(st.stickX).toBe(127);
    expect(st.buttons).toBe(BTN.shoot);
  });

  it('a controller and a phone mix; a third is told the seats are taken, and gets one when it is free', () => {
    const s = setup();
    // a phone first
    const phone = {
      id: 'ph',
      open: true,
      channelKind: 'unreliable' as const,
      onMessage: (_m: unknown) => {},
      onState: (_s: PadState) => {},
      onClose: () => {},
      sendControl: () => {},
      candidateType: async () => 'host' as const,
      close() {
        this.open = false;
      },
    };
    s.room.handleLink(phone as never);
    (phone.onMessage as (m: unknown) => void)({ t: 'hello', token: 'phone-1' });
    s.plug(new FakePad(0)); // takes seat 2
    expect(s.hub.isController(1)).toBe(true);
    expect(s.hub.isController(0)).toBe(false);
    const third = new FakePad(1, 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)');
    s.plug(third);
    expect(s.events.at(-1)).toEqual({ kind: 'full' });
    expect(s.hub.seated).toBe(1);
    // pressing a button on the third one does not make a crowd of notices
    third.press(GP.a);
    s.tick();
    s.tick();
    expect(s.events.filter((e) => e.kind === 'full').length).toBe(1);
  });

  it('unplugging drops the seat, and plugging it back in gives the same seat as a reconnect', () => {
    const s = setup();
    const pad = new FakePad(0);
    s.plug(pad);
    s.hub.disconnected(0);
    pad.connected = false;
    expect(s.room.isConnected(0)).toBe(false);
    expect(s.log).toContain('drop 0');
    expect(s.events.at(-1)).toEqual({ kind: 'left', player: 0, family: 'playstation' });
    pad.connected = true;
    s.plug(pad);
    expect(s.log.at(-2)).toBe('join 0 again');
    expect(s.events.at(-1)).toMatchObject({ kind: 'joined', player: 0, reconnect: true });
  });

  it('Options pauses, once per press', () => {
    const s = setup();
    const pad = new FakePad(0);
    s.plug(pad);
    s.tick();
    pad.press(GP.start);
    s.tick();
    s.tick();
    pad.release(GP.start);
    s.tick();
    pad.press(GP.start);
    s.tick();
    expect(s.log.filter((l) => l.startsWith('pause'))).toEqual(['pause 0', 'pause 0']);
  });

  it('the right stick reaches the room as an aim, and the room keeps answering pings (it is never dropped as silent)', () => {
    const s = setup();
    const pad = new FakePad(0);
    s.plug(pad);
    s.tick();
    pad.right(1, 0);
    s.tick();
    expect(s.room.getAim(0)?.lateral).toBeGreaterThan(10);
    expect(s.room.getInput(0)?.aim?.lateral).toBeGreaterThan(10);
    for (let i = 0; i < 400; i++) s.tick(250); // 100 s of play
    expect(s.room.isConnected(0)).toBe(true);
  });

  it('in a menu (the host says so) the same buttons are OK and Back', () => {
    const s = setup();
    const pad = new FakePad(0);
    s.plug(pad);
    s.tick();
    s.room.sendHud(0, { t: 'hud', menu: true });
    s.tick(); // the change is seen with nothing held
    pad.press(GP.a);
    s.tick();
    expect(s.room.getInput(0)?.buttons).toBe(BTN.pass);
    pad.release(GP.a).press(GP.b);
    s.tick();
    expect(s.room.getInput(0)?.buttons).toBe(BTN.shoot);
    pad.release(GP.b);
    s.room.sendHud(0, { t: 'hud', menu: false });
    s.tick();
    pad.press(GP.b);
    s.tick();
    expect(s.room.getInput(0)?.buttons).toBe(BTN.long);
  });

  it('a button held across the change between a menu and play counts for nothing until it is let go', () => {
    const s = setup();
    const pad = new FakePad(0);
    s.plug(pad);
    s.tick();
    // Circle is Back in a menu...
    s.room.sendHud(0, { t: 'hud', menu: true });
    s.tick();
    pad.press(GP.b);
    s.tick();
    expect(s.room.getInput(0)?.buttons).toBe(BTN.shoot);
    // ...and the menu closes while it is still down: it must not turn into a long ball
    s.room.sendHud(0, { t: 'hud', menu: false });
    s.tick();
    s.tick();
    expect(s.room.getInput(0)?.buttons).toBe(0);
    pad.release(GP.b);
    s.tick();
    pad.press(GP.b);
    s.tick();
    expect(s.room.getInput(0)?.buttons).toBe(BTN.long); // a new press is believed
    // and the other way: Circle held in play, the menu opens, nothing is "Back"
    s.room.sendHud(0, { t: 'hud', menu: true });
    s.tick();
    s.tick();
    expect(s.room.getInput(0)?.buttons).toBe(0);
    pad.release(GP.b);
    s.tick();
    pad.press(GP.b);
    s.tick();
    expect(s.room.getInput(0)?.buttons).toBe(BTN.shoot);
  });

  it('the sticks and Options still work while buttons are held back', () => {
    const s = setup();
    const pad = new FakePad(0);
    s.plug(pad);
    s.tick();
    pad.press(GP.b);
    s.room.sendHud(0, { t: 'hud', menu: true });
    s.tick();
    pad.stick(1, 0).press(GP.start);
    s.tick();
    expect(s.room.getInput(0)?.buttons).toBe(0);
    expect(s.room.getInput(0)?.stickX).toBe(127);
    expect(s.log.filter((l) => l.startsWith('pause')).length).toBe(1);
  });

  it('a controller without the standard layout is told so and never takes a seat', () => {
    const s = setup();
    const odd = new FakePad(0);
    odd.mapping = '';
    s.plug(odd);
    expect(s.events).toEqual([{ kind: 'unsupported' }]);
    expect(s.room.isConnected(0)).toBe(false);
    odd.press(GP.a);
    s.tick();
    expect(s.events.length).toBe(1);
  });

  it('a page that loaded with a controller already awake finds it without the event', () => {
    const s = setup();
    s.pads[0] = new FakePad(0);
    s.tick();
    expect(s.room.isReady(0)).toBe(true);
  });
});
