/**
 * Plays one whole computer-against-computer match and measures it (Milestone 3, step 5). Used by `tools/balance.mjs`
 * (200 matches, run as `npm run balance`) and by `tests/match-fast.test.ts` (5 short matches in `verify`). It only reads the
 * match and the world (who kicked, who owns the ball), so the counts are what a viewer would see. No browser.
 */
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { headedIn } from '../src/sim/ai/keeper';
import { SIM } from '../src/sim/config';
import { Match, type MatchOptions } from '../src/sim/match';

/** Re-exported so `tools/balance.mjs --tune` can override a tuning value in the same bundle the matches run in. */
export { AI, DEFENCE, STYLE } from '../src/sim/ai/tuning';

const SPS = Math.round(1 / SIM.dt);

/** The researched team-shape ranges (research section 10.6) and the tolerance step 2 used (m). */
export const SHAPE_RANGE = {
  in: { length: [37, 39], width: [44, 52] },
  out: { length: [35, 39], width: [39, 43] },
} as const;
export const SHAPE_TOLERANCE = 5;

const within = (v: number, r: readonly number[], tol: number) => v >= (r[0] as number) - tol && v <= (r[1] as number) + tol;

export interface PhaseShape {
  samples: number;
  lengthOk: number;
  widthOk: number;
  bothOk: number;
}

export interface BalanceReport {
  seed: number;
  /** Non-empty when the match threw: the message and where. The rest is then partial. */
  crash: string;
  steps: number;
  finished: boolean;
  score: [number, number];
  goals: number;
  shots: number;
  onTarget: number;
  /** Kicks that were passes to a teammate (clearances left out), how many arrived, and how many of them were lofted. */
  passes: number;
  passesDone: number;
  lofted: number;
  loftedDone: number;
  clearances: number;
  /** Seconds of live play each team had the ball (the team of the last player to own it), added up: the base for passes per minute of possession. */
  possessionSeconds: number;
  /** The number of possession spells and their total length (s). */
  spells: number;
  spellSeconds: number;
  /** Real seconds in which the ball was dead: out of play, or in the net waiting for the kick-off. */
  deadSeconds: number;
  /** The longest time (s) the ball stayed within 3 m of one place in live play with no restart (a stuck state if over 10 s). */
  longestStuck: number;
  /** The longest time (s) the ball lay loose at rest in live play. */
  longestLoose: number;
  /** Fouls the referee called (Milestone 4, step 1), the cards shown (a second yellow counts as a red), the slides started, and the fair challenges. */
  fouls: number;
  /** Offsides called (Milestone 4, step 4; refEvents of kind 'offside', not counted as fouls) and offside judgements made (a teammate played the ball with a man in an offside position). */
  offsides: number;
  offsideChecks: number;
  /** Yellow cards shown (a first caution), second yellows (shown as a red), straight reds, and what advantage came of the fouls. */
  yellows: number;
  secondYellows: number;
  reds: number;
  advPlayed: number;
  advKept: number;
  advCalledBack: number;
  /** Men sent off (a straight red or a second yellow), and the changes made (Milestone 4, steps 5 and 6). */
  sentOff: number;
  subs: number;
  /** Added time of each half in whole match minutes as shown ("+N"), and the match seconds the stoppages cost (the Law 7 tally the minutes come from); 0 when added time is off. */
  addedMinutes: [number, number];
  addedSeconds: [number, number];
  slides: number;
  clean: number;
  /** Restarts set up (Milestone 4, step 2) by kind, and how they ended: taken, late (the countdown ran out), abandoned (play went on from the spot); and how many came from a keeper's 8-second hold or a disallowed goal. */
  throwIns: number;
  goalKicks: number;
  corners: number;
  droppedBalls: number;
  /** Free kicks and penalties (Milestone 4, step 3), the free kicks with a wall and the quick ones, and the penalties that scored (the ball in the net within 5 s of the kick). */
  freeKicks: number;
  penalties: number;
  freeKickWalls: number;
  freeKickQuick: number;
  penaltyGoals: number;
  lateRestarts: number;
  abandoned: number;
  keeperHoldCorners: number;
  noDirectGoals: number;
  /** Restarts not legal when the taker was let go, and the seconds from the set-up to the ball played, added up over the restarts that were taken (and how many). */
  illegalAtGo: number;
  setupSeconds: number;
  setupsTaken: number;
  shapeIn: PhaseShape;
  shapeOut: PhaseShape;
  /** What the carriers chose, both teams added up. */
  chosen: Record<string, number>;
  /** The ball in the air (Track P): crosses chosen (corners' deliveries included), headers and volleys (and of them shots and goals), chest and thigh controls, duels in the air and the fouls in them. */
  crosses: number;
  headers: number;
  headerShots: number;
  headedGoals: number;
  volleys: number;
  volleyShots: number;
  volleyGoals: number;
  chests: number;
  thighs: number;
  airDuels: number;
  airFouls: number;
}

const blankShape = (): PhaseShape => ({ samples: 0, lengthOk: 0, widthOk: 0, bothOk: 0 });

/** Whether the shot that has just left a foot is on its way between the posts and under the bar (the ball's own flight, spin included). */
function shotOnTarget(m: Match, team: number): boolean {
  return headedIn(m.world.ball, (SIM.pitch.length / 2) * (m.attackDir[team] as number));
}

/** Plays one match to full time with the full game (the default) and measures it. A crash is caught and reported, not thrown. */
export function playBalanced(seed: number, opts: Partial<MatchOptions> = {}): BalanceReport {
  const r: BalanceReport = {
    seed,
    crash: '',
    steps: 0,
    finished: false,
    score: [0, 0],
    goals: 0,
    shots: 0,
    onTarget: 0,
    passes: 0,
    passesDone: 0,
    lofted: 0,
    loftedDone: 0,
    clearances: 0,
    possessionSeconds: 0,
    spells: 0,
    spellSeconds: 0,
    deadSeconds: 0,
    longestStuck: 0,
    longestLoose: 0,
    fouls: 0,
    offsides: 0,
    offsideChecks: 0,
    yellows: 0,
    secondYellows: 0,
    reds: 0,
    advPlayed: 0,
    advKept: 0,
    advCalledBack: 0,
    sentOff: 0,
    subs: 0,
    addedMinutes: [0, 0],
    addedSeconds: [0, 0],
    slides: 0,
    clean: 0,
    throwIns: 0,
    goalKicks: 0,
    corners: 0,
    droppedBalls: 0,
    freeKicks: 0,
    penalties: 0,
    freeKickWalls: 0,
    freeKickQuick: 0,
    penaltyGoals: 0,
    lateRestarts: 0,
    abandoned: 0,
    keeperHoldCorners: 0,
    noDirectGoals: 0,
    illegalAtGo: 0,
    setupSeconds: 0,
    setupsTaken: 0,
    shapeIn: blankShape(),
    shapeOut: blankShape(),
    chosen: {},
    crosses: 0,
    headers: 0,
    headerShots: 0,
    headedGoals: 0,
    volleys: 0,
    volleyShots: 0,
    volleyGoals: 0,
    chests: 0,
    thighs: 0,
    airDuels: 0,
    airFouls: 0,
  };
  let m: Match | null = null;
  try {
    m = new Match(HOME_TEST, AWAY_TEST, { seed, ...opts });
    const w = m.world;
    const brains = m.brains;
    let lastKickStep = -1;
    let pending: { team: number; from: number; long: boolean } | null = null;
    // the last shot: what sent it (a foot, a volley, a header) and when, so a goal can be put down to it
    let lastShot = { part: 'foot', step: -1 };
    const clearFlag = [-1, -1]; // step at which a team chose a clearance, until its next kick
    const prevClear = [0, 0];
    let possTeam: number = m.kickoffTeam;
    let spellStart = 0;
    let anchorX = 0;
    let anchorY = 0;
    let anchorStep = 0;
    let looseRun = 0;

    const endSpell = (step: number) => {
      if (step > spellStart) {
        r.spells++;
        r.spellSeconds += (step - spellStart) / SPS;
      }
      spellStart = step;
    };

    const sliding = new Array<boolean>(22).fill(false);
    while (!m.finished) {
      m.step();
      const step = m.steps;
      if (m.inAddedTime) r.addedMinutes[m.half - 1] = m.addedMinutes;
      w.players.forEach((p, i) => {
        if (p.slide.active && !sliding[i]) r.slides++;
        sliding[i] = p.slide.active;
      });
      const ev = m.lastEvents;

      // clearances: a team choosing one marks its next kick
      if (brains) {
        for (let t = 0; t < 2; t++) {
          const c = brains.teams[t]!.chosen.clear ?? 0;
          if (c > prevClear[t]!) clearFlag[t] = step;
          prevClear[t] = c;
        }
      }

      // a kick released on this step
      const k = w.lastKick;
      if (k.step !== lastKickStep && k.step === w.steps - 1) {
        lastKickStep = k.step;
        const team = k.player < 11 ? 0 : 1;
        if (k.part === 'header') r.headers++;
        if (k.part === 'volley') r.volleys++;
        // a pass met in the air by a teammate (a header or a volley on) has arrived: it reached him
        if (pending && k.part !== 'foot' && team === pending.team && k.player !== pending.from) {
          r.passesDone++;
          if (pending.long) r.loftedDone++;
        }
        if (pending) pending = null; // the earlier pass never reached anybody before this kick
        if (k.kind === 'shoot') {
          lastShot = { part: k.part, step };
          if (k.part === 'header') r.headerShots++;
          if (k.part === 'volley') r.volleyShots++;
          r.shots++;
          if (shotOnTarget(m, team)) r.onTarget++;
        } else if (clearFlag[team]! >= 0 && step - clearFlag[team]! < 6 * SPS) {
          clearFlag[team] = -1;
          r.clearances++;
        } else if (k.part !== 'foot' && k.kind === 'long') {
          // (Track P) a header or a volley sent long is a clearance: the computer heads it long only to get it away (src/sim/ai/air.ts)
          r.clearances++;
        } else {
          r.passes++;
          if (k.kind === 'long') r.lofted++;
          pending = { team, from: k.player, long: k.kind === 'long' };
        }
      }

      // a pass arrives when a teammate owns the ball
      const owner = w.ball.owner;
      if (owner >= 0) {
        const ot = owner < 11 ? 0 : 1;
        if (pending && owner !== pending.from) {
          if (ot === pending.team) {
            r.passesDone++;
            if (pending.long) r.loftedDone++;
          }
          pending = null;
        } else if (pending && owner === pending.from && w.steps - lastKickStep > 20) pending = null;
        if (ot !== possTeam) {
          endSpell(step);
          possTeam = ot;
        }
      }
      if (ev.goal >= 0) {
        r.goals++;
        if (lastShot.step >= 0 && step - lastShot.step < 4 * SPS) {
          if (lastShot.part === 'header') r.headedGoals++;
          if (lastShot.part === 'volley') r.volleyGoals++;
        }
        lastShot = { part: 'foot', step: -1 };
        endSpell(step);
        const lastSp = m.setPieceLog[m.setPieceLog.length - 1];
        if (lastSp && lastSp.kind === 'penalty' && lastSp.takenStep >= 0 && step - lastSp.takenStep < 5 * SPS) r.penaltyGoals++;
      }
      if (ev.restart) endSpell(step);

      // dead-ball time and possession time
      const live = m.state === 'play' && w.ball.outTimer <= 0;
      if (!live) r.deadSeconds += SIM.dt;
      else r.possessionSeconds += SIM.dt;

      // a stuck state: the ball stays within 3 m of one place in live play, with no restart or goal
      if (!live || ev.restart || ev.goal >= 0 || Math.hypot(w.ball.x - anchorX, w.ball.y - anchorY) > 3) {
        anchorX = w.ball.x;
        anchorY = w.ball.y;
        anchorStep = step;
      } else r.longestStuck = Math.max(r.longestStuck, (step - anchorStep) / SPS);
      const speed = Math.hypot(w.ball.vx, w.ball.vy);
      if (live && owner < 0 && speed < 0.5) {
        looseRun++;
        r.longestLoose = Math.max(r.longestLoose, looseRun / SPS);
      } else looseRun = 0;

      // one team-shape sample a second, as in step 2: the ten outfield players of each team. At a restart (Milestone 4, step 2) the team
      // taking it is the one "in possession" (its taker has the ball, or is about to), the other is out of it
      if (step % SPS === 0 && ((m.state === 'play' && owner >= 0) || (m.state === 'setPiece' && m.setPiece))) {
        const holder = m.state === 'setPiece' ? (m.setPiece as { team: number }).team : w.players[owner]!.team;
        for (let team = 0; team < 2; team++) {
          let umin = Infinity;
          let umax = -Infinity;
          let vmin = Infinity;
          let vmax = -Infinity;
          for (let s = 1; s < 11; s++) {
            const p = w.players[team * 11 + s]!;
            if (!p.active) continue; // a man sent off is not part of the shape
            const u = p.x * (m.attackDir[team] as number);
            umin = Math.min(umin, u);
            umax = Math.max(umax, u);
            vmin = Math.min(vmin, p.y);
            vmax = Math.max(vmax, p.y);
          }
          const phase = holder === team ? 'in' : 'out';
          const bucket = phase === 'in' ? r.shapeIn : r.shapeOut;
          const rg = SHAPE_RANGE[phase];
          const lo = within(umax - umin, rg.length, SHAPE_TOLERANCE);
          const wo = within(vmax - vmin, rg.width, SHAPE_TOLERANCE);
          bucket.samples++;
          if (lo) bucket.lengthOk++;
          if (wo) bucket.widthOk++;
          if (lo && wo) bucket.bothOk++;
        }
      }
    }
    endSpell(m.steps);
    r.fouls = m.foulCount;
    r.offsides = m.offsideCount;
    r.offsideChecks = m.offsideWatch.judgements;
    r.clean = m.cleanChallenges;
    r.sentOff = m.squads.dismissals.length;
    r.subs = m.squads.book.made.length;
    r.addedSeconds = [m.squads.added.lost[0], m.squads.added.lost[1]];
    for (const e of m.refEvents) {
      if (e.card === 'yellow') r.yellows++;
      else if (e.card === 'red') {
        if (e.secondYellow) r.secondYellows++;
        else r.reds++;
      }
      if (e.advantage !== 'none') r.advPlayed++;
      if (e.advantage === 'kept') r.advKept++;
      if (e.advantage === 'calledBack') r.advCalledBack++;
    }
    for (const sp of m.setPieceLog) {
      if (sp.kind === 'throwIn') r.throwIns++;
      else if (sp.kind === 'goalKick') r.goalKicks++;
      else if (sp.kind === 'corner') r.corners++;
      else if (sp.kind === 'freeKick') {
        r.freeKicks++;
        if (sp.wall.length > 0) r.freeKickWalls++;
        if (sp.quick) r.freeKickQuick++;
      } else if (sp.kind === 'penalty') r.penalties++;
      else r.droppedBalls++;
      if (sp.outcome === 'late') r.lateRestarts++;
      if (sp.outcome === 'abandoned') r.abandoned++;
      if (sp.cause === 'keeperHold') r.keeperHoldCorners++;
      if (sp.cause === 'noDirectGoal') r.noDirectGoals++;
      if (sp.goStep >= 0 && !sp.legalAtGo) r.illegalAtGo++;
      if (sp.outcome === 'taken') {
        r.setupSeconds += (sp.takenStep - sp.startStep) / SPS;
        r.setupsTaken++;
      }
    }
    if (brains) for (const t of brains.teams) for (const [key, n] of Object.entries(t.chosen)) r.chosen[key] = (r.chosen[key] ?? 0) + n;
    r.crosses = r.chosen.cross ?? 0;
    r.chests = w.airTouches.chest;
    r.thighs = w.airTouches.thigh;
    r.airDuels = w.airDuels;
    r.airFouls = w.airFouls;
  } catch (e) {
    r.crash = e instanceof Error ? `${e.message} @ ${(e.stack ?? '').split('\n')[1]?.trim() ?? ''}` : String(e);
  }
  if (m) {
    r.steps = m.steps;
    r.finished = m.finished;
    r.score = [m.score[0], m.score[1]];
  }
  return r;
}
