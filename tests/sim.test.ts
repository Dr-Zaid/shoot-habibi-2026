import { describe, expect, it } from 'vitest';
import { SIM } from '../src/sim/config';
import { inputFromPad } from '../src/sim/input';
import { NO_INPUT, World } from '../src/sim/world';
import type { SimInput } from '../src/sim/world';

const inp = (o: Partial<SimInput>): SimInput => ({ ...NO_INPUT, ...o });

function runFor(w: World, seconds: number, input: SimInput | ((t: number) => SimInput) = NO_INPUT, p2: SimInput = NO_INPUT): void {
  const n = Math.round(seconds / SIM.dt);
  for (let i = 0; i < n; i++) {
    const a = typeof input === 'function' ? input(i * SIM.dt) : input;
    w.step([a, p2]);
  }
}

function newWorld(): World {
  const w = new World();
  w.setActive(0, true);
  // keep the ball out of the way of the player unless a test wants it
  w.ball.x = 30;
  w.ball.y = 20;
  return w;
}

describe('player speeds', () => {
  it('jogs at 4.5 m/s at full stick', () => {
    const w = newWorld();
    runFor(w, 3, inp({ x: 1 }));
    expect(w.players[0]!.speed).toBeCloseTo(4.5, 2);
  });

  it('sprints at up to 8.5 m/s, reached in about 2 seconds', () => {
    const w = newWorld();
    runFor(w, 1.0, inp({ x: 1, sprint: 1 }));
    expect(w.players[0]!.speed).toBeLessThan(8.5 - 2);
    runFor(w, 1.1, inp({ x: 1, sprint: 1 }));
    expect(w.players[0]!.speed).toBeGreaterThan(8.3);
    runFor(w, 1, inp({ x: 1, sprint: 1 }));
    expect(w.players[0]!.speed).toBeCloseTo(8.5, 2);
  });

  it('half sprint gives a speed in between', () => {
    const w = newWorld();
    runFor(w, 4, inp({ x: 1, sprint: 0.5 }));
    expect(w.players[0]!.speed).toBeCloseTo(6.5, 2);
  });

  it('close control caps at 2.5 m/s', () => {
    const w = newWorld();
    runFor(w, 4, inp({ x: 1, close: 1 }));
    expect(w.players[0]!.speed).toBeCloseTo(2.5, 2);
  });

  it('a small stick push is a slow walk, and the dead zone ignores a touch', () => {
    const w = newWorld();
    runFor(w, 3, inp({ x: 0.05 }));
    expect(w.players[0]!.speed).toBe(0);
    runFor(w, 3, inp({ x: 0.55 }));
    expect(w.players[0]!.speed).toBeGreaterThan(1.5);
    expect(w.players[0]!.speed).toBeLessThan(4.5);
  });

  it('up on the stick moves the player up the screen (+y)', () => {
    const w = newWorld();
    runFor(w, 1, inp({ y: 1 }));
    expect(w.players[0]!.y).toBeGreaterThan(1);
    expect(Math.abs(w.players[0]!.x - -10)).toBeLessThan(0.1);
  });

  it('a 90 degree turn at full sprint costs speed (up to a third); at a jog it is tight', () => {
    const sprint = newWorld();
    runFor(sprint, 4, inp({ x: 1, sprint: 1 }));
    let min = sprint.players[0]!.speed;
    for (let i = 0; i < 120; i++) {
      sprint.step([inp({ y: 1, sprint: 1 }), NO_INPUT]);
      min = Math.min(min, sprint.players[0]!.speed);
    }
    expect(min / 8.5).toBeLessThan(0.85);
    expect(min / 8.5).toBeGreaterThan(0.55);

    const jog = newWorld();
    runFor(jog, 3, inp({ x: 1 }));
    let jmin = jog.players[0]!.speed;
    for (let i = 0; i < 30; i++) {
      jog.step([inp({ y: 1 }), NO_INPUT]);
      jmin = Math.min(jmin, jog.players[0]!.speed);
    }
    expect(jmin / 4.5).toBeGreaterThan(0.95);
  });

  it('turning at sprint is slower than at a jog', () => {
    const turnTime = (sprint: number) => {
      const w = newWorld();
      runFor(w, 4, inp({ x: 1, sprint }));
      let steps = 0;
      while (Math.abs(w.players[0]!.heading - Math.PI / 2) > 0.02 && steps < 600) {
        w.step([inp({ y: 1, sprint }), NO_INPUT]);
        steps++;
      }
      return steps;
    };
    expect(turnTime(1)).toBeGreaterThan(turnTime(0) * 2);
  });
});

describe('stamina', () => {
  it('full sprint empties it in about 12 seconds and caps speed at 6 m/s', () => {
    const w = newWorld();
    runFor(w, 6, inp({ x: 1, sprint: 1 }));
    expect(w.players[0]!.stamina).toBeCloseTo(0.5, 1);
    runFor(w, 6.5, inp({ x: 1, sprint: 1 }));
    expect(w.players[0]!.stamina).toBe(0);
    expect(w.players[0]!.exhausted).toBe(true);
    runFor(w, 2, inp({ x: 1, sprint: 1 }));
    expect(w.players[0]!.speed).toBeLessThanOrEqual(6.001);
    expect(w.players[0]!.speed).toBeGreaterThan(5.5);
  });

  it('refills in about 20 seconds', () => {
    const w = newWorld();
    w.players[0]!.stamina = 0;
    w.players[0]!.exhausted = true;
    runFor(w, 10, NO_INPUT);
    expect(w.players[0]!.stamina).toBeCloseTo(0.5, 1);
    runFor(w, 10.5, NO_INPUT);
    expect(w.players[0]!.stamina).toBe(1);
    expect(w.players[0]!.exhausted).toBe(false);
  });
});

describe('the ball', () => {
  it('a 15 m/s pass rolls to a stop in roughly 30 metres', () => {
    const w = newWorld();
    w.setActive(0, false);
    w.ball.x = -45;
    w.ball.y = 0;
    w.ball.vx = 15;
    runFor(w, 12);
    expect(w.ball.vx).toBe(0);
    const travelled = w.ball.x + 45;
    expect(travelled).toBeGreaterThan(25);
    expect(travelled).toBeLessThan(35);
  });

  it('bounces lower each time, keeping about 60 percent of the height', () => {
    const w = newWorld();
    w.setActive(0, false);
    w.ball.x = 0;
    w.ball.y = 0;
    w.ball.z = 3;
    const peaks: number[] = [];
    let prevVz = 0;
    let bounces = 0;
    for (let i = 0; i < 60 * 12 && bounces < 4; i++) {
      w.step([NO_INPUT, NO_INPUT]);
      if (prevVz > 0 && w.ball.vz <= 0) peaks.push(w.ball.z - SIM.ball.radius);
      if (prevVz < -1 && w.ball.vz > 0) bounces++;
      prevVz = w.ball.vz;
    }
    expect(peaks.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < peaks.length; i++) {
      expect(peaks[i]!).toBeLessThan(peaks[i - 1]!);
      expect(peaks[i]! / peaks[i - 1]!).toBeGreaterThan(0.52);
      expect(peaks[i]! / peaks[i - 1]!).toBeLessThan(0.68);
    }
  });

  it('the shadow case: the ball keeps its ground position while in the air (z is separate from x, y)', () => {
    const w = newWorld();
    w.setActive(0, false);
    w.ball.x = 0;
    w.ball.y = 0;
    w.ball.vz = 8;
    runFor(w, 0.5);
    expect(w.ball.z).toBeGreaterThan(1);
    expect(w.ball.x).toBe(0);
    expect(w.ball.y).toBe(0);
  });

  it('a ball out of play is put back inside after one second', () => {
    const w = newWorld();
    w.setActive(0, false);
    w.ball.x = 60;
    w.ball.y = 10;
    runFor(w, 0.9);
    expect(w.ball.x).toBe(60);
    runFor(w, 0.2);
    expect(w.ball.x).toBeLessThan(52.6);
    expect(w.ball.y).toBe(10);
  });

  it('a shot between the posts is a goal and stops in the net', () => {
    const w = newWorld();
    w.setActive(0, false);
    w.ball.x = 45;
    w.ball.y = 0;
    w.ball.vx = 28;
    runFor(w, 0.8);
    expect(w.ball.inNet).toBe(1);
    expect(w.goals).toBe(1);
    expect(w.ball.x).toBeLessThanOrEqual(52.5 + SIM.goal.depth);
    expect(w.ball.x).toBeGreaterThan(52.5);
    runFor(w, 1.5);
    expect(Math.hypot(w.ball.vx, w.ball.vy)).toBeLessThan(0.1);
  });

  it('rebounds off the post and stays out', () => {
    const w = newWorld();
    w.setActive(0, false);
    w.ball.x = 45;
    w.ball.y = SIM.goal.width / 2;
    w.ball.vx = 25;
    runFor(w, 1);
    expect(w.ball.inNet).toBe(0);
    expect(w.goals).toBe(0);
    expect(w.ball.vx).toBeLessThan(25);
  });

  it('the bar stops a high shot', () => {
    const w = newWorld();
    w.setActive(0, false);
    w.ball.x = 51;
    w.ball.y = 0;
    w.ball.z = 2.44;
    w.ball.vx = 20;
    runFor(w, 0.6);
    expect(w.goals).toBe(0);
    expect(w.ball.inNet).toBe(0);
    expect(w.ball.vx).toBeLessThan(0); // it came back off the bar
  });
});

describe('dribbling and kicks', () => {
  it('a player runs with the ball using touches and keeps it close', () => {
    for (const [label, input, minSpeed] of [
      ['jog', inp({ x: 1 }), 4],
      ['sprint', inp({ x: 1, sprint: 1 }), 6.5],
      ['close', inp({ x: 1, close: 1 }), 2],
    ] as const) {
      const w = new World();
      w.setActive(0, true);
      w.ball.x = w.players[0]!.x + 0.4;
      w.ball.y = 0;
      let maxGap = 0;
      for (let i = 0; i < 60 * 6; i++) {
        w.step([input, NO_INPUT]);
        const p = w.players[0]!;
        maxGap = Math.max(maxGap, Math.hypot(w.ball.x - p.x, w.ball.y - p.y));
      }
      const p = w.players[0]!;
      expect(w.ball.owner, label).toBe(0);
      expect((p.x - -10) / 6, label).toBeGreaterThan(minSpeed * 0.8);
      expect(maxGap, label).toBeLessThan(label === 'sprint' ? 3.3 : label === 'jog' ? 2 : 1.1);
    }
  });

  it('touch length follows tilt: longer at sprint than at close control', () => {
    const gap = (input: SimInput) => {
      const w = new World();
      w.setActive(0, true);
      w.ball.x = w.players[0]!.x + 0.4;
      w.ball.y = 0;
      let max = 0;
      for (let i = 0; i < 60 * 5; i++) {
        w.step([input, NO_INPUT]);
        const p = w.players[0]!;
        max = Math.max(max, Math.hypot(w.ball.x - p.x, w.ball.y - p.y));
      }
      return max;
    };
    const close = gap(inp({ x: 1, close: 1 }));
    const jog = gap(inp({ x: 1 }));
    const sprint = gap(inp({ x: 1, sprint: 1 }));
    expect(close).toBeLessThan(jog);
    expect(jog).toBeLessThan(sprint);
  });

  it('a second player who gets to the ball first takes it', () => {
    const w = new World();
    w.setActive(0, true);
    w.setActive(1, true);
    w.ball.x = 0;
    w.ball.y = 0;
    w.players[0]!.x = -0.3;
    w.players[0]!.y = 0;
    w.step([NO_INPUT, NO_INPUT]);
    expect(w.ball.owner).toBe(0);
    // player 1 arrives while player 0 has walked off
    w.players[0]!.x = -5;
    w.players[1]!.x = 0.4;
    w.players[1]!.y = 0;
    w.step([NO_INPUT, NO_INPUT]);
    expect(w.ball.owner).toBe(1);
  });

  it('pass: leaves at 12 to 22 m/s along the stick, then stops by itself', () => {
    const w = new World();
    w.setActive(0, true);
    w.players[0]!.x = -45;
    w.ball.x = -44.6;
    w.ball.y = 0;
    // tap: minimum power
    for (let i = 0; i < 5; i++) w.step([inp({ pass: true }), NO_INPUT]);
    w.step([inp({ pass: false, x: 1 }), NO_INPUT]);
    const v = Math.hypot(w.ball.vx, w.ball.vy);
    expect(v).toBeGreaterThanOrEqual(11.5);
    expect(v).toBeLessThan(14);
    expect(w.ball.vx).toBeGreaterThan(0);
    runFor(w, 15);
    expect(Math.hypot(w.ball.vx, w.ball.vy)).toBe(0);
    expect(w.ball.x).toBeGreaterThan(-40);
  });

  it('pass power grows with hold time, up to 22 m/s at 0.6 s', () => {
    const speedFor = (ticks: number) => {
      const w = new World();
      w.setActive(0, true);
      w.players[0]!.x = -45;
      w.ball.x = -44.6;
      w.ball.y = 0;
      for (let i = 0; i < ticks; i++) w.step([inp({ pass: true }), NO_INPUT]);
      w.step([NO_INPUT, NO_INPUT]);
      return Math.hypot(w.ball.vx, w.ball.vy);
    };
    expect(speedFor(36)).toBeGreaterThan(21.5);
    expect(speedFor(36)).toBeLessThanOrEqual(22.01);
    expect(speedFor(90)).toBeLessThanOrEqual(22.01);
    expect(speedFor(18)).toBeGreaterThan(speedFor(3));
  });

  it('shoot: 20 to 33 m/s with lift that grows; through is 2/3 of a pass; long flies at 30 degrees', () => {
    const kick = (button: 'shoot' | 'through' | 'long', ticks: number) => {
      const w = new World();
      w.setActive(0, true);
      w.players[0]!.x = -45;
      w.ball.x = -44.6;
      w.ball.y = 0;
      for (let i = 0; i < ticks; i++) w.step([inp({ [button]: true }), NO_INPUT]);
      w.step([NO_INPUT, NO_INPUT]);
      return { h: Math.hypot(w.ball.vx, w.ball.vy), v: w.ball.vz };
    };
    const weak = kick('shoot', 3);
    const strong = kick('shoot', 48);
    expect(weak.h).toBeGreaterThanOrEqual(19.5);
    expect(strong.h).toBeCloseTo(33, 0);
    expect(strong.v / strong.h).toBeGreaterThan(weak.v / weak.h);
    expect(strong.v).toBeGreaterThan(0);
    const thr = kick('through', 36);
    expect(thr.h).toBeCloseTo((22 * 2) / 3, 0);
    const lng = kick('long', 48);
    const speed = Math.hypot(lng.h, lng.v);
    expect(speed).toBeCloseTo(26, 0);
    expect(Math.atan2(lng.v, lng.h)).toBeCloseTo((30 * Math.PI) / 180, 1); // one step of gravity has already acted
  });

  it('a kick with no ball nearby does nothing', () => {
    const w = new World();
    w.setActive(0, true);
    w.ball.x = 20;
    w.ball.y = 0;
    for (let i = 0; i < 20; i++) w.step([inp({ shoot: true }), NO_INPUT]);
    w.step([NO_INPUT, NO_INPUT]);
    expect(w.ball.vx).toBe(0);
  });

  it('feint: a quick sidestep of about 1 metre to the right of the facing direction', () => {
    const w = newWorld();
    const x0 = w.players[0]!.x;
    const y0 = w.players[0]!.y;
    w.feint(0, 1); // facing +x: right-hand side is -y (down the screen)
    runFor(w, 0.5);
    const p = w.players[0]!;
    expect(Math.hypot(p.x - x0, p.y - y0)).toBeCloseTo(1, 1);
    expect(p.y).toBeLessThan(y0 - 0.9);
    w.feint(0, -1);
    runFor(w, 0.5);
    expect(w.players[0]!.y).toBeCloseTo(y0, 1);
  });
});

describe('determinism and input mapping', () => {
  function script(w: World): void {
    for (let i = 0; i < 60 * 20; i++) {
      const t = i * SIM.dt;
      const a = inp({
        x: Math.cos(t * 0.9),
        y: Math.sin(t * 1.3),
        sprint: (Math.sin(t) + 1) / 2,
        pass: i % 97 < 20,
        shoot: i % 211 < 40,
      });
      const b = inp({ x: Math.sin(t), y: -Math.cos(t * 0.7), long: i % 150 < 30 });
      if (i === 300) w.feint(0, 1);
      w.step([a, b]);
    }
  }

  it('the same input sequence gives exactly the same result twice', () => {
    const a = new World();
    const b = new World();
    for (const w of [a, b]) {
      w.setActive(0, true);
      w.setActive(1, true);
      script(w);
    }
    expect(JSON.stringify(a.snapshot())).toBe(JSON.stringify(b.snapshot()));
  });

  it('maps a state packet to simulation input', () => {
    const i = inputFromPad({ seq: 0, stickX: 127, stickY: -127, buttons: 0b10010, tilt: 64, rawTilt: 0, clock: 0 });
    expect(i.x).toBe(1);
    expect(i.y).toBe(-1);
    expect(i.shoot).toBe(true);
    expect(i.pass).toBe(false);
    expect(i.sprint).toBe(1); // the sprint button wins
    const c = inputFromPad({ seq: 0, stickX: 0, stickY: 0, buttons: 0, tilt: -127, rawTilt: 0, clock: 0 });
    expect(c.close).toBe(1);
    expect(c.sprint).toBe(0);
    const s = inputFromPad({ seq: 0, stickX: 0, stickY: 0, buttons: 0, tilt: 64, rawTilt: 0, clock: 0 });
    expect(s.sprint).toBeCloseTo(0.504, 2);
  });
});
