/**
 * What lies over the picture after a goal: the wipe, the REPLAY tag with who scored and when, and the hint that a button skips. Page
 * elements made here, so index.html needs nothing. Every position is set from a number each frame, never by a CSS animation, so it always
 * agrees with the picture under it and stands still when the game is paused.
 *
 * The wipe is our own: a ball rolls across the screen and pulls the coffee shop's striped awning (src/ui/menu/menu.css) behind it; at the change
 * the cloth covers everything, and then it rolls on and off the other side. With reduced motion the cloth fades in and out instead.
 */
import { t } from '../ui/menu/texts';

export interface ReplayCaption {
  /** Shirt number, or undefined when nobody is named. */
  number?: number;
  team: string;
  /** "34'" or "45+2'". */
  minute: string;
  ownGoal: boolean;
  colour: string;
}

const STYLE = `
.rp-wipe { position:fixed; inset:0; z-index:13; overflow:hidden; pointer-events:none; display:none; }
.rp-turf { position:absolute; top:-2vh; bottom:-2vh; left:-24vw; width:148vw; transform-origin:0 0;
  background:repeating-linear-gradient(90deg,#b4122e 0 9.25vw,#fff6e4 9.25vw 18.5vw);
  border-left:.9vw solid #2a0b1c; border-right:.9vw solid #2a0b1c; box-shadow:0 0 0 .35vw #ffb51f; }
.rp-ball { position:absolute; top:50%; left:0; width:22vh; height:22vh; margin:-11vh 0 0 -11vh; filter:drop-shadow(0 1.2vh 1vh rgba(0,0,0,.45)); }
.rp-ball svg { position:absolute; inset:0; width:100%; height:100%; display:block; }
.rp-tag { position:fixed; left:4.2vw; bottom:4.6vh; z-index:12; pointer-events:none; display:none; align-items:stretch; overflow:hidden; border-radius:.25em;
  font:400 clamp(16px,2.7vh,32px)/1 'Lalezar','Rubik',system-ui,sans-serif; color:#fff6e4; box-shadow:0 0 0 .14em #2a0b1c; }
.rp-tag > span { display:flex; align-items:center; padding:.5em .7em .4em; background:#2a0b1c; }
.rp-tag > span > b { font-weight:400; white-space:nowrap; }
.rp-tag .rp-word { background:#ffb51f; color:#2a0b1c; }
.rp-tag .rp-chip { width:.5em; padding:0; }
.rp-tag .rp-min { color:#ffb51f; }
.rp-skip { position:fixed; right:4.2vw; bottom:4.9vh; z-index:12; pointer-events:none; display:none; color:#fff6e4;
  font:500 clamp(12px,1.8vh,20px)/1.6 'Rubik',system-ui,sans-serif; text-shadow:0 1px 3px rgba(0,0,0,.8); }
html.replaying #hud, html.replaying #coach, html.replaying #banner { visibility:hidden; }
`;

/** A ball with one dark panel facing us and five round the rim. */
function ballSvg(): string {
  const at = (r: number, deg: number) => `${(r * Math.cos((deg * Math.PI) / 180)).toFixed(2)},${(r * Math.sin((deg * Math.PI) / 180)).toFixed(2)}`;
  const five = [0, 1, 2, 3, 4].map((i) => i * 72 - 90);
  const middle = `<polygon points="${five.map((d) => at(17, d)).join(' ')}"/>`;
  const rim = five.map((d) => `<polygon points="${at(34, d)} ${at(43, d + 17)} ${at(52, d + 14)} ${at(52, d - 14)} ${at(43, d - 17)}"/>`).join('');
  const seams = five.map((d) => `<path d="M${at(17, d)} L${at(34, d)} M${at(43, d + 17)} L${at(36, d + 36)} L${at(43, d + 55)} M${at(36, d + 36)} L${at(30, d + 36)}"/>`).join('');
  return (
    `<svg viewBox="-50 -50 100 100" class="rp-turns"><defs><clipPath id="rpBall"><circle r="48"/></clipPath></defs><circle r="48" fill="#f5f7f2"/><g clip-path="url(#rpBall)" fill="#161b22">${middle}${rim}</g><g fill="none" stroke="#aab3ba" stroke-width="1.4">${seams}</g></svg>` +
    `<svg viewBox="-50 -50 100 100"><defs><radialGradient id="rpShade" cx="38%" cy="30%" r="75%"><stop offset="0" stop-color="#fff" stop-opacity=".25"/><stop offset=".55" stop-opacity="0"/><stop offset="1" stop-opacity=".55"/></radialGradient></defs><circle r="48" fill="url(#rpShade)"/></svg>`
  );
}

const inOut = (t: number): number => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t));

export class ReplayOverlay {
  private readonly wipeEl = document.createElement('div');
  private readonly turf = document.createElement('div');
  private readonly ball = document.createElement('div');
  private readonly tag = document.createElement('div');
  private readonly skip = document.createElement('div');
  private shown = -1;

  constructor(private readonly still: boolean) {
    const style = document.createElement('style');
    style.textContent = STYLE;
    document.head.append(style);
    this.wipeEl.className = 'rp-wipe';
    this.turf.className = 'rp-turf';
    this.ball.className = 'rp-ball';
    this.ball.innerHTML = ballSvg();
    this.wipeEl.append(this.turf, this.ball);
    this.tag.className = 'rp-tag';
    this.skip.className = 'rp-skip';
    this.skip.textContent = t.replay.skip;
    document.body.append(this.wipeEl, this.tag, this.skip);
    this.ball.hidden = still;
  }

  /** -1 open, 0 covers everything, 1 open again (see `GoalSequence.wipe`). */
  wipe(w: number): void {
    if (w === this.shown) return;
    this.shown = w;
    const on = w > -1 && w < 1;
    this.wipeEl.style.display = on ? 'block' : 'none';
    if (!on) return;
    if (this.still) {
      this.turf.style.transform = 'none';
      this.turf.style.opacity = String(Math.min(1, 1.6 * (1 - Math.abs(w))));
      return;
    }
    const wide = window.innerWidth;
    // from one side to the other: the turf is 1.48 screens wide and leans, so it travels 1.5 screens each way
    const x = (w < 0 ? -inOut(-w) : inOut(w)) * wide * 1.5;
    this.turf.style.transform = `translateX(${x}px) skewX(-9deg) translateX(${0.08 * window.innerHeight}px)`;
    const r = 0.11 * window.innerHeight;
    const front = x + wide * 1.24;
    this.ball.style.transform = `translateX(${front}px)`;
    (this.ball.firstElementChild as SVGElement).style.transform = `rotate(${front / r}rad)`;
  }

  caption(c: ReplayCaption): void {
    const part = (cls: string, text: string): HTMLSpanElement => {
      const s = document.createElement('span');
      s.className = cls;
      if (text) {
        const b = document.createElement('b');
        b.textContent = text;
        s.append(b);
      }
      return s;
    };
    const chip = part('rp-chip', '');
    chip.style.background = c.colour;
    const who = c.number === undefined ? c.team : `${c.number}  ${c.team}`;
    // the words follow the chosen language (src/ui/menu/texts.ts), read each time a replay starts
    this.skip.textContent = t.replay.skip;
    this.tag.replaceChildren(part('rp-word', t.replay.word), chip, part('rp-who', c.ownGoal ? `${who} ${t.replay.ownGoal}` : who), part('rp-min', c.minute));
  }

  /** The match display away (and the page's small print with it), or back. */
  hideDisplay(on: boolean): void {
    if (document.documentElement.classList.contains('replaying') !== on) document.documentElement.classList.toggle('replaying', on);
  }

  /** The tag and the hint on, the match display off. */
  tagged(on: boolean): void {
    this.tag.style.display = on ? 'flex' : 'none';
    this.skip.style.display = on ? 'block' : 'none';
    this.hideDisplay(on);
  }
}
