import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { lyingBody, standingBody, sweepBody } from '../src/sim/contact';
import { SIM } from '../src/sim/config';
import { Match } from '../src/sim/match';
import type { SetPiece } from '../src/sim/rules/restarts';
import { NO_INPUT, World, type KickKind } from '../src/sim/world';

/** The ball meets the whole body (src/sim/contact.ts, `World.ballMeetsBodies`): it bounces off legs, torso and head, whoever he is, however fast it flies. */

const R = SIM.ball.radius;
const L = SIM.pitch.length;

/** Player 1 stands at (0, 0) facing `heading`, 1.80 m tall; the ball starts at (-d, y, z) going along +x at `v`, rolling nowhere near him otherwise. */
function shotAt(v: number, y: number, z: number, opts: { heading?: number; d?: number; height?: number } = {}): World {
  const w = new World();
  w.setActive(0, false);
  w.setActive(1, true);
  w.placePlayer(1, 0, 0, opts.heading ?? Math.PI);
  w.players[1]!.height = opts.height ?? 1.8;
  Object.assign(w.ball, { x: -(opts.d ?? 1.5), y, z, vx: v, vy: 0, vz: 0 });
  return w;
}
const run = (w: World, n: number) => {
  for (let i = 0; i < n; i++) w.step([NO_INPUT, NO_INPUT]);
};

describe('a ball in the air bounces off a man instead of going through him', () => {
  it.each([
    ['his chest', Math.PI, 1.25, 'torso'],
    ['his back', 0, 1.25, 'torso'],
    ['his side', Math.PI / 2, 1.25, 'torso'],
    ['his head', Math.PI, 1.68, 'head'],
    ['his thighs', Math.PI, 0.8, 'legs'],
  ] as const)('%s: it comes back, much slower', (_n, heading, z, part) => {
    const w = shotAt(20, part === 'legs' ? 0.09 : 0, z, { heading });
    run(w, 8);
    expect(w.bodyHits).toBe(1);
    expect(w.lastBodyHit.part).toBe(part);
    expect(w.lastBodyHit.player).toBe(1);
    expect(w.lastBodyHit.speed).toBeGreaterThan(18);
    expect(w.ball.vx).toBeLessThan(-2);
    const speed = Math.hypot(w.ball.vx, w.ball.vy);
    expect(speed).toBeLessThan(0.6 * 20);
    expect(w.ball.lastContact).toBe(1); // a touch for the laws
    expect(w.ball.lastTouch).toBe(-1); // not control
    expect(w.ball.owner).toBe(-1);
  });

  it('over his head, and wide of his shoulder, it flies on untouched', () => {
    for (const [y, z] of [[0, 1.8 + R + 0.15], [0.6, 1.3], [-0.6, 1.3]] as const) {
      const w = shotAt(25, y, z);
      run(w, 10);
      expect(w.bodyHits).toBe(0);
      expect(w.ball.vx).toBeGreaterThan(20);
      expect(w.ball.lastContact).toBe(-1);
    }
  });

  it('a short man is shorter: the ball that hits a tall man\'s head goes over him', () => {
    const tall = shotAt(22, 0, 1.86, { height: 1.95 });
    run(tall, 8);
    expect(tall.bodyHits).toBe(1);
    const small = shotAt(22, 0, 1.86, { height: 1.65 });
    run(small, 8);
    expect(small.bodyHits).toBe(0);
  });

  it('a lofted ball that drops on a man falls at his feet, and he can take it from there', () => {
    const w = shotAt(5, 0, 1.4, { d: 1 });
    let controlled = -1;
    for (let i = 0; i < 120 && controlled < 0; i++) {
      run(w, 1);
      if (w.ball.owner === 1) controlled = i;
    }
    // (Track P) a slow ball dropping on his chest is cushioned now (src/sim/air.ts), no longer a bare bounce off him
    expect(w.bodyHits + w.airTouches.chest + w.airTouches.thigh).toBeGreaterThan(0);
    expect(controlled).toBeGreaterThan(5);
  });

  it('a fast low ball that passes near him but not at him is not turned (it used to bounce off the air 0.9 m away)', () => {
    const w = shotAt(30, 0.7, R, { d: 3 });
    run(w, 12);
    expect(w.ball.vx).toBeGreaterThan(24);
    expect(w.ball.lastContact).toBe(-1);
  });

  it('a running man gives the ball his own speed', () => {
    const hit = (speed: number) => {
      const w = shotAt(12, 0, 1.25, { d: 3 });
      w.cushions = false; // (Track P) the bare bounce is what is measured here: a 12 m/s ball at his chest would be cushioned
      w.players[1]!.speed = speed;
      for (let i = 0; i < 30 && w.bodyHits === 0; i++) w.step([NO_INPUT, { ...NO_INPUT, x: -1, sprint: speed > 5 ? 1 : 0 }]);
      expect(w.bodyHits).toBe(1);
      return -w.ball.vx;
    };
    expect(hit(8)).toBeGreaterThan(hit(0) + 4);
  });
});

describe('no ball is too fast to be stopped', () => {
  it('the sweep finds a body the ball has passed completely between two positions, where looking at the positions alone finds nothing', () => {
    const body = standingBody(1.8, Math.PI);
    // 40 m/s for a whole step: 0.67 m, from in front of him to behind him
    const from = -0.34;
    const to = 0.33;
    expect(sweepBody(body, from, 0, 1.25, from, 0, 1.25)).toBeNull();
    expect(sweepBody(body, to, 0, 1.25, to, 0, 1.25)).toBeNull();
    const hit = sweepBody(body, from, 0, 1.25, to, 0, 1.25);
    expect(hit).not.toBeNull();
    expect(hit!.part).toBe('torso');
    expect(hit!.nx).toBeLessThan(-0.8);
    expect(hit!.x).toBeLessThan(-0.15);
  });

  it('30 to 45 m/s at every height and offset of his body, from every distance: never through', () => {
    let tried = 0;
    for (const v of [30, 37, 45]) {
      for (const z of [0.3, 0.6, 0.9, 1.1, 1.3, 1.45, 1.68]) {
        for (const y of [-0.2, -0.1, 0, 0.1, 0.2]) {
          if (z === 1.68 && Math.abs(y) > 0.1) continue; // past his ear
          for (const d of [1, 1.07, 1.13, 1.21, 1.3]) {
            const w = shotAt(v, y, z, { d });
            run(w, 4);
            tried++;
            expect(w.bodyHits, `v ${v} z ${z} y ${y} d ${d}`).toBeGreaterThan(0);
          }
        }
      }
    }
    expect(tried).toBeGreaterThan(400);
  });

  it('a man on the ground stops a ball along the grass and not one a metre up', () => {
    const body = lyingBody(1.8, 0, 1);
    expect(sweepBody(body, -1, 0.5, R, 1, 0.5, R)).not.toBeNull();
    expect(sweepBody(body, -1, 0.5, 1, 1, 0.5, 1)).toBeNull();
  });
});

describe('the kicker does not block himself', () => {
  it.each(['pass', 'through', 'shoot', 'long'] as KickKind[])('%s: standing, jogging or sprinting, kicked any way round, the ball leaves clean', (kind) => {
    for (const speed of [0, 4.5, 8.5]) {
      for (let a = 0; a < 12; a++) {
        const dir = (a * Math.PI) / 6;
        const w = new World();
        w.setActive(0, true);
        w.placePlayer(0, 0, 0, 0);
        w.players[0]!.speed = speed;
        w.placeBall(0.5, 0);
        const move = { ...NO_INPUT, x: speed > 0 ? 1 : 0, sprint: speed > 5 ? 1 : 0 };
        for (let i = 0; i < 15; i++) w.step([{ ...move, [kind]: true }, NO_INPUT]);
        w.step([{ ...NO_INPUT, x: Math.cos(dir), y: Math.sin(dir) }, NO_INPUT]);
        for (let i = 0; i < 12; i++) w.step([NO_INPUT, NO_INPUT]);
        expect(w.lastKick.step).toBeGreaterThan(0);
        expect(w.bodyHits, `${kind} at ${speed} m/s towards ${a * 30} degrees`).toBe(0);
        expect(Math.atan2(w.ball.vy, w.ball.vx) - Math.atan2(Math.sin(dir), Math.cos(dir))).toBeCloseTo(0, 2);
      }
    }
  });

  it('but a ball that comes back off a man a few metres away hits the kicker like anybody else', () => {
    const w = new World();
    w.setActive(0, true);
    w.setActive(1, true);
    w.placePlayer(0, 0, 0, 0);
    w.placePlayer(1, 2.5, -0.16, Math.PI);
    w.placeBall(0.45, 0);
    w.step([NO_INPUT, NO_INPUT]);
    for (let i = 0; i < 45; i++) w.step([{ ...NO_INPUT, long: true }, NO_INPUT]);
    for (let i = 0; i < 90 && w.bodyHits === 0; i++) w.step([NO_INPUT, NO_INPUT]);
    expect(w.lastBodyHit.player).toBe(1);
    const back = w.ball.vx;
    expect(back).toBeLessThan(0);
    // the same ball sent back at his chest
    Object.assign(w.ball, { x: 1.3, y: 0, z: 1.2, vx: -12, vy: 0, vz: 0 });
    for (let i = 0; i < 12 && w.bodyHits < 2; i++) w.step([NO_INPUT, NO_INPUT]);
    expect(w.lastBodyHit.player).toBe(0);
  });
});

describe('what a body touch means in a match', () => {
  /** A match with everybody out of the way at the touchlines and nobody thinking. */
  function quiet(): Match {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 5, brains: false, restarts: 'laws', offside: false, kickoffTeam: 0 });
    m.world.setKeeper(0, -m.attackDir[0] as -1 | 1, 1);
    m.world.setKeeper(11, m.attackDir[0] as -1 | 1, 2);
    m.world.players.forEach((_, i) => m.world.placePlayer(i, -45 + (i % 11) * 3, i < 11 ? 33 : -33, 0));
    return m;
  }
  /** Sends the loose ball on its way as a shot of player `by`. */
  function send(m: Match, by: number, v: { x: number; y: number; z: number; vx: number; vy?: number; vz?: number }): void {
    m.world.placeBall(v.x, v.y);
    Object.assign(m.world.ball, { vy: 0, vz: 0, ...v, lastTouch: by, lastContact: by });
  }

  it('a shot that goes in off a defender is a goal for the side that shot', () => {
    const m = quiet();
    const dir = m.attackDir[0];
    // the defender's shoulder turns a ball that was going wide of the near post
    let scored = false;
    for (const y of [3.9, 3.95, 4, 4.05, 4.1, 4.15]) {
      const t = quiet();
      t.world.placePlayer(13, dir * (L / 2 - 4), y + 0.34, Math.PI);
      send(t, 9, { x: dir * (L / 2 - 8), y, z: 1.25, vx: dir * 24 });
      for (let i = 0; i < 60 && !scored; i++) {
        t.step();
        if (t.lastEvents.goal === 0) scored = true;
      }
      if (scored) {
        expect(t.world.lastBodyHit.player).toBe(13);
        expect(t.score).toEqual([1, 0]);
        break;
      }
    }
    expect(scored).toBe(true);
    expect(m.score).toEqual([0, 0]);
  });

  it('a chest-high shot that goes behind off a defender is a corner, off an attacker a goal kick, off a man at the touchline the other side\'s throw', () => {
    const behind = (by: number): string => {
      const m = quiet();
      const dir = m.attackDir[0];
      m.world.placePlayer(by, dir * (L / 2 - 3), 12.33, Math.PI);
      send(m, 9, { x: dir * (L / 2 - 8), y: 12, z: 1.25, vx: dir * 24 });
      for (let i = 0; i < 400 && m.state === 'play'; i++) m.step();
      expect(m.world.lastBodyHit.player).toBe(by);
      return (m.setPiece as SetPiece | null)?.kind ?? m.state;
    };
    expect(behind(13)).toBe('corner');
    expect(behind(7)).toBe('goalKick');

    const m = quiet();
    m.world.placePlayer(13, 0.18, 30, 0);
    send(m, 9, { x: 0, y: 25, z: 1.25, vx: 0, vy: 22 });
    for (let i = 0; i < 400 && m.state === 'play'; i++) m.step();
    expect(m.world.lastBodyHit.player).toBe(13);
    expect((m.setPiece as SetPiece).kind).toBe('throwIn');
    expect((m.setPiece as SetPiece).team).toBe(0);
  });

  it('a wall stops a free kick at chest height and is not disturbed while the kick waits', () => {
    const m = quiet();
    const wall = [13, 14, 15, 16];
    wall.forEach((i, k) => m.world.placePlayer(i, 9.15, -0.9 + k * 0.6, Math.PI));
    let through = 0;
    for (let y = -0.9; y <= 0.9; y += 0.15) {
      m.world.placePlayer(9, -1, y, 0);
      send(m, 9, { x: 0, y, z: 1.2, vx: 27, vz: 1.8 });
      const hits = m.world.bodyHits;
      for (let i = 0; i < 24; i++) m.step();
      if (m.world.bodyHits === hits) through++;
      expect(m.world.ball.x).toBeLessThan(9.5);
    }
    expect(through).toBe(0);
  });

  it('a keeper\'s hands still come first in his own area; outside it he is a body like the others', () => {
    const m = quiet();
    const dir = m.attackDir[0];
    const K = 11;
    m.world.placePlayer(K, dir * (L / 2 - 2), 0, dir > 0 ? Math.PI : 0);
    send(m, 9, { x: dir * (L / 2 - 8), y: 0, z: 1.2, vx: dir * 14 });
    for (let i = 0; i < 40 && m.world.lastSave.step < 0; i++) m.step();
    expect(m.world.lastSave.player).toBe(K);
    expect(m.world.bodyHits).toBe(0);

    const o = quiet();
    o.world.placePlayer(K, dir * 20, 0, dir > 0 ? Math.PI : 0);
    send(o, 9, { x: dir * 18, y: 0, z: 1.2, vx: dir * 14 });
    for (let i = 0; i < 40 && o.world.bodyHits === 0; i++) o.step();
    expect(o.world.lastBodyHit.player).toBe(K);
  });

  it('a keeper forgets what he decided when the shot comes off somebody: he reacts to the new one', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 5, brains: true, ballPlay: true, kickoffTeam: 0 });
    const dir = m.attackDir[0];
    m.world.players.forEach((_, i) => i !== 11 && m.world.placePlayer(i, -45 + (i % 11) * 3, i < 11 ? 33 : -33, 0));
    m.world.placePlayer(11, dir * (L / 2 - 1), 0, dir > 0 ? Math.PI : 0);
    m.world.placePlayer(13, dir * (L / 2 - 11), -0.3, dir > 0 ? Math.PI : 0);
    send(m, 9, { x: dir * (L / 2 - 26), y: 0, z: 1.2, vx: dir * 26, vz: 3 });
    const kp = m.brains!.teams[1].players[0]!.kp;
    m.step();
    expect(kp.threat).toBe(true);
    const first = kp.actAt;
    while (m.world.bodyHits === 0) m.step();
    // it goes on towards the goal, turned: the same keeper starts again from here
    Object.assign(m.world.ball, { vx: dir * 20, vy: 2, vz: 2, x: dir * (L / 2 - 10) });
    const now = m.steps;
    m.step();
    expect(kp.threat).toBe(true);
    expect(kp.actAt).toBeGreaterThan(Math.max(first, now));
  });
});
