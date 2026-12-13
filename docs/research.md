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
| Real football speeds | Milestone 3 | Check the physics starting values in PRD section 7 (sprint, pass and shot speeds, bounce) against a source. Done: see section 10. |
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

## 10. The match in numbers (Milestone 3)

Looked up on 2026-12-12.

This section collects real numbers for the match simulation: how fast players and the ball move, how often things happen in a match, and how a team spreads over the pitch. It checks the "Physics starting values" and "Balance targets" in PRD section 7. Real clubs, leagues and players appear only as the source of a number. None of it is a suggestion for the game.

Status words are the same as in section 9. **Checked** means the number was read in the source itself (page, paper text, or a file we downloaded). **From search summary** means only a search result said it. **Calculated** means worked out here from numbers marked Checked, with the sum shown. **Not found** means looked for, no usable number. Do not fill it from memory.

One new thing: the match statistics in 10.4 were **calculated from a public results file**, not quoted from an article. That is the strongest evidence in this section, because it covers 5,255 matches.

### 10.1 Player speeds

| Question | Finding | Status |
| --- | --- | --- |
| Top speed reached in real matches, by position | Average of each player's best sprint per match, from one study of professional men: centre backs 30.6 km/h (8.5 m/s), full backs 30.7 (8.5), midfielders 28.5 (7.9), wide midfielders 32.0 (8.9), forwards 29.9 (8.3). Spread (SD) 1.4 to 2.0 km/h. Wide midfielders were fastest, central midfielders slowest. A sprint counted above 24 km/h (6.7 m/s). | Checked ([Acceleration and sprint profiles of professional male football players, Table 3](https://pmc.ncbi.nlm.nih.gov/articles/PMC7410317)). m/s is Calculated (km/h / 3.6) |
| Top speed in a sprint test, not a match | 12 elite youth players: 8.76 m/s in a 40 m sprint test against 7.94 m/s in matches, 6.94 in large-sided games and 5.25 in small-sided games. The test was clearly faster than matches. | Checked (abstract: [Kyprianou et al. 2022](https://europepmc.org/article/MED/31800476)) |
| Top speed in a 30 m test, professional first-division players | Modelled top speed from split times: 8.29 to 8.68 m/s by position (centre defenders 8.29, wide defenders 8.57, central midfielders 8.34, wide midfielders 8.56, forwards 8.68). This is a model value from the split times, not a measured peak. | Checked ([Effects of dribbling constraints on sprint acceleration, 52 players](https://jhk.termedia.pl/Effects-of-Dribbling-Constraints-on-Sprint-Acceleration-Performance-and-the-Force,204820,0,2.html)) |
| Speed bands: where "high speed" starts | Sprint above 24 km/h (6.7 m/s) in the study above. High-speed running is usually counted from about 19.8 km/h (5.5 m/s). Governing bodies use slightly different lines. | Sprint line: Checked. 19.8 km/h: From search summary |
| Walking speed | 1.31 m/s for healthy adults at their usual pace. | From search summary (section 9.1) |
| Typical cruising speed | No measured cruising speed was found. One study of 300 elite players defines medium-intensity running as 11.1 to 19 km/h, which is 3.1 to 5.3 m/s. Over the whole match the average is slow: about 10 km (stated in the introduction of the position study above) over a match clock of about 100 minutes (see 10.4) is 10,000 / (100 x 60) = 1.7 m/s, because it includes walking and standing. | Band: Checked (abstract: [Di Salvo et al. 2007](https://europepmc.org/article/MED/17024626)). Distance: Checked (as cited). Average: Calculated |
| How fast do players accelerate from standing? | 30 m test, 52 professionals: 5 m in 1.23 to 1.30 s and 20 m in 3.24 to 3.37 s, by position. Average speed over the 5 m to 20 m stretch: 7.2 to 7.5 m/s (15 m / (T20 - T5)). Average acceleration over the first 5 m: 2 x 5 / t^2 = 5.9 to 6.6 m/s^2. | Splits: Checked ([dribbling study](https://jhk.termedia.pl/Effects-of-Dribbling-Constraints-on-Sprint-Acceleration-Performance-and-the-Force,204820,0,2.html)). Averages: Calculated |
| How long to reach top speed? | A simple curve fitted to the 5 m and 20 m splits (speed = top x (1 - e^(-t / tau))) gives a top speed of 7.8 to 8.2 m/s and tau of 0.76 to 0.86 s for the five groups. That is 90% of top speed after 1.75 to 2.0 s (about 8.5 to 9.6 m) and 95% after 2.3 to 2.6 s (about 12 to 14 m). A two-point fit is rough. It starts at top speed / tau, about 10 m/s^2, which is more than double the 4.4 to 4.7 m/s^2 peak that tracking records in matches (next row); the 5 m split is the better guide for the first steps. | Calculated (fitted here to Checked splits) |
| Peak acceleration and braking in matches | Highest recorded in matches: 4.4 to 4.7 m/s^2 speeding up, 5.7 to 6.3 m/s^2 slowing down, by position. | Checked ([PMC7410317, Table 2](https://pmc.ncbi.nlm.nih.gov/articles/PMC7410317)); braking also in section 9.6 |
| How much slower is a player with the ball? | Same 52 players sprinting 30 m with and without a ball: 5 m takes 12% to 19% longer (for example 1.25 s becomes 1.49 s) and 20 m takes 8.6% to 12.5% longer (3.24 s becomes 3.52 s for forwards, 3.37 s becomes 3.78 s for centre defenders). Average speed over the 5 m to 20 m stretch falls 4% to 10% (forwards 7.54 to 7.08 m/s, wide defenders 7.18 to 6.91). The paper's pooled figures: 6% lower top speed, 16% worse over 5 m. So the ball costs most at the start and little at top speed. | Checked (same study; the 5 to 20 m average is Calculated). A study of under-16 players reported a 28% drop in sprint performance while dribbling: From search summary, not opened |
| Total distance in a match | About 10 km per player, of which about 10% is at high intensity. A wider range of 9 to 14 km is quoted elsewhere. | 10 km and 10%: Checked (introduction of PMC7410317, citing other papers). 9 to 14 km: From search summary |
| High-intensity running and sprinting in a Premier League season | Over seven seasons, high-intensity distance went from 890 m to 1,151 m per player per match (+30%). Sprint distance went from 232 m to 350 m (+35%). Total distance changed by about 2%. 350 m of 10,000 m is 3.5%. | High-intensity: Checked (abstract: [Barnes et al. 2014](https://europepmc.org/article/MED/25009969)). Sprint: From search summary. Share: Calculated |

Sources: [Acceleration and sprint profiles of professional male football players in relation to playing position (PMC7410317)](https://pmc.ncbi.nlm.nih.gov/articles/PMC7410317), [Kyprianou et al. 2022, peak velocity in soccer](https://europepmc.org/article/MED/31800476), [Effects of dribbling constraints on sprint acceleration (J Hum Kinet)](https://jhk.termedia.pl/Effects-of-Dribbling-Constraints-on-Sprint-Acceleration-Performance-and-the-Force,204820,0,2.html), [Barnes et al. 2014, evolution of physical and technical performance in the Premier League](https://europepmc.org/article/MED/25009969), [Bush et al. 2015](https://europepmc.org/article/MED/25461429), [Di Salvo et al. 2007, performance characteristics by playing position](https://europepmc.org/article/MED/17024626).

### 10.2 The ball

| Question | Finding | Status |
| --- | --- | --- |
| Size and mass by the Laws | Spherical, circumference 68 to 70 cm, mass 410 to 450 g at the start of the match, pressure 0.6 to 1.1 atmosphere at sea level. | Checked ([IFAB, Law 2](https://www.theifab.com/laws/chapter/22/section/32)) |
| Diameter and cross-section | 68 / pi = 21.6 cm and 70 / pi = 22.3 cm across. The strictest size 5 outdoor column of the quality programme is 68.5 to 69.5 cm (21.8 to 22.1 cm). Cross-section at 22 cm: pi x 0.11^2 = 0.038 m^2. | Quality programme: Checked ([FIFA testing manual, 2018](https://digitalhub.fifa.com/m/4e93a32cd03542cf/original/testing-manual-fifa-quality-programme-for-footballs-2018.pdf)). Sums: Calculated |
| Drag coefficient and the drag crisis | In a wind tunnel, a seamed football's drag coefficient falls from about 0.5 to about 0.2 over a Reynolds number of about 90,000 to 130,000, then rises slightly. Real match speeds are about 5 to 32 m/s, which is a Reynolds number of about 70,000 to 500,000. The paper calls 90,000 equal to 6.1 m/s for a full-size ball. Another article says the crisis "sets in" at about 12 m/s, and gives Reynolds number / 100,000 as about speed / 7 m/s. So the speed of the crisis depends on the ball and the study: about 6 to 9 m/s in one, about 12 m/s in the other. | Checked ([Carre, Goodwill and Haake 2005](https://eprints.whiterose.ac.uk/11156/1/paper_2.pdf); [Goff, Physics Today 2010](https://aip.brightspotcdn.com/PTO.v63.i7.62_1.online.pdf)). Speed at 130,000 is Calculated (130 / 90 x 6.1 = 8.8 m/s) |
| Drag coefficient of a kicked ball | Above the crisis, the same paper uses 0.22 for a ball struck through its centre at 26 m/s (Reynolds number 390,000) and for a curling kick at 18.5 m/s (Reynolds number 270,000). A smooth sphere stays near 0.53, which is why the seams matter. | Checked (Carre et al. 2005) |
| Where else is a different crisis range reported? | One study puts the critical Reynolds number of soccer balls at 220,000 to 300,000 (about 15 to 21 m/s by the rule above), between smooth balls and golf balls. | From search summary |
| What the drag does to a pass | Drag deceleration = 0.5 x 1.2 x 0.038 x Cd x v^2 / 0.43 kg. At 25 m/s and Cd 0.22 this is about 7 m/s^2, and at 12 m/s with Cd 0.5 about 3.8 m/s^2. A ball hit at 20 m/s with Cd 0.22 is at about 16 m/s and 18 m from the foot after 1 s. | Calculated (air density 1.2 kg/m^3, mass 0.43 kg) |
| Curl (Magnus force): size | A curling kick in the same paper: spin 10.2 rev/s (about 610 rpm), launch speed 18.5 m/s, spin parameter 0.43 (radius x spin rate / speed), Magnus coefficient 0.32. A centrally struck 26 m/s kick has spin 1.9 rev/s and spin parameter 0.05, so the paper sets its Magnus coefficient to 0. The same paper's smooth ball gives about -0.33 (curls the other way). | Checked (Carre et al. 2005) |
| Curl: average and spin | Goff and Carre found an average lift coefficient of about 0.25 from kicked-ball trajectories. A good free kick has an initial sidespin of about 600 rpm. At the start the Magnus force is about as large as the ball's weight. | Checked ([NASA Glenn page quoting Goff and Carre](https://www.grc.nasa.gov/WWW/K-12/airplane/soclift.html); [Goff 2010](https://aip.brightspotcdn.com/PTO.v63.i7.62_1.online.pdf)) |
| Curl: sideways acceleration | Force = 0.5 x 1.2 x 0.038 x v^2 x 0.32. At 18.5 m/s this is about 2.5 N, which is 0.6 of the weight (0.43 x 9.81 = 4.2 N) and a sideways acceleration of about 5.8 m/s^2. | Calculated |
| How long does spin last? | The paper's worst-case calculation, using golf data, has a curling kick losing only about 1% of its spin in flight. Spin loss in footballs was not measured. | Checked (Carre et al. 2005, text). Based on golf data |
| Lift of a ball with pure topspin or backspin (looked up 2026-12-13, like every row marked so) | A launcher sent balls with pure backspin or pure topspin at under 20 m/s and under 1,700 rpm. The push points along spin x velocity both ways (topspin down, backspin up). Lift coefficient about 0.35 at 14 m/s and spin parameter 0.5 (608 rpm), and it "levels off" from a spin parameter of about 0.3 up to 1. Below 0.3 the points match wind-tunnel data. | Checked ([Goff and Carre 2012](https://eprints.whiterose.ac.uk/id/eprint/98035/1/1-s2.0-S1877705812016414-main.pdf), text; the values in its figure were not read off) |
| Curling kick: time and path (2026-12-13) | The 18.5 m/s, 10.2 rev/s kick, simulated by the authors from 18 m out and 6 m to the side, takes 1.4 s to the goal; the 26 m/s, 1.9 rev/s kick takes 0.9 s and is nearly straight. | Checked (Carre et al. 2005) |
| Spin of real kicks (2026-12-13) | Four semi-professionals, 20.12 m from goal. "Straight" kicks for distance: 22.1 m/s and 22.6 rad/s (3.6 turns a second) with the axis 30 degrees off level, so mostly backspin: the foot meets the ball below its middle. Curved kicks: 19.2 m/s, 36.4 rad/s, axis 62.6 degrees, and the ball came back 1.49 m from its widest point to the goal line. The harder the kick the less it spins (r = -0.81). An earlier study, as cited there: 25 to 59 rad/s for curved kicks. | Checked ([Whiteside, Alderson and Elliott 2010](https://ojs.ub.uni-konstanz.de/cpa/article/view/4446/4135)). Its range column for spin is in turns a second, not rad/s as headed. Backspin part 22.6 x cos 30.4 = 19.5 rad/s: Calculated |
| Spin of a dipping shot, a chip, a goal kick, a ground pass (2026-12-13) | No measurement found. | Not found |
| Spin decay of a football (2026-12-13) | A 2008 study measured several sports balls, a football too, and found the decay depends mostly on the moment of inertia; its numbers were not opened. A golf ball at 100 mph loses its spin by a factor e in about 25 s. Scaled to a football with the same coefficient (0.009): 2/3 x 0.43 / (1.2 x 0.038 x 0.009) = about 700 m of flight for a factor e, or 3% over 20 m. Carre et al. worked out 1% for their curling kick, also from golf data. | Golf: From search summary ([Nathan](https://baseball.physics.illinois.edu/spindown-rev1.pdf)), so the 700 m is a **choice** resting on it, not a checked sum. 1%: Checked (Carre et al. 2005). Football: Not found |
| Bounce on a hard surface | The strictest size 5 outdoor column of the quality programme (the first column; the table headers do not name the classes) must rebound 135 to 155 cm when dropped from 2 m onto a metal anvil. The other size 5 columns allow 125 to 155 cm. As a speed ratio, sqrt(1.35 / 2) = 0.82 up to sqrt(1.55 / 2) = 0.88. | Checked (FIFA testing manual, Test 03). Ratios Calculated |
| Bounce on grass | A university study of two turf grasses: coefficient of restitution (speed after / speed before) 74% to 76% on lightly watered turf, 63% for one long-cut watered grass, and on dry turf 69% (one grass) and 56% (the other). Mowing height changed rebound by at most 7 cm. As a share of the drop height this is the square: 0.76^2 = 58%, 0.69^2 = 48%, 0.63^2 = 40%, 0.56^2 = 31%. | Checked (abstract: [University of Tennessee thesis](https://trace.tennessee.edu/utk_gradthes/11814); the drop height is not on that page). Squares Calculated |
| Friction between a football and grass, skidding or at a bounce (2026-12-13) | No measured value for a football on natural or artificial turf was found. For tennis balls on court surfaces a range of 0.25 (wood) to 0.61 (synthetic carpet) is reported, and grass is described as having less friction than hard courts or clay. | Football: Not found. Tennis: Checked (as cited, in [Dignall's thesis, 2004](https://etheses.whiterose.ac.uk/14607/1/576971.pdf), citing Brody 1984). Grass against hard courts: From search summary |
| Does a ball slide or grip when it lands at an angle? (2026-12-13) | Both cases exist: it slides through the whole bounce when it comes in flat (for tennis balls below about 20 degrees), otherwise the friction turns it until it rolls, and then friction falls almost to nothing. In its tests backspin meant more deformation and more energy lost in the bounce, topspin less. | Checked (Dignall's thesis, text and its summary of Brody and Daish). The 20 degrees: From search summary (Cross) |
| What is left of the speed when it grips (2026-12-13) | For a thin shell (moment of inertia 2/3 m r^2) without spin: speed along the ground x 1 / (1 + 2/3) = 3/5. Ground speed still rises if the topspin is faster than rolling. The same 3/5 holds for a ball skidding along the ground until it rolls, and a push on the middle of a rolling ball (air drag) slows it only 3/5 as much as in the air. | Calculated |
| Speed kept in an angled bounce on football turf (2026-12-13) | The angle ball rebound (speed after / speed before) must be 45% to 60% or 45% to 70% on dry artificial turf (two quality levels) and 45% to 80% on wet. The 2024 manual fires the ball at 50 km/h, 30 degrees, with less than 3 turns a second. **The limits and the geometry come from two different editions**, and the geometry of the older one was not found, so no friction value was worked out from them. With our numbers, 50 km/h at 30 degrees keeps 65%. | Limits: Checked ([FIFA handbook of requirements 2015](https://www.footballvictoria.com.au/sites/ffv/files/2023-04/FIFA_Quality_Manual_Handbook-of-requirements-2015.pdf)). Geometry: Checked ([FIFA Test Manual I, 2024](https://www.sporteimpianti.it/wp-content/uploads/2024/04/FIFA-TTM-I-Layout-v8.pdf), method 2024-14). Ours: Calculated |
| How fast does a ball come back off a body? (2026-12-13) | A header: 0.7 (spread 0.11) of the closing speed, at only 3.6 to 4.1 m/s, by a player who braces for it; the body behind the ball counts as about 9.9 kg, some 23 times the ball. Legs, chest and back, and any fast ball: not found. | Head: Checked ([impact mass in soccer heading](https://ojs.ub.uni-konstanz.de/cpa/article/view/3900/3617)). Rest: Not found |
| Rolling slowdown on turf | The football test for artificial turf starts a ball rolling at 2.5 m/s and allows it to lose 0.4 to 0.75 m/s over 1 m. That is a deceleration of (2.5^2 - 2.1^2) / 2 = 0.9 m/s^2 up to (2.5^2 - 1.75^2) / 2 = 1.6 m/s^2, a rolling-resistance coefficient of 0.09 to 0.16 (divide by 9.81). A golf ball on a green is reported at 0.065 to 0.196. No measured value for a football on natural grass was found. | Test limits: Checked ([Norwegian Building Research Institute, ball roll methods](https://www.isss-sportsurfacescience.org/downloads/documents/A7ZD60AH55_Gabrielsen_Ball_Roll.pdf.pdf)). Sums: Calculated. Golf: From search summary. Natural grass: Not found |
| Roll distance on turf | Ball released from a 1 m ramp: FIFA allowed 6.0 to 10.6 m, a UEFA rule says 5 to 8 m. Two measured artificial fields rolled 6.1 m and 10.5 m. A lower cut of natural grass made the ball roll further. | Checked (NBI document above; [Penn State ball roll report](https://plantscience.psu.edu/research/centers/ssrc/documents/soccer-ball-roll-report.pdf/@@download/file/soccer-ball-roll-report.pdf); Tennessee thesis) |

Sources: [IFAB Law 2](https://www.theifab.com/laws/chapter/22/section/32), [FIFA Quality Programme testing manual 2018](https://digitalhub.fifa.com/m/4e93a32cd03542cf/original/testing-manual-fifa-quality-programme-for-footballs-2018.pdf), [Carre, Goodwill and Haake 2005, seams and aerodynamics](https://eprints.whiterose.ac.uk/11156/1/paper_2.pdf), [Goff, "Power and spin in the beautiful game", Physics Today 2010](https://aip.brightspotcdn.com/PTO.v63.i7.62_1.online.pdf), [NASA Glenn: lift on a soccer ball](https://www.grc.nasa.gov/WWW/K-12/airplane/soclift.html), [Goff and Carre 2012, Procedia Engineering](https://eprints.whiterose.ac.uk/id/eprint/98035/), [University of Tennessee thesis on soccer ball and turf](https://trace.tennessee.edu/utk_gradthes/11814), [Norwegian Building Research Institute: ball roll](https://www.isss-sportsurfacescience.org/downloads/documents/A7ZD60AH55_Gabrielsen_Ball_Roll.pdf.pdf), [Penn State: soccer ball roll report](https://plantscience.psu.edu/research/centers/ssrc/documents/soccer-ball-roll-report.pdf/@@download/file/soccer-ball-roll-report.pdf), [Goff and Carre 2012, full text](https://eprints.whiterose.ac.uk/id/eprint/98035/1/1-s2.0-S1877705812016414-main.pdf), [Whiteside et al. 2010, ball rotation in the curved kick](https://ojs.ub.uni-konstanz.de/cpa/article/view/4446/4135), [Dignall 2004, tennis balls on court surfaces](https://etheses.whiterose.ac.uk/14607/1/576971.pdf), [FIFA handbook of requirements 2015](https://www.footballvictoria.com.au/sites/ffv/files/2023-04/FIFA_Quality_Manual_Handbook-of-requirements-2015.pdf), [FIFA Test Manual I 2024](https://www.sporteimpianti.it/wp-content/uploads/2024/04/FIFA-TTM-I-Layout-v8.pdf), [impact mass in soccer heading](https://ojs.ub.uni-konstanz.de/cpa/article/view/3900/3617), [Nathan, spin decay](https://baseball.physics.illinois.edu/spindown-rev1.pdf).

### 10.3 Kick speeds

Section 9.5 has lab numbers (instep kicks 18 to 35 m/s, professionals' means 27.9 to 29.9, tournament shots 32 to 35). The rows below add match-level numbers.

| Question | Finding | Status |
| --- | --- | --- |
| Typical pass speed in a match | A pilot study of 24 professional players in two teams, with two matches tracked (Table 1 has four columns: each team before and after). Average pass velocity 11.0 to 12.4 m/s (spread 3.5 to 4.5 m/s), average pass length 16.4 to 20.6 m. The text read does not say how pass velocity is defined. Tracking data usually gives distance over time, an average along the pass, so the speed at the foot is higher. Drag only: a ball averaging 12 m/s over 19 m left the foot at about 13.5 m/s (u = k x v0 x t, with ln(1 + u) / k = 19 m, k = 0.0117 per m); rolling friction on the ground adds a little more. No league-wide pass speed was found. | Table: Checked ([pilot intervention study](https://pmc.ncbi.nlm.nih.gov/articles/PMC9597494), read through Europe PMC). Definition: Not found. Launch speed: Calculated |
| Average speed of the ball over a whole possession | 8.0 m/s for possessions that ended in a goal, 7.8 m/s for those that did not. That includes the ball being held. | From search summary ([Emerging Investigators](https://emerginginvestigators.org/articles/20-189/pdf)) |
| Long pass speed | No match average was found for long passes or crosses. Lab instep kicks by professionals averaged 27.9 to 29.9 m/s (section 9.5), which is the upper limit. | Not found |
| Shot speed: top | In one Bundesliga matchday the five fastest goals were 102 to 113 km/h (28.3 to 31.4 m/s); the fastest came from 41 m. The league shows shot speed only above 70 km/h (19.4 m/s). | Checked ([Bundesliga match facts article](https://www.bundesliga.com/en/bundesliga/news/shot-speed-aws-bmf-match-facts-dfl-latest-matchday-25288)). m/s Calculated |
| Shot speed: average | No average shot speed across a league was found. | Not found |
| Goal kick distance | No league average was found. In the Premier League in 2025/26 so far, 48.2% of goal kicks ended in the opponents' half (40.4% last season). The halfway line is 52.5 m from the goal line, and the kick is taken from inside the 5.5 m area, so about half of goal kicks travel roughly 47 m or more. One keeper averaged 52.9 m over a season, the longest of those with at least 50 goal kicks. | 48.2%: Checked ([Premier League trends article](https://www.premierleague.com/en/news/4461793/what-are-the-biggest-trends-from-202526-so-far)). Distance: Calculated. 52.9 m: From search summary ([The Analyst](https://theanalyst.com/articles/premier-league-goalkeeper-passing-habits-evolution-stats)) |
| Ball speed of a goal kick | Not found. A kick can reach the 32 to 35 m/s of tournament shots at most. | Not found |

Sources: [Pilot intervention study with pass velocity (PMC9597494)](https://pmc.ncbi.nlm.nih.gov/articles/PMC9597494), [Bundesliga: shot speed match fact](https://www.bundesliga.com/en/bundesliga/news/shot-speed-aws-bmf-match-facts-dfl-latest-matchday-25288), [Premier League: trends from 2025/26 so far](https://www.premierleague.com/en/news/4461793/what-are-the-biggest-trends-from-202526-so-far), [The Analyst: Premier League goalkeeper passing habits](https://theanalyst.com/articles/premier-league-goalkeeper-passing-habits-evolution-stats), [Emerging Investigators: ball speed in possessions](https://emerginginvestigators.org/articles/20-189/pdf), [Kellis and Katis 2007](https://pmc.ncbi.nlm.nih.gov/articles/PMC3786235).

### 10.4 Match statistics

**How the main table was made.** The file service football-data.co.uk publishes one results file per league and season, with goals, shots, shots on target and fouls for every match. We downloaded the files for the top league of England, Spain, Germany, Italy and France for 2023-24, 2024-25 and 2025-26 (the 2025-26 files were complete: 380 rows, or 306 for Germany and France), and averaged them. That is 5,255 matches. Both teams are added together. "Shots" there include shots that were blocked or missed. "Goals" include penalties and own goals.

| Measure (both teams, per match) | Average, 5 leagues x 3 seasons | Range across the 15 league-seasons | Status |
| --- | --- | --- | --- |
| Goals | 2.83 | 2.43 to 3.28 | Calculated from [football-data.co.uk](https://www.football-data.co.uk/data.php) |
| Shots | 25.3 | 23.7 to 27.6 | Calculated |
| Shots on target | 8.8 | 8.1 to 9.9 | Calculated |
| Share of shots on target | 34.9% | 32.5% to 37.7% | Calculated |
| Goals per shot (conversion) | 11.2% | 9.8% to 12.2% | Calculated |
| Goals per shot on target | 32.0% | 29.5% to 34.0% | Calculated |
| Fouls | 23.6 | 20.9 to 25.9 | Calculated |
| Corners | 9.7 | 8.8 to 10.8 | Calculated |
| Yellow cards | 4.06 | 3.7 to 4.8 | Calculated |
| Red cards | 0.19 | 0.10 to 0.27 | Calculated |
| Matches with no goals at all | 6.2% | 2.9% to 9.5% | Calculated |

By season, all five leagues together: 2023-24 had 2.88 goals and 26.0 shots, 2024-25 had 2.83 and 24.8, 2025-26 had 2.76 and 25.2. The numbers are steady from year to year.

| Question | Finding | Status |
| --- | --- | --- |
| Goalkeeper save share on all shots on target | One minus goals per shot on target: 1 - 0.320 = about 68%. It is approximate: goals include penalties and own goals, and shots on target are counted by the data provider. | Calculated |
| Time the ball is in play (Premier League) | 58:11 in 2023-24, 56:59 in 2024-25, and 55:00 for the first 70 matches of 2025-26. Average whole match length 101:36, 99:44 and 100:35. That is about 55% to 58% of the clock. One single match studied with tracking data had 55:57, which is 57.7% of the match. | Checked ([The Analyst: ball in play](https://theanalyst.com/articles/premier-league-ball-in-play-are-we-seeing-less-football-2025-26); single match: [LJMU thesis, Chapter 3](https://researchonline.ljmu.ac.uk/19091/1/2022guangzezhangmphil.pdf)) |
| Passes per match (Premier League, both teams) | 2024/25: 893 passes at 83.7% accuracy. Completed passes per match: 748 in 2024/25, 780 at the 2023/24 peak, 713 in the first 110 matches of 2025/26. 748 / 893 = 83.8%, so the two sources agree. | 748, 780, 713: Checked ([Premier League trends article](https://www.premierleague.com/en/news/4461793/what-are-the-biggest-trends-from-202526-so-far)). 893 and 83.7%: From search summary (Opta). Check: Calculated |
| Passes and live minutes | 893 passes in about 57 live minutes is one pass every 3.8 s, anywhere on the pitch (15.7 per minute, both teams). | Calculated |
| How long is a possession (passes per possession)? | No league average was found. The side with the longest sequences in the Premier League 2024/25 averaged 5.1 passes per sequence, the next 4.4, so the league average is lower. Possessions of five or more passes score better than shorter ones in one league study. | Checked ([The Analyst: playing styles 2024-25](https://theanalyst.com/articles/analysing-premier-league-playing-styles-2024-25), top two only). League average: Not found. 5 passes: From search summary ([American Soccer Analysis](https://www.americansocceranalysis.com/home/2019/6/7/reep-revisited)) |
| Possession length in seconds | Not found for a whole league. | Not found |
| Long balls and set pieces | Long passes are 11.5% of passes in the first 110 matches of 2025/26 (10.5% before). 33.8% of passes end in the final third. Average restart delays 2025-26: throw-in 17.7 s, goal kick 30.3 s, corner 36.9 s. | Checked (Premier League trends article; The Analyst ball-in-play article) |
| Stoppage | Second-half added time averaged 6:48 in 2025/26 so far, 6:32 in 2024/25 and 7:29 in 2023/24. | Checked (Premier League trends article) |

**What the numbers say about the scale of a match.** A real match has about 57 minutes of live play, 25 shots and 2.8 goals. The game's default match is 10 minutes at a 9x clock (PRD "Match clock"). If the game ran at real speed, 10 live minutes would hold about 10 / 57 x 25 = 4.4 shots, 0.5 goals, 4.1 fouls and 157 passes. So a game with 2 to 4 goals and 14 to 22 shots in 10 minutes is about 3 to 8 times more intense than real football per minute of live play. That is a design choice, not an error. The fouls target of 2 to 6 matches the time-scaled number (4.1). The goal and shot targets match the full-match numbers. The two use different bases. Zaid should know that.

Sources: [football-data.co.uk, the results files](https://www.football-data.co.uk/data.php) (downloaded 2026-12-12), [The Analyst: ball in play, 2025/26](https://theanalyst.com/articles/premier-league-ball-in-play-are-we-seeing-less-football-2025-26), [Premier League: biggest trends from 2025/26 so far](https://www.premierleague.com/en/news/4461793/what-are-the-biggest-trends-from-202526-so-far), [The Analyst: Premier League playing styles 2024-25](https://theanalyst.com/articles/analysing-premier-league-playing-styles-2024-25), [LJMU thesis on team tactical behaviour](https://researchonline.ljmu.ac.uk/19091/1/2022guangzezhangmphil.pdf), [American Soccer Analysis: possessions](https://www.americansocceranalysis.com/home/2019/6/7/reep-revisited).

### 10.5 The goalkeeper

| Question | Finding | Status |
| --- | --- | --- |
| Time to react to a shot | A decision window of about 0.5 s after the ball is kicked is quoted for penalties. No pure reaction time for open-play shots was found. Reaction in ms from a light signal is not the same thing and was not used. | 0.5 s: Checked ([Science Daily summary of a 2018 review](https://www.sciencedaily.com/releases/2018/04/180423110222.htm)). Pure reaction time: Not found |
| How long does a dive take? | About 0.6 s to dive to a side of the goal and about 1 s to stretch up to the top corner. A penalty reaches the goal line in 0.5 to 0.6 s. | Checked (Science Daily page; flight time: [penalty simulation paper, arXiv 2505.24629](https://arxiv.org/html/2505.24629)) |
| How early do keepers move? | Keepers start moving between 50 and 350 ms before the kicker touches the ball. In one cited study the shooter did better when the keeper started about 400 ms before contact, and performance was lower when the keeper delayed to about 150 ms before contact. | Checked (as cited, in [Luis-del Campo et al. 2024](https://www.frontiersin.org/journals/sports-and-active-living/articles/10.3389/fspor.2024.1356340/full), citing Dicks et al. and others) |
| How far can a keeper reach? | In the penalty paper's model, the dive range was 2.8 m (late dive) to 3.1 m (early dive). The goal is 7.32 m wide, so the post is 3.66 m from the middle. A keeper in the middle cannot reach a corner by diving after the kick. | Checked (arXiv paper). Distance to post: Calculated (7.32 / 2) |
| Save share: penalties | 16.8% of on-target penalties are saved. | Checked (arXiv 2505.24629) |
| Save share: all shots on target | About 68% of shots on target (see 10.4), penalties included. Individual top keepers in a Premier League season were reported at 70% to 74%, which are mid-season snapshots. | 68%: Calculated. 70% to 74%: From search summary ([The Analyst](https://theanalyst.com/articles/premier-league-goalkeeper-stats-2024-25)) |
| Time available on a shot | A 25 m/s shot from 18 m takes 18 / 25 = 0.72 s, a little longer with drag. A 30 m/s shot from 11 m (a penalty spot) takes 0.37 s, and the studies measure 0.5 to 0.6 s for penalties, so they are struck at about 18 to 22 m/s. | Calculated |
| How long a keeper stays down | Not found. | Not found |

Sources: [Science Daily: how goalkeepers decide where to dive](https://www.sciencedaily.com/releases/2018/04/180423110222.htm), [Stop Guessing: Optimizing Goalkeeper Policies for Soccer Penalty Kicks (arXiv)](https://arxiv.org/html/2505.24629), [Luis-del Campo et al. 2024, Frontiers in Sports and Active Living](https://www.frontiersin.org/journals/sports-and-active-living/articles/10.3389/fspor.2024.1356340/full), [The Analyst: Premier League goalkeeper stats 2024-25](https://theanalyst.com/articles/premier-league-goalkeeper-stats-2024-25).

### 10.6 How a team spreads over the pitch

Team length is the distance from the deepest to the most advanced outfield player, along the pitch. Team width is the distance between the two players furthest to each side.

| Question | Finding | Status |
| --- | --- | --- |
| In possession and out of possession, one team, one league match | In possession: length 39.4 m, width 52.0 m (length / width 0.78). Out of possession: length 35.2 m, width 38.7 m (0.95). After losing the ball: 36.7 m by 43.5 m. After winning it: 36.7 m by 40.7 m. Width changes by 8 to 15 m between phases, length by less than 5 m. Team surface area 1,418 m^2 in possession, 911 m^2 out of possession. | Checked ([LJMU thesis, Table 3.2](https://researchonline.ljmu.ac.uk/19091/1/2022guangzezhangmphil.pdf), tracking vests, one professional team, one league match). One match only |
| 1,413 possessions from 12 Premier League matches | Team in possession: length 36.7 to 37.9 m, width 43.9 m (against top teams) to 47.8 m (against bottom teams). The opponents, which is the team without the ball, had length 38.4 to 38.7 m and width 42.1 to 42.7 m. Possessions under 8 s and set pieces were left out. The paper does not label a phase "out of possession", so the opponent columns are the closest match. | Checked ([Goncalves et al. 2019, PMC6705862](https://pmc.ncbi.nlm.nih.gov/articles/PMC6705862)), one team's matches, camera tracking at 25 per second |
| Area covered | Convex-hull area of a team's outfield players runs from 905 to 1,407 m^2 in possession and 774 to 1,158 m^2 out of possession, as summarised from other work. | Checked (as cited in [PMC8008301](https://pmc.ncbi.nlm.nih.gov/articles/PMC8008301), sample not stated) |
| Is there a formation-by-formation table? | Not found. | Not found |

What the two studies agree on: a team is about 35 to 39 m long in every phase, and 39 to 52 m wide, wider with the ball. The pitch is 68 m wide, so a team in possession uses about three quarters of the width.

Sources: [Zhang, MPhil thesis, GNSS positional data (LJMU)](https://researchonline.ljmu.ac.uk/19091/1/2022guangzezhangmphil.pdf), [Goncalves et al. 2019, spatial-temporal features of team match demands](https://pmc.ncbi.nlm.nih.gov/articles/PMC6705862), [PMC8008301](https://pmc.ncbi.nlm.nih.gov/articles/PMC8008301).

### 10.7 What this means for the build

**The PRD values, one by one.**

PRD section 7, "Physics starting values" and "Balance targets", compared with what was found.

| PRD value | Research says | Verdict |
| --- | --- | --- |
| Pitch 105 x 68 m, goal 7.32 x 2.44 m, ball 22 cm, 430 g | Ball 21.6 to 22.3 cm, 410 to 450 g by the Laws. | Supported |
| Jog 4 to 5 m/s | Medium-intensity running is 3.1 to 5.3 m/s in the Di Salvo study. High-speed running starts at about 5.5 m/s. The match average, walking included, is about 1.7 m/s. The duty-factor study (section 9.2) called 2.5 to 3.6 m/s jogging. | Supported as a speed. Only the word differs: 4 to 5 m/s is a run, and a slower jog of about 3 m/s is missing |
| Top sprint 7.5 to 9.5 m/s | Match peaks by position 7.9 to 8.9 m/s (means, SD 1.4 to 2.0 km/h). Wide midfielders' mean plus 1.5 SD is 34.4 km/h, 9.6 m/s. Midfielders' mean minus 1 SD is 26.8 km/h, 7.4 m/s. Test sprints 8.3 to 8.7 m/s. Section 9.1: adult elite outfield players about 8.9 m/s in matches. | Supported. Both ends are within about 1.5 SD of the position means |
| Sprint with the ball: "a little slower" | 6% lower top speed, 12% to 19% slower over 5 m, 4% to 10% slower over 5 to 20 m. | Supported |
| A fast forward outruns a chasing defender | The ball costs about 6% of top speed. Forwards dribbled at 8.23 m/s against defenders sprinting at 8.29 to 8.57 m/s (model top speeds), so an average forward on the ball does not beat an average defender. | Supported if "fast" means a pace gap of more than about 6%, about 0.5 m/s. Not a general rule. |
| 1.8 to 2.5 s from standing to top speed | 90% of top speed after 1.75 to 2.0 s and 95% after 2.3 to 2.6 s (Calculated). | Supported, if "top speed" means 90% to 95% of it |
| Turning: 90 degrees at sprint, about 3 steps, about a third of the speed | Stopping and turning numbers are in section 9.6. Nothing new for this one. | Not checked here |
| Ground pass 12 to 22 m/s | Average pass velocity 11.0 to 12.4 m/s in a two-team pilot, probably averaged along the pass. At the foot that is about 13.5 m/s or a little more. | Supported. The floor could drop to about 8 m/s for short passes, since the spread around the average is about 4 m/s |
| Shot 20 to 33 m/s | Professionals' mean instep kick 27.9 to 29.9 m/s, best group 32.1, tournament shots 32 to 35 (section 9.5). Fastest league goals 28 to 31 m/s. | Supported. The top end could go to 35. |
| Bounce keeps about 60% of height on grass | Speed ratios of 0.56 to 0.76 on two grasses. If the drop was vertical this is 31% to 58% of the height. The thesis says its ratios from rebound height differed from the measured ones, so treat the height shares as approximate. | Matches watered turf (55% to 58%). High for dry turf (31% to 48%) |
| Spin: side spin curves the ball, back spin and top spin | Magnus coefficient 0.25 to 0.35, sidespin about 600 rpm for a good kick; a ball with pure top or back spin is pushed down or up the same way, and an ordinary kick for distance has about 20 rad/s of backspin (10.2, rows of 2026-12-13). | Supported. How much topspin a dipping shot has: Not found |
| Slows on the grass and stops by itself | Rolling deceleration 0.9 to 1.6 m/s^2 on artificial turf at 2.5 m/s; air drag dominates at pass speed. | Supported, with numbers now available |
| Slide tackle about 1 s, keeper down about 1.5 s | Nothing found. | Not found |
| Goals per match 2 to 4 | 2.83 on average, 2.4 to 3.3 per league-season. | Supported |
| Shots per match 14 to 22 | 25.3 on average (23.7 to 27.6). | Contradicted if "per match" means a real match. Fits only if scaled down |
| Shots on target 35% to 50% | 34.9% on average (32.5% to 37.7%). | Borderline: the real average is at the bottom edge. Anything above about 38% is never seen. Use 33% to 38% |
| Goals per shot 12% to 22% | 11.2% (9.8% to 12.2%). Goals per shot on target is 32%. | Contradicted: the PRD range is above nearly every league-season |
| Fouls per match 2 to 6 | 23.6 (20.9 to 25.9). Time-scaled to 10 live minutes this is 4.1. | Contradicted for a real match. Fits only because the match is short |
| Rhythm: a pass every 2 or 3 seconds in build-up | One pass every 3.8 s anywhere on the pitch, both teams. | Plausible for the team with the ball. Not tested per team |
| Rhythm: a real chance about twice a minute | Real football: 25 shots in 57 live minutes, which is one every 2.3 minutes. In 10 live minutes the PRD targets give 1.4 to 2.2 shots per minute. | Roughly 3 to 5 times the real rate. A choice, see 10.4 |

**Proposed starting values.**

These are **our choices**, built from the tables above. They are not findings. All are tuned on screen and then with Zaid, who decides.

- **Speeds.** Walk 1.4 m/s, jog 3.0 to 3.5, run 4.5 to 5.5, sprint top speed 7.4 to 9.5 m/s by pace rating (the PRD range holds). Treat 4 to 5 m/s in the PRD as the "run".
- **Acceleration.** Speed = top x (1 - e^(-t / 0.8 s)). That gives 90% of top speed in about 1.8 s and 5 m in about 1.25 s. Braking up to 5 to 6 m/s^2 (section 9.6).
- **With the ball.** Top speed x 0.94. Acceleration from standing 15% lower over the first 5 m. A "fast forward who outruns defenders" needs a top speed at least 6% above the defender, about 0.5 m/s.
- **Ball.** 0.43 kg, 22 cm. Drag coefficient 0.5 below 8 m/s, 0.23 above 12 m/s, a straight line between (the crisis speed differs by study, so this is a middle choice). Drag force = 0.5 x 1.2 x 0.038 x Cd x v^2.
- **Curl.** Lift coefficient 0.75 x spin parameter, capped at 0.33. This is one checked point (0.43 gives 0.32) plus an average of 0.25, so the line is a guess. Start sidespin of about 600 rpm for a hard curler, and tune on screen.
- **Bounce.** Speed ratio 0.72 on grass (about 52% of the drop height), 0.82 on a hard surface (boards, goal frame). Dry or long grass lower.
- **Rolling.** About 1.0 m/s^2 of rolling slowdown, so a rolling coefficient of about 0.10. No natural-grass value was found.
- **Passes and shots.** Ground pass 8 to 22 m/s, mostly 12 to 16 at the foot. Shot 20 to 35 m/s. Curling shot about 18 to 22 m/s. Goal kick up to about 32 m/s.
- **Keeper.** Dive reach about 3 m from the start position, sideways dive about 0.6 s, high dive about 1 s, reaction 0.2 to 0.3 s after the ball leaves the foot (no source for 0.2 to 0.3, our choice). Saves about 68% of on-target shots on Normal, about 17% of penalties.
- **Team shape.** In possession: team length about 38 m, width about 50 m. Out of possession: length about 36 m, width about 40 m. Use the two studies' means and the gap between phases (width changes much more than length).
- **Balance targets, real basis.** Goals 2.8, shots 25, shots on target 35%, goals per shot 11%, goals per shot on target 32%, fouls 24, corners 9.7. For a 10-minute game, keep goals and shots on the per-match basis and time-scale the fouls and cards (about 4 fouls, 0.3 yellow cards), or scale everything. This needs Zaid's call because it sets how often a chance appears.

Not found, so tune by feel: a pass speed range for a league, shot speed average, goal kick speed, rolling slowdown on natural grass, possession length in passes for a league, how long a keeper stays down, how long a slide tackle lasts, the spin of a dipping shot or a chip, friction of a football on grass, how fast a ball comes back off a leg or a chest.

Sources for 10.7: the sources of 10.1 to 10.6 above.

### 10.8 Our ball against the research

Audit of `SIM.ball`, `SIM.goal` and the drawn sizes against 10.2, 10.3, 10.7 and the Laws, after Zaid asked whether the ball is big or the players small. Status words as above; "Choice" means our own number, not a finding. Code: `src/sim/config.ts`, `src/sim/ballphysics.ts`, `src/render/field.ts`; tests: `tests/render/sizes.test.ts`, `tests/ball-physics.test.ts`.

**Why the ball looked big.** It was drawn at 1.6 times its size (`BALL_VISUAL_SCALE`, now removed): 35 cm across instead of 22 cm, 19 percent of a 1.80 m player instead of 12. The players are the right size (top of the head 1.65 to 1.95 m, measured on the built bodies, hair adds up to 3 percent). It is now drawn at exactly `SIM.ball.radius` and kept readable with twelve dark patches (and it turns as it rolls), not with size.

| Thing | Ours (before, then now) | Research and Laws | Verdict |
| --- | --- | --- | --- |
| Ball radius, mass | 0.11 m, 0.43 kg (mass was only in the PRD) | 68 to 70 cm round (21.6 to 22.3 cm across), 410 to 450 g (Law 2) | Supported. Drawn size was wrong (1.6 times), fixed |
| Goal | posts' axes at plus and minus 3.66 m, bar axis at 2.44 m | Law 1: 7.32 m between the INSIDES of the posts, 2.44 m to the LOWER edge of the bar, posts no wider than 12 cm | Was 12 cm too narrow and 6 cm too low. Fixed: axes now 3.72 m out and 2.50 m up (sim and drawing) |
| Lines | all by the Laws, but no corner arcs; spots 50 cm across | Penalty area 16.5 x 40.32, goal area 5.5 x 18.32, circle and penalty arc 9.15, spot 11 m, corner arc 1 m, lines at most 12 cm; spot 22 cm across (from memory, not in this file) | Corner arcs added, spots made 22 cm. The rest was right |
| Air drag | k = 0.01 (decel = 0.01 v^2), off the ground only | Cd 0.5 below about 6 to 9 m/s, 0.2 to 0.23 above 9 to 12; k = 0.0265 at Cd 0.5, 0.0122 at 0.23 (10.2, 10.7) | Was right only for fast balls. Now quadratic with the drag crisis (10.7's choice: 0.5 below 8 m/s, 0.23 above 12, a line between), on the ground too. Choice for the crisis speeds (studies differ) |
| Rolling slowdown | constant 3.75 m/s^2 (stood in for the air drag as well) | 0.9 to 1.6 m/s^2 on artificial turf at 2.5 m/s; natural grass Not found | Wrong at low speed: a 5 m/s ball stopped in 3.3 m. Now 1.8 m/s^2 rolling resistance plus the air drag (since 2026-12-13 three fifths of it: a rolling ball has to be turned as well as slowed). **Choice:** just above the turf range, since natural grass at match length is slower than the turf the limits are for. Check: 2.5 m/s loses 0.8 m/s over 1 m (the turf test allows 0.4 to 0.75) |
| Bounce | height kept 0.6, speed ratio 0.775 | speed ratio 0.56 to 0.76 on grass; 0.82 to 0.88 on a hard surface (10.2) | At the top edge of the range, not clearly wrong. Kept (PRD says about 60 percent; a test pins it). Dry grass would be lower |
| Post and net rebound | post 0.6, net 0.2 | hard surface 0.82 to 0.88 on an anvil; a hollow post and a net: Not found | Kept, plausible |
| Spin and curl | a spin vector on the ball (2026-12-13): lift coefficient 0 at spin parameter 0.05, 0.32 at 0.43, 0.34 at 0.5, levelling off at 0.385 | 0.32 at 0.43, about 0.35 at 0.5, 0 at 0.05 (10.2) | Supported (`tests/ball-spin.test.ts`). Was missing: a curled shot was a sideways push that faded |
| Spin of our kicks | plain shot 20 rad/s of backspin up to 22 m/s, 10 from 27 m/s; lofted ball 20; full curl 64; dip 50 topspin, chip 45 backspin; ground pass 0.8 of rolling | 19.5 at 22 m/s, 12 at 26 m/s, curls 25 to 64 (10.2) | Shot, loft and curl supported. Dip, chip and pass: **Choice** |
| Skid, grip, landing | friction 0.5, then rolling; three fifths of the ground speed left after a steep bounce without spin (was 92% whatever the spin) | Football on grass: Not found; tennis 0.25 to 0.61 | **Choice** inside the tennis range |
| Off a body | legs 0.4, trunk 0.3, head 0.5 of the closing speed | 0.7 for a braced header at 4 m/s; rest Not found | **Choice** |
| Pass speeds 12 to 22 m/s | as in the PRD | pilot study averages 11 to 12.4 m/s along the pass, about 13.5 at the foot (10.3) | Supported; the floor could be lower for short passes. Not changed (Zaid's feel) |
| Shot speeds 20 to 33 m/s, lofted 16 to 26 | as in the PRD | fastest goals 28 to 31 m/s, instep kicks 28 to 30, tournament 32 to 35 | Supported. Not changed |

What changed on the pitch: a 12 to 18 m/s pass rolls about as far as before (a 15 m/s pass stops in 33.5 m, was 30), a fast one a little less (22 m/s: 55 m, was 64), a slow one much further and longer (2.5 m/s: 1.7 m, was 0.8; 5 m/s: 5.9 m, was 3.3), as in life. Since the spin round of 2026-12-13 a pass skids first and then loses less to the air: 15 m/s stops in 37 m, 22 m/s in 65 m; a ball already rolling at 5 m/s in 6.3 m.

The computer's pass maths, the human's pass assist, the keeper's look ahead and the heavy touch all read one file (`src/sim/ballphysics.ts`) instead of the old closed form `v^2 = v0^2 - 2 a d`, so passes still arrive. `tests/ball-physics.test.ts` checks the tables against the running world.

### 10.9 The ball in the air: headers, chest control, crosses (Track P, 2026-12-13)

Looked up on 2026-12-13 for the headers, the chest and thigh control, the volleys and the crosses (src/sim/air.ts, src/sim/ai/air.ts). Status words as in section 9.

| Question | Finding | Status |
| --- | --- | --- |
| How high does a footballer jump? | Countermovement jump, hands on the hips, best of several, pre-season: 39.95 cm (spread 4.74) for 35 senior men of two professional teams (Portuguese 2nd and 4th divisions), 36.49 cm for 41 under-19s. By position (seniors): defenders 41.65, midfielders 39.34, forwards 37.88, keepers 35.85 (only 2 keepers: unreliable). The authors call the position comparison exploratory. | Checked ([PMC12944904, Table 6](https://pmc.ncbi.nlm.nih.gov/articles/PMC12944904)) |
| Do they jump higher to head a ball? | A study of 12 Spanish semi-professional and professional players found higher jumps in a heading test (an overhead ball) than in a run-up vertical jump, with more horizontal speed at take-off. No centimetres were read. | From search summary ([MMU e-space 627499](https://e-space.mmu.ac.uk/627499)) |
| How fast does the ball leave a header? | Balls delivered at 13.1 m/s and headed for power left faster than they came. Balls served by hand at 4.29 m/s were headed back at 5.48 m/s. A review cites about 18 m/s for the ball in most headers; a corner-kick simulation used 17 m/s. Already in 10.2: 0.7 of the closing speed comes back off a braced head at 3.6 to 4.1 m/s. | From search summary (the studies listed on [PMC3955941](https://pmc.ncbi.nlm.nih.gov/articles/PMC3955941), [PMC3899908](https://pmc.ncbi.nlm.nih.gov/articles/PMC3899908), [PMC5969009](https://pmc.ncbi.nlm.nih.gov/articles/PMC5969009); which number is in which was not opened). Open them before quoting |
| How many crosses in a match? | Premier League: 42 a match in 2003/04, falling year on year to about 23.5 to 23.8 a match in recent seasons (8,937 in 380 matches in one of them). The Analyst counts 33.7 a game for 2024/25, likely a wider definition of a cross. | From search summary ([Premier League: season trends](https://www.premierleague.com/en/news/1657048), [The Analyst](https://theanalyst.com/articles/premier-league-fewer-headed-goals-2024-25)) |
| What share of goals are headers? | Premier League, every season since 2003/04: 16 to 20 % of all goals (peak 19.3 % in 2010/11); 15.6 % in 2024/25; 21.3 % early in 2025/26, from better conversion, not more crosses. Other Premier League pages quote lows of 13.3 to 13.6 %. | From search summary ([Premier League: season trends](https://www.premierleague.com/en/news/1657048), [biggest trends of 2025/26](https://www.premierleague.com/en/news/4461793/what-are-the-biggest-trends-from-202526-so-far)) |
| How many crosses find a teammate? | Not looked up with a source this time. | Not found |
| Aerial duels per match, and who wins them | Not looked up. | Not found |
| How fast can a ball come at a chest and still be cushioned; how far does a chest or thigh control drop it? | No measurement found. | Not found |

**Our numbers against these** (`SIM.air`, `AI.air`):

| Ours | Value | Research | Basis |
| --- | --- | --- | --- |
| Jump (feet off the ground at the top) | 0.30 / 0.45 / 0.58 m at heading 1 / 75 / 99 | 36 to 42 cm countermovement, hands on hips; more with a run and an arm swing | 0.45 at 75 is a little above the hands-on-hips test, on purpose (arms and a step). **Choice** inside the evidence |
| Header speed | at goal 12 to 20 m/s (with 0.3 of the ball's own speed into him on top), pass 6 to 12, clearance 13 to 19 at 38 degrees | 13 to 18 m/s for headers in play (search summary) | Supported in size |
| Cushion | the ball's speed into him at most 17 m/s, seen 0.15 s ahead; leaves at about 0.7 m/s along the stick | Not found | **Choice** |
| Crosses (corners included) and headed goals | in the balance table (docs/plans/balance-m4.md) | 23 to 34 crosses and 16 to 20 % headed goals in 90 real minutes | Compared on the per-match basis, as goals and shots are (10.4): the game's 10 minutes hold about a whole match's goals and shots |

## 11. The laws and set pieces in numbers (Milestone 4)

Looked up on 2026-12-12.

This section collects the rules the match referee in the game must follow, and how often each rule's event happens in real top-flight football. The rules come from the IFAB Laws of the Game, which is the source of truth. Real leagues appear only as the source of a number. None of it is a suggestion for the game until 11.10.

**Which edition.** The IFAB page `theifab.com/laws/latest/` showed the **2026/27** edition on 2026-12-12 (its "Law changes 26/27" page lists the changes; a search summary says it took effect on 1 July 2026). Every rule below is read from that edition. The 2025/26 edition is still on the site, but the latest page has replaced it. Items that are new in 2026/27 are marked **(new in 2026/27)**. The links use `/laws/latest/`, so they will show a newer edition when one comes.

**How the pages were read.** The IFAB pages are very long. They were read through the fetch tool, which returns a summary plus short quotes. Words in quotation marks are the page's own. Other points are the tool's summary of the page. Where a part of a page was not read (Law 12 is 302,000 characters and only the first 200,000 were read), the row says so. The two years in the brief ("2022" for the dropped ball and "2016" for the double punishment) were on no page that was read, so they are left out. The dropped-ball rule on the current page is different from the brief (see 11.1).

Status words are the same as in section 10. **Checked** means read in the source itself. **From search summary** means only a search result said it. **Calculated** means worked out here from numbers marked Checked, with the sum shown. **Not found** means looked for, no usable answer.

### 11.1 Restarts (Laws 8, 15, 16, 17)

| Question | Finding | Status |
| --- | --- | --- |
| Throw-in: who and when | Awarded to the opponents of the last player to touch the ball, when the whole ball has crossed the touchline, on the ground or in the air. | Checked ([FA copy of Law 15, 2025/26](https://www.thefa.com/football-rules-governance/lawsandrules/laws/football-11-11/law-15---the-throw-in), same opening words as the IFAB page) |
| Throw-in: where and how | From the point where the ball left the field. The thrower faces the field, has part of each foot on or beyond the touchline, and throws with both hands from behind and over the head. | Checked ([IFAB Law 15](https://www.theifab.com/laws/latest/the-throw-in/)) |
| Throw-in: opponents and ball in play | "All opponents must stand at least 2 m (2 yds) from the point on the touchline where the throw-in is to be taken." The ball is in play once it enters the field. If it touches the ground before entering, the same team retakes it from the same spot. | Checked (IFAB Law 15) |
| Throw-in: goals and offences | A goal cannot be scored directly. Into the opponents' goal: goal kick. Into the thrower's own goal: corner kick. The thrower may not touch the ball again until another player has. A second touch is an indirect free kick, handball a direct free kick (penalty kick in the thrower's own area). A throw taken wrongly goes to the opponents. Distracting the thrower (including moving inside 2 m) is a caution. | Checked (IFAB Law 15) |
| Throw-in: delay **(new in 2026/27)** | If a player delays a throw-in, the referee starts a five-second visual countdown. If it runs out, the throw-in goes to the opponents. The player is cautioned only for excessive delay after that. | Checked (IFAB Law 15; [Law changes 26/27](https://www.theifab.com/law-changes/latest/)) |
| Goal kick: when awarded | When the whole ball crosses the goal line, on the ground or in the air, after an attacker touched it last and no goal is scored. | Checked ([IFAB Law 16](https://www.theifab.com/laws/latest/the-goal-kick/)) |
| Goal kick: how | "The ball must be stationary and is kicked from any point within the goal area by a player of the defending team." "The ball is in play when it is kicked and clearly moves." "Opponents must be outside the penalty area until the ball is in play." The ball does not need to leave the penalty area. | Checked (IFAB Law 16) |
| Goal kick: goals and offences | A goal may be scored directly, but only against the opposing team. Into the kicker's own goal: corner kick to the opponents. A second touch by the kicker is an indirect free kick. Opponents who had no time to leave the area may stay and play goes on. If an opponent in the area touches or challenges for the ball before it is in play, the kick is retaken. | Checked (IFAB Law 16) |
| Goal kick: delay **(new in 2026/27)** | Same five-second countdown. If it runs out, a corner kick goes to the opponents. | Checked (IFAB Law 16; Law changes 26/27) |
| Corner kick | The ball is placed in the corner area nearest to where it crossed. It is kicked by an attacker. "The ball is in play when it is kicked and clearly moves; it does not need to leave the corner area." The flagpost must not be moved. "Opponents must remain at least 9.15 m (10 yds) from the corner arc until the ball is in play." A goal may be scored directly against the opponents. Into the kicker's own goal: corner to the opponents. Second touch by the kicker: indirect free kick. Any other offence: retake. | Checked ([IFAB Law 17](https://www.theifab.com/laws/latest/the-corner-kick/)). When it is awarded (the ball crosses the goal line after a defender touched it last) was not in the part read; it is the standard wording |
| Corner for the keeper holding the ball | A corner kick is given when the referee penalises a goalkeeper for controlling the ball with the hands or arms for more than eight seconds. The page presents this as a change in the latest edition. | Checked (Law changes 26/27) |
| Kick-off: who | A coin toss decides who kicks off and who picks the goal. The team that chose the first-half goal takes the kick-off to start the second half, and teams swap ends. After a goal, the team that conceded kicks off. | Checked ([IFAB Law 8](https://www.theifab.com/laws/latest/the-start-and-restart-of-play/)) |
| Kick-off: where and how | The ball is stationary on the centre mark. "All players, except the player taking the kick-off, must be in their own half." Opponents must be at least 9.15 m from the ball until it is in play. In play when kicked and "clearly moves". A goal may be scored directly against the opponents. Into the kicker's own goal: corner to the opponents. Second touch by the kicker: indirect free kick. | Checked (IFAB Law 8) |
| Dropped ball: who gets it | Ball inside the penalty area when play stopped: dropped for the defending goalkeeper in that area. Ball outside the penalty area: dropped for one player of "the team that has or would have retained or gained possession", including from a restart that would have happened, "if this can be determined by the referee; otherwise, it is dropped for one player of the team that last touched it." **(the possession wording is new in 2026/27)** The brief's rule (team that last touched it) is now only the fall-back. | Checked (IFAB Law 8; Law changes 26/27) |
| Dropped ball: where and how | Dropped where play stopped, unless it hit a match official or outside agent, then where that happened. "All other players (of both teams) must remain at least 4 m (4.5 yds) from the ball until it is in play." In play when it touches the ground. Dropped again if it touches a player first or leaves the field without touching a player. A goal cannot be scored directly: if it enters a goal without touching at least two players, the restart is a goal kick (opponents' goal) or a corner kick (own goal). | Checked (IFAB Law 8). The two-player rule is the summary's reading |

Sources: [IFAB Law 8, the start and restart of play](https://www.theifab.com/laws/latest/the-start-and-restart-of-play/), [IFAB Law 15, the throw-in](https://www.theifab.com/laws/latest/the-throw-in/), [IFAB Law 16, the goal kick](https://www.theifab.com/laws/latest/the-goal-kick/), [IFAB Law 17, the corner kick](https://www.theifab.com/laws/latest/the-corner-kick/), [IFAB: law changes 26/27](https://www.theifab.com/law-changes/latest/), [The FA: Law 15](https://www.thefa.com/football-rules-governance/lawsandrules/laws/football-11-11/law-15---the-throw-in).

### 11.2 Free kicks (Law 13)

| Question | Finding | Status |
| --- | --- | --- |
| Direct and indirect: what is the difference | Both go to the opponents of the player who committed the offence. A goal can be scored directly from a direct free kick, not from an indirect one. Direct into the opponents' goal: goal. Indirect into the opponents' goal: goal kick. Direct or indirect into the kicker's own goal: corner kick to the opponents. | Checked ([IFAB Law 13](https://www.theifab.com/laws/latest/free-kicks/)) |
| Indirect signal | The referee raises one arm above the head and keeps it up until the ball touches another player, goes out of play, or a direct goal is clearly impossible. If the signal is not given and the ball goes straight in, the kick is retaken. | Checked (IFAB Law 13) |
| Which offences give a direct free kick | Careless, reckless or excessive-force challenges, and contact offences: charging, tripping, pushing, holding, impeding with contact, handball, spitting, throwing an object. Inside the offender's own penalty area these become a penalty kick. | Checked ([IFAB Law 12](https://www.theifab.com/laws/latest/fouls-and-misconduct/)) |
| Which offences give an indirect free kick | Dangerous play, impeding without contact, dissent and verbal offences, stopping the goalkeeper from releasing the ball, a deliberate trick to pass to the goalkeeper, and goalkeeper offences inside the penalty area (for example touching the ball again after releasing it). Offside also gives an indirect free kick (11.4). | Checked (IFAB Law 12; Law 11) |
| Where it is taken | Normally where the offence happened. Exceptions: an indirect free kick for an attacker's offence inside the opponents' goal area is taken from the nearest point on the goal-area line. A free kick for the defending team inside its own goal area can be taken from anywhere in that area. Offences off the field restart from the nearest boundary line. | Checked (IFAB Law 13) |
| Ball in play | The ball must be stationary. It is in play once it is kicked and "clearly moves". The kicker cannot touch it again until another player has. A second touch is an indirect free kick. | Checked (IFAB Law 13) |
| Distance | Opponents must stay "at least 9.15 m (10 yds) from the ball" until it is in play. The one exception is standing on their own goal line between the posts. For a free kick inside the opponents' penalty area, they must also stay outside that area. | Checked (IFAB Law 13) |
| The wall | When three or more defenders form a wall, attackers must stay "at least 1 m (1 yd) from the 'wall'" until the ball is in play. An attacker closer than that when the kick is taken gives an indirect free kick. | Checked (IFAB Law 13) |
| Quick free kicks | If a quick kick is intercepted by an opponent who is inside 9.15 m, play continues. An opponent who deliberately delays a quick restart is cautioned. | Checked (IFAB Law 13) |
| A free kick taken by the defending team inside its own penalty area | Opponents who had no time to leave may stay and play goes on. If an opponent in the area touches or challenges for the ball before it is in play, the kick is retaken. | Checked (IFAB Law 13) |

Sources: [IFAB Law 13, free kicks](https://www.theifab.com/laws/latest/free-kicks/), [IFAB Law 12, fouls and misconduct](https://www.theifab.com/laws/latest/fouls-and-misconduct/).

### 11.3 The penalty kick (Law 14)

| Question | Finding | Status |
| --- | --- | --- |
| The ball | Stationary, with "part of the ball touching or overhanging the centre of the penalty mark". Goalposts, crossbar and net must not be moving. The distance from the goal line (11 m) is in Law 1 and was not re-read here. | Checked ([IFAB Law 14](https://www.theifab.com/laws/latest/the-penalty-kick/)) |
| The goalkeeper | Stays on the goal line, facing the kicker, between the posts, until the ball is kicked. When it is kicked, the keeper needs "at least part of one foot touching, in line with, or behind, the goal line". The keeper must not unfairly distract the kicker, for example by delaying the kick or touching the posts, crossbar or net. | Checked (IFAB Law 14) |
| All other players | At least 9.15 m (10 yds) from the penalty mark, "behind the penalty mark", inside the field of play and outside the penalty area. The text read does not mention the penalty arc; the arc only marks the 9.15 m. | Checked (IFAB Law 14) |
| The kick | The kicker is clearly identified and kicks the ball forward (a backheel is allowed if the ball goes forward). The referee signals. In play when kicked and "clearly moves". The kicker cannot play the ball again until another player has touched it. The kick is completed when the ball stops, goes out of play, or the referee stops play for an offence. | Checked (IFAB Law 14) |
| Encroachment by a kicker's team-mate | Penalised only if it clearly affected the goalkeeper, or the encroacher plays or challenges for the ball and then scores, tries to score, or creates a chance. | Checked (IFAB Law 14, summary table, which the page shows as an image and the tool re-wrote from the text) |
| Encroachment by a goalkeeper's team-mate | Penalised only if it clearly affected the kicker, or the encroacher plays or challenges for the ball and stops a scoring attempt or chance. Goal: it stands. No goal: retake. | Checked (IFAB Law 14, same note) |
| Goalkeeper breaks the rules | Goal: the goal stands. Saved or missed: retake only if the offence clearly affected the kicker. The goalkeeper is warned for a first offence, then cautioned. | Checked (IFAB Law 14, same note) |
| Kicker or team-mate breaks the rules | Goal: retake. No goal: indirect free kick. Illegal feinting, a backward kick or an unidentified kicker: indirect free kick whatever the result, and the feinting kicker is cautioned. | Checked (IFAB Law 14, same note) |
| Both sides offend | Retake, unless a more serious offence such as illegal feinting occurs. | Checked (IFAB Law 14, same note) |

Not read: the last 6,500 characters of the Law 14 page.

Sources: [IFAB Law 14, the penalty kick](https://www.theifab.com/laws/latest/the-penalty-kick/).

### 11.4 Offside (Law 11)

| Question | Finding | Status |
| --- | --- | --- |
| Offside position | "It is not an offence to be in an offside position." A player is in an offside position if any part of the head, body or feet is in the opponents' half (not counting the halfway line) and is nearer the opponents' goal line than both the ball and the second-last opponent. Hands and arms are disregarded, goalkeepers' too. A player level with the second-last opponent, or with the last two opponents, is not in an offside position. | Checked ([IFAB Law 11](https://www.theifab.com/laws/latest/offside/)) |
| When it is judged | At "the moment the ball is played or touched" by a team-mate. | Checked (IFAB Law 11) |
| When it becomes an offence | Only when the player becomes "involved in active play" by: interfering with play; interfering with an opponent (for example blocking the line of vision, challenging for the ball, or an obvious action that affects the opponent's ability to play the ball); or gaining an advantage from a ball that rebounded or was deflected off a post, crossbar, match official or opponent, or was deliberately saved by an opponent. | Checked (IFAB Law 11) |
| Ball played deliberately by an opponent | An offside player who receives the ball from an opponent who "deliberately played" it is not considered to have gained an advantage, unless it was a deliberate save. Deliberate play means the player controls the ball with a realistic possibility of passing it, gaining possession or clearing it. A poor or inaccurate attempt still counts. | Checked (IFAB Law 11) |
| No offence from | A goal kick, a throw-in or a corner kick. | Checked (IFAB Law 11) |
| Own half | A player cannot be in an offside position in their own half (the halfway line is not counted as the opponents' half). | Checked (IFAB Law 11, from the position definition) |
| Restart | An indirect free kick "where the offence occurred", including when that is in the offender's own half. | Checked (IFAB Law 11) |

Not read: the last 9,700 characters of the Law 11 page.

Sources: [IFAB Law 11, offside](https://www.theifab.com/laws/latest/offside/).

### 11.5 Fouls and misconduct (Law 12) and sending off (Law 3)

| Question | Finding | Status |
| --- | --- | --- |
| Three grades of challenge | Careless: "a lack of attention or consideration", no card needed. Reckless: "disregard to the danger to, or consequences for, an opponent", a caution. Excessive force: it "exceeds the necessary use of force", a sending-off. All three give a direct free kick or a penalty kick. | Checked ([IFAB Law 12](https://www.theifab.com/laws/latest/fouls-and-misconduct/)) |
| Yellow card (caution) | Reckless direct-free-kick offences. Stopping or interfering with a promising attack (unsporting behaviour). Dissent, persistent offences, other unsporting behaviour, delaying the restart. A non-deliberate handball that stops a goal when a penalty is awarded, is a caution. Two separate cautionable offences "should result in two cautions". | Checked (IFAB Law 12). "Promising attack" is not defined in the part read |
| Red card (sending-off) | Serious foul play: "A tackle or challenge that endangers the safety of an opponent or uses excessive force or brutality must be sanctioned as serious foul play." Violent conduct. Denying a goal or an obvious goal-scoring opportunity (DOGSO) by a deliberate handball (except a goalkeeper in the own penalty area) or by a non-deliberate handball outside the own penalty area. DOGSO outside the penalty area. DOGSO inside the penalty area when the offence is not an attempt to play the ball. Biting or spitting. Offensive, insulting or abusive language. A second caution in the same match. | Checked (IFAB Law 12) |
| DOGSO: what the referee weighs | "distance between the offence and the goal", "general direction of the play", "likelihood of keeping or gaining control of the ball", "location and number of defenders and attackers". "For DOGSO offences it is the tactical impact that is the determining factor not the (physical) seriousness of the offence." | Checked (IFAB Law 12) |
| DOGSO inside the penalty area, the "double punishment" reduction | A penalty kick is given and the player is cautioned (yellow) when the offence was an attempt to play the ball or a challenge for the ball. The exceptions stay a red card: "deliberate handball, holding, pulling, pushing, no possibility to play the ball". DOGSO outside the penalty area is always a red card. | Checked (IFAB Law 12, from its questions-and-answers part). The year this began: Not found |
| Stopping a promising attack | Outside the penalty area: a caution (for example pulling a shirt). Inside the penalty area, no caution for it when the offence was a challenge for the ball punished with a penalty. If advantage is played and the attack goes on, no caution for it. | Checked (IFAB Law 12) |
| Two yellows | A second caution in the same match is a red card. | Checked (IFAB Law 12) |
| Is a sent-off player replaced? | No. "A player sent off after kick-off cannot be replaced." A player sent off after being named but before kick-off may be replaced (that replacement cannot be replaced). The sent-off player must leave "the vicinity of the field of play and the technical area". A match may not start or continue if a team has fewer than seven players. | Checked ([IFAB Law 3](https://www.theifab.com/laws/latest/the-players/)) |
| Where the restart happens | A free kick or penalty kick is taken where the offence happened. "A penalty kick is awarded if this is within the offender's penalty area." | Checked (IFAB Law 12) |
| Two offences at once | The more serious one is punished. | Checked (IFAB Law 12) |

Not read: the last 102,000 characters of the Law 12 page (it is 302,000 long). The full list of cautions, the exact wording of 12.3 and the general restart after a sending-off were not seen.

Sources: [IFAB Law 12, fouls and misconduct](https://www.theifab.com/laws/latest/fouls-and-misconduct/), [IFAB Law 3, the players](https://www.theifab.com/laws/latest/the-players/).

### 11.6 Advantage (Law 5)

| Question | Finding | Status |
| --- | --- | --- |
| How it is played | The referee "allows play to continue when an offence occurs, or a restart is incorrectly taken and the ball is in play" if the non-offending team benefits. It can apply to a wrong throw-in, to offside and to a free kick taken while the ball is moving. | Checked ([IFAB Law 5](https://www.theifab.com/laws/latest/the-referee/)) |
| How long | The referee can come back to the original offence if the expected advantage "does not ensue at that time or within a few seconds". The Laws give no number of seconds. | Checked (IFAB Law 5). Number: Not found |
| If it does not work | The referee returns to the original offence and gives the normal restart (for example a direct free kick from where the foul happened). | Checked (IFAB Law 5) |
| Cards | Advantage does not cancel a card. A reckless challenge is cautioned "when play next stops". DOGSO with advantage and the goal scored: no card. DOGSO with advantage, no goal: a caution. | Checked (IFAB Law 5, from its examples) |

Sources: [IFAB Law 5, the referee](https://www.theifab.com/laws/latest/the-referee/).

### 11.7 Added (stoppage) time (Law 7)

| Question | Finding | Status |
| --- | --- | --- |
| What counts | The referee adds time at the end of each half for time lost to: substitutions, assessing or removing injured players, wasting time, disciplinary sanctions, permitted medical stoppages (drinks, cooling breaks), VAR checks and reviews, goal celebrations, and other causes such as significant delays to a restart. | Checked ([IFAB Law 7](https://www.theifab.com/laws/latest/the-duration-of-the-match/)) |
| Who decides | The fourth official shows the minimum added time. The referee can increase it, not reduce it. A half is extended until a penalty kick is completed. | Checked (IFAB Law 7) |
| Length of a match | Two halves of 45 minutes. Half-time is up to 15 minutes. | Checked (IFAB Law 7) |
| Added time in the second half | Averaged 4:49 (2021/22), 5:32 (2022/23), 7:29 (2023/24), 6:32 (2024/25) and 6:48 (2025/26, first 110 matches). The article calls 6:48 "the second-highest number on record". | Checked ([Premier League: trends from 2025/26 so far](https://www.premierleague.com/en/news/4461793/what-are-the-biggest-trends-from-202526-so-far)) |
| Added time in the first half | No published average found. Worked out from section 10.4: the whole match averaged 101:36 (2023/24), 99:44 (2024/25) and 100:35 (2025/26), so total added time is 11:36, 9:44 and 10:35. Minus the second half: 11:36 - 7:29 = 4:07, 9:44 - 6:32 = 3:12 and 10:35 - 6:48 = 3:47. The samples differ a little (the second-half figure for 2025/26 uses 110 matches), and any other time added after a half-time interval is not in these. | Calculated (from Checked numbers) |
| Share of the half | First half: 3:12 to 4:07 on 45 minutes is 7% to 9%. Second half: 6:32 to 7:29 is 15% to 17%. | Calculated |
| Announced and played time | Not found. No dataset of minimum added time shown by the fourth official against time played was found. | Not found |

Sources: [IFAB Law 7, the duration of the match](https://www.theifab.com/laws/latest/the-duration-of-the-match/), [Premier League: biggest trends from 2025/26 so far](https://www.premierleague.com/en/news/4461793/what-are-the-biggest-trends-from-202526-so-far), [The Analyst: ball in play, 2025/26](https://theanalyst.com/articles/premier-league-ball-in-play-are-we-seeing-less-football-2025-26).

### 11.8 Substitutions (Law 3)

| Question | Finding | Status |
| --- | --- | --- |
| How many | Up to five substitutes, a number set by the competition. In top-division matches each team has three substitution opportunities, plus half-time. Several players can be changed in one opportunity. | Checked ([IFAB Law 3](https://www.theifab.com/laws/latest/the-players/)). "Several players in one opportunity": Calculated from the page's use of "opportunities" |
| Bench size | Competition rules set the number of named substitutes "from three to a maximum of fifteen". | Checked (IFAB Law 3, as read through the summary) |
| How a substitute enters | The referee must be told first. The substitute enters only "during a stoppage in play", "at the halfway line", "after the player being replaced has left", and after a signal from the referee. | Checked (IFAB Law 3) |
| Leaving the field **(new in 2026/27)** | The replaced player must leave within ten seconds of the signal. If not, the substitute cannot enter until the first stoppage after one minute of running clock. | Checked (IFAB Law 3; Law changes 26/27) |
| Injured players **(new in 2026/27)** | A player treated or assessed on the field, or who causes a stoppage by injury, must leave and stay off for one minute after play restarts, then may come back from the touchline while the ball is in play. Exceptions: the goalkeeper, and a player hurt by an offence that is punished with a caution or a sending-off. | Checked (Law changes 26/27) |
| Swapping with the goalkeeper | Any player may swap with the goalkeeper if the referee is told first and it is during a stoppage. | Checked (IFAB Law 3) |
| Sent-off player | Not replaced after kick-off (see 11.5). A named substitute who is sent off cannot be replaced either. | Checked (IFAB Law 3) |

Sources: [IFAB Law 3, the players](https://www.theifab.com/laws/latest/the-players/), [IFAB: law changes 26/27](https://www.theifab.com/law-changes/latest/).

### 11.9 Match statistics for professional men's league football

The first rows come from the same 5,255-match file as section 10.4 (England, Spain, Germany, Italy, France, 2023-24 to 2025-26). That file has fouls, corners and cards but **no offside, throw-in or goal-kick column**. The header of the 2025-26 England file was checked: it has shots, shots on target, fouls, corners, yellow and red cards, and nothing else about restarts. The other rows come from articles about the Premier League, a single league.

| Measure (both teams, per match) | Real number | How it was found | Status |
| --- | --- | --- | --- |
| Fouls | 23.6 (20.9 to 25.9) | Section 10.4 | Calculated from [football-data.co.uk](https://www.football-data.co.uk/data.php) |
| Yellow cards | 4.06 (3.7 to 4.8) | Section 10.4 | Calculated |
| Yellow cards per foul | 4.06 / 23.6 = 17% | Section 10.4 numbers | Calculated |
| Red cards | 0.19 (0.10 to 0.27) | Section 10.4 | Calculated |
| Red cards per foul | 0.19 / 23.6 = 0.8% | Section 10.4 numbers | Calculated |
| Corners | 9.7 (8.8 to 10.8) | Section 10.4 | Calculated |
| Throw-ins | About 35.8 | An October 2026 article about the Premier League says 13,615 throw-ins were taken "last season" (2025/26). 13,615 / 380 matches = 35.8 for both teams. | Checked for 13,615 ([Opta Analyst, Premier League: 2026/27 so far](https://www.premierleague.com/ar/news/4729254/more-comebacks-and-quicker-restarts-five-trends-from-202627-so-far)). Per match: Calculated (assumes a full 380-match season) |
| Goal kicks | About 15.5 | Same article: 5,901 goal kicks "last season". 5,901 / 380 = 15.5. | Checked for 5,901 (same). Per match: Calculated |
| Offsides | About 4 per match (England 3.8 to 4.7, Spain 4.5 to 5.9, Germany 4.0 to 6.3, France 3.1 to 5.6, Italy 3.7 to 6.2, by season, 2009/10 to 2018/19, 18,259 matches). England in 2018/19: 4.1. This is old. No recent league-wide number was found. A recent club-level search shows single clubs at 1.7 to 2.3 a game, which is per team, not per match. | Checked ([Frontiers in Psychology 2021, Table 2](https://www.frontiersin.org/journals/psychology/articles/10.3389/fpsyg.2021.719270/full)). Recent: Not found |
| Free kicks awarded | About 28 | Fouls plus offsides: 23.6 + 4.0 = 27.6. Some fouls end in a penalty, a goal-line or advantage restart, so this is a ceiling. | Calculated |
| Penalties awarded | 0.26 per match in 2023/24 (106 in the season, the second-highest ever). 0.23 per match in 2024/25 mid-season (46 awarded by mid-season), the lowest since VAR began. 0.22 per 90 minutes in the 2024/25 season review. | 0.26 and 106: Checked ([The Analyst, 2024-05](https://theanalyst.com/2024/05/premier-league-penalties-like-free-goal)). 0.23 and 0.22: From search summary ([Premier League, 2024/25 in numbers](https://www.premierleague.com/news/4316617)) |
| Penalties per foul | 0.26 / 23.6 = 1.1% of fouls (about one in 90) | Calculated | Calculated |
| Penalty conversion | 89.6% in 2023/24 (the record), 74.8% in 2022/23, 83.9% in 2013/14, 81.9% over 2020/21 to 2023/24. 8 of 106 saved in 2023/24 (7.5%). Section 10.5 gives 16.8% saved of on-target penalties from a separate paper. | Checked (The Analyst, 2024-05). 2024/25 and 2025/26 full-season: Not found |
| Direct free kicks shot | 264 attempts in 2023/24 up to May (264 / 380 = 0.69 per match, but not the full season). 301 attempts in 2022/23 (301 / 380 = 0.79). 337 in 2021/22 (0.89). Five leagues, 2008-09 vs a recent year: 183 goals in 2008-09 and 63 in the latest season. | 264: Checked ([Premier League: free kicks, 2024-05](https://www.premierleague.com/en/news/4001463)). 301, 337: From search summary. Per match: Calculated. Five leagues: Checked ([The Analyst: free-kick specialists](https://theanalyst.com/articles/free-kick-specialists-celebrating-an-endangered-species)) |
| Direct free kick conversion | 2023/24: 9 goals from 264 attempts = 3.4% (the season ended with 11 goals). 2022/23: 17 goals from 301 = 5.65%. 2021/22: 19 goals from 337 = 5.64%. 2018/19: 6.49%. 2019/20: 6.84%. 2020/21: 3.62%. La Liga: 2.8% in 2021-22 and 2.4% in 2023-24. An average expected-goal value of 0.06 per direct free kick is quoted, which is 6%. | 9 of 264: Checked (Premier League article); 11 for the season: From search summary. The others: From search summary. La Liga: Checked (The Analyst article) |
| Ball in play | About 55 to 58 minutes of 100 (section 10.4) | Section 10.4 | Checked (The Analyst) |
| Added time per match | 11:36 (2023/24), 9:44 (2024/25), 10:35 (2025/26). Second half alone 6:32 to 7:29. First half by subtraction 3:12 to 4:07 (see 11.7). | See 11.7 | Calculated |

Sources: [football-data.co.uk, the results files](https://www.football-data.co.uk/data.php), [Opta Analyst via Premier League: five trends from 2026/27 so far](https://www.premierleague.com/ar/news/4729254/more-comebacks-and-quicker-restarts-five-trends-from-202627-so-far), [Frontiers in Psychology 2021: offside offences per match, five leagues](https://www.frontiersin.org/journals/psychology/articles/10.3389/fpsyg.2021.719270/full), [The Analyst: Premier League penalties](https://theanalyst.com/2024/05/premier-league-penalties-like-free-goal), [Premier League: the 2024/25 season in numbers](https://www.premierleague.com/news/4316617), [Premier League: free kicks article](https://www.premierleague.com/en/news/4001463), [The Analyst: free-kick specialists](https://theanalyst.com/articles/free-kick-specialists-celebrating-an-endangered-species).

### 11.10 What this means for the build

**How per-match counts scale to a 10-minute game.** A real match has about 57 minutes of live play (section 10.4). The game's default match is 10 minutes. Multiplying a real per-match count by 10 / 57 = 0.175 gives the number for 10 live minutes. That is the **time-scaled** column. The other basis, as section 10.4 explained, is the PRD's goal and shot targets (2 to 4 goals, 14 to 22 shots), which are about 3 to 8 times more intense per minute of live play than real football. Anything that is caused by a shot (corners, goal kicks after a missed shot, penalties after a chance) will follow the shots. Anything caused by the clock (fouls, throw-ins, cards) follows time. So the game will land between the two columns. This needs Zaid's call (the same call as in 10.7).

| Event | Real, per match | Time-scaled, 10 live minutes (x 0.175) | Where it lands |
| --- | --- | --- | --- |
| Fouls | 23.6 | 4.1 | Time. Matches the PRD's 2 to 6 |
| Yellow cards | 4.06 | 0.71 | Time. Section 10.7 says "0.3"; 0.71 is the right sum. 10.7 was left unchanged |
| Red cards | 0.19 | 0.03 | Time, but too rare to see. See below |
| Offsides | about 4.0 | 0.70 | Between. They depend on how often passes go behind the line |
| Free kicks (fouls + offsides) | 27.6 | 4.8 | Time |
| Throw-ins | 35.8 | 6.3 | Time |
| Goal kicks | 15.5 | 2.7 | Between. 0.61 per shot gives 8.6 to 13.4 for 14 to 22 shots, which is too many. Part of real goal kicks follow passes, not shots |
| Corners | 9.7 | 1.7 | Between. 0.38 per shot gives 5.4 to 8.4 for 14 to 22 shots |
| Penalties | 0.26 | 0.05 | Time. One penalty in 22 games |
| Direct free kicks shot | about 0.8 | 0.14 | Time |

**Proposed values for the game.** These are **our choices**, built from the tables above. They are not findings. Zaid decides and they are tuned on screen.

- **Rules to implement as the Laws state them (Milestone 4 core).** Throw-in: nearest point where the ball crossed the touchline, no goal directly, opponents 2 m back, thrower cannot touch it twice. Goal kick: ball placed anywhere in the goal area, in play when kicked and moves, opponents outside the penalty area, a goal directly is allowed. Corner: corner area, 9.15 m, goal directly allowed. Kick-off: own half for all but the kicker, 9.15 m, the team that conceded kicks off. Free kicks: 9.15 m, wall of 3 or more with attackers 1 m away, ball in play once it moves, indirect free kicks for the listed offences and offside. Penalty: keeper on the line with one foot on, in line with or behind it, others behind the spot, outside the area and 9.15 m away.
- **Offside.** Judge at the moment of the pass (ball touched by the team-mate). Offside position: any part of head, body or feet (not arms) in the opponents' half, nearer the goal line than both the ball and the second-last opponent. Level is onside. Offence only for a player who touches the ball or clearly blocks an opponent's play. No offence from a goal kick, throw-in or corner. Restart: indirect free kick at the offender's position. Ball played deliberately by an opponent resets it (keeps the Law's exception, simple version). Show the flag when the offside player becomes involved, not at the moment of the pass.
- **Fouls.** Three grades from the contact the physics already measures: careless is a free kick, reckless is a free kick and a yellow, excessive force or a challenge that endangers an opponent is a red. A foul in the defender's penalty area is a penalty kick. Yellow for: reckless, stopping a promising attack, time wasting, dissent. Red for: serious foul play, violent conduct, a second yellow, DOGSO. DOGSO inside the area: yellow if it was an attempt to play the ball, red if holding, pulling or no chance of playing the ball. A sent-off player is not replaced, so the team plays on with 10.
- **Card rates.** About 17% of fouls get a yellow (4.06 / 23.6) and about 0.8% a red. In a game with 4 fouls that is 0.7 yellows and 0.03 reds per match, so a red would show about once in 30 games. If Zaid wants reds to be seen, raise the red share, for example to 0.1 a match, and say it is a game choice, not real football.
- **Advantage.** Wait up to 3 seconds of real time (the Laws say "a few seconds" with no number; 3 is our choice). If the fouled team keeps the ball or has a clear chance, play on, and show a card at the next stop. If not, go back to the free kick where the foul happened. In the penalty area, play on only if the attack clearly continues, otherwise give the penalty.
- **Penalties.** Real is 0.26 a match. Our choice: about 0.1 per match, so one in 10 games (between 0.05 time-scaled and 0.26 real). Conversion about 80% to 85% for an average taker (4-season real 81.9%, 2023/24 record 89.6%, section 10.5 saved share 16.8% of on-target); the tilt-aimed penalty is tuned with Zaid.
- **Direct free kicks.** Real is 5% to 6% of shots going in (3.4% to 6.8% by season). Give any free kick within about 30 m of goal a chance to be a shot (our choice). A skilled tilt-curled kick can beat 5%. Set the AI to about 5%.
- **Dropped ball.** Keeper in own area. Elsewhere, the team that last touched it (the Law's fall-back, which stays simple). The possession wording needs a judgement the game cannot easily make, so it is not built. 4 m for the others.
- **Added time.** The Law's list is substitutions, injuries, cards, time wasting, goal celebrations and big delays. Real averages: about 3 to 4 minutes in the first half and 6.5 to 7.5 minutes in the second. With the 9x clock (about 6.7 real seconds for each displayed minute), show the first-half board at 2 to 4 minutes and the second-half board at 5 to 8 minutes, built from the actual time lost (celebrations, substitutions, injuries, cards), rounded up to a whole minute, never below 1. That is about 13 to 27 real seconds in the first half and 33 to 53 in the second. The referee may extend, never cut.
- **Substitutions.** Five substitutes per match in at most three opportunities, plus half-time, as in the Law. A bench of 7 (the Law allows 3 to 15, our choice). A substitute comes on at the halfway line after the replaced player has left, and the replaced player leaves within 10 seconds of the signal. A sent-off player is not replaced and a named substitute who is sent off cannot be replaced either.
- **Restart counts to expect in a 10-minute game.** Throw-ins 5 to 8. Goal kicks 3 to 6. Corners 2 to 5. Fouls 2 to 6 (4 expected). Offsides 0 to 3 (about 1). Free kicks 4 to 6 (including fouls and offsides). Yellow cards about 0.7. These are the numbers to compare with the match log in the check, not targets by themselves.
- **2026/27 rules.** The five-second throw-in and goal-kick countdown, the ten-second leave rule, the one-minute rule for injured players and the eight-second goalkeeper rule are new. Keep them as options in the rules data (our choice), default on, because they match the current Laws and the faster restart rhythm: throw-ins now average 15.3 s and goal kicks 27.7 s in the first five weeks of 2026/27 (Checked, Opta Analyst article above).

Not found, so tune by feel: how many real seconds "a few seconds" of advantage is, a recent league-wide offside average, the share of fouls that are in the penalty area, the first-half added time as a published figure, and full-season penalty conversion for 2024/25 and 2025/26.

Sources for 11.10: the sources of 11.1 to 11.9 above.

## 12. The phone link across networks, full screen, game controllers (Round 7, builder C, 2026-12-13)

### 12.1 Why pairing fails when the phone and the computer are on different networks

What Zaid saw: "if I select another network, a lot of times there is an error until I select the same network."

**What was checked (2026-12-13, from the Mac, home network):**

| Check | Result |
| --- | --- |
| The pairing service (`0.peerjs.com`) | Answers. The room code and the handshake (offer, answer, candidates) travel through it. This part works from anywhere. |
| PeerJS 1.5.5's default ICE servers (read in `node_modules/peerjs`) | One STUN server (`stun.l.google.com:19302`) and two free relays (`turn:eu-0.turn.peerjs.com:3478`, `turn:us-0.turn.peerjs.com:3478`, user `peerjs`). The game passes no config of its own, so these are the servers in use. |
| DNS for the two relay names | Google (8.8.8.8) and Cloudflare (1.1.1.1) both answer "no error, no records" for `eu-0.turn.peerjs.com` and `us-0.turn.peerjs.com`. The names no longer exist. |
| A headless Chromium asked for relay candidates from those two servers (`iceTransportPolicy: "relay"`, 8 s) | No relay candidate at all. The same browser with the STUN server alone got a `host` candidate (the local address hidden behind a random `.local` name) and an `srflx` candidate (the public address). |

**So, in plain words.** The game has no relay. A link between two devices is made in one of three ways: on the same Wi-Fi (the two see each other's local addresses: `host`), through each one's public address (`srflx`, learnt from STUN: works only when both routers let outside packets in once the inside one has sent first), or through a relay server that passes the packets on (`relay`: always works, needs a server somebody runs). The first two are all we have. On different networks the first is impossible, and the second fails when either side sits behind a carrier-grade or "symmetric" NAT, which is how mobile data (and many home internet lines, Iraqi ones included) is built: the public address the STUN server sees is not the one the packets would have to come to. Then every check fails and the browser gives up after about 30 seconds. The phone's page waited 20 seconds and printed "No answer from the computer", which sounds like the game page is closed, when the true cause is that no path exists. That is why it "sometimes works": a friendly home router on both sides lets the second way through.

**Three more things that look the same from the phone and are not the relay's fault:**

- **A local build.** The QR code of `npm run dev` and `npm run preview` holds the Mac's LAN address (`https://192.168.x.x:4173`). A phone on another network cannot even load that page. Only the public test link loads from anywhere.
- **Safari and Chrome hide local addresses** behind `.local` names (so a page cannot read them). Two devices on the same Wi-Fi can only use them if multicast DNS gets through the router. A guest network or a router with "client isolation" blocks that, and then even the same Wi-Fi fails, falling back to the public-address way.
- **Mobile data on the phone with Wi-Fi on the computer** is the typical failing pair (carrier NAT on one side).

**What this build does about it (no relay, no account, no key):**

- The phone's error now says it in plain words with the fix: "Put the phone on the same Wi-Fi as the computer, then try again. If it already is, check that the game is still open."
- The words are chosen from where it stopped: the pairing service answered and found the room but no path came of it (this message), the pairing service never answered (a message about the phone's internet), the room was not found (check the letters).
- A phone that failed tries again by itself after 3 s, 6 s, then every 10 s, so moving it to the right Wi-Fi is enough (no tap). Before this it gave up after one try and waited for a tap.
- A phone that is already playing and drops (changed Wi-Fi, mobile data came on) shows the same hint after 6 s on its "Lost the computer" card.

**What would fix different networks for good, if Zaid wants it (every option needs an account or a server that only Zaid can make, so none is built):**

1. A TURN relay with a free tier and an account (Cloudflare Calls TURN, Metered's free plan). One line in `src/net/transport.ts` (`iceServers`), plus a key set by Zaid. Traffic is small (8 bytes at 60 Hz, about 2 kB a second each way), so a free tier is plenty.
2. Run `coturn` on a small server (about 5 dollars a month). Same one line.
3. Leave it: same Wi-Fi is the way the game is meant to be played (the computer shows the match, the phone is next to it).

Not measured here: a real phone on mobile data against this Mac, because it needs a phone on another network. Zaid can see which way a link was made on the computer: press the backtick key, each phone's line shows `path: host`, `srflx` or `relay`. On the same Wi-Fi it should say `host` (or `srflx` on a router with client isolation).

### 12.2 Full screen

| Question | Finding | Status |
| --- | --- | --- |
| Computer: how does a page go full screen? | The Fullscreen API (`requestFullscreen`), only from a key press or a click. Esc leaves (the browser's own). A reload leaves full screen, and nothing may re-enter without a new press. Safari on the Mac also has the prefixed names. | Checked (MDN) |
| Does a game controller's button count as that press? | No. A Gamepad API button is not a "user activation" in browsers, so a controller cannot start full screen; the page says "Press F or click Full screen" then. | Checked (MDN, user activation) |
| iPhone: any full screen for a page? | No Fullscreen API for pages (it is only for video). The only full screen is a Home Screen web app: Share, Add to Home Screen. Opened from there it has no address bar, with `display: standalone` in the manifest (iOS 16.4 and later read it) and `apple-mobile-web-app-capable`. | Checked (iOS PWA notes), Test on device |
| iPhone: is the Home Screen app's storage the same as Safari's? | No. It has its own. So the room remembered in Safari is not there on the first launch of the Home Screen app: it asks for the 4 letters once, and remembers them for good. | Checked (iOS PWA notes), Test on device |
| iPad: full screen? | The Fullscreen API works on an iPad, so it gets the button. | Checked (caniuse) |
| Android Chrome | The Fullscreen API works from a tap. Orientation lock (`screen.orientation.lock('landscape')`) works once full screen. An installed web app with `display_override: ["fullscreen", "standalone"]` opens full. | Checked (MDN, caniuse) |
| What the manifest has | `display: standalone`, `orientation: landscape`, start page `pad/`, icons 192, 512 and a maskable 512, drawn in code (`tools/make-pad-icons.mjs`); `apple-touch-icon` 180. iPhone ignores `orientation`; the "turn your phone" screen stays. | Built, Test on device |

To test on the iPhone: open the pad link in Safari, Share, Add to Home Screen, open it from the Home Screen, type the letters once. Close it and open it again: it must join the game by itself and, because iOS only asks about motion from a tap, show one "Start" button.

### 12.3 Game controllers (Gamepad API)

| Question | Finding | Status |
| --- | --- | --- |
| Which controllers? | Any controller the browser gives the "standard" mapping to: PS4 and PS5 (DualShock 4, DualSense), Xbox One and Series, Switch Pro, and most others, USB or Bluetooth. Buttons 0 to 3 are Cross/A, Circle/B, Square/X, Triangle/Y, 4 and 5 are L1 and R1, 6 and 7 are L2 and R2 (analogue, with `value`), 9 is Options, 12 to 15 the d-pad; axes 0 and 1 the left stick, 2 and 3 the right (down is positive). | Checked (W3C Gamepad spec, MDN) |
| When does a page see one? | After a first button press or stick push (a privacy rule): `gamepadconnected` fires then. A controller that is plugged in and left alone is not visible. | Checked (MDN) |
| Is a controller read by event? | No. The state is polled with `navigator.getGamepads()` once a frame. | Checked (MDN) |
| Rumble | Not used. | Not built |

How it is built: a controller is a `GamepadLink` in the same room as the phones (`src/input/gamepad.ts`). The room cannot tell it from a phone, so the two seats, reconnecting, pausing and the menus all work the same and phones and controllers mix. The right stick is sent as the phone's aiming packet (so it aims penalties and free kicks and the keeper's dive, like the tilt does), only while it is pushed; at rest the left stick aims, as for the keyboard.

Sources: [MDN: Fullscreen API](https://developer.mozilla.org/en-US/docs/Web/API/Fullscreen_API), [MDN: User activation](https://developer.mozilla.org/en-US/docs/Web/Security/User_activation), [MDN: Gamepad API](https://developer.mozilla.org/en-US/docs/Web/API/Gamepad_API/Using_the_Gamepad_API), [W3C: Gamepad, standard mapping](https://www.w3.org/TR/gamepad/#remapping), [MDN: RTCIceCandidate type](https://developer.mozilla.org/en-US/docs/Web/API/RTCIceCandidate/type), [MDN: WebRTC protocols and NAT](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Protocols), [iOS PWA compatibility notes](https://firt.dev/notes/pwa-ios/), the PeerJS 1.5.5 source in `node_modules/peerjs`, and the DNS and relay checks above.
