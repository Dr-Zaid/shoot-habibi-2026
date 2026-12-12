/**
 * The two looks the game page draws, one per controller. Player 1 plays in blue, Player 2 in red (the colours the game
 * has always used for them, also the edge arrows), each with shorts that stand out from the shirt. Invented colours and
 * numbers; no team names, nobody here is a real player.
 * Both are 1.80 m or taller: the simulation's touch rhythm scales only below 1.80 m, so these need no change there.
 */
import { SKIN_TONES, type CharacterLook } from './character';

export const PLAYER_LOOKS: readonly [CharacterLook, CharacterLook] = [
  {
    // the review page's reference body (1.80 m, build 1), in a blue shirt and white shorts
    skin: SKIN_TONES.tan,
    hair: 'short',
    hairColour: '#2b1b12',
    beard: 'stubble',
    build: 1,
    height: 1.8,
    kit: { shirt: '#3b82f6', trim: '#ffffff', shorts: '#f4f6fa', socks: '#3b82f6', boots: '#14161b', number: '#ffffff' },
    number: 8,
  },
  {
    // taller and broader, dark curls and a goatee, in a red shirt and black shorts
    skin: SKIN_TONES.brown,
    hair: 'curlyTop',
    hairColour: '#16100c',
    beard: 'goatee',
    build: 1.06,
    height: 1.86,
    kit: { shirt: '#ef4444', trim: '#ffffff', shorts: '#15171c', socks: '#ef4444', boots: '#f2f2f2', number: '#ffffff' },
    number: 10,
  },
];
