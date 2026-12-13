/**
 * How loud the ground is, as a number from 0 (a quiet murmur) to 1 (everybody on their feet). `excitementOf` reads it from the play; `Mood`
 * moves towards it the way a crowd does: up in about a second, down over several. Pure: no sound, no browser.
 */
import { SIM } from '../sim/config';

export interface PlayView {
  state: 'play' | 'goal' | 'foul' | 'setPiece' | 'stoppage' | 'fullTime';
  ballX: number;
  ballY: number;
  /** The ball's speed along the pitch (m/s, towards +x). */
  ballVx: number;
  /** The team on the ball (the last to touch it while it is loose), or -1. */
  team: -1 | 0 | 1;
  attackDir: readonly [number, number];
  /** The team whose shot is on its way, or -1. */
  shotBy: -1 | 0 | 1;
  /** The restart being set up, and whether it is a chance (near the other goal). */
  restart: string | null;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const ramp = (v: number, lo: number, hi: number) => {
  const t = clamp01((v - lo) / (hi - lo));
  return t * t * (3 - 2 * t);
};

export const CALM = 0.14;
/** The ground is the home team's: the visitors' attacks are felt a little less. */
const AWAY_SHARE = 0.82;

export function excitementOf(p: PlayView): number {
  if (p.state === 'fullTime') return 0.3;
  if (p.state === 'goal') return 1;
  if (p.state === 'foul' || p.state === 'stoppage') return 0.3;
  if (p.team < 0) return CALM;
  const dir = p.attackDir[p.team as 0 | 1];
  // how far up the pitch the attack is (0 its own line, 1 the other goal line), worth less out on the wing
  const up = (p.ballX * dir) / SIM.pitch.length + 0.5;
  const wing = Math.min(1, Math.abs(p.ballY) / (SIM.pitch.width / 2));
  const near = ramp(up, 0.44, 0.93) * (1 - 0.35 * wing);
  let e = CALM + 0.48 * near;
  if (p.state === 'setPiece') {
    if (p.restart === 'penalty') e = 0.75;
    else if (p.restart === 'corner') e = 0.5;
    else if (p.restart !== 'freeKick') e *= 0.8;
  } else {
    e += 0.16 * clamp01((p.ballVx * dir) / 9) * ramp(up, 0.4, 0.75);
  }
  if (p.shotBy >= 0) e += 0.3;
  if (p.team === 1) e = CALM + (e - CALM) * AWAY_SHARE;
  return clamp01(e);
}

/** While the simulation stands still (a replay, half time) the feeling of the last moment ebbs away, but the ground never falls silent. */
export function whileHeld(target: number, secondsHeld: number): number {
  const rest = 0.4;
  if (secondsHeld < 0.25 || target <= rest) return target;
  return rest + (target - rest) * Math.exp(-(secondsHeld - 0.25) / 4);
}

export class Mood {
  value = CALM;

  /** `dt` is real time (s): the crowd goes on breathing while the match is held. */
  tick(target: number, dt: number): number {
    const tau = target > this.value ? 0.8 : 3;
    this.value += (target - this.value) * (1 - Math.exp(-Math.max(0, dt) / tau));
    return this.value;
  }
}

export interface BedGains {
  murmur: number;
  stadium: number;
  lively: number;
}

/** What each of the three crowd loops gets at this mood. The murmur is always there; the restless one only comes with an attack. */
export function bedGains(mood: number): BedGains {
  const m = clamp01(mood);
  return { murmur: 0.5 + 0.15 * m, stadium: 0.3 + 0.55 * m, lively: 1.05 * ramp(m, 0.2, 1) };
}
