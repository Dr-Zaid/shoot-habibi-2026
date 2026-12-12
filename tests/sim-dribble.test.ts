import { describe, expect, it } from 'vitest';
import { SIM } from '../src/sim/config';
import { NO_INPUT, World } from '../src/sim/world';
import type { SimInput } from '../src/sim/world';
import { stepLength } from '../src/motion/gait';

/** M2 step 5: the held ball is pushed once per stride, on a step of the strong foot, on the gait clock. */
const inp = (o: Partial<SimInput>): SimInput => ({ ...NO_INPUT, ...o });

function dribbler(strong: 'left' | 'right' = 'right'): World {
  const w = new World();
  w.setActive(0, true);
  const p = w.players[0]!;
  p.x = -20;
  p.y = 12;
  p.strongFoot = strong;
  w.ball.x = p.x + SIM.possession.gapWalk;
  w.ball.y = p.y;
  w.step([NO_INPUT, NO_INPUT]);
  expect(w.ball.owner).toBe(0);
  return w;
}

/** Run `seconds` with `input`, collecting the push steps and the gait phase of each. */
function pushes(w: World, seconds: number, input: SimInput | ((t: number) => SimInput)) {
  const out: { t: number; phase: number }[] = [];
  const n = Math.round(seconds / SIM.dt);
  for (let i = 0; i < n; i++) {
    const t = i * SIM.dt;
    w.step([typeof input === 'function' ? input(t) : input, NO_INPUT]);
    if (w.lastPush.player === 0 && w.lastPush.step === w.steps - 1) out.push({ t: w.time, phase: w.players[0]!.gait.phase });
  }
  return out;
}

describe('the touch rhythm on the gait clock (M2 step 5)', () => {
  it('pushes once per stride at a steady jog: the period is 2 x step length / speed, not the old 0.45 s', () => {
    const w = dribbler();
    pushes(w, 4, inp({ x: 1 }));
    const p = pushes(w, 6, inp({ x: 1 }));
    expect(p.length).toBeGreaterThan(7);
    const period = (p[p.length - 1]!.t - p[0]!.t) / (p.length - 1);
    const stride = (2 * stepLength(SIM.player.jogSpeed)) / SIM.player.jogSpeed;
    expect(Math.abs(period - stride) / stride).toBeLessThan(0.02);
    expect(period).toBeGreaterThan(0.6);
  });

  it('the ball is nearest to him at the push, and the strong foot decides when: left-footed pushes half a stride away', () => {
    const gapAt = (strong: 'left' | 'right') => {
      const w = dribbler(strong);
      runTo(w);
      const p = pushes(w, 2, inp({ x: 1 }));
      return { w, first: p[0]!, count: p.length };
    };
    const runTo = (w: World) => pushes(w, 4, inp({ x: 1 }));
    const r = gapAt('right');
    const l = gapAt('left');
    expect(Math.abs(r.first.phase - l.first.phase)).toBeGreaterThan(0.3);
    // nearest at the push: sample the gap round one stride
    const w = dribbler();
    pushes(w, 4, inp({ x: 1 }));
    let minGap = 9;
    let gapAtPush = 0;
    for (let i = 0; i < 90; i++) {
      w.step([inp({ x: 1 }), NO_INPUT]);
      const p = w.players[0]!;
      const g = Math.hypot(w.ball.x - p.x, w.ball.y - p.y);
      minGap = Math.min(minGap, g);
      if (w.lastPush.step === w.steps - 1) gapAtPush = g;
    }
    expect(gapAtPush).toBeGreaterThan(0);
    expect(gapAtPush - minGap).toBeLessThan(0.005);
  });

  it('no push standing, below the minimum speed, with a kick button held, or after losing the ball; the rhythm swing keeps its size', () => {
    const w = dribbler();
    expect(pushes(w, 2, NO_INPUT).length).toBe(0);
    expect(pushes(w, 3, inp({ x: 0.2 })).length).toBe(0); // a slow walk, under 1 m/s
    pushes(w, 3, inp({ x: 1 }));
    expect(pushes(w, 1.5, inp({ x: 1, pass: true })).length).toBe(0); // the button held (the kick is pending after the let go)
    const loose = dribbler();
    loose.ball.owner = -1;
    loose.ball.x = 30;
    loose.ball.y = 0;
    expect(pushes(loose, 3, inp({ x: 1 })).length).toBe(0);
  });

  it('gaining the ball on the run does not make it jump', () => {
    const w = new World();
    w.setActive(0, true);
    const p = w.players[0]!;
    p.x = -20;
    p.y = 12;
    for (let i = 0; i < 180; i++) w.step([inp({ x: 1 }), NO_INPUT]);
    // a loose ball rolls into reach just ahead of him
    w.ball.x = p.x + 0.8;
    w.ball.y = p.y;
    w.ball.vx = 4.5;
    w.ball.vy = 0;
    let prev = Number.NaN;
    let maxJump = 0;
    for (let i = 0; i < 40; i++) {
      w.step([inp({ x: 1 }), NO_INPUT]);
      if (w.ball.owner === 0) {
        const g = Math.hypot(w.ball.x - p.x, w.ball.y - p.y);
        if (!Number.isNaN(prev)) maxJump = Math.max(maxJump, Math.abs(g - prev));
        prev = g;
      }
    }
    expect(w.ball.owner).toBe(0);
    expect(maxJump).toBeLessThan(0.06);
  });

  it('is deterministic: the same input gives the same pushes and ball', () => {
    const run = () => {
      const w = dribbler();
      const ps = pushes(w, 5, (t) => inp({ x: Math.cos(0.4 * t), y: Math.sin(0.4 * t), sprint: t > 2 ? 1 : 0 }));
      return JSON.stringify([ps, w.ball, w.players[0]!.gait.phase]);
    };
    expect(run()).toBe(run());
  });
});
