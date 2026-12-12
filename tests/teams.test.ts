import { describe, expect, it } from 'vitest';
import { FORMATION_SLOTS, HEIGHT_RANGE, RATING_KEYS, STARTERS, TEAM_SIZE, TeamDataError, parseTeam } from '../src/data/team';
import { AWAY_TEST, HOME_TEST } from '../src/data/teams';
import homeRaw from '../src/data/teams/home-test.json';

const clone = (): any => JSON.parse(JSON.stringify(homeRaw));

describe('the placeholder team files', () => {
  for (const [label, team, prefix] of [
    ['home-test.json', HOME_TEST, 'Home'],
    ['away-test.json', AWAY_TEST, 'Away'],
  ] as const) {
    it(`${label} loads and has the agreed shape`, () => {
      expect(team.placeholder).toBe(true);
      expect(team.formation).toBe('4-4-2');
      expect(team.players).toHaveLength(TEAM_SIZE);
      team.players.forEach((p, i) => {
        expect(p.name).toBe(`${prefix} ${i + 1}`);
        expect(p.height).toBeGreaterThanOrEqual(HEIGHT_RANGE[0]);
        expect(p.height).toBeLessThanOrEqual(HEIGHT_RANGE[1]);
        for (const k of RATING_KEYS) {
          expect(p.ratings[k]).toBeGreaterThanOrEqual(1);
          expect(p.ratings[k]).toBeLessThanOrEqual(99);
        }
      });
      // 11 starters in the formation's order, 7 on the bench with a goalkeeper
      expect(team.players.slice(0, STARTERS).map((p) => p.position)).toEqual([...FORMATION_SLOTS['4-4-2']]);
      expect(team.players.slice(STARTERS)).toHaveLength(7);
      expect(team.players.slice(STARTERS).some((p) => p.position === 'GK')).toBe(true);
      expect(new Set(team.players.map((p) => p.number)).size).toBe(TEAM_SIZE);
    });
  }

  it('the kits match the game so far: home blue and white, away red and black', () => {
    expect(HOME_TEST.kits.home.main).toBe('#3b82f6');
    expect(HOME_TEST.kits.home.second).toBe('#ffffff');
    expect(AWAY_TEST.kits.home.main).toBe('#ef4444');
    expect(AWAY_TEST.kits.home.second).toBe('#15171c');
  });

  it('the goalkeepers are good at goalkeeping and the others are not', () => {
    for (const t of [HOME_TEST, AWAY_TEST]) {
      for (const p of t.players) {
        if (p.position === 'GK') expect(p.ratings.goalkeeping).toBeGreaterThan(60);
        else expect(p.ratings.goalkeeping).toBeLessThan(30);
      }
    }
  });
});

describe('the team file loader', () => {
  it('accepts the good file untouched', () => {
    expect(parseTeam(clone(), 'x.json').name).toBe('Home test XI');
  });

  it('names the file and the field for bad data', () => {
    const bad = clone();
    bad.players[3].ratings.pace = 120;
    expect(() => parseTeam(bad, 'bad.json')).toThrow(TeamDataError);
    expect(() => parseTeam(bad, 'bad.json')).toThrow(/bad\.json: players\[3\]\.ratings\.pace: must be a whole number from 1 to 99, got 120/);
  });

  it('rejects the wrong number of players, a wrong starter position, a height out of range and a repeated shirt number', () => {
    const few = clone();
    few.players.pop();
    expect(() => parseTeam(few)).toThrow(/players: must be a list of 18/);

    const pos = clone();
    pos.players[9].position = 'CB';
    expect(() => parseTeam(pos)).toThrow(/players\[9\]\.position/);

    const tall = clone();
    tall.players[0].height = 2.2;
    expect(() => parseTeam(tall)).toThrow(/players\[0\]\.height/);

    const dup = clone();
    dup.players[5].number = dup.players[4].number;
    expect(() => parseTeam(dup)).toThrow(/shirt number/);
  });

  it('rejects things that are not a team at all', () => {
    expect(() => parseTeam(null)).toThrow(TeamDataError);
    expect(() => parseTeam([])).toThrow(TeamDataError);
    const c = clone();
    c.kits.home.main = 'blue';
    expect(() => parseTeam(c)).toThrow(/kits\.home\.main/);
    const f = clone();
    f.formation = '9-9-9';
    expect(() => parseTeam(f)).toThrow(/formation/);
  });
});
