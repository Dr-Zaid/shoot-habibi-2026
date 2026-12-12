import { describe, expect, it } from 'vitest';
import { NO_INPUT, World } from '../src/sim/world';
import type { SimInput } from '../src/sim/world';

const inp = (o: Partial<SimInput>): SimInput => ({ ...NO_INPUT, ...o });

describe('a world of any number of players', () => {
  it('is built with the two practice players by default: player 0 on team 0, player 1 on team 1', () => {
    const w = new World();
    expect(w.players).toHaveLength(2);
    expect(w.players.map((p) => p.team)).toEqual([0, 1]);
    expect(w.players[0]!.x).toBe(-10);
    expect(w.players[1]!.x).toBe(10);
    expect(w.autoRestart).toBe(true);
  });

  it('holds as many players as it is given, with their teams', () => {
    const w = new World([
      { team: 0, x: 0, y: 0, heading: 0 },
      { team: 0, x: 5, y: 0, heading: 0 },
      { team: 1, x: 8, y: 0, heading: Math.PI },
      { team: 1, x: 9, y: 3, heading: Math.PI },
    ]);
    expect(w.players.map((p) => p.team)).toEqual([0, 0, 1, 1]);
    expect(w.players[3]!.y).toBe(3);
  });
});

/** Player 0 (team 0) holds the ball at (0.45, 0). Player 1 stands in front of him at (1.2, 0), facing him. */
function setup(teamOfOne: number): World {
  const w = new World([
    { team: 0, x: 0, y: 0, heading: 0 },
    { team: teamOfOne, x: 1.2, y: 0, heading: Math.PI },
  ]);
  w.setActive(0, true);
  w.setActive(1, true);
  w.ball.x = 0.45;
  w.ball.y = 0;
  w.step([NO_INPUT, NO_INPUT]);
  expect(w.ball.owner).toBe(0);
  return w;
}

describe('possession between teams', () => {
  it('an opponent can tackle the holder', () => {
    const w = setup(1);
    for (let i = 0; i < 20; i++) w.step([NO_INPUT, inp({ shoot: true })]);
    expect(w.ball.owner).toBe(1);
  });

  it('a teammate never tackles him, however long he holds the button', () => {
    const w = setup(0);
    for (let i = 0; i < 120; i++) w.step([NO_INPUT, inp({ shoot: true })]);
    expect(w.ball.owner).toBe(0);
  });

  it('walking into a ball held by a player who stands still takes it from an opponent', () => {
    const w = setup(1);
    // he stands still for more than a second, then the opponent walks into the ball
    for (let i = 0; i < 80; i++) w.step([NO_INPUT, NO_INPUT]);
    for (let i = 0; i < 60; i++) w.step([NO_INPUT, inp({ x: -0.6 })]);
    expect(w.ball.owner).toBe(1);
  });

  it('walking into the ball does not take it from a teammate', () => {
    const w = setup(0);
    for (let i = 0; i < 80; i++) w.step([NO_INPUT, NO_INPUT]);
    for (let i = 0; i < 60; i++) w.step([NO_INPUT, inp({ x: -0.6 })]);
    expect(w.ball.owner).toBe(0);
  });

  it('with autoRestart off the world does not put the ball back or kick off by itself', () => {
    const w = new World();
    w.autoRestart = false;
    w.setActive(0, true);
    w.ball.x = 30;
    w.ball.y = 40; // outside the touchline
    for (let i = 0; i < 300; i++) w.step([NO_INPUT, NO_INPUT]);
    expect(w.ball.y).toBe(40);
    expect(w.ball.outTimer).toBeGreaterThan(4);
  });
});
