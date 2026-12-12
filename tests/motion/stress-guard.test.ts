/**
 * Milestone 4: the stress guard. The match guard (tests/motion/match-guard.test.ts) runs what the computer players happen to
 * do; this one drives a `World` directly with inputs chosen to be as hard on the movement as the simulation allows, and feeds
 * the solvers through the game page's own code (src/render/feed.ts), measured on every step by the same checker
 * (tests/motion/guard-lib.ts): joint turns at most 25 degrees, planted feet slipping under 3 cm, the drawn pelvis within 1 m
 * of the player, finite poses that are the solver's own, and every placement a cut.
 *
 * Twelve players of four heights (1.65 to 1.95 m), two of them keepers, crowd a small pitch with bodies colliding. From a
 * seeded random stream each player keeps switching between: the stick reversed every one to four steps (heading reversals at
 * the simulation's own turn rate, at every speed from standing to a full sprint), straight runs at random speeds, dead stops,
 * chasing the ball (collisions, tackles), circles, and pairs running into each other head-on until one slips round (the jam
 * sidestep). On top: kick buttons pressed and held for any time (wind-ups, taps,
 * releases at every point of the gait clock), the ball put at a player's feet or knocked away from him mid-kick (a kick
 * cancelled), slide tackles (bursts to 10.5 m/s, often backwards from where he faces, and the players they knock down),
 * feints and the jam sidestep, keeper dives, play stopped and restarted (momentum only), the arms-wide celebration at any
 * moment, and placements of one player or of everybody (kick-offs, and the World's own kick-off after a goal) in the middle
 * of any of it. The test checks that each of
 * these happened, so it cannot pass by leaving one out.
 */
import { describe, expect, it } from 'vitest';
import { CELEB, makeSkeleton } from '../../src/motion';
import { SolverFeed } from '../../src/render/feed';
import { SIM } from '../../src/sim/config';
import { World, type SimInput } from '../../src/sim/world';
import { FeedChecker, MAX_JOINT_TURN_DEG, MAX_SLIP_M, describeResult } from './guard-lib';

/** A small seeded random stream (mulberry32). */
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

const PLAYERS = 12;
const SEEDS = [1, 2];
const HALF_X = 16;
const HALF_Y = 11;
const KEEPERS = [0, 6] as const;
const BUTTONS = ['pass', 'shoot', 'through', 'long'] as const;
const PHASE_BINS = 10;
/** The most the solver's last stage may act in one stress run (288,000 player-steps; it acts about 5 to 30 times). */
const MAX_LAST_STAGE_STRESS = 100;

interface Mind {
  mode: number;
  left: number;
  angle: number;
  mag: number;
  sprint: number;
  flipEvery: number;
  flipIn: number;
  spin: number;
  button: (typeof BUTTONS)[number] | '';
  /** Head-on (mode 5): the player he runs into, to be held up and slip round him (the jam sidestep). */
  partner: number;
  holdLeft: number;
  slide: boolean;
}

interface StressResult {
  checker: FeedChecker;
  feed: SolverFeed;
  happened: Record<string, number>;
  phaseBins: number[];
}

function runStress(seed: number, steps: number): StressResult {
  const rand = rng(seed);
  const between = (a: number, b: number) => a + (b - a) * rand();
  const specs = Array.from({ length: PLAYERS }, (_, i) => ({ team: i < PLAYERS / 2 ? 0 : 1, x: between(-8, 8), y: between(-6, 6), heading: between(-Math.PI, Math.PI) }));
  const world = new World(specs);
  world.collision = true;
  for (let i = 0; i < PLAYERS; i++) world.setActive(i, true);
  KEEPERS.forEach((k, n) => world.setKeeper(k, n === 0 ? -1 : 1, seed * 7 + n));
  const skels = specs.map((_, i) => makeSkeleton(1.65 + (i % 4) * 0.1));
  const feed = new SolverFeed(skels);
  const checker = new FeedChecker(skels);
  checker.watchPlacements(world);
  const minds: Mind[] = specs.map(() => ({ mode: 2, left: 0, angle: 0, mag: 0, sprint: 0, flipEvery: 1, flipIn: 0, spin: 0, button: '', holdLeft: 0, slide: false, partner: 0 }));
  const inputs: SimInput[] = specs.map(() => ({ x: 0, y: 0, pass: false, shoot: false, through: false, long: false, sprint: 0, close: 0, slide: false }));
  const happened: Record<string, number> = {
    reversals: 0,
    slides: 0,
    knockdowns: 0,
    feints: 0,
    jams: 0,
    kickStarts: 0,
    kickCancels: 0,
    windUps: 0,
    deadSpells: 0,
    celebrations: 0,
    allPlaced: 0,
    fullSprintSteps: 0,
    hardStops: 0,
    worldKickoffs: 0,
  };
  const phaseBins = new Array<number>(PHASE_BINS).fill(0);
  const was = specs.map(() => ({ slide: false, knocked: false, feint: false, jam: false, kick: false, speed: 0 }));
  let deadLeft = 0;

  for (let s = 0; s < steps; s++) {
    // ---- the referee's whistle: play stopped for a while (everybody runs out his momentum), then on again
    if (deadLeft > 0) {
      deadLeft--;
      if (deadLeft === 0) world.setDead(false);
    } else if (rand() < 1 / 900) {
      world.setDead(true);
      deadLeft = Math.round(between(30, 150));
      happened.deadSpells!++;
    }
    // ---- a kick-off: everybody put somewhere at once, whatever he was doing
    if (rand() < 1 / 2500) {
      for (let i = 0; i < PLAYERS; i++) world.placePlayer(i, between(-8, 8), between(-6, 6), between(-Math.PI, Math.PI));
      happened.allPlaced!++;
    }
    // ---- two players run into each other head-on and keep pushing (held up, each slips round the other)
    if (rand() < 1 / 1200) {
      const a = 1 + Math.floor(rand() * (PLAYERS / 2 - 1));
      const c = PLAYERS / 2 + 1 + Math.floor(rand() * (PLAYERS / 2 - 1));
      for (const [i, j] of [[a, c], [c, a]] as const) Object.assign(minds[i]!, { mode: 5, partner: j, left: 200, mag: 1, sprint: 0 });
    }
    // ---- a goal: the ball in the net, and the World's own kick-off after it puts everybody back (`autoRestart`)
    if (world.ball.inNet === 0 && rand() < 1 / 1500) {
      world.ball.owner = -1;
      world.ball.inNet = 1;
      world.ball.netTimer = 0;
      world.ball.vx = world.ball.vy = world.ball.vz = 0;
    }
    const inNetBefore = world.ball.inNet;
    // ---- the ball: put at somebody's feet, or knocked away from whoever has it
    const b = world.ball;
    if (rand() < 1 / 90) {
      const p = world.players[Math.floor(rand() * PLAYERS)]!;
      b.owner = -1;
      b.x = p.x + Math.cos(p.heading) * 0.45;
      b.y = p.y + Math.sin(p.heading) * 0.45;
      b.z = SIM.ball.radius;
      b.vx = b.vy = b.vz = 0;
    } else if (b.owner >= 0 && b.inNet === 0 && rand() < 1 / 60) {
      const a = between(-Math.PI, Math.PI);
      const v = between(4, 14);
      b.owner = -1;
      b.x += Math.cos(a) * 1.2;
      b.y += Math.sin(a) * 1.2;
      b.vx = Math.cos(a) * v;
      b.vy = Math.sin(a) * v;
    }
    // keep the ball near the crowd
    if (Math.abs(b.x) > HALF_X || Math.abs(b.y) > HALF_Y) {
      b.owner = -1;
      b.x = between(-4, 4);
      b.y = between(-4, 4);
      b.z = SIM.ball.radius;
      b.vx = b.vy = b.vz = 0;
      b.inNet = 0;
    }

    for (let i = 0; i < PLAYERS; i++) {
      const p = world.players[i]!;
      const m = minds[i]!;
      const inp = inputs[i]!;
      // a new plan every so often
      if (--m.left <= 0) {
        m.mode = Math.floor(rand() * 5);
        m.left = Math.round(between(5, 90));
        m.angle = between(-Math.PI, Math.PI);
        m.mag = rand() < 0.3 ? between(0.2, 0.6) : 1;
        m.sprint = rand() < 0.5 ? 1 : rand() < 0.5 ? 0 : between(0, 1);
        m.flipEvery = 1 + Math.floor(rand() * 4);
        m.flipIn = m.flipEvery;
        m.spin = between(-0.3, 0.3);
      }
      // back towards the middle when he strays
      if ((Math.abs(p.x) > HALF_X || Math.abs(p.y) > HALF_Y) && m.mode !== 5) {
        m.mode = 1;
        m.angle = Math.atan2(-p.y, -p.x);
      }
      let mag = m.mag;
      if (m.mode === 0) {
        // the stick reversed every few steps
        if (--m.flipIn <= 0) {
          m.angle += Math.PI + between(-0.4, 0.4);
          m.flipIn = m.flipEvery;
          happened.reversals!++;
        }
      } else if (m.mode === 2) mag = 0;
      else if (m.mode === 3) m.angle = Math.atan2(b.y - p.y, b.x - p.x);
      else if (m.mode === 4) m.angle += m.spin;
      else if (m.mode === 5) m.angle = Math.atan2(world.players[m.partner]!.y - p.y, world.players[m.partner]!.x - p.x);
      inp.x = Math.cos(m.angle) * mag;
      inp.y = Math.sin(m.angle) * mag;
      inp.sprint = m.sprint;
      // kick buttons: pressed and held for anything from one step to a full wind-up, then let go
      for (const k of BUTTONS) inp[k] = false;
      if (m.holdLeft > 0) {
        m.holdLeft--;
        if (m.holdLeft > 0) inp[m.button as (typeof BUTTONS)[number]] = true;
      } else if (rand() < 1 / 40) {
        m.button = BUTTONS[Math.floor(rand() * BUTTONS.length)]!;
        m.holdLeft = 1 + Math.floor(rand() * 60);
        inp[m.button] = true;
        if (m.holdLeft > 10) happened.windUps!++;
      }
      // slide tackles (a press, the step it goes down)
      const wantSlide = !m.slide && rand() < 1 / 400;
      inp.slide = wantSlide;
      m.slide = wantSlide;
      // feints, keeper dives, one player placed somewhere mid-whatever, a celebration
      if (rand() < 1 / 500) world.feint(i, rand() < 0.5 ? -1 : 1);
      if (p.keeper.side !== 0 && rand() < 1 / 300) world.keeperDive(i, p.x + between(-3, 3), p.y + between(-3, 3), between(0.1, 2.2), between(0.3, 1.5));
      if (rand() < 1 / 3000) world.placePlayer(i, between(-10, 10), between(-7, 7), between(-Math.PI, Math.PI));
      if (rand() < 1 / 4000) {
        feed.rigs[i]!.loco.celebrate(CELEB.armsWide);
        happened.celebrations!++;
      }
    }

    world.step(inputs);
    if (inNetBefore !== 0 && world.ball.inNet === 0) happened.worldKickoffs!++;
    feed.step(world);
    checker.check(world, feed, s);

    // ---- what happened this step
    for (let i = 0; i < PLAYERS; i++) {
      const p = world.players[i]!;
      const w = was[i]!;
      const knocked = p.knocked > 0;
      const feint = p.feintSteps > 0;
      const jam = p.jam >= SIM.player.jamSeconds;
      if (p.slide.active && !w.slide) happened.slides!++;
      if (knocked && !w.knocked) happened.knockdowns!++;
      if (feint && !w.feint) happened.feints!++;
      if (jam && !w.jam) happened.jams!++;
      if (p.kick.active && !w.kick) {
        happened.kickStarts!++;
        phaseBins[Math.min(PHASE_BINS - 1, Math.floor(feed.rigs[i]!.loco.phase * PHASE_BINS))]!++;
      }
      const released = world.lastKick.player === i && world.lastKick.step === world.steps - 1;
      if (!p.kick.active && w.kick && !released) happened.kickCancels!++;
      if (p.speed >= SIM.player.sprintSpeed - 1e-6) happened.fullSprintSteps!++;
      if (w.speed - p.speed > 2) happened.hardStops!++;
      w.slide = p.slide.active;
      w.knocked = knocked;
      w.feint = feint;
      w.jam = jam;
      w.kick = p.kick.active;
      w.speed = p.speed;
    }
  }
  checker.finish(feed);
  return { checker, feed, happened, phaseBins };
}

describe('stress guard: adversarial inputs to a crowded World, through the feed', () => {
  for (const seed of SEEDS) {
    it(`seed ${seed}: the bars hold for every player on every step, whatever the inputs`, () => {
      const steps = 24_000;
      const { checker, feed, happened, phaseBins } = runStress(seed, steps);
      const r = checker.r;
      console.log(describeResult(`stress seed ${seed}`, r, feed.placements));
      console.log(`[guard] stress seed ${seed}: what happened: ${Object.entries(happened).map(([k, v]) => `${k} ${v}`).join(', ')}; kicks started by gait phase (tenths) ${phaseBins.join(' ')}`);
      for (const line of r.over) console.log('[guard] over the bar:', line);

      expect(r.nonFinite).toBe(0);
      expect(r.notSolverPose).toBe(0);
      expect(r.turnsOver).toBe(0);
      expect(r.turn.value).toBeLessThanOrEqual(MAX_JOINT_TURN_DEG);
      expect(r.slipsOver).toBe(0);
      expect(r.ankle.value).toBeLessThan(MAX_SLIP_M);
      expect(r.ball.value).toBeLessThan(MAX_SLIP_M);
      expect(r.pelvisOver).toBe(0);
      for (const why of r.cuts.keys()) expect(['active', 'placed', 'getUp']).toContain(why);
      expect(r.cutsPlaced).toBe(feed.placements);
      expect(r.missedPlacements).toBe(0);
      expect(r.cuts.get('active') ?? 0).toBe(PLAYERS);
      // everything the stress is made of happened, more than once
      for (const [what, n] of Object.entries(happened)) expect(n, what).toBeGreaterThan(2);
      expect(r.watchedPlacements).toBeGreaterThan(20);
      expect(r.kicks).toBeGreaterThan(50);
      expect(r.dives).toBeGreaterThan(5);
      // kicks start at every point of the gait clock
      for (const n of phaseBins) expect(n).toBeGreaterThan(0);
      // the last stage is a net here too: it acts on well under one player-step in a thousand
      expect(r.boundTurned + r.boundLifted).toBeLessThanOrEqual(MAX_LAST_STAGE_STRESS);
    }, 600_000);
  }
});
