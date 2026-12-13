/** How a cue becomes loudness, brightness and timing. Pure numbers, so the tests can hold them to account. */
import type { Cue, WhistleCall } from './ear';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const fromDb = (d: number) => 10 ** (d / 20);

export interface Voice {
  gain: number;
  /** Low-pass corner (Hz): a soft contact is also a duller one. */
  bright: number;
}

/**
 * Zaid, round 7: "the ball is too loud: decrease the volume a little bit, not the sound". Every contact of the ball (a kick, a dribble touch,
 * the post and the bar) is this much quieter than it was, by gain only: the sound itself (its shape, its brightness) is the same. The net,
 * the whistle and the crowd are not the ball and keep their levels.
 */
export const BALL_TRIM_DB = -6;
const BALL_TRIM = fromDb(BALL_TRIM_DB);

/** A pass rolled 5 m is about 6 m/s, a full shot 25 to 32. From the one to the other the kick gains about 13 dB. */
export function kickVoice(speed: number, style: 'strike' | 'pass'): Voice {
  const s = clamp01((speed - 3) / 27);
  return { gain: BALL_TRIM * fromDb(-15 + 13 * s ** 0.75 + (style === 'strike' ? 1.5 : 0)), bright: 900 + 7000 * s };
}

/**
 * How loud each menu sound is, relative to the full-scale sound the synth makes (src/audio/synth.ts `makeUi`). Soft: a move is heard on every
 * press of an arrow, so it is the quietest; an OK and a Back are a step up. Played on the match volume, so the sound slider and mute rule them.
 */
export const UI_GAINS = { move: fromDb(-24), ok: fromDb(-17), back: fromDb(-19) } as const;

/** Dribble touches stay far under everything else: they are felt more than heard. */
export function tapVoice(speed: number): Voice {
  const s = clamp01(speed / 8);
  return { gain: BALL_TRIM * fromDb(-28 + 6 * s), bright: 700 + 700 * s };
}

export function frameVoice(speed: number): Voice {
  const s = clamp01((speed - 0.6) / 22);
  return { gain: BALL_TRIM * fromDb(-24 + 20 * s ** 0.6), bright: 1300 + 9500 * s };
}

export function netVoice(speed: number): Voice {
  const s = clamp01(speed / 26);
  return { gain: fromDb(-27 + 18 * s ** 0.7), bright: 1800 + 7000 * s };
}

export type Blast = 'whistle-short' | 'whistle-mid' | 'whistle-long';
/** The blasts of each call: when each starts (s), and the whole call's length and level. */
export const WHISTLES: Record<WhistleCall, { blasts: ReadonlyArray<readonly [number, Blast]>; seconds: number; gain: number }> = {
  kickOff: { blasts: [[0, 'whistle-mid']], seconds: 0.62, gain: fromDb(-8) },
  foul: { blasts: [[0, 'whistle-short']], seconds: 0.34, gain: fromDb(-7) },
  offside: { blasts: [[0, 'whistle-short']], seconds: 0.34, gain: fromDb(-7) },
  restart: { blasts: [[0, 'whistle-short']], seconds: 0.34, gain: fromDb(-11) },
  card: { blasts: [[0, 'whistle-long']], seconds: 1.35, gain: fromDb(-6) },
  penalty: { blasts: [[0, 'whistle-long']], seconds: 1.35, gain: fromDb(-5) },
  halfTime: { blasts: [[0, 'whistle-short'], [0.5, 'whistle-mid']], seconds: 1.12, gain: fromDb(-6) },
  fullTime: { blasts: [[0, 'whistle-mid'], [0.82, 'whistle-mid'], [1.64, 'whistle-long']], seconds: 2.99, gain: fromDb(-5) },
};

/** What plays for a crowd reaction: the take is picked from `from`; `corner` puts it in the visitors' corner of the ground. */
export interface ReactionPart {
  from: readonly string[];
  gain: number;
  corner?: boolean;
  late?: number;
}
export function reactionParts(c: Extract<Cue, { kind: 'crowd' }>): ReactionPart[] {
  const s = clamp01(c.strength);
  const soft = fromDb(-9 * (1 - s));
  switch (c.reaction) {
    case 'goalHome':
      return [{ from: ['roar-1', 'roar-2', 'roar-3'], gain: 1.25 }];
    case 'goalAway':
      return [
        { from: ['cheer-away'], gain: 0.75, corner: true },
        { from: ['groan-1', 'groan-2'], gain: 0.85, late: 0.12 },
      ];
    case 'ooh':
      return [{ from: ['ooh-1', 'ooh-2', 'ooh-3'], gain: 0.95 * soft }];
    case 'protest':
      return [{ from: ['protest-1', 'protest-2'], gain: 0.95 * soft }];
    case 'applause':
      return [{ from: ['applause'], gain: 0.95 * soft }];
  }
}

/** Picks a take at random, never the one just used (when there is another). */
export class Picker {
  private readonly last = new Map<string, string>();
  constructor(private readonly rand: () => number) {}
  pick(from: readonly string[]): string {
    const key = from.join();
    const choices = from.length > 1 ? from.filter((f) => f !== this.last.get(key)) : from;
    const name = choices[Math.min(choices.length - 1, Math.floor(this.rand() * choices.length))] as string;
    this.last.set(key, name);
    return name;
  }
}

/** A volume slider (0..1) as a gain: squared, so the lower half of the slider is as useful as the upper. */
export const volumeGain = (v: number) => clamp01(v) ** 2;
