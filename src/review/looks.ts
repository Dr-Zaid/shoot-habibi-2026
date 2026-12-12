/**
 * Looks for the review page. Kits are invented colours; numbers are arbitrary. Nobody here is a real player.
 * The first look is the one every action is drawn with (1.80 m, build 1, the solver's tested reference).
 */
import { SKIN_TONES, type CharacterLook } from '../render/character';

export const MAIN_LOOK: CharacterLook = {
  skin: SKIN_TONES.tan,
  hair: 'short',
  hairColour: '#2b1b12',
  beard: 'stubble',
  build: 1,
  height: 1.8,
  kit: { shirt: '#d62839', trim: '#ffffff', shorts: '#ffffff', socks: '#d62839', boots: '#1b1b1f', number: '#ffffff' },
  number: 8,
};

/** Six different looks for the lineup, shortest to tallest. */
export const LINEUP_LOOKS: CharacterLook[] = [
  {
    skin: SKIN_TONES.light,
    hair: 'curlyTop',
    hairColour: '#6b4424',
    beard: 'none',
    build: 0.92,
    height: 1.65,
    kit: { shirt: '#5ab0e8', trim: '#ffffff', shorts: '#ffffff', socks: '#5ab0e8', boots: '#f2f2f2', number: '#10304a' },
    number: 17,
  },
  {
    skin: SKIN_TONES.deep,
    hair: 'buzz',
    hairColour: '#120c0a',
    beard: 'full',
    build: 1.06,
    height: 1.72,
    kit: { shirt: '#ffd23f', sleeves: '#1d4ed8', trim: '#1d4ed8', shorts: '#1d4ed8', socks: '#ffd23f', boots: '#111111', number: '#1d4ed8' },
    number: 4,
  },
  MAIN_LOOK,
  {
    skin: SKIN_TONES.olive,
    hair: 'bald',
    hairColour: '#3a2a1e',
    beard: 'stubble',
    build: 1.1,
    height: 1.86,
    kit: { shirt: '#6d28d9', trim: '#f5c542', shorts: '#f5c542', socks: '#6d28d9', boots: '#f5c542', number: '#f5c542' },
    number: 5,
  },
  {
    skin: SKIN_TONES.brown,
    hair: 'curlyTop',
    hairColour: '#16100c',
    beard: 'goatee',
    build: 0.95,
    height: 1.91,
    kit: { shirt: '#f97316', trim: '#111111', shorts: '#111111', socks: '#f97316', boots: '#111111', number: '#111111' },
    number: 21,
  },
  {
    skin: SKIN_TONES.fair,
    hair: 'short',
    hairColour: '#b5562a',
    beard: 'none',
    build: 1.04,
    height: 1.95,
    kit: { shirt: '#f4f4f0', sleeves: '#1e2a55', trim: '#1e2a55', shorts: '#1e2a55', socks: '#f4f4f0', boots: '#1e2a55', number: '#1e2a55' },
    number: 2,
  },
];
