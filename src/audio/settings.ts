/** The sound settings, remembered between visits. */
export interface SoundSettings {
  /** Slider positions, 0..1. */
  crowd: number;
  match: number;
  muted: boolean;
}
/** Quiet on purpose: the first sound a person hears must not startle anyone. */
export const DEFAULTS: Readonly<SoundSettings> = { crowd: 0.65, match: 0.75, muted: false };
const KEY = 'shoot-habibi.sound';

/** Reads what was stored; anything missing or odd becomes the default. */
export function parseSettings(text: string | null): SoundSettings {
  let v: Partial<Record<keyof SoundSettings, unknown>> = {};
  try {
    const parsed: unknown = JSON.parse(text ?? '{}');
    if (parsed && typeof parsed === 'object') v = parsed;
  } catch {
    // damaged: start again from the defaults
  }
  const level = (x: unknown, d: number) => (typeof x === 'number' && x >= 0 && x <= 1 ? x : d);
  return { crowd: level(v.crowd, DEFAULTS.crowd), match: level(v.match, DEFAULTS.match), muted: v.muted === true };
}

export function loadSettings(): SoundSettings {
  try {
    return parseSettings(localStorage.getItem(KEY));
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s: SoundSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // private browsing may refuse: the choice then lasts for this page
  }
}
