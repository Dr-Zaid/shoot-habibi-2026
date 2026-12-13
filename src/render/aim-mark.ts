/**
 * The aim mark and its hint, over the picture. Page elements made here, so index.html needs nothing: drawn over the 3D they stay sharp at every
 * graphics level and readable over a net, a crowd and any kit (white on a dark edge). Everything is placed from numbers each frame, on the
 * very frame the aim is read, so the mark cannot lag behind the hand. The words for this moment are all in `AIM_TEXT`.
 */
import type { SetPieceView } from './aim';

/** Every text of a penalty and a free kick. */
export const AIM_TEXT = {
  tilt: 'Tilt to aim, hold Shoot, twist to curl',
  keys: 'Arrows to aim, hold K, let go to shoot',
  keeper: 'Tilt left or right to dive as he strikes',
  keeperKeys: 'Left or right to dive as he strikes',
} as const;

export interface MarkPoint {
  /** Pixels from the top left, and how many pixels a metre is there. */
  x: number;
  y: number;
  metre: number;
}

const NS = 'http://www.w3.org/2000/svg';
const STYLE = `
.am-layer { position:fixed; inset:0; width:100%; height:100%; z-index:11; pointer-events:none; overflow:visible; display:none; }
.am-hint { position:fixed; left:50%; bottom:7vh; z-index:12; pointer-events:none; opacity:0; transform:translateX(-50%) skewX(-11deg); white-space:nowrap;
  padding:.62em 1.1em; background:rgba(8,11,16,.78); color:#f3f6ee; border-left:.32em solid var(--am-colour,#5ee08a);
  font:700 clamp(14px,2.3vh,28px)/1.1 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; letter-spacing:.01em; }
.am-hint > b { display:block; transform:skewX(11deg); font-weight:700; }
`;

const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, into: Element): SVGElementTagNameMap[K] => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  into.append(e);
  return e;
};

/** The ring's radius in the drawing's own units; the marks are drawn round (0, 0) and scaled into place. */
const R = 30;
const ROUND = 2 * Math.PI * 41;

export class AimMark {
  private readonly layer: SVGSVGElement;
  private readonly mark: SVGGElement;
  private readonly ring: SVGGElement;
  private readonly sight: SVGCircleElement;
  private readonly dot: SVGCircleElement;
  private readonly power: SVGCircleElement;
  private readonly powerBack: SVGCircleElement;
  private readonly bend: SVGPathElement[];
  private readonly wall: SVGGElement;
  private readonly wallIn: SVGPathElement;
  private readonly hint: HTMLDivElement;
  private readonly words: HTMLElement;
  private shown = 0;
  private curl = 0;
  private struck = 0;
  private hintFor = 0;
  private readonly told = new Set<string>();
  private last: { x: number; y: number; s: number } | null = null;

  constructor() {
    const style = document.createElement('style');
    style.textContent = STYLE;
    document.head.append(style);
    this.layer = document.createElementNS(NS, 'svg');
    this.layer.setAttribute('class', 'am-layer');
    document.body.append(this.layer);

    // where it passes the wall: an open bracket pair, filled in when a man is in its way
    this.wall = el('g', {}, this.layer);
    const bracket = 'M-9,-12 L-16,0 L-9,12 M9,-12 L16,0 L9,12';
    el('path', { d: bracket, fill: 'none', stroke: '#05080c', 'stroke-opacity': 0.7, 'stroke-width': 8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, this.wall);
    this.wallIn = el('path', { d: bracket, fill: 'none', stroke: '#f3f6ee', 'stroke-width': 3.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, this.wall);

    this.mark = el('g', {}, this.layer);
    this.powerBack = el('circle', { r: 41, fill: 'none', stroke: '#05080c', 'stroke-opacity': 0.62, 'stroke-width': 11 }, this.mark);
    this.power = el('circle', { r: 41, fill: 'none', stroke: '#ffd23f', 'stroke-width': 6.5, 'stroke-dasharray': `0 ${ROUND}`, transform: 'rotate(-90)' }, this.mark);
    this.ring = el('g', {}, this.mark);
    const ticks = [0, 90, 180, 270].map((a) => `M${((R - 9) * Math.cos((a * Math.PI) / 180)).toFixed(2)},${((R - 9) * Math.sin((a * Math.PI) / 180)).toFixed(2)} L${((R + 4) * Math.cos((a * Math.PI) / 180)).toFixed(2)},${((R + 4) * Math.sin((a * Math.PI) / 180)).toFixed(2)}`).join(' ');
    el('circle', { r: R, fill: '#05080c', 'fill-opacity': 0.16, stroke: '#05080c', 'stroke-opacity': 0.72, 'stroke-width': 10 }, this.ring);
    el('path', { d: ticks, stroke: '#05080c', 'stroke-opacity': 0.72, 'stroke-width': 9, 'stroke-linecap': 'round' }, this.ring);
    this.sight = el('circle', { r: R, fill: 'none', stroke: '#ffffff', 'stroke-width': 5 }, this.ring);
    el('path', { d: ticks, stroke: '#ffffff', 'stroke-width': 4.4, 'stroke-linecap': 'round' }, this.ring);
    el('circle', { r: 7.5, fill: '#05080c', 'fill-opacity': 0.72 }, this.mark);
    this.dot = el('circle', { r: 4.8, fill: '#5ee08a' }, this.mark);
    // the way a twist bends it: an arrow swung round that side
    const arrow = 'M-34,-50 A62,62 0 0 1 56,-22 M56,-22 L57,-42 M56,-22 L37,-29';
    this.bend = [
      el('path', { d: arrow, fill: 'none', stroke: '#05080c', 'stroke-opacity': 0.7, 'stroke-width': 13, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, this.mark),
      el('path', { d: arrow, fill: 'none', stroke: '#ffffff', 'stroke-width': 6.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, this.mark),
    ];

    this.hint = document.createElement('div');
    this.hint.className = 'am-hint';
    this.words = document.createElement('b');
    this.hint.append(this.words);
    document.body.append(this.hint);
  }

  /**
   * One frame. `near`: how far the low camera is in (0..1). `at` and `wall`: where the two marks are on the screen (null: not to be seen). `colour`: the
   * kicker's. `keys`: the hints speak of the keyboard.
   */
  frame(dt: number, v: SetPieceView | null, near: number, at: MarkPoint | null, wall: MarkPoint | null, colour: string, keys: boolean): void {
    const aim = v?.aim ?? null;
    const live = !!aim && !!at && aim.show !== 'secret' && near > 0.35;
    if (v?.striking && live) this.struck = Math.min(1, this.struck + dt / 0.14);
    else if (live) this.struck = 0;
    const want = live && !v?.striking ? Math.min(1, (near - 0.35) / 0.45) : 0;
    // in with the camera, out in a blink (at the strike it closes on its point)
    this.shown += (want - this.shown) * (1 - Math.exp(-dt * (want > this.shown ? 14 : 18)));
    this.hints(dt, v, near, colour, keys);
    if (this.shown < 0.02 || (!at && !this.last)) {
      this.layer.style.display = 'none';
      this.last = null;
      return;
    }
    this.layer.style.display = 'block';
    const faint = aim?.show === 'faint';
    if (at && aim) {
      // about 45 cm round the point, but never too small to read or so big that it hides the corner
      const size = Math.max(0.5, Math.min(1.25, (at.metre * 0.42) / R)) * (faint ? 0.62 : 1) * Math.max(0.7, Math.min(1.4, window.innerHeight / 900));
      this.last = { x: at.x, y: at.y, s: size };
      const p = aim.charging ? Math.max(0.02, aim.power) : 0;
      this.power.setAttribute('stroke-dasharray', `${(ROUND * p).toFixed(1)} ${ROUND.toFixed(1)}`);
      this.power.setAttribute('stroke', aim.power > 0.92 ? '#ff5a4a' : '#ffd23f');
      this.power.style.display = this.powerBack.style.display = aim.charging && !faint ? '' : 'none';
      this.sight.setAttribute('stroke-dasharray', aim.off ? '11 12.56' : 'none');
      this.sight.setAttribute('stroke', aim.off ? '#ffb347' : '#ffffff');
      this.dot.setAttribute('fill', aim.off ? '#ffb347' : colour);
      this.curl = Math.abs(aim.curl) > Math.abs(this.curl) ? aim.curl : this.curl * Math.exp(-dt * 4);
    }
    const m = this.last!;
    const pop = v?.striking || !live ? 1 - 0.45 * this.struck : 1 + 0.35 * (1 - this.shown);
    this.mark.setAttribute('transform', `translate(${m.x.toFixed(2)} ${m.y.toFixed(2)}) scale(${(m.s * pop).toFixed(4)})`);
    this.mark.style.opacity = (this.shown * (faint ? 0.5 : 1)).toFixed(3);
    const c = Math.abs(this.curl) > 0.12 && !faint ? this.curl : 0;
    for (const b of this.bend) {
      b.style.display = c === 0 ? 'none' : '';
      b.setAttribute('transform', `scale(${c < 0 ? -1 : 1} 1)`);
      b.style.opacity = Math.min(1, Math.abs(c) * 1.6).toFixed(2);
    }
    const showWall = !!wall && !!aim?.wall && !faint;
    this.wall.style.display = showWall ? '' : 'none';
    if (showWall) {
      const s = Math.max(0.6, Math.min(1.5, (wall.metre * 0.3) / 16));
      this.wall.setAttribute('transform', `translate(${wall.x.toFixed(2)} ${wall.y.toFixed(2)}) scale(${s.toFixed(3)})`);
      this.wall.style.opacity = (0.92 * this.shown).toFixed(3);
      this.wallIn.setAttribute('stroke', aim.wall!.blocked ? '#ff7a5c' : '#9df0bb');
    }
  }

  /** Each hint is said once a visit, until he has the idea: a few seconds, or Shoot pressed. */
  private hints(dt: number, v: SetPieceView | null, near: number, colour: string, keys: boolean): void {
    let text = '';
    if (v && v.takerHuman >= 0 && v.ready) text = v.tilt ? AIM_TEXT.tilt : keys ? AIM_TEXT.keys : '';
    else if (v && v.ready && v.keeperHuman >= 0 && v.takerHuman < 0) text = keys ? AIM_TEXT.keeperKeys : AIM_TEXT.keeper;
    if (text && !this.told.has(text) && near > 0.5) {
      this.told.add(text);
      this.words.textContent = text;
      this.hint.style.setProperty('--am-colour', colour);
      this.hintFor = 6;
    }
    if (!v || v.striking || (v.aim?.charging && this.hintFor < 5)) this.hintFor = Math.min(this.hintFor, 0.25);
    this.hintFor = Math.max(0, this.hintFor - dt);
    this.hint.style.opacity = Math.min(1, this.hintFor / 0.25).toFixed(2);
  }

  /** Nothing to see (a replay, another mode). */
  hide(): void {
    this.shown = 0;
    this.last = null;
    this.layer.style.display = 'none';
    this.hint.style.opacity = '0';
    this.hintFor = 0;
  }

  /** What is on the screen, for the headless pictures and tests. */
  state(): { shown: number; x: number; y: number; hint: string } {
    return { shown: this.shown, x: this.last?.x ?? 0, y: this.last?.y ?? 0, hint: this.hintFor > 0 ? (this.words.textContent ?? '') : '' };
  }

  dispose(): void {
    this.layer.remove();
    this.hint.remove();
  }
}
