/**
 * The sound of the match, as the host page uses it: give it every simulation step (`step`, or `practice`) and every drawn frame (`frame`).
 * It only ever reads the match. Whatever goes wrong with sound (blocked by the browser, a file that does not arrive, no audio device), the
 * game goes on without it.
 *
 *   const sound = new GameSound({ lobby: element });
 *   sound.step(match, now);          // after every match.step
 *   sound.frame(now, { ... });       // once per animation frame, also while the match is paused or held
 *   sound.setScene('replay');        // 'live' | 'replay' | 'paused', for a replay; a pause of the match is seen by `frame`
 */
import type { Match } from '../sim/match';
import type { World } from '../sim/world';
import { SoundChip, SoundRow } from './controls';
import { BallEar, MatchEar, type Cue } from './ear';
import { CALM, Mood, whileHeld } from './excitement';
import { FILES, soundUrl } from './files';
import { Mixer, type Place, type Scene } from './mixer';
import { loadSettings, saveSettings, type SoundSettings } from './settings';
import type { UiSound } from './synth';
import { t } from '../ui/menu/texts';

export interface FrameState {
  /** The match has kicked off, or somebody plays on the practice pitch (the lobby is closed). */
  playing: boolean;
  paused: boolean;
  /** There is a crowd: a match, not the empty practice pitch. */
  crowd: boolean;
}

export interface SoundOptions {
  /** Where the lobby's volume row goes. */
  lobby: HTMLElement | null;
  /** Where the ball is on the screen, or null when nothing is drawn. Only asked when something is heard. */
  place?: () => Place | null;
}

/** Simulation time may run ahead of real time by this much (s) before its events are taken for a fast-forward and not played. */
const MAX_LEAD = 0.8;

export class GameSound {
  private readonly settings: SoundSettings = loadSettings();
  private readonly rows: SoundRow[] = [];
  private readonly chip: SoundChip;
  private ctx: AudioContext | null = null;
  private mixer: Mixer | null = null;
  /** Files fetched before the context exists wait here (a browser gives no context to a page nobody has touched). */
  private fetched: Array<{ name: string; data: ArrayBuffer }> = [];
  private loading = false;
  private framesSeen = 0;
  private broken = false;

  private match: Match | null = null;
  private ear: MatchEar | null = null;
  private world: World | null = null;
  private ball: BallEar | null = null;

  private readonly mood = new Mood();
  private wanted: 'live' | 'replay' | 'paused' = 'live';
  private scene: Scene | '' = '';
  private lastFrame = 0;
  private lastStep = -Infinity;
  private lead = 0;
  private asked = -Infinity;
  private lastUi: { kind: UiSound | ''; at: number } = { kind: '', at: -Infinity };

  constructor(private readonly opts: SoundOptions) {
    this.chip = new SoundChip(() => this.unlock());
    opts.lobby?.append(this.row());
    const touch = () => this.unlock();
    // any click or key on the page is the permission the browser waits for
    for (const type of ['pointerup', 'click', 'keydown', 'touchend'] as const) window.addEventListener(type, touch, { capture: true, passive: true });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyM' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
        this.change({ muted: !this.settings.muted });
        this.chip.say(this.settings.muted ? t.sound.off : t.sound.on, performance.now());
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) void this.ctx?.suspend().catch(() => undefined);
      else void this.ctx?.resume().catch(() => undefined);
    });
  }

  /** A volume row for a menu (the pause menu asks for one). */
  row(): HTMLElement {
    const r = new SoundRow((s) => this.change(s));
    r.show(this.settings);
    this.rows.push(r);
    return r.el;
  }

  /** A menu sound: soft, on the match volume, and silent while the browser still blocks sound (the first key press is what unblocks it). */
  ui(kind: UiSound): void {
    this.safely(() => {
      if (!this.mixer || this.ctx?.state !== 'running') return;
      const now = performance.now();
      // a held arrow key repeats: one sound per 45 ms at most, never a buzz
      if (kind === this.lastUi.kind && now - this.lastUi.at < 45) return;
      this.lastUi = { kind, at: now };
      this.mixer.ui(kind);
    });
  }

  setScene(scene: 'live' | 'replay' | 'paused'): void {
    this.wanted = scene;
  }

  private change(s: Partial<SoundSettings>): void {
    Object.assign(this.settings, s);
    saveSettings(this.settings);
    for (const r of this.rows) r.show(this.settings);
    this.mixer?.setVolumes(this.settings.crowd, this.settings.match, this.settings.muted);
  }

  // ------------------------------------------------------------------ listening

  /** After every step of a match. */
  step(match: Match, nowMs: number): void {
    this.safely(() => {
      if (match !== this.match || !this.ear) {
        this.match = match;
        // built after the first step of a match, the ear would miss the opening whistle: `watch` is called when the match is made
        this.ear = new MatchEar(match);
      }
      this.hear(this.ear.observe(match), nowMs);
    });
  }

  /** A new match stands ready: the ear is there before its first step. */
  watch(match: Match): void {
    this.safely(() => {
      this.match = match;
      this.ear = new MatchEar(match);
    });
  }

  /** After every step of the practice pitch: the ball, the goal and the net, no referee and no crowd. */
  practice(world: World, nowMs: number): void {
    this.safely(() => {
      if (world !== this.world || !this.ball) {
        this.world = world;
        this.ball = new BallEar(world);
      }
      this.hear(this.ball.observe(world), nowMs);
    });
  }

  private hear(cues: readonly Cue[], nowMs: number): void {
    // steps that come much faster than real time are a test or a catch-up, not play
    const gap = (nowMs - this.lastStep) / 1000;
    this.lead = Math.max(0, this.lead - Math.max(0, Number.isFinite(gap) ? gap : 10)) + 1 / 60;
    this.lastStep = nowMs;
    if (cues.length === 0 || this.lead > MAX_LEAD) return;
    if (!this.mixer || this.ctx?.state !== 'running') return;
    for (const c of cues) {
      let place: Place = { pan: 0, far: 0.4 };
      if (c.kind !== 'crowd') {
        const b = this.match && this.ear ? this.match.world.ball : this.world?.ball;
        const x = 'x' in c ? c.x : (b?.x ?? 0);
        const y = 'y' in c ? c.y : (b?.y ?? 0);
        place = this.opts.place?.() ?? { pan: x / 70, far: 0.5 + y / 70 };
        place = { pan: Math.max(-1, Math.min(1, place.pan)) * 0.5, far: Math.max(0, Math.min(1, place.far)) };
      }
      this.mixer.cue(c, place);
    }
  }

  // ------------------------------------------------------------------ every frame, in real time

  frame(nowMs: number, s: FrameState): void {
    this.safely(() => {
      const dt = Math.min(0.25, Math.max(0, (nowMs - this.lastFrame) / 1000));
      this.lastFrame = nowMs;
      // the files wait until the pitch has been drawn a few times: never ahead of the game
      if (++this.framesSeen === 20) void this.load();

      const on = this.ctx?.state === 'running';
      if (s.playing && !s.paused && !this.settings.muted && !on) {
        // started from a phone: some browsers allow sound anyway, so try; if not, ask politely
        if (!this.ctx) this.unlock();
        if (this.asked === -Infinity) this.asked = nowMs;
        this.chip.ask(nowMs - this.asked > 700 && this.ctx?.state !== 'running', nowMs);
      } else {
        this.chip.ask(false, nowMs);
        if (on) this.asked = -Infinity;
      }

      const held = (nowMs - this.lastStep) / 1000;
      const target = s.playing && this.ear && s.crowd ? whileHeld(this.ear.target, s.paused ? 0 : held) : CALM;
      const mood = this.mood.tick(target, dt);
      if (!this.mixer || !on) return;
      const scene: Scene = s.paused || this.wanted === 'paused' ? 'paused' : !s.playing ? 'lobby' : this.wanted;
      const key = s.crowd ? scene : '';
      if (key !== this.scene) {
        this.scene = key;
        this.mixer.setScene(scene);
        if (!s.crowd) this.mixer.emptyStands();
      }
      this.mixer.setMood(mood);
    });
  }

  /** What is going on, for the headless check. */
  state() {
    return { context: this.ctx?.state ?? 'none', scene: this.scene, mood: this.mood.value, files: FILES.filter((f) => this.mixer?.has(f.name)).length, settings: { ...this.settings }, broken: this.broken };
  }

  // ------------------------------------------------------------------ the browser

  private unlock(): void {
    this.safely(() => {
      if (document.hidden) return;
      if (!this.ctx) {
        const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        this.ctx = new Ctor();
        // the made sounds are worked out one at a time after the click, so the click (often the kick-off itself) never stutters
        this.mixer = new Mixer(this.ctx, Math.random, (work) => setTimeout(() => this.safely(work), 0));
        this.mixer.setVolumes(this.settings.crowd, this.settings.match, this.settings.muted);
        for (const f of this.fetched.splice(0)) this.decode(f.name, f.data);
      }
      if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => undefined);
    });
  }

  private decode(name: string, data: ArrayBuffer): void {
    this.ctx?.decodeAudioData(data).then(
      (b) => this.safely(() => this.mixer?.addBuffer(name, b)),
      () => console.warn(`sound: ${name} could not be read, the match goes on without it`),
    );
  }

  /** One file after the other, so the sound never competes with the game for the line. */
  private async load(): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    for (const { name } of FILES) {
      try {
        const r = await fetch(soundUrl(name, import.meta.env.BASE_URL), { priority: 'low' } as RequestInit);
        if (!r.ok) throw new Error(String(r.status));
        const data = await r.arrayBuffer();
        if (this.ctx) this.decode(name, data);
        else this.fetched.push({ name, data });
      } catch {
        console.warn(`sound: ${name} did not arrive, the match goes on without it`);
      }
    }
  }

  /** Sound is never worth a broken match: the first error switches it off and the game does not notice. */
  private safely(f: () => void): void {
    if (this.broken) return;
    try {
      f();
    } catch (err) {
      this.broken = true;
      console.warn('sound is off:', err);
    }
  }
}
