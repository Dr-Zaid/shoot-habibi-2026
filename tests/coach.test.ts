import { describe, expect, it } from 'vitest';
import { coachHtml, coachMoment, momentNote } from '../src/ui/menu/coach';
import { cupWaiting } from '../src/ui/menu/waiting-cup';
import { initialState, reduce, type Facts } from '../src/ui/menu/machine';
import { DEFAULTS } from '../src/ui/menu/options';
import { newCup, withYourResult } from '../src/ui/menu/cup-model';

/** The second judge's round: what the buttons do at a set piece and a goal; Help's second meaning; a cup waiting after a reload. */
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const pen = (takerHuman: number, keeperHuman: number, striking = false) => ({ goalShow: false, setPiece: { takerHuman, keeperHuman, striking } });

describe('the reminder at a penalty, a free kick and a goal', () => {
  it('the taker is told to aim and shoot, never the defending words; the phone gets the same', () => {
    const m = coachMoment(pen(0, -1), 0, true)!;
    expect(m.kind).toBe('taker');
    const phone = text(coachHtml(m, 'defence', true));
    expect(phone).toMatch(/Tilt: aim.*Hold Shoot.*Twist: curl/);
    expect(phone).not.toMatch(/Switch|Help|Press|Tackle/);
    const keys = text(coachHtml(coachMoment(pen(0, -1), 0, false), 'defence', false));
    expect(keys).toMatch(/W A S D Aim/);
    expect(keys).toMatch(/K Hold Shoot, let go to shoot/);
    expect(momentNote(m)).toBe('Tilt to aim, hold Shoot, twist to curl');
    expect(momentNote(coachMoment(pen(0, -1), 0, false)!)).toBe('Stick to aim, hold Shoot, let go');
  });

  it('the keeper is told to dive, by tilt or stick', () => {
    const tilt = coachMoment(pen(-1, 0), 0, true)!;
    expect(tilt.kind).toBe('keeper');
    expect(text(coachHtml(tilt, 'defence', true))).toBe('Tilt left or right to dive');
    expect(text(coachHtml(coachMoment(pen(-1, 0), 0, false), 'defence', true))).toBe('Stick left or right to dive');
    expect(text(coachHtml(coachMoment(pen(-1, 0), 0, false), 'defence', false))).toBe('A D Dive as he strikes');
    expect(momentNote(tilt)).toMatch(/dive as he strikes/);
  });

  it('a goal being celebrated or replayed: any button skips', () => {
    const m = coachMoment({ goalShow: true, setPiece: null }, 0, true)!;
    expect(m.kind).toBe('skip');
    expect(text(coachHtml(m, 'attack', false))).toBe('Enter J Any button skips');
    expect(momentNote(m)).toBe('Any button skips');
  });

  it('open play, the other human\'s set piece, and the strike itself are the usual reminder', () => {
    expect(coachMoment({ goalShow: false, setPiece: null }, 0, true)).toBeNull();
    expect(coachMoment(pen(1, -1), 0, true)).toBeNull();
    expect(coachMoment(pen(0, -1, true), 0, true)).toBeNull();
    expect(text(coachHtml(null, 'attack', false))).toBe('U Through I Long J Pass K Shoot Shift Sprint');
  });
});

describe("Help's second meaning", () => {
  it('the defending reminder says that holding Help brings the keeper out', () => {
    expect(text(coachHtml(null, 'defence', false))).toMatch(/I Help hold: keeper out/);
  });
});

describe('a cup waiting after a reload', () => {
  const teams = ['brazil', 'italy', 'spain', 'argentina', 'a', 'b', 'c', 'd'];
  const facts = (cup: number | null): Facts => ({
    room: 'open', phones: [false, false], teams, playing: null, canSubstitute: false, graphics: 'Auto', players: 'realistic', sound: [], canZoom: true, canRecolour: true, cup: [], cupMatch: false, cupWaiting: cup,
  });
  it('the round of a cup in progress is known; none, or one that is over, is null', () => {
    expect(cupWaiting(null)).toBeNull();
    const c = newCup(teams, 'brazil', 7);
    expect(cupWaiting(c)).toBe(0);
    const won = withYourResult(c, [2, 0], null, false, true, []);
    expect(cupWaiting(won)).toBe(1); // the semi-final is next
    expect(cupWaiting(withYourResult(c, [0, 1], null, false, false, []))).toBeNull(); // out: nothing waits
  });
  it('the main menu focuses the Cup poster when a cup waits, and Quick match otherwise', () => {
    const open = (cup: number | null) => reduce(initialState({ ...DEFAULTS, learned: true }, 'title'), { t: 'open', screen: 'main' }, facts(cup)).state.focus;
    expect(open(1)).toBe('cup');
    expect(open(null)).toBe('quick');
  });
});
