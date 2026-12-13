/**
 * The ball practice (the address with `?ball=plain`, `curl`, `dip` or `chip`): practice mode with the ball 22 m in front of the goal, a choice of
 * four ways to strike a shot, and a small drawing of the last flight from above and from the side beside the same kick without spin.
 * The Shoot button strikes the chosen way; the controllers are not changed (they have no button for a dip or a chip yet).
 *
 * `?ball=cross` (Track P): crosses. He stands 13 m out; every few seconds a cross comes in from one wing or the other, at head height or at
 * volley height, to the near post, the penalty spot or the far post. Shoot as it comes is a header (or a volley) at goal, Pass a headed pass,
 * Long a clearance; let it drop on his chest or his thigh and he cushions it. The panel says what he made of the last one.
 */
import { BallPath, type BallMotion } from '../sim/ballphysics';
import { SIM } from '../sim/config';
import type { KickStyle } from '../sim/strike';
import { headHeight } from '../sim/air';
import type { World } from '../sim/world';

const STYLES: ReadonlyArray<{ style: KickStyle; name: string }> = [
  { style: 'plain', name: 'Plain' },
  { style: 'curl', name: 'Curl' },
  { style: 'dip', name: 'Dip' },
  { style: 'chip', name: 'Chip' },
];
const GOAL_X = SIM.pitch.length / 2;
const SPOT_X = GOAL_X - 22;
/** Seconds after a shot is over before the ball is put back. */
const BACK_SECONDS = 1.5;
const MAX_SECONDS = 6;
const W = 340;
const TOP_H = 110;
const SIDE_H = 90;

interface Point {
  x: number;
  y: number;
  z: number;
}

/** The crosses of `?ball=cross`, in turn: wing (+1 the left as he faces the goal), where it is aimed (m out, across) and how high it comes. */
const CROSSES: ReadonlyArray<{ side: 1 | -1; out: number; across: number; head: boolean }> = [
  { side: -1, out: 11, across: 0, head: true },
  { side: 1, out: 7, across: 2.5, head: true },
  { side: -1, out: 12, across: -1, head: false },
  { side: 1, out: 6, across: -3, head: true },
  { side: -1, out: 8, across: 3, head: true },
  { side: 1, out: 12, across: 1, head: false },
];
/** Seconds between a cross being dealt with and the next one. */
const CROSS_GAP = 1.6;

export class BallTest {
  private style: KickStyle;
  private readonly crossMode: boolean;
  private crossN = 0;
  private crossWait = 0;
  private crossAir = -1;
  private world: World | null = null;
  private real: Point[] = [];
  private plain: Point[] = [];
  private flying = false;
  private over = 0;
  private readonly panel = document.createElement('div');
  private readonly text = document.createElement('div');
  private readonly canvas = document.createElement('canvas');
  private readonly buttons: HTMLButtonElement[] = [];

  constructor(wanted: string | null) {
    this.crossMode = wanted === 'cross';
    this.style = STYLES.find((s) => s.style === wanted)?.style ?? 'curl';
    this.panel.id = 'ballTest';
    this.panel.style.cssText = `position:fixed;right:16px;bottom:16px;z-index:20;width:${W}px;padding:12px;border-radius:12px;background:rgba(8,20,26,.86);color:#e9f1ee;font:13px/1.45 system-ui,sans-serif`;
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:6px;margin-bottom:8px';
    STYLES.forEach((s, i) => {
      const b = document.createElement('button');
      b.textContent = `${i + 1} ${s.name}`;
      b.style.cssText = 'flex:1;padding:6px 0;border:0;border-radius:8px;font:inherit;cursor:pointer';
      b.addEventListener('click', () => {
        b.blur();
        this.choose(s.style);
      });
      this.buttons.push(b);
      row.append(b);
    });
    this.canvas.width = W * 2;
    this.canvas.height = (TOP_H + SIDE_H) * 2;
    this.canvas.style.cssText = `display:block;width:${W}px;height:${TOP_H + SIDE_H}px`;
    this.text.style.marginTop = '8px';
    this.panel.append(row, this.canvas, this.text);
    document.body.append(this.panel);
    window.addEventListener('keydown', (e) => {
      const i = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code);
      if (i >= 0) this.choose((STYLES[i] as { style: KickStyle }).style);
      if (e.code === 'KeyR') {
        if (this.crossMode && this.world) {
          this.setUpCross(this.world);
          this.sendCross(this.world);
        }
        else this.setUp();
      }
      if (e.code === 'KeyK' || i >= 0) document.getElementById('lobby')?.classList.add('hidden');
    });
    this.text.textContent = 'Hold Shoot (K) about a third of a second and let go. 1 to 4 choose, R puts the ball back.';
    this.choose(this.style);
    if (this.crossMode) {
      row.style.display = 'none';
      this.text.textContent = 'Crosses: press Shoot as the ball comes for a header or a volley at goal, Pass for a headed pass, Long to clear it. Let it drop on you and you cushion it. R: the next cross now.';
    }
  }

  show(on: boolean): void {
    this.panel.style.display = on ? '' : 'none';
  }

  private choose(style: KickStyle): void {
    this.style = style;
    STYLES.forEach((s, i) => {
      const b = this.buttons[i] as HTMLButtonElement;
      b.style.background = s.style === style ? '#e9f1ee' : 'rgba(233,241,238,.16)';
      b.style.color = s.style === style ? '#08141a' : '#e9f1ee';
    });
    this.apply();
    this.draw();
  }

  private apply(): void {
    if (this.world) this.world.strikeStyle[0] = this.world.strikeStyle[1] = this.style;
  }

  /** The ball on its spot, the shooter behind it facing the goal. */
  private setUp(): void {
    const w = this.world;
    if (!w) return;
    if (this.crossMode) {
      this.setUpCross(w);
      return;
    }
    w.placePlayer(0, SPOT_X - 0.7, SIM.kick.spotSide, 0);
    w.placePlayer(1, SPOT_X - 6, -8, 0);
    w.placeBall(SPOT_X, 0);
    this.flying = false;
    this.over = 0;
  }

  /** The man 13 m out facing the goal, the other one marking the penalty spot; the next cross is sent after `CROSS_GAP`. */
  private setUpCross(w: World): void {
    w.placePlayer(0, GOAL_X - 13, 0, 0);
    w.placePlayer(1, GOAL_X - 7, 1.5, Math.PI);
    const c = CROSSES[this.crossN % CROSSES.length] as (typeof CROSSES)[number];
    w.placeBall(GOAL_X - 4, c.side * (SIM.pitch.width / 2 - 2));
    this.crossWait = CROSS_GAP;
    this.flying = false;
    this.over = 0;
  }

  /**
   * Sends the next cross: from near the corner of the box on its wing, the speed along the ground fixed, the upward speed searched (by the
   * ball's own flight, `BallPath`) so that it comes down through head height (or volley height) over the aimed spot.
   */
  private sendCross(w: World): void {
    const c = CROSSES[this.crossN % CROSSES.length] as (typeof CROSSES)[number];
    this.crossN++;
    const b = w.ball;
    const tx = GOAL_X - c.out;
    const ty = c.across;
    const dx = tx - b.x;
    const dy = ty - b.y;
    const d = Math.hypot(dx, dy);
    const h = 17;
    const want = c.head ? headHeight(w.players[0]?.height ?? 1.8) + 0.2 : 0.7;
    let best = { vz: 6, err: Infinity };
    for (let vz = 2; vz <= 14; vz += 0.1) {
      const path = new BallPath({ x: b.x, y: b.y, z: b.z, vx: (dx / d) * h, vy: (dy / d) * h, vz, wx: 0, wy: 0, wz: 0 });
      path.upTo(240);
      for (let i = 1; i < 240; i++) {
        const px = path.x[i] as number;
        const py = path.y[i] as number;
        if ((px - b.x) * dx + (py - b.y) * dy >= d * d) {
          const z = path.z[i] as number;
          if (z < (path.z[i - 1] as number) && Math.abs(z - want) < best.err) best = { vz, err: Math.abs(z - want) };
          break;
        }
      }
    }
    b.vx = (dx / d) * h;
    b.vy = (dy / d) * h;
    b.vz = best.vz;
    b.lastTouch = b.lastContact = 1;
    this.text.textContent = `${c.head ? 'A cross at head height' : 'A cross at volley height'}, to ${c.out} m out. Shoot as it comes; Pass heads it on; Long clears.`;
  }

  /** After every simulation step of the cross practice. */
  private crossStep(w: World): void {
    const b = w.ball;
    const a = w.lastAir;
    if (a.step === w.steps - 1 && a.player === 0 && a.step !== this.crossAir) {
      this.crossAir = a.step;
      const what = a.kind === 'header' ? 'Header' : a.kind === 'volley' ? 'Volley' : a.kind === 'chest' ? 'Chest' : 'Thigh';
      const timing = w.players[0]?.air.timing ?? 0;
      this.text.textContent = `${what}${a.contested ? ', with a man on you' : ''}: ${Math.round(a.quality * 100)} % clean, ${Math.round(Math.hypot(b.vx, b.vy, b.vz) * 3.6)} km/h${timing > 0.25 ? ', pressed a little early' : ''}.`;
    }
    if (b.vx === 0 && b.vy === 0 && b.vz === 0 && b.owner < 0 && b.inNet === 0) {
      // the ball waits on the wing
      this.crossWait -= SIM.dt;
      if (this.crossWait <= 0) this.sendCross(w);
      return;
    }
    const done = b.inNet !== 0 || b.outTimer > 0 || b.owner >= 0 || (Math.hypot(b.vx, b.vy) < 0.3 && b.z <= SIM.ball.radius + 0.01);
    if (done) {
      this.over += SIM.dt;
      if (this.over >= BACK_SECONDS) this.setUpCross(w);
    } else this.over = 0;
  }

  /** After every simulation step of practice mode. */
  afterStep(w: World): void {
    if (w !== this.world) {
      this.world = w;
      w.autoRestart = false;
      this.apply();
      this.setUp();
    }
    if (this.crossMode) {
      this.crossStep(w);
      return;
    }
    const b = w.ball;
    const k = w.lastKick;
    if (k.step >= 0 && k.step === w.steps - 1) {
      this.flying = true;
      this.over = 0;
      this.real = [{ x: k.x, y: k.y, z: k.z }];
      const still: BallMotion = { x: b.x, y: b.y, z: b.z, vx: b.vx, vy: b.vy, vz: b.vz, wx: 0, wy: 0, wz: 0 };
      const path = new BallPath(still);
      this.plain = [];
      for (let i = 0; i < MAX_SECONDS * 60; i++) {
        path.upTo(i);
        this.plain.push({ x: path.x[i] as number, y: path.y[i] as number, z: path.z[i] as number });
        if ((path.x[i] as number) > GOAL_X) break;
      }
      const turns = Math.hypot(b.wx, b.wy, b.wz) / (2 * Math.PI);
      this.text.textContent = `${Math.round(Math.hypot(b.vx, b.vy, b.vz) * 3.6)} km/h, ${turns.toFixed(1)} turns a second. White: your kick. Yellow: the same kick without spin.`;
    }
    const done = b.inNet !== 0 || b.outTimer > 0 || b.owner >= 0 || Math.hypot(b.vx, b.vy) < 0.3;
    if (this.flying) {
      this.real.push({ x: b.x, y: b.y, z: b.z });
      if (done || this.real.length > MAX_SECONDS * 60) this.flying = false;
      this.draw();
    } else if (this.real.length > 0 && done && b.owner < 0) {
      this.over += SIM.dt;
      if (this.over >= BACK_SECONDS) this.setUp();
    } else this.over = 0;
  }

  /** From above (left of the kick is up) and from the side, the goal at the right. */
  private draw(): void {
    if (this.crossMode) {
      this.canvas.style.display = 'none';
      return;
    }
    const g = this.canvas.getContext('2d');
    if (!g) return;
    g.setTransform(2, 0, 0, 2, 0, 0);
    g.clearRect(0, 0, W, TOP_H + SIDE_H);
    const x0 = SPOT_X - 1;
    const sx = (W - 12) / (GOAL_X + 1 - x0);
    const px = (p: Point) => 6 + (p.x - x0) * sx;
    const above = (p: Point) => TOP_H / 2 - p.y * ((TOP_H - 10) / 14);
    const side = (p: Point) => TOP_H + SIDE_H - 8 - p.z * ((SIDE_H - 22) / 8);
    g.font = '11px system-ui,sans-serif';
    g.fillStyle = 'rgba(233,241,238,.6)';
    g.fillText('From above', 6, 12);
    g.fillText('From the side', 6, TOP_H + 14);
    g.strokeStyle = 'rgba(233,241,238,.35)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(6, side({ x: 0, y: 0, z: 0 }));
    g.lineTo(W - 6, side({ x: 0, y: 0, z: 0 }));
    g.stroke();
    // the goal: its mouth from above, its height from the side
    const half = SIM.goal.width / 2;
    g.strokeStyle = '#e9f1ee';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(px({ x: GOAL_X, y: 0, z: 0 }), above({ x: 0, y: half, z: 0 }));
    g.lineTo(px({ x: GOAL_X, y: 0, z: 0 }), above({ x: 0, y: -half, z: 0 }));
    g.moveTo(px({ x: GOAL_X, y: 0, z: 0 }), side({ x: 0, y: 0, z: 0 }));
    g.lineTo(px({ x: GOAL_X, y: 0, z: 0 }), side({ x: 0, y: 0, z: SIM.goal.height }));
    g.stroke();
    const line = (pts: Point[], colour: string, width: number, dash: number[], y: (p: Point) => number) => {
      g.strokeStyle = colour;
      g.lineWidth = width;
      g.setLineDash(dash);
      g.beginPath();
      pts.forEach((p, i) => (i === 0 ? g.moveTo(px(p), y(p)) : g.lineTo(px(p), y(p))));
      g.stroke();
      g.setLineDash([]);
    };
    for (const view of [above, side]) {
      line(this.plain, '#ffd166', 1.5, [4, 4], view);
      line(this.real, '#ffffff', 2.5, [], view);
    }
  }
}
