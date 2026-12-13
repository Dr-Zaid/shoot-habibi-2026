/**
 * Penalties and free kicks near goal, as they are shown: the low camera, where the aim mark is on the screen, and what is kept from another
 * person at the same screen. Real matches with a person's inputs; the camera is looked through with the same sums the page's camera does.
 *  - Tilting (and steering) right moves the mark right on the screen, forward up, at both ends of the pitch and for both teams; a person in goal
 *    who tilts right sees his keeper go right.
 *  - The camera never enters a body or a post, the ball never leaves the picture, and the way down and the way back are eased and under 3 seconds.
 *  - The mark is where the simulation aims (a little ahead of its smoothing), and the computer's aim is never shown.
 */
import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../../src/data/teams';
import { AimReader, type SetPieceView } from '../../src/render/aim';
import { LOW, SetPieceCamera, lowPlace, throughLens, type CameraPlace } from '../../src/render/aim-camera';
import { AIM_HALF_WIDTH } from '../../src/sim/aim';
import { SIM } from '../../src/sim/config';
import { Match } from '../../src/sim/match';
import { NO_INPUT, type SimInput } from '../../src/sim/world';

const ASPECT = 16 / 9;
const L = SIM.pitch.length / 2;
const DT = SIM.dt;
const inp = (o: Partial<SimInput> = {}): SimInput => ({ ...NO_INPUT, ...o });

function match(seats: { team: 0 | 1 }[], second: boolean, seed = 5): Match {
  const m = new Match(HOME_TEST, AWAY_TEST, { seed, halfMinutes: 3, kickoffTeam: 0, humans: seats });
  for (let s = 0; s < 60; s++) m.step([], seats.map(() => inp()));
  if (second) {
    (m as unknown as { stepInHalf: number }).stepInHalf = 1e8;
    for (let s = 0; s < 60; s++) m.step([], seats.map(() => inp()));
    expect(m.half).toBe(2);
  }
  return m;
}

/** The match camera, near enough for the blend: high at the side, on the ball. */
const matchPlace = (m: Match): CameraPlace => ({ x: m.world.ball.x, y: m.world.ball.y * 0.7 - 36, z: 22, tx: m.world.ball.x, ty: m.world.ball.y * 0.7 + 5, tz: 0, fov: 35 });

/** Steps a match and its camera together. */
class Scene {
  readonly reader = new AimReader();
  readonly camera = new SetPieceCamera();
  view: SetPieceView | null = null;
  at: CameraPlace | null = null;
  constructor(
    readonly m: Match,
    public hands: SimInput[],
  ) {}

  step(): void {
    const { m } = this;
    const last = this.view?.taker ?? -1;
    m.step([], this.hands);
    this.view = this.reader.read(m);
    const k = m.world.lastKick;
    const taken = k.player === last && m.world.steps - k.step < 60;
    this.at = this.camera.frame(DT, this.view, taken, m.world.ball, m.world.players, matchPlace(m), ASPECT);
  }

  until(f: () => boolean, max = 2400): void {
    for (let s = 0; s < max && !f(); s++) this.step();
    expect(f()).toBe(true);
  }

  mark(): { right: number; up: number } {
    const a = this.view!.aim!;
    return throughLens(this.at!, ASPECT, this.view!.goalSide * L, a.y, a.z);
  }
}

const CASES = [0, 1].flatMap((team) => [false, true].flatMap((second) => (['penalty', 'freeKick'] as const).map((kind) => ({ team: team as 0 | 1, second, kind }))));

describe('right is right on the screen, at both ends and for both teams', () => {
  for (const { team, second, kind } of CASES) {
    const m = match([{ team }], second);
    const dir = m.attackDir[team] as -1 | 1;
    it(`${kind}, team ${team}, attacking ${dir > 0 ? 'the right end' : 'the left end'}: tilt and stick`, () => {
      if (kind === 'penalty') m.awardPenalty(team);
      else m.awardFreeKick(team, dir * 31, 6);
      const s = new Scene(m, [inp({ aim: { x: 0, y: 0, twist: 0 } })]);
      s.until(() => s.view?.ready === true && s.camera.weight > 0.999);
      expect(s.view!.takerHuman).toBe(0);
      for (let i = 0; i < 40; i++) s.step();
      const middle = s.mark();
      const hold = (o: Partial<SimInput>, steps: number) => {
        s.hands = [inp(o)];
        for (let i = 0; i < steps; i++) s.step();
        return s.mark();
      };
      const right = hold({ aim: { x: 14, y: 0, twist: 0 } }, 50);
      const left = hold({ aim: { x: -14, y: 0, twist: 0 } }, 50);
      expect(right.right).toBeGreaterThan(middle.right + 0.06);
      expect(left.right).toBeLessThan(middle.right - 0.06);
      const up = hold({ aim: { x: 0, y: 12, twist: 0 } }, 50);
      const down = hold({ aim: { x: 0, y: -12, twist: 0 } }, 50);
      expect(up.up).toBeGreaterThan(middle.up + 0.04);
      expect(down.up).toBeLessThan(middle.up - 0.02);
      // the keyboard and the stick: the same mark, the same way round
      const a = s.mark().right;
      const b = hold({ x: 1 }, 25).right;
      const c = hold({ x: -1 }, 60).right;
      expect(b).toBeGreaterThan(a + 0.05);
      expect(c).toBeLessThan(b - 0.1);
      // every mark he can make is in the picture
      for (const x of [-60, 60]) for (const y of [-60, 60]) {
        const e = hold({ aim: { x, y, twist: 0 } }, 60);
        expect(Math.abs(e.right)).toBeLessThan(0.97);
        expect(Math.abs(e.up)).toBeLessThan(0.97);
      }
    });
  }

  for (const second of [false, true]) it(`a person in goal ${second ? 'at the other end ' : ''}tilts right and his keeper goes right on the screen`, () => {
    for (const x of [18, -18]) {
      const m = match([{ team: 0 }], second, 7);
      m.awardPenalty(1);
      const s = new Scene(m, [inp({ aim: { x: 0, y: 0, twist: 0 } })]);
      s.until(() => s.view?.striking === true);
      expect(s.view!.keeperHuman).toBe(0);
      expect(s.view!.aim).toBeNull(); // the computer's aim is not his to see
      const k = m.world.players[0]!;
      const before = throughLens(s.at!, ASPECT, k.x, k.y, 1).right;
      const lens = { ...s.at! };
      s.hands = [inp({ aim: { x, y: 0, twist: 0 } })];
      for (let i = 0; i < 35; i++) s.step();
      expect((throughLens(lens, ASPECT, k.x, k.y, 1).right - before) * Math.sign(x)).toBeGreaterThan(0.05);
    }
  });
});

describe('the low camera', () => {
  it('shows the kicker from his boots, the whole goal and the ball, wherever the free kick is', () => {
    for (const side of [-1, 1] as const) for (const beside of [-LOW.beside, LOW.beside]) for (const [x, y] of [[41.5, 0], [34, 0], [30, 10], [26, -8], [38, 18], [36, -20]] as const) {
      const c = lowPlace(side * x, y, side, beside);
      const seen = (px: number, py: number, pz: number) => {
        const p = throughLens(c, ASPECT, px, py, pz);
        expect(p.ahead).toBeGreaterThan(1);
        expect(Math.abs(p.right), `${x},${y}`).toBeLessThan(0.98);
        expect(Math.abs(p.up), `${x},${y}`).toBeLessThan(0.98);
      };
      for (const gy of [-3.66, 3.66]) for (const gz of [0, 2.44]) seen(side * L, gy, gz);
      seen(side * x, y, 0.05);
      expect(c.z).toBeGreaterThanOrEqual(2.4);
      expect(c.z).toBeLessThan(3);
    }
  });

  it('goes down and comes back eased, never through a body or a post, with the ball in the picture all the way', () => {
    let nearest = Infinity;
    let post = Infinity;
    let fastest = 0;
    let out = 0;
    for (const { team, second, kind } of CASES) for (const seed of [5, 9]) {
      const m = match([{ team }], second, seed);
      const dir = m.attackDir[team]!;
      if (kind === 'penalty') m.awardPenalty(team);
      else m.awardFreeKick(team, dir * 32, seed === 5 ? 8 : -5);
      const s = new Scene(m, [inp({ aim: { x: 8, y: 6, twist: 0 } })]);
      let was: CameraPlace | null = null;
      let held = 0;
      let after = 0;
      let downIn = -1;
      for (let i = 0; i < 2400 && (s.view || s.at || i < 5); i++) {
        if (s.view?.ready) held++;
        s.hands = [inp({ aim: { x: 8, y: 6, twist: 0 }, shoot: held > 40 && held < 70 })];
        s.step();
        if (m.state === 'goal') break;
        if (downIn < 0 && s.camera.weight > 0.999) downIn = i * DT;
        const c = s.at;
        if (!c) {
          was = null;
          continue;
        }
        if (!s.view) after += DT;
        const b = m.world.ball;
        const p = throughLens(c, ASPECT, b.x, b.y, b.z);
        expect(p.ahead > 0 && Math.abs(p.right) < 1 && Math.abs(p.up) < 1, `the ball at step ${i}`).toBe(true);
        for (const q of m.world.players) if (q.active) nearest = Math.min(nearest, Math.hypot(Math.hypot(c.x - q.x, c.y - q.y), Math.max(0, c.z - q.height)));
        for (const gy of [-3.66, 3.66]) post = Math.min(post, Math.hypot(Math.abs(c.x) - L, c.y - gy, Math.max(0, c.z - 2.44)));
        if (was) fastest = Math.max(fastest, Math.hypot(c.x - was.x, c.y - was.y, c.z - was.z) / DT);
        was = { ...c };
      }
      expect(downIn).toBeGreaterThan(0);
      expect(downIn).toBeLessThan(3);
      expect(after).toBeLessThan(3);
      out++;
    }
    console.log(`[aim camera] ${out} kicks: nearest body ${nearest.toFixed(2)} m, nearest post ${post.toFixed(2)} m, fastest ${fastest.toFixed(0)} m/s`);
    expect(nearest).toBeGreaterThan(0.45);
    expect(post).toBeGreaterThan(1);
    expect(fastest).toBeLessThan(90); // (a cut would be thousands)
  }, 60_000);

  it('leaves every other restart on the match camera', () => {
    const m = match([{ team: 0 }], false);
    const dir = m.attackDir[0]!;
    const s = new Scene(m, [inp()]);
    m.awardFreeKick(0, -dir * 10, 5); // far from goal
    for (let i = 0; i < 40; i++) s.step();
    expect(s.view).toBeNull();
    expect(s.at).toBeNull();
    m.awardFreeKick(0, dir * 32, 5, false); // near, but indirect
    for (let i = 0; i < 40; i++) s.step();
    expect(s.at).toBeNull();
    m.awardRestart('corner', 0, dir * L, 34);
    for (let i = 0; i < 40; i++) s.step();
    expect(s.at).toBeNull();
  });
});

describe('what the mark says', () => {
  const ready = (m: Match, seats: number): Scene => {
    const s = new Scene(m, Array.from({ length: seats }, () => inp({ aim: { x: 0, y: 0, twist: 0 } })));
    s.until(() => s.view?.ready === true);
    return s;
  };

  it('hangs on the phone: ahead of the simulation\'s smoothing, never past where the tilt points, and at rest exactly where he aims', () => {
    const m = match([{ team: 0 }], false);
    m.awardPenalty(0);
    const s = ready(m, 1);
    s.hands = [inp({ aim: { x: 12, y: 0, twist: 0 } })];
    let shown = 0;
    for (let i = 0; i < 90; i++) {
      s.step();
      const a = s.view!.aim!;
      expect(a.lateral).toBeGreaterThanOrEqual(m.aim!.lateral - 1e-9);
      expect(a.lateral).toBeLessThanOrEqual(0.5 + 1e-6);
      if (i === 3) shown = a.lateral;
    }
    expect(shown).toBeGreaterThan(0.5 * 0.5); // four steps after a sudden tilt more than half of the way is shown
    expect(s.view!.aim!.lateral).toBeCloseTo(m.aim!.lateral, 3);
    expect(s.view!.aim!.y).toBeCloseTo(-m.attackDir[0]! * 0.5 * AIM_HALF_WIDTH, 2);
  });

  it('shows power while Shoot is held, the side a twist bends it to, and a mark that would miss', () => {
    const m = match([{ team: 0 }], false);
    m.awardPenalty(0);
    const s = ready(m, 1);
    s.until(() => m.setPiece!.goStep >= 0);
    s.hands = [inp({ aim: { x: 5, y: 0, twist: 420 }, shoot: true })];
    for (let i = 0; i < 20; i++) s.step();
    expect(s.view!.aim!.charging).toBe(true);
    expect(s.view!.aim!.power).toBeGreaterThan(0.2);
    expect(s.view!.aim!.curl).toBeGreaterThan(0.5); // to the right bends right
    s.hands = [inp({ aim: { x: 40, y: 0, twist: 0 }, shoot: true })];
    for (let i = 0; i < 40; i++) s.step();
    expect(s.view!.aim!.off).toBe(true);
  });

  it('with a person in goal it is faint, and gone from the moment Shoot is pressed; against the computer it stays plain', () => {
    const m = match([{ team: 0 }, { team: 1 }], false);
    m.awardPenalty(0);
    const s = ready(m, 2);
    expect(s.view!.keeperHuman).toBe(1);
    expect(s.view!.aim!.show).toBe('faint');
    s.until(() => m.setPiece!.goStep >= 0);
    s.hands = [inp({ aim: { x: 5, y: 0, twist: 0 }, shoot: true }), inp()];
    s.step();
    s.step();
    expect(s.view!.aim!.show).toBe('secret');
    const alone = match([{ team: 0 }], false);
    alone.awardPenalty(0);
    expect(ready(alone, 1).view!.aim!.show).toBe('open');
  });

  it('says where a free kick passes the wall, and whether a man is in its way', () => {
    const m = match([{ team: 0 }], false);
    const dir = m.attackDir[0]!;
    m.awardFreeKick(0, dir * 31, 0);
    const s = ready(m, 1);
    s.until(() => m.setPiece!.goStep >= 0);
    const men = m.setPiece!.wall.map((i) => m.world.players[i]!);
    const at = men[0]!;
    const spot = m.setPiece!;
    // the line through the end man of the wall, low: into him
    const y = spot.y + ((at.y - spot.y) * (dir * L - spot.x)) / (at.x - spot.x);
    m.aim!.set(m.aim!.lateralOfY(y), 0.3);
    const v = s.reader.read(m)!;
    expect(v.aim!.wall).not.toBeNull();
    expect(v.aim!.wall!.blocked).toBe(true);
    expect(Math.hypot(v.aim!.wall!.x - at.x, v.aim!.wall!.y - at.y)).toBeLessThan(1);
    // over the top of everybody
    m.aim!.set(m.aim!.lateralOfY(y), 2.9);
    const over = s.reader.read(m)!.aim!.wall!;
    expect(over.z).toBeGreaterThan(v.aim!.wall!.z + 0.8);
  });
});
