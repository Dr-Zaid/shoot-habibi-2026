/**
 * The mixing desk, in WebAudio. Two groups, the crowd and the match, each with its own volume; then a compressor that leans on the loud
 * moments and a hard ceiling at -1 dBFS, so nothing can clip however much happens at once.
 *
 * Everything is placed at an explicit time on the context's clock and the context is handed in, so the same desk plays live and renders to a
 * file for the checks (tools/sound-check.mjs).
 */
import type { Cue } from './ear';
import { whistleRank } from './ear';
import { bedGains } from './excitement';
import { FILES, LOOP_FROM } from './files';
import { Picker, UI_GAINS, WHISTLES, frameVoice, fromDb, kickVoice, netVoice, reactionParts, tapVoice, volumeGain, type Voice } from './mapping';
import { makeFrame, makeKick, makeNet, makeTap, makeUi, type UiSound } from './synth';

export type Scene = 'lobby' | 'live' | 'replay' | 'paused';

/** The level of the two groups in each scene. A pause keeps the ground there, far away, and stops the rest. */
export const SCENES: Record<Scene, { crowd: number; match: number }> = {
  lobby: { crowd: 0.35, match: 1 },
  live: { crowd: 1, match: 1 },
  replay: { crowd: 0.8, match: 1 },
  paused: { crowd: 0.22, match: 0 },
};

/** Where a sound is on the screen: -1 left to 1 right, and 0 near to 1 far. */
export interface Place {
  pan: number;
  far: number;
}

const CEILING = fromDb(-1);
const BEDS = [
  ['bed-murmur', 'murmur'],
  ['bed-stadium', 'stadium'],
  ['bed-lively', 'lively'],
] as const;

interface Playing {
  src: AudioBufferSourceNode;
  out: GainNode;
  start: number;
  end: number;
}

export class Mixer {
  private readonly crowdVolume: GainNode;
  private readonly matchVolume: GainNode;
  private readonly crowdScene: GainNode;
  private readonly matchScene: GainNode;
  /** The menu sounds: on the match volume and the mute, but outside the scenes, so a pause (which silences the match) does not silence its own menu. */
  private readonly uiBus: GainNode;
  private readonly master: GainNode;
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly beds = new Map<string, GainNode>();
  private readonly picker: Picker;
  private oohs: Playing[] = [];
  private matchVoices: Playing[] = [];
  private whistle: { until: number; rank: number; voices: Playing[] } | null = null;

  constructor(
    readonly ctx: BaseAudioContext,
    private readonly rand: () => number = Math.random,
    /** How the made sounds get their turn: at once (a render), or one by one between frames (the page). */
    later: (work: () => void) => void = (work) => work(),
  ) {
    this.picker = new Picker(rand);
    const gain = (v = 1) => {
      const g = ctx.createGain();
      g.gain.value = v;
      return g;
    };
    this.crowdVolume = gain(0);
    this.matchVolume = gain(0);
    this.crowdScene = gain(0);
    this.matchScene = gain();
    this.uiBus = gain();
    this.master = gain();
    const squeeze = ctx.createDynamicsCompressor();
    squeeze.threshold.value = -15;
    squeeze.knee.value = 10;
    squeeze.ratio.value = 4;
    squeeze.attack.value = 0.004;
    squeeze.release.value = 0.25;
    // the compressor turns its result up by itself (every browser does); this takes that back
    const makeUp = gain(fromDb(-3));
    const ceiling = ctx.createWaveShaper();
    ceiling.curve = ceilingCurve();
    this.crowdScene.connect(this.crowdVolume).connect(this.master);
    this.matchScene.connect(this.matchVolume).connect(this.master);
    this.uiBus.connect(this.matchVolume);
    this.master.connect(squeeze).connect(makeUp).connect(ceiling).connect(ctx.destination);
    this.makeSounds(later);
  }

  private makeSounds(later: (work: () => void) => void): void {
    const rate = this.ctx.sampleRate;
    const put = (name: string, make: () => Float32Array) =>
      later(() => {
        const data = make();
        const b = this.ctx.createBuffer(1, data.length, rate);
        b.getChannelData(0).set(data);
        this.buffers.set(name, b);
      });
    for (let i = 0; i < 4; i++) {
      put(`pass-${i}`, () => makeKick(rate, i, 0.15));
      put(`strike-${i}`, () => makeKick(rate, i + 10, 0.9));
    }
    for (const kind of ['move', 'ok', 'back'] as const) put(`ui-${kind}`, () => makeUi(rate, kind));
    for (let i = 0; i < 3; i++) {
      put(`tap-${i}`, () => makeTap(rate, i));
      put(`post-${i}`, () => makeFrame(rate, i, 'post'));
      put(`bar-${i}`, () => makeFrame(rate, i, 'bar'));
      put(`net-${i}`, () => makeNet(rate, i));
    }
  }

  has(name: string): boolean {
    return this.buffers.has(name);
  }

  /** A recorded sound has arrived. A crowd loop starts at once, silent; `mood` brings it up. */
  addBuffer(name: string, buffer: AudioBuffer): void {
    this.buffers.set(name, buffer);
    const loop = FILES.find((f) => f.name === name)?.loop;
    if (!loop || this.beds.has(name) || buffer.duration < LOOP_FROM + loop) return;
    closeLoop(buffer, loop);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.loopStart = LOOP_FROM;
    src.loopEnd = LOOP_FROM + loop;
    const g = this.ctx.createGain();
    g.gain.value = 0;
    src.connect(g).connect(this.crowdScene);
    src.start(this.ctx.currentTime, LOOP_FROM + this.rand() * loop);
    this.beds.set(name, g);
  }

  /** The crowd's mood (0..1) from time `at` on. Called many times a second; every change is a glide. */
  setMood(mood: number, at = this.ctx.currentTime): void {
    const g = bedGains(mood);
    for (const [name, key] of BEDS) this.beds.get(name)?.gain.setTargetAtTime(g[key], at, 0.12);
  }

  setScene(scene: Scene, at = this.ctx.currentTime): void {
    const s = SCENES[scene];
    this.crowdScene.gain.setTargetAtTime(s.crowd, at, scene === 'paused' ? 0.18 : 0.8);
    this.matchScene.gain.setTargetAtTime(s.match, at, 0.02);
    if (scene === 'paused') {
      for (const v of this.matchVoices) stop(v, at, 0.05);
      this.matchVoices = [];
      this.whistle = null;
    }
  }

  /** The practice pitch: nobody in the stands. */
  emptyStands(at = this.ctx.currentTime): void {
    this.crowdScene.gain.cancelScheduledValues(at);
    this.crowdScene.gain.setTargetAtTime(0, at, 0.5);
  }

  setVolumes(crowd: number, match: number, muted: boolean, at = this.ctx.currentTime): void {
    this.crowdVolume.gain.setTargetAtTime(volumeGain(crowd), at, 0.06);
    this.matchVolume.gain.setTargetAtTime(volumeGain(match), at, 0.06);
    this.master.gain.setTargetAtTime(muted ? 0 : 1, at, 0.03);
  }

  /** A menu sound (a move, an OK, a Back), now. */
  ui(kind: UiSound, at = this.ctx.currentTime): void {
    this.play(`ui-${kind}`, { at, gain: UI_GAINS[kind], pan: 0, rate: 1, to: this.uiBus });
  }

  /** Plays what the ear heard, at time `at`. */
  cue(c: Cue, place: Place, at = this.ctx.currentTime): void {
    switch (c.kind) {
      case 'kick':
        return this.hit(`${c.style}-`, 4, kickVoice(c.speed, c.style), place, at, 0.07);
      case 'tap':
        return this.hit('tap-', 3, tapVoice(c.speed), place, at, 0.1);
      case 'frame':
        return this.hit(`${c.part}-`, 3, frameVoice(c.speed), place, at, 0.03);
      case 'net':
        return this.hit('net-', 3, netVoice(c.speed), place, at, 0.08);
      case 'whistle':
        return this.blow(c.call, place, at);
      case 'crowd':
        return this.react(c, at);
    }
  }

  /** One of the made sounds: a take that is not the last one, a little higher or lower, as loud and as bright as the contact was hard. */
  private hit(prefix: string, takes: number, v: Voice, place: Place, at: number, pitch: number): void {
    const name = this.picker.pick(Array.from({ length: takes }, (_, i) => prefix + i));
    const tone = this.ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = Math.min(v.bright * (1 - 0.35 * place.far), this.ctx.sampleRate * 0.45);
    tone.Q.value = 0.5;
    const p = this.play(name, { at, gain: v.gain * (1 - 0.3 * place.far) * (0.93 + 0.14 * this.rand()), pan: place.pan, rate: 1 + (this.rand() * 2 - 1) * pitch, to: this.matchScene, through: tone });
    if (p) this.matchVoices.push(p);
  }

  private blow(call: keyof typeof WHISTLES, place: Place, at: number): void {
    const w = WHISTLES[call];
    const rank = whistleRank(call);
    if (this.whistle && at < this.whistle.until) {
      // one referee, one whistle: a weightier decision cuts in, anything else is not blown on top
      if (rank <= this.whistle.rank) return;
      for (const v of this.whistle.voices) stop(v, at, 0.02);
    }
    const voices = w.blasts.flatMap(([t, name]) => this.play(name, { at: at + t, gain: w.gain * (1 - 0.2 * place.far), pan: place.pan * 0.5, rate: 1, to: this.matchScene }) ?? []);
    this.whistle = { until: at + w.seconds, rank, voices };
    this.matchVoices.push(...voices);
  }

  private react(c: Extract<Cue, { kind: 'crowd' }>, at: number): void {
    if (c.reaction === 'goalHome' || c.reaction === 'goalAway') {
      // it went in: the gasp at the post is not finished, or never comes
      for (const v of this.oohs) stop(v, v.start > at ? at : at + c.delay, v.start > at ? 0 : 0.15);
      this.oohs = [];
    }
    for (const part of reactionParts(c)) {
      const p = this.play(this.picker.pick(part.from), {
        at: at + c.delay + (part.late ?? 0),
        gain: part.gain,
        pan: part.corner ? 0.65 : (this.rand() * 2 - 1) * 0.12,
        rate: 0.965 + this.rand() * 0.07,
        to: this.crowdScene,
      });
      if (p && c.reaction === 'ooh') this.oohs = [...this.oohs.filter((v) => v.end > at), p];
    }
  }

  private play(name: string, o: { at: number; gain: number; pan: number; rate: number; to: AudioNode; through?: AudioNode }): Playing | null {
    const buffer = this.buffers.get(name);
    if (!buffer) return null; // not loaded yet, or it failed to load: silence, never a wait
    const { ctx } = this;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = o.rate;
    const out = ctx.createGain();
    out.gain.value = o.gain;
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.max(-1, Math.min(1, o.pan));
    (o.through ? src.connect(o.through) : src).connect(out).connect(pan).connect(o.to);
    src.start(o.at);
    const p = { src, out, start: o.at, end: o.at + buffer.duration / o.rate };
    src.onended = () => {
      pan.disconnect();
      this.matchVoices = this.matchVoices.filter((v) => v !== p);
    };
    return p;
  }
}

/**
 * Makes the jump from the end of a crowd loop back to its start exact. The file repeats itself every `loop` seconds, but MP3 stores the two
 * copies with slightly different small errors; so the last 30 ms before the jump glide over to the copy the jump lands in.
 */
export function closeLoop(buffer: AudioBuffer, loop: number): void {
  const rate = buffer.sampleRate;
  const end = Math.round((LOOP_FROM + loop) * rate);
  const back = Math.round(loop * rate);
  const glide = Math.round(0.03 * rate);
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const x = buffer.getChannelData(ch);
    for (let i = 0; i < glide; i++) {
      const k = end - glide + i;
      const w = (i + 1) / glide;
      x[k] = (x[k] as number) * (1 - w) + (x[k - back] as number) * w;
    }
  }
}

function stop(v: Playing, at: number, fade: number): void {
  if (v.end <= at) return;
  if (fade <= 0 || v.start >= at + fade) {
    v.src.stop(Math.max(at, 0));
    return;
  }
  v.out.gain.setTargetAtTime(0, at, fade / 3);
  v.src.stop(at + fade * 2);
}

/** Straight up to three quarters of the ceiling, then rounded off to it. Input beyond full scale stays at the ceiling too. */
function ceilingCurve(): Float32Array<ArrayBuffer> {
  const n = 8193;
  const c = new Float32Array(n);
  const knee = CEILING * 0.75;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    c[i] = Math.sign(x) * (a <= knee ? a : knee + (CEILING - knee) * Math.tanh((a - knee) / (CEILING - knee)));
  }
  return c;
}
