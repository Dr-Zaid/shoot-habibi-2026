/**
 * The words of Cup mode: the bracket, the next match, going out, the trophy, and the captions of extra time and the shoot-out. English here,
 * Arabic in cup-texts-ar.ts (same shape: a test keeps them equal). Like `t` (texts.ts), `ct` is a live binding: read it when you draw.
 */
import type { Lang } from '../lang';
import { cupAr } from './cup-texts-ar';

export const cupEn = {
  heading: 'Cup',
  rounds: ['Quarter-final', 'Semi-final', 'Final'],
  /** The round names over the bracket's columns (plural: the quarter-finals). */
  roundHeads: ['Quarter-finals', 'Semi-finals', 'Final'],
  roundsLower: ['quarter-final', 'semi-final', 'final'],
  pick: {
    whose: 'Your team for the cup',
    title: 'Three matches. One trophy.',
    body: 'Win a quarter-final, a semi-final and the final. A draw goes to extra time, then penalties. The cup is saved as you go: close the tab and carry on later.',
    settings: (half: number, level: string) => `${half}-minute halves, ${level}. Change them in Settings.`,
    onePlayer: 'The cup is for one player. Player 2 can watch, cheer and give bad advice.',
    choose: 'Choose your team',
  },
  bracket: {
    next: 'Next match',
    you: 'You',
    tbd: 'To be decided',
    playing: 'Being played',
    kickOff: 'Kick off',
    waiting: 'Waiting for the other results',
    waitingLine: 'The other matches of this round are being played. Your opponent will be known in a moment.',
    left: 'You left this match before the end. It is still waiting for you, and starts again at 0-0.',
    draw: 'A draw goes to extra time, then penalties.',
    newCup: 'Start a new cup',
    newCupSure: 'Sure? This cup is thrown away',
    through: ['Through to the semi-final!', 'Through to the final!', 'Champions!'],
    aet: 'a.e.t.',
    pens: (a: number, b: number) => `${a}-${b} pens`,
    versus: 'v',
  },
  out: {
    heading: 'Out of the cup',
    stamp: 'Next year',
    beaten: (team: string, score: string) => `${team} won ${score}.`,
    beatenExtra: (team: string, score: string) => `${team} won ${score} after extra time.`,
    beatenPens: (team: string, pens: string, score: string) => `${team} won ${pens} on penalties, after ${score}.`,
    jokes: [
      'Look on the bright side: you are still unbeaten in semi-finals.',
      'One match from the final. The final heard you were coming and hid.',
      'Runners-up! Silver is just gold being modest.',
    ],
    kind: 'Every great team loses one. The great ones come back the next day.',
    champion: (team: string) => `${team} went on to lift the cup.`,
    stillGoing: 'The rest of the cup is being played without you. How rude.',
    again: 'Try again',
  },
  champion: {
    heading: 'Champions!',
    line: (team: string) => `${team} win the Shoot Habibi Cup`,
    road: 'The road to the trophy',
    top: 'Top scorer',
    goals: (n: number) => `${n} ${n === 1 ? 'goal' : 'goals'}`,
    nobody: 'Won without a single goal. The defence would like a word.',
    again: 'Play another cup',
  },
  hud: {
    extraTime: 'Extra time',
    extraHalf: 'Extra time, second half. The sides change ends',
    penalties: 'Penalties',
    goal: (team: string) => `Goal ${team}`,
    saved: 'Saved!',
    missed: 'Missed',
    won: (team: string, a: number, b: number) => `${team} win ${a}-${b} on penalties`,
    pensTitle: 'Pens',
    afterExtra: 'After extra time',
    afterPens: 'After penalties',
    pensLine: (a: number, b: number) => `${a}-${b} on penalties`,
    watch: 'The cup is for one player. Player 2, enjoy the match from the sofa',
  },
};

export type CupTexts = typeof cupEn;
export const CUP_TEXTS: Readonly<Record<Lang, CupTexts>> = { en: cupEn, ar: cupAr };

export let ct: CupTexts = cupEn;
export function useCupLang(lang: Lang): void {
  ct = CUP_TEXTS[lang];
}
