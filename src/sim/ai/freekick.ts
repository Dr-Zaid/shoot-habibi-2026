/**
 * The computer at a free kick and a penalty (Milestone 4, step 3): who takes it, what the taker does (a shot at a mark, or a pass the
 * ordinary carrier chooses), and what the keeper does. The taker acts through the same aim machine a person uses (`src/sim/aim.ts`:
 * the match puts the mark where he chose it, holds Shoot for his power and lets go) and the keeper through `World.keeperDive` or his
 * ordinary save logic (src/sim/ai/keeper.ts). All random numbers come from the generator passed in (the match's own set-piece one).
 *
 *  - The taker: for a penalty the best shooter; for a free kick near goal the best shooter among those within 25 m of the ball; else the
 *    nearest.
 *  - A penalty: he picks a side and a height (a corner, low or high), a power, and the aim error of a still man; a keeper who guesses
 *    early commits at the kick to a side drawn at random, otherwise he reads the shot with his reaction time like any save.
 *  - A free kick within range of goal: he shoots, over the wall when he can clear it and round it (low, at the open side) when the line
 *    is clear, or else passes. A wall that cannot be cleared and a line that is blocked mean a pass.
 */
import { STARTERS } from '../../data/team';
import { AIM_HALF_WIDTH, aimSigma, loftFor } from '../aim';
import { SIM } from '../config';
import type { Rng } from '../rng';
import { FK, nearGoal, type Pt } from '../rules/freekick';
import { shotBackspin } from '../strike';
import type { Player, World } from '../world';
import { aimFrom, flight, launchSpeeds, stepsForPower, type Body } from './kickmath';
import type { AiMatch } from './team';
import { AI } from './tuning';

const L = SIM.pitch.length;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const shootingOf = (p: Player) => p.ratings.shooting ?? AI.error.defaultRating;

/** What the computer's free kicks and penalties do. */
export const FREEKICK = {
  /** A computer taker's free-kick shot has this much more aim error than a person's (a penalty has none more): a free kick from 20 m scores about one in ten in real football, about one in three without it. */
  errorScale: 1.6,
  /** A free kick taker is chosen among those within this far (m) of the ball. */
  takerRange: 25,
  /** The chance a free kick within `closeRange` m of goal is a shot (the rest are passes), and the chance when further out. */
  closeShootChance: 0.8,
  farShootChance: 0.5,
  closeRange: 24,
  /** With a wall: the chance he goes over it (when he can clear it) rather than at the open side. */
  overChance: 0.4,
  /** The height (m) a shot over the wall must clear at the wall's distance, and the heights he aims at on the goal line (m) for it. */
  wallHeight: 2.15, // the tallest man (1.95 m) plus the ball's radius and a hand's width: since the ball meets bodies (2026-12-13) 2.0 m is into his hair
  overZ: [2.05, 2.35] as readonly [number, number],
  /** The slow powers (share of the full hold) a shot over the wall tries, from a random one round the list. */
  overPowers: [0.4, 0.45, 0.5, 0.55, 0.6, 0.35, 0.65] as readonly number[],
  /** At the open side: the mark's reach (share of the mouth, towards the far post) and its height (m). */
  openLateral: [0.6, 0.85] as readonly [number, number],
  openZ: [0.3, 1.0] as readonly [number, number],
  /** A shot with no wall: across the mouth (share) and height (m). */
  freeLateral: [0.4, 0.85] as readonly [number, number],
  freeZ: [0.3, 1.8] as readonly [number, number],
  /** A shot's power (share of the full hold). */
  power: [0.75, 1.0] as readonly [number, number],
  /** A line of the shot passing this close (m) to a wall man is blocked. */
  lineClear: 0.9,
  /** A penalty: across (share of the mouth, either side), height (m), power. */
  penaltyLateral: [0.55, 0.8] as readonly [number, number],
  penaltyLow: [0.3, 0.7] as readonly [number, number],
  penaltyHigh: [1.2, 2.0] as readonly [number, number],
  penaltyHighChance: 0.4,
  penaltyPower: [0.7, 0.95] as readonly [number, number],
  /** A penalty keeper's chance to guess early (commit at the kick to a side drawn at random), by difficulty. */
  guess: { easy: 0.3, normal: 0.55, hard: 0.65, legend: 0.75 } as const,
  /** A guessing keeper dives for this height (m) and stays down this long (s). */
  guessZ: 1.0,
  guessDown: 1.5,
} as const;

/** What a computer taker plans for a shot: where the mark goes, how hard, and how long he holds the button. */
export interface TakerShot {
  lateral: number;
  z: number;
  power: number;
  steps: number;
  /** A word for the tests and the log. */
  style: 'penalty' | 'over' | 'open' | 'free';
}

const bodyOf = (w: World, p: Player): Body => ({ x: p.x, y: p.y, heading: p.heading, speed: 0, strongFoot: p.strongFoot, shotMax: w.bodyOf(p).shotMax });

/** The player of `team` who takes a free kick or a penalty at (x, y). `avoid(i)` rules a player out. */
export function chooseKicker(m: AiMatch, kind: 'freeKick' | 'penalty', team: 0 | 1, x: number, y: number, avoid: (i: number) => boolean = () => false): number {
  const base = team * STARTERS;
  const side = m.attackDir[team] as -1 | 1;
  const specialist = kind === 'penalty' || nearGoal(x, y, side);
  let best = -1;
  let bestScore = -Infinity;
  for (let slot = 1; slot < STARTERS; slot++) {
    const i = base + slot;
    const p = m.world.players[i] as Player;
    if (!p.active || avoid(i) || p.knocked > 0 || p.slide.active) continue;
    const d = Math.hypot(p.x - x, p.y - y);
    // a specialist (the best shooter nearby) takes a kick near goal; the nearest man takes the rest
    const score = specialist ? (d <= FREEKICK.takerRange || kind === 'penalty' ? shootingOf(p) * 1000 - d : -d - 1e6) : -d;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best >= 0 ? best : base + 1;
}

/** Does the straight line from the ball to the mark pass clear of every wall man (at least `FREEKICK.lineClear` m)? */
function lineIsClear(from: Pt, to: Pt, wall: readonly Pt[]): boolean {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len2 = dx * dx + dy * dy || 1;
  for (const w of wall) {
    const t = clamp(((w.x - from.x) * dx + (w.y - from.y) * dy) / len2, 0, 1);
    if (Math.hypot(from.x + dx * t - w.x, from.y + dy * t - w.y) < FREEKICK.lineClear) return false;
  }
  return true;
}

/** The height (m) a shot struck at (h, vz) has when it has gone `dist` m along the ground, by the world's rules (0 if it never gets there). */
function heightAfter(h: number, vz: number, dist: number): number {
  let zAt = 0;
  flight(h, vz, 3, (_t, d, z) => {
    if (d >= dist) {
      zAt = z;
      return true;
    }
    return false;
  }, { back: shotBackspin(h) });
  return zAt;
}

/**
 * The shot a computer taker plans for a penalty, or for a free kick when he decides to shoot (null: he passes, and the ordinary carrier
 * logic plays it). `wall` are the wall men's places (empty without a wall).
 */
export function planTakerShot(m: AiMatch, rng: Rng, kind: 'freeKick' | 'penalty', taker: number, goalSide: -1 | 1, wall: readonly Pt[]): TakerShot | null {
  const w = m.world;
  const p = w.players[taker] as Player;
  const range = Math.hypot(goalSide * (L / 2) - p.x, p.y);
  const [pl, ph] = FREEKICK.power;
  if (kind === 'penalty') {
    const side = rng.chance(0.5) ? 1 : -1;
    const lateral = side * rng.range(FREEKICK.penaltyLateral[0], FREEKICK.penaltyLateral[1]);
    const high = rng.chance(FREEKICK.penaltyHighChance);
    const z = high ? rng.range(FREEKICK.penaltyHigh[0], FREEKICK.penaltyHigh[1]) : rng.range(FREEKICK.penaltyLow[0], FREEKICK.penaltyLow[1]);
    const power = rng.range(FREEKICK.penaltyPower[0], FREEKICK.penaltyPower[1]);
    return { lateral, z, power, steps: stepsForPower('shoot', power), style: 'penalty' };
  }
  if (!nearGoal(p.x, p.y, goalSide)) return null;
  const shoot = rng.chance(range <= FREEKICK.closeRange ? FREEKICK.closeShootChance : FREEKICK.farShootChance);
  const power = rng.range(pl, ph);
  if (!shoot) return null;
  const here: Pt = { x: p.x, y: p.y };
  const goalX = goalSide * (L / 2);
  const nearSign = p.y < 0 ? -1 : 1; // the near post's side of the pitch (world y)
  const toLateral = (y: number) => clamp((-goalSide * y) / AIM_HALF_WIDTH, -1, 1);
  const steps = stepsForPower('shoot', power);
  if (wall.length >= 2) {
    const overZ = rng.range(FREEKICK.overZ[0], FREEKICK.overZ[1]);
    const openLat = rng.range(FREEKICK.openLateral[0], FREEKICK.openLateral[1]);
    const openZ = rng.range(FREEKICK.openZ[0], FREEKICK.openZ[1]);
    const wantOver = rng.chance(FREEKICK.overChance);
    // over the wall: at the far half of the mouth, high enough that the ball is above the wall at its distance. A ball that must clear a
    // 2 m wall and still come down under the bar has to be lofted slowly (a hard shot flies too flat), so the power is the first of a
    // range of slow ones that clears it
    const over = (): TakerShot | null => {
      const markY = -nearSign * 0.5 * (SIM.goal.width / 2);
      const body = bodyOf(w, p);
      const a = aimFrom(body, 'shoot', goalX, markY);
      const dGoal = Math.abs(goalX - a.ox) / Math.max(1e-6, Math.abs(a.dx));
      const n = FREEKICK.overPowers.length;
      const first = rng.int(n);
      for (let k = 0; k < n; k++) {
        const pw = FREEKICK.overPowers[(first + k) % n] as number;
        const h = launchSpeeds('shoot', pw, body.shotMax).h;
        const vz = loftFor(h, dGoal, overZ);
        if (heightAfter(h, vz, FK.wallDistance) >= FREEKICK.wallHeight) return { lateral: toLateral(markY), z: overZ, power: pw, steps: stepsForPower('shoot', pw), style: 'over' };
      }
      return null;
    };
    // at the open side: low, in the far post's half of the mouth, if no wall man is on the line
    const open = (): TakerShot | null => {
      const markY = -nearSign * openLat * AIM_HALF_WIDTH;
      return lineIsClear(here, { x: goalX, y: markY }, wall) ? { lateral: toLateral(markY), z: openZ, power, steps, style: 'open' } : null;
    };
    return (wantOver ? (over() ?? open()) : (open() ?? over())) ?? null;
  }
  // no wall (a quick kick or one that is not direct): a shot across the mouth
  const lateral = (rng.chance(0.5) ? 1 : -1) * rng.range(FREEKICK.freeLateral[0], FREEKICK.freeLateral[1]);
  const z = rng.range(FREEKICK.freeZ[0], FREEKICK.freeZ[1]);
  return { lateral, z, power, steps, style: 'free' };
}

/** The aim error spread (radians) a computer taker has for his shot (the same as a person's: a still man, nobody on him). */
export function takerSigma(p: Player, power: number, range: number): number {
  return aimSigma(shootingOf(p), power, range, p.stamina);
}

/** A penalty keeper's early guess: -1 or 1 (a side, in the keeper's own frame: 1 his right), or 0 for none (he reads the shot). */
export function keeperGuess(rng: Rng, difficulty: 'easy' | 'normal' | 'hard' | 'legend'): -1 | 0 | 1 {
  if (!rng.chance(FREEKICK.guess[difficulty])) return 0;
  return rng.chance(0.5) ? 1 : -1;
}
