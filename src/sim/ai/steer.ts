/**
 * From "how fast should I go, and which way" to a SimInput: the stick's length and the sprint amount that give a speed
 * through the same curves the world uses for a human (stick.ts), so a computer player runs at the speed he asked for and
 * every physics rule (acceleration, turning, stamina) applies to him as to anybody.
 */
import { SIM } from '../config';
import type { SimInput } from '../world';

const P = SIM.player;

/** Writes the stick and sprint that give `speed` (m/s) in the direction (dx, dy), a unit vector. Buttons are left alone (up). */
export function setMove(out: SimInput, dx: number, dy: number, speed: number): void {
  out.close = 0;
  if (speed <= 0.05) {
    out.x = 0;
    out.y = 0;
    out.sprint = 0;
    return;
  }
  let mag: number;
  let sprint = 0;
  if (speed <= P.jogSpeed) {
    // invert stickSpeed: up to walkBand it is a walk (to closeSpeed), then it rises to the jog speed
    const v = speed <= P.closeSpeed ? (speed * P.walkBand) / P.closeSpeed : P.walkBand + ((1 - P.walkBand) * (speed - P.closeSpeed)) / (P.jogSpeed - P.closeSpeed);
    // invert stickValue: nothing below the dead zone, a smooth rise to `stickFull`
    mag = P.stickDeadzone + v * (P.stickFull - P.stickDeadzone);
  } else {
    mag = 1;
    sprint = Math.min(1, (speed - P.jogSpeed) / (P.sprintSpeed - P.jogSpeed));
  }
  out.x = dx * mag;
  out.y = dy * mag;
  out.sprint = sprint;
}

/** A SimInput with nothing pressed. */
export function blankInput(): SimInput {
  return { x: 0, y: 0, pass: false, shoot: false, through: false, long: false, sprint: 0, close: 0 };
}
