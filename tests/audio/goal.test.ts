import { describe, expect, it } from 'vitest';
import { frameHits, NetWatch, type BallState, type FrameHit } from '../../src/audio/goal';
import { SIM } from '../../src/sim/config';
import { World } from '../../src/sim/world';

/**
 * The goal's sounds are worked out from the ball alone (the simulation has no event for them), so they are checked against the simulation
 * itself: real balls flown by the real `World` into posts, bars, nets, keepers and players.
 */
const HALF = SIM.pitch.length / 2;
const POST_Y = SIM.goal.width / 2 + SIM.goal.post;
const BAR_Z = SIM.goal.height + SIM.goal.post;

interface Heard {
  hits: Array<FrameHit & { step: number }>;
  nets: Array<{ step: number; speed: number }>;
  goals: number[];
}

/** Flies a ball for `steps` steps in a world and listens. `each` may meddle after a step (a body in the way). */
function fly(ball: Partial<BallState>, steps = 90, each?: (w: World, step: number) => void): Heard & { world: World } {
  const w = new World([{ team: 0, x: 0, y: 30, heading: 0 }]);
  w.autoRestart = false;
  Object.assign(w.ball, { x: 0, y: 0, z: SIM.ball.radius, vx: 0, vy: 0, vz: 0, owner: -1 }, ball);
  const net = new NetWatch();
  const out: Heard = { hits: [], nets: [], goals: [] };
  for (let i = 0; i < steps; i++) {
    const before = { ...w.ball };
    w.step([]);
    each?.(w, i);
    for (const h of frameHits(before, w.ball, before.inNet)) out.hits.push({ ...h, step: i });
    const speed = net.observe(before, w.ball, before.inNet, w.ball.inNet);
    if (speed > 0) out.nets.push({ step: i, speed });
    if (w.lastEvents.goal) out.goals.push(i);
  }
  return { ...out, world: w };
}

/** A ball struck from `from` metres out so that it passes the goal line at (y, z). */
function aimed(y: number, z: number, speed: number, from = 10, startY = 0): Partial<BallState> {
  const t = Math.hypot(from, y - startY) / speed;
  return { x: HALF - from, y: startY, z: 0.5, vx: from / t, vy: (y - startY) / t, vz: (z - 0.5) / t + (SIM.ball.gravity * t) / 2 };
}

describe('the frame rings', () => {
  it('once for a ball into the post, on the step it turns, with the speed it met the metal at', () => {
    const r = fly(aimed(POST_Y, 1, 22));
    expect(r.hits).toHaveLength(1);
    expect(r.hits[0]).toMatchObject({ part: 'post', id: '1:far' });
    expect(r.hits[0]!.speed).toBeGreaterThan(12);
    expect(r.hits[0]!.speed).toBeLessThanOrEqual(22.5);
    expect(Math.abs(r.hits[0]!.x - HALF)).toBeLessThan(0.3);
  });

  it('for every height and speed, both posts and both goals', () => {
    for (const speed of [6, 14, 22, 30]) {
      for (const z of [0.3, 1, 1.9]) {
        for (const side of [-1, 1]) {
          for (const end of [-1, 1]) {
            const a = aimed(side * (POST_Y + 0.02), z, speed, 8);
            const r = fly({ ...a, x: end * a.x!, vx: end * a.vx! }, 120);
            const onPost = r.hits.filter((h) => h.part === 'post');
            expect(onPost.length, `${speed} m/s at ${z} m, side ${side}, end ${end}`).toBe(1);
            expect(onPost[0]!.id).toBe(`${end}:${side > 0 ? 'far' : 'near'}`);
          }
        }
      }
    }
  });

  it('as the bar for a ball against the bar', () => {
    const r = fly(aimed(1, BAR_Z, 24));
    expect(r.hits.map((h) => h.part)).toContain('bar');
    expect(r.hits).toHaveLength(1);
  });

  it('twice for post and then bar, one after the other', () => {
    // up into the corner: sideways into the post, then the bar above it
    let found: Heard | null = null;
    for (let z = 2.1; z < 2.5 && !found; z += 0.01) {
      for (let y = 3.5; y < 3.75 && !found; y += 0.01) {
        const r = fly(aimed(y, z, 20, 9, -2));
        // (two hits on two parts: since a goal needs the whole ball over the line (Law 10, 2026-12-13), a ball just inside the post can
        // touch that post twice, and the search is for the post then the bar)
        if (r.hits.length === 2 && r.hits[0]!.part !== r.hits[1]!.part) found = r;
      }
    }
    expect(found).not.toBeNull();
    expect(found!.hits.map((h) => h.part).sort()).toEqual(['bar', 'post']);
  });

  it('louder the harder it is struck', () => {
    const hit = (v: number) => fly(aimed(POST_Y, 1, v, 8), 120).hits[0]!.speed;
    expect(hit(10)).toBeLessThan(hit(18));
    expect(hit(18)).toBeLessThan(hit(28));
  });

  it('not for a ball just past it, over it, or through the goal', () => {
    for (const [y, z] of [[POST_Y + 0.4, 1], [0, BAR_Z + 0.4], [0, 1], [POST_Y - 0.5, 1]] as const) expect(fly(aimed(y, z, 22)).hits, `${y}, ${z}`).toEqual([]);
  });

  it('not for a ball that a body beside the post turned away', () => {
    // a man 0.4 to 1 m in front of the post: whatever way the ball comes off him, the post was never touched
    for (const gap of [0.4, 0.6, 1]) {
      for (const speed of [8, 16, 25]) {
        for (const [bx, by] of [[-0.5, 0], [-0.3, 0.6], [-0.4, -0.7], [0.2, -1]] as const) {
          let turned = -1;
          const r = fly(aimed(POST_Y, 0.8, speed), 180, (w, step) => {
            const b = w.ball;
            if (turned < 0 && HALF - b.x < gap + b.vx * SIM.dt && b.vx > 0) {
              turned = step;
              const v = Math.hypot(b.vx, b.vy);
              b.vx = bx * v;
              b.vy = by * v;
              b.x = Math.min(b.x, HALF - gap);
            }
          });
          expect(turned).toBeGreaterThan(0);
          // up to a tenth of a second after the body turned it (later it may really roll back against the frame)
          expect(r.hits.filter((h) => h.step <= turned + 6), `gap ${gap}, ${speed} m/s`).toEqual([]);
        }
      }
    }
  });

  it('not for a save beside the post', () => {
    let saves = 0;
    for (let y = 2.6; y <= 3.5; y += 0.1) {
      for (const speed of [16, 24, 30]) {
        const w = new World([{ team: 0, x: HALF - 0.4, y: 3.3, heading: Math.PI }]);
        w.autoRestart = false;
        w.setActive(0, true);
        w.setKeeper(0, 1, 7);
        Object.assign(w.ball, aimed(y, 1, speed), { owner: -1 });
        for (let i = 0; i < 60; i++) {
          const before = { ...w.ball };
          w.step([]);
          if (w.lastSave.step === w.steps - 1) {
            saves++;
            expect(frameHits(before, w.ball, before.inNet), `y ${y}, ${speed} m/s`).toEqual([]);
          }
        }
      }
    }
    expect(saves).toBeGreaterThan(10);
  });

  it('not for a ball that lies against it or is put there', () => {
    expect(fly({ x: HALF - 0.17, y: POST_Y, vx: 0.2 }, 60).hits).toEqual([]);
    const still = { x: HALF - 0.3, y: POST_Y, z: 0.11, vx: 0, vy: 0, vz: 0 };
    expect(frameHits({ ...still, x: 10, vx: 20 }, still)).toEqual([]);
  });
});

describe('the net', () => {
  it('sounds once for a goal, as the ball reaches it and not as it crosses the line, and is silent while the ball lies in it', () => {
    for (const speed of [10, 18, 26, 32]) {
      for (const [y, z] of [[0, 1], [3.2, 0.4], [-3.3, 2], [1, 2.2]] as const) {
        const r = fly(aimed(y, z, speed), 240);
        expect(r.goals, `${speed} m/s at ${y}, ${z}`).toHaveLength(1);
        expect(r.nets, `${speed} m/s at ${y}, ${z}`).toHaveLength(1);
        expect(r.nets[0]!.step).toBeGreaterThan(r.goals[0]!);
        expect(r.hits).toEqual([]);
      }
    }
  });

  it('is louder for a harder shot', () => {
    expect(fly(aimed(0, 1, 12), 200).nets[0]!.speed).toBeLessThan(fly(aimed(0, 1, 28), 200).nets[0]!.speed);
  });

  it('comes after the ring when the ball goes in off the post', () => {
    let seen = 0;
    for (let y = 3.5; y < 3.7; y += 0.005) {
      const r = fly(aimed(y, 1, 24, 10, -3), 200);
      if (r.goals.length === 0 || r.hits.length === 0) continue;
      seen++;
      expect(r.nets).toHaveLength(1);
      expect(r.hits).toHaveLength(1);
      expect(r.nets[0]!.step).toBeGreaterThan(r.hits[0]!.step);
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('is silent for a goal whose ball is sent straight back out from the line', () => {
    // the keeper's parry with the ball's middle a centimetre over the line: the match gives the goal, the ball never reaches the cords
    const net = new NetWatch();
    const states: BallState[] = [
      { x: -52.493, y: -2.76, z: 1.56, vx: -5.9, vy: 26.3, vz: 2.5 },
      { x: -52.376, y: -2.718, z: 1.61, vx: 10.78, vy: 0.32, vz: 1.96 },
      { x: -52.197, y: -2.713, z: 1.64, vx: 10.75, vy: 0.32, vz: 1.79 },
      { x: -52.018, y: -2.707, z: 1.67, vx: 10.72, vy: 0.32, vz: 1.62 },
      { x: -51.84, y: -2.702, z: 1.7, vx: 10.68, vy: 0.32, vz: 1.45 },
    ];
    const heard = states.slice(1).map((b, i) => net.observe(states[i]!, b, i === 0 ? 0 : -1, -1));
    expect(heard).toEqual([0, 0, 0, 0]);
  });

  it('is silent for a ball past the post or over the bar', () => {
    for (const [y, z] of [[5, 1], [0, 3.4]] as const) expect(fly(aimed(y, z, 22), 120).nets).toEqual([]);
  });
});
