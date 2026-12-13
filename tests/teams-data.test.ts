import { describe, expect, it } from 'vitest';
import {
  FORMATION_SLOTS, HEIGHT_RANGE, KIT_PATTERNS, LOOK_BEARDS, LOOK_BUILD_RANGE, LOOK_HAIR, LOOK_SKINS, NEUTRAL_STYLE, RATING_KEYS, STARTERS, STYLE_KEYS, TEAM_SIZE, TeamDataError, parseTeam,
} from '../src/data/team';
import { AWAY_TEST, HOME_TEST, TEAMS, teamById } from '../src/data/teams';
import { BEARD_STYLES, BUILD_RANGE, HAIR_STYLES, SKIN_TONES } from '../src/render/character';
import brazilRaw from '../src/data/teams/brazil.json';

const CRESTS = import.meta.glob('/public/assets/crests/*.svg', { query: '?raw', import: 'default', eager: true });
const RAW = import.meta.glob('/src/data/teams/*.json', { import: 'default', eager: true }) as Record<string, any>;
const IDS = ['brazil', 'italy', 'spain', 'argentina', 'prompt-united', 'hallucination-fc', 'deep-learning-rovers', 'sporting-tokens'];
const OUTFIELD = RATING_KEYS.filter((k) => k !== 'goalkeeping');
const clone = (): any => JSON.parse(JSON.stringify(brazilRaw));
const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
const starterAverage = (t: (typeof TEAMS)[number], k: (typeof RATING_KEYS)[number]) => mean(t.players.slice(1, STARTERS).map((p) => p.ratings[k]));

describe('the eight teams as data', () => {
  it('are these eight, in a fixed order, found by id', () => {
    expect(TEAMS.map((t) => t.id)).toEqual(IDS);
    for (const id of IDS) expect(teamById(id)?.id).toBe(id);
    expect(teamById('nobody')).toBeUndefined();
    expect(teamById('home-test')).toBe(HOME_TEST);
    expect(teamById('away-test')).toBe(AWAY_TEST);
    expect(TEAMS.filter((t) => t.type === 'national').map((t) => t.name)).toEqual(['Brazil', 'Italy', 'Spain', 'Argentina']);
    expect(TEAMS.filter((t) => t.type === 'club').map((t) => t.name)).toEqual(['Prompt United', 'Hallucination FC', 'Deep Learning Rovers', 'Sporting Tokens']);
    expect(new Set(TEAMS.map((t) => t.shortName)).size).toBe(8);
  });

  for (const team of TEAMS) {
    describe(team.name, () => {
      it('has 11 starters in the 4-4-2 slots and a bench of 7 with a second goalkeeper, unique shirt numbers, heights in range', () => {
        expect(team.formation).toBe('4-4-2');
        expect(team.players).toHaveLength(TEAM_SIZE);
        expect(team.players.slice(0, STARTERS).map((p) => p.position)).toEqual([...FORMATION_SLOTS['4-4-2']]);
        expect(team.players.slice(STARTERS).filter((p) => p.position === 'GK')).toHaveLength(1);
        expect(new Set(team.players.map((p) => p.number)).size).toBe(TEAM_SIZE);
        for (const p of team.players) {
          expect(p.height).toBeGreaterThanOrEqual(HEIGHT_RANGE[0]);
          expect(p.height).toBeLessThanOrEqual(HEIGHT_RANGE[1]);
          if (p.position === 'GK') expect(p.ratings.goalkeeping).toBeGreaterThan(60);
          else expect(p.ratings.goalkeeping).toBeLessThan(30);
        }
      });

      it('marks its names as drafts and is a real team, not a placeholder', () => {
        expect(team.draftNames).toBe(true);
        expect(team.placeholder).toBe(false);
      });

      it('gives every player a look and a one-line character, and the team a character, a crest file and a style', () => {
        for (const p of team.players) {
          expect(p.look).toBeDefined();
          expect(p.character?.length ?? 0).toBeGreaterThan(8);
          expect(p.character?.length ?? 0).toBeLessThan(90);
          expect(p.strongFoot === 'left' || p.strongFoot === 'right').toBe(true);
        }
        expect(team.character.length).toBeGreaterThan(10);
        expect(team.crest).toBe(`assets/crests/${team.id}.svg`);
        expect(Object.keys(CRESTS)).toContain(`/public/${team.crest}`);
        for (const k of STYLE_KEYS) {
          expect(team.style[k]).toBeGreaterThanOrEqual(0);
          expect(team.style[k]).toBeLessThanOrEqual(1);
        }
        expect(team.style).not.toEqual(NEUTRAL_STYLE);
        expect(team.traits.length).toBeGreaterThan(0);
      });

      it('has varied, natural looks: at least four skin tones, three hair styles, a beard on some and not all, builds in range', () => {
        const looks = team.players.map((p) => p.look!);
        expect(new Set(looks.map((l) => l.skin)).size).toBeGreaterThanOrEqual(4);
        expect(new Set(looks.map((l) => l.hair)).size).toBeGreaterThanOrEqual(3);
        const bearded = looks.filter((l) => l.beard !== 'none').length;
        expect(bearded).toBeGreaterThan(2);
        expect(bearded).toBeLessThan(15);
        expect(Math.max(...looks.map((l) => l.build)) - Math.min(...looks.map((l) => l.build))).toBeGreaterThan(0.08);
        for (const l of looks) {
          expect(l.build).toBeGreaterThanOrEqual(BUILD_RANGE[0]);
          expect(l.build).toBeLessThanOrEqual(BUILD_RANGE[1]);
        }
      });
    });
  }

  it('are balanced: starting averages in a narrow band, one a little stronger and one a little weaker', () => {
    const avg = TEAMS.map((t) => mean(OUTFIELD.map((k) => starterAverage(t, k))));
    expect(Math.max(...avg) - Math.min(...avg)).toBeLessThan(2.5);
    expect(Math.max(...avg)).toBeGreaterThan(Math.min(...avg) + 0.8);
    for (const a of avg) expect(Math.abs(a - 63.2)).toBeLessThan(1.6);
    const gk = TEAMS.map((t) => t.players[0]!.ratings.goalkeeping);
    expect(Math.max(...gk) - Math.min(...gk)).toBeLessThanOrEqual(4);
  });

  it('play in their own recognisable ways', () => {
    const by = (id: string) => teamById(id)!;
    const best = (k: (typeof RATING_KEYS)[number], ids: string[]) => ids.reduce((a, b) => (starterAverage(by(b), k) > starterAverage(by(a), k) ? b : a));
    const nationals = ['brazil', 'italy', 'spain', 'argentina'];
    expect(best('dribbling', nationals)).toBe('brazil'); // flair
    expect(best('tackling', nationals)).toBe('italy'); // the locked door
    expect(best('passing', IDS)).toBe('spain'); // passes you to death
    expect(best('stamina', nationals)).toBe('argentina'); // fights for everything
    expect(by('italy').players[0]!.ratings.goalkeeping).toBeGreaterThanOrEqual(by('brazil').players[0]!.ratings.goalkeeping);
    expect(best('stamina', ['prompt-united', 'hallucination-fc', 'deep-learning-rovers', 'sporting-tokens'])).toBe('prompt-united'); // high press
    expect(best('pace', ['prompt-united', 'hallucination-fc', 'deep-learning-rovers', 'sporting-tokens'])).toBe('deep-learning-rovers'); // counter-attack
    expect(best('heading', ['prompt-united', 'hallucination-fc', 'deep-learning-rovers', 'sporting-tokens'])).toBe('sporting-tokens'); // long ball
    // the chaos club's players differ most from each other
    const spread = (t: (typeof TEAMS)[number]) => mean(OUTFIELD.map((k) => { const v = t.players.slice(1, STARTERS).map((p) => p.ratings[k]); const m = mean(v); return Math.sqrt(mean(v.map((x) => (x - m) ** 2))); }));
    expect(IDS.filter((id) => spread(by(id)) >= spread(by('hallucination-fc')))).toEqual(['hallucination-fc']);
    // and the styles say the same thing
    expect(by('italy').style.lineHeight).toBeLessThan(0.3);
    expect(by('spain').style.directness).toBeLessThan(0.2);
    expect(by('sporting-tokens').style.directness).toBeGreaterThan(0.85);
    expect(by('prompt-united').style.pressing).toBeGreaterThan(0.85);
    expect(by('deep-learning-rovers').style.lineHeight).toBeLessThan(0.4);
  });
});

describe('the new fields of the team file', () => {
  it('a file without style, look, character, crest or draftNames still loads, with a neutral style', () => {
    expect(HOME_TEST.style).toEqual(NEUTRAL_STYLE);
    expect(HOME_TEST.draftNames).toBe(false);
    expect(HOME_TEST.crest).toBe('');
    expect(HOME_TEST.character).toBe('');
    expect(HOME_TEST.players[0]!.look).toBeUndefined();
    expect(HOME_TEST.kits.home.pattern).toBe('plain');
  });

  it('parses and checks the style: values from 0 to 1, no unknown keys', () => {
    const ok = clone();
    ok.style = { pressing: 1, tempo: 0, width: 0.25 };
    expect(parseTeam(ok, 's.json').style).toEqual({ ...NEUTRAL_STYLE, pressing: 1, tempo: 0, width: 0.25 });
    for (const bad of [{ pressing: 1.2 }, { tempo: -0.1 }, { width: 'wide' }, { speed: 0.5 }]) {
      const c = clone();
      c.style = bad;
      expect(() => parseTeam(c, 'bad.json')).toThrow(TeamDataError);
    }
    const c = clone();
    c.style = { pressing: 2 };
    expect(() => parseTeam(c, 'bad.json')).toThrow(/bad\.json: style\.pressing: must be a number from 0 to 1, got 2/);
    const notObj = clone();
    notObj.style = 0.5;
    expect(() => parseTeam(notObj)).toThrow(/style/);
  });

  it('checks the look of a player and the kit patterns and colours', () => {
    const c = clone();
    c.players[2].look.skin = 'purple';
    expect(() => parseTeam(c, 'bad.json')).toThrow(/players\[2\]\.look\.skin/);
    const b = clone();
    b.players[2].look.build = 1.5;
    expect(() => parseTeam(b, 'bad.json')).toThrow(/players\[2\]\.look\.build/);
    const h = clone();
    h.players[2].look.hairColour = 'brown';
    expect(() => parseTeam(h, 'bad.json')).toThrow(/hairColour/);
    const p = clone();
    p.kits.home.pattern = 'tartan';
    expect(() => parseTeam(p, 'bad.json')).toThrow(/kits\.home\.pattern/);
    const s = clone();
    s.kits.away.shorts = 'blue';
    expect(() => parseTeam(s, 'bad.json')).toThrow(/kits\.away\.shorts/);
    const d = clone();
    d.draftNames = 'yes';
    expect(() => parseTeam(d, 'bad.json')).toThrow(/draftNames/);
    const ch = clone();
    ch.players[0].character = '';
    expect(() => parseTeam(ch, 'bad.json')).toThrow(/character/);
  });

  it('uses the same skin, hair, beard and build words as the body (src/render/character.ts), so the two cannot drift', () => {
    expect([...LOOK_SKINS]).toEqual(Object.keys(SKIN_TONES));
    expect([...LOOK_HAIR]).toEqual([...HAIR_STYLES]);
    expect([...LOOK_BEARDS]).toEqual([...BEARD_STYLES]);
    expect([...LOOK_BUILD_RANGE]).toEqual([...BUILD_RANGE]);
  });

  it('uses every kit pattern at least once across the sixteen kits, and the team files hold only known fields in their kits', () => {
    const used = new Set(TEAMS.flatMap((t) => [t.kits.home.pattern, t.kits.away.pattern]));
    for (const p of KIT_PATTERNS) expect(used.has(p)).toBe(true);
    for (const id of IDS) {
      const raw = RAW[`/src/data/teams/${id}.json`];
      for (const which of ['home', 'away']) expect(Object.keys(raw.kits[which]).sort()).toEqual(['main', 'numberColour', 'pattern', 'second', 'shorts', 'socks']);
    }
  });
});
