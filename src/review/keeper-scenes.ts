/**
 * The goalkeeper's scenes: a small real World with a keeper in the goal at the left end, a ball struck at him (or at his feet, or held), and
 * the same feed the game page uses. The review page draws them and tests/motion/keeper.test.ts measures them, so the sheets show what the bars say.
 */
import { makeSkeleton, type Pose, type Skeleton } from '../motion';
import { AWAY_TEST, HOME_TEST } from '../data/teams';
import { matchLooks } from '../render/kits';
import { Match } from '../sim/match';
import { KeeperLocomotion } from '../motion/keeper';
import { SolverFeed } from '../render/feed';
import { AI } from '../sim/ai/tuning';
import { keeperSpot, predictCrossing } from '../sim/ai/keeper';
import { SIM } from '../sim/config';
import { NO_INPUT, World, type SimInput } from '../sim/world';
import type { ActionDef } from './actions';

/** A shot: from where (m from the goal line, and across), where it passes the keeper (across, height), and how long it takes (s). */
interface Shot {
  from: [number, number];
  to: [number, number];
  time: number;
}

export interface KeeperScene {
  label: string;
  /** Steps in all, and the step the ball is struck (0: none is). */
  steps: number;
  at: number;
  /** Where he stands at the start (m off his line, across) and his rating. */
  spot?: [number, number];
  rating?: number;
  shot?: Shot;
  /** He dives for it, as the computer's keeper would (otherwise he stands). */
  dive?: boolean;
  /** Anything else, before each step: his stick, the other man's, the ball. */
  script?: (w: World, s: number, me: SimInput, other: SimInput) => void;
  /** The steps the sheet shows, first and last. */
  sheet: [number, number];
}

const LINE = -SIM.pitch.length / 2;

/** The ball's velocity so that it passes the plane x = `px` at (y, z) after about `time` seconds, by the world's own flight. */
export function shotVelocity(x: number, y: number, z: number, px: number, ty: number, tz: number, time: number): { vx: number; vy: number; vz: number } {
  let vx = (px - x) / time;
  let vy = (ty - y) / time;
  let vz = (tz - z) / time + 4.9 * time;
  for (let i = 0; i < 12; i++) {
    const c = predictCrossing({ x, y, z, vx, vy, vz } as World['ball'], px, 3);
    if (!c) {
      vx *= 1.1;
      continue;
    }
    vx *= c.t / time;
    vy += (ty - c.y) / time;
    vz += (tz - c.z) / time;
  }
  return { vx, vy, vz };
}

const walk = (p: { x: number; y: number }, x: number, y: number, out: SimInput): void => {
  const dx = x - p.x, dy = y - p.y;
  const d = Math.hypot(dx, dy);
  const m = d < 0.12 ? 0 : Math.min(0.5, 0.2 + d * 0.15);
  out.x = (dx / (d || 1)) * m;
  out.y = (dy / (d || 1)) * m;
};

export const KEEPER_SCENES: Record<string, KeeperScene> = {
  keeperSet: {
    label: 'Keeper: set stance and side steps, the ball going across', steps: 330, at: 0, sheet: [40, 320],
    script: (w, s, me) => {
      const t = s / 60;
      w.ball.owner = 1;
      const o = w.players[1]!;
      w.placePlayer(1, LINE + 19, 13 * Math.sin(t * 0.9), Math.PI);
      w.ball.x = o.x - 0.5;
      w.ball.y = o.y;
      const spot = keeperSpot(w.ball.x, w.ball.y, LINE);
      walk(w.players[0]!, spot.x, spot.y, me);
    },
  },
  keeperLow: { label: 'Keeper: low dive to his left', steps: 250, at: 40, shot: { from: [18, -3], to: [2.3, 0.3], time: 0.75 }, dive: true, sheet: [38, 112] },
  keeperHigh: { label: 'Keeper: high dive to his right, both hands', steps: 250, at: 40, shot: { from: [20, 4], to: [-2.35, 1.75], time: 0.85 }, dive: true, sheet: [44, 122] },
  keeperTips: { label: 'Keeper: fingertips, top corner', steps: 260, at: 40, rating: 70, shot: { from: [24, -4], to: [2.75, 2.1], time: 1.0 }, dive: true, sheet: [50, 130] },
  keeperHeld: { label: 'Keeper: a dive that holds the ball, and up again', steps: 260, at: 40, rating: 99, shot: { from: [17, 2], to: [-1.75, 0.65], time: 0.95 }, dive: true, sheet: [60, 215] },
  keeperMiss: { label: 'Keeper: beaten, the ball out of his reach', steps: 250, at: 40, shot: { from: [18, 0], to: [3.45, 1.3], time: 0.7 }, dive: true, sheet: [44, 200] },
  keeperCatch: { label: 'Keeper: caught against the chest', steps: 150, at: 40, rating: 95, shot: { from: [18, 1], to: [0.25, 1.2], time: 0.95 }, sheet: [56, 130] },
  keeperOver: { label: 'Keeper: a high ball caught over his head', steps: 150, at: 40, rating: 95, shot: { from: [17, 5], to: [0.2, 1.95], time: 1.2 }, sheet: [66, 145] },
  keeperPunch: { label: 'Keeper: a hard high one punched away', steps: 140, at: 40, rating: 40, shot: { from: [19, 2], to: [0.2, 1.7], time: 0.72 }, sheet: [50, 110] },
  keeperBlock: { label: 'Keeper: down to a hard low one beside him', steps: 160, at: 40, shot: { from: [15, -2], to: [0.75, 0.3], time: 0.6 }, sheet: [46, 110] },
  keeperScoop: { label: 'Keeper: a rolling ball picked up', steps: 170, at: 40, rating: 80, shot: { from: [13, 1], to: [0.1, 0.11], time: 1.35 }, sheet: [80, 160] },
  keeperSpread: {
    label: 'Keeper: one against one, then down at his feet', steps: 170, at: 0, spot: [3, 0], sheet: [20, 160],
    script: (w, s, me, other) => {
      const o = w.players[1]!;
      if (s === 0) {
        w.placePlayer(1, LINE + 11, 1.5, Math.PI);
        w.ball.x = o.x - 0.5;
        w.ball.y = o.y;
        w.ball.owner = 1;
      }
      if (w.ball.owner === 1 && o.x > LINE + 4.6) walk(o, LINE + 2, 0.4, other);
      if (w.ball.owner === 1) walk(w.players[0]!, s < 70 ? LINE + 3 : w.ball.x - 0.9, w.ball.y * 0.8, me);
      if (s > 110 && w.ball.owner === 1) me.shoot = s % 12 === 0;
    },
  },
  keeperRoll: {
    label: 'Keeper: puts it down and passes it', steps: 190, at: 0, spot: [6, 0], sheet: [72, 132],
    script: (w, s, me) => {
      if (s === 0) hold(w);
      me.pass = s > 80 && s < 112;
      putDown(w, me);
    },
  },
  keeperRollMove: {
    label: 'Keeper: puts it down on the move and passes it', steps: 170, at: 0, spot: [6, 0], sheet: [72, 132],
    script: (w, s, me) => {
      if (s === 0) hold(w);
      if (s > 40) me.x = 1;
      me.pass = s > 80 && s < 104;
      putDown(w, me);
    },
  },
  keeperRollQuick: {
    label: 'Keeper: puts it down and passes it at once', steps: 170, at: 0, spot: [6, 0], sheet: [72, 112],
    script: (w, s, me) => {
      if (s === 0) hold(w);
      me.pass = s > 80 && s < 83;
      putDown(w, me);
    },
  },
  keeperPunt: {
    label: 'Keeper: kicks it from his hands', steps: 190, at: 0, spot: [6, 0], sheet: [60, 150],
    script: (w, s, me) => {
      if (s === 0) hold(w);
      me.long = s > 80 && s < 118;
    },
  },
};

/** What the match does (src/sim/match.ts `keeperPutDown`) when a keeper with the ball in his hands is told to pass: it is put down at his feet, at once. */
function putDown(w: World, me: SimInput): void {
  const k = w.players[0]!;
  if ((me.pass || me.through) && w.ball.owner === 0 && k.keeper.holding && k.keeper.mode === 'ready' && !k.kick.active) k.keeper.holding = false;
}

function hold(w: World): void {
  const p = w.players[0]!;
  w.ball.x = p.x + 0.4;
  w.ball.y = p.y;
  w.ball.owner = 0;
  p.keeper.holding = true;
}

/** Plays a scene step by step. */
export class KeeperRun {
  readonly world = new World([{ team: 0, x: LINE + 1.5, y: 0, heading: 0 }, { team: 1, x: LINE + 40, y: 20, heading: Math.PI }]);
  readonly feed: SolverFeed;
  readonly inputs: SimInput[] = [{ ...NO_INPUT }, { ...NO_INPUT }];
  s = 0;
  private diveAt = Infinity;
  private target = { y: 0, z: 0 };
  readonly start: { x: number; y: number };
  /** The shot's keeper's mirror: 1, or -1 for the same scene the other way round. */
  constructor(readonly scene: KeeperScene, skel: Skeleton, readonly mirror: 1 | -1 = 1) {
    const w = this.world;
    const [off, across] = scene.spot ?? [1.5, 0];
    w.setActive(0, true);
    w.setActive(1, true);
    w.players[0]!.ratings = { goalkeeping: scene.rating ?? 75 };
    w.players[0]!.height = skel.height;
    w.placePlayer(0, LINE + off, across * mirror, 0);
    w.placePlayer(1, LINE + 40, 20, Math.PI);
    w.setKeeper(0, -1, 12345);
    this.start = { x: LINE + off, y: across * mirror };
    this.placeShot();
    this.feed = new SolverFeed([skel, skel]);
  }

  private placeShot(): void {
    const shot = this.scene.shot;
    if (!shot) return;
    const b = this.world.ball;
    Object.assign(b, { x: LINE + shot.from[0], y: shot.from[1] * this.mirror, z: SIM.ball.radius, vx: 0, vy: 0, vz: 0, owner: -1 });
  }

  step(): void {
    const { world: w, scene } = this;
    const me = this.inputs[0]!;
    const other = this.inputs[1]!;
    Object.assign(me, NO_INPUT);
    Object.assign(other, NO_INPUT);
    scene.script?.(w, this.s, me, other);
    const shot = scene.shot;
    const p = w.players[0]!;
    if (shot && this.s === scene.at) {
      const b = w.ball;
      const ty = shot.to[0] * this.mirror;
      Object.assign(b, shotVelocity(b.x, b.y, b.z, p.x, ty, shot.to[1], shot.time));
      if (scene.dive) {
        const c = predictCrossing(b, p.x, 3)!;
        this.target = { y: c.y, z: c.z };
        this.diveAt = this.s + Math.max(0, Math.round((c.t - AI.keeper.arriveShare * w.diveSeconds(Math.abs(c.y - p.y), c.z)) / SIM.dt));
      }
    }
    if (this.s === this.diveAt) w.keeperDive(0, p.x, this.target.y, this.target.z, 1.4);
    w.step(this.inputs);
    this.feed.step(w);
    this.s++;
  }

  get keeper(): KeeperLocomotion {
    return this.feed.rigs[0]!.loco as KeeperLocomotion;
  }
}

function sceneAction(scene: KeeperScene): ActionDef {
  let run: KeeperRun | null = null;
  let skel: Skeleton | null = null;
  const held = new Float64Array(3);
  const at = (sk: Skeleton, frame: number): KeeperRun => {
    const target = Math.min(scene.steps, Math.max(0, Math.floor(frame)) + 1);
    if (!run || skel !== sk || run.s > target) run = new KeeperRun(scene, sk);
    skel = sk;
    while (run.s < target) run.step();
    return run;
  };
  return {
    label: scene.label,
    defaultSpeed: 0,
    loopFrames: () => scene.steps - 1,
    pose: (sk: Skeleton, frame: number, _speed: number, out: Pose) => {
      const r = at(sk, frame);
      const pose = r.feed.rigs[0]!.pose;
      out.rootPos.set(pose.rootPos);
      out.rootRot.set(pose.rootRot);
      out.local.set(pose.local);
      out.rootPos[0] = out.rootPos[0]! - r.start.x;
      out.rootPos[1] = out.rootPos[1]! - r.start.y;
    },
    contact: () => run?.feed.rigs[0]!.loco.contact ?? null,
    ball: () => {
      if (!run) return null;
      const b = run.world.ball;
      const [x, y, z] = run.feed.heldBall(run.world, held) ? (held as unknown as [number, number, number]) : [b.x, b.y, b.z];
      return { x: x - run.start.x, y: y - run.start.y, z };
    },
    note: () => (run ? run.keeper.doing + (run.world.lastSave.step === run.world.steps - 1 ? ` [${run.world.lastSave.kind}]` : '') : ''),
    sheetFrames: (count) => Array.from({ length: count }, (_, i) => scene.sheet[0] + Math.round((i * (scene.sheet[1] - scene.sheet[0])) / Math.max(1, count - 1))),
  };
}

/**
 * A penalty dive from a whole computer match, as the game draws it: the first penalty of `seed` (Normal, 3-minute halves, home kicks off)
 * whose keeper dives, from a little before the dive. (The step is found where it runs: a browser's sums can differ from node's in the last
 * digit, and a match drifts from there.)
 */
function matchDive(seed: number, length: number): ActionDef {
  let m: Match | null = null;
  let feed: SolverFeed | null = null;
  let skel: Skeleton | null = null;
  let keeper = 0;
  let from = -1;
  let start = { x: 0, y: 0 };
  const held = new Float64Array(3);
  const make = () => new Match(HOME_TEST, AWAY_TEST, { seed, halfMinutes: 3, difficulty: 'normal', kickoffTeam: 0 });
  const find = () => {
    const s = make();
    let penalty = -9999;
    while (!s.finished) {
      s.step();
      if (s.setPiece?.kind === 'penalty') {
        penalty = s.steps;
        keeper = s.setPiece.keeper;
      }
      if (s.steps - penalty < 150 && s.world.players[keeper]!.keeper.mode === 'diving') return s.steps - 12;
    }
    return 0;
  };
  const at = (sk: Skeleton, frame: number) => {
    if (from < 0) from = find();
    const target = from + Math.max(0, Math.floor(frame));
    if (!m || skel !== sk || m.steps > target) {
      m = make();
      const skels = matchLooks(HOME_TEST, AWAY_TEST).map((l, i) => (i === keeper ? sk : makeSkeleton(l.height, l.build)));
      feed = new SolverFeed(skels);
      skel = sk;
      while (m.steps < from - 200) m.step();
    }
    while (m.steps < target) {
      m.step();
      feed!.step(m.world, m.lastEvents.restart === 'kickoff');
      if (m.steps === from) start = { x: m.world.players[keeper]!.x, y: m.world.players[keeper]!.y };
    }
  };
  return {
    label: `Keeper: the first penalty dive of a computer match (seed ${seed})`,
    defaultSpeed: 0,
    loopFrames: () => length,
    pose: (sk, frame, _speed, out) => {
      at(sk, frame);
      const pose = feed!.rigs[keeper]!.pose;
      out.rootPos.set(pose.rootPos);
      out.rootRot.set(pose.rootRot);
      out.local.set(pose.local);
      out.rootPos[0] = out.rootPos[0]! - start.x;
      out.rootPos[1] = out.rootPos[1]! - start.y;
    },
    contact: () => feed?.rigs[keeper]!.loco.contact ?? null,
    ball: () => {
      if (!m || !feed) return null;
      const b = m.world.ball;
      const [x, y, z] = feed.heldBall(m.world, held) ? (held as unknown as [number, number, number]) : [b.x, b.y, b.z];
      return { x: x - start.x, y: y - start.y, z };
    },
    note: () => (feed ? `step ${m?.steps} ${(feed.rigs[keeper]!.loco as KeeperLocomotion).doing ?? ''}` : ''),
    sheetFrames: (count) => Array.from({ length: count }, (_, i) => Math.round((i * length) / Math.max(1, count - 1))),
  };
}

export const KEEPER_ACTIONS: Record<string, ActionDef> = {
  ...Object.fromEntries(Object.entries(KEEPER_SCENES).map(([k, v]) => [k, sceneAction(v)])),
  keeperMatchPenalty: matchDive(3, 110),
};
