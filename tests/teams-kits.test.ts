import { describe, expect, it } from 'vitest';
import { KIT_PATTERNS, type Kit } from '../src/data/team';
import { AWAY_TEST, HOME_TEST, TEAMS } from '../src/data/teams';
import { HEIGHT_RANGE, SKIN_TONES } from '../src/render/character';
import {
  CLASH_DISTANCE, KEEPER_KITS, PATTERN_COVERAGE, colourDistance, contrastRatio, deltaE2000, kitDistance, kitsClash, matchLooks, mixColours, paintShirtPattern, patternAmount, resolveKits,
} from '../src/render/kits';

const ALL = [...TEAMS, HOME_TEST, AWAY_TEST];
const keeperKit = (k: (typeof KEEPER_KITS)[number]): Kit => ({ main: k.shirt, second: k.shorts, numberColour: k.number, pattern: 'plain' });

describe('the clash rule', () => {
  it('measures colour distance sensibly', () => {
    expect(colourDistance('#ff0000', '#ff0000')).toBe(0);
    expect(colourDistance('#f6c400', '#f2b705')).toBeLessThan(CLASH_DISTANCE); // two yellows
    expect(colourDistance('#f6c400', '#1d3f9b')).toBeGreaterThan(60);
    expect(mixColours('#000000', '#ffffff', 0)).toBe('#000000');
    expect(mixColours('#000000', '#ffffff', 1)).toBe('#ffffff');
  });

  it('every ordered pair of the eight and the two test teams, a team against itself included, ends in kits that do not clash', () => {
    let changed = 0;
    for (const home of ALL) {
      for (const away of ALL) {
        const k = resolveKits(home, away);
        expect(k.home).toBe(home.kits.home);
        expect(k.away === away.kits.home || k.away === away.kits.away).toBe(true);
        expect(kitsClash(k.home, k.away), `${home.id} v ${away.id}: ${k.home.main} v ${k.away.main}`).toBe(false);
        expect(k.awayChanged).toBe(k.away !== away.kits.home);
        if (k.awayChanged) changed++;
      }
    }
    expect(changed).toBeGreaterThan(0); // the rule has something to do
    expect(changed).toBeLessThan(50);
  });

  it('counts a pattern and its second colour, not only the main colour', () => {
    const team = (id: string) => ALL.find((t) => t.id === id)!;
    // purple with teal chevrons melts into the blue of the plain test shirt at match distance: Prompt United changes
    expect(kitsClash(HOME_TEST.kits.home, team('prompt-united').kits.home)).toBe(true);
    expect(resolveKits(HOME_TEST, team('prompt-united')).awayChanged).toBe(true);
    // navy and sky stripes against the same plain blue
    expect(kitsClash(HOME_TEST.kits.home, team('deep-learning-rovers').kits.home)).toBe(true);
    // a yellow keeper is lost among Spain's yellow hoops, though the mix of that shirt is orange
    const yellowKeeper = keeperKit(KEEPER_KITS[0]!);
    expect(kitsClash(yellowKeeper, team('spain').kits.home)).toBe(true);
    for (const other of ALL) {
      const k = resolveKits(team('spain'), other);
      expect(k.homeKeeper, `spain v ${other.id}`).not.toBe(KEEPER_KITS[0]);
    }
  });

  it('no keeper wears a colour that any outfield shirt of the match shows, pattern included', () => {
    for (const home of ALL) {
      for (const away of ALL) {
        const k = resolveKits(home, away);
        for (const keeper of [k.homeKeeper, k.awayKeeper]) {
          for (const kit of [k.home, k.away]) {
            const shows = kit.pattern === 'plain' || PATTERN_COVERAGE[kit.pattern] < 0.15 ? [kit.main] : [kit.main, kit.second];
            for (const c of shows) expect(deltaE2000(keeper.shirt, c), `${home.id} v ${away.id}: keeper ${keeper.shirt} v ${c}`).toBeGreaterThanOrEqual(14);
          }
        }
      }
    }
  });

  it('keeps the first kit when it does not clash, and changes only when it does', () => {
    const k = resolveKits(HOME_TEST, AWAY_TEST);
    expect(k.away).toBe(AWAY_TEST.kits.home);
    expect(k.awayChanged).toBe(false);
    // two teams that both play in yellow: the second one changes
    const brazil = TEAMS[0]!;
    const tokens = TEAMS[7]!;
    expect(kitsClash(brazil.kits.home, tokens.kits.home)).toBe(true);
    expect(resolveKits(brazil, tokens).awayChanged).toBe(true);
    expect(resolveKits(tokens, brazil).awayChanged).toBe(true);
    // a team against itself plays its first and its second kit
    const self = resolveKits(brazil, brazil);
    expect(self.home).toBe(brazil.kits.home);
    expect(self.away).toBe(brazil.kits.away);
  });

  it('every team\'s two kits differ from each other', () => {
    for (const t of TEAMS) expect(kitDistance(t.kits.home, t.kits.away), t.id).toBeGreaterThan(CLASH_DISTANCE * 1.5);
  });

  it('both keepers differ from both outfield kits and from each other, in every pairing', () => {
    for (const home of ALL) {
      for (const away of ALL) {
        const k = resolveKits(home, away);
        const hk = keeperKit(k.homeKeeper);
        const ak = keeperKit(k.awayKeeper);
        for (const [name, keeper] of [['home', hk], ['away', ak]] as const) {
          expect(kitDistance(keeper, k.home), `${home.id} v ${away.id}: ${name} keeper v home kit`).toBeGreaterThanOrEqual(CLASH_DISTANCE);
          expect(kitDistance(keeper, k.away), `${home.id} v ${away.id}: ${name} keeper v away kit`).toBeGreaterThanOrEqual(CLASH_DISTANCE);
        }
        expect(kitDistance(hk, ak), `${home.id} v ${away.id}: keepers`).toBeGreaterThanOrEqual(CLASH_DISTANCE);
        expect(k.homeKeeper).not.toBe(k.awayKeeper);
      }
    }
  });

  it('the old test pair keeps the keeper kits the game has always used (mustard, then green)', () => {
    const k = resolveKits(HOME_TEST, AWAY_TEST);
    expect(k.homeKeeper).toBe(KEEPER_KITS[0]);
    expect(k.awayKeeper).toBe(KEEPER_KITS[1]);
  });
});

describe('the kits themselves', () => {
  const kits = TEAMS.flatMap((t) => (['home', 'away'] as const).map((w) => ({ id: `${t.id} ${w}`, kit: t.kits[w] })));

  it('are 16, in the flag colours or strong club colours, with no maker\'s mark or sponsor field', () => {
    expect(kits).toHaveLength(16);
    for (const { id, kit } of kits) {
      expect(Object.keys(kit).sort(), id).toEqual(['main', 'numberColour', 'pattern', 'second', 'shorts', 'socks']);
      expect(KIT_PATTERNS).toContain(kit.pattern);
    }
  });

  it('the national teams\' home kits use their flag\'s colours', () => {
    const near = (hex: string, flag: string[]) => flag.some((f) => colourDistance(hex, f) < 30);
    const flags: Record<string, string[]> = {
      brazil: ['#009c3b', '#ffdf00', '#002776', '#ffffff'],
      italy: ['#009246', '#ffffff', '#ce2b37'],
      spain: ['#aa151b', '#f1bf00'],
      argentina: ['#74acdf', '#ffffff', '#f6b40e'],
    };
    for (const [id, flag] of Object.entries(flags)) {
      const t = TEAMS.find((x) => x.id === id)!;
      for (const c of [t.kits.home.main, t.kits.home.second]) expect(near(c, flag), `${id} ${c}`).toBe(true);
    }
  });

  it('keep every shirt number readable on both colours of the shirt', () => {
    for (const { id, kit } of kits) {
      const main = contrastRatio(kit.numberColour, kit.main);
      expect(main, `${id} on the main colour`).toBeGreaterThanOrEqual(PATTERN_COVERAGE[kit.pattern] >= 0.3 ? 2 : 3);
      if (PATTERN_COVERAGE[kit.pattern] >= 0.3) expect(contrastRatio(kit.numberColour, kit.second), `${id} on the second colour`).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('the patterns', () => {
  const px = 1 / 512;
  const at = (p: (typeof KIT_PATTERNS)[number], du: number, y: number) => patternAmount(p, du, y, px, 0.48 * px);

  it('are all values from 0 to 1 over the whole shirt, and plain is always the main colour', () => {
    for (const p of KIT_PATTERNS) {
      for (let du = -0.5; du < 0.5; du += 0.013) for (let y = 0; y <= 0.48; y += 0.011) {
        const v = at(p, du, y);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
        if (p === 'plain') expect(v).toBe(0);
      }
    }
  });

  it('each one shows both colours, about as much of the second as PATTERN_COVERAGE says', () => {
    for (const p of KIT_PATTERNS.filter((x) => x !== 'plain')) {
      let sum = 0;
      let n = 0;
      let lo = 1;
      let hi = 0;
      for (let du = -0.5; du < 0.5; du += 0.004) for (let y = 0.02; y <= 0.46; y += 0.01) {
        const v = at(p, du, y);
        sum += v; n++; lo = Math.min(lo, v); hi = Math.max(hi, v);
      }
      expect(lo, p).toBeLessThan(0.1);
      expect(hi, p).toBeGreaterThan(0.9);
      expect(Math.abs(sum / n - PATTERN_COVERAGE[p]), p).toBeLessThan(0.15);
    }
  });

  it('have the shapes their names say', () => {
    // stripes run up and down: the same at every height; hoops run round: the same at every angle
    for (const du of [-0.4, -0.1, 0.07, 0.3]) expect(at('stripes', du, 0.05)).toBeCloseTo(at('stripes', du, 0.4), 6);
    for (const y of [0.03, 0.12, 0.3, 0.44]) expect(at('hoops', -0.3, y)).toBeCloseTo(at('hoops', 0.2, y), 6);
    // halves: one side of the middle of the front is the second colour, the other the first
    expect(at('halves', -0.2, 0.2)).toBe(0);
    expect(at('halves', 0.2, 0.2)).toBe(1);
    // the gradient goes from the main colour at the collar to the second at the hem
    expect(at('gradient', 0, 0.47)).toBeLessThan(0.05);
    expect(at('gradient', 0, 0.01)).toBeGreaterThan(0.9);
    // a sash crosses the front on a slant and leaves the sides and the back alone
    expect(at('sash', 0, 0.24)).toBeGreaterThan(0.9);
    expect(at('sash', 0.5, 0.24)).toBe(0);
    // chevrons point the same way on both sides of the middle
    expect(at('chevrons', -0.15, 0.2)).toBeCloseTo(at('chevrons', 0.15, 0.2), 6);
  });
});

/** A stand-in for the body's 1024 x 512 picture, with only what paintShirtPattern uses. */
function fakeAtlas(shirt: string, shorts: string, number: string) {
  const w = 1024;
  const h = 512;
  const data = new Uint8ClampedArray(w * h * 4);
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const put = (x: number, y: number, c: number[]) => { const i = (y * w + x) * 4; data[i] = c[0]!; data[i + 1] = c[1]!; data[i + 2] = c[2]!; data[i + 3] = 255; };
  const k = 1;
  const rowOf = (z: number) => Math.round((1 - (z - 0.83 * k) / (0.7 * k)) * h);
  const hem = rowOf(1.035);
  for (let y = 0; y < h; y++) for (let x = 512; x < w; x++) put(x, y, rgb(y < hem ? shirt : shorts));
  // a "number": a block of number colour on the chest at u = 0.75, with a half-mixed edge pixel
  for (let y = 120; y < 180; y++) for (let x = 512 + 370; x < 512 + 400; x++) put(x, y, rgb(number));
  put(512 + 369, 150, rgb(number).map((v, i) => Math.round((v + rgb(shirt)[i]!) / 2)));
  const g = {
    getImageData: (sx: number, sy: number, sw: number, sh: number) => {
      const out = new Uint8ClampedArray(sw * sh * 4);
      for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) for (let c = 0; c < 4; c++) out[(y * sw + x) * 4 + c] = data[((sy + y) * w + sx + x) * 4 + c]!;
      return { data: out, width: sw, height: sh };
    },
    putImageData: (img: { data: Uint8ClampedArray; width: number; height: number }, dx: number, dy: number) => {
      for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) for (let c = 0; c < 4; c++) data[((dy + y) * w + dx + x) * 4 + c] = img.data[(y * img.width + x) * 4 + c]!;
    },
  };
  const px = (x: number, y: number) => [...data.slice((y * w + x) * 4, (y * w + x) * 4 + 3)];
  return { canvas: { width: w, height: h, getContext: () => g as unknown as CanvasRenderingContext2D }, px, hem };
}

describe('painting a pattern onto the body\'s shirt picture', () => {
  it('changes shirt pixels only: the number, the shorts and the head half stay, and the number\'s soft edge keeps its mix', () => {
    const shirt = '#d9262c';
    const second = '#f6c400';
    const number = '#ffffff';
    const a = fakeAtlas(shirt, '#101010', number);
    paintShirtPattern(a.canvas, { pattern: 'hoops', main: shirt, second }, number, 1.8);
    // the number block is intact
    expect(a.px(512 + 385, 150)).toEqual([255, 255, 255]);
    // the shorts are intact, and so is the head half
    expect(a.px(512 + 100, a.hem + 30)).toEqual([16, 16, 16]);
    expect(a.px(100, 100)).toEqual([0, 0, 0]);
    // the shirt now has both colours, in hoops (the same colour all the way round at one height)
    const seen = new Set<string>();
    for (let y = 20; y < 330; y += 3) seen.add(a.px(512 + 20, y).join(','));
    expect(seen.has('217,38,44') && seen.has('246,196,0')).toBe(true); // (the soft edges between the bands add a few mixed ones)
    for (const y of [40, 100, 200, 300]) expect(a.px(512 + 20, y)).toEqual(a.px(512 + 300, y));  });
});

const CRESTS = import.meta.glob('/public/assets/crests/*.svg', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

describe('the eight crests (public/assets/crests)', () => {
  const entries = Object.entries(CRESTS).map(([path, svg]) => ({ id: path.split('/').pop()!.replace('.svg', ''), svg }));

  it('are one SVG per team, each different, small, with a viewBox and well-formed tags', () => {
    expect(entries.map((e) => e.id).sort()).toEqual(TEAMS.map((t) => t.id).sort());
    expect(new Set(entries.map((e) => e.svg)).size).toBe(8);
    for (const { id, svg } of entries) {
      expect(svg.startsWith('<svg '), id).toBe(true);
      expect(svg, id).toContain('viewBox="0 0 300 300"');
      expect(svg.length, id).toBeLessThan(16000);
      // every opening tag is closed or self-closing
      const open = [...svg.matchAll(/<([a-zA-Z]+)\b[^>]*?(\/?)>/g)].filter((m) => m[2] !== '/').map((m) => m[1]);
      const close = [...svg.matchAll(/<\/([a-zA-Z]+)>/g)].map((m) => m[1]);
      expect(open.sort(), id).toEqual(close.sort());
    }
  });

  it('use no letters, no pictures, no outside links and no scripts: only shapes, so nothing depends on a font or a file', () => {
    for (const { id, svg } of entries) {
      expect(svg, id).not.toMatch(/<(text|tspan|image|script|style|foreignObject|use)\b/);
      expect(svg.replace('xmlns="http://www.w3.org/2000/svg"', ''), id).not.toMatch(/(href|xlink|https?:|font)/);
    }
  });

  it('give each gradient and clip path its own name, so two crests on one page cannot mix them up', () => {
    const seen = new Map<string, string>();
    for (const { id, svg } of entries) {
      for (const m of svg.matchAll(/\bid="([^"]+)"/g)) {
        const name = m[1]!;
        expect(seen.has(name), `${name} in ${id} and ${seen.get(name)}`).toBe(false);
        seen.set(name, id);
      }
    }
  });
});

describe('a match drawn from any two teams', () => {
  it('has 22 looks, the files\' heights, faces from the files, patterns on the outfield shirts, plain keepers', () => {
    for (const [home, away] of [[TEAMS[0]!, TEAMS[4]!], [TEAMS[5]!, TEAMS[2]!], [TEAMS[7]!, TEAMS[0]!], [TEAMS[3]!, TEAMS[3]!]] as const) {
      const looks = matchLooks(home, away);
      const kits = resolveKits(home, away);
      expect(looks).toHaveLength(22);
      looks.forEach((l, i) => {
        const team = i < 11 ? home : away;
        const p = team.players[i % 11]!;
        expect(l.height).toBeGreaterThanOrEqual(HEIGHT_RANGE[0]);
        expect(l.height).toBeLessThanOrEqual(HEIGHT_RANGE[1]);
        expect(l.height).toBeCloseTo(p.height, 6);
        expect(l.number).toBe(p.number);
        expect(l.skin).toBe(SKIN_TONES[p.look!.skin]);
        expect(l.hair).toBe(p.look!.hair);
        expect(l.beard).toBe(p.look!.beard);
        expect(l.build).toBeCloseTo(p.look!.build, 6);
        const kit = i < 11 ? kits.home : kits.away;
        if (i % 11 === 0) {
          expect(l.shirtPattern).toBeUndefined();
          expect(l.kit.shirt).toBe((i < 11 ? kits.homeKeeper : kits.awayKeeper).shirt);
        } else {
          expect(l.kit.shirt).toBe(kit.main);
          expect(l.kit.number).toBe(kit.numberColour);
          if (kit.pattern === 'plain') expect(l.shirtPattern).toBeUndefined();
          else expect(l.shirtPattern).toEqual({ pattern: kit.pattern, main: kit.main, second: kit.second });
        }
      });
    }
  });

  it('is the same every time, and the two test teams still get their old fixed mix of faces', () => {
    expect(matchLooks(TEAMS[1]!, TEAMS[6]!)).toEqual(matchLooks(TEAMS[1]!, TEAMS[6]!));
    const a = matchLooks(HOME_TEST, AWAY_TEST);
    expect(a).toHaveLength(22);
    expect(new Set(a.map((l) => `${l.skin}${l.hair}${l.beard}`)).size).toBeGreaterThan(8);
    expect(a.every((l) => l.shirtPattern === undefined)).toBe(true);
  });
});
