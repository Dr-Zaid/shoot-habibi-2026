# Shoot Habibi 2026: product requirements

| | |
| --- | --- |
| Version | 0.6 |
| Date | 2026-12-12 |
| Owner | Zaid Fouad (tests and decides). Claude builds. |
| Status | Milestone 1 (the controller spike) is being built: Zaid said go on 2026-12-12. All scope decisions are made (section 16). |

Changes: 0.2 added what a study of a gameplay video showed. 0.3 adds Zaid's decisions: two players, Cup mode, tilt-to-aim set pieces, his own adverts on the boards, and the phone as controller only. It also proposes invented comic teams and players in place of renamed real ones. 0.4 adds his second round of answers: a bench with substitutions, player movement and physics as the first priority, open source on GitHub, and an early player movement spike. 0.5 records the name (Shoot Habibi 2026), invented comic teams, the MIT licence and public repository, and no spending on assets. 0.6 records Zaid's first test on his iPhone (2026-12-12): the ball stays with the player who has it, the stick works like a console thumbstick, and close control comes from the stick.

## 1. What this is

An original 3D football game that runs in the browser on a PC or Mac. **The player's phone is the controller**: thumbs on the glass for moving and kicking, and tilting the phone for sprint and close control. A friend can join with a second phone and play against you on the same screen. It is hosted on Netlify, so anyone can open a link and play. No install, no account. The code is open source on GitHub, so technical people can read it, run it and change it.

It is made for people who grew up on the football games of the mid-2000s and miss how they felt: heavy players, a free ball, goals you had to earn.

The video's story: Zaid built a whole football game using only Claude Code, and you play it by tilting your phone.

### The line this project does not cross

This is a **new game in that genre**. It is not a copy of any existing game.

- No existing game's name, logo, menus, on-screen match display, camera presets, music, commentary, animations, player ratings, squad data or team data are used or imitated.
- No official club or federation crests, league logos, kit-maker marks or shirt sponsors. Every crest is an original drawing.
- No lifelike faces of real people. Players are cartoon-style characters.
- No real players and no real clubs, under any name. Every player and club is invented for this game (section 13).
- Every asset is made for this project or comes with a licence that allows a public, monetised game. The licence is saved next to the asset.
- The reference game is never run from emulator or ROM sites.

## 2. Goals

In order of importance.

1. **The players move like footballers, and the ball behaves like a ball.** Running, walking, turning, passing, shooting and celebrating must look right, and the physics behind them must be real. Zaid named this the most important and the hardest part. The bar is not a number: it is Zaid watching a player move on screen and saying yes (Milestone 2).
2. **The phone controller feels good.** Tilt-to-sprint must feel natural within the first minute. This is the hook of the video.
3. **The match feels right.** Weight, a free ball, passing that matters, goals that are earned.
4. **Two friends on one screen.** A second phone joins in seconds.
5. **It looks as good as a browser game can.** A night stadium that makes people stop scrolling.
6. **It stays light.** It opens fast and runs smooth on an ordinary laptop: kick-off within a minute the first time, 60 frames per second. Goals 1 and 5 pull against this one, so every visual choice is checked against the budgets in section 11.
7. **It makes people laugh.** The team and player names are jokes.
8. **Anyone can play, and anyone can read the code.** A link for everyone, an open repository for the curious, and plenty of options in the menu.
9. **It is safe to publish.** Original name, look and sound, and every file in the repository is one we are allowed to share.

## 3. Not in version 1

- Playing the match on a phone screen. The phone is the controller only.
- Playing against another person over the internet. Two players share one screen.
- Leagues, seasons, career, transfers.
- Commentary. (Zaid: not for now.)
- A clean capture mode for recording. (Zaid: not needed.)
- Accounts, saved progress on a server, leaderboards.
- More than 8 teams.
- An in-game team editor screen. (Teams are data files, so they can be edited by hand.)

## 4. Who plays, and on what

| Player | Setup | Experience |
| --- | --- | --- |
| Zaid, recording the video | Laptop or PC screen, iPhone 11 as controller | The full experience. Everything is tuned for this. |
| A visitor with a computer and a phone | Any modern desktop browser, any recent iPhone or Android phone | Full experience. |
| Two friends | One computer screen, two phones | One against one. |
| A visitor with only a computer | Keyboard | Works, without the tilt. |
| A visitor who opens the link on a phone | | The phone shows: "Open this on a computer, then scan the code." |

## 5. Phone to computer: pairing and the link

### Pairing flow

1. On the computer, the visitor opens the site and presses **Play**.
2. The screen shows a large QR code and a 4-letter room code.
3. The visitor points the phone camera at the QR code. Safari opens the controller page with the room code already in the link.
4. The phone shows one button: **Connect**. That single tap asks for motion permission and opens the link to the computer.
5. The phone asks the visitor to hold it the way they normally would and tap **Set**. That angle becomes neutral.
6. The screen shows "Player 1 connected". The phone becomes the controller, and it also drives the menus.
7. **A second player** scans the same QR code at any time before kick-off and becomes Player 2. Each phone shows its player number and team colour.

### Rules for the link

| Rule | Detail |
| --- | --- |
| Direct | Input goes straight from phone to computer (WebRTC data channel). Netlify only serves files. |
| Small and fast | The phone sends its state 60 times a second: stick position, buttons, tilt. About 8 bytes each time. Old packets are dropped, never queued. |
| Swappable | All link code sits behind one `transport` interface. The first-handshake broker can be replaced without touching the game. |
| Two phones | One room holds up to two controllers. Each has its own link. |
| Honest | The delay in milliseconds can be shown on screen at any time (debug overlay). |
| Forgiving | If a link drops, the match pauses and that phone reconnects with the same room code by itself. |
| Targets | Under 30 ms added delay on the same Wi-Fi. Under 80 ms when the phone is on mobile data. Measured in Milestone 1. |

### Phone limits the design must respect

Found in research (see [research.md](research.md), section 2):

- Motion needs HTTPS and a tap. Without permission the controller still works, with an on-screen sprint button.
- iPhone Safari cannot vibrate. Every button press answers with a short click sound and a flash.
- iPhone Safari cannot lock to landscape. In portrait, the controller shows "turn your phone".
- The screen is kept awake with the wake lock where the phone supports it.

## 6. The controller

Held in landscape with two thumbs. The player looks at the big screen, not at the phone, so the layout has few, large zones that never move.

### Touch layout

| Zone | What it is |
| --- | --- |
| Left half | A stick like a console thumbstick. It is always visible, moves under the thumb wherever you touch, and springs back to centre. Push gently to walk with the ball tight (close control), push fully to run. |
| Right half | Four large buttons in a 2 by 2 grid. |
| Top centre, small | Pause, and **Set** to reset the neutral tilt. |

### Buttons

The four buttons keep their place. What they do depends on who has the ball. The label on each button changes with possession, as a learning aid.

| Button | Your team has the ball | The other team has the ball |
| --- | --- | --- |
| 1 (bottom left) | **Pass.** Ground pass towards where the stick points. Hold longer for a harder pass. | **Press.** Hold to chase the player on the ball. |
| 2 (bottom right) | **Shoot.** Hold to fill the power ring, release to strike. | **Slide tackle.** |
| 3 (top left) | **Through ball.** A pass into space ahead of a runner. | **Switch player.** Jump to the teammate nearest the ball. |
| 4 (top right) | **Long ball / cross.** Hold for distance. | **Call help.** A second teammate closes in. Hold: goalkeeper comes out. |

### Tilt gestures (the replacement for shoulder buttons)

Neutral is the angle the player set at pairing.

| Gesture | Action | Detail |
| --- | --- | --- |
| **Lay the phone flatter** (top edge away from you) | **Sprint** | Analog: the further you lay it, the faster the sprint. Nothing happens in the first 8 degrees. Full sprint at 25 degrees. Sprint uses stamina. Tested and approved by Zaid on his iPhone 11. |
| **Lift the phone towards you** (off by default) | **Close control** with the ball, **jockey** without it | After Zaid's first test, close control comes from pushing the stick gently, which is simpler. This gesture stays as an option in settings. |
| **Quick twist left or right** (like a steering wheel) | **Feint** | A body feint or step-over to that side. |

Tilt rules:

- The reading is smoothed so a shaky hand does not flicker between sprint and jog.
- Sprint switches on at one angle and off at a slightly smaller one, so it does not stutter at the edge.
- Sensitivity has three settings: low, normal, high (full sprint at 40, 25 and 14 degrees). They must feel clearly different.
- Every tilt gesture can be switched to an on-screen button in settings.
- All angles above are starting values. Milestone 1 exists to find the ones that feel right in Zaid's hands.

### Tilt to aim: penalties and free kicks

A second moment that only a phone can give.

| Moment | How it works |
| --- | --- |
| Taking a penalty or a free kick near goal | The camera goes low behind the kicker. Tilting the phone left, right and up moves an aim mark on the goal. Hold **Shoot** for power, release to strike. A twist at release adds curl. |
| Facing a penalty as the goalkeeper | A quick tilt left or right at the moment of the kick is the dive. |

This is tested with Zaid until it feels right. If tilt aiming does not feel good, the stick aims instead and the tilt version is dropped.

### Other inputs

| Input | Use |
| --- | --- |
| Keyboard | Arrows or WASD to move, four keys for the buttons, Shift for sprint. It exists because the automated tests need an input that is not a phone, and it doubles as the fallback for a visitor without one. |

## 7. The match

### How it should feel

| Quality | Requirement |
| --- | --- |
| Weight | Players speed up and slow down over time. At full sprint a sharp turn costs speed. At a jog turns are tight. |
| The ball belongs to the player who has it | A dribbling player keeps the ball at his feet, moving with small touches, until he kicks it or is tackled. (Zaid's rule from his first test: "it should be stuck with him until he gets a kick or tackle, or he passes".) A loose ball has its own physics: it rolls, bounces, slows on grass, curves with spin. |
| Passing matters | Pass accuracy depends on the passer's rating, body angle, power and pressure. A first-time pass is quicker and less accurate. |
| Earned goals | Shot accuracy falls with too much power, a bad angle, the weaker foot, sprinting, or a defender close by. Keepers are good. |
| Stamina | Sprinting drains it. A tired player is slower and less accurate. It recovers a little at half-time. |
| Flow | The referee plays advantage. Restarts are quick. No cut longer than 3 seconds between plays, and every one can be skipped. |
| Rhythm | A pass every two or three seconds in build-up play, and a real chance at goal about twice a minute. |

### Physics starting values

These are starting points for tuning in Milestone 3, and Zaid's hands decide the final values. The pitch, goal and ball sizes are the standard ones. The speeds and other values are from general knowledge of real football and have not been checked against a source yet; that check is part of Milestone 3.

| Thing | Starting value |
| --- | --- |
| Pitch | 105 by 68 metres. Goal 7.32 metres wide, 2.44 high. |
| Ball | 22 cm across, 430 grams. |
| Simulation | 60 steps per second, the same on every machine. |
| Jog | 4 to 5 metres per second. |
| Top sprint | 7.5 to 9.5 metres per second, by the player's pace rating. |
| Sprint with the ball | A little slower than without it. A fast forward should still be able to outrun a chasing defender. |
| Reaching top speed | 1.8 to 2.5 seconds from standing, by the acceleration rating. |
| Turning | Tight at a jog. At full sprint a 90 degree turn takes about 3 steps and costs about a third of the speed. |
| Dribbling | The ball stays in front of the feet: about 0.45 metres at a walk, 0.7 at a jog, up to 1.1 at full sprint, with a small touch rhythm in time with the stride. It swings round when he turns. |
| Losing the ball | By kicking it, by being tackled from the front or side, or by reversing direction at full sprint, which knocks it loose. |
| Taking a loose ball | A ball within 0.9 metres of the feet and slower than 22 metres per second is controlled. A faster one bounces off. |
| Ground pass | Leaves the foot at 12 to 22 metres per second, by hold time. Slows on the grass and stops by itself. |
| Shot | 20 to 33 metres per second, by hold time and the shot power rating. |
| Bounce | The ball keeps about 60 percent of its height on each bounce on grass. |
| Spin | Side spin curves the ball in the air. Back spin makes a pass hold up; top spin makes a shot dip. |
| Control touch | A receiver needs one touch to control the ball. A better rating and a slower ball make it cleaner. The stick direction at that moment decides where the touch goes. |
| Slide tackle | The tackler is on the ground for about 1 second. |
| Goalkeeper dive | He stays down for about 1.5 seconds, so a rebound is a real chance. |
| Net | Bulges and ripples where the ball hits it. |

### Balance targets

For Normal difficulty, measured over many simulated matches in tests. These are a first guess, set around ordinary football scores, and they will move with play-testing.

| Measure | Target |
| --- | --- |
| Goals per match, both teams | 2 to 4 |
| Shots per match, both teams | 14 to 22 |
| Shots that hit the target | 35 to 50 percent |
| Shots that become goals | 12 to 22 percent |
| Fouls per match | 2 to 6 |

### Match clock

90 match minutes play in the chosen real time. At the default of 5-minute halves, the match clock runs 9 times faster than real time.

### Rules of football covered

| Rule | Version 1 |
| --- | --- |
| Kick-off, goals, half-time, full time | Yes |
| Throw-ins, goal kicks, corners | Yes |
| Fouls, free kicks, penalties | Yes |
| Offside | Yes |
| Yellow and red cards | Yes |
| Injury time | Yes, short |
| Extra time and penalty shoot-out | Yes, in Cup mode |
| Substitutions | Yes. A bench of 7, up to 5 changes in a match, made from the pause menu. The computer changes tired players too. |
| Injuries | No |

### Game modes

| Mode | What it is |
| --- | --- |
| **Exhibition** | One match. One player against the computer, or two players against each other. |
| **Cup** | All 8 teams in a knockout: quarter-final, semi-final, final. The player picks a team and plays its matches; the other matches are decided by a quick simulation and shown as results. A draw goes to extra time, then penalties. Winning shows a trophy screen. Cup progress is kept in the browser, so closing the tab does not lose it. One player. |

### Match settings

- Half length: 3, 5 or 8 minutes. Default 5.
- Difficulty: Easy, Normal, Hard, Legend. Default Normal.
- Side: home or away kit.

### Computer-controlled players

- **Team brain.** Each team holds a formation. The shape slides and squeezes with the ball: it pushes up in attack and drops in defence.
- **Player brain.** Each player is in one clear state at a time (hold position, make a run, support the ball, mark, press, cover, and so on).
- **On the ball.** The player scores each option (pass to each teammate, dribble, shoot, clear) and takes the best one. Higher difficulty sees more options and decides faster.
- **Defending.** Defenders close in and contain first. They slide only when the chance is good.
- **Your own teammates** run the same brain, so they make runs and offer passes without being told.
- **Goalkeeper.** Positions on the line between ball and goal, comes out for through balls, dives with a reaction time and reach taken from his ratings.
- **Difficulty** changes reaction time, decision quality and pressing. It never cheats with speed or stamina.

### Camera

The wide view is what makes passing a decision, so it is protected: no close "cinematic" view during play. The design below is our own, based on how a real match is filmed for television.

| Moment | Camera |
| --- | --- |
| Open play | One main camera on a high platform at the halfway line, like the main camera of a real broadcast. It turns and zooms to follow play, and slides a short way along the touchline so the far ends do not get small. 8 to 14 players on screen. Fills a wide screen edge to edge. |
| Following | Tracks the ball with a soft lag, and looks slightly ahead in the direction of the attack. A player under human control is never off screen: the camera pulls back to keep him in view. |
| One against one | Eases in a little. Widens again for a long ball. |
| Hard shot | A small kick of the camera on contact. The match display stays where it is. |
| Goal | Quick cut to the scorer, then replays from low angles with slow motion. No black frames. One tap skips. |
| Free kick near goal, penalty | Low behind the kicker, which is also what tilt aiming needs. |
| Goal kick, throw-in, corner | Stays on the main camera. No cut. |

The ball always has a clear shadow on the grass. From the wide view, the shadow is how the player reads the ball's height.

In a two-player match both players share this one camera.

The main camera above is the default angle, **TV**. Zaid asked for more angles (2026-12-13); four more of our own design can be chosen in Settings and on the pause screen, or cycled with V on the keyboard or a controller's View / Share button (a short caption names the angle): **TV Close** (nearer and lower, fewer players), **Wide** (higher and further back, the shape of both teams), **High** (steep from above, the whole width) and **End to End** (behind play, looking down the length towards the goal the home team attacks; the stick turns with the picture). Every angle keeps the ball and the controlled players on screen and works with Near, Normal and Far. A change of angle is one smooth half-second move, never during a replay or the low set-piece camera.

## 8. Screens and flow

1. **Start screen.** The title, music starts, **Play**.
2. **Connect controller.** QR code and room code. A second player can scan too. A link for "play with keyboard".
3. **Main menu.** Exhibition, Cup, Controls (one picture of the phone showing the buttons and tilt gestures), Settings.
4. **Team select.** Your team, then the opponent. With two players, each picks their own on their own phone. Shows kit, crest and three bars (attack, midfield, defence).
5. **Match settings.** Half length, difficulty, kit. A **Line-up** button shows the eleven on a pitch diagram for those who want to see it. **Kick off** starts the match.
6. **Match.** Walk-out (short, skippable), kick-off, play, half-time, play, full time.
7. **Pause.** Resume, substitutions, options, controls, restart, quit.
8. **Result.** Score, scorers, match numbers (shots, possession, passes). Rematch or menu.

Cup mode adds a **bracket screen** between matches and a **trophy screen** at the end.

### Options

Zaid wants players to have plenty of choice. In version 1:

| Group | Options |
| --- | --- |
| Match | Half length (3, 5, 8 minutes), difficulty (Easy, Normal, Hard, Legend), kit |
| Controller | Tilt sensitivity (low, normal, high), each tilt gesture on or as a button, reset neutral, click sound |
| Picture | Graphics (Low, Medium, High, Auto), camera zoom (near, normal, far), camera angle (TV, TV Close, Wide, High, End to End) |
| Sound | Music, crowd and match sound volumes |

That is five screens before kick-off. All screens are designed for this project. The match display (score, clock, player name, small radar) is our own design, and it stays small and in the corners.

## 9. Look

Proposed direction, to be confirmed with a visual sketch before Milestone 6:

- **A night match under floodlights.** Deep green grass with mowing stripes, soft player shadows from four light towers, light haze in the air.
- **Players** with realistic body proportions and clean cartoon-style faces. Kits with clean colour blocks, numbers and joke names.
- **A full stadium.** Crowd made of thousands of small animated figures in the two teams' colours, with flags and flashes.
- **Television feel.** Shallow focus and slow motion in replays, a clean score bar, quick wipes between screens.
- **Graphics settings:** Low, Medium, High, and Auto, which picks one by measuring the frame rate in the first seconds.

Requirements that came out of studying gameplay video of football games from that era:

| Area | Requirement |
| --- | --- |
| Light | Four floodlight towers. Every player casts the four-way shadow of a real night match, and the shadows move with the body. |
| Grass | Stripes with depth, a wet sheen under the lights, worn areas in the goalmouths. |
| Players | Movements blend into each other, feet plant on the ground, the body leans into a turn. |
| Crowd | Animated. It rises on an attack and jumps on a goal. |
| Net | Bulges and ripples where the ball hits. |
| Match display | Small, in the corners. Shot power and stamina are drawn as a ring at the player's feet. Nothing covers the near side of the pitch. |
| Cuts | No fades to black between plays. |

### How the players move (the first priority)

What makes a footballer on screen look real, and what this game will do about each. The approach is proposed; Milestone 2 proves it on one player before the match is built around it.

| What the eye notices | What we do |
| --- | --- |
| Movement that reads as a real body | Every action has its own movement: walk, jog, sprint, turn, stop, pass, shot, header, tackle, save, celebration. They are **built from scratch for this game**: the stride, the lean, the arm swing and the kick are described in code and driven by the player's real speed and direction. Nothing is bought and nothing is borrowed. |
| No visible switch between movements | Movements blend by speed and direction, so a jog becomes a sprint without a jump. |
| Feet that grip the grass | Each foot is held in place while it is on the ground, so nobody slides. |
| A body that fights its own weight | The player leans into turns and into a sprint, and takes extra steps to stop. |
| The foot really meets the ball | The stride is adjusted in the last steps so the kicking foot arrives at the ball at the right moment, and the ball leaves from the foot. |
| Every player a little different | Height, build and running style vary, so 22 players do not move as one. |
| Life between actions | Players look at the ball, point, ask for a pass, react to a goal and to a miss. |

Staying light: all players share one skeleton and one set of movements, movements are stored compressed, and far players use fewer bones. The movement set has its own size budget in section 11.

Zaid's rules for this: no time or money spent on licences, and built from scratch. Movement made in code meets both and is tiny to download. It is also harder to make look human than recorded movement, and that is the top risk in section 14.

### The advertising boards

The boards around the pitch advertise Zaid's own businesses: his course (Zaid AI Class) and his B2B automation company (Evoslash). They are animated, as in a real stadium, and they are in every wide shot of the match.

- Zaid supplies or approves the wording and the logos before they go in. His brand files are used for the boards only.
- No other real brands appear anywhere in the stadium.

## 10. Sound

| Part | Plan |
| --- | --- |
| Menu music | 2 or 3 original tracks, at no cost: made with a tool Zaid already has, under terms that cover a public game, a public repository and monetised videos. |
| Crowd | A living bed that rises with attacks, roars on goals, groans on misses. |
| Match sounds | Kicks, the ball on the net, the post and the bar, the whistle, tackles. |
| Controller sounds | A short click from the phone on each press, in place of vibration. |
| Commentary | Not in version 1. |

Browsers block sound until the first tap or click, so music starts on **Play**.

## 11. Technology

Proposed. Becomes fixed when Zaid says go.

| Part | Choice | Why |
| --- | --- | --- |
| Language and build | TypeScript, Vite | Fast to build, static output that Netlify serves as is. |
| 3D | three.js (WebGL 2) | Small, proven, largest pool of examples. |
| Match simulation | Our own code, plain TypeScript, fixed 60 steps per second, no drawing code inside it | Football is steering and decisions, not general physics. Kept separate so it can be tested without a browser, and so a thousand matches can be simulated to check the balance targets. |
| Ball physics | Our own (flight, bounce, roll, spin) | Small and tunable. A general physics engine adds weight and less control. |
| Phone link | WebRTC data channel behind a `transport` interface | Direct and fast. The broker can be swapped. |
| Broker for the first handshake | Free public PeerJS broker for Milestone 1. One that Zaid controls before launch. | Zero cost to prove the idea. No uptime promise, so not for the public launch. |
| Tests | Vitest for the simulation, headless Chromium for the screens | Claude can check its own work without opening a window on Zaid's screen. |
| Hosting | Netlify, static files | Zaid's choice. No secrets in the browser code. |
| Source | Public repository on GitHub: `Dr-Zaid/shoot-habibi-2026` | Zaid's choice. MIT licence for the code: anyone may use, copy and change it, as long as they keep the copyright line. Each asset carries its own licence note. Zaid's logos and business names stay his and are not covered by the licence. |

### Structure

```
docs/               this PRD, research, one plan file per milestone
src/sim/            the match: players, ball, rules, computer players. No drawing, no browser APIs.
src/sim/ai/         the computer players: team brain, player brain, passing, shooting, the goalkeeper. Same rules: no drawing, no browser APIs.
src/motion/         how the players move: gait, leg IK, kicks, dribble touches, celebrations. Built in code. No drawing, no browser APIs.
src/render/         three.js scene, characters, stadium, cameras, replays
src/input/          keyboard, phone controller state
src/net/            transport interface, pairing, the broker adapter
src/ui/             menus, match display
src/audio/          music, crowd, sounds
src/data/teams/     one JSON file per team
pad/                the controller page that runs on the phone
public/assets/      models, textures, sound, each with its licence note
tests/              simulation tests, screen tests
```

### Performance budgets

| Measure | Budget |
| --- | --- |
| Frame rate, laptop with built-in graphics, Medium | 60 per second |
| Download before the first match | Under 15 MB |
| Player movement set (all recordings, compressed) | Under 4 MB |
| Link to kick-off, first visit, with phone pairing | Under 60 seconds |
| Link to kick-off, returning visit | Under 30 seconds |
| Controller delay, same Wi-Fi | Under 30 ms |

## 12. Milestones

Each milestone ends with something Zaid can test. Each gets its own plan file in `docs/plans/` when it starts.

| # | Milestone | What Zaid can do at the end | Passes when |
| --- | --- | --- | --- |
| 0 | Documents and workspace | Read the PRD | Done. He said go on 2026-12-12. |
| 1 | **Controller spike** (tested once by Zaid, fixes in progress) | Scan a QR code, run one player around an empty pitch with a ball, sprint by tilting. A second phone joins. A delay number is on screen. | Pairing works first try on his iPhone 11. Delay is inside the targets. He says tilt-to-sprint feels right, or picks new angles. |
| 2 | **Player movement spike** | Watch and control one footballer at final quality on an empty pitch: walk, jog, sprint, turn, stop, pass, shoot, celebrate, with the ball leaving the foot. | He says the player looks right. The movement set is inside its size budget, and every recording has a licence that allows a public repository. |
| 3 | Core match | Play 11 against 11: pass, shoot, score. Clock and score work. | A full match runs with no crash. Simulation tests pass. 60 frames per second on his laptop. Balance targets measured. |
| 4 | Rules, goalkeeper, set pieces, substitutions | Throw-ins, corners, fouls, offside, cards, changes from the bench. Free kicks and penalties aimed by tilt. | Each rule has a passing simulation test. He says tilt aiming feels right, or it falls back to the stick. |
| 5 | Two players and Cup mode | Play a friend with two phones. Play a full cup to the trophy. | Two phones pair first try. A cup can be won, lost and resumed after closing the tab. |
| 6 | Look | Stadium, lighting, crowd, net, replays, menus, match display, options, his adverts on the boards | He approves the look. Budgets in section 11 still hold. |
| 7 | Teams | The 8 teams with kits, crests, invented comic players and ratings | He approves every name and plays with each team. |
| 8 | Sound | Music, crowd, match sounds, controller clicks | He approves the tracks. Licences saved. |
| 9 | Polish and launch | The public Netlify link and the public repository | Works on Chrome, Safari, Edge and Firefox on desktop, with iPhone and Android controllers. Broker moved to one he controls. |

How the build runs: Milestone 1 is built in this session. From Milestone 2 on, Zaid either opens a new session for the heavy work or has Claude lead and hand the work to subagents. Either way, each milestone starts from its plan file in `docs/plans/`, so nothing has to be explained twice.

Milestones 1 and 2 come before any match code on purpose. They test the two things that decide whether the game is special: how the phone feels, and how the player looks. Both are far cheaper to get wrong now than later.

## 13. Teams and players

Decided by Zaid on 2026-12-12: the teams and players are invented for this game, and their names are the joke.

Where the feeling of "I know this one" comes from: the real countries in their real colours, the way each side plays, the camera and the rhythm of the match, and the rituals around it (winner stays, last goal wins).

### The teams

- 8 teams: 4 national teams and 4 clubs.
- National teams keep their country's name and play in their flag's colours: **Brazil, Italy, Spain** (Zaid's picks) and **Argentina** (he named it in his first message; any other country can take its place).
- The 4 clubs are invented: their own names, colours and crests.
- Every player is an invented comic character. No player stands for a real person.
- 18 players per team: 11 starters and a bench of 7. 144 in all.
- Each team is one data file, so a name, a kit or a rating is a text edit.

### The joke is the name itself

The names are funny on their own, so the audience laughs without needing to recognise anyone. Each national team follows the sound of its country's names, built from words the Arabic audience knows from the kitchen and the street.

| Team | The pattern | Drafts |
| --- | --- | --- |
| Brazil | Everything ends in "-inho" | Falafelinho, Shawarminho, Kebabinho, Hummusinho |
| Italy | Everything ends in "-ini" or "-elli" | Dolmini, Timmanelli, Kubbini |
| Spain | Everything ends in "-ez" | Chaiez, Samoonez, Tashreebez |
| Argentina | Everything ends in "-ito" | Kahito, Baklawito, Gaymarito |

The four clubs are AI clubs. Zaid's channel teaches AI, the video is about building a game with AI, and the boards advertise his AI course, so the whole stadium tells one joke.

| Club drafts |
| --- |
| Prompt United |
| Hallucination FC |
| Deep Learning Rovers |
| Sporting Tokens |

All of these are first drafts to show the tone. Zaid approves every name in Milestone 7.

### How a team is made

| Part | Rule |
| --- | --- |
| Players | Invented characters with invented names. Each team has a mix of types every football fan knows: the wall of a defender, the tiny fast winger, the striker who never passes. |
| Faces and bodies | Cartoon-style, varied, designed for this game. |
| Team character | Each side plays in a recognisable way through its ratings: one is all flair and dribbling, one defends like a locked door, one passes you to death, one fights for everything. |
| Kits | National teams in their flag's colours. Clubs in colours chosen for this game. No maker marks, no sponsors. |
| Crest | An original drawing for each team. |
| Ratings | Our own, on our own 1 to 99 scale. |

### Team file contents

| Field | Example |
| --- | --- |
| Name, short name, type | "Brazil", "BRA", national |
| Kits | Home and away: main colour, second colour, pattern, number colour |
| Crest | An original drawing made for this game |
| Formation | 4-4-2, 4-3-3 and so on, with a position for each player |
| Players (18) | Name, shirt number, position, strong foot, height, look (skin, hair, beard, build), and ratings. The first 11 start. |
| Ratings (1 to 99) | Pace, acceleration, stamina, passing, shooting, shot power, dribbling, tackling, heading, strength, goalkeeping, and 2 or 3 special traits |

## 14. Risks

| Risk | How likely | What we do |
| --- | --- | --- |
| **Movement built from scratch may not look human enough.** Zaid's rules are no spending and built from scratch, and his bar for how players move is very high. Movement described in code is the hardest way to reach that bar. | High | Milestone 2 does only this: one player, polished until Zaid says yes. If it does not reach his bar, he is told plainly what the gap is and what would close it (free recordings of real movement, if their terms allow a public repository) before anything else is built. |
| The players do not look good enough | Medium | Milestone 2 exists for this. One player is polished and approved before 22 are built. |
| Quality and lightness pull against each other | Medium | Budgets in section 11, checked at every milestone. Graphics settings from Low to High. |
| Tilt-to-sprint feels awkward or tiring | Medium | Milestone 1 tests it first. Every gesture has a button fallback. |
| Tilt aiming for penalties feels wrong | Medium | Tested with Zaid in Milestone 4. The stick is the fallback. |
| The direct link fails on some networks | Medium | Test Wi-Fi and mobile data in Milestone 1. Add a relay before launch if needed. |
| The free broker is down during recording | Low to medium | Move to a broker Zaid controls before launch and before the main recording. |
| Two phones on one room confuse the pairing | Low | One QR code, first phone is Player 1, second is Player 2, shown on both phones. |
| A complaint about a team or a player | Low | Every club and player is invented. Original crests, no sponsors, our own ratings. Names are data, so one can be changed in a minute. |
| Computer players feel dumb | Medium | Build them in layers, tune by playing, compare against the feel targets. |
| The download gets too large | Medium | Compress models and sound. Load a team only when it is picked. |

## 15. Ideas (not built unless Zaid picks them)

Already picked and moved into the plan: Cup mode, the second phone, tilt-to-aim set pieces, camera zoom and the Auto graphics setting (as part of "a lot of options"). Declined for now: Arabic commentary, clean capture mode.

Still open:

1. **Share a goal.** After a goal, save the replay as a short clip to post.
2. **A 60-second first lesson.** Before a visitor's first match: move, pass, shoot, then tilt to sprint.
3. **Gamepad support** for a visitor with a computer and a normal controller.
5. **Rain.** A wet-weather match: the ball skids, passes run longer, spray comes off the grass. Strong on camera.
6. **Radar on the phone.** The small map of all 22 players moves from the big screen to the phone, so the match picture is completely clean.
7. **Two friends on the same team** against the computer.
8. **A link on the result screen** to Zaid's course, next to the boards in the stadium.
9. **Winner stays.** The rule of every gaming shop: after a two-player match the winner keeps playing, and the loser's place opens for the next friend to scan in.
10. **Arabic and English menus.**

## 16. Decisions

### Decided by Zaid (2026-12-12)

| Decision | His answer |
| --- | --- |
| National teams | Brazil, Italy, Spain, and the best for the rest. |
| Humour | Funny names that make people laugh. (How they are made is open decision 2.) |
| Online | The game runs on a computer. The phone is only the controller. |
| Second phone | Yes. "This is the best part." |
| Cup mode | Yes. |
| Tilt-to-aim penalties | Yes, tested until it feels right. |
| Arabic commentary | Not for now. |
| Clean capture mode | Not needed. |
| Boards | Advertise his course and his B2B business. |
| Game name | **Shoot Habibi 2026.** |
| Teams and players | Invented comic players and clubs whose names are the joke. |
| Licence and repository | Left to Claude: "you cover these things". Public, open for anyone to use. |
| Spending | None. No time or money on licences or bought assets. Built from scratch. |
| Bench | 11 players with a bench, as in real football. (Overrules the earlier call of no bench.) |
| First priority | How the players look and move, and real physics for every action. As high a quality as can be made, and still light. |
| Open source | The code goes on his GitHub as a public repository named after the game. |
| Options | Give players a lot of options. |
| Milestone 1 | Go. Test the controller before anything else. |
| First phone test | Tilt-to-sprint works and feels good ("better than I thought"). The ball must stay with the player who has it. The stick should feel like a console thumbstick. Keep the game simple. |
| The rest of the build | A new session, or Claude leading subagents. |

### Calls made for him (he can overrule any of them)

| Call | Reason |
| --- | --- |
| 4th national team is Argentina | He named it in his first message. |
| The ball leaves 0.10 s (pass) or 0.13 s (shot) after the button is let go (`SIM.kick.contact`) | So the foot can really swing to the ball. The backswing starts while the button is held. A feel change, on his list. |
| While a kick is on its way the stick does not steer him; he turns to the aim at his normal turn rate | The body needs to face the kick; where the ball goes never changes. |
| No heavy touch while a kick is on its way | Otherwise a back-pass at full sprint knocked the ball loose. |
| Sprint dribble touches are longer and less often (`rhythmSwingSprint`, `pushRise`, `pushFall`): every 0.48 s, the ball up to 1.27 m ahead (was 0.30 s and 1.225 m) | So the foot visibly reaches the ball at full sprint. The mean distance is unchanged and every possession test passes. On his list with how to revert it. |
| Players under 1.80 m carry the ball proportionally closer and take shorter ground contacts | So short players meet the same movement bars. Nothing changes at 1.80 m or taller. |
| Players are 1.65 to 1.95 m tall | Every movement bar is proven inside that range; at 1.60 m one joint goes just over its limit. Team data must stay inside it. |
| The test teams are plain placeholders ("Home test XI", "Away test XI", numbered players) | Every real name waits for his approval in Milestone 7. |
| The PRD's balance targets are kept, not real football's | His PRD asks for a busier 10-minute match; the research alternative is in his list. |
| Match is the default mode; Practice keeps the empty pitch | A playable match is what he asked for; practice stays for the controller tests. |
| A second phone must join before kick-off to play; a later one waits for the next match | So a match never changes sides halfway. |
| The movement solver limits any leg off the ground to just under 25 degrees a step | It removes the last pops in a real match; it acts about 20 times a match. |
| Cup mode is for one player. Two players is Exhibition. | The simplest version of each. |
| Free kicks near goal use tilt aiming too | Same idea as penalties, and it gives the phone a second showpiece. |
| A twist at release adds curl, and the goalkeeper dives with a quick tilt | They complete tilt aiming on both sides of a penalty. |
| Cup progress is kept in the browser | So closing the tab does not lose a cup run. |
| A rhythm target: a pass every two or three seconds, a chance about twice a minute | Something concrete to tune towards. |
| Build the controller before the match | Tilt is the hook of the video and the part most likely to need changes. |
| A player movement spike as Milestone 2 | He named player movement the most important and hardest part, so it is proved on one player before the match is built. |
| Bench of 7, up to 5 changes | Today's real rule. |
| Camera zoom and Auto graphics are in | Part of "a lot of options". |
| MIT licence for the code | The most common open licence, and the simplest for people who want to use it or learn from it. It asks only that the copyright line stays. |
| The four clubs are AI clubs | The direction he said yes to (Prompt United). |
| Commits use his GitHub no-reply address | So his personal email is not printed in a public repository. |
| Keyboard input exists | The automated tests need it, and it covers a visitor without a phone. |
| A static Controls screen in the menu | A new kind of controller needs one picture that explains it. |
| The phone drives the menus too | So the player never has to put the phone down and reach for a mouse. |
| The camera is our own design: a broadcast-style main camera, a small ease-in for one-against-one, a small kick on hard shots | Keeps the wide view that makes passing work, without copying another game's camera. |
| The first touch follows the stick | Gives the player something to do at the moment the ball arrives. |
| Balance targets and physics starting values (section 7) | Something concrete to tune against. Both are first guesses. |
| The line-up screen is optional, behind a button | One screen fewer on the way to kick-off. |
| "Original music when I enter the game" is read as: an original track plays on the start screen and menus | The dictated sentence was unclear. |

### Still open

Nothing that blocks the build. Two things Zaid will be asked when their milestone comes: every team and player name (Milestone 7), and the wording and logos for the stadium boards (Milestone 6).

## 17. Words used in this document

| Word | Meaning |
| --- | --- |
| Controller page, pad | The web page that runs on the phone |
| Host | The computer browser that runs and shows the match |
| Broker | A small online service that introduces the phone and the computer to each other. After that they talk directly. |
| Simulation | The code that decides what happens in the match, separate from the code that draws it |
| Grey-box | Simple shapes in place of final art, used to test how the game plays |
