// Builds the eight team files (src/data/teams/<id>.json) from tools/teams/roster.mjs (people) and the team table below
// (kits, style, rating leanings). Deterministic: the same inputs give the same files, byte for byte.
//
//   node tools/teams-build.mjs            writes the eight files
//   node tools/teams-build.mjs --check    prints each team's average rating and does not write
//
// The numbers: every role starts from the shape of the two test teams (the balance of Milestones 3 and 4 was tuned on it), each
// player type moves it, each team leans it (what the team is good and bad at), a small seeded jitter makes each player himself,
// and last a lift moves all ten outfield ratings so the team's starting average lands on its target. Targets live in CALIBRATION:
// they were tuned with tools/teams-balance.mjs so that no team wins much more than 60 % of its matches.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NUMBERS, ROSTER, SLOTS } from './teams/roster.mjs';

const OUT = join(import.meta.dirname, '..', 'src', 'data', 'teams');
const KEYS = ['pace', 'acceleration', 'stamina', 'passing', 'shooting', 'shotPower', 'dribbling', 'tackling', 'heading', 'strength', 'goalkeeping'];
const OUTFIELD = KEYS.filter((k) => k !== 'goalkeeping');

// ------------------------------------------------------------------ the shapes

/** What each role is like at 75 average (taken from the test teams). Order as KEYS. */
const ROLE = {
  GK: [54, 57, 61, 48, 25, 56, 27, 24, 41, 62, 74],
  LB: [82, 77, 82, 57, 35, 54, 60, 66, 53, 63, 10],
  RB: [78, 76, 80, 57, 38, 55, 60, 66, 50, 64, 10],
  CB: [55, 56, 71, 52, 30, 54, 42, 80, 78, 82, 10],
  LM: [85, 83, 74, 58, 52, 58, 84, 42, 41, 50, 8],
  RM: [86, 86, 75, 59, 53, 57, 85, 40, 41, 48, 9],
  CM: [67, 65, 87, 67, 54, 65, 63, 66, 44, 64, 10],
  ST: [79, 81, 57, 49, 68, 87, 68, 31, 72, 70, 7],
};
/** Role of a slot for the ratings (a bench slot is the same as its position). */
const roleOf = (pos) => ROLE[pos];

/** Player types: a change to the role's ratings. */
const TYPES = {
  allround: {},
  sweeper: { pace: 6, acceleration: 4, passing: 12, dribbling: 8, goalkeeping: -3 },
  shotstopper: { goalkeeping: 4, strength: 4, pace: -4 },
  overlap: { pace: 5, stamina: 5, dribbling: 8, passing: 4, tackling: -4 },
  lockdown: { tackling: 8, strength: 6, pace: -4, dribbling: -6, passing: -2 },
  wall: { strength: 7, heading: 5, tackling: 5, pace: -6, acceleration: -4, dribbling: -4 },
  ballCB: { passing: 14, dribbling: 10, pace: 5, tackling: -2, heading: -6, strength: -6 },
  ballFB: { passing: 12, dribbling: 6, stamina: 2, tackling: -3, pace: -2 },
  tinyWinger: { pace: 4, acceleration: 7, dribbling: 6, strength: -12, heading: -10, shotPower: -8 },
  playmaker: { passing: 14, dribbling: 6, shooting: 6, tackling: -8, stamina: -6, strength: -4 },
  engine: { stamina: 8, tackling: 9, strength: 5, passing: -4, shooting: -4, dribbling: -4 },
  poacher: { shooting: 11, acceleration: 5, strength: -8, heading: -6, passing: -10, tackling: -2 },
  target: { heading: 12, strength: 12, shotPower: 3, pace: -10, acceleration: -8, dribbling: -8 },
};
/** Height by role (m), and what each type adds. */
const HEIGHT = { GK: 1.88, CB: 1.86, ST: 1.8, LM: 1.74, RM: 1.74, CM: 1.77, LB: 1.75, RB: 1.75 };
const TYPE_HEIGHT = { wall: 0.04, target: 0.05, shotstopper: 0.03, tinyWinger: -0.06, playmaker: -0.02, poacher: -0.02, sweeper: -0.03, engine: -0.01 };

// ------------------------------------------------------------------ the teams

/**
 * id -> everything about the team that is not a person.
 * `lean`: what the team is better (+) and worse (-) at, on every outfield player. `gk`: its keepers' goalkeeping lean.
 * `jitter`: how different players of the team are from each other (the chaos club has more).
 * `style`: pressing, tempo, width, directness, lineHeight (0 to 1), read later by the computer players.
 * `skins`: the mix the faces are drawn from (weights), natural for the team and never tied to a joke.
 */
const TEAMS = {
  brazil: {
    name: 'Brazil', shortName: 'BRA', type: 'national',
    character: 'Flair and tricks everywhere. Defending is somebody else\'s job.',
    traits: ['flair', 'dribbling', 'showboat'],
    style: { pressing: 0.5, tempo: 0.8, width: 0.85, directness: 0.4, lineHeight: 0.6 },
    lean: { dribbling: 9, pace: 3, acceleration: 4, passing: 2, shooting: 2, tackling: -8, strength: -6, heading: -5, stamina: -2 }, gk: -3, jitter: 4,
    skins: { fair: 1, light: 2, tan: 3, olive: 2, brown: 3, deep: 2 },
    kits: {
      home: { main: '#f6c400', second: '#0b8a3c', numberColour: '#14142b', pattern: 'sash', shorts: '#1d3f9b', socks: '#f6c400' },
      away: { main: '#1d3f9b', second: '#f6c400', numberColour: '#0a0420', pattern: 'halves', shorts: '#ffffff', socks: '#1d3f9b' },
    },
  },
  italy: {
    name: 'Italy', shortName: 'ITA', type: 'national',
    character: 'The locked door. Nobody scores here, and nobody leaves un-tired.',
    traits: ['catenaccio', 'strong', 'patient'],
    style: { pressing: 0.25, tempo: 0.4, width: 0.4, directness: 0.5, lineHeight: 0.2 },
    lean: { tackling: 9, strength: 7, heading: 6, stamina: 1, pace: -5, acceleration: -4, dribbling: -8, shooting: -5, shotPower: -2 }, gk: 5, jitter: 4,
    skins: { fair: 3, light: 3, tan: 2, olive: 3, brown: 1, deep: 0.4 },
    kits: {
      home: { main: '#f5f5f0', second: '#13904a', numberColour: '#0d5a2e', pattern: 'pinstripes', shorts: '#c8202f', socks: '#f5f5f0' },
      away: { main: '#c8202f', second: '#13904a', numberColour: '#ffffff', pattern: 'stripes', shorts: '#13904a', socks: '#c8202f' },
    },
  },
  spain: {
    name: 'Spain', shortName: 'ESP', type: 'national',
    character: 'Twelve passes before a shot. Eleven if somebody is in a hurry.',
    traits: ['possession', 'short-passing', 'patient'],
    style: { pressing: 0.7, tempo: 0.6, width: 0.6, directness: 0.1, lineHeight: 0.75 },
    lean: { passing: 12, dribbling: 4, stamina: 5, shooting: 0, shotPower: -3, strength: -6, heading: -6, pace: -3, tackling: -2 }, gk: -2, jitter: 4,
    skins: { fair: 2, light: 3, tan: 3, olive: 3, brown: 1.2, deep: 0.4 },
    kits: {
      home: { main: '#d9262c', second: '#f6c400', numberColour: '#0a0420', pattern: 'hoops', shorts: '#f6c400', socks: '#d9262c' },
      away: { main: '#1b2a6b', second: '#f6c400', numberColour: '#ffffff', pattern: 'plain', shorts: '#1b2a6b', socks: '#d9262c' },
    },
  },
  argentina: {
    name: 'Argentina', shortName: 'ARG', type: 'national',
    character: 'Every ball is personal. Every tackle is a conversation.',
    traits: ['fighter', 'tough', 'never-quit'],
    style: { pressing: 0.8, tempo: 0.65, width: 0.5, directness: 0.5, lineHeight: 0.55 },
    lean: { stamina: 7, tackling: 6, strength: 4, dribbling: 3, heading: 2, passing: -6, shotPower: 1 }, gk: 0, jitter: 4,
    skins: { fair: 2.5, light: 3, tan: 3, olive: 2, brown: 1.2, deep: 0.4 },
    kits: {
      home: { main: '#6cb4ee', second: '#ffffff', numberColour: '#12335a', pattern: 'hoops', shorts: '#ffffff', socks: '#6cb4ee' },
      away: { main: '#14233f', second: '#6cb4ee', numberColour: '#ffffff', pattern: 'sash', shorts: '#14233f', socks: '#6cb4ee' },
    },
  },
  'prompt-united': {
    name: 'Prompt United', shortName: 'PRU', type: 'club',
    character: 'High press. Asks for the ball back the moment it is lost, politely, and again.',
    traits: ['high-press', 'stamina', 'aggressive'],
    style: { pressing: 0.9, tempo: 0.8, width: 0.6, directness: 0.5, lineHeight: 0.85 },
    lean: { stamina: 9, pace: 3, tackling: 5, acceleration: 3, passing: -3, dribbling: -3, heading: -3, strength: -2 }, gk: 0, jitter: 4,
    skins: { fair: 2, light: 2.5, tan: 3, olive: 2.5, brown: 2.5, deep: 1.5 },
    kits: {
      home: { main: '#5b2de0', second: '#3ee8b8', numberColour: '#0a0420', pattern: 'chevrons', shorts: '#2a1370', socks: '#5b2de0' },
      away: { main: '#f2f0ff', second: '#5b2de0', numberColour: '#2a1370', pattern: 'plain', shorts: '#5b2de0', socks: '#f2f0ff' },
    },
  },
  'hallucination-fc': {
    name: 'Hallucination FC', shortName: 'HAL', type: 'club',
    character: 'Chaos. Brilliant, baffling, and never the same twice.',
    traits: ['chaos', 'wild', 'unpredictable'],
    style: { pressing: 0.55, tempo: 0.9, width: 0.8, directness: 0.65, lineHeight: 0.65 },
    lean: { shooting: 5, dribbling: 5, shotPower: 4, tackling: -7, passing: -6, stamina: -3 }, gk: -4, jitter: 14,
    skins: { fair: 2, light: 2.5, tan: 3, olive: 2.5, brown: 2.5, deep: 1.5 },
    kits: {
      home: { main: '#ff7a14', second: '#d4189a', numberColour: '#0a0420', pattern: 'gradient', shorts: '#d4189a', socks: '#ff7a14' },
      away: { main: '#16181d', second: '#b6f23a', numberColour: '#b6f23a', pattern: 'pinstripes', shorts: '#16181d', socks: '#16181d' },
    },
  },
  'deep-learning-rovers': {
    name: 'Deep Learning Rovers', shortName: 'DLR', type: 'club',
    character: 'Sits back, learns, then breaks away at pace. Hits the counter in layers.',
    traits: ['counter-attack', 'pace', 'disciplined'],
    style: { pressing: 0.35, tempo: 0.75, width: 0.55, directness: 0.75, lineHeight: 0.3 },
    lean: { pace: 7, acceleration: 7, passing: 2, shotPower: 3, tackling: 3, dribbling: -2, stamina: -3, strength: -5, heading: -3 }, gk: 1, jitter: 4,
    skins: { fair: 2, light: 2.5, tan: 2.5, olive: 2.5, brown: 2.5, deep: 2 },
    kits: {
      home: { main: '#122a7a', second: '#1f9bd8', numberColour: '#ffffff', pattern: 'stripes', shorts: '#122a7a', socks: '#1f9bd8' },
      away: { main: '#e8edf4', second: '#122a7a', numberColour: '#122a7a', pattern: 'plain', shorts: '#122a7a', socks: '#e8edf4' },
    },
  },
  'sporting-tokens': {
    name: 'Sporting Tokens', shortName: 'SPT', type: 'club',
    character: 'Long balls, big men. Pays for every pass and wastes none of them.',
    traits: ['long-ball', 'physical', 'direct'],
    style: { pressing: 0.4, tempo: 0.55, width: 0.45, directness: 0.92, lineHeight: 0.5 },
    lean: { strength: 7, heading: 9, shotPower: 7, passing: -8, dribbling: -7, pace: -1, stamina: 1, tackling: 2 }, gk: 2, jitter: 4,
    skins: { fair: 2, light: 2.5, tan: 3, olive: 2.5, brown: 2.5, deep: 1.5 },
    kits: {
      home: { main: '#f2b705', second: '#1c1f26', numberColour: '#2a62d6', pattern: 'halves', shorts: '#1c1f26', socks: '#f2b705' },
      away: { main: '#0f9d9a', second: '#f4efe1', numberColour: '#07302f', pattern: 'chevrons', shorts: '#0f9d9a', socks: '#f4efe1' },
    },
  },
};

/**
 * Per team: the starting average of the ten outfield ratings of the 11 starters (`out`) and the keepers' goalkeeping (`gk`).
 * Tuned with tools/teams-balance.mjs. The test teams are at 63.2 and 74.
 */
const CALIBRATION = {
  brazil: { out: 63.2, gk: 73 },
  italy: { out: 63.5, gk: 75 },
  spain: { out: 64.4, gk: 74 },
  argentina: { out: 62.9, gk: 74 },
  'prompt-united': { out: 63.8, gk: 74 },
  'hallucination-fc': { out: 63.2, gk: 73 },
  'deep-learning-rovers': { out: 62.4, gk: 73 },
  'sporting-tokens': { out: 63.0, gk: 74 },
};

// ------------------------------------------------------------------ looks

const HAIR_COLOURS = {
  dark: ['#16100c', '#1c1c1c', '#2b1b12', '#3a2a1e'],
  brown: ['#4a3020', '#5a3a20', '#6b4a2a'],
  light: ['#b08a52', '#c8a064', '#8a6a3c'],
  grey: ['#6a6a6a', '#8c8c8c'],
};

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const weighted = (r, table) => {
  const entries = Object.entries(table);
  let x = r() * entries.reduce((s, [, w]) => s + w, 0);
  for (const [k, w] of entries) if ((x -= w) <= 0) return k;
  return entries[entries.length - 1][0];
};
const pickOne = (r, list) => list[Math.floor(r() * list.length) % list.length];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round = (v, p) => Math.round(v * 10 ** p) / 10 ** p;

function lookFor(r, team, pos, type) {
  const skin = weighted(r, team.skins);
  const hair = weighted(r, { bald: 0.7, buzz: 3, short: 4.5, curlyTop: 2.8 });
  const darkSkin = skin === 'brown' || skin === 'deep';
  const hairColour = hair === 'bald' ? '#3a2a1e'
    : pickOne(r, darkSkin ? [...HAIR_COLOURS.dark, ...HAIR_COLOURS.dark, ...HAIR_COLOURS.brown.slice(0, 1)]
      : [...HAIR_COLOURS.dark, ...HAIR_COLOURS.brown, ...HAIR_COLOURS.brown, ...HAIR_COLOURS.light, ...(r() < 0.12 ? HAIR_COLOURS.grey : [])]);
  const beard = weighted(r, { none: 5.2, stubble: 3, goatee: 1.3, full: 1.5 });
  const bulk = { wall: 0.07, target: 0.07, lockdown: 0.04, shotstopper: 0.03, engine: 0.02, tinyWinger: -0.07, playmaker: -0.03, poacher: -0.02, overlap: -0.01 }[type] ?? 0;
  const build = clamp(round(1 + bulk + (r() - 0.5) * 0.1, 2), 0.92, 1.08);
  return { skin, hair, hairColour, beard, build };
}

// ------------------------------------------------------------------ ratings

function ratingsFor(r, team, pos, type, lift) {
  const base = roleOf(pos);
  const d = TYPES[type] ?? {};
  const isGk = pos === 'GK';
  const out = {};
  KEYS.forEach((k, i) => {
    let v = base[i] + (d[k] ?? 0);
    if (isGk) {
      if (k === 'goalkeeping') v += team.gk;
    } else if (k !== 'goalkeeping') {
      v += team.lean[k] ?? 0;
    }
    v += (r() - 0.5) * 2 * team.jitter * (k === 'goalkeeping' && isGk ? 0.3 : 1);
    out[k] = v;
  });
  return out;
}

function height(r, team, pos, type) {
  const h = HEIGHT[pos] + (TYPE_HEIGHT[type] ?? 0) + (r() - 0.5) * 0.08;
  return round(clamp(h, 1.66, 1.94), 2);
}

/** Builds one team's file object for given lifts (an offset added to every outfield rating, and one to goalkeeping). */
function buildTeam(id, cal) {
  const team = TEAMS[id];
  const roster = ROSTER[id];
  const r = rng([...id].reduce((s, c) => (s * 31 + c.charCodeAt(0)) >>> 0, 7));
  const lr = rng([...id].reduce((s, c) => (s * 17 + c.charCodeAt(0)) >>> 0, 99)); // looks have their own stream: a look never depends on a rating
  const raw = roster.players.map(([name, type, foot, line], i) => {
    const pos = SLOTS[i];
    return { name, type, foot, line, pos, number: NUMBERS[i], ratings: ratingsFor(r, team, pos, type, 0), height: height(r, team, pos, type), look: lookFor(lr, team, pos, type) };
  });
  // lift the ten outfield ratings of everyone so the starters' average of them is the target; goalkeepers' goalkeeping to the target
  const starters = raw.slice(1, 11);
  const avg = (ps, f) => ps.reduce((s, p) => s + f(p), 0) / ps.length;
  const outAvg = (shift) => avg(starters, (p) => avg(OUTFIELD.map((k) => ({ v: clamp(p.ratings[k] + shift, 1, 99) })), (x) => x.v));
  let lo = -40;
  let hi = 40;
  for (let n = 0; n < 60; n++) {
    const mid = (lo + hi) / 2;
    if (outAvg(mid) < cal.out) lo = mid; else hi = mid;
  }
  const shift = (lo + hi) / 2;
  // the starting keeper is exactly the target; his understudy is four points lower
  const gkTarget = (i) => (i === 0 ? cal.gk : cal.gk - 4);
  const players = raw.map((p, i) => {
    const ratings = {};
    for (const k of KEYS) {
      if (p.pos === 'GK') ratings[k] = clamp(Math.round(p.ratings[k] + (k === 'goalkeeping' ? gkTarget(i) - p.ratings.goalkeeping : 0)), 1, 99);
      else if (k === 'goalkeeping') ratings[k] = clamp(Math.round(p.ratings[k]), 1, 29); // outfield players keep a low goalkeeping rating
      else ratings[k] = clamp(Math.round(p.ratings[k] + shift), 1, 99);
    }
    return { name: p.name, number: p.number, position: p.pos, strongFoot: p.foot, height: p.height, ratings, look: p.look, character: p.line };
  });
  return {
    id,
    name: team.name,
    shortName: team.shortName,
    type: team.type,
    placeholder: false,
    draftNames: true,
    character: team.character,
    crest: `assets/crests/${id}.svg`,
    kits: team.kits,
    formation: '4-4-2',
    style: team.style,
    traits: team.traits,
    players,
  };
}

const check = process.argv.includes('--check');
mkdirSync(OUT, { recursive: true });
for (const id of Object.keys(TEAMS)) {
  const file = buildTeam(id, CALIBRATION[id]);
  const starters = file.players.slice(1, 11);
  const mean = starters.reduce((s, p) => s + OUTFIELD.reduce((t, k) => t + p.ratings[k], 0) / 10, 0) / 10;
  const gk = file.players[0].ratings.goalkeeping;
  console.log(id.padEnd(22), 'outfield avg', mean.toFixed(1), ' keeper', gk);
  if (!check) writeFileSync(join(OUT, `${id}.json`), `${JSON.stringify(file, null, 2)}\n`);
}
