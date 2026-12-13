/**
 * What the buttons do at the moments that are not open play (the second judge's finding 1): the taker of a penalty or a free kick near goal,
 * the keeper facing one, a goal being celebrated and replayed. One answer (`coachMoment`) feeds the corner reminder, the phone's note and the
 * phone's labels, so they agree. Pure: no page.
 */
import { key as keycap } from './art';
import { t } from './texts';

/**
 * What the buttons of the person playing do at a moment that is not open play: he takes a penalty or a free kick near goal (`taker`), he is the
 * keeper facing one (`keeper`), or a goal is being celebrated and replayed (`skip`: any button skips). `tilt`: his phone aims by tilting.
 */
export interface CoachMoment {
  kind: 'taker' | 'keeper' | 'skip';
  tilt: boolean;
}

/** What the moment needs to know: a goal is being shown, and the penalty or free kick near goal as drawn (src/render/aim.ts), if any. */
export interface MomentFacts {
  goalShow: boolean;
  setPiece: { takerHuman: number; keeperHuman: number; striking: boolean } | null;
}

/** The moment for human `h`, or null in open play. `tilt`: his phone sends its tilt for aiming. */
export function coachMoment(f: MomentFacts, h: number, tilt: boolean): CoachMoment | null {
  if (f.goalShow) return { kind: 'skip', tilt: false };
  const sp = f.setPiece;
  if (!sp || sp.striking) return null;
  if (sp.takerHuman === h) return { kind: 'taker', tilt };
  if (sp.keeperHuman === h) return { kind: 'keeper', tilt };
  return null;
}

/** The phone's note at that moment. */
export function momentNote(c: CoachMoment): string {
  if (c.kind === 'skip') return t.coach.skipPhone;
  if (c.kind === 'taker') return c.tilt ? t.coach.takerTilt : t.coach.takerStick;
  return c.tilt ? t.coach.keeperTilt : t.coach.keeperStick;
}

/**
 * The corner reminder's words: the four buttons in open play (they change with the ball), and at a penalty, a free kick or a goal what the
 * buttons do then, in the words of the hint under the aim mark (src/render/aim-mark.ts). Exported for the tests.
 */
export function coachHtml(moment: CoachMoment | null, mode: 'attack' | 'defence', phone: boolean): string {
  const c = t.controls;
  const k = t.coach;
  const cap = (key: string): string => (phone ? '' : keycap(key));
  const one = (keys: string, word: string, wide = false): string => `<span${wide ? ' class="run"' : ''}>${phone ? '' : keys}${word}</span>`;
  if (moment?.kind === 'skip') return one(phone ? '' : `${keycap('Enter')}${keycap('J')}`, phone ? k.skipPhone : k.skip, true);
  if (moment?.kind === 'taker') {
    if (phone && moment.tilt) return `${one('', k.aimTilt)}${one('', k.shoot)}${one('', k.curl, true)}`;
    return `${one(`${keycap('W')}${keycap('A')}${keycap('S')}${keycap('D')}`, phone ? k.aimStick : k.aim, true)}${one(cap('K'), k.shoot, true)}`;
  }
  if (moment?.kind === 'keeper') return one(phone ? '' : `${keycap('A')}${keycap('D')}`, phone && moment.tilt ? k.diveTilt : phone ? k.diveStick : k.dive, true);
  const words = mode === 'attack' ? [c.through, c.long, c.pass, c.shoot] : [c.switch, `${c.help} <small>${k.helpHold}</small>`, c.press, c.tackle];
  const keys = ['U', 'I', 'J', 'K'];
  return `${words.map((w, i) => `<span>${cap(keys[i]!)}${w}</span>`).join('')}<span class="run">${cap('Shift')}${c.sprint}${phone ? `: ${c.sprintPhone.toLowerCase()}` : ''}</span>`;
}

