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
| How to build human movement in code | Milestone 2, first job | Gait cycles, weight shift, arm swing, leg IK, kick mechanics. Look for open write-ups and small open examples. Done: see section 9. |
| Character model | Milestone 2 | A footballer body made for this game. |
| Real football speeds | Milestone 3 | Check the physics starting values in PRD section 7 (sprint, pass and shot speeds, bounce) against a source. |
| Music | Milestone 8 | Which of Zaid's generation tools gives a licence that covers a public game and monetised YouTube and Instagram videos? Costs money, so it needs his yes. |
| Crowd and match sounds | Milestone 8 | Generated or free-licence recordings, with the licence saved next to each file. |
| Broker for launch | Milestone 9 | Netlify Server (if his account has it) or a managed realtime service. Compare free limits. |

## 9. Building human movement in code (Milestone 2)

Looked up on 2026-12-12.

Zaid decided that player movement is made in code, with no motion capture and no downloaded animation. This section collects real numbers and techniques for that. Nothing here is copied from a game. The numbers are targets to tune on screen, not laws.

How the status column works:

- **Checked**: the number was read in the source itself (the page or paper text). "Checked (as cited by X)" means a paper we read quotes an older paper we did not open.
- **From search summary**: only a search result summary said it. Open the source before using it on camera.
- **Calculated**: worked out here from numbers marked Checked. The sums are shown.
- **From general knowledge**: standard physics or practice that no source read here states.
- **Not found**: looked for, no usable number. Do not fill it from memory. Tune by eye.

Words used: a **step** is one foot touching down to the other foot touching down. A **stride** is two steps (left foot to left foot). **Contact time** is how long one foot stays on the ground in one step. **Duty factor** is contact time divided by stride time: the share of the cycle one foot is on the ground. **Flight** is the time both feet are off the ground.

### 9.1 Speed, step length and step rate

The best single source: a study of 40 people running from 3.1 to 10.0 m/s that gives fitted lines for step length, step rate and contact time against speed. The lines below are from its text. The table is calculated from them (x is speed in m/s).

- Step rate (steps per second) = 0.31 x + 1.58
- Step length (m) = 0.72 x ^ 0.49
- Contact time per foot (s) = 0.78 x ^ -0.89
- Flight time per step (s) = 1 / step rate - contact time
- Duty factor = contact time / (2 / step rate)

| Speed (m/s) | Step rate (steps/s) | Step length (m) | Stride length (m) | Contact per foot (s) | Flight per step (s) | Duty factor |
| --- | --- | --- | --- | --- | --- | --- |
| 3.1 | 2.54 | 1.25 | 2.51 | 0.285 | 0.109 | 36% |
| 4 | 2.82 | 1.42 | 2.84 | 0.227 | 0.127 | 32% |
| 5 | 3.13 | 1.58 | 3.17 | 0.186 | 0.133 | 29% |
| 6 | 3.44 | 1.73 | 3.46 | 0.158 | 0.132 | 27% |
| 7 | 3.75 | 1.87 | 3.74 | 0.138 | 0.129 | 26% |
| 8 | 4.06 | 1.99 | 3.99 | 0.123 | 0.124 | 25% |
| 9 | 4.37 | 2.11 | 4.23 | 0.110 | 0.118 | 24% |

Sanity check: step rate times step length gives 4.96 at 5 m/s, 8.10 at 8 m/s and 9.23 at 9 m/s, so the lines drift 2.5% high at the top. In code, take step rate from the line and set step length = speed / step rate, so the feet always add up to the speed.

| Question | Finding | Status |
| --- | --- | --- |
| How do step length and rate grow with speed? | Speed = step length x step rate. Length grows fast at low speed and flattens near the top. Rate keeps rising. The fitted lines above come from 3.1 to 10.0 m/s. | Checked ([Whip from the hip, Biology Open](https://pmc.ncbi.nlm.nih.gov/articles/PMC7595692)) |
| Is the fit supported by a second source? | Near top speed one study had step length 2.09 m, step rate 4.21 per second, contact 0.112 s and flight 0.123 s. The 2.09 m is the size of a stride in some papers, so check the definition. The fit above gives about 2.1 m, 4.4 per second, 0.11 s and 0.12 s at 9 m/s. | From search summary |
| What changes when a runner is faster? | Faster sprinters had shorter contact times and higher step rates. A 50-sprinter study: fast group 9.37 m/s, medium 8.44, slow 7.67. Weyand (2000): faster runners push harder on the ground. They do not swing their legs faster. | From search summary |
| What happens while accelerating from a stop? | At the third step the fast group had hip speed 5.98 m/s, stride rate 1.82 per second, contact 0.17 to 0.20 s per foot and flight only 0.05 to 0.06 s. The slow group (5.39 m/s) had longer contact, 0.19 to 0.23 s. Stride length was about 2.05 to 2.09 m in both. | Checked ([15 m standing-start sprint study of 20 field-sport men, PMC3963247](https://pmc.ncbi.nlm.nih.gov/articles/PMC3963247)). Here "stride" means two steps |
| How fast are footballers? | Elite youth players reached 8.76 m/s in a 40 m sprint test and 7.94 m/s in matches. Adult elite outfield players reach about 32 km/h (8.9 m/s) in matches. | From search summary |
| What is the walking speed, cadence and step length? | Healthy adults walking outdoors at their usual pace: 1.31 m/s and 116.65 steps per minute (1.94 steps per second). That gives a step of about 0.67 m. A second table lists step length 0.68 to 0.85 m. | From search summary. Step length is calculated (1.31 / 1.94) |
| How does the walk run swap happen? | No source found for the speed where people switch, or for how step rate behaves between 1.3 and 3.1 m/s. The fit above starts at 3.1 m/s. | Not found |

### 9.2 Ground time, flight and the body

| Question | Finding | Status |
| --- | --- | --- |
| How long is a foot on the ground when walking? | About 60% of the cycle on the ground and 40% swinging. | Checked ([Wikipedia: Gait (human)](https://en.wikipedia.org/wiki/Gait_(human)), which cites a 2011 paper) |
| Walk, run, sprint compared | One 1980 study measured the stance share of the stride at 62% walking, 31% running and 22% sprinting. Running and jogging were not separated. | From search summary ([Mann and Hagy 1980](https://pubmed.ncbi.nlm.nih.gov/7416353/)) |
| Duty factor at jogging speeds | 37.7% at 9 km/h (2.5 m/s), 34.7% at 11 km/h and 32.6% at 13 km/h (3.6 m/s). Contact 279, 250 and 228 ms. Flight 92, 111 and 122 ms. | Checked ([duty factor study, PMC9760857](https://pmc.ncbi.nlm.nih.gov/articles/PMC9760857)) |
| Is there a flight phase when running? | Yes: neither foot touches the ground. From the fit it is about 0.11 s per step at 3 m/s and stays near 0.12 to 0.13 s up to 9 m/s. Walking has none. | Calculated from the fit in 9.1. Definition Checked on [Wikipedia: Running](https://en.wikipedia.org/wiki/Running) |
| How high does the body bob when walking? | The centre of mass moves up and down by about 5 cm and side to side with an amplitude of about 6 cm. One source reads 5 cm as the total up-and-down range. Check before quoting on camera. | Checked ([OUHSC gait notes](https://ouhsc.edu/bserdac/dthompso/web/gait/knmatics/gait.htm)) |
| What do the pelvis moves do to the bob? | Pelvic rotation cuts the vertical bob by about 12%. Pelvic side tilt (obliquity) cuts it by only 2 to 4 mm. | Checked ([Wikipedia: Gait (human)](https://en.wikipedia.org/wiki/Gait_(human)), citing Della Croce 2001 and Gard and Childress 1997) |
| How high does the body bob when running? | No absolute number was read. One study found elite and recreational distance runners differ by only 0.12 cm. | Not found |
| Knee bend in walking | The stance knee bends about 15 degrees just after the heel lands. The stance hip, knee and ankle are all about 5 degrees flexed at mid-stance. | Checked (Wikipedia and OUHSC pages above) |
| Hip, knee, pelvis ranges at walking pace versus running | See the table below. This one study had 155 adults at three speeds. | Checked, with the cautions below |
| Hip and knee angles at sprint speed | Not found as numbers. The peak hip-flexor, hip-extensor and knee-flexor loads rise sharply above 7 m/s, so the swing leg is working hard near top speed. Sprinters lean the trunk forward early in acceleration and stand upright at top speed (no angles given). | Not found (angles). Loads: From search summary ([Schache 2011](https://pubmed.ncbi.nlm.nih.gov/21131859/)). Lean: Checked ([Wikipedia: Biomechanics of sprint running](https://en.wikipedia.org/wiki/Biomechanics_of_sprint_running)) |

Ranges of motion at three speeds (Jung and Kang, 2026). "Fast" is 130% and "Running" is 150% of each person's own walking speed, so this "running" is a slow jog, not a sprint. The paper states no units (read as degrees). Some standard deviations are huge (pelvis tilt, elbow in running), so the elbow and tilt rows are rough. A range of motion is the full swing from one extreme to the other, not a bend angle.

| Joint (range of motion) | Walking | Fast walk | Running (150%) |
| --- | --- | --- | --- |
| Pelvis rotation (turning left and right) | 20.4 | 20.5 | 21.8 (not a significant change) |
| Pelvis obliquity (side tilt) | 7.8 | 9.3 | 10.1 |
| Pelvis tilt (forward and back) | 9.4 | unreliable | unreliable |
| Hip, forward and back | 42 to 44 | 53 to 54 | 52 to 53 |
| Knee, bend | 54 | 54 | 59 to 60 |
| Shoulder, forward and back | 27 to 32 | 38 to 42 | 43 to 48 |
| Elbow, bend and straighten | 21 to 27 | 30 to 36 | about 49 (right arm; left arm unreliable) |

Source: [Jung and Kang, Medicine 2026](https://pmc.ncbi.nlm.nih.gov/articles/PMC13225530). Their paper's own numbers for participants are inconsistent between the abstract and the table.

### 9.3 Arms and the upper body

| Question | Finding | Status |
| --- | --- | --- |
| How do the arms move against the legs? | Arms swing opposite to the legs. Above about 0.8 m/s the arm and leg beats are 1 to 1. Swinging against the legs cancels some of the twist the legs create. | Checked ([Wikipedia: Arm swing in human locomotion](https://en.wikipedia.org/wiki/Arm_swing_in_human_locomotion)) |
| Does swing size grow with speed? | Yes. Shoulder range grows from about 27 to 32 degrees walking to about 43 to 48 degrees at the jog (table above). | Checked (Jung and Kang, one study) |
| Elbow: straight or bent? | Mostly straight walking, bent running. Bent arms cost about 11% more oxygen walking and made no difference running. | From search summary ([Yegian and Tucker 2019](https://hsrc.himmelfarb.gwu.edu/smhs_psych_facpubs/1801)) |
| Are the arms active or passive? | Mostly passive at low speed, more active muscle work at higher speed. Arms behave like weights that steady the twist of the upper body. | From search summary ([Pontzer 2009](https://pubmed.ncbi.nlm.nih.gov/19181900/)); Wikipedia page above says the same |
| How big is the shoulder-line twist against the pelvis? | Only a computer model was read: running at about 3.2 m/s, the twist range of the upper body against the pelvis was 30.5 degrees with active arm swing, 51.1 with arms fixed and 75.0 with passive arms. This is a simulation, not a measurement of people. | Checked ([Koo et al. 2025](https://pmc.ncbi.nlm.nih.gov/articles/PMC11929735)), simulation only |
| Real shoulder and pelvis counter-rotation angles by speed | Not found as measured values. | Not found |

### 9.4 Techniques used in games

| Question | Finding | Status |
| --- | --- | --- |
| What did David Rosen's GDC 2014 talk say? | Title: "Animation Bootcamp: An Indie Approach to Procedural Animation". It covers simple procedural techniques for interactive, fluid animation with very few keyframes, with examples from Overgrowth, Receiver and Black Shades. A forum post says the character uses only 13 keyframes in total. The forum poster also says he wished the talk went deeper on technical details. Only the session description was read. The video was not watched, so no technique is credited to the talk here. | Checked (description). 13 keyframes: From search summary (forum claim) ([GDC Vault](https://www.gdcvault.com/play/1020049/Animation-Bootcamp-An-Indie-Approach), [Unity forum](https://discussions.unity.com/t/an-indie-approach-to-procedural-animation-gdc-video-talk/538228)) |
| Where can the video be watched? | Free on the GDC Vault and on the Game Developer site. Worth watching before Milestone 2 starts, by Zaid or a session with video access. | From search summary ([Game Developer](https://gamedeveloper.com/design/video-an-indie-approach-to-procedural-animation)) |
| Two-bone leg IK, the maths | Law of cosines. With thigh length d1, shin length d2 and a foot target at (x, y) from the hip: knee angle = arccos((x^2 + y^2 - d1^2 - d2^2) / (2 d1 d2)). Hip angle = atan2(y (d1 + d2 cos knee) - x (d2 sin knee), x (d1 + d2 cos knee) + y (d2 sin knee)). If the arccos input leaves -1 to 1, clamp it: the leg is then fully straight or fully folded. Negating the knee angle flips the bend direction. | Checked ([Ryan Juckett, Analytic Two-Bone IK in 2D](https://www.ryanjuckett.com/analytic-two-bone-ik-in-2d/)) |
| Two-bone IK in 3D, the knee direction | Another write-up clamps the hip-to-target distance so the leg never fully straightens, uses the law of cosines for both angles, then swings the foot onto the target. The bend axis is a cross product, which jumps when the leg is near straight. Fix: use a reference "knee points this way" vector (a pole vector) for a stable axis. That page does not credit the Overgrowth talk. | Checked ([Daniel Holden, simple two joint IK](https://www.theorangeduck.com/page/simple-two-joint)) |
| Phase driven by distance, not by time | The relation speed = step length x step rate is stated in several sources. From it, the cycle phase advances by distance travelled / (2 x step length) per frame, so feet never slide faster or slower than the body moves. No source read describes a game doing exactly this. | Relation: Checked ([Wikipedia: Running](https://en.wikipedia.org/wiki/Running)). The phase rule is From general knowledge |
| Foot planting and locking | Motion-matching teams treat foot locking and IK as a polish pass after the pose is chosen. The Ubisoft page says: "we can apply some foot locking and inverse kinematics to produce a nice, polished result." Section 6 already notes small open three.js leg IK examples. | From search summary ([Ubisoft La Forge](https://www.ubisoft.com/en-us/studio/laforge/news/3NWqwcMU9lMfumgfPAEfka/learned-motion-matching)) |
| Foot placement prediction | No write-up read. A plain approach: the next landing spot is the hip's predicted position plus half a step ahead along the velocity. | Not found. The approach is From general knowledge |
| Blending walk and run by speed | No source read. The fit in 9.1 starts at 3.1 m/s, so a blend between the walking numbers and that fit is needed for 1.3 to 3.1 m/s. | Not found |
| Lean into acceleration and turns | A body leaning at angle theta from vertical balances a sideways acceleration a when tan(theta) = a / g, with g = 9.81 m/s^2. In a turn at speed v on radius r, a = v^2 / r, so tan(theta) = v^2 / (r g). Example: 8 m/s on a 10 m radius gives atan(64 / 98.1) = 33 degrees. Braking at 6 m/s^2 gives 31 degrees. | From general knowledge. Examples Calculated. Chang and Kram (2007) study sprinting on flat curves, paper not opened ([CU Boulder listing](https://experts.colorado.edu/display/pubid_37892)) |
| Do sprinters slow down on bends? | Yes. Top speed on a curve is lower than on a straight. Later papers say the inside leg's ability to make force limits it. | From search summary |
| Is motion matching an option? | Ubisoft's Learned Motion Matching (2020, Holden and others) and Clavet's 2016 GDC talk are the best-known references. Both need recorded motion data, so they are context only for this project. | From search summary |

### 9.5 Kicking the ball

Kick numbers come from adult male players in small lab studies. One is a review (Kellis and Katis 2007) and one is seven recreational players taking penalties (Scurr and Hall 2009). Knee and hip angles below are included angles: 180 degrees is a straight leg.

| Question | Finding | Status |
| --- | --- | --- |
| Approach angle | Isokawa and Lees (1988) found 30 to 45 degrees best: peak shank speed at 30, peak ball speed at 45. Scurr and Hall found no gain from changing it. Their players chose 30.3 degrees on average (spread 15.2). Mean ball speeds: 25.15 m/s self-chosen, 24.23 at 30, 24.47 at 45, 23.51 at 60. Most took 3 to 5 strides. | Isokawa and Lees: From search summary. Scurr and Hall: Checked ([PMC3761486](https://pmc.ncbi.nlm.nih.gov/articles/PMC3761486)) |
| Where does the plant (support) foot land? | Scurr and Hall: 32.7 cm beside the ball (spread 7) and 9.7 cm behind it (spread 8.1) for the self-chosen angle. A wider approach puts it further out: 41 cm at 60 degrees. A coaching suggestion of 5 to 10 cm behind and 5 to 28 cm beside has not been confirmed in an experiment. | Checked ([Scurr and Hall](https://pmc.ncbi.nlm.nih.gov/articles/PMC3761486); [Kellis and Katis](https://pmc.ncbi.nlm.nih.gov/articles/PMC3786235)) |
| Does the plant foot distance change the kick? | A study of youth players found foot speed at contact and the support foot's position relative to the ball were the two significant predictors of ball speed. The authors advise placing the support foot as close as possible. | From search summary |
| Is the last stride longer? | One paper says kicks over 45 m had a longer last step than kicks over 25 m (no number). Whole-body slowing in the final stride is linked to faster foot and ball speed. A number for the last stride was not found. | Not found (number). Rest: From search summary ([Shan and Zhang](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC3224572/)) |
| Body angles at impact | Kicking knee 156 degrees (about 24 degrees from straight). Supporting knee 135. Hip 148. Pelvic forward tilt about 7 degrees. Pelvic rotation range over the kick 27 degrees (self-chosen) up to 54 degrees (45 degree approach). Thigh swung out 20 degrees at impact (30 degrees at a 45 degree approach). Knee range of motion from start to follow-through 68 to 89 degrees. | Checked ([Scurr and Hall](https://pmc.ncbi.nlm.nih.gov/articles/PMC3761486)) |
| Backswing knee bend | No angle found. The leg is taken back with the knee flexed. In the backswing the hip extends up to 29 degrees. | Not found (knee). Hip: Checked (as cited by Kellis and Katis, from Levanon and Dapena 1998) |
| Hip, knee, foot sequence | Thigh turns fastest first (peak about 516 to 573 degrees per second, just before the knee starts to extend), then the shank (up to 1891 degrees per second at impact), then the foot. Peak knee extension speed 860 to 1720 degrees per second. In one national-level player ankle and toe speed peaked about 0.01 s before contact. Thigh speed dropped just before contact. | Checked ([Kellis and Katis](https://pmc.ncbi.nlm.nih.gov/articles/PMC3786235); [Shan and Zhang](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC3224572/)) |
| Foot speed at impact | Cited values: 18.6 m/s, 23.12 m/s. Instep kick 20.3 m/s versus side-foot 19.1 m/s (Levanon and Dapena 1998). Ball speed over foot speed runs from 1.06 to 1.65. A fitted line: ball speed = 1.23 x foot speed + 2.72 (so 20 m/s gives about 27 m/s). | Checked (as cited by [Kapidzic et al.](https://pmc.ncbi.nlm.nih.gov/articles/PMC4234773), [Kellis and Katis](https://pmc.ncbi.nlm.nih.gov/articles/PMC3786235) and [Shan and Zhang](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC3224572/)) |
| Ball speed | Maximum instep kicks 18 to 35 m/s depending on skill, age and angle. Means in studies: 20.0 (amateur), 24.7, 27.9, 28.6, 29.9 (professionals), 32.1 m/s (best group). Tournament shots 32 to 35 m/s. | Checked ([Kellis and Katis](https://pmc.ncbi.nlm.nih.gov/articles/PMC3786235)) |
| Contact time | About 10 ms (the impact lasts one hundredth of a second). The foot moves with the ball for about two thirds of a ball diameter. Another summary says 9 to 12 ms. | Checked (as cited, from Wesson 2002, in Kapidzic et al.). 9 to 12 ms: From search summary |
| Side-foot pass versus instep shot | Instep: foot 20.3 m/s, ball 28.0 m/s. Side-foot: foot 19.1 m/s, ball 23.4 m/s. So foot speeds are close and the ball leaves slower off the side of the foot. The side-foot has a bigger contact area. Accurate kicks use a slower swing than power kicks. | Checked (as cited by Kapidzic et al.). Accuracy point: From search summary |
| Follow-through | Men tend to jump after kicking, women lean the trunk forward (no numbers). | Checked (words only, Shan and Zhang) |

### 9.6 Stopping and turning

| Question | Finding | Status |
| --- | --- | --- |
| How hard can a footballer slow down? | Maximum deceleration in soccer: 5.7 to 6.3 m/s^2, against 4.4 to 4.7 m/s^2 for speeding up. Hard stops from a sprint: about 5 m/s^2 (5.07 from 7.09 m/s and from 6.02 m/s, 4.25 from 5.09 m/s). | Checked ([McBurnie 2022, PMC8761154](https://pmc.ncbi.nlm.nih.gov/articles/PMC8761154); [Hitchens and Verheul 2026](https://pmc.ncbi.nlm.nih.gov/articles/PMC13408429)) |
| How far and how long to stop? | Radar tests of collegiate men: from a 5 m run-up about 3.0 m and 1.0 s; from 10 m about 5.0 m and 1.3 s; from 20 m about 7.9 m and 1.7 s. As a check, 7 m/s at 5 m/s^2 stops in 7^2 / (2 x 5) = 4.9 m and 1.4 s. | Checked (as cited, [Harper et al. 2025](https://pmc.ncbi.nlm.nih.gov/articles/PMC12913331)). Check sum: Calculated |
| How many steps does a stop take? | A full stop "typically involves up to six braking steps". A sharp turn test has about five braking steps before the last foot contact. Only the first three steps were measured in detail. | Checked ([Hitchens and Verheul](https://pmc.ncbi.nlm.nih.gov/articles/PMC13408429); [Harper et al.](https://pmc.ncbi.nlm.nih.gov/articles/PMC12913331)) |
| What happens to the steps and body while braking? | Braking is shared across several steps. The braking force is highest in the first steps, and the impulse is applied in under 50 ms. The body height at touchdown drops with each braking step. Peak vertical force was 4.1 to 5.3 times body weight. A faster approach means a bigger braking load. | Checked ([McBurnie 2022](https://pmc.ncbi.nlm.nih.gov/articles/PMC8761154); [Hitchens and Verheul](https://pmc.ncbi.nlm.nih.gov/articles/PMC13408429)) |
| Shorter strides, foot ahead of the body, backward lean | Faster performers had a longer second-to-last step that puts the foot ahead of the centre of mass. That means the body trails behind the foot, which reads as leaning back. No lean angle was given in the sources read. | From search summary. Lean angle: Not found |
| How does a turn work? | Turns of about 60 degrees or more use the second-to-last foot contact as a preparing and braking step. A 180 degree turn study saw that contact last about 457 ms against about 199 ms for the one before it. The turn foot then plants on the outside of the new direction. Leaning the body into the turn follows the physics in 9.4. | Braking step and 457 ms: From search summary ([the role of the penultimate foot contact](https://e-space.mmu.ac.uk/626016/3/The%20role%20of%20the%20PFC%20-%20R2.pdf)). Plant on the outside: From general knowledge |
| Trunk lean numbers while stopping or cutting | Reviews say the trunk should not tip sideways, because sideways trunk lean raises the knee load. No degrees were reported. | Checked (words only, McBurnie 2022). Degrees: Not found |

### 9.7 What this means for the build

These are our own working choices taken from the tables above. They are not findings. All are tuned on screen and then with Zaid.

- **Drive the cycle from distance.** Phase per frame = distance moved / (2 x step length). Take step rate from the fit in 9.1 and step length = speed / step rate. The top speed to aim for is 8 to 9 m/s.
- **Use duty factor for flight.** At 3 m/s a jog already has a short flight (about 0.11 s per step). The walk (about 60% ground time, no flight) must blend into it. The blend is a design choice because no source gives it.
- **Legs by two-bone IK** with a knee direction (pole) vector, clamped when the target is out of reach, and feet locked while they are in contact.
- **Body.** Bob about 5 cm when walking. Running bob is unknown, tune by eye. Pelvis turns and tilts a few degrees. Arms swing against the legs, straight elbow walking, bent elbow running, with a bigger swing at speed.
- **Lean.** tan(angle) = sideways or braking acceleration / 9.81, capped so it never looks silly.
- **Kick.** Approach 30 to 45 degrees over 3 to 5 steps. Plant foot about 25 to 35 cm beside the ball and about 10 cm behind. Kicking knee nearly straight at impact (about 156 degrees). Thigh, then shank, then foot. Foot about 20 m/s for an instep shot, contact about 10 ms, ball speed about 1.23 x foot speed + 2.7. A side-foot pass leaves the ball slower for the same swing and is more accurate.
- **Stopping.** About 5 m/s^2, 3 to 5 braking steps, lower body each step, feet landing ahead of the body.

### 9.8 Still not found

- Running vertical bob in cm. Sprint hip and knee angles by speed. Trunk lean in degrees for sprint, braking and cutting.
- Measured pelvis and shoulder counter-rotation angles at footballers' speeds.
- Backswing knee angle, last-stride length and plant-foot distance in elite players.
- Footballer-specific step length and step rate. The fit above is from a mixed group of runners.
- What Rosen's talk shows in detail (not watched).

Sources: [Whip from the hip (Biology Open)](https://pmc.ncbi.nlm.nih.gov/articles/PMC7595692), [Duty factor study](https://pmc.ncbi.nlm.nih.gov/articles/PMC9760857), [15 m sprint study](https://pmc.ncbi.nlm.nih.gov/articles/PMC3963247), [Jung and Kang 2026](https://pmc.ncbi.nlm.nih.gov/articles/PMC13225530), [Koo et al. 2025](https://pmc.ncbi.nlm.nih.gov/articles/PMC11929735), [Mann and Hagy 1980](https://pubmed.ncbi.nlm.nih.gov/7416353/), [Weyand 2000](https://pubmed.ncbi.nlm.nih.gov/11053354/), [Outdoor walking speeds meta-analysis](https://pubmed.ncbi.nlm.nih.gov/33030707/), [To measure peak velocity in soccer, let players sprint](https://pubmed.ncbi.nlm.nih.gov/31800476), [Schache 2011](https://pubmed.ncbi.nlm.nih.gov/21131859/), [Wikipedia: Gait (human)](https://en.wikipedia.org/wiki/Gait_(human)), [Wikipedia: Running](https://en.wikipedia.org/wiki/Running), [Wikipedia: Biomechanics of sprint running](https://en.wikipedia.org/wiki/Biomechanics_of_sprint_running), [Wikipedia: Arm swing in human locomotion](https://en.wikipedia.org/wiki/Arm_swing_in_human_locomotion), [OUHSC gait notes](https://ouhsc.edu/bserdac/dthompso/web/gait/knmatics/gait.htm), [Pontzer 2009](https://pubmed.ncbi.nlm.nih.gov/19181900/), [Yegian and Tucker 2019](https://hsrc.himmelfarb.gwu.edu/smhs_psych_facpubs/1801), [GDC Vault: Rosen talk](https://www.gdcvault.com/play/1020049/Animation-Bootcamp-An-Indie-Approach), [Unity forum thread on the talk](https://discussions.unity.com/t/an-indie-approach-to-procedural-animation-gdc-video-talk/538228), [Game Developer: Rosen talk](https://gamedeveloper.com/design/video-an-indie-approach-to-procedural-animation), [Ryan Juckett: Analytic Two-Bone IK in 2D](https://www.ryanjuckett.com/analytic-two-bone-ik-in-2d/), [Daniel Holden: simple two joint IK](https://www.theorangeduck.com/page/simple-two-joint), [Ubisoft La Forge: Learned Motion Matching](https://www.ubisoft.com/en-us/studio/laforge/news/3NWqwcMU9lMfumgfPAEfka/learned-motion-matching), [Chang and Kram 2007](https://experts.colorado.edu/display/pubid_37892), [Kellis and Katis 2007](https://pmc.ncbi.nlm.nih.gov/articles/PMC3786235), [Scurr and Hall 2009](https://pmc.ncbi.nlm.nih.gov/articles/PMC3761486), [Kapidzic et al. 2014](https://pmc.ncbi.nlm.nih.gov/articles/PMC4234773), [Shan and Zhang 2011](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC3224572/), [McBurnie et al. 2022](https://pmc.ncbi.nlm.nih.gov/articles/PMC8761154), [Hitchens and Verheul 2026](https://pmc.ncbi.nlm.nih.gov/articles/PMC13408429), [Harper et al. 2025](https://pmc.ncbi.nlm.nih.gov/articles/PMC12913331), [The role of the penultimate foot contact](https://e-space.mmu.ac.uk/626016/3/The%20role%20of%20the%20PFC%20-%20R2.pdf).

### 9.9 Body proportions

Looked up on 2026-12-12 for the body of Milestone 2 (step 7). The source is the Drillis and Contini (1966) body-proportion figure, which Winter's "Biomechanics and Motor Control of Human Movement" reprints. **Winter's book and the 1966 report were not opened.** The figure was read in the copy printed in Almeida et al. (2025), "Validation of the Drillis and Contini correlation model in current anthropometric data" (11th Portuguese biomechanics congress), as a picture, so every number is "Checked (as cited by Almeida et al. 2025)". The numbers are shares of standing height H.

Reading check, because the picture is small: the printed numbers agree with each other. Shoulder 0.818 minus upper arm 0.186 gives 0.632 (printed elbow height 0.630); 0.630 minus forearm 0.146 gives 0.484 (printed wrist 0.485); 0.485 minus hand 0.108 gives 0.377 (printed finger tip 0.377); 1 minus head 0.130 gives 0.870 (printed chin height); hip 0.530 minus knee 0.285 gives 0.245, the thigh share that PMC9602786 prints.

| Question | Finding | Status |
| --- | --- | --- |
| Heights above the ground (H = 1) | Chin 0.870, shoulder 0.818, hip joint 0.530, knee 0.285, ankle 0.039. Left arm: elbow 0.630, wrist 0.485, finger tip 0.377. Other printed heights: 0.936 and 0.720 (what they mark is not labelled in the picture), and 0.520 as a span from the top of the head. | Checked (as cited by Almeida et al. 2025) |
| Lengths and widths | Head 0.130 tall. Upper arm 0.186, forearm 0.146, hand 0.108. Shoulder width 0.259 (0.129 from the middle to one shoulder). Hip width 0.191. A third width 0.174 is printed with no label. Foot 0.152 long, 0.055 wide. | Checked (as cited by Almeida et al. 2025) |
| Thigh and shank | Thigh 0.245 (0.530 - 0.285), shank 0.246 (0.285 - 0.039). | Calculated from the heights above. Thigh also Checked: 0.245 for men, 0.242 for women ([PMC9602786, Table 4](https://pmc.ncbi.nlm.nih.gov/articles/PMC9602786/table/healthcare-10-02054-t004), read through Europe PMC; the table says "based on Plagenhoef et al. (1983), based on Drillis and Contini (1966), based on Dempster et al. (1955)"). The same table gives foot length 0.152 men, 0.151 women, matching the figure. |
| Trunk, hip to shoulder | 0.288 (0.818 - 0.530). | Calculated |
| Head centre | 0.935 (1 - 0.130 / 2). | Calculated (assumes the head centre is half way up the 0.130) |
| Hip width as the joint spacing (step 7a, replaced in step 7c) | The skeleton put each hip 0.0955 from the middle (0.191 / 2), and each shoulder 0.129. Both are outer body widths, not joint centres, and gave a bow-legged run. | Calculated, superseded |
| Where the hip joint centres are (step 7c) | Hara, McGinley, Briggs, Baker and Sangeux 2016 (Sci Rep 6:37707; CT of 157 people, origin midway between the two ASIS): proposed equations "HJC_X = 11 - 0.063 LL, HJC_Y = 8 + 0.086 LL, HJC_Z = -9 - 0.078 LL (with LL: leg length in mm)", Y medial-lateral (positive lateral), Z inferior-superior. LL is the clinical leg length, ASIS to the medial malleolus. Their skeletally mature group sits at about 75 to 95 mm for HJC_Y (Fig. 1). | Checked (read at the source, the open-access PDF in the University of Melbourne repository) |
| Our hip joint spacing | LL is not in our figure, so: LL = hip joint to ankle (0.491 H) + the joint's depth below the ASIS (9 + 0.078 LL mm), so LL = (0.491 H + 0.009) / 0.922. At 1.80 m: LL 0.968 m, HJC_Y 0.0913 m, which is 0.0507 of height. The skeleton uses 0.0507 H at every height (at 1.65 and 1.95 m the equation differs by under 1 mm). Was 0.0955 H, so each hip moved 8.1 cm in at 1.80 m. | Calculated (from the Checked equation) |
| Shoulder breadth: biacromial against bideltoid | US Army survey ANSUR II (Gordon et al. 2014), men, 50th percentile: stature 69.09 in, shoulder breadth (bideltoid) 20.04 in, shoulder breadth (biacromial) 16.34 in, hip breadth 13.54 in. As shares of stature: bideltoid 0.290, biacromial 0.2365, hip breadth 0.196. So the figure's 0.259 shoulder width and 0.191 hip width are outer body widths. | Checked (as tabulated by The Ergonomics Center, NC State, "Anthropometric Data for U.S. Adults", citing Gordon et al. 2014; the ANSUR II report itself was not opened) |
| Our shoulder joint spacing | Half the biacromial breadth: 0.1183 H (0.213 m at 1.80 m; was 0.129 H, 0.232 m). The shoulder joint centre sits a little inside the acromion's tip; how far was not found at a source (Campbell et al. 2009 and Meskers et al. 1998 give regressions but were not opened), so no further inward shift is made. | Calculated (from the Checked breadth); the extra inward offset Not found |
| Step width, walking | Donelan, Kram and Kuo 2001 (Proc R Soc B 268:1985): humans "prefer to walk with a step width of ca. 0.12L (expressed as a fraction of leg length L), which is measured as the lateral separation between the midlines of the feet"; in their study the preferred width was 0.13L, with the lowest metabolic cost at 0.12L. | Checked (read at the source) |
| Step width, running | Arellano and Kram 2011 (J Biomech 44:1291, abstract): in running "humans prefer a narrow step width"; at 3 m/s a target of 0 % leg length was narrower than preferred and 15, 20, 25 % wider, so the preferred width lies between 0 and 15 % of leg length. Arellano and Kram 2012 (J Appl Physiol 112:427) say humans run with a width "near zero". Stiffler-Joachim et al. 2020 (J Athl Train 55:1300): base of gait narrows as running speed rises. | Range: Checked (abstract, read through Europe PMC). "Near zero" and the speed trend: From search summary |
| Our step widths | Walking: half of 0.13 L with L the hip joint height 0.53 H, so each foot's midline 0.0345 H (0.062 m at 1.80 m) from the line of travel (was 0.115). Running: 0.045 m each side at 1.80 m (a width of 0.09 m, 0.094 L), our pick inside the 0 to 15 % range, wide enough for the swinging boot to pass the standing calf (was 0.08). Both scale with height. | Calculated (walking), tuned inside a Checked range (running) |
| Where the ankle sits along the foot, how the trunk splits into spine and chest, neck length | Not in the figure. The skeleton keeps its own values (ankle to toe 0.12, spine 0.100, chest 0.148, shoulder 0.040 above the chest joint, neck 0.070) and they stay tuned by eye. | Not found (placeholders). The splits are chosen so the sums above hold. |
| How well the shares fit real people | The model is a fit for adults; a children's study found it over- and under-predicted some segments, and a Portuguese study allows a deviation up to 2 cm. | From search summary ([Almeida et al. 2025](https://cnb2025.tecnico.ulisboa.pt/prog_cnb2025_web/abstracts_cnb225/ID_387_794_Resumo%20CNB2025%20-%20Drillis%20%20Contini_Final.pdf), search results) |

Step 7c (2026-12-12): the hip and shoulder joints moved from the outer widths to the joint centres above, and the feet land at the step widths above (`src/motion/skeleton.ts`, `src/motion/locomotion.ts` LOCO.footHalfWidthWalk and footHalfWidthRun). To keep the joint-turn bar with the narrower hips, the side-foot pass's knee bend at contact went from 38 to 46 degrees (`src/motion/kick.ts` KICK.kneeContact; no source gives the side-foot value, tuned).

Used in `src/motion/skeleton.ts`. Before this step the leg, arm and shoulder shares were already these numbers (they came from the first search); what changed is the hip half width (0.090 to 0.0955), the trunk (0.250 plus 0.040 to 0.248 plus 0.040, so shoulder 0.818 above the ground, not 0.820) and the head joint (0.070 to 0.087 above the neck, so its height is the head's centre, 0.935).

Sources (step 7c): [Hara et al. 2016, Sci Rep 6:37707](https://doi.org/10.1038/srep37707) (read as the [University of Melbourne repository PDF](https://hdl.handle.net/11343/260801)), [The Ergonomics Center, Anthropometric Data for U.S. Adults (ANSUR II, Gordon et al. 2014)](https://ergocenter.ncsu.edu/wp-content/uploads/sites/358/2026/02/01-Anthropometry-Summary-Tables.pdf), [Donelan, Kram and Kuo 2001](https://www.sfu.ca/locomotionlab/assets/stepwidth2001.pdf), [Arellano and Kram 2011, abstract (Europe PMC)](https://europepmc.org/article/MED/21316058), Arellano and Kram 2012, J Appl Physiol 112:427 (abstract, through Europe PMC search), [Stiffler-Joachim et al. 2020](https://pmc.ncbi.nlm.nih.gov/articles/PMC7740069), [Dandachli et al. 2009 (Seidel ratios)](https://pmc.ncbi.nlm.nih.gov/articles/PMC2650052), Campbell et al. 2009 and Meskers et al. 1998 (shoulder centre, not opened).

Sources: [Almeida et al. 2025, congress abstract with the figure](https://cnb2025.tecnico.ulisboa.pt/prog_cnb2025_web/abstracts_cnb225/ID_387_794_Resumo%20CNB2025%20-%20Drillis%20%20Contini_Final.pdf), [PMC9602786, Table 4](https://pmc.ncbi.nlm.nih.gov/articles/PMC9602786/table/healthcare-10-02054-t004) (read at [Europe PMC](https://europepmc.org/article/PMC/PMC9602786)), Drillis R, Contini R (1966) Body segment parameters, New York University technical report 1166.03 (not opened), Winter DA, Biomechanics and Motor Control of Human Movement (not opened).
