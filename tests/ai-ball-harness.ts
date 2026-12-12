/**
 * Plays whole computer-against-computer matches with the step-3 ball play and counts what happened: goals, shots, shots on
 * target, passes and how many arrived, tackles. The counts read only the world (who kicked, who owns the ball), so they are
 * what a viewer would see. Used by the step-3 smoke run and, later, the balance run.
 */
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import type { Difficulty } from '../src/sim/ai';
import { flight } from '../src/sim/ai/kickmath';
import { SIM } from '../src/sim/config';
import { Match, type MatchOptions } from '../src/sim/match';

export interface TeamStats {
  goals: number;
  shots: number;
  onTarget: number;
  passes: number;
  completed: number;
  /** Direct change of owner to the other team (a tackle, a bump or a steal). */
  tackles: number;
  /** Lofted kicks (long passes and clearances) among the passes, and how many of those arrived. */
  long: number;
  longCompleted: number;
}

export interface MatchStats {
  seed: number;
  teams: [TeamStats, TeamStats];
  steps: number;
  /** The longest run of steps in which the ball was neither held nor moving faster than 0.5 m/s (no stuck state) while play was live. */
  longestDead: number;
  score: [number, number];
  /** How many times each team's carriers chose each kind of action (dribble, pass, long, shoot, clear). */
  chosen: [Record<string, number>, Record<string, number>];
  /** What each team's goalkeeper did (step 4): his hands on the ball, the ones that followed an opposing shot, his dives, his longest hold. */
  keepers: [KeeperStats, KeeperStats];
}

export interface KeeperStats {
  catches: number;
  parries: number;
  beaten: number;
  /** Catches and parries that followed a shot by the other team (within 4 s of it). */
  shotSaves: number;
  dives: number;
  /** The longest time (steps) he held the ball in his hands at one go. */
  longestHold: number;
  /** Times his hands met the ball, or he held it, with the ball or himself outside his own area (must be 0). */
  outsideArea: number;
}

const blankKeeper = (): KeeperStats => ({ catches: 0, parries: 0, beaten: 0, shotSaves: 0, dives: 0, longestHold: 0, outsideArea: 0 });

const blank = (): TeamStats => ({ goals: 0, shots: 0, onTarget: 0, passes: 0, completed: 0, tackles: 0, long: 0, longCompleted: 0 });

export function sum(a: TeamStats, b: TeamStats): TeamStats {
  return {
    goals: a.goals + b.goals,
    shots: a.shots + b.shots,
    onTarget: a.onTarget + b.onTarget,
    passes: a.passes + b.passes,
    completed: a.completed + b.completed,
    tackles: a.tackles + b.tackles,
    long: a.long + b.long,
    longCompleted: a.longCompleted + b.longCompleted,
  };
}

/** Plays one match to full time and counts. */
export function playMatch(seed: number, opts: Partial<MatchOptions> = {}): MatchStats {
  const m = new Match(HOME_TEST, AWAY_TEST, { seed, brains: true, ballPlay: true, halfMinutes: 5, ...opts });
  const w = m.world;
  const teams: [TeamStats, TeamStats] = [blank(), blank()];
  let lastKickStep = -1;
  let pending: { team: number; from: number; long: boolean } | null = null;
  let prevOwner = -1;
  let prevOwnerTeam = -1;
  let dead = 0;
  let longestDead = 0;
  const keepers: [KeeperStats, KeeperStats] = [blankKeeper(), blankKeeper()];
  let lastSaveStep = -1;
  const holdRun = [0, 0];
  const wasDiving = [false, false];

  while (!m.finished) {
    m.step();
    const k = w.lastKick;
    if (k.step !== lastKickStep && k.step === w.steps - 1) {
      lastKickStep = k.step;
      const team = k.player < 11 ? 0 : 1;
      const st = teams[team] as TeamStats;
      if (pending) {
        pending = null; // the earlier pass never reached anybody before this kick
      }
      if (k.kind === 'shoot') {
        st.shots++;
        if (onTarget(m, team)) st.onTarget++;
      } else {
        st.passes++;
        if (k.kind === 'long') st.long++;
        pending = { team, from: k.player, long: k.kind === 'long' };
      }
    }
    for (let g = 0; g < 2; g++) {
      const gp = w.players[g * 11]!;
      const ks = keepers[g] as KeeperStats;
      if (gp.keeper.side === 0) continue;
      const diving = gp.keeper.mode === 'diving';
      if (diving && !wasDiving[g]) ks.dives++;
      wasDiving[g] = diving;
      if (gp.keeper.holding) {
        holdRun[g]!++;
        ks.longestHold = Math.max(ks.longestHold, holdRun[g]!);
        if (!w.inArea(gp.keeper.side, w.ball.x, w.ball.y) || !w.inArea(gp.keeper.side, gp.x, gp.y)) ks.outsideArea++;
      } else holdRun[g] = 0;
    }
    if (w.lastSave.step === w.steps - 1 && w.lastSave.step !== lastSaveStep) {
      lastSaveStep = w.lastSave.step;
      const g = w.lastSave.player < 11 ? 0 : 1;
      const ks = keepers[g] as KeeperStats;
      const gp = w.players[g * 11]!;
      if (w.lastSave.kind === 'catch') ks.catches++;
      else if (w.lastSave.kind === 'parry') ks.parries++;
      else ks.beaten++;
      const lk = w.lastKick;
      if (w.lastSave.kind !== 'beaten' && lk.kind === 'shoot' && (lk.player < 11 ? 0 : 1) !== g && w.steps - lk.step < 240) ks.shotSaves++;
      if (!w.inArea(gp.keeper.side, w.lastSave.x, w.lastSave.y) || !w.inArea(gp.keeper.side, gp.x, gp.y)) ks.outsideArea++;
    }
    const owner = w.ball.owner;
    if (owner >= 0) {
      const ot = owner < 11 ? 0 : 1;
      if (pending && owner !== pending.from) {
        if (ot === pending.team) {
          (teams[pending.team] as TeamStats).completed++;
          if (pending.long) (teams[pending.team] as TeamStats).longCompleted++;
        }
        pending = null;
      } else if (pending && owner === pending.from && w.steps - lastKickStep > 20) {
        pending = null;
      }
      if (prevOwner >= 0 && prevOwner !== owner && prevOwnerTeam !== ot) (teams[ot] as TeamStats).tackles++;
      prevOwner = owner;
      prevOwnerTeam = ot;
    } else {
      prevOwner = -1;
      prevOwnerTeam = -1;
    }
    if (m.lastEvents.goal === 0 || m.lastEvents.goal === 1) (teams[m.lastEvents.goal] as TeamStats).goals++;

    // a stuck state: live play with the ball at rest and nobody holding it
    const speed = Math.hypot(w.ball.vx, w.ball.vy);
    if (m.state === 'play' && owner < 0 && speed < 0.5 && w.ball.outTimer === 0) dead++;
    else dead = 0;
    if (dead > longestDead) longestDead = dead;
  }
  const [c0, c1] = m.brains!.teams;
  return { seed, teams, steps: m.steps, longestDead, score: [m.score[0], m.score[1]], chosen: [{ ...c0.chosen }, { ...c1.chosen }], keepers };
}

/** Whether the shot that has just left a foot is heading between the posts and under the bar (its straight path, with the ball's real flight). */
function onTarget(m: Match, team: number): boolean {
  const b = m.world.ball;
  const goalX = (SIM.pitch.length / 2) * (m.attackDir[team] as number);
  const h = Math.hypot(b.vx, b.vy);
  if (h < 1e-6 || Math.sign(b.vx) !== Math.sign(goalX)) return false;
  const dLine = (Math.abs(goalX - b.x) * h) / Math.abs(b.vx);
  let z = -1;
  flight(h, b.vz, 4, (_t, d, zz) => {
    if (d >= dLine) {
      z = zz;
      return true;
    }
    return false;
  });
  const yCross = b.y + (b.vy / b.vx) * (goalX - b.x);
  return z >= 0 && z < SIM.goal.height && Math.abs(yCross) < SIM.goal.width / 2;
}

export type { Difficulty };
