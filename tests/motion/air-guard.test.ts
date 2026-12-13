/**
 * Track P drawing: the header (jumping and standing), the chest cushion, the thigh trap, the volley and the standing tackle's poke, under
 * the movement guard's bars. As tests/motion/action-guard.test.ts: a small World is driven through each of them, the very code the game
 * page uses (src/render/feed.ts) feeds the solvers, and tests/motion/guard-lib.ts measures every step (finite poses, no joint turning more
 * than 25 degrees a step, no planted foot slipping 3 cm, the pelvis within 1 m of the player). On top of the bars, the new ones:
 *  - the part meets the ball: on the contact step the drawn head (a header), chest, knee (a thigh trap) or the foot's striking point
 *    (a volley, a poke) is within `TOUCH` of the ball's middle;
 *  - ground contact: in a jumping header both feet leave the ground (none planted) while the simulation has him in the air, and are
 *    planted in the crouch before and after landing; the poke and the cushions keep a foot planted at the touch;
 *  - nothing goes under the grass, and the last stage acts only a handful of times.
 */
import { describe, expect, it } from 'vitest';
import { AIRK, J, JOINT_NAMES, makeSkeleton } from '../../src/motion';
import { SolverFeed } from '../../src/render/feed';
import type { World, SimInput } from '../../src/sim/world';
import { airWorld, dropPoint, input, launch } from '../air-harness';
import { FeedChecker, MAX_JOINT_TURN_DEG, MAX_SLIP_M, describeResult } from './guard-lib';

/** The drawn part must be within this of the ball's middle on the contact step (m): ball radius 0.11 + the part's own half size + 0.1. */
const TOUCH = { [AIRK.header]: 0.36, [AIRK.chest]: 0.32, [AIRK.thigh]: 0.32, [AIRK.volley]: 0.3, [AIRK.poke]: 0.34 } as Record<number, number>;

interface Seen {
  kind: number;
  touch: number;
  airSteps: number;
  airPlanted: number;
  crouchPlanted: number;
  crouchSteps: number;
  contactPlanted: number;
  lowest: number;
  owned: number;
  lowName: string;
}

/** On the step the simulation says the part met the ball: how far the drawn head (a header), chest, knee (a thigh trap) or the foot's striking point (half-way from the ankle to the toe: a volley, a poke) is from the ball's middle where it was met. */
function partToBall(loco: { fk: { pos: Float64Array } }, v: { kind: number; foot: number; ballX: number; ballY: number; ballZ: number }): number {
  const p = loco.fk.pos;
  const at = (j: number) => [p[j * 3]!, p[j * 3 + 1]!, p[j * 3 + 2]!];
  let q: number[];
  if (v.kind === AIRK.volley || v.kind === AIRK.poke) {
    const a = at(v.foot ? J.ankleR : J.ankleL);
    const t = at(v.foot ? J.toeR : J.toeL);
    q = [(a[0]! + t[0]!) / 2, (a[1]! + t[1]!) / 2, (a[2]! + t[2]!) / 2];
  } else q = at(v.kind === AIRK.header ? J.head : v.kind === AIRK.chest ? J.chest : v.foot ? J.kneeR : J.kneeL);
  return Math.hypot(q[0]! - v.ballX, q[1]! - v.ballY, q[2]! - v.ballZ);
}

function drive(w: World, steps: number, heights: number[], script: (s: number, w: World, inp: SimInput[]) => void, watch: number) {
  const skels = w.players.map((_, i) => makeSkeleton(heights[i] ?? 1.8));
  const feed = new SolverFeed(skels);
  const checker = new FeedChecker(skels);
  checker.watchPlacements(w);
  const inputs = w.players.map(() => input());
  const seen: Seen = { kind: 0, touch: Number.NaN, airSteps: 0, airPlanted: 0, crouchPlanted: 0, crouchSteps: 0, contactPlanted: -1, lowest: Infinity, owned: 0, lowName: "" };
  for (let s = 0; s < steps; s++) {
    for (let i = 0; i < inputs.length; i++) inputs[i] = input();
    script(s, w, inputs);
    w.step(inputs);
    feed.step(w);
    checker.check(w, feed, s);
    const rig = feed.rigs[watch]!;
    const v = rig.air;
    const loco = rig.loco;
    if (loco.air.active) {
      seen.owned++;
      for (let j = 0; j < loco.skel.count; j++) if (loco.fk.pos[j * 3 + 2]! < seen.lowest) { seen.lowest = loco.fk.pos[j * 3 + 2]!; seen.lowName = `${JOINT_NAMES[j]} step ${s} air ${v.step}`; }
    }
    if (v.kind !== AIRK.none) {
      seen.kind = v.kind;
      if (v.takeoff >= 0 && v.step > v.takeoff && v.step < v.land) {
        seen.airSteps++;
        seen.airPlanted += loco.contact[0]! + loco.contact[1]!;
      }
      if (v.takeoff >= 0 && v.step >= v.takeoff - 6 && v.step < v.takeoff && loco.air.active) {
        seen.crouchSteps++;
        seen.crouchPlanted += loco.contact[0]! + loco.contact[1]!;
      }
      if (v.step === v.contact && loco.air.active) seen.contactPlanted = loco.contact[0]! + loco.contact[1]!;
    }
    if (v.touched && Number.isNaN(seen.touch)) seen.touch = partToBall(loco, v);
  }
  checker.finish(feed);
  return { checker, seen, feed };
}

function expectBars(label: string, c: FeedChecker, seen: Seen, maxLast = 6): void {
  const r = c.r;
  console.log(`[air guard] ${label}: kind ${seen.kind}, part to ball at the touch ${(seen.touch * 100).toFixed(1)} cm, ${seen.owned} steps owned, ${seen.airSteps} steps in the air (${seen.airPlanted} planted foot-steps), crouch ${seen.crouchSteps} steps (${seen.crouchPlanted} planted foot-steps), feet planted at the touch ${seen.contactPlanted}, lowest joint ${(seen.lowest * 100).toFixed(1)} cm (${seen.lowName}). ${describeResult(label, r, 0)}`);
  for (const line of r.over) console.log('[air guard] over the bar:', line);
  expect(r.nonFinite).toBe(0);
  expect(r.notSolverPose).toBe(0);
  expect(r.turnsOver).toBe(0);
  expect(r.turn.value).toBeLessThanOrEqual(MAX_JOINT_TURN_DEG);
  expect(r.slipsOver).toBe(0);
  expect(r.ankle.value).toBeLessThan(MAX_SLIP_M);
  expect(r.ball.value).toBeLessThan(MAX_SLIP_M);
  expect(r.pelvisOver).toBe(0);
  expect(r.boundTurned + r.boundLifted).toBeLessThanOrEqual(maxLast);
  expect(seen.owned).toBeGreaterThan(10);
  // nothing under the grass (the toes stand on it)
  expect(seen.lowest).toBeGreaterThanOrEqual(-0.01);
  expect(seen.touch).toBeLessThanOrEqual(TOUCH[seen.kind]!);
}

/** A ball coming at (tx, ty) from `from` metres away along -x, so its middle is at height `z` there, descending; returns the steps it takes. */
function ballAt(w: World, tx: number, ty: number, z: number, from = 18, speed = 14, z0 = 0.11): number {
  for (let up = z0 > 1 ? -3 : 2; up < 12; up += 0.05) {
    launch(w, tx - from, ty, z0, speed, 0, up);
    const d = dropPoint(w, z - 0.03, z + 0.03);
    if (d && Math.abs(d.x - tx) < 0.4) return d.i;
  }
  throw new Error('no flight found');
}

describe('the ball in the air and the standing tackle, under the movement guard', () => {
  it('a jumping header: the crouch with both feet down, both feet off the ground in the air, the head on the ball', () => {
    const w = airWorld([{ team: 0, x: 0, y: 0, heading: Math.PI }, { team: 1, x: 0, y: 30, heading: 0 }]);
    const steps = ballAt(w, 0, 0, 2.15);
    const { checker, seen } = drive(w, steps + 140, [1.8], (s, _w, inp) => {
      if (s >= steps - 46 && s < steps - 38) inp[0] = input({ shoot: true, x: -1 });
      else if (s === steps - 38) inp[0] = input({ x: -1 });
    }, 0);
    expect(w.lastAir.kind).toBe('header');
    expect(seen.kind).toBe(AIRK.header);
    expectBars('jumping header', checker, seen);
    expect(seen.airSteps).toBeGreaterThan(10);
    expect(seen.airPlanted).toBe(0);
    expect(seen.crouchPlanted).toBeGreaterThanOrEqual(seen.crouchSteps);
  });

  it('a standing header at head height, and a stooping one (pressed late: no time to jump)', () => {
    for (const z of [1.5, 1.25]) {
      const w = airWorld([{ team: 0, x: 0, y: 0, heading: Math.PI }, { team: 1, x: 0, y: 30, heading: 0 }]);
      const steps = ballAt(w, 0, 0, z, 14, 12);
      const { checker, seen } = drive(w, steps + 100, [1.8], (s, _w, inp) => {
        if (s >= steps - 14 && s < steps - 9) inp[0] = input({ pass: true, y: 1 });
        else if (s === steps - 9) inp[0] = input({ y: 1 });
      }, 0);
      expect(seen.airSteps).toBe(0);
      expect(w.lastAir.kind).toBe('header');
      expectBars(`standing header at ${z} m`, checker, seen);
      expect(seen.contactPlanted).toBeGreaterThanOrEqual(1);
    }
  });

  it('a chest cushion and a thigh trap, with no button', () => {
    for (const [z, kind, from, speed, z0] of [
      // dropping on him from above, so the chest band is met only on the way down; a low lob that never gets up to the chest
      [1.32, 'chest', 7, 9, 2.4],
      [0.8, 'thigh', 4, 8, 0.11],
    ] as const) {
      const w = airWorld([{ team: 0, x: 0, y: 0, heading: Math.PI }, { team: 1, x: 0, y: 30, heading: 0 }]);
      const steps = ballAt(w, 0.2, 0, z, from, speed, z0);
      const { checker, seen } = drive(w, steps + 100, [1.8], () => {}, 0);
      expect(w.lastAir.kind).toBe(kind);
      expectBars(`${kind} control`, checker, seen);
      expect(seen.contactPlanted).toBeGreaterThanOrEqual(1);
    }
  });

  it('a volley: the foot through the ball, the other planted', () => {
    const w = airWorld([{ team: 0, x: 0, y: 0, heading: Math.PI }, { team: 1, x: 0, y: 30, heading: 0 }]);
    const steps = ballAt(w, -0.5, 0.15, 0.6, 14, 11);
    const { checker, seen } = drive(w, steps + 100, [1.8], (s, _w, inp) => {
      if (s >= steps - 30 && s < steps - 24) inp[0] = input({ shoot: true, x: -1, y: -0.3 });
      else if (s === steps - 24) inp[0] = input({ x: -1, y: -0.3 });
    }, 0);
    expect(w.lastAir.kind).toBe('volley');
    expectBars('volley', checker, seen);
    expect(seen.contactPlanted).toBeGreaterThanOrEqual(1);
  });

  it('a standing tackle: the step and the poke with the foot nearest the ball', () => {
    const w = airWorld([{ team: 0, x: 2.3, y: 0, heading: 0 }, { team: 1, x: 4, y: 0.3, heading: Math.PI }]);
    w.placeBall(3.4, 0.3);
    w.ball.owner = 1;
    const { checker, seen } = drive(w, 160, [1.8, 1.8], (s, _w, inp) => {
      inp[0] = input({ x: s < 10 ? 0.3 : 0, tackle: s === 10 });
    }, 0);
    console.log('[air guard] stands', JSON.stringify(w.stands));
    expect(w.stands.won + w.stands.loose + w.stands.kept + w.stands.miss + w.stands.blocked + w.stands.man).toBeGreaterThanOrEqual(1);
    expect(seen.kind).toBe(AIRK.poke);
    expectBars('standing tackle', checker, seen);
  });

  it('a standing tackle that misses: the foot goes out to nothing and he stumbles on, on his feet', () => {
    const w = airWorld([{ team: 0, x: 0.6, y: 0, heading: 0 }, { team: 1, x: 4, y: 0.3, heading: Math.PI }]);
    w.placeBall(3.4, 0.3);
    w.ball.owner = 1;
    const { checker, seen } = drive(w, 160, [1.8, 1.8], (s, _w, inp) => {
      inp[0] = input({ tackle: s === 10 });
    }, 0);
    expect(w.stands.miss).toBe(1);
    expect(seen.kind).toBe(AIRK.poke);
    // no touch to measure: the bars only
    seen.touch = 0;
    expectBars('standing tackle, missed', checker, seen);
  });

  it('the new movements hold the bars for the shortest and the tallest players too (1.65 m and 1.95 m)', () => {
    for (const h of [1.65, 1.95]) {
      const w = airWorld([{ team: 0, x: 0, y: 0, heading: Math.PI }, { team: 1, x: 0, y: 30, heading: 0 }]);
      w.players[0]!.height = h;
      const steps = ballAt(w, 0, 0, 2.15 * (h / 1.8));
      const { checker, seen } = drive(w, steps + 140, [h], (s, _w, inp) => {
        if (s >= steps - 46 && s < steps - 38) inp[0] = input({ shoot: true, x: -1 });
        else if (s === steps - 38) inp[0] = input({ x: -1 });
      }, 0);
      expect(w.lastAir.kind).toBe('header');
      expectBars(`jumping header at ${h} m`, checker, seen);
      const v = airWorld([{ team: 0, x: 0, y: 0, heading: Math.PI }, { team: 1, x: 0, y: 30, heading: 0 }]);
      v.players[0]!.height = h;
      const vs = ballAt(v, -0.5, 0.15, 0.6, 14, 11);
      const r = drive(v, vs + 100, [h], (s, _w, inp) => {
        if (s >= vs - 30 && s < vs - 24) inp[0] = input({ shoot: true, x: -1, y: -0.3 });
        else if (s === vs - 24) inp[0] = input({ x: -1, y: -0.3 });
      }, 0);
      expect(v.lastAir.kind).toBe('volley');
      expectBars(`volley at ${h} m`, r.checker, r.seen);
    }
  });
});
