import { describe, expect, it } from 'vitest';
import { BTN } from '../../src/net/protocol';
import { MIN_GAP_MS, MIN_PRESS_MS, Thumbs, WireBits } from '../../src/input/buttons';
import { KEEPER_MS, SLIDE_MS, SWEET, fillTime, zoneOf } from '../../src/input/charge';
import { ButtonLabels, DWELL_MS } from '../../src/input/labels';
import { STEADY, SteadyHold } from '../../src/input/steady';
import { LEASH, STICK_RADIUS, ThumbStick, arrowOf, pushSpeed, pushToWire } from '../../src/input/stick';
import { SIM } from '../../src/sim/config';
import { CONTROL } from '../../src/sim/human';
import { stickSpeed, stickValue } from '../../src/sim/stick';
import { NO_INPUT, World } from '../../src/sim/world';

/** What the player's legs make of a push of `px`: the phone's curve, the byte on the wire, the computer's curve. */
const speedAt = (px: number): number => stickSpeed(stickValue(Math.round(pushToWire(px) * 127) / 127));
/** The same without the phone's curve, as it was before. */
const speedBefore = (px: number): number => stickSpeed(stickValue(Math.round(Math.min(1, px / STICK_RADIUS) * 127) / 127));

describe('the stick curve', () => {
  it('comes out of the computer’s own shaping as the speed it was meant to be', () => {
    for (let px = 0; px <= 70; px += 0.5) expect(Math.abs(speedAt(px) - pushSpeed(px))).toBeLessThan(0.08);
  });

  it('has one dead zone, the one the owner tested, and no jump out of it', () => {
    const edge = SIM.player.stickDeadzone * STICK_RADIUS;
    expect(speedAt(edge)).toBe(0);
    expect(speedAt(edge + 1)).toBeLessThan(0.35);
    for (let px = 0; px < 70; px += 0.25) expect(pushToWire(px + 0.25)).toBeGreaterThanOrEqual(pushToWire(px));
  });

  it('keeps what was tested on the phone: 29 px is a walk, 60 px is everything', () => {
    expect(speedAt(29)).toBeGreaterThan(2.3);
    expect(speedAt(29)).toBeLessThan(2.8);
    expect(pushToWire(STICK_RADIUS)).toBe(1);
    expect(speedAt(55)).toBeCloseTo(SIM.player.jogSpeed, 5);
  });

  it('walk, jog and run hold under a thumb that trembles 3 px, at least twice as still as before', () => {
    const wobble = (f: (px: number) => number, at: number) => f(at + 3) - f(at - 3);
    for (const at of [26, 42]) {
      expect(wobble(speedAt, at)).toBeLessThan(0.3);
      expect(wobble(speedAt, at)).toBeLessThan(wobble(speedBefore, at) * 0.6);
    }
    expect(wobble(speedAt, 57)).toBe(0);
  });
});

describe('the stick under a thumb', () => {
  const at = (x: number, y: number) => {
    const s = new ThumbStick();
    s.setScreen(896, 414);
    s.down(x, y);
    return s;
  };

  it('touching down never moves the player, wherever it is', () => {
    for (const [x, y] of [[1, 1], [200, 250], [447, 413]] as const) {
      const s = at(x, y);
      expect([s.x, s.y]).toEqual([0, 0]);
    }
  });

  it('points where the thumb points, up is up, and the length is round', () => {
    const s = at(200, 200);
    for (let a = 0; a < 6.28; a += 0.3) {
      s.move(200 + Math.cos(a) * 40, 200 - Math.sin(a) * 40);
      expect(Math.atan2(s.y, s.x)).toBeCloseTo(Math.atan2(Math.sin(a), Math.cos(a)), 5);
      expect(Math.hypot(s.x, s.y)).toBeCloseTo(pushToWire(40), 5);
    }
  });

  it('a thumb that drifts away drags the base, so turning back is never further than the leash', () => {
    const s = at(150, 200);
    for (let x = 150; x <= 400; x += 5) s.move(x, 200);
    expect(s.x).toBe(1);
    expect(400 - s.baseX).toBeCloseTo(LEASH, 5);
    s.move(400 - LEASH - 20, 200);
    expect(s.x).toBeLessThan(0);
  });

  it('a push inside the leash leaves the base alone', () => {
    const s = at(200, 200);
    s.move(200 + LEASH - 1, 200);
    expect(s.baseX).toBe(200);
  });

  it('beside the edge of the glass a full push is still possible', () => {
    const s = at(42, 200);
    s.move(8, 200);
    expect(stickValue(-s.x)).toBe(1);
    s.move(42 + 30, 200); // and away from the edge nothing is stretched
    expect(s.x).toBeCloseTo(pushToWire(30), 5);
  });

  it('lifting the thumb is zero at once', () => {
    const s = at(200, 200);
    s.move(240, 200);
    s.up();
    expect([s.x, s.y, s.knobX]).toEqual([0, 0, 0]);
  });

  it('the menu arrows give one clean direction that the menu’s own reading accepts', () => {
    expect(arrowOf(5, 5)).toEqual({ x: 0, y: 0 });
    expect(arrowOf(90, 30)).toEqual({ x: 1, y: 0 });
    expect(arrowOf(-90, 30)).toEqual({ x: -1, y: 0 });
    expect(arrowOf(10, -80)).toEqual({ x: 0, y: 1 });
    expect(arrowOf(10, 80)).toEqual({ x: 0, y: -1 });
  });
});

describe('thumbs on buttons', () => {
  // two by two, 100 px wide, 10 px between
  const four = [
    { bit: BTN.through, left: 0, top: 0, right: 100, bottom: 100 },
    { bit: BTN.long, left: 110, top: 0, right: 210, bottom: 100 },
    { bit: BTN.pass, left: 0, top: 110, right: 100, bottom: 210 },
    { bit: BTN.shoot, left: 110, top: 110, right: 210, bottom: 210 },
  ];
  const make = () => {
    const t = new Thumbs();
    t.setTargets(four);
    return t;
  };

  it('every px presses the nearest button: the gaps, the edges, the corners', () => {
    const t = make();
    expect(t.down(1, 103, 160)).toBe(BTN.pass);
    expect(t.down(2, 108, 160)).toBe(BTN.shoot);
    expect(t.down(3, 400, 400)).toBe(BTN.shoot);
    expect(t.down(4, -50, -50)).toBe(BTN.through);
  });

  it('a thumb that slides well into another button presses it and lets the first one go', () => {
    const t = make();
    t.down(1, 50, 160);
    expect(t.move(1, 105, 160)).toBe(false); // the gap
    expect(t.move(1, 115, 160)).toBe(false); // only just inside
    expect(t.bits).toBe(BTN.pass);
    expect(t.move(1, 130, 160)).toBe(true);
    expect(t.bits).toBe(BTN.shoot);
    // and it does not flick back on the way out
    expect(t.move(1, 108, 160)).toBe(false);
    expect(t.bits).toBe(BTN.shoot);
  });

  it('two thumbs on one button: it stays down until both are gone', () => {
    const t = make();
    t.down(1, 50, 160);
    t.down(2, 60, 160);
    t.up(1);
    expect(t.bits).toBe(BTN.pass);
    t.up(2);
    expect(t.bits).toBe(0);
  });

  it('two thumbs on two buttons do not disturb each other, and clear lets go of everything', () => {
    const t = make();
    t.down(1, 50, 160);
    t.down(2, 160, 50);
    expect(t.bits).toBe(BTN.pass | BTN.long);
    t.up(1);
    expect(t.bits).toBe(BTN.long);
    t.clear();
    expect(t.bits).toBe(0);
    expect(t.up(2)).toBe(false);
  });
});

describe('presses on the wire', () => {
  /** Plays presses (from, to) in ms and returns what a computer looking every `every` ms sees. */
  function seen(taps: [number, number][], every: number, phase = 0): { presses: number; firstAt: number } {
    const w = new WireBits();
    let presses = 0;
    let firstAt = -1;
    let was = 0;
    const end = taps.at(-1)![1] + 400;
    for (let t = 0; t < end; t++) {
      const down = taps.some(([a, b]) => t >= a && t < b);
      const edge = taps.some(([a, b]) => t === a || t === b);
      if (edge || t % 16 === 0) w.update(down ? BTN.pass : 0, t);
      if ((t + phase) % every === 0) {
        if (w.bits && !was) {
          presses++;
          if (firstAt < 0) firstAt = t;
        }
        was = w.bits;
      }
    }
    expect(w.bits).toBe(0);
    return { presses, firstAt };
  }

  it('no tap is too short for a computer at 60 or at 30 pictures a second, whenever it falls', () => {
    for (const every of [16, 33]) for (let phase = 0; phase < every; phase++) for (const held of [1, 8, 20, 45]) expect(seen([[100, 100 + held]], every, phase).presses).toBe(1);
  });

  it('two quick taps are two presses', () => {
    for (let phase = 0; phase < 16; phase++) {
      expect(seen([[100, 120], [160, 185]], 16, phase).presses).toBe(2);
      expect(seen([[100, 130], [140, 300]], 16, phase).presses).toBe(2);
    }
    // even when the second is over before the wire has shown the first one end
    const w = new WireBits();
    w.update(1, 0);
    w.update(0, 10);
    w.update(0, MIN_PRESS_MS);
    expect(w.bits).toBe(0);
    w.update(1, MIN_PRESS_MS + 5);
    w.update(0, MIN_PRESS_MS + 9);
    // the first end is shown, the second tap waits its turn
    expect(w.bits).toBe(0);
    w.update(0, MIN_PRESS_MS + MIN_GAP_MS + 1);
    expect(w.bits).toBe(1);
    w.update(0, 2 * MIN_PRESS_MS + MIN_GAP_MS + 2);
    expect(w.bits).toBe(0);
  });

  it('a press goes out at once, an ordinary press ends at once, and the stretch never makes a slide', () => {
    const w = new WireBits();
    expect(w.update(BTN.shoot, 1000)).toBe(true);
    expect(w.update(0, 1000 + MIN_PRESS_MS)).toBe(true);
    expect(w.bits).toBe(0);
    expect(MIN_PRESS_MS + 33).toBeLessThan(SLIDE_MS / 2);
  });

  it('ends as the thumbs end, whatever they did', () => {
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let run = 0; run < 300; run++) {
      const w = new WireBits();
      let bits = 0;
      let t = 0;
      for (let i = 0; i < 60; i++) {
        t += rnd() * 20;
        if (rnd() < 0.6) bits ^= 1 << Math.floor(rnd() * 5);
        w.update(bits, t);
      }
      for (let i = 0; i < 20; i++) w.update(bits, (t += 16));
      expect(w.bits).toBe(bits);
    }
  });

  it('buttons do not wait for each other', () => {
    const w = new WireBits();
    w.update(BTN.pass, 0);
    w.update(BTN.pass | BTN.sprint, 3);
    expect(w.bits).toBe(BTN.pass | BTN.sprint);
    w.clear();
    expect(w.bits).toBe(0);
  });
});

describe('the words on the buttons', () => {
  it('Tackle held for a quarter of a second says Slide, and a tap never does', () => {
    const l = new ButtonLabels();
    l.setMode('defence', 0, 0);
    for (let t = 1000; t < 1000 + SLIDE_MS; t += 16) {
      l.refresh(BTN.shoot, t);
      expect(l.text('shoot')).toBe('Tackle');
    }
    l.refresh(BTN.shoot, 1000 + SLIDE_MS);
    expect(l.text('shoot')).toBe('Slide');
    const tap = new ButtonLabels();
    tap.setMode('defence', 0, 0);
    for (let t = 1000; t < 1200; t += 16) tap.refresh(BTN.shoot, t);
    for (let t = 1200; t < 2000; t += 16) {
      tap.refresh(0, t);
      expect(tap.text('shoot')).toBe('Tackle');
    }
  });

  it('a shot held while the ball is lost stays Shoot, never Slide', () => {
    const l = new ButtonLabels();
    l.refresh(BTN.shoot, 1000);
    l.setMode('defence', BTN.shoot, 1100);
    l.refresh(BTN.shoot, 3000);
    expect(l.text('shoot')).toBe('Shoot');
  });

  it('no word ever shows for less than the dwell, whatever the ball and the thumbs do', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const l = new ButtonLabels();
    const names = ['pass', 'shoot', 'through', 'long'] as const;
    const last = names.map((n) => ({ word: l.text(n), at: -Infinity }));
    let bits = 0;
    for (let t = 0; t < 120_000; t += 8) {
      if (rnd() < 0.04) bits ^= BTN[names[Math.floor(rnd() * 4)]!];
      if (rnd() < 0.03) l.setMode(rnd() < 0.5 ? 'attack' : 'defence', bits, t);
      else l.refresh(bits, t);
      names.forEach((n, i) => {
        const word = l.text(n);
        const was = last[i]!;
        if (word === was.word) return;
        // Slide is the one word that may come early: it says what just became true
        if (word !== 'Slide') expect(t - was.at).toBeGreaterThanOrEqual(DWELL_MS);
        last[i] = { word, at: t };
      });
    }
    expect(l.changes).toBeGreaterThan(200);
  });
});

describe('the ring', () => {
  it('fills in the simulation’s own times', () => {
    expect(fillTime('shoot', 'attack')).toBe(SIM.kick.shootHold * 1000);
    expect(fillTime('pass', 'attack')).toBe(SIM.kick.passHold * 1000);
    expect(fillTime('long', 'attack')).toBe(SIM.kick.longHold * 1000);
    expect(fillTime('shoot', 'defence')).toBe(SLIDE_MS);
    expect(KEEPER_MS).toBeCloseTo(CONTROL.keeperOutHold * SIM.dt * 1000, 5);
    expect(fillTime('pass', 'defence')).toBe(0);
  });

  /** The height the ball crosses the goal line at (m), for a shot of this power from straight in front; 99 if it goes over, -1 if it never gets there. */
  function heightAt(metres: number, power: number): number {
    const line = SIM.pitch.length / 2;
    const w = new World([{ team: 0, x: line - metres, y: 0, heading: 0 }]);
    w.setActive(0, true);
    w.placeBall(line - metres + 0.45, 0);
    w.step([NO_INPUT]);
    for (let i = 0; i < Math.round((power * SIM.kick.shootHold) / SIM.dt); i++) w.step([{ ...NO_INPUT, shoot: true }]);
    let before = 0;
    for (let i = 0; i < 240; i++) {
      w.step([NO_INPUT]);
      if (w.goals > 0 || w.ball.inNet !== 0) return Math.max(before, w.ball.z);
      if (w.ball.x >= line) return w.ball.z;
      before = w.ball.z;
    }
    return -1;
  }

  it('the sweet zone is real: from 11 to 20 m those shots are high and under the bar, and a full ring goes over from 16 m', () => {
    for (const m of [11, 14, 16.5, 18, 20]) {
      for (const power of [SWEET.from + 0.02, 0.8, SWEET.to]) {
        const z = heightAt(m, power);
        expect(z, `${m} m, ${power}`).toBeGreaterThan(1.1);
        expect(z, `${m} m, ${power}`).toBeLessThan(2.44);
      }
      expect(heightAt(m, 0.4), `${m} m, weak`).toBeLessThan(1);
    }
    for (const m of [16.5, 18, 20, 22]) expect(heightAt(m, 1), `${m} m, full`).toBeGreaterThan(2.44);
  });

  it('only a shot has zones', () => {
    expect(zoneOf('shoot', 'attack', 0.5)).toBe('fill');
    expect(zoneOf('shoot', 'attack', 0.8)).toBe('sweet');
    expect(zoneOf('shoot', 'attack', 1)).toBe('over');
    expect(zoneOf('shoot', 'defence', 0.8)).toBe('fill');
    expect(zoneOf('pass', 'attack', 0.8)).toBe('fill');
  });
});

describe('holding the phone still', () => {
  it('a hand that breathes is still; a phone on its way up is not', () => {
    const s = new SteadyHold();
    let share = 0;
    for (let t = 0; t <= STEADY.forMs; t += 16) share = s.update(35 + Math.sin(t / 300), t);
    expect(share).toBeGreaterThan(0.98);
    const m = new SteadyHold();
    for (let t = 0; t < 3000; t += 16) expect(m.update(t / 60, t)).toBeLessThan(0.2);
  });

  it('a move starts it again', () => {
    const s = new SteadyHold();
    for (let t = 0; t < 1000; t += 16) s.update(30, t);
    expect(s.update(40, 1008)).toBe(0);
  });
});
