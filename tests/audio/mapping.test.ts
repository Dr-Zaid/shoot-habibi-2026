import { describe, expect, it } from 'vitest';
import { CALM, Mood, bedGains, excitementOf, whileHeld, type PlayView } from '../../src/audio/excitement';
import { Picker, WHISTLES, fromDb, frameVoice, kickVoice, netVoice, reactionParts, tapVoice, volumeGain } from '../../src/audio/mapping';
import { DEFAULTS, parseSettings } from '../../src/audio/settings';
import { makeFrame, makeKick, makeNet, makeTap } from '../../src/audio/synth';

const speeds = Array.from({ length: 35 }, (_, i) => i);

describe('loudness follows speed', () => {
  it('a faster ball is never quieter or duller, for a pass, a shot, the frame and the net', () => {
    for (const voice of [(v: number) => kickVoice(v, 'pass'), (v: number) => kickVoice(v, 'strike'), frameVoice, netVoice, tapVoice]) {
      for (let i = 1; i < speeds.length; i++) {
        expect(voice(i).gain).toBeGreaterThanOrEqual(voice(i - 1).gain);
        expect(voice(i).bright).toBeGreaterThanOrEqual(voice(i - 1).bright);
      }
    }
  });
  it('a full shot is at least 8 dB over a short pass, and a dribble touch is under both', () => {
    expect(kickVoice(28, 'strike').gain / kickVoice(7, 'pass').gain).toBeGreaterThan(fromDb(8));
    expect(tapVoice(8).gain).toBeLessThan(kickVoice(4, 'pass').gain * fromDb(-4));
  });
});

describe('the whistle', () => {
  it('has one blast for a kick-off, a foul and an offside, two for half time, three for full time, one long one for a card and a penalty', () => {
    const n = (c: keyof typeof WHISTLES) => WHISTLES[c].blasts.length;
    expect([n('kickOff'), n('foul'), n('offside'), n('restart'), n('halfTime'), n('fullTime'), n('card'), n('penalty')]).toEqual([1, 1, 1, 1, 2, 3, 1, 1]);
    for (const c of ['card', 'penalty'] as const) expect(WHISTLES[c].blasts[0]![1]).toBe('whistle-long');
    expect(WHISTLES.fullTime.blasts[2]![1]).toBe('whistle-long');
    expect(WHISTLES.penalty.seconds).toBeGreaterThan(3 * WHISTLES.foul.seconds);
  });
});

describe('excitement', () => {
  const play: PlayView = { state: 'play', ballX: 0, ballY: 0, ballVx: 0, team: 0, attackDir: [1, -1], shotBy: -1, restart: null };
  it('rises as an attack nears the goal, with a shot, and less for the visitors', () => {
    const at = (x: number) => excitementOf({ ...play, ballX: x, ballVx: 6 });
    expect(at(-40)).toBeLessThan(0.2);
    expect(at(20)).toBeGreaterThan(at(0));
    expect(at(40)).toBeGreaterThan(at(20));
    expect(excitementOf({ ...play, ballX: 40, shotBy: 0 })).toBeGreaterThan(excitementOf({ ...play, ballX: 40 }) + 0.2);
    expect(excitementOf({ ...play, team: 1, ballX: -40 })).toBeLessThan(excitementOf({ ...play, ballX: 40 }));
  });
  it('goes up in about a second, down over several, without a jump', () => {
    const m = new Mood();
    let last = m.value;
    const run = (target: number, seconds: number) => {
      for (let i = 0; i < seconds * 60; i++) {
        m.tick(target, 1 / 60);
        expect(Math.abs(m.value - last)).toBeLessThan(0.025);
        last = m.value;
      }
      return m.value;
    };
    expect(run(1, 1.5)).toBeGreaterThan(0.8);
    expect(run(CALM, 1.5)).toBeGreaterThan(0.5);
    expect(run(CALM, 12)).toBeLessThan(0.2);
  });
  it('ebbs but never falls silent while the match is held for a replay', () => {
    expect(whileHeld(1, 0)).toBe(1);
    const after = [1, 3, 6, 9, 30].map((s) => whileHeld(1, s));
    for (let i = 1; i < after.length; i++) expect(after[i]).toBeLessThan(after[i - 1]!);
    expect(after.at(-1)).toBeGreaterThan(0.39);
    expect(whileHeld(0.2, 9)).toBe(0.2);
  });
  it('keeps the murmur always and brings the restless loop only with an attack', () => {
    expect(bedGains(0).murmur).toBeGreaterThan(0.3);
    expect(bedGains(CALM).lively).toBe(0);
    expect(bedGains(0.9).lively).toBeGreaterThan(0.7);
  });
});

describe('variety', () => {
  it('never uses the same take twice in a row', () => {
    for (const rand of [Math.random, () => 0, () => 0.999999]) {
      const p = new Picker(rand);
      let last = '';
      for (let i = 0; i < 200; i++) {
        const name = p.pick(['roar-1', 'roar-2', 'roar-3']);
        expect(name).not.toBe(last);
        last = name;
      }
    }
  });
  it('gives the away goal a cheer from its corner and a groan, smaller than the home roar', () => {
    const crowd = (reaction: 'goalHome' | 'goalAway') => reactionParts({ kind: 'crowd', reaction, strength: 1, delay: 0 });
    expect(crowd('goalAway').map((p) => p.from[0])).toEqual(['cheer-away', 'groan-1']);
    expect(crowd('goalAway')[0]!.corner).toBe(true);
    expect(crowd('goalAway').every((p) => p.gain < crowd('goalHome')[0]!.gain)).toBe(true);
  });
});

describe('the sounds made in code', () => {
  const takes = [
    ...[0, 1, 2, 3].flatMap((i) => [makeKick(44100, i, 0.15), makeKick(44100, i + 10, 0.9)]),
    ...[0, 1, 2].flatMap((i) => [makeTap(44100, i), makeFrame(44100, i, 'post'), makeFrame(44100, i, 'bar'), makeNet(44100, i)]),
  ];
  it('are clean: no bad numbers, no peak over 0.9, starting and ending in silence', () => {
    for (const s of takes) {
      expect(s.every((v) => Number.isFinite(v))).toBe(true);
      expect(Math.max(...s.map(Math.abs))).toBeCloseTo(0.9, 3);
      expect(Math.abs(s[0]!)).toBeLessThan(0.02);
      expect(Math.abs(s.at(-1)!)).toBeLessThan(0.001);
    }
  });
  it('differ from take to take and are the same on every machine', () => {
    expect([...makeKick(44100, 0, 0.9)]).not.toEqual([...makeKick(44100, 1, 0.9)]);
    expect([...makeFrame(48000, 1, 'bar')]).toEqual([...makeFrame(48000, 1, 'bar')]);
  });
});

describe('settings', () => {
  it('come back as they were stored, and anything damaged becomes the quiet default', () => {
    expect(parseSettings('{"crowd":0.2,"match":1,"muted":true}')).toEqual({ crowd: 0.2, match: 1, muted: true });
    expect(parseSettings(null)).toEqual(DEFAULTS);
    expect(parseSettings('not json')).toEqual(DEFAULTS);
    expect(parseSettings('[3]')).toEqual(DEFAULTS);
    expect(parseSettings('null')).toEqual(DEFAULTS);
    expect(parseSettings('{"crowd":7,"match":"loud"}')).toEqual(DEFAULTS);
  });
  it('a slider at nothing is silence', () => {
    expect(volumeGain(0)).toBe(0);
    expect(volumeGain(1)).toBe(1);
  });
});
