/**
 * Scripted people for the support and passing tests: a person plays the home team with a stick and a Pass button, the way a
 * phone sends them, and everything else is the computer. The script has its own seeded generator (it never touches the match's).
 */
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { SIM } from '../src/sim/config';
import { Match } from '../src/sim/match';
import { Rng } from '../src/sim/rng';
import { NO_INPUT, type SimInput } from '../src/sim/world';

export const SECOND = Math.round(1 / SIM.dt);

/** The smallest distance (m) any opponent of `team` has to the segment from (ox, oy) to (tx, ty), end points included; opponents less than `head` m along it from the passer are left out (default: none). */
export function segmentClearance(m: Match, team: number, ox: number, oy: number, tx: number, ty: number, head = 0): number {
  const dx = tx - ox;
  const dy = ty - oy;
  const L2 = dx * dx + dy * dy || 1;
  let best = Infinity;
  for (const p of m.world.players) {
    if (!p.active || p.team === team) continue;
    const s = Math.max(0, Math.min(1, ((p.x - ox) * dx + (p.y - oy) * dy) / L2));
    if (s * Math.sqrt(L2) < head) continue; // (`head`: the opponent who is on the passer himself is not in the lane: nobody can stand away from him)
    best = Math.min(best, Math.hypot(p.x - (ox + dx * s), p.y - (oy + dy * s)));
  }
  return best;
}

export const stick = (x: number, y: number, extra: Partial<SimInput> = {}): SimInput => ({ ...NO_INPUT, x, y, ...extra });

/** One scripted pass: who it was meant for, what the preview showed, who got the ball. */
export interface PassEvent {
  seed: number;
  step: number;
  passer: number;
  /** The teammate the stick was pointed at (and nobody else was near that direction). */
  target: number;
  /** The distance to him (m) and the closest an opponent was to the line (m) when the button was let go. */
  distance: number;
  clearance: number;
  /** The hold of the button (steps). */
  hold: number;
  /** What `Match.passPreview` said at the release step, and what the pass record (the receiver the assist aimed at) said. */
  preview: number;
  aimedAt: number;
  /** Who owned the ball next (world index), or -1 if nobody within the watch window. */
  receiver: number;
  /** The receiver is a teammate (home team). */
  mine: boolean;
  /** Steps from the release to the ball being owned again. */
  flight: number;
  /** The ball was kicked (it was loose and moving fast after the release): false when he was tackled in the wind-up and never passed. */
  kicked: boolean;
  /** The closest the ball came to the intended teammate while it flew (m), and the speed it had then (m/s). */
  gap: number;
  gapSpeed: number;
}

export interface PassRun {
  events: PassEvent[];
  match: Match;
}

/**
 * The home team's human passes whenever he has held the ball for a third of a second: he picks a teammate 8 to 25 m away that no other
 * teammate is lined up with, points the stick at him (give or take `aimNoise` degrees), and holds Pass for a typical time.
 */
export function playPasses(seed: number, seconds: number, opts: { aimNoise?: number; hold?: [number, number]; difficulty?: 'easy' | 'normal' | 'hard' | 'legend'; each?: (m: Match, step: number) => void } = {}): PassRun {
  const m = new Match(HOME_TEST, AWAY_TEST, { seed, kickoffTeam: 0, humans: [{ team: 0 }], difficulty: opts.difficulty ?? 'normal' });
  const script = new Rng(9000 + seed);
  const noise = ((opts.aimNoise ?? 6) * Math.PI) / 180;
  const [holdLo, holdHi] = opts.hold ?? [6, 21];
  const w = m.world;
  const events: PassEvent[] = [];
  let heldFor = 0;
  let mode: 'idle' | 'charge' | 'flight' = 'idle';
  let aim = 0;
  let hold = 0;
  let k = 0;
  let pending: PassEvent | null = null;
  let watch = 0;
  let sinceLive = 0;
  const n = seconds * SECOND;
  for (let s = 0; s < n; s++) {
    const idx = m.controlled(0);
    let hin: SimInput = NO_INPUT;
    if (mode === 'idle') {
      // open play only: not within four seconds of a kick-off or a restart
      sinceLive = m.state === 'play' && !m.lastEvents.restart && !m.lastEvents.taken ? sinceLive + 1 : 0;
      heldFor = m.state === 'play' && w.ball.owner === idx ? heldFor + 1 : 0;
      if (heldFor >= 20 && sinceLive > 4 * SECOND) {
        const me = w.players[idx]!;
        const options: Array<{ i: number; d: number; a: number }> = [];
        for (let slot = 1; slot < 11; slot++) {
          const i = slot;
          if (i === idx) continue;
          const t = w.players[i]!;
          const d = Math.hypot(t.x - me.x, t.y - me.y);
          if (d < 8 || d > 25) continue;
          const a = Math.atan2(t.y - me.y, t.x - me.x);
          let alone = true;
          for (let o = 1; o < 11; o++) {
            if (o === i || o === idx) continue;
            const q = w.players[o]!;
            const da = Math.abs(Math.atan2(Math.sin(Math.atan2(q.y - me.y, q.x - me.x) - a), Math.cos(Math.atan2(q.y - me.y, q.x - me.x) - a)));
            const dd = Math.hypot(q.x - me.x, q.y - me.y);
            if (da < 0.45 && dd > 4) alone = false;
          }
          if (alone) options.push({ i, d, a });
        }
        if (options.length > 0) {
          const pick = options[script.int(options.length)]!;
          const t = w.players[pick.i]!;
          aim = pick.a + script.range(-noise, noise);
          hold = holdLo + script.int(holdHi - holdLo + 1);
          k = 0;
          pending = {
            seed,
            step: s,
            passer: idx,
            target: pick.i,
            distance: pick.d,
            clearance: segmentClearance(m, 0, me.x, me.y, t.x, t.y),
            hold,
            preview: -1,
            aimedAt: -1,
            receiver: -1,
            mine: false,
            flight: 0,
            kicked: false,
            gap: Infinity,
            gapSpeed: 0,
          };
          mode = 'charge';
        }
      }
    }
    if (mode === 'charge') {
      hin = stick(Math.cos(aim), Math.sin(aim), { pass: k < hold });
      k++;
    }
    m.step([], [hin]);
    opts.each?.(m, s);
    if (mode === 'charge' && k === hold + 1) {
      // the step on which the button was let go
      const p = pending as PassEvent;
      p.preview = m.passPreview(0).pass;
      p.aimedAt = m.brains!.teams[0].pass?.to ?? -1;
      mode = 'flight';
      watch = 0;
    } else if (mode === 'flight') {
      watch++;
      {
        const p = pending as PassEvent;
        const t = w.players[p.target]!;
        const g = Math.hypot(w.ball.x - t.x, w.ball.y - t.y);
        if (w.ball.owner < 0 && Math.hypot(w.ball.vx, w.ball.vy) > 6) p.kicked = true;
        if (g < p.gap) {
          p.gap = g;
          p.gapSpeed = Math.hypot(w.ball.vx, w.ball.vy);
        }
      }
      const o = w.ball.owner;
      if ((o >= 0 && o !== (pending as PassEvent).passer && watch > 5) || watch > 5 * SECOND || m.state !== 'play') {
        const p = pending as PassEvent;
        p.receiver = o >= 0 && o !== p.passer ? o : -1;
        p.mine = p.receiver >= 0 && p.receiver < 11;
        p.flight = watch;
        events.push(p);
        pending = null;
        mode = 'idle';
        heldFor = 0;
      }
    }
  }
  return { events, match: m };
}

export interface SupportSample {
  seed: number;
  step: number;
  /** Teammates (outfield, not the carrier) 8 to 25 m from the carrier with no opponent within `LANE` m of the line to them. */
  open: number;
  /** How many of them are in the support state. */
  supporters: number;
}

/** An opponent this close (m) to the line from the carrier to a teammate shuts the lane. */
export const LANE = 2.5;

/**
 * A person holds the ball in midfield for `seconds` (standing, or dribbling forward at a jog while swinging left and right) with the
 * computer for everybody else. Returns one sample every 0.25 s from `settle` seconds on, while he still holds the ball.
 */
export function carrierScene(seed: number, mode: 'stand' | 'dribble', seconds = 6, settle = 1.5, at = { x: -6, y: 0 }): SupportSample[] {
  const m = new Match(HOME_TEST, AWAY_TEST, { seed, kickoffTeam: 0, humans: [{ team: 0 }] });
  const w = m.world;
  for (let i = 0; i < 20; i++) m.step([], [NO_INPUT]);
  const idx = m.controlled(0);
  const y0 = at.y + ((seed % 5) - 2) * 6;
  w.players.forEach((p, i) => {
    if (i !== idx && Math.hypot(p.x - at.x, p.y - y0) < 4) w.placePlayer(i, p.x, p.y + 8, p.heading);
  });
  w.placePlayer(idx, at.x, y0, 0);
  w.placeBall(at.x + 0.6, y0);
  const out: SupportSample[] = [];
  for (let s = 0; s < seconds * SECOND; s++) {
    let hin: SimInput = NO_INPUT;
    if (mode === 'dribble') hin = stick(0.55, 0.4 * Math.sin(s / 50));
    m.step([], [hin]);
    if (s >= settle * SECOND && s % 15 === 0) {
      const c = m.controlled(0);
      if (w.ball.owner !== c || m.state !== 'play') break;
      const me = w.players[c]!;
      let open = 0;
      let supporters = 0;
      for (let slot = 1; slot < 11; slot++) {
        if (slot === c) continue;
        const t = w.players[slot]!;
        const d = Math.hypot(t.x - me.x, t.y - me.y);
        if (m.brains!.teams[0].players[slot]!.state === 'support') supporters++;
        if (d < 8 || d > 25) continue;
        if (segmentClearance(m, 0, me.x, me.y, t.x, t.y, 2) >= LANE) open++;
      }
      out.push({ seed, step: s, open, supporters });
    }
  }
  return out;
}
