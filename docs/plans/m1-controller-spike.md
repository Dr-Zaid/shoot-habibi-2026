# Milestone 1: controller spike

Status: built 2026-12-12. Typecheck, unit tests, build and the headless pairing test pass. Waiting for Zaid's test on his iPhone 11 (list at the end of this file).

Read [../../CLAUDE.md](../../CLAUDE.md) and [../PRD.md](../PRD.md) sections 5, 6 and 7 first. This plan is the build spec for the milestone. It must be enough to build from without the conversation that produced it.

## Goal

Zaid opens a page on his Mac, scans a QR code with his iPhone 11, and runs a player around a pitch with a ball. Sprint comes from laying the phone flatter. A second phone can join. The screen shows how good the link is. He judges how tilt feels, and nothing else in the game is built until he has.

This is a spike. Graphics are simple shapes. What must be right: pairing, the link, the tilt maths, and the way the player and ball respond.

## What exists already

- `package.json` with dependencies installed: `three`, `peerjs`, `qrcode-generator`, and dev dependencies `vite`, `typescript`, `vitest`, `@vitejs/plugin-basic-ssl`, `@types/three`, `playwright-core`.
- Scripts: `dev`, `build`, `preview`, `test`, `typecheck`.
- Nothing else. No git repository. Do not create one.

## Files to create

```
index.html                 host page (the computer)
pad/index.html             controller page (the phone)
vite.config.ts             two pages, HTTPS (basic-ssl), server.host true, injects the LAN address
tsconfig.json              strict
.gitignore                 node_modules, dist
src/net/protocol.ts        packet format and control messages (pure, tested)
src/net/transport.ts       Transport interface + PeerJS adapter (host side and pad side)
src/input/tilt.ts          tilt maths (pure, tested)
src/input/keyboard.ts      keyboard as a controller, same shape of state as a phone
src/sim/                   spike simulation: players and ball, fixed 60 steps per second (pure, tested)
src/render/                three.js scene: pitch, goals, figures, ball, camera
src/host/main.ts           lobby with QR, wiring, debug overlay
src/pad/main.ts            connect, calibrate, stick, buttons, tilt, sounds, settings
tests/                     vitest unit tests + one headless pairing test
```

`src/sim/` and `src/input/tilt.ts` and `src/net/protocol.ts` import nothing from three.js or the browser.

## The link

### Room and pairing

- The host makes a 4-letter room code from `ABCDEFGHJKLMNPQRSTUVWXYZ`.
- Host peer id on the broker: `shoothabibi26-<CODE>`. The prefix keeps us apart from strangers on the shared public broker. On the `unavailable-id` error, make a new code and try again.
- The QR code holds `<origin>/pad/?room=<CODE>`. When the host page was opened on `localhost`, the origin in the QR must be the Mac's LAN address instead (injected by `vite.config.ts` from `os.networkInterfaces()`), or the phone cannot reach it.
- The lobby shows the QR code large, the room code in text, and the pad address in text.
- A room takes up to two controllers. First to connect is Player 1, second is Player 2. A third gets a `full` message and a clear screen saying the room is full.
- If a controller drops, its player stops, the overlay shows it, and the same phone can reconnect to the same room and get its player number back.

### Two channels per phone

Checked in the installed PeerJS source: it creates its data channel with `ordered: !!options.reliable` and never sets `maxRetransmits`, so its channel always retransmits. It also takes over `ondatachannel`. So:

| Channel | How | Carries |
| --- | --- | --- |
| Control | The PeerJS `DataConnection`, opened with `reliable: true`, JSON | hello, welcome, calibrated, feint, ping and pong, possession, pause, full |
| Input | A second channel made on `conn.peerConnection` by **both** sides after the PeerJS connection opens: `createDataChannel('input', { negotiated: true, id: 50, ordered: false, maxRetransmits: 0 })`, binary | The 8-byte state packet, 60 times a second |

Negotiated channels do not fire `ondatachannel`, so PeerJS is not disturbed. If creating the input channel fails, fall back to sending packets on the control channel and show "fallback: reliable" in the overlay.

### State packet (pad to host), 8 bytes

| Byte | Type | Meaning |
| --- | --- | --- |
| 0 | u8 | sequence number, wraps |
| 1 | i8 | stick x, -127 to 127 |
| 2 | i8 | stick y, -127 to 127 (up on the phone screen is positive) |
| 3 | u8 | buttons held: bit 0 pass, bit 1 shoot, bit 2 through, bit 3 long, bit 4 sprint button |
| 4 | i8 | tilt value: 1 to 127 sprint amount, -1 to -127 close control amount, 0 neutral |
| 5 | i8 | raw tilt in degrees from neutral, clamped to -90..90 (for the overlay) |
| 6-7 | u16 LE | pad clock in ms, low 16 bits |

The host keeps only the newest packet by sequence number and drops older ones. Buttons are sent as held state, so a lost packet costs nothing. One-off events (feint, pause) go on the control channel.

### Delay and link quality

- The host sends `ping` with an id on the control channel once a second. The pad answers `pong` at once. Network delay shown = round trip divided by 2, smoothed over 5 samples.
- The host counts input packets per second and sequence gaps (lost packets).
- The host reads `peerConnection.getStats()` every 2 seconds and shows the selected candidate type: `host` (same network, direct), `srflx` (direct through the router) or `relay`.

## The phone page

### Connect (one tap does everything Safari needs)

Inside the tap handler of **Connect**, in this order, with no `await` before the first two:

1. If `typeof DeviceMotionEvent.requestPermission === 'function'`, call it (keep the promise).
2. Create or resume the `AudioContext`.
3. Then await the permission result, ask for the screen wake lock if `navigator.wakeLock` exists, and open the link.

Motion states: `granted`, `denied`, `unsupported`. In the last two the controller still works: a **Sprint** button appears and the page says why. For `denied` on iPhone it explains how to allow motion again (close the tab and reopen, or clear the site's data in Settings > Safari).

Read the room from `?room=`. With no room in the address, show a 4-letter input.

### Calibrate

After the link opens: "Hold your phone the way you normally play, then tap Set." On **Set**, the current smoothed flatness angle becomes neutral. If neutral is over 70 degrees (nearly flat), say "hold it a little more upright" and ask again, because there is no room left to sprint. Send `calibrated`.

### Layout (landscape)

- Left half: floating stick. Touch anywhere, the stick appears under the thumb, radius 60 px, value from the offset. Releases to zero.
- Right half: four buttons in a 2 by 2 grid filling the half: bottom-left Pass, bottom-right Shoot, top-left Through, top-right Long. Labels switch to Press, Tackle, Switch, Help when the host sends `possession: defence`.
- Top centre, small: Pause, Set (recalibrate), a gear.
- Gear: sensitivity low, normal, high (full sprint at 35, 25, 18 degrees past neutral). Tilt on or off (off shows a Sprint button). Sound on or off.
- A thin bar at the top edge shows the current tilt value, so Zaid can see what the phone thinks without looking at the Mac.
- Portrait: a full-screen "turn your phone sideways".
- Each press: a 15 ms click from WebAudio and a short flash of the button. iPhone cannot vibrate.
- Pointer events with multi-touch. `touch-action: none`, no text selection, no callout, no zoom, no scroll, no pull-to-refresh. Viewport with `viewport-fit=cover` and safe-area padding.

### Tilt maths (`src/input/tilt.ts`)

Use the gravity vector from `devicemotion.accelerationIncludingGravity`. Do **not** use `deviceorientation` beta or gamma: held in landscape, gamma reaches its plus or minus 90 limit and flips exactly in the "lift towards you" range.

- Smooth the gravity vector with a time constant of 90 ms.
- **Flatness** = `atan2(|gz|, sqrt(gx² + gy²))` in degrees. 0 is the screen upright, 90 is flat on a table. Taking absolute values makes it the same on iPhone and Android (which report opposite signs) and in either landscape direction.
- **Delta** = flatness minus neutral. Positive is flatter.
- **Sprint:** starts when delta passes 8 degrees, stops when it drops under 6. Amount = `(delta - 8) / (full - 8)` clamped to 0..1, where `full` comes from the sensitivity setting.
- **Close control:** starts when delta passes -10, stops above -8. Amount = `(-delta - 10) / 15` clamped to 0..1.
- **Twist (feint):** roll = `atan2(gy, gx)` in degrees, unwrapped. A feint fires when roll changes by more than 18 degrees within 200 ms. 500 ms cooldown. Direction sign is multiplied by the landscape side (`screen.orientation.angle` or `window.orientation`). Send `feint` with `dir` -1 or 1.
- If `accelerationIncludingGravity` is null, treat motion as unsupported.

All thresholds live in one exported config object. Unit tests feed synthetic gravity vectors and check: neutral gives 0, the dead zone, hysteresis, full sprint at the right angle, close control, both platform signs, both landscape sides.

## The computer page

### Lobby

Title, QR code, room code, "or play with the keyboard". Shows "Player 1 connected" and "Player 2 connected" as phones join. The scene is already running behind the lobby. The first stick movement from any controller hides the lobby.

### Scene

- Pitch 105 by 68 metres with stripes and standard markings, two goals as simple frames, dark surround. No stadium.
- One figure per controller: a simple body and head with a clear facing direction, blue for Player 1, red for Player 2. A third, idle figure is not needed.
- A white ball with a round shadow on the grass. The shadow stays on the ground when the ball is in the air.
- Camera: high and wide from the side, follows the ball with a soft lag, looks slightly ahead.
- At each figure's feet: a power ring that fills while Pass, Shoot or Long is held, and a thin stamina arc.

### Simulation (starting values from PRD section 7)

- Fixed 60 steps per second, independent of frame rate.
- Stick direction is relative to the screen: up on the phone moves the player up the screen.
- Jog top speed 4.5 m/s at full stick. Sprint raises top speed up to 8.5 m/s in proportion to the sprint amount. Close control lowers it to 2.5 m/s.
- Reaching top speed takes about 2 seconds. Turning: tight at a jog; at sprint the player turns at a limited rate and loses up to a third of his speed in a 90 degree turn.
- Stamina: full sprint empties it in about 12 seconds, it refills in about 20. Empty stamina caps sprint at 6 m/s.
- Dribbling: when the player reaches the ball it is "at his feet" and he pushes it ahead with touches. Touch distance 0.6 m in close control, 1.2 m at a jog, up to 2.5 m at full sprint. Between touches the ball is free and rolls. A second player who gets to it first takes it.
- Pass (hold up to 0.6 s): ball leaves at 12 to 22 m/s along the stick direction, or the facing direction with no stick.
- Shoot (hold up to 0.8 s): 20 to 33 m/s with a little lift that grows with power.
- Through: a pass at two thirds of the pass speed. Long: 16 to 26 m/s launched at about 30 degrees.
- Ball: gravity, air drag, rolling friction that stops a 15 m/s pass in roughly 30 metres, bounce keeps 60 percent of height. It rebounds off the goal frame and stops in the net area. Out of play: it is placed back on the nearest point inside the pitch after one second.
- Feint: a quick sidestep of about 1 metre in the given direction.
- Possession message: the host sends `possession: attack` to a phone when its player has the ball at his feet and `defence` when the other player has it.

Unit tests for the simulation: top speeds for jog, sprint and close control; a pass travels and stops; the ball bounces lower each time; stamina drains and recovers; a fixed input sequence gives the same result twice.

### Keyboard

WASD or arrows to move, Shift sprint (full), C close control, J pass, K shoot, U through, I long. It appears as a controller named "Keyboard" and takes Player 1 if no phone has it.

### Debug overlay (on by default in this spike, key `D` toggles)

Per controller: player number, link state, channel type (unreliable or fallback), candidate type, **network delay in ms (label it "network only, round trip / 2")**, packets per second, lost percent, stick, buttons, raw tilt degrees, tilt value. Plus frames per second.

Expose `window.__game` with the simulation state and controller stats, for the headless test.

## Running it

- `npm run dev` serves HTTPS on all interfaces with a self-signed certificate. The terminal prints the LAN address.
- On the Mac, open `https://localhost:5173` and accept the certificate warning.
- On the phone, scan the QR code and accept the certificate warning in Safari.

**Not yet known:** whether iPhone Safari gives motion permission on a page whose self-signed certificate was accepted by hand. This is the first thing Zaid checks. If it does not, the fallback is a Netlify preview link or a tunnel, and either needs his yes because it puts the page on the public internet.

## Checks before it is called done

Run by the builder, without opening any visible browser window:

1. `npm run typecheck` passes.
2. `npm test` passes (protocol, tilt, simulation).
3. `npm run build` passes.
4. Headless pairing test: start the dev server, open the host page and the pad page in headless Chromium (`playwright-core` with `executablePath` pointing at the Chromium already in `~/Library/Caches/ms-playwright/`, `ignoreHTTPSErrors: true`, no browser download). The pad connects, sets neutral, a synthetic touch on the stick moves Player 1 in `window.__game`, and the overlay stats show packets arriving. A second pad page becomes Player 2. Stop the dev server afterwards.

What these checks cannot prove, and only Zaid's phone can: the motion permission on iPhone, how tilt feels, real delay on Wi-Fi and on mobile data, and whether the twist direction is the right way round.

## What Zaid tries (give him this list with the link)

1. Does the QR code open the page, and does **Connect** ask for motion?
2. After **Set**, does laying the phone flatter make the player sprint? Is the dead zone too big or too small?
3. Does lifting the phone towards you slow him into close control?
4. Can you hold a half sprint?
5. Try the three sensitivity settings. Which one feels right?
6. Twist the phone like a steering wheel. Does the player step the same way you twisted?
7. Can you find the four buttons without looking?
8. What does the delay number say on Wi-Fi? Then turn Wi-Fi off on the phone and try on mobile data.
9. Second phone: does it join as Player 2?
10. Play for five minutes. Is your wrist tired?

## Rules for the builder

- No visible browser windows. Headless only.
- Stop every server and process you start.
- No git commands. No `.env` files. Delete nothing outside files you created in this run.
- No new dependencies without a reason written in your final report.
- Add the real commands to the Commands section of `CLAUDE.md` once they have been run.
- Report honestly: what passed, what failed with the output, what was not checked.
