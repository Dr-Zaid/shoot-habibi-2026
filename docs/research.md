# Research notes

Date: 2026-12-12. Looked up before any design or code, so the PRD stands on checked facts.
Each finding is marked **Checked** (a source says so) or **Test on device** (must be confirmed on Zaid's iPhone 11 in Milestone 1).

## 1. How the reference game was studied

The game that inspired this project was studied from public reviews only. It was not played on emulator websites: those host unauthorised copies. Nothing was copied from it. The notes below are about the genre, and they are design targets for an original game.

What reviewers of mid-2000s football simulations kept praising:

- **Easy to learn, hard to master.** A few buttons, with depth that shows up after hours of play.
- **Passing and keeping the ball is the heart of the match.** Good passing is rewarded; running in a straight line is not.
- **Scoring is hard, so a goal feels earned.** Shooting is sensitive to power and body position, and keepers are strong.
- **The match flows.** The referee lets play run, and the ball moves end to end.
- **Defenders are smart enough** that one long ball over the top does not win every time.

What reviewers complained about, which this project must avoid: long loading times and frame-rate drops.

Design targets taken from this (our own wording, our own values):

| Target | What it means for our game |
| --- | --- |
| Weight | Players have momentum. Turning at full sprint is slow; turning at a jog is tight. |
| A free ball | The ball is its own object with its own physics. It is never glued to a foot. |
| Earned goals | Shot accuracy depends on power, balance, angle and pressure from a defender. |
| Few inputs, deep results | Four action buttons and three tilt gestures. Context changes what they do. |
| Flow | Advantage rule, quick restarts, no long cutscenes between plays. |
| Fast start | From opening the link to kick-off in under 30 seconds on a normal connection. |

Sources: [videogamer review](https://www.videogamer.com/reviews/20061213044136-pro-evolution-soccer-6-review), [HEXUS review](https://www.hexus.net/gaming/reviews/xbox-360/7329-pro-evolution-soccer-6-xbox-360/?page=2), [Pocket Gamer review](https://www.pocketgamer.com/pro-evolution-soccer-6/review/), [Softpedia review](https://www.softpedia.com/reviews/games/playstation/Pro-Evolution-Soccer-6-45367.shtml).

## 2. The iPhone as a controller (Safari on iOS)

| Question | Finding | Status |
| --- | --- | --- |
| Can a web page read tilt and motion? | Yes, through the device motion and device orientation events. | Checked |
| What does Safari require first? | The page must be served over HTTPS, and the permission request must come from a user action such as a button tap (MDN). Safe practice: call it directly inside the tap handler, before anything asynchronous. A WebKit bug report describes Safari refusing the request after a round trip through a worker; that report was seen in search results only and not opened. | Checked (HTTPS and tap), Test on device (the async detail) |
| Other browsers? | Most do not have the permission call. Detect it (`typeof DeviceMotionEvent.requestPermission === 'function'`) and skip it where it is missing. | Checked |
| Can the page vibrate the phone? | No. Safari on iPhone does not support the Vibration API. Feedback has to be sound and a flash on screen. | Checked (older source), Test on device |
| Can the page keep the screen awake? | Yes on recent iOS: Screen Wake Lock works in Safari from iOS 16.4 and fully from 18.4. | Checked, Test on device |
| Can the page lock the phone to landscape? | No. The orientation lock is not available on iPhone, and iPhone has no fullscreen API. The controller page must show a "turn your phone" screen in portrait. | Checked |
| Can the controller run full screen? | Only when added to the Home Screen. In Safari the address bar takes some space in landscape. | Test on device |
| How fast do motion events arrive? | Expected about 60 per second. | Test on device |

What this means:

- **Local testing on the phone needs HTTPS.** A plain `http://192.168.x.x` address will not give motion data. Use a Netlify preview link, or a local HTTPS dev server.
- **One tap does two jobs.** The "Connect" button on the phone asks for motion permission and opens the link to the PC in the same tap.
- **If the user says no,** Safari remembers the refusal for that site. The controller must show how to undo it, and must still work with an on-screen sprint button.

Sources: [MDN: DeviceMotionEvent.requestPermission](https://developer.mozilla.org/en-US/docs/Web/API/DeviceMotionEvent/requestPermission_static), [MDN: DeviceOrientationEvent.requestPermission](https://developer.mozilla.org/en-US/docs/Web/API/DeviceOrientationEvent/requestPermission_static), [MDN: device orientation events](https://developer.mozilla.org/docs/Web/API/Device_orientation_events), [caniuse: Screen Wake Lock](https://caniuse.com/wake-lock), [WebKit bug 257695 (orientation lock)](https://bugs.webkit.org/show_bug.cgi?id=257695), [caniuse: ScreenOrientation lock](https://caniuse.com/mdn-api_screenorientation_lock), [iOS PWA compatibility notes](https://firt.dev/notes/pwa-ios/).

## 3. Connecting the phone to the PC on Netlify

| Question | Finding | Status |
| --- | --- | --- |
| Can Netlify hold a live connection (WebSocket)? | Not with normal hosting or normal Functions: they answer a request and stop. | Checked |
| Does Netlify have anything newer? | Netlify's docs describe WebSockets in a newer product, "Netlify Server", in Early Access. Its limits and whether Zaid's account has it are unknown. | Needs a look by Zaid |
| What do browser games with phone controllers use? | A QR code that opens a controller page with a room code in the link, and a direct phone-to-PC link (WebRTC data channel). A small broker is needed only for the first handshake. | Checked |
| Is there a broker that needs no account? | PeerJS has a free public one. It has no uptime promise and is shared with everyone, and PeerJS itself recommends running your own for production. | Checked |
| Does the direct link always work? | On the same Wi-Fi, normally yes. On some networks (phone on mobile data, strict routers) it needs a relay server, which a free broker does not include. | Checked, Test on device |
| How much delay? | No trustworthy published numbers. It has to be measured. | Test on device |

What this means:

- Input travels **directly from phone to PC**. It does not pass through Netlify. Netlify only serves the files.
- The link code sits behind one small interface (`transport`), so the broker can be swapped without touching the game.
- Milestone 1 starts on the free public broker to prove the idea at zero cost. Before the public launch, move to a broker that Zaid controls (this needs an account only he can create).
- Milestone 1 must show a live delay number on screen, on Wi-Fi and on mobile data.

Sources: [Netlify docs: real time](https://docs.netlify.com/build/server/real-time/), [Netlify blog: WebSockets in a serverless world](https://www.netlify.com/blog/web-sockets-in-a-serverless-world), [Netlify forum: WebSocket support](https://answers.netlify.com/t/does-netlify-support-websocket-programming/4213), [PeerJS: PeerServer](https://peerjs.com/peerserver.html), [PeerJS FAQ](https://peerjs.com/client/faq), [PubNub: browser game with a phone controller](https://www.pubnub.com/blog/building-a-browser-based-game-w-a-phone-controller/), [TouchCoop](https://dev.to/remojansen/turning-your-living-room-into-a-couch-co-op-arena-with-touchcoop-249j), [remotegamepad](https://www.npmjs.com/package/remotegamepad).

## 4. Drawing 22 animated players in a browser

| Question | Finding | Status |
| --- | --- | --- |
| Can three.js draw many animated characters cheaply with its built-in instancing? | No. Built-in instancing does not cover animated (skinned) characters. Each player is drawn on its own unless a custom method is used. | Checked |
| Is 22 players a problem? | One report shows about 25 animated characters at 120 frames per second on a desktop, without game logic. Phones have much less room. | Checked (one report), Test on device |
| Where does the cost come from? | Bone and skinning maths on the processor, and many separate meshes per character. | Checked |
| What keeps it fast? | One merged mesh per player, one shared skeleton and animation set, fewer bones for far players, no ray tests against player meshes, and a crowd made of flat instanced cards. | Checked |

What this means: 22 players plus a referee is fine on a laptop, as long as each player is one mesh on one shared skeleton. The frame rate is measured on Zaid's laptop early (Milestone 3), not at the end. The game no longer runs on a phone screen, so the phone's graphics power does not matter.

Sources: [three.js forum: optimising many skinned meshes](https://discourse.threejs.org/t/optimization-of-large-amounts-100-1000-of-skinned-meshes-cpu-bottlenecks/58196), [three.js forum: tips for skinned characters](https://discourse.threejs.org/t/tips-for-optimizing-skinned-boned-characters/47326), [Instanced skinned mesh write-up](https://dev.to/sagacheng/using-instancedskinnedmesh-in-threejs-enabling-the-rendering-of-hundreds-of-3d-characters-on-screen-simultaneously-15gm).

## 5. Names and licences in football games

| Question | Finding | Status |
| --- | --- | --- |
| Do football games need licences for real names? | Yes. Football games have a long history of using invented names for teams, players and competitions where they had no licence. | Checked |
| Did fans of mid-2000s games edit the real names back in themselves? | Widely said, and documented for later games. Not confirmed for that period in this search. Do not state it as fact on camera without checking. | Not confirmed |

What this means: invented team and player names are normal for the genre. This game goes one step further: its clubs and players are invented too, with names that are jokes in their own right (PRD section 13).

### The best sides of the 2005-06 season

Looked up when Zaid asked for the best sides of that time. It informed the choice of national teams. The clubs in the game are invented, so the club results below are background only.

| Competition | Result | Status |
| --- | --- | --- |
| Champions League 2005-06 | Barcelona beat Arsenal in the final in Paris, 17 May 2006. | Checked |
| Spanish league 2005-06 | Barcelona. | Checked |
| Italian league 2005-06 | Inter in the record books. The title was given to them after the 2006 match-fixing scandal. | Checked |
| English league 2005-06 | Chelsea. | Checked |
| World Cup 2006 | Italy beat France on penalties in the final. | Checked |
| World Cup 2006 semi-finalists | Italy, France, Germany, Portugal. | From general knowledge, not confirmed by the search |

Sources: [Wikipedia: 2005-06 UEFA Champions League](https://www.wikipedia.org/wiki/2005-06_UEFA_Champions_League), [Football Wiki: 2006 Champions League final](https://football.fandom.com/wiki/2006_UEFA_Champions_League_Final), [Wikipedia: 2005-06 Premier League](https://www.Wikipedia.org/wiki/2005-06_EPL), [Wikipedia: 2006 in association football](https://wikipedia.com/wiki/2006_in_football_(soccer)).

Sources: [Sports Illustrated: team names in unlicensed football games](https://www.si.com/soccer/2019/07/17/piemonte-calcio-7-worst-team-names-unlicensed-football-video-games), [Sports Illustrated: player names in unlicensed football games](https://www.si.com/soccer/2019/07/21/8-worst-player-names-unlicensed-football-video-games), [Wikipedia: Football Manager 2005](https://en.wikipedia.org/wiki/Football_Manager_2005).

## 6. Player movement, and what open source changes

Looked up on 2026-12-12, after Zaid named player movement the first priority and decided the game is open source.

| Question | Finding | Status |
| --- | --- | --- |
| Can the best-known free animation library (Mixamo) go in a public repository? | Forum answers, including on Adobe's own community, lean no: using the animations inside a project is allowed, sharing the downloaded files is not. Adobe's actual terms were not read. | Not checked at the source |
| Is there free football motion capture? | One free pack was found (Anderson Rohr, on Gumroad): dribbles, kicks, penalty kicks, goalkeeper saves, about 21 recordings. Its page says free for personal and commercial projects. Whether the files may be shared in a public repository is not stated in what was found. | Not checked at the source |
| Is there a CC0 or CC-BY football motion capture set? | None found in one search. | Not found |
| Does three.js have a ready-made system for choosing the best-fitting movement each frame (motion matching)? | No. It would be built for this game. | Checked |
| How do games stop feet sliding? | A separate pass after the movement is chosen: each leg is bent so the foot sits where it should (two-bone leg IK). Small browser examples exist. | Checked |

What this means:

- **Every asset must be shareable, because the repository is public.** "Free to use in a game" is not enough. The licence must allow the files themselves to be published.
- **Zaid decided on 2026-12-12: no time or money on licences, built from scratch.** So movement is made in code for this game, and no movement files are downloaded.
- The findings above stay here as the fallback. If movement made from scratch does not reach his bar in Milestone 2, the free football pack is the first thing to look at, starting with its actual terms.

Sources: [Adobe Community: open source game repository with Mixamo animations](https://community.adobe.com/t5/download-install/creation-of-an-open-source-game-repository-with-mixamo-animations/td-p/10970363), [Adobe Community: redistribute Mixamo animations](https://community.adobe.com/questions-696/redistribute-mixamo-animations-as-part-of-589455), [Unreal forum: Mixamo animations in a public GitHub repo](https://forums.unrealengine.com/t/can-i-upload-a-project-with-mixamo-animations-to-a-public-github-repo/411968), [80.lv: free soccer mocap pack](https://80.lv/articles/get-this-free-soccer-mocap-animation-pack-with-dribbles-juggling-more), [Gumroad: free mocap pack 05, soccer](https://andersonrohr.gumroad.com/l/mocap_pack5), [three.js forum: procedural leg IK](https://discourse.threejs.org/t/procedural-leg-ik-in-three-js-rapier/91203), [ozz-animation: foot IK sample](https://guillaumeblanc.github.io/ozz-animation/samples/foot_ik).

## 7. Checked in the installed libraries (Milestone 1)

| Question | Finding | Status |
| --- | --- | --- |
| Does PeerJS give a channel that drops old packets? | No. Its source creates the data channel with only `ordered` set and never limits retransmits, so it always resends. It also takes over the event for incoming channels. | Checked in `node_modules/peerjs` 1.5.5 |
| What to do instead | Keep the PeerJS connection for setup and one-off messages, and open a second, negotiated channel on the same connection with no ordering and no resends for the 60-per-second input. | Design, tested in Milestone 1 |
| Is a phone's orientation angle safe for tilt in landscape? | No. Held sideways, the angle that measures "lay flatter, lift towards you" hits its limit and flips inside the range we need. Tilt is computed from the direction of gravity instead. | Reasoned from the sensor's definition. Test on device |

## 8. Still to research (each one before the milestone that needs it)

| Topic | Needed for | Question |
| --- | --- | --- |
| iPhone 11 iOS version | Milestone 1 | Which iOS is on his phone? It decides whether the screen wake lock works. |
| How to build human movement in code | Milestone 2, first job | Gait cycles, weight shift, arm swing, leg IK, kick mechanics. Look for open write-ups and small open examples. |
| Character model | Milestone 2 | A footballer body made for this game. |
| Real football speeds | Milestone 3 | Check the physics starting values in PRD section 7 (sprint, pass and shot speeds, bounce) against a source. |
| Music | Milestone 8 | Which of Zaid's generation tools gives a licence that covers a public game and monetised YouTube and Instagram videos? Costs money, so it needs his yes. |
| Crowd and match sounds | Milestone 8 | Generated or free-licence recordings, with the licence saved next to each file. |
| Broker for launch | Milestone 9 | Netlify Server (if his account has it) or a managed realtime service. Compare free limits. |
