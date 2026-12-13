/**
 * What the goalkeeper's movement code is told each step: plain numbers, filled from the simulation by src/render/keeper-view.ts. The
 * simulation decides where he is, when he dives and whether he saves; nothing in here changes that.
 */

/** What he is doing, in the simulation's own words: on his feet, in a dive, or on the ground after one. */
export const KEEPER = { ready: 0, diving: 1, down: 2 } as const;
/** What became of the ball on this very step (0: his hands did not meet it). */
export const SAVE = { none: 0, caught: 1, parried: 2, beaten: 3 } as const;
/** The kick he is winding up or striking with the ball in his hands (0: none): rolled or thrown out low, or kicked from the hands. */
export const OUT = { none: 0, roll: 1, punt: 2 } as const;

export interface KeeperView {
  mode: number;
  /** The goal he keeps: -1 or 1 (the sign of x), and the goal line's distance from the middle of the pitch (m). */
  side: number;
  goalX: number;
  /** How much the play concerns him: 0 he stands about, 1 a shot could come at any moment. */
  alert: number;
  /** The ball as the simulation has it (its middle). */
  ballX: number;
  ballY: number;
  ballZ: number;
  /** Steps until the ball meets his hands (Infinity: it will not), where its middle is then, and where the simulation has his body's middle then. */
  contact: number;
  atX: number;
  atY: number;
  atZ: number;
  bodyX: number;
  bodyY: number;
  bodyZ: number;
  /** It will go by out of his reach: `at` is then where it is nearest to him (or well out towards it), for him to stretch at. */
  miss: boolean;
  /** It is slow enough to be held (a guess, from the simulation's own limits); otherwise it will be turned away. */
  holdable: boolean;
  /** How fast the ball goes now (m/s). */
  pace: number;
  /** How far out it is in his reach: 0 the middle, 1 the edge. */
  stretch: number;
  /** SAVE, and where the ball's middle was when his hands met it. */
  save: number;
  saveX: number;
  saveY: number;
  saveZ: number;
  /** The dive: steps done and in all, where it ends (x, y, height of the body's middle), and the height of the body's middle now. */
  diveStep: number;
  diveSteps: number;
  toX: number;
  toY: number;
  toZ: number;
  bodyNowZ: number;
  /** On the ground: steps still to go. */
  downLeft: number;
  /** The ball is in his hands. */
  holding: boolean;
  /** OUT: what he is winding up, how far the button is charged (0..1), and the steps left until the ball leaves (-1: not struck yet). */
  out: number;
  charge: number;
  outLeft: number;
  /** A kick of a ball on the ground (a goal kick, a clearance): his legs are the solver's. */
  footKick: boolean;
  /** The ball is his and out of his hands: at his feet (put down from them, src/sim/match.ts `keeperPutDown`, or played to him). */
  atFeet: boolean;
  /** An opponent has the ball near him: how near (m), Infinity otherwise. */
  rival: number;
}

export function makeKeeperView(): KeeperView {
  return {
    mode: KEEPER.ready, side: 1, goalX: 52.5, alert: 0, ballX: 0, ballY: 0, ballZ: 0.11,
    contact: Infinity, atX: 0, atY: 0, atZ: 0, bodyX: 0, bodyY: 0, bodyZ: 0.9, miss: false, holdable: true, pace: 0, stretch: 0,
    save: SAVE.none, saveX: 0, saveY: 0, saveZ: 0,
    diveStep: 0, diveSteps: 1, toX: 0, toY: 0, toZ: 0.9, bodyNowZ: 0.9, downLeft: 0,
    holding: false, out: OUT.none, charge: 0, outLeft: -1, footKick: false, atFeet: false, rival: Infinity,
  };
}
