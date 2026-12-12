import { BTN } from '../net/protocol';
import type { PadState } from '../net/protocol';
import type { SimInput } from './world';

/** Turns a state packet into what the simulation reads. Pure. */
export function inputFromPad(s: PadState): SimInput {
  const tilt = s.tilt;
  const buttonSprint = (s.buttons & BTN.sprint) !== 0;
  return {
    x: s.stickX / 127,
    y: s.stickY / 127,
    pass: (s.buttons & BTN.pass) !== 0,
    shoot: (s.buttons & BTN.shoot) !== 0,
    through: (s.buttons & BTN.through) !== 0,
    long: (s.buttons & BTN.long) !== 0,
    sprint: buttonSprint ? 1 : tilt > 0 ? tilt / 127 : 0,
    close: tilt < 0 ? -tilt / 127 : 0,
  };
}
