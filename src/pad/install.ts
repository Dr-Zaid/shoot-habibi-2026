/**
 * Full screen on a phone, by what the phone can do. iPhone Safari has no Fullscreen API for pages: the only full screen there is the
 * Home Screen app ("Add to Home Screen"), which opens with no address bar. Android Chrome has the real API. Pure over the facts it is
 * handed (tests/pad-memory.test.ts); src/pad/main.ts reads them from `navigator` and `window`.
 */
export interface PhoneFacts {
  userAgent: string;
  platform: string;
  maxTouchPoints: number;
  /** `navigator.standalone` (iOS) or `matchMedia('(display-mode: standalone | fullscreen)')`. */
  standalone: boolean;
  /** `document.fullscreenEnabled` (or the prefixed one) and a way to ask for it. */
  canFullscreen: boolean;
}

export const isIos = (f: PhoneFacts): boolean => /iPhone|iPad|iPod/.test(f.userAgent) || (f.platform === 'MacIntel' && f.maxTouchPoints > 1);

/** What the phone should offer for more screen: a button (the API works), a tip (only Add to Home Screen works), or nothing (it is full already). */
export function fullscreenOffer(f: PhoneFacts): 'button' | 'tip' | 'none' {
  if (f.standalone) return 'none';
  // an iPad has the API, an iPhone does not
  if (f.canFullscreen) return 'button';
  return isIos(f) ? 'tip' : 'none';
}

export const TIP_KEY = 'shoothabibi-pad-tip';
