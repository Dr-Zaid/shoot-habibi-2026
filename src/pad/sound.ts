/**
 * The pad's own sounds, made in code, short and quiet. An iPhone cannot vibrate from a web page, so a press is answered with sound and
 * light; on a phone that can vibrate it gets a short buzz as well.
 */
export type PadSound = 'tick' | 'pass' | 'through' | 'long' | 'shot' | 'press' | 'tackle' | 'slide' | 'switch' | 'help' | 'sweet' | 'goal' | 'card' | 'whistle' | 'ok' | 'back';

const BUZZ: Partial<Record<PadSound, number | number[]>> = {
  tick: 8,
  pass: 14,
  through: 14,
  long: 20,
  shot: 35,
  press: 10,
  tackle: 25,
  slide: [12, 25, 40],
  switch: [8, 30, 8],
  help: [10, 40, 10],
  sweet: 6,
  goal: [60, 50, 60, 50, 220],
  card: 160,
  whistle: 90,
  ok: 10,
  back: 10,
};

export class PadAudio {
  on = true;
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private whoosh: { src: AudioBufferSourceNode; tone: OscillatorNode; gain: GainNode } | null = null;

  /** From a tap. Safari starts sound only then, and stops it after a phone call: so every lifted thumb asks again, which costs nothing. */
  wake(): void {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      const c = (this.ctx = new Ctor({ latencyHint: 'interactive' }));
      this.out = c.createGain();
      this.out.gain.value = 0.5;
      this.out.connect(c.destination);
      const len = c.sampleRate;
      this.noise = c.createBuffer(1, len, c.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
  }

  /** `power` 0..1: how long the button was held. */
  play(s: PadSound, power = 0): void {
    if (!this.on) return;
    const buzz = BUZZ[s];
    if (buzz !== undefined) navigator.vibrate?.(s === 'shot' ? Math.round(15 + 35 * power) : buzz);
    if (!this.ctx || this.ctx.state !== 'running') return;
    switch (s) {
      case 'tick':
        return this.tone(1050, 700, 0.018, 0.1);
      case 'pass':
        this.tone(185 + 40 * power, 62, 0.1, 0.55);
        return this.hiss(900, 300, 0.035, 0.16);
      case 'through':
        this.tone(230, 88, 0.11, 0.45);
        return this.hiss(1400, 3400, 0.13, 0.08, 0.02);
      case 'long':
        this.tone(150, 48, 0.15, 0.6);
        return this.hiss(700, 2200, 0.2, 0.08, 0.03);
      case 'shot':
        this.tone(210, 42, 0.16, 0.6 + 0.35 * power);
        this.hiss(5200, 1200, 0.05, 0.3 + 0.35 * power);
        return this.hiss(900, 220, 0.14, 0.14);
      case 'press':
        return this.tone(130, 95, 0.07, 0.4);
      case 'tackle':
        this.tone(125, 45, 0.12, 0.7);
        return this.hiss(420, 160, 0.07, 0.3);
      case 'slide':
        this.hiss(2600, 420, 0.34, 0.24, 0.02);
        return this.tone(105, 40, 0.16, 0.5);
      case 'switch':
        this.tone(620, 620, 0.028, 0.16);
        return this.tone(930, 930, 0.035, 0.16, 0.05);
      case 'help':
        this.tone(440, 440, 0.06, 0.18);
        return this.tone(330, 330, 0.09, 0.18, 0.08);
      case 'sweet':
        return this.tone(1560, 1560, 0.04, 0.09);
      case 'goal':
        [392, 523, 659, 784].forEach((f, i) => this.tone(f, f, i === 3 ? 0.5 : 0.13, 0.2, i * 0.11, 'triangle'));
        return this.hiss(700, 1500, 0.9, 0.1, 0.25);
      case 'card':
        this.tone(220, 208, 0.3, 0.25, 0, 'triangle');
        return this.tone(165, 155, 0.4, 0.25, 0.2, 'triangle');
      case 'whistle':
        this.tone(2300, 2250, 0.16, 0.07);
        return this.tone(2300, 2200, 0.34, 0.07, 0.24);
      case 'ok':
        return this.tone(520, 780, 0.06, 0.2);
      case 'back':
        return this.tone(520, 340, 0.07, 0.2);
    }
  }

  /** The shot is charging: a rising whoosh of `ms`, quiet at first so a quick tap does not start it. */
  charge(ms: number): void {
    this.stopCharge();
    if (!this.on || !this.ctx || !this.out || this.ctx.state !== 'running') return;
    const c = this.ctx;
    const t = c.currentTime;
    const end = t + ms / 1000;
    const gain = c.createGain();
    gain.gain.setValueAtTime(0.0001, t + 0.07);
    gain.gain.exponentialRampToValueAtTime(0.16, end);
    const band = c.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 2.5;
    band.frequency.setValueAtTime(260, t);
    band.frequency.exponentialRampToValueAtTime(2400, end);
    const src = c.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const tone = c.createOscillator();
    tone.type = 'triangle';
    tone.frequency.setValueAtTime(90, t);
    tone.frequency.exponentialRampToValueAtTime(330, end);
    src.connect(band).connect(gain);
    tone.connect(gain);
    gain.connect(this.out);
    src.start(t);
    tone.start(t);
    this.whoosh = { src, tone, gain };
  }

  stopCharge(): void {
    const w = this.whoosh;
    if (!w || !this.ctx) return;
    this.whoosh = null;
    const t = this.ctx.currentTime;
    w.gain.gain.cancelScheduledValues(t);
    w.gain.gain.setTargetAtTime(0, t, 0.012);
    w.src.stop(t + 0.08);
    w.tone.stop(t + 0.08);
  }

  /** For the headless check: whether the whoosh is running. */
  get charging(): boolean {
    return this.whoosh !== null;
  }

  private tone(from: number, to: number, secs: number, vol: number, wait = 0, type: OscillatorType = 'sine'): void {
    const c = this.ctx!;
    const t = c.currentTime + wait;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(from, t);
    if (to !== from) o.frequency.exponentialRampToValueAtTime(to, t + secs);
    this.shape(o, t, secs, vol);
  }

  private hiss(from: number, to: number, secs: number, vol: number, attack = 0.002): void {
    const c = this.ctx!;
    const t = c.currentTime;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 0.8;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + secs);
    src.connect(f);
    this.shape(f, t, secs, vol, attack, src);
  }

  private shape(last: AudioNode, t: number, secs: number, vol: number, attack = 0.003, src = last as AudioScheduledSourceNode): void {
    const g = this.ctx!.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + secs + attack);
    last.connect(g).connect(this.out!);
    src.start(t);
    src.stop(t + secs + attack + 0.02);
  }
}
