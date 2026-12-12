import { describe, expect, it } from 'vitest';
import { SIM } from '../src/sim/config';
import { setMove, blankInput } from '../src/sim/ai/steer';
import { World } from '../src/sim/world';

/** A computer player asks for a speed and gets it through the same stick curves a human uses. */
describe('the computer steers through the stick', () => {
  for (const speed of [0.8, 1.5, 2.5, 3.2, 4.0, 4.5, 5.5, 6.5, 7.5, 8.5]) {
    it(`asking for ${speed} m/s gives ${speed} m/s`, () => {
      const w = new World();
      w.setActive(0, true);
      w.setActive(1, true);
      w.placePlayer(0, -40, 0, 0);
      w.placePlayer(1, 40, 20, Math.PI);
      const inp = blankInput();
      setMove(inp, 1, 0, speed);
      for (let i = 0; i < 4 * 60; i++) w.step([inp, blankInput()]);
      expect(w.players[0]!.speed).toBeCloseTo(speed, 1);
    });
  }

  it('asking for nothing is a stick at rest, with no sprint and no buttons', () => {
    const inp = blankInput();
    setMove(inp, 1, 0, 0);
    expect(inp).toEqual({ x: 0, y: 0, pass: false, shoot: false, through: false, long: false, sprint: 0, close: 0 });
  });

  it('the direction is the stick direction', () => {
    const inp = blankInput();
    setMove(inp, 0, -1, 3);
    expect(inp.x).toBeCloseTo(0, 9);
    expect(inp.y).toBeLessThan(0);
    expect(SIM.player.stickDeadzone).toBeLessThan(Math.abs(inp.y));
  });
});
