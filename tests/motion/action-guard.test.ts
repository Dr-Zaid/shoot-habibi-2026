/**
 * Milestone 4 drawing: the slide tackle, the knock-down and the throw-in, under the movement guard's bars. A small World is
 * driven through each of them, and (as in the match guard) the very code the game page uses (src/render/feed.ts) feeds the
 * solvers, measured on every step by tests/motion/guard-lib.ts: finite poses that are the solver's own, no joint turning more
 * than 25 degrees between two steps, no planted foot slipping 3 cm, the pelvis within 1 m of the player. On top of the bars:
 *  - no joint centre goes under the grass while a slide or a fall owns the body;
 *  - the body's last stage (boundTurns) acts only a handful of times, so the bars are met by the poses, not by the net;
 *  - each of the three actually happened, a counted number of times (a count of 0 would mean the guard said nothing about it);
 *  - the throw-in's legs stay planted (the feet never lift while he holds the ball and throws it).
 * The adversarial run flips the simulation's slide, knock-down and throw-in states at random (placements, restarts and kicks
 * in the middle of them), so the solver is never shown a tidy sequence.
 */
import { describe, expect, it } from 'vitest';
import { ACT, THROW, makeSkeleton } from '../../src/motion';
import { SolverFeed } from '../../src/render/feed';
import { World, type SimInput } from '../../src/sim/world';
import { FeedChecker, MAX_JOINT_TURN_DEG, MAX_SLIP_M, describeResult } from './guard-lib';

const input = (o: Partial<SimInput> = {}): SimInput => ({ x: 0, y: 0, pass: false, shoot: false, through: false, long: false, sprint: 0, close: 0, slide: false, ...o });

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Run {
  checker: FeedChecker;
  feed: SolverFeed;
  world: World;
  count: { slides: number; knockdowns: number; throws: number; holds: number; owned: number };
  lowest: number;
  feetLifted: number;
  worstTurn: number;
}

/** Drives `script` (one input per player per step) on a world of `specs`, feeding and measuring every step. */
function run(
  specs: { team: number; x: number; y: number; heading: number }[],
  steps: number,
  script: (s: number, w: World, inputs: SimInput[]) => void,
  setup?: (w: World) => void,
  heights: number[] = [],
): Run {
  const world = new World(specs);
  world.collision = true;
  for (let i = 0; i < specs.length; i++) world.setActive(i, true);
  world.ball.x = 30;
  world.ball.y = 20;
  setup?.(world);
  const skels = specs.map((_, i) => makeSkeleton(heights[i] ?? 1.8));
  const feed = new SolverFeed(skels);
  const checker = new FeedChecker(skels);
  checker.watchPlacements(world);
  const inputs = specs.map(() => input());
  const r: Run = { checker, feed, world, count: { slides: 0, knockdowns: 0, throws: 0, holds: 0, owned: 0 }, lowest: Infinity, feetLifted: 0, worstTurn: 0 };
  const was = specs.map(() => ({ slide: false, knocked: false, throw: false, hold: false }));
  for (let s = 0; s < steps; s++) {
    script(s, world, inputs);
    world.step(inputs);
    feed.step(world);
    checker.check(world, feed, s);
    specs.forEach((_, i) => {
      const rig = feed.rigs[i]!;
      const p = world.players[i]!;
      const a = rig.action;
      if (a.kind === ACT.slide && !was[i]!.slide) r.count.slides++;
      if (a.kind === ACT.knocked && !was[i]!.knocked) r.count.knockdowns++;
      if (a.throwState === THROW.throw && !was[i]!.throw) r.count.throws++;
      if (a.throwState === THROW.hold && !was[i]!.hold) r.count.holds++;
      was[i] = { slide: a.kind === ACT.slide, knocked: a.kind === ACT.knocked, throw: a.throwState === THROW.throw, hold: a.throwState === THROW.hold };
      if (rig.live && rig.loco.ownsBody) {
        r.count.owned++;
        for (let j = 0; j < rig.loco.skel.count; j++) r.lowest = Math.min(r.lowest, rig.loco.fk.pos[j * 3 + 2]!);
      }
      // the throw-in: both feet stay planted from the moment he holds the ball to the release
      if (a.throwState !== THROW.none && p.speed < 0.05 && (rig.loco.contact[0] !== 1 || rig.loco.contact[1] !== 1) && !rig.reset && s > 5) r.feetLifted++;
    });
  }
  checker.finish(feed);
  return r;
}

function expectBars(label: string, r: Run, maxLast = 12): void {
  const c = r.checker.r;
  console.log(`[action guard] ${label}: slides ${r.count.slides}, knock-downs ${r.count.knockdowns}, throw-ins held ${r.count.holds} thrown ${r.count.throws}, ${r.count.owned} steps with the body owned by a slide or a fall, lowest joint ${(r.lowest * 100).toFixed(1)} cm. ${describeResult(label, c, 0)}`);
  for (const line of c.over) console.log('[action guard] over the bar:', line);
  expect(c.nonFinite).toBe(0);
  expect(c.notSolverPose).toBe(0);
  expect(c.turnsOver).toBe(0);
  expect(c.turn.value).toBeLessThanOrEqual(MAX_JOINT_TURN_DEG);
  expect(c.slipsOver).toBe(0);
  expect(c.ankle.value).toBeLessThan(MAX_SLIP_M);
  expect(c.ball.value).toBeLessThan(MAX_SLIP_M);
  expect(c.pelvisOver).toBe(0);
  expect(c.boundTurned + c.boundLifted).toBeLessThanOrEqual(maxLast);
  // nothing goes under the grass while the body is owned
  if (r.count.owned > 0) expect(r.lowest).toBeGreaterThanOrEqual(0.03);
}

describe('slide tackle, knock-down and throw-in under the movement guard', () => {
  it('a slide tackle from a sprint, from a jog and from standing, both strong feet, into nothing', () => {
    const specs = [
      { team: 0, x: -20, y: 0, heading: 0 },
      { team: 0, x: -20, y: 10, heading: 0 },
      { team: 0, x: -20, y: 20, heading: 0 },
      { team: 0, x: -20, y: -10, heading: 0 },
    ];
    const r = run(specs, 600, (s, w, inp) => {
      w.players[1]!.strongFoot = 'left';
      // 0: sprint then slide; 1: jog then slide; 2: stand then slide; 3: sprint, slide forward-left
      inp[0] = input({ x: 1, sprint: s < 60 ? 1 : 1, slide: s === 70 });
      inp[1] = input({ x: 0.7, slide: s === 80 });
      inp[2] = input({ slide: s === 60 });
      inp[3] = input({ x: 1, y: 0.2, sprint: 1, slide: s === 75 });
      if (s > 200) for (let i = 0; i < 4; i++) inp[i] = input();
    });
    expectBars('slides into nothing', r);
    expect(r.count.slides).toBeGreaterThanOrEqual(4);
    expect(r.count.owned).toBeGreaterThan(150);
  });

  it('a slide into a man: he is knocked down and gets up', () => {
    const specs = [
      { team: 0, x: -20, y: 0, heading: 0 },
      { team: 1, x: -12.5, y: 0, heading: Math.PI },
      { team: 0, x: -20, y: 8, heading: 0 },
      { team: 1, x: -14, y: 8, heading: Math.PI },
    ];
    const r = run(specs, 420, (s, _w, inp) => {
      inp[0] = input({ x: 1, sprint: 1, slide: s === 40 });
      inp[2] = input({ x: 0.6, slide: s === 70 });
      // the victims stand, and run on a step
      inp[3] = input({ x: -0.3 });
    });
    expectBars('slides into men', r);
    expect(r.count.slides).toBeGreaterThanOrEqual(2);
    expect(r.count.knockdowns).toBeGreaterThanOrEqual(1);
  });

  it('a throw-in: held, charged, thrown, with the feet planted, then he walks away', () => {
    const specs = [
      { team: 0, x: 0, y: -33.9, heading: Math.PI / 2 },
      { team: 1, x: 10, y: -25, heading: 0 },
    ];
    const r = run(
      specs,
      420,
      (s, _w, inp) => {
        // hold the pass button from 1.0 s to 1.6 s, let go: the throw; then walk on
        inp[0] = input({ pass: s >= 60 && s < 96, x: s > 190 ? 1 : 0 });
      },
      (w) => {
        w.ball.x = 0;
        w.ball.y = -33.9;
        w.ball.owner = 0;
        w.setRestartLock(0, true);
      },
    );
    expectBars('a throw-in', r);
    expect(r.count.holds).toBeGreaterThanOrEqual(1);
    expect(r.count.throws).toBeGreaterThanOrEqual(1);
    expect(r.feetLifted).toBe(0);
  });

  for (const seed of [1, 2, 3]) {
    it(`seed ${seed}: slides, knock-downs and throw-ins flipped at random, with kicks, placements and restarts in the middle of them`, () => {
      const rand = rng(seed);
      const between = (a: number, b: number) => a + (b - a) * rand();
      const n = 8;
      const specs = Array.from({ length: n }, (_, i) => ({ team: i < n / 2 ? 0 : 1, x: between(-6, 6), y: between(-5, 5), heading: between(-Math.PI, Math.PI) }));
      const heights = Array.from({ length: n }, (_, i) => 1.65 + (i % 4) * 0.1);
      const minds = specs.map(() => ({ left: 0, x: 0, y: 0, sprint: 0, slide: -1 }));
      const r = run(
        specs,
        6000,
        (s, w, inp) => {
          // a throw-in taken (or taken away) at random
          if (rand() < 1 / 400) {
            const t = Math.floor(rand() * n);
            const p = w.players[t]!;
            w.ball.owner = t;
            w.ball.x = p.x;
            w.ball.y = p.y;
            w.setRestartLock(t, true);
          } else if (rand() < 1 / 500) w.clearRestartLock();
          if (rand() < 1 / 900) w.placePlayer(Math.floor(rand() * n), between(-6, 6), between(-5, 5), between(-Math.PI, Math.PI));
          if (rand() < 1 / 1500) w.setDead(true);
          else if (w.dead && rand() < 1 / 40) w.setDead(false);
          for (let i = 0; i < n; i++) {
            const m = minds[i]!;
            if (--m.left <= 0) {
              m.left = 8 + Math.floor(rand() * 60);
              const a = between(-Math.PI, Math.PI);
              const mag = rand() < 0.25 ? 0 : between(0.3, 1);
              m.x = Math.cos(a) * mag;
              m.y = Math.sin(a) * mag;
              m.sprint = rand() < 0.5 ? 1 : 0;
              m.slide = rand() < 0.4 ? m.left - Math.floor(rand() * m.left) : -1;
            }
            // players run towards the middle so they meet
            const p = w.players[i]!;
            const towards = Math.hypot(p.x, p.y) > 12;
            inp[i] = input({
              x: towards ? -Math.sign(p.x) * 0.8 : m.x,
              y: towards ? -Math.sign(p.y) * 0.8 : m.y,
              sprint: m.sprint,
              slide: m.slide >= 0 && m.left === m.slide,
              pass: rand() < 0.04,
              shoot: rand() < 0.02,
            });
          }
        },
        (w) => {
          w.ball.x = 3;
          w.ball.y = 0;
        },
        heights,
      );
      expectBars(`random seed ${seed}`, r, 60);
      expect(r.count.slides).toBeGreaterThan(5);
      expect(r.count.knockdowns).toBeGreaterThan(0);
      expect(r.count.holds).toBeGreaterThan(0);
    }, 300_000);
  }
});
