/**
 * Traces for the movement solver: the real simulation (src/sim/world.ts) driven by scripted stick input at 60 Hz.
 * The tests (tests/motion/) and the review page (src/review/actions.ts) use the same definitions, so what the sheets
 * show is what the tests measure.
 * Each trace is a list of segments; each segment holds an input (fixed, or changing over its time) for some seconds.
 * A run records, every step, what the movement solver reads: player x, y, heading and speed, plus the ball.
 *
 * The plan (docs/plans/m2-player-movement.md, "How the tests drive it") lists eight traces. Steps 2 and 3 use 1 to 6;
 * step 4 adds 7 (pass and shot from standing, a jog and a sprint, both power extremes) and 8 (awkward moments).
 * To add one: write its segments and add it to TRACES.
 */
import { SIM } from '../sim/config';
import { NO_INPUT, World, type Foot, type KickKind, type SimInput } from '../sim/world';
import { INSTEP, SIDE_FOOT, setFinish, type KickView } from '../motion/kick';
import type { DribbleView } from '../motion/dribble';
import { CELEB } from '../motion/celebrate';
import type { Locomotion } from '../motion/locomotion';
import { makeActionView, type ActionView } from '../motion/action';
import { makeAirView, type AirView } from '../motion/air';
import { fillActionView, fillAirView } from '../render/feed';
import { BallPath } from '../sim/ballphysics';
import { naturalCurl } from '../sim/strike';

export interface TraceStep {
  /** Step index from 0 and time in seconds. */
  i: number;
  t: number;
  x: number;
  y: number;
  heading: number;
  speed: number;
  stamina: number;
  ballX: number;
  ballY: number;
  ballZ: number;
  ballOwner: number;
  /** Ball speed in the ground plane, for the kick traces later. */
  ballSpeed: number;
  kicks: number;
  /** Which segment of the trace this step belongs to. */
  segment: string;
  // ---- the kick (step 4): what the movement solver reads, copied from the simulation after this step
  /** The ball is his, or loose within his kicking reach. */
  canKick: boolean;
  strongFoot: Foot;
  /** The kick button held longest, and for how long (s); '' when none is held. */
  chargeKind: KickKind | '';
  chargeTime: number;
  /** A kick waiting for contact (see PendingKick in src/sim/world.ts). */
  kickActive: boolean;
  kickKind: KickKind;
  kickFoot: Foot;
  /** Round 7: the waiting kick's shot style and curl sign, and the style and curl Shoot is held with (what the controller asks for). */
  kickStyle: string;
  kickCurl: number;
  heldStyle: string;
  heldCurl: number;
  kickHeld: boolean;
  kickStepsLeft: number;
  kickSteps: number;
  kickDirX: number;
  kickDirY: number;
  kickPower: number;
  kickHold: number;
  kickSpotX: number;
  kickSpotY: number;
  /** The ball left his foot on this step, from this spot (before its first step of flight). */
  released: boolean;
  releaseX: number;
  releaseY: number;
  releaseZ: number;
  // ---- the dribble (step 5): what the movement solver reads, copied from the simulation after this step
  /** His gait clock (0..1 over a stride), and the foot he pushes the ball with (his strong foot, 0 left, 1 right). */
  gaitPhase: number;
  /** Steps he has held the ball with no kick button held and no kick waiting (0: not now), and of those, moving fast enough to push it along. */
  holdSteps: number;
  touchSteps: number;
  /** The ball was pushed on this step. */
  pushed: boolean;
  // ---- the slide, the knock-down and the throw-in (Milestone 4 drawing): what the movement solver reads, as the game page fills it
  act: ActionView;
  // ---- Track P: the touch in the air or the standing tackle's poke, as the game page fills it
  air: AirView;
}

export interface TraceSegment {
  name: string;
  seconds: number;
  /** Input for this step; `t` is the time since the segment began, `f` the share of the segment done (0..1). */
  input: (t: number, f: number) => SimInput;
}

export interface TraceDef {
  name: string;
  /** Optional point the head looks at (the ball, later), by time in seconds from the start. */
  look?: (t: number) => { x: number; y: number };
  /** Where player 0 starts and which way he faces. He starts standing. */
  startX: number;
  startY: number;
  startHeading: number;
  segments: TraceSegment[];
  /** Step 4: he starts with the ball at his feet (in front of him, at the walking distance). */
  withBall?: boolean;
  /** His strong foot (right when not given). */
  strongFoot?: Foot;
  /** His standing height in the simulation (m), 1.80 when not given. Pair it with a skeleton of the same height: the touch rhythm scales with it. */
  height?: number;
  /** A second player (an opponent), switched on with this start and input; off when not given. */
  p2?: { x: number; y: number; heading: number; input: (t: number) => SimInput };
  /** Milestone 4: he takes a throw-in: the ball is in his hands at the start and the restart is locked to him (what the match does). */
  throwIn?: boolean;
  /** Track P: the ball is sent through the air on step `at` from (x, y, z) at (vx, vy, vz), and drawn. */
  launch?: { at: number; x: number; y: number; z: number; vx: number; vy: number; vz: number };
  /** Track P: the opponent (player 2) has the ball at his feet at the start, and it is drawn. */
  p2Ball?: boolean;
  /**
   * Step 6: called on every step, before the solver steps, with the time (s) and the solver: the place to start a
   * celebration, set the look target and the call-for-the-ball flag. Never changes the simulation. Used by the review page and
   * by `recordMotion`; traces without it run exactly as before.
   */
  control?: (t: number, loco: Locomotion) => void;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (t: number) => {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
};

/**
 * The input that makes the simulation settle at speed v (m/s), moving along (dx, dy).
 * Inverts src/sim/stick.ts and the sprint scaling in World.movePlayer.
 */
export function inputForSpeed(v: number, dx = 1, dy = 0): SimInput {
  const c = SIM.player;
  const n = Math.hypot(dx, dy) || 1;
  const ux = dx / n;
  const uy = dy / n;
  if (v <= 0) return { ...NO_INPUT };
  let value: number;
  let sprint = 0;
  if (v <= c.closeSpeed) value = (v / c.closeSpeed) * c.walkBand;
  else if (v <= c.jogSpeed) value = c.walkBand + ((v - c.closeSpeed) / (c.jogSpeed - c.closeSpeed)) * (1 - c.walkBand);
  else {
    value = 1;
    sprint = clamp01((v / c.jogSpeed - 1) / (c.sprintSpeed / c.jogSpeed - 1));
  }
  const mag = value >= 1 ? 1 : c.stickDeadzone + value * (c.stickFull - c.stickDeadzone);
  return { ...NO_INPUT, x: ux * mag, y: uy * mag, sprint };
}

export const hold = (name: string, seconds: number, v: number): TraceSegment => ({ name, seconds, input: () => inputForSpeed(v) });
const ramp = (name: string, seconds: number, from: number, to: number): TraceSegment => ({
  name,
  seconds,
  input: (_t, f) => inputForSpeed(from + (to - from) * smooth(f)),
});

/** Speeds used by the traces (m/s). Walk is a usual walking pace; jog and sprint are the simulation's own top speeds. */
export const SPEED = {
  walk: 1.4,
  jog: SIM.player.jogSpeed,
  sprint: SIM.player.sprintSpeed,
} as const;

/** Trace 1: stand, then walk, jog and sprint in a straight line, each held 6 s. */
export const TRACE_1: TraceDef = {
  name: 'trace 1: stand, walk, jog, sprint',
  startX: -55,
  startY: 0,
  startHeading: 0,
  segments: [
    { name: 'stand', seconds: 2, input: () => ({ ...NO_INPUT }) },
    hold('walk', 6, SPEED.walk),
    hold('jog', 6, SPEED.jog),
    hold('sprint', 6, SPEED.sprint),
  ],
};

/** Trace 6, smoothly: walk, a smooth rise to full sprint, a smooth fall back to a walk. */
export const TRACE_6_SMOOTH: TraceDef = {
  name: 'trace 6a: walk to sprint to walk, smoothly',
  startX: -55,
  startY: 0,
  startHeading: 0,
  segments: [
    hold('walk', 3, SPEED.walk),
    ramp('rise', 4, SPEED.walk, SPEED.sprint),
    hold('sprint', 1.5, SPEED.sprint),
    ramp('fall', 4, SPEED.sprint, SPEED.walk),
    hold('walk again', 3, SPEED.walk),
  ],
};

/** Trace 6, in jumps: walk, then 4, 6 and 8 m/s held (the step-rate checks), straight back to a walk, a jump to full sprint and back. */
export const TRACE_6_JUMPS: TraceDef = {
  name: 'trace 6b: walk to sprint to walk, in jumps',
  startX: -55,
  startY: 0,
  startHeading: 0,
  segments: [
    hold('walk', 2.5, SPEED.walk),
    hold('4 m/s', 4, 4),
    hold('6 m/s', 4, 6),
    hold('8 m/s', 3.5, 8),
    hold('walk after 8', 2.5, SPEED.walk),
    hold('sprint', 3, SPEED.sprint),
    hold('walk after sprint', 2.5, SPEED.walk),
  ],
};

export const stand = (name: string, seconds: number): TraceSegment => ({ name, seconds, input: () => ({ ...NO_INPUT }) });

/**
 * Hold speed v while the stick turns steadily at `omega` rad/s (positive = to the left), starting from direction
 * `from`. The player settles on a circle of radius v / omega.
 */
export const circle = (name: string, seconds: number, v: number, omega: number, from = 0): TraceSegment => ({
  name,
  seconds,
  input: (t) => inputForSpeed(v, Math.cos(from + omega * t), Math.sin(from + omega * t)),
});

/** Radius (m) of the jog circles in trace 4, and of the tight ones in trace 4b. */
export const CIRCLE = { radius: 7, tightRadius: 2.5, laps: 1, tightLaps: 2 } as const;

/** Trace 2: stand, then the stick pushed fully with sprint: from standing to full sprint. */
export const TRACE_2: TraceDef = {
  name: 'trace 2: start from standing to full sprint',
  startX: -50,
  startY: 0,
  startHeading: 0,
  segments: [stand('stand', 1), hold('sprint', 5, SPEED.sprint)],
};

/** Trace 3: full sprint, then the stick let go: the stop, and standing after it. */
export const TRACE_3: TraceDef = {
  name: 'trace 3: stop from full sprint',
  startX: -50,
  startY: 0,
  startHeading: 0,
  segments: [stand('stand', 0.5), hold('sprint', 4, SPEED.sprint), stand('stop', 3)],
};

const lap = (r: number) => (2 * Math.PI * r) / SPEED.jog;
/** Trace 4: jog circles of radius CIRCLE.radius, one lap to the left, one to the right, then a stop. */
export const TRACE_4: TraceDef = {
  name: 'trace 4: jog circles, both ways',
  startX: -30,
  startY: 0,
  startHeading: 0,
  segments: [
    hold('jog in', 1.5, SPEED.jog),
    circle('circle left', CIRCLE.laps * lap(CIRCLE.radius), SPEED.jog, SPEED.jog / CIRCLE.radius),
    hold('jog between', 1.5, SPEED.jog),
    circle('circle right', CIRCLE.laps * lap(CIRCLE.radius), SPEED.jog, -SPEED.jog / CIRCLE.radius),
    hold('jog out', 1, SPEED.jog),
    stand('stop', 3),
  ],
};

/** Trace 4b: the same, on tight circles of radius CIRCLE.tightRadius, two laps each way. */
export const TRACE_4_TIGHT: TraceDef = {
  name: 'trace 4b: tight jog circles, both ways',
  startX: -30,
  startY: 0,
  startHeading: 0,
  segments: [
    hold('jog in', 1.5, SPEED.jog),
    circle('circle left', CIRCLE.tightLaps * lap(CIRCLE.tightRadius), SPEED.jog, SPEED.jog / CIRCLE.tightRadius),
    hold('jog between', 1.5, SPEED.jog),
    circle('circle right', CIRCLE.tightLaps * lap(CIRCLE.tightRadius), SPEED.jog, -SPEED.jog / CIRCLE.tightRadius),
    hold('jog out', 1, SPEED.jog),
    stand('stop', 3),
  ],
};

/** Trace 5: full sprint, then the stick pulled straight back (the 180 turn), sprint back, stop. */
export const TRACE_5: TraceDef = {
  name: 'trace 5: stick reversal at full sprint',
  startX: -40,
  startY: 0,
  startHeading: 0,
  segments: [
    stand('stand', 0.5),
    hold('sprint', 3, SPEED.sprint),
    { name: 'reverse', seconds: 3, input: () => inputForSpeed(SPEED.sprint, -1, 0) },
    stand('stop', 3),
  ],
};

/**
 * Standing: 12 s still, while the point he looks at (a stand-in for the ball) moves round him: across in front of him,
 * then behind his left shoulder and back, so the head turns both ways and the limits show.
 */
export const TRACE_STAND: TraceDef = {
  name: 'standing, the head following a point',
  startX: -22,
  startY: 0,
  startHeading: 0,
  segments: [stand('stand', 12)],
  look: (t) => {
    const a = 1.6 * Math.sin((2 * Math.PI * t) / 8);
    return { x: -22 + 3 * Math.cos(a), y: 3 * Math.sin(a) };
  },
};

/** True on the one step whose time is `at` (s): for a control that acts once. */
export const atTime = (t: number, at: number): boolean => Math.abs(t - at) < SIM.dt / 2;

// ------------------------------------------------------------------ step 6: celebrations and life between actions

/** Seconds into the trace at which the arms-wide celebration starts, and how long the arms stay out. */
export const CELEB_RUN = { startAt: 4.5, hold: 3.5 } as const;
/**
 * Arms wide: stand, run up to 6 m/s, then run on in a gentle curve (about 8.6 degrees a second, a 40 m circle) with the arms out from
 * the start of the curve, then run straight and stop.
 */
export const TRACE_CELEB_RUN: TraceDef = {
  name: 'celebration: arms wide, running in a gentle curve',
  startX: -50,
  startY: -8,
  startHeading: 0,
  segments: [
    stand('stand', 0.5),
    hold('run up', 4, 6),
    circle('celebrate', 6, 6, 0.15),
    { name: 'run on', seconds: 2, input: () => inputForSpeed(6, Math.cos(0.9), Math.sin(0.9)) },
    stand('stop', 3),
  ],
  control: (t, loco) => {
    if (atTime(t, CELEB_RUN.startAt)) loco.celebrate(CELEB.armsWide, CELEB_RUN.hold);
  },
};

/** The jump: stand, sprint, then the stick is let go and he is asked to celebrate: he stops, crouches, jumps, lands, settles. */
export const TRACE_CELEB_JUMP: TraceDef = {
  name: 'celebration: slow to a stop, jump and fist pump',
  startX: -50,
  startY: 0,
  startHeading: 0,
  segments: [stand('stand', 0.5), hold('sprint', 3.5, SPEED.sprint), stand('stop', 7)],
  control: (t, loco) => {
    if (atTime(t, 4)) loco.celebrate(CELEB.jump);
  },
};

/** Where the stand-in for the ball is at time t (s): swings across in front of him, out to both sides, a little behind. */
const standLookBall = (t: number) => {
  const a = 1.5 * Math.sin((2 * Math.PI * t) / 7);
  return { x: -22 + 3 * Math.cos(a), y: 3 * Math.sin(a) };
};
/** Standing: the head follows the moving ball, then from 4 s he calls for it and raises an arm to point (and does again). */
export const TRACE_STAND_LOOK: TraceDef = {
  name: 'standing: the head follows the ball, then he points',
  startX: -22,
  startY: 0,
  startHeading: 0,
  segments: [stand('stand', 12)],
  look: standLookBall,
  control: (t, loco) => {
    const p = standLookBall(t);
    loco.setLookTarget(p.x, p.y);
    loco.setCallForBall(t >= 4 && t < 11);
  },
};

// ------------------------------------------------------------------ step 4: the kick traces

const HOLD_MAX: Record<KickKind, number> = {
  pass: SIM.kick.passHold,
  shoot: SIM.kick.shootHold,
  through: SIM.kick.passHold,
  long: SIM.kick.longHold,
};
/** Steps of button hold for the two power extremes: a one-step tap, and a hold to full power. */
export function holdSteps(kind: KickKind, power: 'tap' | 'full'): number {
  return power === 'tap' ? 1 : Math.round(HOLD_MAX[kind] / SIM.dt);
}

export interface KickCase {
  kind: 'pass' | 'shoot';
  /** Speed he runs at before the kick (m/s): 0 standing. */
  speed: number;
  power: 'tap' | 'full';
  /** Extra steps of running before the button goes down (sweeps the stride phase at the moment of release). */
  offset?: number;
  /** Direction (rad, from his running direction) the stick points when the button is let go: 0 straight on. */
  aim?: number;
  /** Run a circle of this radius (m, left) instead of a straight line: the kick comes mid-turn. */
  circle?: number;
  strongFoot?: Foot;
  /** Round 7: a shot struck as a chip or a finesse (the controller's shot style), and a finesse's curl (+1 left, -1 right, 0 natural). */
  finish?: 'chip' | 'finesse';
  curl?: number;
}

/** The name of a kick case, for test messages and the trace list. */
export function kickCaseName(c: KickCase): string {
  const parts = [c.kind, c.speed === 0 ? 'standing' : c.speed <= SPEED.jog ? 'jog' : 'sprint', c.power];
  if (c.offset) parts.push(`+${c.offset}`);
  if (c.aim) parts.push(`aim ${Math.round((c.aim * 180) / Math.PI)}`);
  if (c.circle) parts.push(`circle ${c.circle} m`);
  if (c.strongFoot === 'left') parts.push('left-footed');
  if (c.finish) parts.push(c.finish + (c.curl ? (c.curl > 0 ? ' curl left' : ' curl right') : ''));
  return parts.join(' ');
}

/**
 * One kick with the ball at his feet: stand or run up to speed, hold the button, let go, run on (or stand), then stop.
 * Running starts from x = -48 along +x, so a full sprint with a full-power hold stays well inside the pitch; circles run
 * round the middle. Every kick starts 12 m off the centre line, so no ball reaches a goal (a goal would reset him).
 */
export function kickTrace(c: KickCase): TraceDef {
  const kind = c.kind;
  const hold = holdSteps(kind, c.power);
  const runUp = c.speed === 0 ? 0.5 : c.speed / SIM.player.accel + 1.5;
  const extra = (c.offset ?? 0) * SIM.dt;
  const move = (t: number): SimInput => {
    if (c.speed === 0) return { ...NO_INPUT };
    if (c.circle) {
      const w = c.speed / c.circle;
      return inputForSpeed(c.speed, Math.cos(w * t), Math.sin(w * t));
    }
    return inputForSpeed(c.speed);
  };
  // the circle input needs the time since the run began: each segment adds its own start
  let t0 = 0;
  const seg = (name: string, seconds: number, extraInput: (t: number) => Partial<SimInput>): TraceSegment => {
    const start = t0;
    t0 += Math.round(seconds / SIM.dt) * SIM.dt;
    return { name, seconds, input: (t) => ({ ...move(start + t), ...extraInput(start + t) }) };
  };
  const aimInput = (t: number): Partial<SimInput> => {
    if (!c.aim) return {};
    const base = move(t);
    const mag = Math.hypot(base.x, base.y) || 1;
    const a = Math.atan2(base.y, base.x) + c.aim;
    return { x: Math.cos(a) * mag, y: Math.sin(a) * mag };
  };
  const style: Partial<SimInput> = c.finish ? { shotStyle: c.finish, curl: c.curl ?? 0 } : {};
  const segments: TraceSegment[] = [
    seg('run-up', runUp + extra, () => ({})),
    seg('hold', hold * SIM.dt, () => ({ [kind]: true, ...style })),
    seg('let go', SIM.dt, (t) => ({ ...aimInput(t), ...style })),
    seg('after', 1.5, () => ({})),
    { name: 'stop', seconds: 1.5, input: () => ({ ...NO_INPUT }) },
  ];
  return {
    name: `kick: ${kickCaseName(c)}`,
    startX: c.circle ? -10 : -48,
    startY: c.circle ? 12 - c.circle : 12,
    startHeading: 0,
    withBall: true,
    strongFoot: c.strongFoot,
    segments,
  };
}

/** Trace 7: pass and shot from standing, from a jog and from a sprint, at both power extremes. */
export const TRACE_7_CASES: KickCase[] = [];
for (const kind of ['pass', 'shoot'] as const) {
  for (const speed of [0, SPEED.jog, SPEED.sprint]) {
    for (const power of ['tap', 'full'] as const) TRACE_7_CASES.push({ kind, speed, power });
  }
}

/**
 * Trace 8: awkward moments. The button let go at eight points spread over a whole stride at a jog and at a sprint (so
 * some catch him on the "wrong" foot: the plant foot down, the kicking foot in the air); mid-turn on a tight circle; a
 * pass sideways (the stick turned 90 degrees as the button is let go); and a left-footed player.
 */
export const TRACE_8_CASES: KickCase[] = [];
for (const kind of ['pass', 'shoot'] as const) {
  for (const speed of [SPEED.jog, SPEED.sprint]) {
    const strideSteps = Math.round(60 / (0.31 * speed + 1.58)) * 2; // one stride (two steps) at the running fit
    for (let i = 1; i <= 8; i++) TRACE_8_CASES.push({ kind, speed, power: 'tap', offset: Math.round((i * strideSteps) / 8) });
  }
  TRACE_8_CASES.push({ kind, speed: SPEED.jog, power: 'tap', circle: 4 });
  TRACE_8_CASES.push({ kind, speed: SPEED.jog, power: 'full', circle: 4 });
  TRACE_8_CASES.push({ kind, speed: 0, power: 'full', strongFoot: 'left' });
  TRACE_8_CASES.push({ kind, speed: SPEED.jog, power: 'tap', strongFoot: 'left' });
}
for (const speed of [SPEED.jog, SPEED.sprint]) {
  TRACE_8_CASES.push({ kind: 'pass', speed, power: 'tap', aim: Math.PI / 2 });
  TRACE_8_CASES.push({ kind: 'pass', speed, power: 'full', aim: -Math.PI / 2 });
}

/**
 * Trace 9 (Round 7): the chip and the finesse, from standing, a jog and a sprint, both powers; the finesse curled both ways
 * (the inside and the outside of the foot) and by a left-footed player.
 */
export const TRACE_9_CASES: KickCase[] = [];
for (const finish of ['chip', 'finesse'] as const) {
  for (const speed of [0, SPEED.jog, SPEED.sprint]) {
    for (const power of ['tap', 'full'] as const) TRACE_9_CASES.push({ kind: 'shoot', speed, power, finish });
  }
  TRACE_9_CASES.push({ kind: 'shoot', speed: SPEED.jog, power: 'full', finish, strongFoot: 'left' });
}
for (const speed of [0, SPEED.jog, SPEED.sprint]) {
  TRACE_9_CASES.push({ kind: 'shoot', speed, power: 'full', finish: 'finesse', curl: -1 });
  TRACE_9_CASES.push({ kind: 'shoot', speed, power: 'full', finish: 'finesse', curl: 1, strongFoot: 'left' });
}
TRACE_9_CASES.push({ kind: 'shoot', speed: SPEED.jog, power: 'tap', finish: 'finesse', circle: 4 });
TRACE_9_CASES.push({ kind: 'shoot', speed: SPEED.jog, power: 'full', finish: 'chip', circle: 4 });

/** The two kicks the review page shows: a pass and a shot from a jog, at a middle power. */
export const TRACE_PASS: TraceDef = kickTrace({ kind: 'pass', speed: SPEED.jog, power: 'full' });
export const TRACE_SHOT: TraceDef = kickTrace({ kind: 'shoot', speed: SPEED.jog, power: 'full' });
/** A low-power shot from a jog (a tap: no wind-up), and a full-power shot from a full sprint. */
export const TRACE_SHOT_LOW: TraceDef = kickTrace({ kind: 'shoot', speed: SPEED.jog, power: 'tap' });
export const TRACE_SHOT_SPRINT: TraceDef = kickTrace({ kind: 'shoot', speed: SPEED.sprint, power: 'full' });
/** Round 7: a chip, a finesse (the inside of his right foot, curling left) and an outside-of-the-foot finesse (curling right), from a jog. */
export const TRACE_CHIP: TraceDef = kickTrace({ kind: 'shoot', speed: SPEED.jog, power: 'full', finish: 'chip' });
export const TRACE_FINESSE: TraceDef = kickTrace({ kind: 'shoot', speed: SPEED.jog, power: 'full', finish: 'finesse', curl: 1 });
export const TRACE_OUTSIDE: TraceDef = kickTrace({ kind: 'shoot', speed: SPEED.jog, power: 'full', finish: 'finesse', curl: -1 });

// ------------------------------------------------------------------ step 5: the dribble traces

export interface DribbleCase {
  /** Speed he dribbles at (m/s). */
  speed: number;
  /** Run a circle of this radius (m) instead of a straight line, to the left (or the right when `right`). */
  radius?: number;
  right?: boolean;
  strongFoot?: Foot;
  /** Seconds of dribbling after the run-up (default 5). */
  seconds?: number;
}

export function dribbleCaseName(c: DribbleCase): string {
  const parts = [c.speed <= SPEED.walk + 1 ? 'walk' : c.speed <= SPEED.jog ? 'jog' : 'sprint', `${c.speed} m/s`];
  if (c.radius) parts.push(`circle ${c.right ? 'right' : 'left'} ${c.radius} m`);
  if (c.strongFoot === 'left') parts.push('left-footed');
  return `dribble: ${parts.join(' ')}`;
}

/**
 * Dribble with the ball at his feet: stand, run up to speed, dribble straight or on a circle, then stop. It runs along
 * y = 12, away from the goals, and a sprint circle turns right so the ball stays inside the lines.
 */
export function dribbleTrace(c: DribbleCase): TraceDef {
  const runUp = c.speed / SIM.player.accel + 1;
  const seconds = c.seconds ?? 5;
  const w = c.radius ? (c.speed / c.radius) * (c.right ? -1 : 1) : 0;
  const segments: TraceSegment[] = [
    stand('stand', 0.5),
    hold('run-up', runUp, c.speed),
    {
      name: 'dribble',
      seconds,
      input: (t) => (c.radius ? inputForSpeed(c.speed, Math.cos(w * t), Math.sin(w * t)) : inputForSpeed(c.speed)),
    },
    stand('stop', 2),
  ];
  return {
    name: dribbleCaseName(c),
    startX: c.radius ? -30 : -40,
    startY: 12,
    startHeading: 0,
    withBall: true,
    strongFoot: c.strongFoot,
    segments,
  };
}

/** The dribbles the tests measure: walk, jog and sprint, straight and curving, and one tight enough for quick steps. */
export const DRIBBLE_CASES: DribbleCase[] = [
  { speed: SPEED.walk },
  { speed: 2.2 },
  { speed: SPEED.jog },
  { speed: SPEED.sprint },
  { speed: SPEED.jog, radius: 7 },
  { speed: SPEED.jog, radius: 4, right: true },
  { speed: SPEED.jog, radius: 2.5 },
  { speed: SPEED.walk, radius: 3 },
  { speed: SPEED.sprint, radius: 20, right: true, seconds: 6 },
  { speed: SPEED.jog, strongFoot: 'left' },
  { speed: SPEED.sprint, strongFoot: 'left' },
];

/** The jog dribble the review page shows (five seconds, straight). */
export const TRACE_DRIBBLE: TraceDef = dribbleTrace({ speed: SPEED.jog, seconds: 6 });
/** The full-sprint dribble the review page shows (step 7a): the hardest case for the push foot (the bar is 15 cm). */
export const TRACE_DRIBBLE_SPRINT: TraceDef = dribbleTrace({ speed: SPEED.sprint, seconds: 6 });

/** Copy what the movement solver reads about the kick from a recorded trace step into `view`. */
export function fillKickView(s: TraceStep, view: KickView): KickView {
  const style = (k: KickKind | '') => (k === 'pass' || k === 'through' ? SIDE_FOOT : INSTEP);
  view.canKick = s.canKick;
  view.strongFoot = s.strongFoot === 'left' ? 0 : 1;
  view.chargeStyle = style(s.chargeKind);
  view.charge = s.chargeKind ? Math.min(1, s.chargeTime / HOLD_MAX[s.chargeKind]) : 0;
  view.chargeTime = s.chargeKind ? s.chargeTime : 0;
  view.pending = s.kickActive;
  view.style = style(s.kickKind);
  view.foot = s.kickFoot === 'left' ? 0 : 1;
  view.stepsLeft = s.kickStepsLeft;
  view.steps = s.kickSteps;
  view.dirX = s.kickDirX;
  view.dirY = s.kickDirY;
  view.power = s.kickPower;
  view.hold = s.kickHold;
  view.spotX = s.kickSpotX;
  view.spotY = s.kickSpotY;
  view.spotAhead = SIM.kick.spotAhead;
  view.spotSide = SIM.kick.spotSide;
  view.released = s.released;
  view.releaseX = s.releaseX;
  view.releaseY = s.releaseY;
  view.releaseZ = s.releaseZ;
  view.ballX = s.ballX;
  view.ballY = s.ballY;
  view.ballZ = s.ballZ;
  view.ballRadius = SIM.ball.radius;
  // the shot's finish (chip, finesse), as the game's feed sets it
  if (s.kickActive) setFinish(view, s.kickKind === 'shoot', s.kickStyle, s.kickCurl, view.foot);
  else setFinish(view, s.chargeKind === 'shoot', s.heldStyle, s.heldCurl || naturalCurl(s.x, s.y, Math.cos(s.heading), Math.sin(s.heading), s.strongFoot), view.strongFoot);
  return view;
}

/** Copy what the movement solver reads about the dribble from a recorded trace step into `view`. */
export function fillDribbleView(s: TraceStep, view: DribbleView): DribbleView {
  view.lock = s.holdSteps > 0 && s.ballOwner === 0;
  view.touch = s.touchSteps > 0 && s.ballOwner === 0;
  view.phase = s.gaitPhase;
  view.strongFoot = s.strongFoot === 'left' ? 0 : 1;
  view.pushPhase = SIM.possession.pushPhase;
  view.pushed = s.pushed;
  view.ballX = s.ballX;
  view.ballY = s.ballY;
  view.ballZ = s.ballZ;
  return view;
}

// ------------------------------------------------------------------ Milestone 4 drawing: the slide, the knock-down, the throw-in

/** A slide tackle from a full sprint (into nothing): the longest slide, 10.5 m/s and about 4.6 m, then the ground time and the rise. */
export const TRACE_SLIDE: TraceDef = {
  name: 'slide tackle from a sprint',
  startX: -40,
  startY: 0,
  startHeading: 0,
  segments: [
    stand('stand', 0.4),
    hold('sprint', 2.5, SPEED.sprint),
    { name: 'slide', seconds: SIM.dt, input: () => ({ ...inputForSpeed(SPEED.sprint), slide: true }) },
    stand('after', 2.4),
  ],
};

/** The same from a jog, with the other foot leading (a left-footed player): a shorter slide. */
export const TRACE_SLIDE_JOG: TraceDef = {
  name: 'slide tackle from a jog, left-footed',
  startX: -40,
  startY: 0,
  startHeading: 0,
  strongFoot: 'left',
  segments: [
    stand('stand', 0.4),
    hold('jog', 2.5, SPEED.jog),
    { name: 'slide', seconds: SIM.dt, input: () => ({ ...inputForSpeed(SPEED.jog), slide: true }) },
    stand('after', 2.4),
  ],
};

/**
 * Knocked down: the subject (player 0) stands, an opponent (player 1) sprints at him from 12 m and slides into him; the slide's feet
 * reach him first and he is brought down for the knock-down time (SIM.slide.knockSeconds). The opponent's input is chosen to
 * make contact (checked in the tests that use it).
 */
export const TRACE_KNOCKED: TraceDef = {
  name: 'knocked down by a slide tackle',
  startX: -30,
  startY: 0,
  startHeading: 0,
  segments: [stand('stand', 1.2), stand('knocked', 0.1), stand('after', 2.8)],
  p2: {
    x: -26.8,
    y: 0,
    heading: Math.PI,
    input: (t) => ({ ...inputForSpeed(SPEED.sprint, -1, 0), slide: t >= 0.6 && t < 0.6 + 2 * SIM.dt }),
  },
};

/** A throw-in from the touchline: he holds the ball above and behind his head, charges the throw (the button held), throws, and stands. */
export const TRACE_THROW: TraceDef = {
  name: 'throw-in',
  startX: -10,
  startY: -SIM.pitch.width / 2,
  startHeading: Math.PI / 2,
  throwIn: true,
  segments: [
    stand('hold', 1.2),
    { name: 'charge', seconds: 0.4, input: () => ({ ...NO_INPUT, pass: true }) },
    { name: 'let go', seconds: SIM.dt, input: () => ({ ...NO_INPUT }) },
    stand('after', 2.2),
  ],
};

// ------------------------------------------------------------------ Track P: the ball in the air, and the standing tackle

/**
 * A ball sent along +x at `speed` m/s from `from` metres short of (tx, ty), starting `z0` high, whose middle comes down through `z` over that
 * spot: the upward speed found by playing the ball's own flight (`BallPath`). Returns the launch and the step it gets there.
 */
function ballOnto(tx: number, ty: number, z: number, from: number, speed: number, z0: number): { launch: NonNullable<TraceDef['launch']>; steps: number } {
  for (let up = z0 > 1 ? -3 : 2; up < 12; up += 0.05) {
    const path = new BallPath({ x: tx - from, y: ty, z: z0, vx: speed, vy: 0, vz: up, wx: 0, wy: 0, wz: 0 });
    path.upTo(300);
    for (let i = 1; i < 300; i++) {
      const pz = path.z[i] as number;
      if (pz >= z - 0.03 && pz <= z + 0.03 && pz < (path.z[i - 1] as number)) {
        if (Math.abs((path.x[i] as number) - tx) < 0.4) return { launch: { at: 0, x: tx - from, y: ty, z: z0, vx: speed, vy: 0, vz: up }, steps: i };
        break;
      }
    }
  }
  throw new Error('no flight found');
}

/** One touch in the air by a man standing at (-20, 0) facing the ball (it comes along +x): the ball sent 0.5 s in, the button (if any) pressed `press` steps before it arrives and held `hold` steps, aimed along (ax, ay). */
function airTrace(name: string, z: number, from: number, speed: number, z0: number, button: KickKind | null, press: number, hold: number, ax: number, ay: number, dx = 0): TraceDef {
  const x0 = -20;
  const b = ballOnto(x0 + dx, 0, z, from, speed, z0);
  const at = 30;
  const arrive = at + b.steps;
  const down = arrive - press;
  return {
    name,
    startX: x0,
    startY: 0,
    startHeading: Math.PI,
    launch: { ...b.launch, at },
    segments: [
      stand('stand', down * SIM.dt),
      { name: 'press', seconds: hold * SIM.dt, input: () => ({ ...NO_INPUT, ...(button ? { [button]: true } : {}), x: button ? ax : 0, y: button ? ay : 0 }) },
      { name: 'let go', seconds: SIM.dt, input: () => ({ ...NO_INPUT, x: button ? ax * 0.2 : 0, y: button ? ay * 0.2 : 0 }) },
      stand('after', 2.2),
    ],
  };
}

/** A jumping header back the way the ball came, pressed in good time. */
export const TRACE_HEADER = airTrace('jumping header', 2.15, 18, 14, 0.11, 'shoot', 46, 8, -1, 0);
/** A standing header, pressed late (no time to jump). */
export const TRACE_HEADER_STAND = airTrace('standing header', 1.5, 14, 12, 0.11, 'pass', 14, 5, 0, 1);
/** A dropping ball cushioned on the chest (no button). */
export const TRACE_CHEST = airTrace('chest control', 1.32, 7, 9, 2.4, null, 10, 1, 0, 0, 0.2);
/** A low lob taken on the thigh (no button). */
export const TRACE_THIGH = airTrace('thigh control', 0.8, 4, 8, 0.11, null, 10, 1, 0, 0, 0.2);
/** A volley back the way the ball came, at hip height. */
export const TRACE_VOLLEY = airTrace('volley', 0.6, 14, 11, 0.11, 'shoot', 30, 6, -1, -0.3, -0.5);

/** The standing tackle: an opponent stands with the ball 1.7 m away; a tap of the tackle button, the step and the poke. */
export const TRACE_POKE: TraceDef = {
  name: 'standing tackle',
  startX: -20,
  startY: 0,
  startHeading: 0,
  p2: { x: -18.5, y: 0.3, heading: Math.PI, input: () => ({ ...NO_INPUT }) },
  p2Ball: true,
  segments: [
    stand('stand', 0.6),
    { name: 'tackle', seconds: SIM.dt, input: () => ({ ...NO_INPUT, tackle: true }) },
    stand('after', 1.6),
  ],
};

export const TRACES: Record<string, TraceDef> = {
  header: TRACE_HEADER,
  headerStand: TRACE_HEADER_STAND,
  chest: TRACE_CHEST,
  thigh: TRACE_THIGH,
  volley: TRACE_VOLLEY,
  poke: TRACE_POKE,
  slide: TRACE_SLIDE,
  slideJog: TRACE_SLIDE_JOG,
  knocked: TRACE_KNOCKED,
  throwIn: TRACE_THROW,
  trace1: TRACE_1,
  trace2: TRACE_2,
  trace3: TRACE_3,
  trace4: TRACE_4,
  trace4tight: TRACE_4_TIGHT,
  trace5: TRACE_5,
  trace6smooth: TRACE_6_SMOOTH,
  trace6jumps: TRACE_6_JUMPS,
  stand: TRACE_STAND,
  celebrateRun: TRACE_CELEB_RUN,
  celebrateJump: TRACE_CELEB_JUMP,
  standLook: TRACE_STAND_LOOK,
  pass: TRACE_PASS,
  shot: TRACE_SHOT,
  shotLow: TRACE_SHOT_LOW,
  shotSprint: TRACE_SHOT_SPRINT,
  dribble: TRACE_DRIBBLE,
  dribbleSprint: TRACE_DRIBBLE_SPRINT,
};

/** Run a trace through the real simulation. Player 0 is the only active player. */
const actScratch = makeActionView();
const airScratch = makeAirView();

export function runTrace(def: TraceDef): TraceStep[] {
  const world = new World();
  world.setActive(0, true);
  const p = world.players[0]!;
  p.x = def.startX;
  p.y = def.startY;
  p.heading = def.startHeading;
  if (def.strongFoot) p.strongFoot = def.strongFoot;
  if (def.height) p.height = def.height;
  if (def.p2) {
    world.setActive(1, true);
    const q = world.players[1]!;
    q.x = def.p2.x;
    q.y = def.p2.y;
    q.heading = def.p2.heading;
  }
  if (def.throwIn) {
    world.ball.x = def.startX;
    world.ball.y = def.startY;
    world.ball.owner = 0;
    world.setRestartLock(0, true);
  }
  // a trace without the ball keeps it out of his way (the world starts with it on the centre spot, on the line traces 1 and 6 run along:
  // picked up there, it held him to the speed with the ball)
  if (!def.withBall && !def.throwIn && !(def.p2 && def.p2Ball)) world.placeBall(0, SIM.pitch.width / 2 - 4);
  if (def.withBall) {
    world.ball.x = def.startX + Math.cos(def.startHeading) * SIM.possession.gapWalk;
    world.ball.y = def.startY + Math.sin(def.startHeading) * SIM.possession.gapWalk;
  }
  if (def.p2 && def.p2Ball) {
    world.placeBall(def.p2.x + Math.cos(def.p2.heading) * 0.6, def.p2.y + Math.sin(def.p2.heading) * 0.6);
    world.ball.owner = 1;
  }
  const out: TraceStep[] = [];
  const inputs: (SimInput | null)[] = [null, null];
  let i = 0;
  for (const seg of def.segments) {
    const n = Math.round(seg.seconds / SIM.dt);
    for (let s = 0; s < n; s++) {
      if (def.launch && i === def.launch.at) {
        const L = def.launch;
        world.placeBall(L.x, L.y);
        Object.assign(world.ball, { z: L.z, vx: L.vx, vy: L.vy, vz: L.vz });
      }
      inputs[0] = seg.input(s * SIM.dt, n > 1 ? s / (n - 1) : 1);
      inputs[1] = def.p2 ? def.p2.input(i * SIM.dt) : null;
      world.step(inputs);
      const b = world.ball;
      const k = p.kick;
      let chargeKind: KickKind | '' = '';
      let chargeTime = 0;
      for (const kind of ['pass', 'shoot', 'through', 'long'] as const) {
        if (p.hold[kind] > chargeTime) {
          chargeTime = p.hold[kind];
          chargeKind = kind;
        }
      }
      const r = world.lastKick;
      const released = r.player === 0 && r.step === world.steps - 1 && r.kind !== 'throw';
      out.push({
        i,
        t: i * SIM.dt,
        x: p.x,
        y: p.y,
        heading: p.heading,
        speed: p.speed,
        stamina: p.stamina,
        ballX: b.x,
        ballY: b.y,
        ballZ: b.z,
        ballOwner: b.owner,
        ballSpeed: Math.hypot(b.vx, b.vy),
        kicks: world.lastEvents.kicks,
        segment: seg.name,
        canKick: b.owner === 0 || (b.owner < 0 && Math.hypot(b.x - p.x, b.y - p.y) <= SIM.kick.kickReach && b.z <= 0.8),
        strongFoot: p.strongFoot,
        chargeKind,
        chargeTime,
        kickActive: k.active,
        kickKind: k.kind,
        kickFoot: k.foot,
        kickStyle: k.style,
        kickCurl: k.curlSign,
        heldStyle: p.shotHeld.style,
        heldCurl: p.shotHeld.curl,
        kickHeld: k.held,
        kickStepsLeft: k.stepsLeft,
        kickSteps: k.steps,
        kickDirX: k.dirX,
        kickDirY: k.dirY,
        kickPower: k.power,
        kickHold: k.hold,
        kickSpotX: k.spotX,
        kickSpotY: k.spotY,
        released,
        releaseX: released ? r.x : 0,
        releaseY: released ? r.y : 0,
        releaseZ: released ? r.z : 0,
        gaitPhase: p.gait.phase,
        holdSteps: p.holdSteps,
        touchSteps: p.touchSteps,
        pushed: world.lastPush.player === 0 && world.lastPush.step === world.steps - 1,
        act: { ...fillActionView(world, 0, p, actScratch) },
        air: { ...fillAirView(world, p, airScratch) },
      });
      i++;
    }
  }
  return out;
}
