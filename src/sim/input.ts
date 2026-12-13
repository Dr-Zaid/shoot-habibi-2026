import { BTN, shotStyleOf } from '../net/protocol';
import type { PadAim, PadState } from '../net/protocol';
import type { SimInput } from './world';

/**
 * Turns a state packet into what the simulation reads. Pure. `aim` is the phone's newest aiming packet (Milestone 4, step 3), when it
 * sent one: its tilt becomes `SimInput.aim`, which a match reads for a penalty or a free kick being aimed and for a goalkeeper's dive.
 * Left out (a keyboard, an old phone, no motion): the input has no `aim` and the stick aims instead.
 */
export function inputFromPad(s: PadState, aim?: PadAim | null): SimInput {
  const tilt = s.tilt;
  const buttonSprint = (s.buttons & BTN.sprint) !== 0;
  const base: SimInput = {
    x: s.stickX / 127,
    y: s.stickY / 127,
    pass: (s.buttons & BTN.pass) !== 0,
    shoot: (s.buttons & BTN.shoot) !== 0,
    through: (s.buttons & BTN.through) !== 0,
    long: (s.buttons & BTN.long) !== 0,
    sprint: buttonSprint ? 1 : tilt > 0 ? tilt / 127 : 0,
    close: tilt < 0 ? -tilt / 127 : 0,
  };
  // the shot bits (Round 7, section F): a finesse or a chip, and a finesse's way
  const shot = shotStyleOf(s.buttons);
  if (shot.style !== 'power') {
    base.shotStyle = shot.style;
    base.curl = shot.curl;
  }
  const a = aim === undefined ? s.aim : aim;
  if (a) base.aim = { x: a.lateral, y: a.pitch, twist: a.twist };
  return base;
}
