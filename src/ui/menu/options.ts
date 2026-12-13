/**
 * The player's choices, remembered between visits: the last teams, the match settings, the display settings, and whether he has had the
 * lesson. Pure apart from `OptionsStore`, which is handed the browser's storage (and works without one: private browsing).
 * The graphics level is not here: src/ui/graphics.ts keeps its own.
 */
import type { Difficulty } from '../../sim/ai';
import { detectLang, type Lang } from '../lang';
import type { HalfMinutes } from '../../sim/match';
import { CAMERA_ANGLES, nextAngle, type CameraAngle } from '../../render/camera-angles';

export type Zoom = 'near' | 'normal' | 'far';
export type KitSide = 'home' | 'away';

export interface Options {
  /** The language of the menus, the match display and the phones. The first visit follows the browser (`detectLang`). */
  lang: Lang;
  half: HalfMinutes;
  difficulty: Difficulty;
  kit: KitSide;
  /** The ids of the last two teams, null before the first choice. */
  home: string | null;
  away: string | null;
  zoom: Zoom;
  /** The match camera's angle (src/render/camera-rig.ts): TV, TV Close, Wide, High, End to End. */
  camera: CameraAngle;
  showFps: boolean;
  /** The small reminder of the buttons during a match. */
  hints: boolean;
  reducedMotion: boolean;
  safeMarkers: boolean;
  bigHud: boolean;
  /** He has done (or skipped) the lesson: it is not offered again by itself. */
  learned: boolean;
  /** What he played with last. A returning keyboard player goes straight to the main menu. */
  lastInput: 'keyboard' | 'phone' | null;
}

/**
 * A new player starts on Easy: the first match should be won, or nearly. The Quick match card says so, and Settings changes it.
 * (The address keeps its own default, Normal: see src/host/main.ts.)
 */
export const DEFAULTS: Readonly<Options> = {
  lang: 'en',
  half: 5,
  difficulty: 'easy',
  kit: 'home',
  home: null,
  away: null,
  zoom: 'normal',
  camera: 'tv',
  showFps: false,
  hints: true,
  reducedMotion: false,
  safeMarkers: false,
  bigHud: false,
  learned: false,
  lastInput: null,
};

/** What each choice may be, as the text the menus pass around. The first is not the default, only the first on screen. */
export const CHOICES = {
  lang: ['en', 'ar'],
  half: ['3', '5', '8'],
  difficulty: ['easy', 'normal', 'hard', 'legend'],
  kit: ['home', 'away'],
  zoom: ['near', 'normal', 'far'],
  camera: CAMERA_ANGLES,
  showFps: ['off', 'on'],
  hints: ['off', 'on'],
  reducedMotion: ['off', 'on'],
  safeMarkers: ['off', 'on'],
  bigHud: ['off', 'on'],
} as const satisfies Partial<Record<keyof Options, readonly string[]>>;
export type ChoiceId = keyof typeof CHOICES;

export const isChoice = (id: string): id is ChoiceId => Object.hasOwn(CHOICES, id);

/** The current value of a choice as its text. */
export function choiceValue(o: Options, id: ChoiceId): string {
  const v = o[id];
  return typeof v === 'boolean' ? (v ? 'on' : 'off') : String(v);
}

/** The options with one choice changed. An unknown value changes nothing. */
export function withChoice(o: Options, id: ChoiceId, value: string): Options {
  if (!(CHOICES[id] as readonly string[]).includes(value)) return o;
  const was = o[id];
  const now = typeof was === 'boolean' ? value === 'on' : typeof was === 'number' ? Number(value) : value;
  return { ...o, [id]: now };
}

/**
 * Reads a stored text. Anything missing, old or damaged falls back to its default, one field at a time. A language that was never chosen
 * is the browser's (`languages` is `navigator.languages`; the tests hand in their own).
 */
export function parseOptions(raw: string | null, languages?: readonly string[]): Options {
  let o: Options = { ...DEFAULTS, lang: detectLang(languages) };
  let data: unknown;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    return o;
  }
  if (typeof data !== 'object' || data === null) return o;
  const d = data as Record<string, unknown>;
  for (const id of Object.keys(CHOICES) as ChoiceId[]) {
    const v = d[id];
    if (typeof v !== typeof DEFAULTS[id]) continue;
    o = withChoice(o, id, typeof v === 'boolean' ? (v ? 'on' : 'off') : String(v));
  }
  if (typeof d.home === 'string') o.home = d.home;
  if (typeof d.away === 'string') o.away = d.away;
  if (typeof d.learned === 'boolean') o.learned = d.learned;
  if (d.lastInput === 'keyboard' || d.lastInput === 'phone') o.lastInput = d.lastInput;
  return o;
}

export const OPTIONS_KEY = 'shoot-habibi.options';

export class OptionsStore {
  constructor(
    private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null,
    /** The browser's languages in order of preference, for a first visit. */
    private readonly languages: readonly string[] = [],
  ) {}

  load(): Options {
    try {
      return parseOptions(this.storage?.getItem(OPTIONS_KEY) ?? null, this.languages);
    } catch {
      return { ...DEFAULTS, lang: detectLang(this.languages) };
    }
  }

  save(o: Options): void {
    try {
      this.storage?.setItem(OPTIONS_KEY, JSON.stringify(o));
    } catch {
      // private browsing: the choices last for this visit
    }
  }
}

/** The options with the camera turned to its next angle (the V key, a controller's View button). */
export function withNextCamera(o: Options): Options {
  return { ...o, camera: nextAngle(o.camera) };
}
