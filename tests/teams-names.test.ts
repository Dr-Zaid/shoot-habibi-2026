import { describe, expect, it } from 'vitest';
import { TEAMS } from '../src/data/teams';
import { REAL_CLUB_NAMES, REAL_PLAYER_NAMES } from './teams-realnames';

/**
 * The 144 names are the joke, and they are invented. These checks are the mechanical part of the rule "no real player or club, and no small change
 * from one" (CLAUDE.md). The web search by hand is the other part; the names are drafts (`draftNames`) until Zaid approves them.
 */

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '');

function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return d[a.length]![b.length]!;
}

/** The first real name a word is equal to, a one-letter change from (two for long names), or contains. */
/** Ordinary words that only happen to contain a surname (checked by hand): not a copy of anybody. */
const ORDINARY_WORDS: Record<string, string> = { continue: 'contains "conti", but is the ordinary English word' };

export function realNameNear(word: string): string | undefined {
  const w = norm(word);
  if (w.length < 4 || ORDINARY_WORDS[w]) return undefined;
  return REAL_PLAYER_NAMES.find((r) => {
    if (r.length < 4) return false;
    if (w === r) return true;
    if (r.length >= 5 && w.length >= 5 && (w.includes(r) || r.includes(w))) return true;
    const tol = r.length >= 9 ? 2 : 1;
    return r.length >= 5 && distance(w, r) <= tol;
  });
}

const SUFFIX: Record<string, RegExp> = {
  brazil: /inho$/i,
  italy: /(ini|elli)$/i,
  spain: /ez$/i,
  argentina: /ito$/i,
};

describe('the 144 names', () => {
  const all = TEAMS.flatMap((t) => t.players.map((p) => ({ team: t.id, name: p.name })));

  it('are 144 and all different, in every team and across the teams', () => {
    expect(all).toHaveLength(144);
    expect(new Set(all.map((a) => norm(a.name))).size).toBe(144);
  });

  it('follow their team\'s pattern: -inho, -ini or -elli, -ez, -ito for the countries', () => {
    for (const [id, re] of Object.entries(SUFFIX)) {
      for (const a of all.filter((x) => x.team === id)) expect(a.name, `${id}: ${a.name}`).toMatch(re);
    }
  });

  it('give each club its own pattern: orders, fake titles, machine-learning words, billing words', () => {
    const names = (id: string) => TEAMS.find((t) => t.id === id)!.players.map((p) => p.name);
    expect(names('hallucination-fc').every((n) => /^(Dr|Prof) [A-Z][a-z]+$/.test(n))).toBe(true);
    // the other clubs: no shared words between the four clubs' names
    const words = (id: string) => new Set(names(id).flatMap((n) => n.toLowerCase().split(' ')));
    const clubs = ['prompt-united', 'hallucination-fc', 'deep-learning-rovers', 'sporting-tokens'];
    for (const a of clubs) for (const b of clubs) if (a < b) for (const w of words(a)) expect(words(b).has(w), `${a} and ${b} both use "${w}"`).toBe(false);
  });

  it('are not a real footballer\'s name or a small change from one', () => {
    const hits = all.flatMap((a) => a.name.split(' ').map((w) => ({ ...a, word: w, near: realNameNear(w) })).filter((x) => x.near));
    expect(hits).toEqual([]);
  });

  it('the check itself catches the real names it is meant to catch', () => {
    for (const real of ['Ronaldinho', 'Maradona', 'Messi', 'Zidane', 'Chicharito', 'Hernandez']) expect(realNameNear(real), real).toBeDefined();
    expect(realNameNear('Messy')).toBe('messi');
    expect(realNameNear('Maradonna')).toBe('maradona');
    expect(realNameNear('Falafelinho')).toBeUndefined();
  });

  it('are not rude in English, or the one the PRD warned about', () => {
    const rude = ['gay', 'fuck', 'shit', 'sex', 'porn', 'rape', 'nazi', 'cunt', 'dick', 'cock', 'slut', 'whore', 'negro', 'nigg', 'allah', 'jesus', 'muhammad', 'islam', 'jew'];
    for (const a of all) for (const r of rude) expect(norm(a.name).includes(r), `${a.name} contains "${r}"`).toBe(false);
  });
});

describe('the four club names', () => {
  const clubs = TEAMS.filter((t) => t.type === 'club').map((t) => t.name);
  it('are not a real club\'s name or a small change from one', () => {
    // generic club words ("united", "rovers", "sporting", "fc") say nothing about who is copied: compare what is left
    const generic = new Set(['united', 'rovers', 'sporting', 'fc', 'city', 'club', 'real', 'atletico', 'olympique', 'borussia', 'al', 'ac', 'inter', 'saint']);
    const core = (n: string) => norm(n.toLowerCase().split(' ').filter((w) => !generic.has(w)).join(''));
    for (const c of clubs) {
      for (const real of REAL_CLUB_NAMES) {
        const a = core(c);
        const b = core(real);
        if (a && b) expect(distance(a, b), `${c} vs ${real}`).toBeGreaterThan(2);
      }
    }
  });
  it('are the four from the PRD', () => {
    expect(clubs).toEqual(['Prompt United', 'Hallucination FC', 'Deep Learning Rovers', 'Sporting Tokens']);
  });
});
