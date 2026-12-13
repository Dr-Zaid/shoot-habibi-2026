import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PadFeed, linkGrade, momentOf } from '../../src/host/padfeed';
import type { PadFacts } from '../../src/host/padfeed';
import { isHostMessage } from '../../src/net/protocol';
import type { HudMessage } from '../../src/net/protocol';
import type { PadLink, PadTransport } from '../../src/net/transport';
import { JOIN, Joiner, troubleOf } from '../../src/pad/joiner';
import type { JoinState } from '../../src/pad/joiner';

describe('the hud message', () => {
  it('is accepted with any part of it, and refused when a part is wrong', () => {
    const ok: HudMessage[] = [{ t: 'hud' }, { t: 'hud', colour: '#F7C600', number: 10, name: 'Falafelinho', stamina: 80, link: 3, menu: false, moment: 'goal', line: '2 : 1' }];
    for (const m of ok) expect(isHostMessage(JSON.parse(JSON.stringify(m)))).toBe(true);
    for (const bad of [{ colour: 'red;background:url(x)' }, { number: '10' }, { name: 'x'.repeat(41) }, { stamina: null }, { menu: 1 }, { moment: 'party' }, { line: {} }]) expect(isHostMessage({ t: 'hud', ...bad })).toBe(false);
  });

  it('an old phone drops it', () => {
    // `isHostMessage` as it was before this message existed (commit 041d447), word for word
    const oldIsHostMessage = (m: unknown): boolean => {
      if (typeof m !== 'object' || m === null) return false;
      const o = m as Record<string, unknown>;
      switch (o.t) {
        case 'welcome':
          return typeof o.player === 'number';
        case 'full':
          return true;
        case 'ping':
          return typeof o.id === 'number';
        case 'possession':
          return o.v === 'attack' || o.v === 'defence';
        case 'pause':
          return typeof o.paused === 'boolean';
        default:
          return false;
      }
    };
    expect(oldIsHostMessage({ t: 'hud', number: 10, menu: true, moment: 'goal' })).toBe(false);
  });
});

describe('what the computer tells the phone', () => {
  const facts = (more: Partial<PadFacts> = {}): PadFacts => ({ colour: '#112233', number: 9, name: 'Nine', stamina: 1, menu: false, score: [0, 0], half: 1, finished: false, cards: 0, ...more });
  function setup() {
    const sent: { p: number; m: HudMessage }[] = [];
    const link = { connected: true, delayMs: 8, lostPercent: 0 };
    const feed = new PadFeed({ info: (p) => (p === 0 ? link : { ...link, connected: false }), sendHud: (p, m) => sent.push({ p, m }) });
    let now = 0;
    return { sent, link, feed, look: (f: PadFacts) => feed.frame((now += 100), () => f) };
  }

  it('everything once, then only what changed, and nothing to a phone that is not there', () => {
    const { sent, look } = setup();
    look(facts());
    expect(sent).toEqual([{ p: 0, m: { t: 'hud', colour: '#112233', number: 9, name: 'Nine', stamina: 100, link: 3, menu: false, lang: 'en' } }]);
    look(facts());
    look(facts({ stamina: 0.99 }));
    expect(sent.length).toBe(1);
    look(facts({ number: 7, name: 'Seven', stamina: 0.9 }));
    expect(sent[1]!.m).toEqual({ t: 'hud', number: 7, name: 'Seven', stamina: 90 });
  });

  it('a note (the kick-off prompt, "started without you") is sent once, and taken away with an empty one', () => {
    const { sent, look } = setup();
    look(facts({ note: 'Tap Pass to kick off' }));
    expect(sent[0]!.m.note).toBe('Tap Pass to kick off');
    look(facts({ note: 'Tap Pass to kick off' }));
    expect(sent.length).toBe(1);
    look(facts({ note: '' }));
    expect(sent[1]!.m).toEqual({ t: 'hud', note: '' });
  });

  it('a whole bar of stamina is at most 20 messages', () => {
    const { sent, look } = setup();
    for (let s = 1; s >= 0; s -= 0.002) look(facts({ stamina: s }));
    expect(sent.length).toBeLessThanOrEqual(21);
  });

  it('a phone that joins again gets everything again, and no old goal', () => {
    const { sent, feed, look } = setup();
    look(facts());
    look(facts({ score: [1, 0] }));
    expect(sent.at(-1)!.m).toEqual({ t: 'hud', moment: 'goal', line: '1 : 0' });
    feed.joined(0);
    look(facts({ score: [1, 0] }));
    expect(sent.at(-1)!.m.name).toBe('Nine');
    expect(sent.at(-1)!.m.moment).toBeUndefined();
  });

  it('knows a goal, a card, half time and full time, and that a new match is none of them', () => {
    expect(momentOf(facts(), facts({ score: [1, 0] }))).toEqual({ moment: 'goal', line: '1 : 0' });
    expect(momentOf(facts(), facts({ score: [0, 1] }))).toBeNull();
    expect(momentOf(facts(), facts({ cards: 1, lastCard: { card: 'red', number: 4 } }))).toEqual({ moment: 'red', line: 'Number 4' });
    expect(momentOf(facts(), facts({ half: 2 }))).toEqual({ moment: 'half', line: '0 : 0' });
    expect(momentOf(facts({ half: 2 }), facts({ half: 2, finished: true }))).toEqual({ moment: 'full', line: '0 : 0' });
    expect(momentOf(facts({ half: 2, finished: true, score: [3, 1] }), facts())).toBeNull();
  });

  it('grades the link by the targets of the PRD', () => {
    const l = (delayMs: number | null, lostPercent = 0) => linkGrade({ connected: true, delayMs, lostPercent });
    expect([l(null), l(12), l(45), l(120), l(12, 8), l(12, 30)]).toEqual([3, 3, 2, 1, 2, 1]);
  });
});

describe('joining', () => {
  class Link implements PadLink {
    open = true;
    channelKind = 'unreliable' as const;
    onMessage = () => {};
    onClose = () => {};
    sendControl(): void {}
    sendState(): void {}
    close(): void {
      this.open = false;
    }
  }
  /** Each entry answers one attempt: a link, an error text, or never. */
  function setup(answers: (Link | string | 'never')[]) {
    const tokens: unknown[] = [];
    const transport: PadTransport = {
      connect: (_room, hello) => {
        tokens.push(hello);
        const a = answers.shift() ?? 'never';
        if (a === 'never') return new Promise(() => {});
        return typeof a === 'string' ? Promise.reject(new Error(a)) : Promise.resolve(a);
      },
    };
    const j = new Joiner(transport, { t: 'hello', token: 'me' }, () => Date.now());
    const log: JoinState[] = [];
    j.onState = (s) => log.push(s);
    return { j, log, tokens };
  }
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  it('says what went wrong in three kinds', () => {
    expect(troubleOf('That room was not found. Check the code on the computer screen.')).toBe('room');
    expect(troubleOf('Link error (network): Lost connection to server.')).toBe('service');
    expect(troubleOf('No answer from the computer in 20 seconds. Is the game page still open?')).toBe('silent');
  });

  it('a service that is down fails at once, and Try again joins', async () => {
    const { j, log } = setup(['Link error (network): x', new Link()]);
    j.join('ABCD');
    await pass(1);
    expect(log.at(-1)).toEqual({ s: 'failed', why: 'service' });
    j.join('ABCD');
    await pass(1);
    expect(log.at(-1)).toEqual({ s: 'live' });
  });

  it('a service that never answers: says it is slow, then gives up, and a late answer is closed', async () => {
    // the first attempt's answer, kept: since Round 7 a failed first attempt is tried again by itself a few seconds later, and that is another attempt
    const answers: ((l: Link) => void)[] = [];
    const j = new Joiner({ connect: () => new Promise((r) => answers.push(r)) }, { t: 'hello', token: 'me' }, () => Date.now());
    const log: JoinState[] = [];
    j.onState = (s) => log.push(s);
    j.join('ABCD');
    await pass(JOIN.slowMs + 1);
    expect(log.at(-1)).toEqual({ s: 'looking', slow: true });
    await pass(JOIN.patienceMs - JOIN.slowMs);
    expect(log.at(-1)).toEqual({ s: 'failed', why: 'silent' });
    const l = new Link();
    answers[0]!(l);
    await pass(1);
    expect(l.open).toBe(false);
    expect(j.link).toBeNull();
  });

  it('a dropped link is looked for by itself, with the same token, until it is back', async () => {
    const first = new Link();
    const { j, log, tokens } = setup([first, 'Link error (network): x', 'That room was not found.', new Link()]);
    j.join('ABCD');
    await pass(1);
    first.onClose();
    expect(log.at(-1)).toEqual({ s: 'lost', long: false });
    await pass(1 + JOIN.retryMs[0]! + JOIN.retryMs[1]! + 50);
    expect(log.at(-1)).toEqual({ s: 'live' });
    expect(new Set(tokens.map((t) => JSON.stringify(t))).size).toBe(1);
    await pass(20_000);
    expect(log.filter((s) => s.s === 'lost').length).toBe(1);
  });

  it('a long loss says so once, and a tap on Try again tries at once', async () => {
    const first = new Link();
    const { j, log, tokens } = setup([first]);
    j.join('ABCD');
    await pass(1);
    first.onClose();
    await pass(JOIN.longMs + 10);
    expect(log.at(-1)).toEqual({ s: 'lost', long: true });
    const before = tokens.length;
    j.join('ABCD');
    expect(tokens.length).toBe(before + 1);
    expect(j.state.s).toBe('lost');
  });

  it('a link that went deaf is dropped, but not just because the phone was in a pocket', async () => {
    const { j } = setup([new Link()]);
    j.join('ABCD');
    await pass(1);
    const l = j.link!;
    await pass(JOIN.deafMs - 100);
    l.onMessage({ t: 'ping', id: 1 });
    await pass(JOIN.deafMs - 100);
    j.check();
    expect(j.state.s).toBe('live');
    // asleep for a minute, then back in the hand: it gets a moment to speak
    vi.setSystemTime(Date.now() + 60_000);
    j.woke();
    expect(j.state.s).toBe('live');
    vi.setSystemTime(Date.now() + 2600);
    j.check();
    expect(j.state.s).toBe('lost');
  });

  it('the computer started a new game (its room stays "not found"): after a while the phone says so, keeps trying, and joins a typed new code', async () => {
    const first = new Link();
    const fresh = new Link();
    const notFound = Array.from({ length: 40 }, () => 'That room was not found. Check the code on the computer screen.');
    const { j, log } = setup([first, ...notFound]);
    j.join('ABCD');
    await pass(1);
    first.onClose();
    await pass(JOIN.goneMs - 2500);
    expect(log.some((s) => s.s === 'lost' && s.gone)).toBe(false); // not yet: a reloaded computer may get its old code back
    await pass(5000);
    expect(log.at(-1)).toEqual({ s: 'lost', long: true, gone: true });
    expect(log.filter((s) => s.s === 'lost' && s.gone).length).toBe(1); // said once
    // the player types the new code from the big screen
    const tokens: string[] = [];
    (j as unknown as { transport: PadTransport }).transport.connect = (room) => {
      tokens.push(room);
      return Promise.resolve(fresh);
    };
    j.join('WXYZ');
    await pass(1);
    expect(tokens).toEqual(['WXYZ']);
    expect(log.at(-1)).toEqual({ s: 'live' });
  });

  it('the computer is called gone on time even while a later attempt hangs without an answer', async () => {
    const first = new Link();
    const { j, log } = setup([first, 'That room was not found.', 'never']);
    j.join('ABCD');
    await pass(1);
    first.onClose();
    await pass(JOIN.goneMs + 500);
    expect(log.at(-1)).toEqual({ s: 'lost', long: true, gone: true });
  });

  it('a room that comes back within a few seconds (the computer reloaded and kept its code) is never called gone', async () => {
    const first = new Link();
    const { j, log } = setup([first, 'That room was not found.', 'That room was not found.', 'That room was not found.', new Link()]);
    j.join('ABCD');
    await pass(1);
    first.onClose();
    await pass(10_000);
    expect(log.at(-1)).toEqual({ s: 'live' });
    expect(log.some((s) => s.s === 'lost' && s.gone)).toBe(false);
  });

  it('leaving is for good', async () => {
    const l = new Link();
    const { j, log, tokens } = setup([l]);
    j.join('ABCD');
    await pass(1);
    j.leave();
    l.onClose();
    await pass(30_000);
    expect(log.at(-1)).toEqual({ s: 'idle' });
    expect(tokens.length).toBe(1);
  });
});
