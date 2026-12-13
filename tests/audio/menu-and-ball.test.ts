/**
 * Round 7, builder D: the ball is 6 dB quieter (gain only: the sound itself is the same), and the menus have three soft sounds of their own that
 * obey the sound settings and are not silenced by a pause.
 */
import { describe, expect, it } from 'vitest';
import { BALL_TRIM_DB, UI_GAINS, fromDb, frameVoice, kickVoice, netVoice, tapVoice } from '../../src/audio/mapping';
import { Mixer } from '../../src/audio/mixer';
import { makeUi, type UiSound } from '../../src/audio/synth';

const db = (x: number): number => 20 * Math.log10(x);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** The gains and brightnesses of the ball's voices as they were before the change, worked out here from the old formulas, word for word. */
const BEFORE = {
  pass: (speed: number) => ({ gain: fromDb(-15 + 13 * clamp01((speed - 3) / 27) ** 0.75), bright: 900 + 7000 * clamp01((speed - 3) / 27) }),
  strike: (speed: number) => ({ gain: fromDb(-15 + 13 * clamp01((speed - 3) / 27) ** 0.75 + 1.5), bright: 900 + 7000 * clamp01((speed - 3) / 27) }),
  tap: (speed: number) => ({ gain: fromDb(-28 + 6 * clamp01(speed / 8)), bright: 700 + 700 * clamp01(speed / 8) }),
  frame: (speed: number) => ({ gain: fromDb(-24 + 20 * clamp01((speed - 0.6) / 22) ** 0.6), bright: 1300 + 9500 * clamp01((speed - 0.6) / 22) }),
  net: (speed: number) => ({ gain: fromDb(-27 + 18 * clamp01(speed / 26) ** 0.7), bright: 1800 + 7000 * clamp01(speed / 26) }),
};

describe('the ball is 6 dB quieter', () => {
  const speeds = [0, 1, 3, 6, 10, 18, 25, 32];

  it('the trim is 6 dB', () => {
    expect(BALL_TRIM_DB).toBe(-6);
  });

  it('every contact of the ball (a kick, a pass, a dribble touch, the post and the bar) fell by 6 dB, and its brightness did not change', () => {
    for (const v of speeds) {
      for (const [now, before] of [
        [kickVoice(v, 'pass'), BEFORE.pass(v)],
        [kickVoice(v, 'strike'), BEFORE.strike(v)],
        [tapVoice(v), BEFORE.tap(v)],
        [frameVoice(v), BEFORE.frame(v)],
      ] as const) {
        expect(db(now.gain) - db(before.gain)).toBeCloseTo(-6, 6);
        expect(now.bright).toBeCloseTo(before.bright, 9);
      }
    }
  });

  it('the net is not the ball: it keeps its level', () => {
    for (const v of speeds) {
      expect(netVoice(v).gain).toBeCloseTo(BEFORE.net(v).gain, 12);
      expect(netVoice(v).bright).toBeCloseTo(BEFORE.net(v).bright, 9);
    }
  });
});

describe('the sounds of the menus', () => {
  const rate = 44100;
  const kinds: UiSound[] = ['move', 'ok', 'back'];

  it('are short, never silent, never clipped and the same every time', () => {
    for (const k of kinds) {
      const a = makeUi(rate, k);
      expect(a.length / rate).toBeGreaterThan(0.04);
      expect(a.length / rate).toBeLessThan(0.3);
      let top = 0;
      for (const x of a) {
        expect(Number.isFinite(x)).toBe(true);
        top = Math.max(top, Math.abs(x));
      }
      expect(top).toBeGreaterThan(0.5);
      expect(top).toBeLessThanOrEqual(0.9);
      expect([...makeUi(rate, k)]).toEqual([...a]);
    }
    expect(makeUi(rate, 'move').length).toBeLessThan(makeUi(rate, 'ok').length);
  });

  it('an OK rises and a Back falls: a player can tell by ear which way he went', () => {
    /** Zero crossings in the first and the last quarter of the sound: more crossings is a higher note. */
    const pitchSlope = (k: UiSound): number => {
      const a = makeUi(rate, k);
      const crossings = (from: number, to: number): number => {
        let n = 0;
        for (let i = Math.max(1, from); i < to; i++) if ((a[i - 1]! < 0) !== (a[i]! < 0)) n++;
        return n / ((to - from) / rate);
      };
      const loud = (from: number, to: number): number => Math.max(...[...a.subarray(from, to)].map(Math.abs));
      // look at the second note: it starts at 75 ms for an OK and 70 ms for a Back
      const early = crossings(Math.round(0.01 * rate), Math.round(0.05 * rate));
      const late = crossings(Math.round(0.1 * rate), Math.round(0.14 * rate));
      expect(loud(Math.round(0.1 * rate), Math.round(0.14 * rate))).toBeGreaterThan(0.1);
      return late - early;
    };
    expect(pitchSlope('ok')).toBeGreaterThan(0);
    expect(pitchSlope('back')).toBeLessThan(0);
  });

  it('are soft: a move is the quietest, and all three are far under a kick of the ball', () => {
    expect(UI_GAINS.move).toBeLessThan(UI_GAINS.ok);
    expect(UI_GAINS.move).toBeLessThan(UI_GAINS.back);
    for (const k of kinds) expect(UI_GAINS[k]).toBeLessThan(fromDb(-12));
  });
});

/** The smallest stand-in for a WebAudio context that remembers how its parts were joined. */
function stubContext() {
  class Node {
    out: Node[] = [];
    gain = { value: 1, setTargetAtTime: (v: number) => void (this.gain.value = v), cancelScheduledValues: () => {} };
    pan = { value: 0 };
    playbackRate = { value: 1 };
    buffer: unknown = null;
    started: number[] = [];
    connect(n: Node): Node {
      this.out.push(n);
      return n;
    }
    disconnect(): void {}
    start(at: number): void {
      this.started.push(at);
    }
    stop(): void {}
    // the pieces a node may be asked for
    threshold = { value: 0 };
    knee = { value: 0 };
    ratio = { value: 0 };
    attack = { value: 0 };
    release = { value: 0 };
    curve: unknown = null;
    onended: (() => void) | null = null;
  }
  const nodes: Node[] = [];
  const make = (): Node => {
    const n = new Node();
    nodes.push(n);
    return n;
  };
  const ctx = {
    sampleRate: 44100,
    currentTime: 0,
    destination: new Node(),
    createGain: make,
    createStereoPanner: make,
    createBufferSource: make,
    createBiquadFilter: make,
    createDynamicsCompressor: make,
    createWaveShaper: make,
    createBuffer: (_c: number, length: number, rate: number) => ({ length, duration: length / rate, getChannelData: () => new Float32Array(length) }),
  };
  /** Every node a signal starting at `from` passes through. */
  const downstream = (from: Node): Set<Node> => {
    const seen = new Set<Node>();
    const walk = (n: Node) => {
      for (const o of n.out) if (!seen.has(o)) (seen.add(o), walk(o));
    };
    walk(from);
    return seen;
  };
  return { ctx: ctx as unknown as BaseAudioContext, nodes, downstream };
}

describe('the menu sounds in the mixer', () => {
  it('go through the match volume and the mute, but not through the match scene, so a pause does not silence its own menu', () => {
    const { ctx, nodes, downstream } = stubContext();
    const mixer = new Mixer(ctx, () => 0.5);
    for (const k of ['move', 'ok', 'back'] as const) expect(mixer.has(`ui-${k}`)).toBe(true);
    mixer.setScene('paused');
    mixer.setVolumes(0.5, 0.5, false);
    const before = nodes.length;
    mixer.ui('ok');
    const made = nodes.slice(before);
    const source = made.find((n) => n.started.length > 0)!;
    expect(source.started).toEqual([0]);
    const path = downstream(source);
    // the first six nodes are the desk's gains, in the order the mixer makes them: crowd volume, match volume, crowd scene, match scene, ui bus, master
    const [, matchVolume, , matchScene, uiBus, master] = nodes;
    if (!matchVolume || !matchScene || !uiBus || !master) throw new Error('the desk was not built');
    expect(path.has(uiBus)).toBe(true);
    expect(path.has(matchVolume)).toBe(true);
    expect(path.has(master)).toBe(true);
    expect(path.has(matchScene)).toBe(false);
    // and its level is the soft one from the mapping
    const voice = made.find((n) => n.gain.value === UI_GAINS.ok);
    expect(voice).toBeTruthy();
    expect(matchScene.gain.value).toBe(0); // the paused scene silenced the match, and the menu sound is not in it
  });
});
