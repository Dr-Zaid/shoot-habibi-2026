/**
 * The keyboard as a controller. It produces the same state shape a phone sends.
 * WASD or arrows move, Shift sprints, C is close control, J pass, K shoot, U through, I long.
 */
import { BTN } from '../net/protocol';
import type { PadState } from '../net/protocol';

const MOVE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

export class KeyboardController {
  private readonly down = new Set<string>();
  private seq = 0;
  /** True once any control key has been pressed. */
  used = false;

  attach(target: Window = window): void {
    target.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      if (this.isControlKey(e.code)) this.used = true;
      this.down.add(e.code);
    });
    target.addEventListener('keyup', (e) => this.down.delete(e.code));
    target.addEventListener('blur', () => this.down.clear());
  }

  private isControlKey(code: string): boolean {
    return MOVE_KEYS.has(code) || ['ShiftLeft', 'ShiftRight', 'KeyC', 'KeyJ', 'KeyK', 'KeyU', 'KeyI'].includes(code);
  }

  private has(...codes: string[]): boolean {
    return codes.some((c) => this.down.has(c));
  }

  read(nowMs: number): PadState {
    let x = 0;
    let y = 0;
    if (this.has('KeyA', 'ArrowLeft')) x -= 1;
    if (this.has('KeyD', 'ArrowRight')) x += 1;
    if (this.has('KeyW', 'ArrowUp')) y += 1;
    if (this.has('KeyS', 'ArrowDown')) y -= 1;
    const len = Math.hypot(x, y);
    if (len > 0) {
      x /= len;
      y /= len;
    }
    let buttons = 0;
    if (this.has('KeyJ')) buttons |= BTN.pass;
    if (this.has('KeyK')) buttons |= BTN.shoot;
    if (this.has('KeyU')) buttons |= BTN.through;
    if (this.has('KeyI')) buttons |= BTN.long;
    if (this.has('ShiftLeft', 'ShiftRight')) buttons |= BTN.sprint;
    const tilt = this.has('KeyC') ? -127 : 0;
    return {
      seq: this.seq++ & 0xff,
      stickX: Math.round(x * 127),
      stickY: Math.round(y * 127),
      buttons,
      tilt,
      rawTilt: 0,
      clock: Math.round(nowMs) & 0xffff,
    };
  }
}
