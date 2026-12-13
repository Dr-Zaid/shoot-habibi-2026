/**
 * The language of the game: English or Arabic. Pure (no page, no storage): the host page keeps it in the options (src/ui/menu/options.ts)
 * and the phone keeps its own copy (src/pad/words.ts). The words themselves are in src/ui/menu/texts.ts (the computer) and src/pad/words.ts
 * (the phone).
 */
export type Lang = 'en' | 'ar';
export const LANGS: readonly Lang[] = ['en', 'ar'];

export const isLang = (v: unknown): v is Lang => v === 'en' || v === 'ar';

/** Arabic is written right to left. */
export const isRtl = (lang: Lang): boolean => lang === 'ar';

/**
 * The first visit follows the browser's own order of languages (`navigator.languages`): the first one that is Arabic or English decides, so
 * `['ar-IQ', 'en-US']` is Arabic, `['fr', 'ar']` is Arabic (French is not here, so the next is looked at) and anything else is English.
 */
export function detectLang(languages: readonly string[] | undefined): Lang {
  for (const l of languages ?? []) {
    const primary = String(l).toLowerCase().split(/[-_]/)[0];
    if (primary === 'ar') return 'ar';
    if (primary === 'en') return 'en';
  }
  return 'en';
}

/**
 * The language now, for the pieces of the page that are not redrawn from the menus (the sound chip, the phone feed). The menus read their own
 * copy in `t` (src/ui/menu/texts.ts); `useLang` there sets both.
 */
let current: Lang = 'en';
export const getLang = (): Lang => current;
export function setCurrentLang(lang: Lang): void {
  current = lang;
}
