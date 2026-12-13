import { officialArms } from '../motion/official';
/**
 * The actions the review page can show. Later steps add pass, shot and the rest here.
 * Each action says how long its loop is (in 60 Hz steps) and writes the solver's pose for an exact step.
 *
 * Walk, jog and sprint run the real movement solver (src/motion/locomotion.ts) behind a simple driver: the player
 * starts standing, speeds up at the simulation's own acceleration to the chosen speed and runs straight along x.
 * Frame 0 is taken after a warm-up, once the gait has settled. A frame is always the same pose: asking for an earlier
 * frame replays the solver from the start, so nothing depends on the order frames are asked for.
 *
 * Start, stop, circle, turn 180 and stand (step 3) replay the very traces the tests measure (src/review/traces.ts):
 * the real simulation driven by scripted stick input, its output fed to the solver step by step. Their speed is the
 * trace's own; the speed slider does not change them. Positions are shown relative to where the trace starts.
 * Dribble (step 5) does the same with the ball at his feet: the simulation pushes it once a stride, on a step of his
 * strong foot, and the foot swings through it; the frame of each push says so.
 * Celebrate run, celebrate jump and stand look (step 6) do the same with the celebrations and the pointing: the trace's own
 * control calls `celebrate`, sets the look target and the call-for-the-ball flag.
 * Pass and shot (step 4) do the same with the ball: the solver reads the kick and the ball from the simulation each
 * step, and the ball is drawn where the simulation has it.
 */
import { SIDE_FOOT, Locomotion, makeDribbleView, makeKickView, restPose, stepLength, type Pose, type Skeleton } from '../motion';
import { SIM } from '../sim/config';
import {
  CIRCLE,
  TRACE_2,
  TRACE_3,
  TRACE_4,
  TRACE_5,
  TRACE_CELEB_JUMP,
  TRACE_CELEB_RUN,
  TRACE_STAND_LOOK,
  TRACE_DRIBBLE,
  TRACE_DRIBBLE_SPRINT,
  TRACE_PASS,
  TRACE_SHOT,
  TRACE_SHOT_LOW,
  TRACE_SHOT_SPRINT,
  TRACE_CHIP,
  TRACE_FINESSE,
  TRACE_OUTSIDE,
  TRACE_STAND,
  TRACE_SLIDE,
  TRACE_SLIDE_JOG,
  TRACE_KNOCKED,
  TRACE_THROW,
  TRACE_HEADER,
  TRACE_HEADER_STAND,
  TRACE_CHEST,
  TRACE_THIGH,
  TRACE_VOLLEY,
  TRACE_POKE,
  fillDribbleView,
  fillKickView,
  runTrace,
  type TraceDef,
  type TraceStep,
} from './traces';
import { KEEPER_ACTIONS } from './keeper-scenes';

export interface ActionDef {
  label: string;
  /** Speed (m/s) the page switches to when this action is picked. */
  defaultSpeed?: number;
  /** Length of one loop, in 60 Hz steps, at this speed (m/s). */
  loopFrames(speed: number): number;
  /** Write the pose at exactly this step. Must give the same pose for the same (frame, speed), every time. */
  pose(skel: Skeleton, frame: number, speed: number, out: Pose): void;
  /** Which feet are planted after the last `pose` call ([left, right], 1 = planted), if the action knows. */
  contact?(): ArrayLike<number> | null;
  /**
   * `count` frames spread evenly over one stride (left landing to the next left landing) of a settled gait,
   * starting at a left landing. Only for actions with a gait.
   */
  strideFrames?(skel: Skeleton, speed: number, count: number): number[];
  /** Where the point he looks at is after the last `pose` call (relative, like the pose), if the action has one. */
  look?(): { x: number; y: number } | null;
  /** Where the ball is after the last `pose` call (relative, like the pose; z is the height of its centre), if shown. */
  ball?(): { x: number; y: number; z: number } | null;
  /** A word for the sheet about the last `pose` call's step (for a kick: 'let go' and 'contact'), or ''. */
  note?(): string;
  /** Frames that show the whole of the action, for a sheet. */
  sheetFrames?(count: number): number[];
}

/** One solver per action, replayed from the start whenever an earlier frame or another speed is asked for. */
type Situation = 'quick' | 'longStride' | 'receive' | 'loss' | 'tired' | 'away' | 'tiredStop' | 'idle';
class GaitDriver {
  constructor(private situation?: Situation) {}
  private loco: Locomotion | null = null;
  private skel: Skeleton | null = null;
  private speed = -1;
  /** Steps taken since the start. */
  private done = 0;
  private x = 0;
  private v = 0;

  /** Steps before frame 0: the time to reach the speed, then 2.5 s to settle. */
  warmup(speed: number): number {
    return Math.ceil((speed / SIM.player.accel + 2.5) / SIM.dt);
  }

  private restart(skel: Skeleton, speed: number): void {
    if (!this.loco || this.skel !== skel) this.loco = new Locomotion(skel);
    this.skel = skel;
    this.speed = speed;
    this.done = 0;
    this.x = 0;
    this.v = 0;
    this.loco.reset(0, 0, 0);
    // Round 7: real players' styles from the team files: a small quick dribbler (Relu, Deep Learning Rovers) and a tall, strong,
    // slow centre-back (Kubbini, Italy); the other situations an ordinary player
    const cue = this.situation;
    if (cue === 'quick') this.loco.runStyle(99, 27, 85, 1, 1.69, 0.92);
    else if (cue === 'longStride') this.loco.runStyle(45, 99, 29, 2, 1.9, 1.07);
    else if (cue) this.loco.runStyle(75, 70, 70, 3);
  }

  /** Advance to frame `frame` (after the warm-up) and return the solver. */
  at(skel: Skeleton, frame: number, speed: number): Locomotion {
    const target = this.warmup(speed) + Math.max(0, Math.floor(frame));
    if (!this.loco || this.skel !== skel || this.speed !== speed || target < this.done) this.restart(skel, speed);
    const loco = this.loco!;
    while (this.done < target) {
      // the simulation's own rule: speed rises at `accel` to the target, position moves by speed x dt
      // ('tiredStop': a run, then he stops half a second into the sheet and stands; 'idle': he stands off the ball from the start)
      const stopAt = this.situation === 'tiredStop' ? this.warmup(speed) + 30 : this.situation === 'idle' ? 0 : Infinity;
      if (this.done >= stopAt) this.v = Math.max(0, this.v - SIM.player.decel * SIM.dt);
      else this.v = Math.min(speed, this.v + SIM.player.accel * SIM.dt);
      this.x += this.v * SIM.dt;
      if (this.situation) {
        const frameNow = this.done - this.warmup(speed);
        const distance = this.situation === 'receive' ? Math.max(0.5, 10 - frameNow / 5) : 32;
        loco.setLookTarget(this.x + distance, 0);
        const cue = this.situation;
        loco.situation(cue === 'quick' ? 99 : cue === 'longStride' ? 50 : 75, cue === 'tired' || cue === 'tiredStop' ? 0.05 : 1,
          cue === 'receive' ? distance / 12 : -1, cue === 'loss' && frameNow === 5, Math.max(0, frameNow), 0, cue === 'away' || cue === 'idle');
      }
      loco.step(this.x, 0, 0, this.v);
      this.done++;
    }
    return loco;
  }

  contact(): ArrayLike<number> | null {
    return this.loco ? this.loco.contact : null;
  }
}

function copyPose(src: Pose, out: Pose): void {
  out.rootPos.set(src.rootPos);
  out.rootRot.set(src.rootRot);
  out.local.set(src.local);
}

function gaitAction(label: string, defaultSpeed: number, situation?: Situation): ActionDef {
  const driver = new GaitDriver(situation);
  return {
    label,
    defaultSpeed,
    loopFrames: () => 360,
    pose: (skel, frame, speed, out) => {
      copyPose(driver.at(skel, frame, speed).pose, out);
    },
    contact: () => driver.contact(),
    strideFrames: (skel, speed, count) => {
      if (speed <= 0) return Array.from({ length: count }, (_, i) => i);
      // find two left landings in a row, then spread the frames between them
      const lands: number[] = [];
      let prev = driver.at(skel, 0, speed).contact[0]!;
      for (let f = 1; f < 600 && lands.length < 2; f++) {
        const now = driver.at(skel, f, speed).contact[0]!;
        if (now === 1 && prev === 0) lands.push(f);
        prev = now;
      }
      const a = lands[0] ?? 0;
      const b = lands[1] ?? a + 60;
      return Array.from({ length: count }, (_, i) => a + Math.round((i * (b - a)) / count));
    },
  };
}

/** Replays one trace through the solver, from its first step, up to the frame asked for. */
class TraceDriver {
  private steps: TraceStep[] | null = null;
  private loco: Locomotion | null = null;
  private skel: Skeleton | null = null;
  private done = 0;
  private readonly view = makeKickView();
  private readonly dview = makeDribbleView();
  private readonly hands = new Float64Array(3);
  constructor(
    readonly def: TraceDef,
    /** Trace step shown as frame 0. */
    readonly first: number,
  ) {}

  length(): number {
    if (!this.steps) this.steps = runTrace(this.def);
    return this.steps.length;
  }

  at(skel: Skeleton, frame: number): Locomotion {
    const steps = this.steps ?? (this.steps = runTrace(this.def));
    const target = Math.min(steps.length, this.first + Math.max(0, Math.floor(frame)) + 1);
    if (!this.loco || this.skel !== skel || target < this.done) {
      if (!this.loco || this.skel !== skel) this.loco = new Locomotion(skel);
      this.skel = skel;
      this.done = 0;
      this.loco.reset(this.def.startX, this.def.startY, this.def.startHeading);
      // (Round 7: as every outfield player in a match, he runs in a style of his own: an ordinary man's)
      this.loco.runStyle(75, 70, 70, 3);
    }
    const loco = this.loco;
    while (this.done < target) {
      const s = steps[this.done]!;
      if (this.def.look) {
        const p = this.def.look(s.t);
        loco.setLookTarget(p.x, p.y);
      }
      this.def.control?.(s.t, loco);
      loco.setAction(s.act);
      loco.setAir(s.air);
      fillKickView(s, this.view);
      loco.setKick(this.view);
      loco.setDribble(fillDribbleView(s, this.dview));
      if (s.act.throwState !== 0) {
        // (as the game page's feed does: his arms throw it, his legs stay as they are)
        this.view.canKick = false;
        this.view.pending = false;
        this.view.charge = 0;
        this.view.chargeTime = 0;
        this.dview.lock = false;
        this.dview.touch = false;
      }
      loco.step(s.x, s.y, s.heading, s.speed);
      this.done++;
    }
    return loco;
  }

  look(): { x: number; y: number } | null {
    if (!this.def.look || !this.steps || this.done === 0) return null;
    const p = this.def.look(this.steps[this.done - 1]!.t);
    return { x: p.x - this.def.startX, y: p.y - this.def.startY };
  }

  contact(): ArrayLike<number> | null {
    return this.loco ? this.loco.contact : null;
  }

  note(): string {
    if (!this.steps || this.done === 0) return '';
    const s = this.steps[this.done - 1]!;
    return s.released ? 'contact' : s.segment === 'let go' ? 'let go' : s.pushed ? 'push' : '';
  }

  ball(): { x: number; y: number; z: number } | null {
    if (this.def.throwIn && this.steps && this.done > 0 && this.loco) {
      // in his hands from the moment he holds it until it leaves them (the game page draws it the same way)
      const a = this.steps[this.done - 1]!.act;
      if (a.throwState !== 0) {
        this.loco.handsMid(this.hands);
        return { x: this.hands[0]! - this.def.startX, y: this.hands[1]! - this.def.startY, z: this.hands[2]! };
      }
    }
    if (!(this.def.withBall || this.def.throwIn || this.def.launch || this.def.p2Ball) || !this.steps || this.done === 0) return null;
    const s = this.steps[this.done - 1]!;
    // a touch in the air: the ball is drawn where it was met on that step
    if (s.air.touched) return { x: s.air.ballX - this.def.startX, y: s.air.ballY - this.def.startY, z: s.air.ballZ };
    // on the step it is kicked, the ball is drawn at the spot it leaves from (where the foot meets it); the simulation
    // has already moved it on by one step of flight by the end of that step
    if (s.released) return { x: s.releaseX - this.def.startX, y: s.releaseY - this.def.startY, z: s.releaseZ };
    return { x: s.ballX - this.def.startX, y: s.ballY - this.def.startY, z: s.ballZ };
  }
}

/** The first step of a trace's segment, plus an offset in seconds. */
function stepOf(def: TraceDef, segment: string, offsetSeconds = 0): number {
  let i = 0;
  for (const seg of def.segments) {
    if (seg.name === segment) return Math.max(0, i + Math.round(offsetSeconds / SIM.dt));
    i += Math.round(seg.seconds / SIM.dt);
  }
  throw new Error(`no segment ${segment} in ${def.name}`);
}

/**
 * An action that shows part of a trace: from `from` (a segment and an offset in seconds) for `loopSeconds`.
 * `sheet` is the stretch (in seconds from frame 0) the sheet frames are spread over.
 */
function traceAction(label: string, def: TraceDef, from: [string, number], loopSeconds: number, sheet: [number, number], speed: number): ActionDef {
  const driver = new TraceDriver(def, stepOf(def, from[0], from[1]));
  const loop = Math.round(loopSeconds / SIM.dt);
  return {
    label,
    defaultSpeed: speed,
    loopFrames: () => Math.min(loop, driver.length() - driver.first - 1),
    pose: (skel, frame, _speed, out) => {
      copyPose(driver.at(skel, frame).pose, out);
      out.rootPos[0] = out.rootPos[0]! - def.startX;
      out.rootPos[1] = out.rootPos[1]! - def.startY;
    },
    contact: () => driver.contact(),
    look: () => driver.look(),
    ball: () => driver.ball(),
    note: () => driver.note(),
    sheetFrames: (count) => {
      const a = Math.round(sheet[0] / SIM.dt);
      const b = Math.round(sheet[1] / SIM.dt);
      return Array.from({ length: count }, (_, i) => a + Math.round((i * (b - a)) / Math.max(1, count - 1)));
    },
  };
}

/**
 * The dribble at full sprint (step 7a): the sheet runs over one stride with the push in it, the push frame exactly the
 * fourth of the twelve (a quarter of a stride in), marked 'push' with the ball drawn.
 */
function dribbleSprintAction(): ActionDef {
  const from = 0.5;
  const base = traceAction('Dribble at full sprint (the ball is pushed once a stride)', TRACE_DRIBBLE_SPRINT, ['dribble', from], 3, [0, 1], SIM.player.sprintSpeed);
  const first = stepOf(TRACE_DRIBBLE_SPRINT, 'dribble', from);
  const steps = runTrace(TRACE_DRIBBLE_SPRINT);
  // the first push that is at least half a second into the dribble
  const push = steps.findIndex((s, i) => s.pushed && i >= first + 10);
  const stride = (2 * stepLength(SIM.player.sprintSpeed)) / SIM.player.sprintSpeed / SIM.dt;
  return {
    ...base,
    sheetFrames: (count) => Array.from({ length: count }, (_, i) => push - first + Math.round(((i - 3) * stride) / count)),
  };
}

export function flagWeight(frame: number): number {
  return Math.sin(Math.PI * 0.5 * Math.min(1, Math.max(0, Math.min(frame - 6, 61 - frame) / 22))) ** 2;
}

function officialAction(flag: boolean): ActionDef {
  const run = gaitAction(flag ? 'Assistant' : 'Referee', flag ? 0 : 4);
  return { ...run, loopFrames: () => 66, pose(s, f, v, out) {
    run.pose(s, f, v, out);
    officialArms(out.local, flag ? flagWeight(f) : 0);
  }};
}

export const ACTIONS: Record<string, ActionDef> = {
  rest: {
    label: 'Rest pose',
    loopFrames: () => 60,
    pose: (skel, _frame, _speed, out) => {
      restPose(skel, out);
    },
  },
  official: officialAction(false),
  flag: officialAction(true),
  quick: gaitAction('Running style: small, quick dribbler (pace 99, strength 27, 1.69 m)', 6, 'quick'),
  longStride: gaitAction('Running style: tall, strong, slow (pace 45, strength 99, 1.90 m)', 6, 'longStride'),
  receive: gaitAction('Incoming pass', 1, 'receive'),
  loss: gaitAction('Possession lost', 2, 'loss'),
  tired: gaitAction('Low stamina', 4, 'tired'),
  away: gaitAction('Off ball', 0, 'away'),
  tiredStop: gaitAction('Tired: a run, then he stops and stands', 4, 'tiredStop'),
  idle: gaitAction('Standing off the ball, far from play', 0, 'idle'),
  walk: gaitAction('Walk', 1.4),
  jog: gaitAction('Jog', SIM.player.jogSpeed),
  sprint: gaitAction('Sprint', SIM.player.sprintSpeed),
  // step 3: frame 0 is a little before the change, so each loop shows the whole of it
  start: traceAction('Start (standing to full sprint)', TRACE_2, ['sprint', -0.3], 3.5, [0.2, 2.0], SIM.player.sprintSpeed),
  stop: traceAction('Stop from full sprint', TRACE_3, ['stop', -0.3], 2.8, [0.2, 2.1], SIM.player.sprintSpeed),
  circle: traceAction(`Jog circle (${CIRCLE.radius} m, left)`, TRACE_4, ['circle left', 2], (2 * Math.PI * CIRCLE.radius) / SIM.player.jogSpeed, [0, 1.1], SIM.player.jogSpeed),
  turn180: traceAction('Turn 180 at full sprint', TRACE_5, ['reverse', -0.2], 3, [0.1, 1.6], SIM.player.sprintSpeed),
  stand: traceAction('Stand (head follows the ball)', TRACE_STAND, ['stand', 0], 12, [1, 9], 0),
  // step 6: the arms-wide run (frame 0 is half a second before the arms go out), the jump (frame 0 is a little into the
  // stop; the crouch begins about 0.2 s later and the settle is over about 1.9 s after frame 0) and the stand with the
  // head following the ball, then the point
  celebrateRun: traceAction('Celebration: arms wide, running in a curve', TRACE_CELEB_RUN, ['celebrate', -0.5], 6, [0.2, 4.4], 6),
  celebrateJump: traceAction('Celebration: stop, jump and fist pump', TRACE_CELEB_JUMP, ['stop', 1.1], 3, [0.05, 1.95], 0),
  standLook: traceAction('Stand: the head follows the ball, then he points', TRACE_STAND_LOOK, ['stand', 1], 10, [0, 8.4], 0),
  // step 4: frame 0 is half a second before the button is let go; the sheet runs from the last stride before the
  // release (the gait's own backswing) through contact (6 steps after release for a pass, 8 for a shot) to the landing
  // step 5: frame 0 is half a second into a steady jog dribble; the sheet runs over one stride, a push in it
  dribble: traceAction('Dribble at a jog (the ball is pushed once a stride)', TRACE_DRIBBLE, ['dribble', 0.5], 3, [0.43, 1.1], SIM.player.jogSpeed),
  dribbleSprint: dribbleSprintAction(),
  pass: traceAction('Pass from a jog (side-foot)', TRACE_PASS, ['let go', -0.5], 2.5, [0.3, 1.05], SIM.player.jogSpeed),
  chip: traceAction('Chip from a jog: a stab under the ball, leaning back', TRACE_CHIP, ['let go', -0.5], 2.5, [20 / 60, 65 / 60], SIM.player.jogSpeed),
  finesse: traceAction('Finesse from a jog: the inside of the foot, the body open, wrapped round the ball', TRACE_FINESSE, ['let go', -0.5], 2.5, [20 / 60, 65 / 60], SIM.player.jogSpeed),
  outside: traceAction('Finesse with the outside of the foot (curling right)', TRACE_OUTSIDE, ['let go', -0.5], 2.5, [20 / 60, 65 / 60], SIM.player.jogSpeed),
  shot: traceAction('Shot from a jog (instep), full power', TRACE_SHOT, ['let go', -0.5], 2.5, [20 / 60, 65 / 60], SIM.player.jogSpeed),
  shotLow: traceAction('Shot from a jog (instep), low power', TRACE_SHOT_LOW, ['let go', -0.5], 2.5, [20 / 60, 65 / 60], SIM.player.jogSpeed),
  shotSprint: traceAction('Shot from a sprint (instep), full power', TRACE_SHOT_SPRINT, ['let go', -0.5], 2.5, [20 / 60, 65 / 60], SIM.player.sprintSpeed),
  // Milestone 4 drawing: frame 0 is a little before the slide, the sheet runs from the run in to the stand-up
  slide: traceAction('Slide tackle from a sprint (strong foot leads)', TRACE_SLIDE, ['slide', -0.3], 2.6, [0.1, 1.9], SIM.player.sprintSpeed),
  slideJog: traceAction('Slide tackle from a jog, left-footed', TRACE_SLIDE_JOG, ['slide', -0.3], 2.4, [0.1, 1.7], SIM.player.jogSpeed),
  // the opponent slides into the subject at about 0.78 s; frame 0 is a little before it
  knockedDown: traceAction('Knocked down by a slide tackle', TRACE_KNOCKED, ['stand', 0.55], 2.6, [0.0, 1.3], 0),
  throwIn: traceAction('Throw-in: held behind the head, charged, thrown', TRACE_THROW, ['hold', 0.4], 3.2, [0.0, 2.4], 0),
  // the goalkeeper: every save he makes, from the keeper's scenes (src/review/keeper-scenes.ts)
  ...KEEPER_ACTIONS,
  // Track P: the ball in the air (the ball comes along +x at him) and the standing tackle; frame 0 is a moment before the body is taken
  header: traceAction('Jumping header: crouch, jump, the neck through the ball, landing', TRACE_HEADER, ['press', -0.1], 2.6, [0.0, 1.5], 0),
  headerStand: traceAction('Standing header, pressed late', TRACE_HEADER_STAND, ['press', -0.15], 2.2, [0.0, 0.9], 0),
  chest: traceAction('Chest control: lean back, cushion, the ball drops in front', TRACE_CHEST, ['press', -0.25], 2.2, [0.0, 1.0], 0),
  thigh: traceAction('Thigh control: the knee up under the ball', TRACE_THIGH, ['press', -0.25], 2.2, [0.0, 0.9], 0),
  volley: traceAction('Volley at hip height: the body over the ball, the foot through it', TRACE_VOLLEY, ['press', -0.05], 2.4, [0.0, 1.1], 0),
  poke: traceAction('Standing tackle: a step and a side-foot poke with the foot nearest the ball', TRACE_POKE, ['tackle', -0.1], 2, [0.0, 0.8], 0),
  // step 7: the body at rest. The page orbits the camera round it (one degree a frame) for the turnaround, and stands
  // six different looks side by side for the lineup (frame 0 front, 1 back, 2 to 7 a portrait of each).
  turnaround: {
    label: 'Turnaround: the body at rest, camera orbiting',
    loopFrames: () => 360,
    pose: (skel, _frame, _speed, out) => {
      restPose(skel, out);
    },
  },
  lineup: {
    label: 'Lineup: six looks at rest',
    loopFrames: () => 1,
    pose: (skel, _frame, _speed, out) => {
      restPose(skel, out);
    },
  },
};

export const ACTION_NAMES: string[] = Object.keys(ACTIONS);
