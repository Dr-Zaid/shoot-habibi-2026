/**
 * The words of Round 7 builder C: full screen and game controllers, on the computer's screens. English; the Arabic counterparts belong with
 * the rest of the language work (builder D): every key here needs one.
 */
export const lk = {
  fullscreen: 'Full screen',
  exitFullscreen: 'Exit full screen',
  /** A press that was not a click or a key (a controller's button) cannot start full screen in a browser. */
  fullscreenRefused: 'Press F on the keyboard, or click Full screen, to fill the screen',
  /** Help's page for game controllers. */
  controller: 'Game controller',
  gamepad: {
    heading: 'Game controller',
    buttons: 'Buttons',
    more: 'Sticks and triggers',
    sub: 'PlayStation, Xbox and most others, USB or Bluetooth. Plug it in or switch it on, then press any button. Two players in all: phones and controllers mix.',
    cross: 'Cross / A',
    square: 'Square / X',
    triangle: 'Triangle / Y',
    circle: 'Circle / B',
    leftStick: 'Left stick or d-pad',
    rightStick: 'Right stick',
    r2: 'R2 / RT',
    l2: 'L2 / LT',
    r1: 'R1 / RB + Shoot',
    l1: 'L1 / LB + Shoot',
    options: 'Options / Menu',
    move: 'Run',
    moveSay: 'Push a little to walk with the ball close',
    sprint: 'Sprint',
    sprintSay: 'As far as you push it',
    close: 'Close control',
    closeSay: 'As far as you push it',
    finesse: 'Finesse shot',
    finesseSay: 'Placed, and it curls. Push the right stick left to curl it left',
    chip: 'Chip shot',
    chipSay: 'High and soft, over the keeper',
    aim: 'Aim',
    aimSay: 'Penalties and free kicks, and the keeper’s dive',
    pause: 'Pause',
    inMenus: 'In menus: stick or d-pad moves, Cross / A is OK, Circle / B is Back.',
  },
  /** The notices when a controller comes or goes, and the slot's word. */
  pad: {
    name: { playstation: 'PlayStation controller', xbox: 'Xbox controller', nintendo: 'Nintendo controller', other: 'Controller' },
    joined: (n: number, name: string) => `${name}: Player ${n} is in`,
    back: (n: number, name: string) => `${name} is back: Player ${n} plays on`,
    left: (n: number, name: string) => `${name} unplugged (Player ${n}). Plug it back in`,
    full: 'Two players are already in. A seat is free when one leaves',
    unsupported: 'This controller has no standard layout, so it cannot be used. Try another',
    kick: 'Press Cross / A to kick off',
    /** The line at the foot of the menus when only controllers are in. */
    help: 'Stick or d-pad moves, Cross / A chooses, Circle / B goes back',
    in: 'Controller ready',
  },
} as const;
