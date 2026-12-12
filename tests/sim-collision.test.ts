import { describe, expect, it } from 'vitest';
import { SIM } from '../src/sim/config';
import { NO_INPUT, World, type PlayerSpec, type SimInput } from '../src/sim/world';

/** Body collision (Milestone 3, step 2): players are circles of SIM.player.bodyRadius, off by default, on in a match. */

const R = SIM.player.bodyRadius;
const TOUCH = 2 * R;
const run = (o: Partial<SimInput>): SimInput => ({ ...NO_INPUT, ...o });

const spec = (team: number, x: number, y: number, heading = 0): PlayerSpec => ({ team, x, y, heading });
function world(specs: PlayerSpec[], collision = true): World {
  const w = new World(specs);
  w.autoRestart = false;
  w.collision = collision;
  specs.forEach((_, i) => w.setActive(i, true));
  return w;
}
const gap = (w: World, a = 0, b = 1) => Math.hypot(w.players[a]!.x - w.players[b]!.x, w.players[a]!.y - w.players[b]!.y);

describe('body collision', () => {
  it('is a plain sensible size, and off by default', () => {
    expect(R).toBeGreaterThanOrEqual(0.3);
    expect(R).toBeLessThanOrEqual(0.4);
    expect(new World().collision).toBe(false);
  });

  it('the 2-player default world lets players pass through each other, as before', () => {
    const w = new World();
    w.autoRestart = false;
    w.setActive(0, true);
    w.setActive(1, true);
    w.placePlayer(0, 0, 0, 0);
    w.placePlayer(1, 0.2, 0, Math.PI);
    w.step([NO_INPUT, NO_INPUT]);
    expect(gap(w)).toBeCloseTo(0.2, 9);
    for (let i = 0; i < 120; i++) w.step([run({ x: 1, y: 0 }), run({ x: -1, y: 0 })]);
    expect(w.players[0]!.x).toBeGreaterThan(w.players[1]!.x); // they walked through each other
  });

  it('with collision off nothing at all differs from the old step order, bit for bit', () => {
    const a = new World();
    const b = new World();
    for (const w of [a, b]) {
      w.setActive(0, true);
      w.setActive(1, true);
    }
    b.collision = false;
    for (let i = 0; i < 300; i++) {
      const ins = [run({ x: Math.cos(i / 40), y: Math.sin(i / 40), sprint: 0.5, pass: i % 90 < 20 }), run({ x: -1, y: 0.3, shoot: i % 120 < 30 })];
      a.step(ins);
      b.step(ins);
    }
    expect(JSON.stringify(b.snapshot())).toBe(JSON.stringify(a.snapshot()));
  });

  it('two players running at each other never overlap, and are pushed apart equally', () => {
    const w = world([spec(0, -3, 0, 0), spec(1, 3, 0, Math.PI)]);
    let worst = 0;
    for (let i = 0; i < 300; i++) {
      w.step([run({ x: 1, y: 0, sprint: 1 }), run({ x: -1, y: 0, sprint: 1 })]);
      worst = Math.max(worst, TOUCH - gap(w));
      // symmetric: the meeting point stays in the middle
      expect(w.players[0]!.x + w.players[1]!.x).toBeCloseTo(0, 6);
    }
    expect(worst).toBeLessThan(1e-3);
    expect(gap(w)).toBeGreaterThanOrEqual(TOUCH - 1e-3);
  });

  it('does not jitter: pressed together, the gap holds at exactly the touching distance and the positions do not move', () => {
    const w = world([spec(0, -3, 0, 0), spec(1, 3, 0, Math.PI)]);
    for (let i = 0; i < 80; i++) w.step([run({ x: 1, y: 0 }), run({ x: -1, y: 0 })]); // they meet at about step 70
    expect(TOUCH - gap(w)).toBeLessThan(1e-3);
    const xs: number[] = [];
    const gaps: number[] = [];
    for (let i = 0; i < 80; i++) {
      w.step([run({ x: 1, y: 0 }), run({ x: -1, y: 0 })]);
      xs.push(w.players[0]!.x);
      gaps.push(gap(w));
    }
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(1e-4);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(1e-3);
  });

  it('nobody gets stuck: two players pushing straight into each other for long enough slide off one another and go on', () => {
    const w = world([spec(0, -3, 0, 0), spec(1, 3, 0, Math.PI)]);
    for (let i = 0; i < 600; i++) {
      w.step([run({ x: 1, y: 0 }), run({ x: -1, y: 0 })]);
      expect(TOUCH - gap(w)).toBeLessThan(1e-3);
    }
    expect(w.players[0]!.x).toBeGreaterThan(w.players[1]!.x);
  });

  it('a stronger push does not squeeze through: a sprinter against a stander still cannot overlap him', () => {
    const w = world([spec(0, 0, 0, 0), spec(1, 0.3, 0, Math.PI)]);
    expect(gap(w)).toBeLessThan(TOUCH);
    w.step([NO_INPUT, NO_INPUT]);
    expect(gap(w)).toBeGreaterThanOrEqual(TOUCH - 1e-6);
    for (let i = 0; i < 200; i++) {
      w.step([run({ x: 1, y: 0, sprint: 1 }), NO_INPUT]);
      expect(TOUCH - gap(w)).toBeLessThan(1e-3);
    }
  });

  it('two players placed exactly on top of each other come apart deterministically, along x, the lower index to the left', () => {
    const w = world([spec(0, 5, 5), spec(1, 5, 5)]);
    w.step([NO_INPUT, NO_INPUT]);
    expect(w.players[0]!.x).toBeLessThan(w.players[1]!.x);
    expect(w.players[0]!.y).toBeCloseTo(5, 9);
    expect(gap(w)).toBeGreaterThanOrEqual(TOUCH - 1e-6);
  });

  it('a crowd standing in one spot is separated to under 5 cm of overlap in one step, and the result is the same every time', () => {
    const crowd = () => world(Array.from({ length: 8 }, (_, i) => spec(i % 2, 10 + (i % 3) * 0.1, 3 + (i % 2) * 0.1)));
    const a = crowd();
    const b = crowd();
    a.step([]);
    b.step([]);
    let worst = 0;
    for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) worst = Math.max(worst, TOUCH - gap(a, i, j));
    expect(worst).toBeLessThan(0.05);
    expect(JSON.stringify(a.snapshot())).toBe(JSON.stringify(b.snapshot()));
  });

  it('never pushes anybody past the margin outside the lines', () => {
    const limX = SIM.pitch.length / 2 + SIM.playerMargin;
    const w = world([spec(0, limX - 0.2, 0, 0), spec(1, limX - 0.1, 0, Math.PI)]);
    for (let i = 0; i < 200; i++) {
      w.step([run({ x: 1, y: 0, sprint: 1 }), NO_INPUT]);
      for (const p of w.players) expect(p.x).toBeLessThanOrEqual(limX + 1e-9);
    }
  });

  it('a player who holds the ball carries it as before (the ball stays with its owner while he is pushed)', () => {
    const w = world([spec(0, 0, 0, 0), spec(1, 0.5, 0, Math.PI)]);
    w.placeBall(0.4, 0);
    for (let i = 0; i < 60; i++) w.step([run({ x: 1, y: 0 }), NO_INPUT]);
    const owner = w.ball.owner;
    if (owner >= 0) expect(Math.hypot(w.ball.x - w.players[owner]!.x, w.ball.y - w.players[owner]!.y)).toBeLessThan(2.5);
    expect(TOUCH - gap(w)).toBeLessThan(1e-3);
  });

  it('inactive players are not bodies', () => {
    const w = new World([spec(0, 0, 0), spec(1, 0.1, 0)]);
    w.collision = true;
    w.setActive(0, true); // the other stays inactive
    w.step([NO_INPUT, NO_INPUT]);
    expect(w.players[0]!.x).toBeCloseTo(0, 9);
    expect(w.players[1]!.x).toBeCloseTo(0.1, 9);
  });
});
