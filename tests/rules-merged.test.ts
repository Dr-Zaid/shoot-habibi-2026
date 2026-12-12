import { describe, expect, it } from 'vitest';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import { chooseKicker } from '../src/sim/ai/freekick';
import { SIM } from '../src/sim/config';
import { Match } from '../src/sim/match';
import { offsideLine, OffsideWatch } from '../src/sim/rules/offside';
import type { SetPiece } from '../src/sim/rules/restarts';
import { ADDED } from '../src/sim/rules/stoppage';
import { NO_INPUT, World, type PlayerSpec, type SimInput } from '../src/sim/world';

/**
 * Milestone 4: the rules of steps 3 (free kicks and penalties), 4 (offside) and 5 and 6 (cards, sending off, added time, substitutions)
 * were built on three branches at once. These are the places where they meet: an offside's indirect free kick, a man sent off never
 * taking or facing a set piece nor being judged offside, a sent-off man walking round the bodies in his way, Law 7's extension of a
 * half for a penalty, and the added time of offsides, free kicks and penalties. Team 0 attacks +x in the first half; index = team * 11 + slot.
 */

const L = SIM.pitch.length;
const inp = (o: Partial<SimInput>): SimInput => ({ ...NO_INPUT, ...o });
const pl = (m: Match, i: number) => m.world.players[i]!;

/** A parked pitch with the laws' restarts on (and so offside), no brains: only the men of the scene matter; the rest wait far behind. */
function parked(opts: { addedTime?: boolean } = {}): Match {
  const m = new Match(HOME_TEST, AWAY_TEST, { seed: 1, kickoffTeam: 0, brains: false, ballPlay: false, restarts: 'laws', ...opts });
  let k = 0;
  for (let i = 0; i < 22; i++) {
    if (i % 11 === 0) continue;
    m.world.placePlayer(i, -50 + (i < 11 ? 0 : 2), -30 + k * 3, 0);
    k = (k + 1) % 20;
  }
  m.world.placePlayer(11, 50.5, 0, Math.PI);
  m.world.placeBall(0, 0);
  return m;
}

/** The passer (team 0, slot 9) plays a ground pass to A (team 0, slot 10), who stands beyond the second-last defender D (team 1, slot 1). */
const P = 9;
const A = 10;
const D = 12;
function playPassToA(m: Match): void {
  m.world.placePlayer(P, 20, 6, 0);
  m.world.placeBall(20.5, 6);
  m.world.placePlayer(A, 36, 6, 0);
  m.world.placePlayer(D, 30, 0, Math.PI);
  for (let s = 0; s < 5 && m.world.ball.owner !== P; s++) m.step();
  expect(m.world.ball.owner).toBe(P);
  for (let s = 0; s < 22; s++) m.step([...Array(22)].map((_, k) => (k === P ? inp({ pass: true }) : null)));
  m.step([...Array(22)].map((_, k) => (k === P ? inp({ x: 1, y: 0 }) : null)));
}

/** The attacker (team 0, slot 9) is brought down from behind by the defender (team 1, slot 9) at (x, 0), as in tests/rules-setpieces.test.ts. */
function foulAt(m: Match, x: number): void {
  const ATT = 9;
  const DEF = 20;
  m.world.placePlayer(ATT, x, 0, 0);
  m.world.placePlayer(DEF, x - 3, 0, 0);
  m.world.placeBall(x + 0.5, 0);
  for (let s = 0; s < 5 && m.world.ball.owner !== ATT; s++) m.step();
  expect(m.world.ball.owner).toBe(ATT);
  let slid = false;
  const n = m.refEvents.length;
  for (let s = 0; s < 300 && m.refEvents.length === n; s++) {
    const inputs: Array<SimInput | null> = new Array(22).fill(null);
    inputs[ATT] = inp({ x: 0.5 });
    if (!slid && Math.hypot(pl(m, ATT).x - pl(m, DEF).x, pl(m, ATT).y - pl(m, DEF).y) <= 1.7) {
      slid = true;
      inputs[DEF] = inp({ x: 1, slide: true });
    } else inputs[DEF] = slid ? NO_INPUT : inp({ x: 1 });
    m.step(inputs);
  }
  expect(m.refEvents.length).toBe(n + 1);
}

function until(m: Match, cond: (m: Match) => boolean, max = 3000): number {
  for (let s = 0; s < max; s++) {
    if (cond(m)) return s;
    m.step();
  }
  return max;
}

describe('offside with the laws: an indirect free kick', () => {
  it('play stops, and the defenders get an INDIRECT free kick where he became involved (Law 11)', () => {
    const m = parked();
    expect(m.offsideOn).toBe(true);
    playPassToA(m);
    until(m, (mm) => mm.offsideCount > 0, 400);
    expect(m.offsideCount).toBe(1);
    const ev = m.refEvents.find((e) => e.kind === 'offside')!;
    expect(ev.tackler).toBe(A);
    expect(ev.fouledTeam).toBe(1);
    expect(ev.severity).toBe(0);
    expect(ev.card).toBe('none');
    expect(ev.restart).toBe('freeKick');
    until(m, (mm) => mm.state === 'setPiece', 300);
    const sp = m.setPiece as SetPiece;
    expect(sp.kind).toBe('freeKick');
    expect(sp.direct).toBe(false); // indirect: a goal straight from it is a goal kick (tests/rules-setpieces.test.ts, the indirect free kick)
    expect(sp.team).toBe(1);
    expect(Math.hypot(sp.x - Math.min(ev.x, L / 2 - 0.5), sp.y - ev.y)).toBeLessThan(0.01);
    expect(sp.wall).toHaveLength(0); // no wall for an indirect kick
    expect(m.foulCount).toBe(0);
  });
});

describe('a man sent off is out of every set piece and of offside', () => {
  it('he does not take the free kick he would have taken, nor stand in the wall: both wait until he has walked off', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 3, kickoffTeam: 0 });
    for (let s = 0; s < 5; s++) m.step();
    const fx = L / 2 - 22;
    const fy = 4;
    const kicker = chooseKicker(m, 'freeKick', 0, fx, fy);
    // the defender nearest the middle of the wall's line would be in it
    let wallMan = -1;
    let best = Infinity;
    for (let i = 12; i < 22; i++) {
      const d = Math.hypot(pl(m, i).x - (fx + 9.5), pl(m, i).y - fy);
      if (d < best) {
        best = d;
        wallMan = i;
      }
    }
    m.world.placePlayer(wallMan, fx + 9.5, fy, Math.PI); // he stands right where the wall goes
    m.squads.noteRed(kicker, false);
    m.squads.noteRed(wallMan, false);
    m.awardFreeKick(0, fx, fy);
    expect(m.state).toBe('stoppage');
    until(m, (mm) => mm.state === 'setPiece', 1200);
    const sp = m.setPiece as SetPiece;
    expect(sp.kind).toBe('freeKick');
    expect(pl(m, kicker).active).toBe(false);
    expect(pl(m, wallMan).active).toBe(false);
    expect(sp.taker).not.toBe(kicker);
    expect(pl(m, sp.taker).active).toBe(true);
    expect(sp.wall.length).toBeGreaterThanOrEqual(2);
    expect(sp.wall).not.toContain(wallMan);
    for (const j of sp.wall) expect(pl(m, j).active).toBe(true);
    expect(sp.targets[kicker]).toBeNull();
    expect(sp.targets[wallMan]).toBeNull();
  });

  it('a taker named in advance who is sent off before the set-up is replaced by another man', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 3, kickoffTeam: 0 });
    for (let s = 0; s < 5; s++) m.step();
    m.squads.noteRed(9, false);
    m.awardPenalty(0, 9);
    until(m, (mm) => mm.state === 'setPiece', 1200);
    const sp = m.setPiece as SetPiece;
    expect(sp.kind).toBe('penalty');
    expect(sp.taker).not.toBe(9);
    expect(pl(m, sp.taker).active).toBe(true);
  });

  it('a keeper sent off before a penalty: the outfield man who goes in goal faces it, in the keeper\'s body', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 3, kickoffTeam: 0 });
    for (let s = 0; s < 5; s++) m.step();
    m.squads.noteRed(11, false);
    m.awardPenalty(0);
    until(m, (mm) => mm.state === 'setPiece', 1200);
    const sp = m.setPiece as SetPiece;
    expect(sp.kind).toBe('penalty');
    expect(sp.keeper).toBe(11);
    expect(pl(m, 11).active).toBe(true);
    expect(pl(m, 11).keeper.side).toBe(1); // in the goal team 1 defends in the first half
    expect(m.squads.rosterOf(11)).not.toBe(0); // an outfield man of the team file
    expect(m.world.players.filter((p) => p.team === 1 && p.active)).toHaveLength(10);
    // the taker is let go with everybody where the law wants him: the new keeper on his line, between the posts
    until(m, (mm) => sp.goStep >= 0 || mm.state !== 'setPiece', 1200);
    expect(sp.goStep).toBeGreaterThan(0);
    expect(sp.legalAtGo).toBe(true);
    expect(Math.abs(pl(m, 11).x - L / 2)).toBeLessThan(1);
    expect(Math.abs(pl(m, 11).y)).toBeLessThan(SIM.goal.width / 2);
    // the penalty is taken and play goes on
    until(m, (mm) => mm.state !== 'setPiece', 1200);
    expect(sp.outcome).toBe('taken');
  });

  it('a man off the pitch is never the second-last opponent and never flagged', () => {
    const specs: PlayerSpec[] = [];
    for (let i = 0; i < 22; i++) specs.push({ team: i < 11 ? 0 : 1, x: 0, y: 0, heading: 0 });
    const w = new World(specs);
    for (let i = 0; i < 22; i++) w.setActive(i, true);
    for (let i = 0; i < 22; i++) if (i % 11 !== 0) w.placePlayer(i, i < 11 ? -45 : -44, -20 + (i % 11) * 3, i < 11 ? 0 : Math.PI);
    w.placePlayer(0, -50, 0, 0);
    w.placePlayer(11, 50.5, 0, Math.PI);
    w.placePlayer(D, 30, 0, Math.PI);
    // a defender sent off, his body left deep (the match parks it off the pitch; here it stands where it would matter most)
    w.placePlayer(13, 45, -5, Math.PI);
    w.setActive(13, false);
    const line = offsideLine(w, 0, 1);
    expect(line.secondLast).toBe(D);
    // an attacker sent off, his body beyond the line: a pass does not flag him
    w.placePlayer(8, 40, 8, 0);
    w.setActive(8, false);
    w.placePlayer(P, 10, -6, 0);
    w.placeBall(10, -6);
    const watch = new OffsideWatch(22);
    watch.clear(w);
    w.steps += 1;
    w.lastKick.step = w.steps - 1;
    w.lastKick.player = P;
    w.lastKick.x = 10;
    w.lastKick.y = -6;
    w.ball.owner = -1;
    w.ball.lastContact = P;
    watch.observe(w, [1, -1]);
    expect(watch.active).toBe(true);
    expect(watch.flagged[8]).toBe(false);
  });
});

describe('a person\'s substitutions and a set piece', () => {
  it('changes asked for the man he controls and for the likely taker go through at the penalty\'s stoppage; the penalty and then a free kick follow and play goes on (no deadlock, with no input from him)', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 3, kickoffTeam: 0, halfMinutes: 3, humans: [{ team: 0 }] });
    for (let s = 0; s < 5; s++) m.step();
    const bench = HOME_TEST.players.map((p, r) => ({ p, r })).filter(({ p, r }) => r >= 11 && p.position !== 'GK').map(({ r }) => r);
    const ctrl = m.controlled(0);
    const taker = chooseKicker(m, 'penalty', 0, L / 2 - 11, 0);
    expect(ctrl).toBeGreaterThan(0);
    expect(m.requestSubstitution(0, ctrl, bench[0]!)).toEqual({ ok: true });
    if (taker !== ctrl) expect(m.requestSubstitution(0, taker, bench[1]!)).toEqual({ ok: true });
    m.awardPenalty(0);
    expect(m.state).toBe('stoppage');
    const SPS = Math.round(1 / SIM.dt);
    expect(until(m, (mm) => mm.state === 'setPiece', 12 * SPS)).toBeLessThan(12 * SPS);
    expect(m.squads.roster[0][ctrl]).toBe(bench[0]);
    const sp = m.setPiece as SetPiece;
    expect(sp.kind).toBe('penalty');
    expect(pl(m, sp.taker).active).toBe(true);
    expect(pl(m, m.controlled(0)).active).toBe(true);
    // a person's taker with no input is let go and, never shooting, the set-up ends within its grace: play goes on
    expect(until(m, (mm) => mm.state !== 'setPiece', 50 * SPS)).toBeLessThan(50 * SPS);
    // a free kick near goal next, taken by the computer or the person, likewise
    m.awardFreeKick(0, L / 2 - 22, 4);
    expect(m.state).toBe('setPiece');
    expect(until(m, (mm) => mm.state !== 'setPiece', 50 * SPS)).toBeLessThan(50 * SPS);
    expect(m.state).not.toBe('stoppage');
    expect(pl(m, m.controlled(0)).active).toBe(true);
  }, 60_000);
});

describe('the walk off', () => {
  it('a man sent off steers round a man standing in his way instead of pushing him along (the penalty after a denied goal: off in about 3 s, not 6)', () => {
    const m = parked();
    foulAt(m, 41);
    const e = m.refEvents[0]!;
    expect(e.card).toBe('red'); // a denied obvious goal-scoring chance, from behind
    const off = until(m, (mm) => mm.state === 'stoppage', 300);
    const walk = until(m, (mm) => mm.state !== 'stoppage', 1200);
    expect(off).toBeLessThan(120);
    expect(walk).toBeLessThan(Math.round(4.5 / SIM.dt));
    expect(m.state).toBe('setPiece');
    expect(m.setPiece?.kind).toBe('penalty');
  });
});

describe('Law 7: a half is extended for a penalty', () => {
  it('a penalty given as the half runs out is taken before half-time, and the half ends soon after', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 5, kickoffTeam: 0, halfMinutes: 3 });
    for (let s = 0; s < 5; s++) m.step();
    m.stepInHalf = m.halfSteps - 20;
    m.awardPenalty(0);
    const sp = m.setPiece as SetPiece;
    expect(sp.kind).toBe('penalty');
    let ended = -1;
    for (let s = 0; s < 60 * 30 && ended < 0; s++) {
      m.step();
      if (m.lastEvents.halfTime) ended = s;
    }
    expect(sp.takenStep).toBeGreaterThan(0); // taken in the first half, not wiped out by the half-time kick-off
    expect(sp.outcome).toBe('taken');
    expect(ended).toBeGreaterThan(20);
    expect(ended).toBeLessThan(60 * 20);
    expect(m.half).toBe(2);
  });

  it('nothing pending, the half ends on time', () => {
    const m = new Match(HOME_TEST, AWAY_TEST, { seed: 5, kickoffTeam: 0, halfMinutes: 3, brains: false, ballPlay: false });
    let s = 0;
    while (!m.lastEvents.halfTime && s < m.halfSteps + 10) {
      m.step();
      s++;
    }
    expect(s).toBe(m.halfSteps);
  });
});

describe('added time counts offsides, free kicks and penalties', () => {
  it('an offside stops play like a foul: it adds the foul\'s allowance; its free kick\'s set-up adds the rest when it is long', () => {
    const m = parked({ addedTime: true });
    playPassToA(m);
    until(m, (mm) => mm.offsideCount > 0, 400);
    expect(m.squads.added.lost[0]).toBe(ADDED.foul);
    until(m, (mm) => mm.state === 'setPiece', 300);
    until(m, (mm) => mm.state === 'play', 3000);
    expect(m.squads.added.lost[0]).toBeGreaterThanOrEqual(ADDED.foul);
  });

  it('a foul that gives a free kick, and one that gives a penalty, each add at least the foul\'s allowance (and the card\'s)', () => {
    const fk = parked({ addedTime: true });
    foulAt(fk, -20);
    const e1 = fk.refEvents[0]!;
    const card1 = e1.card === 'yellow' ? ADDED.yellow : e1.card === 'red' ? ADDED.red : 0;
    expect(fk.squads.added.lost[0]).toBeGreaterThanOrEqual(ADDED.foul + card1);
    const pen = parked({ addedTime: true });
    foulAt(pen, 41);
    until(pen, (mm) => mm.state === 'setPiece', 600);
    expect(pen.setPiece?.kind).toBe('penalty');
    expect(pen.squads.added.lost[0]).toBeGreaterThanOrEqual(ADDED.foul + ADDED.red);
  });
});
