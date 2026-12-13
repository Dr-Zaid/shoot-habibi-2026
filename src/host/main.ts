/**
 * The computer page: the room, the simulation loop, the scene, the debug overlay. The menus are src/ui/menu/ ([menu] marks where they join).
 */
import { GameSound } from '../audio';
import type { Team } from '../data/team';
import { AWAY_TEST, HOME_TEST, teamById } from '../data/teams';
import { GamepadHub, type PadEvent, type PadLike } from '../input/gamepad';
import { KeyboardController } from '../input/keyboard';
import { BTN, padUrl } from '../net/protocol';
import type { PadState } from '../net/protocol';
import { Room } from '../net/room';
import type { ControllerInfo } from '../net/room';
import { PeerHostTransport } from '../net/transport';
import { PLAYER_LOOKS, matchLooks, resolveKits } from '../render/kits';
import { GoalShow } from '../render/replay';
import { Stage } from '../render/stage';
import { AimReader, type SetPieceView } from '../render/aim';
import { DIFFICULTIES, type Difficulty } from '../sim/ai';
import { SIM } from '../sim/config';
import { inputFromPad } from '../sim/input';
import { HALF_MINUTES_OPTIONS, Match, type HalfMinutes } from '../sim/match';
import { ModeTracker, type Holder } from '../sim/mode';
import type { SimInput } from '../sim/world';
import { NO_INPUT, World } from '../sim/world';
import { Graphics } from '../ui/graphics';
import { Front, type CoachMoment, type MatchChoice, type StageHooks } from '../ui/menu';
import { coachMoment, momentNote } from '../ui/menu/coach';
import type { PhoneFact } from '../ui/menu/view';
import type { Lesson } from '../ui/menu/lesson';
import { Pairing } from '../ui/menu/pairing';
import { allTeams, wearing } from '../ui/menu/teams';
import { Cup } from '../ui/menu/cup-mode'; // [cup]
import { CupHud } from '../ui/menu/cup-hud'; // [cup]
import { ct } from '../ui/menu/cup-texts'; // [cup]
import { t } from '../ui/menu/texts';
import { lk } from '../ui/menu/link-texts';
import { BallTest } from './balltest';
import { BreakCard, Holds, KickoffWait, type Source } from './holds';
import { Fullscreen } from './fullscreen';
import { MatchHud } from './hud';
import { loadKept, saveKept, seatsFor } from './keep';
import { PadFeed, type PadFacts } from './padfeed';
import { PauseMenu } from './pause';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

// ------------------------------------------------------------------ state

/**
 * Two modes. "match" (the default): 11 against 11 on a `Match`; the first phone (or the keyboard, with no phone) plays the home
 * team (blue), a second phone the away team (red), and the computer plays the side nobody plays. "practice": the empty pitch with
 * the two controllers, exactly as before. Chosen in the menus, or by the address: ?mode=practice or ?mode=match. For the tests the
 * address also takes ?seed=N (the match's seed), ?kickoff=0|1 (the team that kicks off), ?half=3|5|8 and ?difficulty=easy|normal|hard|legend.
 * Any of these (or ?gfx=) skips the menus: only a small start card, and Enter or a stick starts (`direct`). ?menu=1 asks for the menus anyway.
 */
type Mode = 'match' | 'practice';
const params = new URLSearchParams(location.search);
const intParam = (name: string): number | null => {
  const v = params.get(name);
  if (v === null || v.trim() === '') return null;
  const n = Number(v);
  return Number.isInteger(n) ? n : null;
};
let mode: Mode = params.get('mode') === 'practice' || params.has('ball') ? 'practice' : 'match';
/** `?ball=curl|dip|chip|plain`: practice with the ball in front of the goal and a choice of shots; `?ball=cross`: crosses to head and volley (src/host/balltest.ts). */
const ballTest = params.has('ball') ? new BallTest(params.get('ball')) : null;
let halfMinutes: HalfMinutes = (HALF_MINUTES_OPTIONS as readonly number[]).includes(intParam('half') ?? -1) ? (intParam('half') as HalfMinutes) : 5;
let difficulty: Difficulty = (DIFFICULTIES as readonly string[]).includes(params.get('difficulty') ?? '') ? (params.get('difficulty') as Difficulty) : 'normal';
const urlSeed = intParam('seed');
const urlKickoff = intParam('kickoff') === 0 ? 0 : intParam('kickoff') === 1 ? 1 : null;
/** [menu] An address with one of these goes straight to the game. */
const direct = !params.has('menu') && ['mode', 'seed', 'kickoff', 'half', 'difficulty', 'gfx', 'home', 'away', 'ball'].some((name) => params.has(name));
/** The two teams in the kits they wear (`kits.home` is the one drawn): the away team changes when its first kit clashes. */
function dressed(home: Team, away: Team): readonly [Team, Team] {
  return [home, resolveKits(home, away).awayChanged ? wearing(away, 'away') : away];
}
/** The two teams of the match: the test teams unless the address says `?home=brazil&away=prompt-united` (by id). [menu] The menus change them. */
let teams: readonly [Team, Team] = dressed(teamById(params.get('home') ?? '') ?? HOME_TEST, teamById(params.get('away') ?? '') ?? AWAY_TEST);
/** [menu] The match running is the computer's own, to look at behind the menus: nobody plays it and it counts for nothing. */
let backdrop = false;

const keyboard = new KeyboardController();
keyboard.attach();
let world = new World();
let match: Match | null = null;
/** A match has been kicked off (the lobby is closed). The match does not run before that: the clock counts every step. */
let started = false;
/** Test hook: the page stops running and drawing by itself and moves only when `__game.advance` says so. */
let manual = false;
/** The match is held (a break in extra time) until this time (ms). */
let holdUntil = 0;
/** Why the match is held, and who may let it go (src/host/holds.ts). `paused` mirrors `holds.stopped` for the many readers below. */
const holds = new Holds();
let paused = false;
/** The kick-off of a human's team waits for him (finding 4). */
const kick = new KickoffWait();
/** The half-time card, and the one before extra time (finding 5). */
const breakCard = new BreakCard();
/** The last line sent to the phones with the pause, so it is sent once. */
let pauseLineSent = '';
/** The substitutions list (Milestone 4, step 6), opened from the pause screen for the team of the human who paused. */
let pauseMenu: PauseMenu | null = null;
let pauseHuman = 0;
/** [menu] The menus: made in `boot`, before anything here uses them. */
let front: Front;
/** [cup] Cup mode, its part of the match display, and whether the match is one of the cup's (a knockout for one player, with its own seed). */
let cupMode: Cup | null = null;
let cupHud: CupHud | null = null;
let cupMatch = false;
let cupSeed: number | null = null;
let roomCode = '';
let pad = '';
let stage: Stage | null = null;
let sound: GameSound | null = null;
let stageError = '';
/** The celebration and the replay after a goal (null while the 3D scene is off). */
let goalShow: GoalShow | null = null;
/** Penalties and free kicks near goal, read for the low camera and the aim mark. */
const aimReader = new AimReader();
let fps = 0;
const dropped = [false, false];
let hud: MatchHud;
const prevKick = [false, false];
/** Practice mode: the settled meaning of each controller's buttons (match mode has it in `match.control`). */
const practiceModes = [new ModeTracker(), new ModeTracker()];

const room = new Room(
  {
    onJoin: (player, reconnect) => {
      padFeed.joined(player);
      dropped[player] = false;
      // a phone that comes back does not resume anything by itself: it is ready again when it says so (onCalibrated)
      if (mode === 'match' && !started) rebuildMatchIfSeatsChanged();
      const waited = reconnect && holds.has('drop', player as 0 | 1);
      if (front.closed || waited) front.notice(waited ? t.hud.back(player + 1) : t.hud.linked(player + 1), waited ? 60000 : 6000);
      keepRoom();
      front.changed();
    },
    onDrop: (player) => {
      dropped[player] = true;
      // a match waits for a phone that has a team: held until it is back on its play screen
      if (mode === 'match' && started && match && !match.finished && seated(player)) holds.drop(player as 0 | 1);
      // its settings panel went with it, whatever else (practice, a phone with no seat)
      else if (holds.has('gear', player as 0 | 1)) holds.gear(player as 0 | 1, false, performance.now(), mode === 'match');
      if (mode === 'match' && !started) rebuildMatchIfSeatsChanged();
      if (started || mode === 'practice') front.notice(t.hud.dropped(player + 1), 60000);
      applyHolds();
      front.changed();
    },
    onFeint: (player, dir) => {
      if (goalShow?.holding) return; // a swipe during the replay is not kept for the kick-off
      if (mode === 'match') {
        const idx = match?.controlled(player) ?? -1;
        if (idx >= 0) world.feint(idx, dir);
      } else world.feint(player, dir);
    },
    onPause: (player, on) => {
      if (front.lesson) {
        if (on !== false) front.send({ t: 'key', key: 'back', by: 0 }); // [menu] Pause on the phone skips the lesson
        return;
      }
      if (breakCard.open) return; // the break card has its own Continue
      if (!(paused || front.closed || front.state.screen === 'ready')) return;
      const r = holds.person(player as 0 | 1, on, performance.now());
      if (r === 'refused') refused();
      applyHolds();
    },
    onCalibrated: (player) => {
      if (mode === 'match' && !started) rebuildMatchIfSeatsChanged();
      const back = holds.back(player as 0 | 1, performance.now());
      if (front.closed && !back) front.notice(mode === 'match' && started && match && !match.finished && !seated(player) ? (cupMatch ? ct.hud.watch : t.hud.joinsNext) : t.hud.joined(player + 1), 4000);
      else if (back) front.notice('', 0);
      applyHolds();
      front.changed();
    },
    onGear: (player, open) => {
      if (!open && !holds.has('gear', player as 0 | 1)) return;
      // only a phone that plays may hold the match: one left out of this match (or watching a cup match) may open its settings freely
      if (open && (!live() || (mode === 'match' && !seated(player)))) return;
      holds.gear(player as 0 | 1, open, performance.now(), mode === 'match'); // practice has nobody to catch out: no count-in
      applyHolds();
    },
  },
  () => performance.now(),
);

const padFeed = new PadFeed(room);

/**
 * Game controllers (src/input/gamepad.ts): each one that is plugged in or woken takes a seat in the room as a phone does, so seats, menus,
 * pausing and reconnecting all work unchanged. The notices say what came or went.
 */
const gamepads = new GamepadHub({
  join: (link) => room.handleLink(link),
  pads: () => (typeof navigator.getGamepads === 'function' ? (navigator.getGamepads() as ArrayLike<PadLike | null>) : []),
  view: () => switchCamera(),
  notify: (e: PadEvent) => {
    if (e.kind === 'full') return front.notice(lk.pad.full, 6000);
    if (e.kind === 'unsupported') return front.notice(lk.pad.unsupported, 8000);
    const name = lk.pad.name[e.family];
    if (e.kind === 'joined') front.notice(e.reconnect ? lk.pad.back(e.player + 1, name) : lk.pad.joined(e.player + 1, name), 6000);
    else front.notice(lk.pad.left(e.player + 1, name), 60000);
    front.changed();
  },
});

/** Full screen: the F key and the buttons on the main and pause menus (src/host/fullscreen.ts). */
let fullscreenStore: Storage | null = null;
try {
  fullscreenStore = window.sessionStorage;
} catch {
  // private browsing: full screen is not remembered
}
const fullscreen = new Fullscreen(document as never, fullscreenStore);
fullscreen.onChange = () => front?.changed();
fullscreen.onRefused = () => front?.notice(lk.fullscreenRefused, 5000);
/** [menu] The menus are open: the phones show arrows, OK and Back. */
let phonesMenu = false;

/** What phone `h` shows about its player (see src/host/padfeed.ts). `menu` true turns the phone into arrows, OK and Back. */
/**
 * What human `h`'s buttons do at this moment, when it is not the usual play (finding 1 of the second judge): he takes a penalty or a free kick
 * near goal, he is the keeper facing one, or a goal is being celebrated and replayed. The corner reminder, the phone's labels and its note all
 * read this one answer, so they agree. Null in open play.
 */
function momentOf(h: number): CoachMoment | null {
  const m = match;
  if (mode !== 'match' || !m || backdrop || !started || m.finished || !seated(h)) return null;
  return coachMoment({ goalShow: !!goalShow?.active, setPiece: lastSetPiece }, h, room.isReady(h) && room.getAim(h) !== null);
}
/** The penalty or free kick near goal as drawn on the last frame (src/render/aim.ts), for `momentOf`. */
let lastSetPiece: SetPieceView | null = null;

function padFacts(h: number): PadFacts {
  const menu = phonesMenu || (!!pauseMenu?.isOpen && pauseHuman === h);
  const m = match;
  if (mode !== 'match' || !m || backdrop) return backdrop ? { menu, note: '' } : { stamina: world.players[h]?.stamina, menu, note: '' };
  // what this phone waits for: its kick-off, or the next match (it was not on its play screen when this one started)
  const moment = momentOf(h);
  const note =
    started && kick.waiting?.human === h ? t.phone.kick : moment ? momentNote(moment) : started && !m.finished && !seated(h) ? (cupMatch ? t.phone.watch : t.phone.leftOut) : '';
  const team = (m.control?.seats[h]?.team ?? h) as 0 | 1;
  const i = m.controlled(h);
  const cards = m.refEvents.filter((e) => e.foulingTeam === team && e.card !== 'none');
  const c = cards.at(-1);
  return {
    colour: teams[team].kits.home.main,
    number: i >= 0 ? shirtNumber(m, i) : undefined,
    name: i >= 0 ? m.squads.playerOf(i)?.name : undefined,
    stamina: i >= 0 ? m.world.players[i]?.stamina : undefined,
    menu,
    score: [m.score[team], m.score[team === 0 ? 1 : 0]],
    half: m.half,
    finished: m.finished,
    cards: cards.length,
    lastCard: c && c.card !== 'none' ? { card: c.card, number: shirtNumber(m, c.tackler) } : undefined,
    note,
  };
}

/** A match or practice is being played (not the menus, not the backdrop, not over): a pause means something. */
function live(): boolean {
  if (front.lesson || backdrop) return false;
  if (mode === 'practice') return front.closed || holds.paused;
  return started && !!match && !match.finished;
}

/** A phone may sit in the match only when it is linked and on its play screen. */
function seated(player: number): boolean {
  return player < (match?.control?.seats.length ?? 0);
}

/** A phone asked to resume a pause another person made. */
function refused(): void {
  const by = holds.pausedBy;
  if (typeof by === 'number') front.notice(t.hud.notYours(by + 1), 3000);
}

/** What the phones are told under "Paused": why, in a few words. */
function pauseLine(now: number): string {
  const n = holds.count(now);
  if (n > 0) return t.hud.backIn(n);
  const r = holds.reasons;
  const drop = r.find((h) => h.kind === 'drop');
  if (drop && drop.kind === 'drop') return t.hud.waitingFor(drop.player + 1);
  const gear = r.find((h) => h.kind === 'gear');
  if (gear && gear.kind === 'gear') return t.hud.inSettings(gear.player + 1);
  const by = holds.pausedBy;
  if (typeof by === 'number') return t.hud.pausedBy(by + 1);
  if (r.some((h) => h.kind === 'hidden')) return t.hud.hiddenTab;
  return by === 'computer' ? t.hud.pausedHere : '';
}

/**
 * Makes the page match `holds`: the phones are told (with why), the pause screen opens while a reason holds the match, and closes when it is
 * let go; during the count-in the big 3, 2, 1 is shown. While the game is being played the pause screen's substitutions are for the team of the
 * person who paused.
 */
/** A reason held the match at the last `applyHolds`. */
let reasonsBefore = false;
function applyHolds(now = performance.now()): void {
  const was = paused;
  const hadReasons = reasonsBefore;
  reasonsBefore = holds.paused;
  const wasHeld = front.state.screen === 'pause';
  paused = holds.stopped;
  const line = paused ? pauseLine(now) : '';
  if (paused !== was || line !== pauseLineSent) {
    pauseLineSent = line;
    room.broadcastPause(paused, line);
  }
  hud.countIn(holds.count(now));
  if (holds.paused) {
    const by = holds.pausedBy;
    if (mode === 'match') pauseHuman = Math.min(typeof by === 'number' ? by : 0, Math.max(0, (match?.control?.seats.length ?? 1) - 1));
    // a phone's settings panel alone holds the match without the pause screen: a line says why, and the phones stay as they are
    if (holds.reasons.every((h) => h.kind === 'gear')) {
      front.notice(pauseLine(now), 60000);
      return;
    }
    if (mode === 'practice' || (started && match && !match.finished)) front.paused();
    return;
  }
  // the line that said why ("in the phone settings", "dropped") goes once nothing holds the match, as the count-in starts
  if (hadReasons) front.notice('', 0);
  if (was || wasHeld) {
    pauseMenu?.close();
    const st = front.state;
    if (st.screen === 'pause' || st.trail.some((x) => x.screen === 'pause')) front.close();
  }
}

/** The computer's keyboard or mouse, or the tab being hidden: a pause or a resume from the computer itself. */
/**
 * The V key and a controller's View button: the match camera's next angle, with a short caption of its name. Only in a match being played
 * (or paused); never during a goal's close-ups and replay or the low camera of a penalty or free kick, which stay as they are.
 */
function switchCamera(): void {
  if (mode !== 'match' || !stage || !match || match.finished) return;
  if (!front.closed && front.state.screen !== 'pause') return;
  if (goalShow?.active || stage.setPieceState().weight > 0) return;
  const angle = front.cycleCamera();
  if (angle) hud.say(t.hud.cameraNow(t.settings.cameras[angle]), 1600, performance.now(), { priority: 0 });
}

function computerPause(want?: boolean): void {
  holds.person('computer', want, performance.now());
  applyHolds();
}

// ------------------------------------------------------------------ the room

function showBanner(text: string | null): void {
  const b = $('banner');
  b.textContent = text ?? '';
  b.classList.toggle('on', text !== null);
}

/** The phone cannot reach "localhost" on this Mac, so a localhost page puts the LAN address into the QR code. */
function padOrigin(): string {
  const host = location.hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  if (isLocal && __LAN_ADDRESS__) {
    const port = location.port ? `:${location.port}` : '';
    return `${location.protocol}//${__LAN_ADDRESS__}${port}`;
  }
  return location.origin;
}

/** [menu] Asks the pairing service for a room code, again and again until there is one; the menus say how it is going. */
/** localStorage: the room code stays this browser's for good, and the seats survive a reload of this page (finding 2, and Round 7: no scanning each time). */
let sessionStore: Storage | null = null;
try {
  sessionStore = window.localStorage;
} catch {
  // private browsing: a reload gets a new code
}
const kept = loadKept(sessionStore);
if (kept) room.restore(seatsFor(kept, Date.now()));
const hostTransports: PeerHostTransport[] = [];
/** Writes the room code and the seats down for a reload. */
function keepRoom(): void {
  if (roomCode) saveKept(sessionStore, { code: roomCode, tokens: room.tokens(), at: Date.now() });
}

const pairing = new Pairing({
  transport: () => {
    const transport = new PeerHostTransport(undefined, kept?.code ?? null);
    hostTransports.push(transport);
    transport.onLink = (link) => room.handleLink(link);
    // after the code is there a service error costs nothing: phones already linked stay linked, and the transport reconnects by itself
    transport.onError = (m) => console.warn('pairing service:', m);
    return transport;
  },
  opened: (code) => {
    roomCode = code;
    pad = padUrl(padOrigin(), roomCode, import.meta.env.BASE_URL);
    keepRoom();
  },
  changed: () => front.roomStatus(pairing.status, roomCode, pad),
  after: (ms, fn) => void setTimeout(fn, ms),
});

// ------------------------------------------------------------------ the match

/** The humans of a match: the home team always; the away team too when a second phone has joined. */
function seatsNow(): { team: 0 | 1 }[] {
  if (cupMatch) return [{ team: 0 }]; // [cup] one player
  // only a phone on its play screen takes a seat: a linked phone that never tapped Ready is left out, and the computer plays that side
  return room.isReady(1) ? [{ team: 0 }, { team: 1 }] : [{ team: 0 }];
}

/** A fresh match from the present choices. The seed is the address's, or a new one each time (the host page may use a clock; the simulation never does). */
function rebuildMatch(seedOverride?: number): void {
  goalShow?.cancel();
  const seed = seedOverride ?? cupSeed ?? urlSeed ?? 1 + Math.floor(Math.random() * 0x7ffffffe); // [cup] a cup match has its tie's seed
  match = new Match(teams[0], teams[1], {
    seed,
    halfMinutes,
    difficulty,
    addedTime: true,
    computerSubs: true,
    humans: seatsNow(),
    knockout: cupMatch, // [cup]
    ...(urlKickoff !== null ? { kickoffTeam: urlKickoff } : {}),
  });
  world = match.world;
  sound?.watch(match);
  front.matchStarted(match);
  backdrop = false;
  started = false;
  holdUntil = 0;
  kick.clear();
  breakCard.close();
  lastSetPiece = null;
  hud.prompt('');
  if (holds.stopped) {
    holds.clear();
    applyHolds();
  }
  prevKick[0] = prevKick[1] = false;
  refSeen = 0;
  subsSeen = 0;
  refKeys.length = 0;
  pauseMenu?.close();
  hud.hideResult();
  hud.say('', 0, 0);
  cupHud?.reset(); // [cup]
  stage?.afterStep(world, true); // the 22 bodies stand at the kick-off before the first step
}

function rebuildMatchIfSeatsChanged(): void {
  if (mode !== 'match' || started || backdrop) return;
  const had = match?.control?.seats.length ?? 0;
  if (had !== seatsNow().length) rebuildMatch();
}

/** A phone that is linked but not on its play screen when a match starts is left out: both screens say so (finding 1b). */
function tellLeftOut(): void {
  if (cupMatch || mode !== 'match') return;
  if (room.isConnected(1) && !room.isReady(1)) front.notice(t.hud.leftOut(2, teams[1].shortName), 6000);
}

/** The bodies on the pitch now, so the same two teams are not built twice (the backdrop, then Quick match). */
let bodies = '';
function drawBodies(of: 'match' | 'practice' | 'lesson'): void {
  const key = of === 'match' ? teams.map((x) => x.id + x.kits.home.main).join() : of;
  if (key === bodies) return;
  bodies = key;
  const [blue, red] = PLAYER_LOOKS;
  stage?.setPlayers(of === 'match' ? matchLooks(teams[0], teams[1]) : of === 'practice' ? PLAYER_LOOKS : [blue, red, { ...blue, number: 9, hair: 'curlyTop', height: 1.75 }]);
}

/** [menu] Everything stops and play is somewhere else: what every change of scene begins with. */
function leave(next: Mode): void {
  goalShow?.cancel();
  holds.clear();
  lastSetPiece = null;
  reasonsBefore = false;
  kick.clear();
  breakCard.close();
  hud.countIn(0);
  hud.prompt('');
  if (paused) {
    paused = false;
    pauseLineSent = '';
    room.broadcastPause(false);
  }
  pauseMenu?.close();
  front.notice('', 0);
  mode = next;
  cupMatch = false; // [cup] set again by a cup match's startMatch
  cupSeed = null;
  ballTest?.show(mode === 'practice');
  backdrop = false;
  started = false;
  acc = 0;
}

/** [menu] The menus' choice: kick off now. */
function startMatch(c: MatchChoice): void {
  leave('match');
  cupMatch = c.knockout === true; // [cup]
  cupSeed = c.seed ?? null;
  teams = [c.home, c.away];
  halfMinutes = c.halfMinutes;
  difficulty = c.difficulty;
  drawBodies('match');
  hud.setTeams(teams[0], teams[1]);
  hud.show(true);
  rebuildMatch();
  kickOff();
}

/** [menu] A computer match to look at behind the menus. */
function startBackdrop(home: Team, away: Team): void {
  leave('match');
  teams = dressed(home, away);
  backdrop = true;
  drawBodies('match');
  hud.show(false);
  match = new Match(home, away, { seed: urlSeed ?? 1 + Math.floor(Math.random() * 0x7ffffffe), halfMinutes: 8, difficulty: 'hard' });
  world = match.world;
  stage?.afterStep(world, true);
}

/** [menu] The empty pitch; with a lesson, the lesson's pitch and its helpers. */
function startPractice(lesson?: Lesson): void {
  leave('practice');
  match = null;
  world = lesson?.world ?? new World();
  keyboard.used = !room.isReserved(0); // the arrows used in a menu do not make the keyboard a second player
  drawBodies(lesson ? 'lesson' : 'practice');
  hud.show(false);
  stage?.afterStep(world, true);
}

function kickOff(): void {
  if (mode !== 'match' || started || backdrop || !match) return;
  started = true;
  acc = 0;
  front.close();
  if (!manual) kick.kickoff();
  tellLeftOut();
}

function playAgain(): void {
  if (mode !== 'match' || !match?.finished) return;
  rebuildMatch();
  kickOff();
}

/** The referee's calls already shown: how many fouls, and each one's last (card, advantage) so a change is shown once. */
let refSeen = 0;
const refKeys: string[] = [];
/** The substitutions already shown in the caption. */
let subsSeen = 0;

/** A shirt number for the caption: the player's place in his team's list. */
function shirtNumber(m: Match, index: number): number | undefined {
  return m.squads.playerOf(index)?.number ?? teams[m.teamOf(index)].players[index % 11]?.number;
}

/**
 * The referee's decisions and the restarts, shown small under the score (the same caption as a goal, which outranks them): "Foul",
 * "Offside", "Advantage", "Yellow card" or "Red card" with a small card and the player's number, "Throw-in", "Corner", "Goal kick".
 */
function refereeCaptions(m: Match, now: number): void {
  for (let i = 0; i < m.refEvents.length; i++) {
    const e = m.refEvents[i];
    if (!e) continue;
    const key = `${e.card}|${e.advantage}`;
    if (refKeys[i] === key) continue;
    const first = refKeys[i] === undefined;
    refKeys[i] = key;
    if (e.kind === 'offside') {
      if (first) hud.say(t.hud.offside, 2000, now, { priority: 1 });
    } else if (e.card === 'yellow' || e.card === 'red') {
      hud.say(e.card === 'red' ? t.hud.redCard : t.hud.yellowCard, 2600, now, { priority: 1, card: e.card, number: shirtNumber(m, e.tackler) });
    } else if (e.advantage === 'played') hud.say(t.hud.advantage, 2000, now, { priority: 1 });
    else if (first || e.advantage === 'calledBack') hud.say(t.hud.foul, 2000, now, { priority: 1 });
  }
  refSeen = m.refEvents.length;
  const r = m.lastEvents.restart;
  if (r === 'throwIn') hud.say(t.hud.throwIn, 1800, now, { priority: 0 });
  else if (r === 'corner') hud.say(t.hud.corner, 1800, now, { priority: 0 });
  else if (r === 'goalKick') hud.say(t.hud.goalKick, 1800, now, { priority: 0 });
}

/** One simulation step of the match, and what the page does about what happened on it. */
function stepMatchOnce(inputs: (SimInput | null)[], feed: boolean, now: number): void {
  const m = match;
  if (!m || m.finished) return;
  m.step([], inputs);
  sound?.step(m, now);
  front.stepped(m);
  const ev = m.lastEvents;
  if (feed) stage?.afterStep(m.world, ev.restart === 'kickoff' || m.knockout?.shootout?.placedStep === m.steps); // [cup] the shoot-out puts the players in their places
  // after a goal: the celebration, then the replay with the match held. Messages that belong to the kick-off wait for it (`afterReplay`)
  if (!manual) goalShow?.stepped(m);
  const afterReplay = (then: () => void): void => (goalShow ? goalShow.after(then) : then());
  refereeCaptions(m, now);
  // [cup] extra time: the break before it is a card like half time; the break between its two halves a short hold
  if (cupHud?.stepped(m, teams, hud, now)) afterReplay(() => (m.knockout?.period === 1 && !manual ? openBreak('extra') : (holdUntil = performance.now() + 2500)));
  if (ev.restart === 'kickoff' && !manual) kick.kickoff();
  while (subsSeen < m.squads.book.made.length) {
    const c = m.squads.book.made[subsSeen++]!;
    const on = teams[c.team].players[c.bench]?.number;
    const off = teams[c.team].players[c.off]?.number;
    afterReplay(() => hud.say(t.hud.substitution(teams[c.team].shortName, String(on ?? '?'), String(off ?? '?')), 3000, performance.now(), { priority: 1 }));
  }
  if (ev.goal >= 0) hud.say(t.hud.goal(teams[ev.goal === 1 ? 1 : 0].shortName), 3500, now);
  if (ev.halfTime) {
    afterReplay(() => {
      const at = performance.now();
      // a test that drives the page step by step gets the caption only; a person gets the half-time card, which waits for him
      if (manual) {
        hud.say(t.hud.halfTime, 3500, at);
        holdUntil = at + 2500;
      } else openBreak('half');
    });
  }
  if (ev.fullTime) {
    afterReplay(() => {
      front.fullTime();
      hud.say(t.hud.fullTime, 0, performance.now());
    });
  }
}

/** The half-time card (or the one before extra time): the match waits behind it, the phones are menus (finding 5). */
function openBreak(kind: 'half' | 'extra'): void {
  breakCard.start(kind, performance.now());
  hud.say('', 0, 0);
  front.halftime(kind);
}

/** Continue on the card, or nobody touched anything for 20 s: the second half (or extra time) kicks off, waiting for its human as ever. */
function closeBreak(): void {
  if (!breakCard.open) return;
  breakCard.close();
  pauseMenu?.close();
  if (front.state.screen !== 'none') front.close();
}

/** The human whose team kicks off now, or -1 when the computer's team does. */
function kickHuman(): number {
  const m = match;
  if (!m?.control) return -1;
  return m.control.seats.findIndex((x) => x.team === m.kickoffTeam);
}

/** He pushed his stick or pressed a button. */
const acting = (i: SimInput | undefined): boolean => !!i && (Math.hypot(i.x, i.y) > 0.3 || i.pass || i.shoot || i.through || i.long);

/** What the kick-off prompt says on the big screen, for the human it waits for. */
function kickPromptText(h: number): string {
  const seats = match?.control?.seats.length ?? 1;
  const who = seats > 1 ? `${t.connect.player(h + 1)}: ` : '';
  return who + (gamepads.isController(h) ? lk.pad.kick : room.isReady(h) ? t.hud.kickPhone : t.hud.kickKeys);
}

// ------------------------------------------------------------------ inputs

function keyboardSlot(): number {
  for (let i = 0; i < 2; i++) if (!room.isReserved(i)) return i;
  return -1;
}

/** A phone's newest state; [menu] a button pressed in a menu and still held means nothing here until it is let go. */
function padState(i: number): PadState | null {
  const st = room.getInput(i);
  return st && front.clean(i as 0 | 1, st);
}

function padToSim(s: PadState | null): SimInput | null {
  return s ? inputFromPad(s) : null;
}

/** Practice mode: each controller drives its own player. */
function readInputs(now: number): (SimInput | null)[] {
  const kbSlot = keyboard.used ? keyboardSlot() : -1;
  const out: (SimInput | null)[] = [];
  for (let i = 0; i < 2; i++) {
    world.setActive(i, room.isReserved(i) || i === kbSlot);
    let state: PadState | null = null;
    if (room.isConnected(i)) state = padState(i);
    else if (i === kbSlot) state = keyboard.read(now);
    out.push(padToSim(state));
    if (!front.closed && state && (Math.abs(state.stickX) > 25 || Math.abs(state.stickY) > 25)) front.close();
  }
  return out;
}

const KICKS = BTN.pass | BTN.shoot | BTN.through | BTN.long;

/**
 * Match mode: the inputs of the humans. Human 1 (home) is the first phone, or the keyboard when no phone is connected for it;
 * human 2 (away) is the second phone. A human with no controller does nothing (his player stands). Moving a stick closes the
 * start card and kicks off, as in practice; at full time a kick button on a phone goes on to the result.
 */
function readHumanInputs(now: number): SimInput[] {
  const seats = match?.control?.seats.length ?? 1;
  const out: SimInput[] = [];
  for (let h = 0; h < seats; h++) {
    let state: PadState | null = null;
    // a phone plays only from its play screen; until then (or without one) the keyboard plays for the first human
    const phone = room.isReady(h);
    if (phone) state = padState(h);
    else if (h === 0) state = keyboard.read(now);
    if (state && goalShow) state = { ...state, buttons: (state.buttons & ~KICKS) | goalShow.buttons(phone ? h : 2, state.buttons & KICKS, paused) };
    const input = state ? inputFromPad(state) : { ...NO_INPUT };
    // the stick goes the way it points on the screen, whatever the camera's angle (not during a penalty or a free kick near goal: their
    // low camera has its own aiming, which reads the stick as it always did)
    if (stage && !lastSetPiece && (input.x !== 0 || input.y !== 0)) {
      const a = stage.screenAxes();
      const { x, y } = input;
      input.x = x * a.rightX + y * a.upX;
      input.y = x * a.rightY + y * a.upY;
    }
    out.push(input);
    if (!started && state && (Math.abs(state.stickX) > 25 || Math.abs(state.stickY) > 25)) kickOff();
    const kicking = !!state && (state.buttons & KICKS) !== 0;
    if (match?.finished && !goalShow?.active && kicking && !prevKick[h] && phone) front.skipToResult();
    prevKick[h] = kicking;
  }
  return out;
}

// ------------------------------------------------------------------ overlay

const fmt = (n: number, d = 1) => (n >= 0 ? '+' : '') + n.toFixed(d);

function buttonsText(b: number): string {
  return (
    (b & BTN.pass ? 'P' : '.') + (b & BTN.shoot ? 'S' : '.') + (b & BTN.through ? 'T' : '.') + (b & BTN.long ? 'L' : '.') + (b & BTN.sprint ? 'R' : '.')
  );
}

function controllerLines(i: number, info: ControllerInfo, kbSlot: number): string {
  const tag = `<span class="p${i + 1}">P${i + 1}</span>`;
  if (!info.connected) {
    if (i === kbSlot) return `${tag} Keyboard\n`;
    return `${tag} ${dropped[i] ? '<span class="bad">DROPPED, waiting to reconnect</span>' : 'no controller'}\n`;
  }
  const s = info.state;
  const channel =
    info.channel === 'unreliable' ? 'unreliable' : info.channel === 'fallback' ? '<span class="warn">fallback: reliable</span>' : 'none yet';
  const delay = info.delayMs === null ? 'n/a' : `${info.delayMs.toFixed(1)} ms`;
  return (
    `${tag} CONNECTED${info.calibrated ? '' : ' (not set yet)'}${info.stale ? ' <span class="bad">no input</span>' : ''}  channel: ${channel}  path: ${info.candidate}\n` +
    `   delay ${delay} <span class="h">(network only, round trip / 2)</span>  packets/s ${info.packetsPerSecond.toFixed(0)}  lost ${info.lostPercent.toFixed(1)}%\n` +
    `   stick ${s ? fmt(s.stickX / 127, 2) : '--'} ${s ? fmt(s.stickY / 127, 2) : '--'}  buttons ${s ? buttonsText(s.buttons) : '.....'}  raw tilt ${s ? fmt(s.rawTilt, 0) : '--'} deg  tilt value ${s ? fmt(s.tilt, 0) : '--'}\n`
  );
}

/** A warning while the simulation could not keep up with real time (the catch-up bound or the step budget was hit), for 10 seconds after. */
function behindNote(): string {
  if (performance.now() - behind.at > 10_000) return '';
  return `   <span class="warn">SIM BEHIND: ${behind.lost.toFixed(1)} s dropped in ${behind.frames} frames</span>`;
}

function renderOverlay(): void {
  const el = $('overlay');
  if (el.classList.contains('hidden')) return;
  const kbSlot = keyboard.used ? keyboardSlot() : -1;
  let text = `<span class="h">FPS</span> ${fps.toFixed(0)}   <span class="h">room</span> ${roomCode || '----'}${paused ? '   <span class="warn">PAUSED</span>' : ''}${stageError ? '   <span class="bad">3D off</span>' : ''}${behindNote()}\n`;
  if (stage) {
    const m = stage.motionStats();
    const n = world.players.filter((p) => p.active).length;
    text += `<span class="h">motion</span> ${m.avg.toFixed(2)} ms/frame  <span class="h">last</span> ${m.last.toFixed(2)}  <span class="h">highest (3 s)</span> ${m.max.toFixed(2)}  <span class="h">(movement solvers + pose copies, ${n} players)</span>\n`;
  }
  if (mode === 'match' && match) {
    const c = match.clock;
    text += `<span class="h">match</span> ${match.state}  half ${match.half}  ${String(c.minute).padStart(2, '0')}:${String(c.second).padStart(2, '0')}  score ${match.score[0]}-${match.score[1]}  <span class="h">halves ${match.halfMinutes} min, ${match.difficulty}, seed</span> ${match.rng.state}  <span class="h">humans</span> ${(match.control?.snapshot() ?? []).join(', ')}\n`;
  }
  for (let i = 0; i < 2; i++) text += controllerLines(i, room.info(i), mode === 'match' ? (room.isConnected(0) ? -1 : 0) : kbSlot);
  el.innerHTML = text;
}

// ------------------------------------------------------------------ loop

let last = performance.now();
let acc = 0;
let frames = 0;
let fpsT = last;
/** [menu] The last frame was behind a painted screen: not drawn. */
let wasUnseen = false;

/**
 * The simulation keeps real time however slow drawing is: a slow frame is followed by as many fixed steps as it lasted, so a weak
 * machine draws fewer pictures but the game does not slow down. A step costs well under a millisecond, so this bound is far above
 * any frame a playable machine produces; it only stops a stall (a long GC pause, a throttled tab) from becoming a burst of steps.
 */
const MAX_CATCH_UP = 0.5;
/** Wall time (ms) the steps of one frame may take. Past it the rest is dropped, so slow steps cannot make every frame slower. */
const STEP_BUDGET_MS = 40;
/** A frame longer than this is a tab that was hidden or a debugger pause, not slowness; the time is dropped without a warning. */
const STALL = 2;
/** Simulation time that real time ran ahead of and could not be caught up (seconds), the last time it happened, and how often. */
const behind = { lost: 0, at: -Infinity, frames: 0 };

/** Runs the fixed steps owed to `acc` (at most the wall-time budget), one `step` call each; the rest is dropped and counted. */
function catchUp(step: () => void): void {
  const t0 = performance.now();
  while (acc >= SIM.dt) {
    if (performance.now() - t0 > STEP_BUDGET_MS) {
      noteBehind(acc);
      acc = 0;
      return;
    }
    step();
    acc -= SIM.dt;
  }
}

function noteBehind(seconds: number): void {
  behind.lost += seconds;
  behind.at = performance.now();
  behind.frames++;
}

function drawFrame(frameDt: number): void {
  if (mode === 'match' && match) {
    const seats = match.control?.seats.length ?? 0;
    if (goalShow?.active && !manual && goalShow.frame(frameDt, acc / SIM.dt, paused)) {
      if (!goalShow.holding) hud.update(match, performance.now(), teams);
      return;
    }
    lastSetPiece = aimReader.read(match);
    stage?.draw(world, frameDt, {
      controlled: (match.control?.snapshot() ?? []) as readonly number[],
      passTargets: Array.from({ length: seats }, (_, h) => match!.passPreview(h)),
      setPiece: lastSetPiece,
      keys: !room.isReady(0),
    });
    if (!backdrop) hud.update(match, performance.now(), teams);
  } else {
    stage?.draw(world, frameDt);
  }
}

function frame(nowMs: number): void {
  const realDt = (nowMs - last) / 1000;
  /** The drawing's delta stays short (camera easing, animation); the simulation gets the real one, bounded by MAX_CATCH_UP. */
  const frameDt = Math.min(0.1, realDt);
  // a frame this late is a tab that was hidden or frozen: that time is dropped whole, so a frozen tab never fast-forwards the match
  const owed = realDt > STALL ? 0 : Math.min(MAX_CATCH_UP, realDt);
  if (realDt > MAX_CATCH_UP && realDt <= STALL && !paused && (mode !== 'match' || started)) noteBehind(realDt - MAX_CATCH_UP);
  last = nowMs;
  gamepads.poll(nowMs);
  room.update();
  front.poll(nowMs); // [menu]
  if (holds.tick(nowMs) || holds.count(nowMs) > 0) applyHolds(nowMs); // the count-in: 3, 2, 1, then play
  if (manual) {
    // a test drives the page (`__game.advance`), so the page neither steps nor draws by itself
    requestAnimationFrame(frame);
    return;
  }
  // [menu] behind a painted screen nothing is simulated or drawn, except while Auto is still measuring the levels
  const unseen = front.covers && !Graphics.current?.probingNow;
  if (wasUnseen && !unseen) Graphics.current?.resetSample(); // the pause in drawing is not a slow frame
  wasUnseen = unseen;
  if (unseen) acc = 0;
  else if (backdrop && match) {
    // [menu] the computer's match behind the menus
    const m = match;
    acc += owed;
    catchUp(() => {
      m.step();
      stage?.afterStep(m.world, m.lastEvents.restart === 'kickoff');
    });
    if (m.finished) startBackdrop(teams[0], teams[1]);
  } else if (front.lesson) {
    // [menu] the lesson: one person, two helpers
    const lesson = front.lesson;
    const you = padToSim(room.isReady(0) ? padState(0) : keyboard.read(nowMs));
    acc += owed;
    catchUp(() => {
      world.step(lesson.inputs(you));
      lesson.after(you);
      (practiceModes[0] as ModeTracker).update(world.ball.owner === 1 ? 'theirs' : world.ball.owner < 0 ? 'loose' : 'ours');
      stage?.afterStep(world, lesson.moved);
      lesson.moved = false;
      sound?.practice(world, nowMs);
    });
    if (room.isConnected(0)) room.setPossession(0, (practiceModes[0] as ModeTracker).mode);
  } else if (mode === 'match') {
    // the keyboard or a phone's stick closes the start card and kicks off; nothing runs before that, and not while paused, held or behind a card
    const humanIn = readHumanInputs(nowMs);
    if (breakCard.open) {
      if (front.inputAt > 0) breakCard.touched(front.inputAt);
      if (breakCard.expired(nowMs, !!pauseMenu?.isOpen) || front.state.screen === 'none') closeBreak();
    }
    const free = started && !paused && !breakCard.open && nowMs >= holdUntil && !goalShow?.holding;
    // the kick-off of a human's team waits for his first push, or 6 s, then the computer taps Pass for him (finding 4)
    if (free && kick.pending) kick.begin(kickHuman(), nowMs);
    if (free && kick.waiting) kick.look(acting(humanIn[kick.waiting.human]), nowMs);
    hud.prompt(free && kick.waiting ? kickPromptText(kick.waiting.human) : '');
    if (free && kick.free) {
      acc += goalShow ? goalShow.pace(owed) : owed;
      catchUp(() => {
        if (goalShow?.holding || !kick.free || breakCard.open) return;
        const skipping = goalShow?.skipping;
        const tap = kick.autoPass();
        const h = kickHuman();
        const inputs = tap !== null && h >= 0 ? humanIn.map((x, i) => (i === h ? { ...x, pass: tap } : x)) : humanIn;
        stepMatchOnce(inputs, true, nowMs);
        if (skipping && !goalShow?.skipping) acc = SIM.dt; // the celebration was run through at once: play starts from here, not half a second on
      });
    } else {
      acc = 0;
    }
    if (match) {
      // the settled meaning of the buttons (hysteresis, see src/sim/mode.ts), never the raw owner: that flickers in a close duel
      for (let h = 0; h < 2; h++) {
        if (!room.isConnected(h)) continue;
        // the taker of a penalty or a free kick shoots: his buttons say so, whatever the ball's owner says (finding 1)
        room.setPossession(h, momentOf(h)?.kind === 'taker' ? 'attack' : (match.control?.modeOf(h) ?? 'attack'));
      }
    }
  } else {
    if (!paused) {
      acc += owed;
      const inputs = readInputs(nowMs);
      catchUp(() => {
        world.step(inputs);
        ballTest?.afterStep(world);
        for (let i = 0; i < 2; i++) {
          const o = world.ball.owner;
          (practiceModes[i] as ModeTracker).update((o < 0 ? 'loose' : o === i ? 'ours' : 'theirs') satisfies Holder);
        }
        stage?.afterStep(world);
        sound?.practice(world, nowMs);
      });
    } else {
      acc = 0;
    }
    for (let i = 0; i < 2; i++) {
      if (!room.isConnected(i)) continue;
      room.setPossession(i, (practiceModes[i] as ModeTracker).mode);
    }
  }
  padFeed.frame(nowMs, padFacts);
  if (!unseen) drawFrame(frameDt);
  sound?.setScene(goalShow?.holding ? 'replay' : 'live');
  sound?.frame(nowMs, { playing: mode === 'match' ? started : front.closed, paused, crowd: mode === 'match' });

  frames++;
  if (nowMs - fpsT >= 500) {
    fps = (frames * 1000) / (nowMs - fpsT);
    frames = 0;
    fpsT = nowMs;
  }
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ boot

/** A small plain summary of a match, for the tests. */
function matchSummary() {
  const m = match;
  if (!m) return null;
  const b = m.world.ball;
  return {
    steps: m.steps,
    state: m.state,
    half: m.half,
    score: [m.score[0], m.score[1]] as [number, number],
    clock: m.clock,
    controlled: m.control?.snapshot() ?? [],
    ball: { x: b.x, y: b.y, z: b.z, owner: b.owner },
    started,
    finished: m.finished,
  };
}

/** Where the ball is on the screen, for the sound: -1 left to 1 right, 0 near to 1 far. */
function ballOnScreen(): { pan: number; far: number } | null {
  const p = stage?.screenPositions(world);
  return p?.ball ? { pan: (2 * p.ball.x) / p.width - 1, far: 1 - p.ball.y / p.height } : null;
}

function boot(): void {
  hud = new MatchHud();
  sound = new GameSound({ lobby: null, place: ballOnScreen }) // [menu] its volumes are in Settings > Sound;
  pauseMenu = new PauseMenu({
    view: (team) => (match as Match).squads.view(team),
    request: (team, slot, bench) => {
      const r = (match as Match).requestSubstitution(team, slot, bench);
      return r.ok ? r : { ok: false, reason: r.reason };
    },
    cancel: (team, slot) => {
      match?.squads.cancel(team, slot);
    },
    close: () => pauseMenu?.close(), // back to the pause screen behind it
  });
  hud.setTeams(teams[0], teams[1]);
  try {
    stage = new Stage($<HTMLCanvasElement>('scene'), mode === 'match' ? matchLooks(teams[0], teams[1]) : PLAYER_LOOKS);
    goalShow = new GoalShow(stage, (m, i, team) => ({ number: i >= 0 ? shirtNumber(m, i) : undefined, team: teams[team].shortName, colour: teams[team].kits.home.main }));
    bodies = mode === 'match' ? teams.map((x) => x.id + x.kits.home.main).join() : 'practice';
  } catch (err) {
    stageError = err instanceof Error ? err.message : String(err);
    console.warn('3D scene could not start, the simulation and the link still run:', stageError);
    showBanner(`3D drawing is not available here (${stageError}). The link and simulation still run.`);
  }
  // [menu] what the menus may ask of this page
  front = new Front(
    {
      startMatch,
      startPractice: () => startPractice(),
      startLesson: (lesson) => startPractice(lesson),
      startBackdrop,
      start: () => (mode === 'match' ? kickOff() : front.close()),
      resume: (by: Source) => {
        const r = holds.person(by, false, performance.now());
        if (r === 'refused') refused();
        applyHolds();
      },
      continueMatch: () => closeBreak(),
      substitutions: (by: 0 | 1) => {
        // the person who pressed it: on the pause screen the one who paused may let the other choose for his own team too
        const seats = match?.control?.seats.length ?? 1;
        const h = breakCard.open ? Math.min(by, seats - 1) : seats > 1 ? by : pauseHuman;
        pauseMenu?.open((match?.control?.seats[h]?.team ?? 0) as 0 | 1);
      },
      retryRoom: () => pairing.retry(),
      phones: () => [0, 1].map((i) => ({ connected: room.isConnected(i), ready: room.isReady(i), dropped: dropped[i] === true, pad: gamepads.isController(i) })) as [PhoneFact, PhoneFact],
      pad: (i) => room.getInput(i),
      phonesInMenu: (on) => {
        phonesMenu = on;
      },
      now: () => ({ playing: backdrop || front?.lesson ? null : mode, match, teams, paused, canSubstitute: started && !!match && !match.finished }),
      fps: () => fps,
      coach: () => momentOf(0),
      stage: () => stage as StageHooks | null,
      uiSound: (kind) => sound?.ui(kind),
      subs: pauseMenu,
      fullscreen: fullscreen.supported ? { active: () => fullscreen.active, toggle: () => void fullscreen.toggle() } : null,
    },
    direct ? 'ready' : 'title',
  );
  front.soundRow(sound.row());
  // [cup] Cup mode plugs into the menus
  cupHud = new CupHud();
  let storage: Storage | null = null;
  try {
    storage = window.localStorage;
  } catch {
    // private browsing: the cup lasts for this visit
  }
  cupMode = new Cup({ teams: allTeams(), match: () => match, changed: () => front.changed(), storage, twoPhones: () => room.isReady(1) });
  front.useCup(cupMode);
  front.boot();
  if (direct && mode === 'match') {
    hud.show(true);
    rebuildMatch();
    front.render();
  }
  // the debug panel sits over the near side of the pitch: it starts hidden (the ` key shows it), except in ?mode=practice
  if (direct && mode === 'practice') $('overlay').classList.remove('hidden');

  gamepads.attach(window);
  fullscreen.resumeOnPress(window);
  window.addEventListener('beforeunload', () => fullscreen.markUnloading());
  window.addEventListener('keydown', (e) => {
    // F: full screen on and off (a key the keyboard controller does not use). Not Cmd+F or Ctrl+F: those are the browser's.
    if (e.code === 'KeyF' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && fullscreen.supported) {
      void fullscreen.toggle();
      e.preventDefault();
      return;
    }
    // The plan says "D", but D is also "move right" on the keyboard controller, so the toggle is the ` key.
    if (e.code === 'Backquote' && !e.repeat) $('overlay').classList.toggle('hidden');
    // [menu] an open menu takes the keys it knows
    if (front.key(e)) {
      e.preventDefault();
      return;
    }
    // V: the match camera's next angle (a key the keyboard controller does not use)
    if (e.code === 'KeyV' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
      switchCamera();
      e.preventDefault();
      return;
    }
    // Escape pauses the game and opens the pause screen
    if (e.code === 'Escape' && !e.repeat) {
      if (paused) computerPause(!holds.paused); // during the count-in Escape pauses again
      else if (live() && !breakCard.open) computerPause(true);
      e.preventDefault();
      return;
    }
    // Enter and Space skip the celebration and the replay (so does a fresh press of any kick button: see `readHumanInputs`)
    if ((e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') && !e.repeat && !paused && goalShow?.skip()) {
      e.preventDefault();
      return;
    }
    if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !e.repeat) {
      if (mode === 'practice') front.close();
      else if (match?.finished) front.skipToResult();
      else kickOff();
    }
  });
  // A hidden tab (another tab, the window minimised) pauses the match; the pause screen is there when it comes back (finding 11).
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden' || !live() || breakCard.open) return;
    holds.hidden();
    applyHolds();
  });
  // the broker frees this page's room code at once, so a reload gets the same code back quickly (finding 2)
  window.addEventListener('pagehide', () => {
    fullscreen.markUnloading();
    keepRoom();
    for (const tr of hostTransports) tr.close();
  });
  // Keyboard play closes the start card too, through readInputs (practice) and readHumanInputs (match).
  setInterval(renderOverlay, 200);
  // The frame loop stops in a hidden tab; the link keepalive must not.
  setInterval(() => room.update(), 250);
  pairing.start();
  requestAnimationFrame(frame);

  (window as unknown as { __game: unknown }).__game = {
    get sim() {
      return world.snapshot();
    },
    controllers: () => [room.info(0), room.info(1)],
    get roomCode() {
      return roomCode;
    },
    get padUrl() {
      return pad;
    },
    get paused() {
      return paused;
    },
    get fps() {
      return fps;
    },
    /** Milliseconds per frame in the movement solvers and pose copies (null while the 3D scene is off). */
    celebration: (i: number) => (stage ? stage.celebrationWeight(i) : 0),
    motion: () => (stage ? stage.motionStats() : null),
    get stageError() {
      return stageError;
    },
    /** [menu] Nothing but the game is on screen. */
    get lobbyHidden() {
      return front.closed;
    },
    /** [cup] Cup mode, for the tests and the screenshots. */
    get cup() {
      return cupMode;
    },
    /** [menu] The front end, for the tests and the screenshots. */
    get front() {
      return front;
    },
    get world() {
      return world;
    },
    /** Where the ball and each active player are on the screen, in pixels (null while the 3D scene is off). For the headless test. */
    screen: () => (stage ? stage.screenPositions(world) : null),
    /** Which way up and right on the screen point on the pitch (the stick follows the camera's angle), for the headless camera check. */
    screenAxes: () => (stage ? stage.screenAxes() : null),
    /** The pass-target marks as the stage drew them on the last frame (null while the 3D scene is off): what the page showed, for the headless test. */
    markers: () => (stage ? stage.markerState() : null),

    // ---- match mode (headless tests and the screenshot tool)
    get mode() {
      return mode;
    },
    get match() {
      return match;
    },
    get started() {
      return started;
    },
    summary: matchSummary,
    kickOff,
    playAgain,
    /** A fresh match with this seed and the lobby's other choices (a test plays several matches without reloading the page and opening more pairing rooms). */
    restart: (seed: number) => {
      manual = true;
      if (mode === 'match') rebuildMatch(seed);
      return matchSummary();
    },
    /** The goal moment as it stands: the phase, the shot on screen and how fast it runs (for the replay sheets). */
    replay: () => goalShow?.state ?? null,
    /** The low camera of a penalty or a free kick, and the aim mark as drawn. */
    setPiece: () => stage?.setPieceState() ?? null,
    /** The state of the sound (blocked, running, which files arrived). */
    sound: () => sound?.state() ?? null,
    /** Who is drawn: the realistic players or the classic ones (src/render/players.ts). */
    get players() {
      return stage?.players ?? null;
    },
    /** The text of the match display, as shown. */
    hudText: () => document.getElementById('hud')?.textContent ?? '',
    get manual() {
      return manual;
    },
    set manual(v: boolean) {
      goalShow?.cancel();
      manual = v;
      acc = 0;
      kick.clear();
      if (breakCard.open) closeBreak();
    },
    /** Why the match is held, the kick-off wait and the break card, for the tests. */
    get holds() {
      return { reasons: holds.reasons.map((h) => ({ ...h })), stopped: holds.stopped, count: holds.count(performance.now()), kickWaiting: kick.waiting?.human ?? -1, kickPending: kick.pending, breakOpen: breakCard.open };
    },
    /**
     * Moves a match by `n` simulation steps with the inputs the page reads now (the keyboard, a phone), read once, as a frame does.
     * Used with `manual = true` so a headless browser, slower than real time, plays a match step for step. `feed: false` skips the
     * movement solvers (to run far ahead quickly); `draw` draws that many frames afterwards (a big frame time, so the camera settles).
     */
    advance: (n: number, opts: { feed?: boolean; draw?: number; dt?: number } = {}) => {
      const now = performance.now();
      gamepads.poll(now);
      if (mode === 'match' && match) {
        if (!started && n > 0) kickOff();
        const inputs = readHumanInputs(now);
        for (let i = 0; i < n && !match.finished; i++) stepMatchOnce(inputs, opts.feed !== false, now);
        hud.update(match, now, teams);
      } else {
        const inputs = readInputs(now);
        for (let i = 0; i < n; i++) {
          world.step(inputs);
          ballTest?.afterStep(world);
          if (opts.feed !== false) stage?.afterStep(world);
        }
      }
      for (let i = 0; i < (opts.draw ?? 0); i++) drawFrame(opts.dt ?? 0.25);
      return matchSummary();
    },
  };
}

// ?bench=1, ?bench=all or ?bench=api: the speed test (src/host/bench.ts) runs instead of the lobby. It loads only with this parameter.
if (params.has('bench')) void import('./bench').then((m) => m.startBench(params));
else boot();
