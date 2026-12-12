# Milestone 1, feedback round 1

Status: built 2026-12-12. Typecheck, unit tests, build and the headless whole-game test pass. Waiting for Zaid's test on his iPhone 11.

Zaid tested the controller spike on his iPhone 11. The core works: pairing, motion permission and tilt-to-sprint ("better than I thought"). This plan fixes what he found. Read [../../CLAUDE.md](../../CLAUDE.md) and [m1-controller-spike.md](m1-controller-spike.md) first; this file changes parts of that plan and wins where they differ.

## What he reported

| # | His words | Reading |
| --- | --- | --- |
| 1 | "The ball is not stuck [to the player]. If any player actually holds the ball, it should be stuck with him until he gets a kick or tackle, or he passes the ball." | Dribbling loses the ball too easily. Possession must hold. |
| 2 | "After I shoot the ball and enter it into the goal, my player is gone. I can't see it." | After a goal the ball returns to the centre and the camera follows it, leaving the player off screen by the goal. |
| 3 | "On my phone, the joystick becomes very big... It only appears to me: the Through, Long and a quarter of the other buttons. I can't do anything. I refresh it, and the same problem." | The page got zoomed in by Safari (most likely a two-thumb touch read as a pinch, or a double tap). Safari keeps the zoom after a refresh. |
| 4 | "We need to mimic the real joystick of PS5, but do not make it complicated because the game has become simple." | The stick should behave like a console thumbstick: always there, analog, returns to centre. Close control should come from pushing the stick gently, not from a separate gesture. |
| 5 | "Sensitivity is good, but I couldn't feel a lot." | The three sensitivity settings are too close together. |

The certificate warning is handled outside this plan.

## Fix 1: the ball stays with the player

Replace the "push the ball ahead and chase it" dribble with held possession.

- **Gaining the ball.** A player takes control of a loose ball when it is within 0.9 m of his feet, below 0.6 m high, and moving at less than 22 m/s relative to him. A faster ball bounces off him and stays loose. Nobody can take control during the 0.25 s after their own kick.
- **While he has it.** The ball is not simulated as a free body. Each step it is placed in front of his feet, in the direction he faces:
  - distance from his feet: 0.45 m at a walk, 0.7 m at a jog, up to 1.1 m at full sprint, blended by his real speed;
  - plus a small touch rhythm so it reads as dribbling and not as glue: the distance swings by up to 0.25 m in time with his stride (a full cycle every 0.45 s at a jog, faster at a sprint);
  - when he turns, the ball swings round to his new front over about 0.15 s. It does not teleport.
  - The ball's velocity is set to match its motion, so a kick starts from the right state and the shadow and spin look right.
- **Losing it.** Only four ways:
  1. he kicks it (pass, shoot, through, long);
  2. another player tackles: that player holds his Tackle button (the Shoot bit) within 1.3 m of the ball and is not behind the owner (within 120 degrees of the owner's front). The ball goes to the tackler;
  3. another player walks into the ball from the front with the owner standing still for more than 1 s (so two idle players do not lock);
  4. the owner is sprinting at full speed and reverses direction by more than 135 degrees within 0.3 s: the ball runs on 1.5 m and is loose. This is the only "heavy touch", and it keeps sprinting from being free.
- **Turning with the ball** stays as it is in the plan: tight at a jog, wide at a sprint.
- The possession message to the phones (`attack` / `defence`) follows the owner.
- A loose ball (after a kick, a rebound, a tackle that knocks it free) uses the existing free physics unchanged.

Unit tests: a jogging player keeps the ball through a full circle; a sprinting player keeps it in a straight line for 5 s; the ball leaves on pass and on shot and cannot be re-taken by the kicker for 0.25 s; a 25 m/s ball is not controlled and a 15 m/s ball is; a tackle from the front with the button takes it; a tackle from behind does not; running at the ball without the button does not take it from a moving owner; the sharp reverse at full sprint knocks it loose.

## Fix 2: nobody disappears

- **After a goal:** show the goal for 2 s, then put the ball on the centre spot and every active player back at his starting position, facing the centre. Sprint, stamina and power reset.
- **Camera:** it must always show the ball and every active player.
  - Target = the midpoint between the ball and the active players' centre, weighted two to one towards the ball.
  - If something would fall outside a safe frame (10 percent in from each screen edge), the camera pulls back smoothly, up to a limit that shows the whole pitch width.
  - It eases back in when everyone is close again.
- **Edge marker:** if a player is still off screen at the pull-back limit, draw a small arrow in his colour at the screen edge pointing to him.
- Expose in `window.__game` a function that returns each active player's and the ball's position in screen pixels, so tests can assert they are on screen.

## Fix 3: the phone page can never be zoomed

All of these, because the cause could not be reproduced without the phone:

- Viewport meta: add `minimum-scale=1`.
- A non-passive `touchstart` listener on `document` that calls `preventDefault()` whenever the play screen is showing, and on any screen when more than one finger is down. Pointer events still fire. Because this suppresses `click`, every control on the play screen (Pause, Set, gear, the settings panel's buttons) must work from `pointerup` instead of `click`.
- A double-tap guard: `preventDefault()` on a `touchend` that comes within 350 ms of the previous one, outside text inputs.
- `dblclick` prevented on `document`.
- **Self-heal:** listen to `visualViewport` `resize` and `scroll`. If `visualViewport.scale` is more than 1.01 or its offset is not zero, rewrite the viewport meta content (set it to a `maximum-scale=1` variant and back) to force Safari back to scale 1, and `scrollTo(0, 0)`. If it is still zoomed after 300 ms, show a full-screen message: "The screen is zoomed. Pinch with two fingers to zoom back out." Hide it when the scale returns to 1.
- Add `<meta name="apple-mobile-web-app-capable" content="yes">` and `<meta name="mobile-web-app-capable" content="yes">` so the page opens full screen when added to the Home Screen.
- Run this check on load too, because Safari restores the old zoom after a refresh.

Headless test: with a touch-enabled context, two fingers down on the play screen do not change `visualViewport.scale`; Pause, Set and the gear still work; simulate a zoomed state where possible and check the message appears.

## Fix 4: a stick like a console thumbstick, and simpler close control

- **Always visible.** The stick base and knob are drawn at rest at a home position (30 percent of the screen width from the left, 62 percent of the height from the top). Touching anywhere on the left half moves the base under the thumb. On release the knob springs to centre and the base returns home.
- **Analog.** Radius 60 px. Dead zone 12 percent. Between the dead zone and 92 percent the value rises smoothly; above 92 percent it is full.
- **Speed follows the stick:** up to 45 percent of the stick is a walk (top speed 2.5 m/s, the ball kept tightest: this is close control); from 45 to 100 percent it rises to the jog speed of 4.5 m/s. Tilt adds sprint on top, as before.
- **The "lift the phone towards you" gesture is off by default.** It stays in the settings as "Lift for close control: Off / On". The tilt bar on the phone shows sprint only when it is off.
- The keyboard keeps C as close control (it has no analog stick).

## Fix 5: sensitivity you can feel

Full sprint at 40, 25 and 14 degrees past neutral for Low, Normal and High. The dead zone scales with it: 10, 8 and 5 degrees (stop thresholds 2 degrees lower).

## Checks before it is called done

1. `npm run typecheck`, `npm test`, `npm run build` pass.
2. `npm run test:e2e` passes, extended with a "whole game" walk-through:
   - dribble in a full circle and a 5 s sprint: the ball is still the player's;
   - pass: the ball leaves, rolls, and is loose;
   - collect it again, shoot into the goal: the goal counts, then ball and player are back at their start, and both are inside the screen;
   - Player 2 joins, tackles Player 1 from the front with the button and gets the ball; running into him without the button does not;
   - throughout: every active player and the ball stay inside the screen;
   - the two-finger and control checks from Fix 3.
3. Nothing left listening on the test port.

## Rules for the builder

- Headless only. No visible browser windows.
- A preview server may be running on port 4173. It belongs to the orchestrating session: do not stop it and do not use that port.
- Stop every process you start.
- No git commands. No `.env` files. Do not edit `CLAUDE.md`, `README.md`, `docs/PRD.md` or anything under `making-of/`.
- Update the simulation config in one place (`src/sim/config.ts`, `TILT_CONFIG`) so values can be tuned without hunting.
- Report honestly: what passed, what failed with the output, what could not be checked without a phone.
