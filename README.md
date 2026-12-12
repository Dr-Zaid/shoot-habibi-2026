# Shoot Habibi 2026

A 3D football game for the browser where **your phone is the controller**.

The match plays on your computer screen. You hold your phone sideways: thumbs on the glass to move, pass and shoot, and you **lay the phone flatter to sprint**. A friend scans the same code with a second phone and plays against you on the same screen. No install, no account.

It is an original game, built from scratch by [Zaid Fouad](https://github.com/Dr-Zaid) with Claude Code, for everyone who grew up on the football games of the mid-2000s and misses how they felt: heavy players, a free ball, goals you had to earn.

## Status

**Early.** The game is being built in the open, one milestone at a time.

| # | Milestone | State |
| --- | --- | --- |
| 1 | Controller test: pair a phone by QR code, run a player around a pitch, sprint by tilting | In progress |
| 2 | Player movement: one footballer who moves like a footballer | Next |
| 3 | Core match: 11 against 11 | Planned |
| 4 | Rules, goalkeeper, set pieces, substitutions | Planned |
| 5 | Two players and Cup mode | Planned |
| 6 | Stadium, lighting, crowd, replays | Planned |
| 7 | The 8 teams | Planned |
| 8 | Sound | Planned |
| 9 | Public launch | Planned |

There is no public play link yet. It will be added here at launch.

## Run it yourself

You need [Node.js](https://nodejs.org) 22.12 or newer (24 is what it is built on), a computer, and a phone on the same Wi-Fi.

```
npm install
npm run dev
```

1. On the computer, open the `https://localhost:5173` address the terminal prints. Your browser will warn about the certificate, because the development server signs its own. Accept it.
2. Scan the QR code on the screen with your phone and accept the same warning.
3. Tap **Connect**, allow motion, hold the phone the way you would normally play, and tap **Set**.

The phone needs HTTPS before it will share its motion sensors, which is why the development server uses it.

Run the tests with `npm test`. `npm run test:e2e` pairs a simulated phone with the game in a headless browser.

## How it works

- **The phone talks straight to the computer.** After a short handshake through a public broker, input travels over a direct WebRTC link, 60 times a second.
- **Tilt is read from gravity.** The page works out how flat the phone is lying and compares it with the angle you set as neutral.
- **The match is a simulation, separate from the picture.** The code that decides what happens runs at a fixed 60 steps per second and knows nothing about drawing, so it can be tested without a browser.

The full design is in [docs/PRD.md](docs/PRD.md). What was looked up along the way is in [docs/research.md](docs/research.md). Each milestone has a plan in [docs/plans/](docs/plans/).

## Built with

TypeScript, [Vite](https://vite.dev), [three.js](https://threejs.org), [PeerJS](https://peerjs.com).

## Licence

The code is under the [MIT licence](LICENSE): use it, copy it, change it, as long as the copyright line stays.

The names and logos of Zaid AI Class and Evoslash, which will appear on the stadium boards, belong to Zaid Fouad and are not covered by that licence.
