/**
 * No zoom, no scroll, no selection, no menu, ever; and if Safari restores an old zoom, force it back or say how to undo it.
 * Tested on the owner's iPhone 11 in the first phone test.
 */
const DOUBLE_TAP_MS = 350;

let zoomed = false;
/** True while the "screen is zoomed" message is up. */
export const isZoomed = (): boolean => zoomed;
let zoomTimer: number | undefined;
let lastHeal = -Infinity;
/** Meta rewrites in this zoom episode; capped so a stuck offset cannot make the page rewrite its meta for ever. */
let healAttempts = 0;
const MAX_HEALS = 3;

function setZoomMessage(on: boolean): void {
  zoomed = on;
  document.getElementById('zoomMsg')!.classList.toggle('on', on);
}

/** Rewrite the viewport meta (a `maximum-scale=1` variant, then back) so Safari snaps back to scale 1. */
function healViewport(): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta) return;
  const original = meta.content;
  meta.content = 'width=device-width, initial-scale=1.0, minimum-scale=1.0, maximum-scale=1.0, viewport-fit=cover';
  window.setTimeout(() => {
    meta.content = original;
  }, 80);
}

/**
 * Safari keeps a zoom even after a refresh. If the visual viewport is scaled (or shifted), force it back to scale 1.
 * If it is still scaled 300 ms later, tell him how to pinch out.
 */
function checkZoom(): void {
  const vv = window.visualViewport;
  if (!vv) return;
  const scaled = vv.scale > 1.01;
  const shifted = Math.abs(vv.offsetLeft) > 0.5 || Math.abs(vv.offsetTop) > 0.5;
  if (!scaled && !shifted) healAttempts = 0;
  if (!scaled) {
    if (zoomTimer !== undefined) {
      clearTimeout(zoomTimer);
      zoomTimer = undefined;
    }
    if (zoomed) setZoomMessage(false);
  }
  // A shifted viewport with the keyboard open on the room input is normal: leave it alone.
  const typing = document.activeElement instanceof HTMLInputElement;
  if (!scaled && !(shifted && !typing)) return;
  const now = performance.now();
  // While the message is up he is pinching: do not fight his fingers with another rewrite.
  if (!zoomed && now - lastHeal > 250 && healAttempts < MAX_HEALS) {
    lastHeal = now;
    healAttempts++;
    healViewport();
    window.scrollTo(0, 0);
  }
  if (scaled && zoomTimer === undefined && !zoomed) {
    zoomTimer = window.setTimeout(() => {
      zoomTimer = undefined;
      const v = window.visualViewport;
      if (v && v.scale > 1.01) setZoomMessage(true);
    }, 300);
  }
}

/** `inPlay`: is the play screen up? There every touch is the game's. */
export function setupZoomGuard(inPlay: () => boolean): void {
  let lastTouchEnd = -Infinity;
  const inText = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA');
  const inSettings = (t: EventTarget | null) => t instanceof Element && t.closest('#settings') !== null;

  // While the "screen is zoomed" message shows, every guard steps aside so a pinch can undo the zoom.
  for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(ev, (e) => {
      if (!zoomed) e.preventDefault();
    });
  }
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('dragstart', (e) => e.preventDefault());
  // a long press in Safari can still start a selection (and its magnifier) on text that says it cannot be selected
  document.addEventListener('selectstart', (e) => {
    if (!inText(e.target)) e.preventDefault();
  });
  document.addEventListener('dblclick', (e) => e.preventDefault());
  // Non-passive touchstart: on the play screen, and on any screen when more than one finger is down.
  // Pointer events still fire; `click` does not, so the play screen's controls use pointerup.
  document.addEventListener(
    'touchstart',
    (e) => {
      if (zoomed || !e.cancelable) return;
      if (e.touches.length > 1 || (inPlay() && !inSettings(e.target))) e.preventDefault();
    },
    { passive: false },
  );
  // A second tap within 350 ms is a double-tap zoom: cancel it (not in text inputs).
  document.addEventListener(
    'touchend',
    (e) => {
      const now = performance.now();
      if (!zoomed && e.cancelable && !inText(e.target) && now - lastTouchEnd < DOUBLE_TAP_MS) e.preventDefault();
      lastTouchEnd = now;
    },
    { passive: false },
  );
  // No page scroll, except inside the settings panel.
  document.addEventListener(
    'touchmove',
    (e) => {
      if (zoomed) return;
      if (!inSettings(e.target)) e.preventDefault();
    },
    { passive: false },
  );

  const vv = window.visualViewport;
  vv?.addEventListener('resize', checkZoom);
  vv?.addEventListener('scroll', checkZoom);
  window.addEventListener('pageshow', checkZoom);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkZoom();
  });
  checkZoom(); // Safari restores the old zoom after a refresh
}
