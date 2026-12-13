/**
 * The computer page: lobby with QR, the room, the simulation loop, the scene, the debug overlay.
 */
import qrcode from 'qrcode-generator';
import { GameSound } from '../audio';
import { AWAY_TEST, HOME_TEST, teamById } from '../data/teams';
import { KeyboardController } from '../input/keyboard';
import { BTN, padUrl } from '../net/protocol';
import type { PadState } from '../net/protocol';
import { Room } from '../net/room';
import type { ControllerInfo } from '../net/room';
import { PeerHostTransport } from '../net/transport';
import { PLAYER_LOOKS, matchLooks, resolveKits } from '../render/kits';
import { GoalShow } from '../render/replay';
import { Stage } from '../render/stage';
import { DIFFICULTIES, type Difficulty } from '../sim/ai';
import { SIM } from '../sim/config';
import { inputFromPad } from '../sim/input';
import { HALF_MINUTES_OPTIONS, Match, type HalfMinutes } from '../sim/match';
import { ModeTracker, type Holder } from '../sim/mode';
import type { SimInput } from '../sim/world';
import { NO_INPUT, World } from '../sim/world';
import { BallTest } from './balltest';
import { MatchHud } from './hud';
import { PadNav, PauseMenu, type PauseKey } from './pause';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

// ------------------------------------------------------------------ state

/**
 * Two modes. "match" (the default): 11 against 11 on a `Match`; the first phone (or the keyboard, with no phone) plays the home
 * team (blue), a second phone the away team (red), and the computer plays the side nobody plays. "practice": the empty pitch with
 * the two controllers, exactly as before. Chosen in the lobby or by the address: ?mode=practice or ?mode=match. For the tests the
 * address also takes ?seed=N (the match's seed), ?kickoff=0|1 (the team that kicks off), ?half=3|5|8 and ?difficulty=easy|normal|hard|legend.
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
/** `?ball=curl|dip|chip|plain`: practice with the ball in front of the goal and a choice of shots (src/host/balltest.ts). */
const ballTest = params.has('ball') ? new BallTest(params.get('ball')) : null;
let halfMinutes: HalfMinutes = (HALF_MINUTES_OPTIONS as readonly number[]).includes(intParam('half') ?? -1) ? (intParam('half') as HalfMinutes) : 5;
let difficulty: Difficulty = (DIFFICULTIES as readonly string[]).includes(params.get('difficulty') ?? '') ? (params.get('difficulty') as Difficulty) : 'normal';
const urlSeed = intParam('seed');
const urlKickoff = intParam('kickoff') === 0 ? 0 : intParam('kickoff') === 1 ? 1 : null;
/** The two teams of the match: the test teams unless the address says `?home=brazil&away=prompt-united` (any of the eight, by id). */
const HOME_TEAM = teamById(params.get('home') ?? '') ?? HOME_TEST;
const AWAY_TEAM = teamById(params.get('away') ?? '') ?? AWAY_TEST;
const TEAMS = [HOME_TEAM, AWAY_TEAM] as const;
/** What each side wears today: the away team changes when its first kit clashes. */
const worn = resolveKits(HOME_TEAM, AWAY_TEAM);
const KITS = [worn.home, worn.away] as const;

const keyboard = new KeyboardController();
keyboard.attach();
let world = new World();
let match: Match | null = null;
/** A match has been kicked off (the lobby is closed). The match does not run before that: the clock counts every step. */
let started = false;
/** Test hook: the page stops running and drawing by itself and moves only when `__game.advance` says so. */
let manual = false;
/** The match is held (half-time) until this time (ms). */
let holdUntil = 0;
let paused = false;
/** The pause menu (Milestone 4, step 6): substitutions. Open while a person has paused a match; the human who paused it (0 or 1) drives it. */
let pauseMenu: PauseMenu | null = null;
let pauseHuman = 0;
const padNav = [new PadNav(), new PadNav()];
let lobbyHidden = false;
let roomCode = '';
let pad = '';
let stage: Stage | null = null;
let sound: GameSound | null = null;
let stageError = '';
/** The celebration and the replay after a goal (null while the 3D scene is off). */
let goalShow: GoalShow | null = null;
let fps = 0;
const dropped = [false, false];
let hud: MatchHud;
/** Full time was reached at this time (ms), for the pause before a kick button on the phone counts as "play again". */
let fullTimeAt = 0;
const prevKick = [false, false];
/** Practice mode: the settled meaning of each controller's buttons (match mode has it in `match.control`). */
const practiceModes = [new ModeTracker(), new ModeTracker()];

const room = new Room(
  {
    onJoin: (player, reconnect) => {
      dropped[player] = false;
      if (reconnect && paused) {
        paused = false;
        pauseMenu?.close();
        room.broadcastPause(false);
        hud.say('', 0, performance.now());
      }
      if (mode === 'match' && !started) rebuildMatchIfSeatsChanged();
      else if (mode === 'match' && player === 1 && match && match.control && match.control.seats.length < 2) hud.say('Player 2 joins at the next match', 4000, performance.now());
      renderPills();
    },
    onDrop: (player) => {
      dropped[player] = true;
      // a match waits for a phone that has a team: paused until it comes back
      if (mode === 'match' && started && match && !match.finished && match.control && player < match.control.seats.length && !paused) {
        paused = true;
        room.broadcastPause(true);
        hud.say(`Player ${player + 1} dropped. Paused until the phone is back`, 60000, performance.now());
      }
      if (mode === 'match' && !started) rebuildMatchIfSeatsChanged();
      renderPills();
    },
    onFeint: (player, dir) => {
      if (goalShow?.holding) return; // a swipe during the replay is not kept for the kick-off
      if (mode === 'match') {
        const idx = match?.controlled(player) ?? -1;
        if (idx >= 0) world.feint(idx, dir);
      } else world.feint(player, dir);
    },
    onPause: (player) => setPaused(!paused, player),
    onCalibrated: () => renderPills(),
  },
  () => performance.now(),
);

/**
 * Pauses or resumes the match (the phone's Pause button, or Escape on the computer). A person's pause during a match also opens the pause
 * menu for his team: substitutions, queued for the next stoppage. A pause the page makes by itself (a phone dropped) shows no menu.
 */
function setPaused(on: boolean, human = 0): void {
  paused = on;
  room.broadcastPause(paused);
  if (!on) {
    pauseMenu?.close();
    padNav[0]?.reset();
    padNav[1]?.reset();
    return;
  }
  if (mode === 'match' && started && match && !match.finished && pauseMenu) {
    pauseHuman = Math.min(human, Math.max(0, (match.control?.seats.length ?? 1) - 1));
    const seat = match.control?.seats[pauseHuman];
    pauseMenu.open(seat ? (seat.team as 0 | 1) : 0);
    const st = room.isConnected(pauseHuman) ? room.getInput(pauseHuman) : null;
    padNav[pauseHuman]?.reset(st ? st.buttons : 0);
  }
}

// ------------------------------------------------------------------ lobby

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

function renderQr(url: string): void {
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  $('qr').innerHTML = qr.createSvgTag({ cellSize: 6, margin: 0, scalable: true });
}

function pillText(i: number, info: ControllerInfo): { text: string; cls: 'on' | 'drop' | '' } {
  const team = mode === 'match' ? ` (${TEAMS[i]?.shortName})` : '';
  if (info.connected) return { text: `Player ${i + 1}${team} connected`, cls: 'on' };
  if (dropped[i]) return { text: `Player ${i + 1}${team} dropped, waiting to reconnect`, cls: 'drop' };
  return { text: `Player ${i + 1}${team}: waiting`, cls: '' };
}

function renderPills(): void {
  for (let i = 0; i < 2; i++) {
    const el = $(`pill${i}`);
    const { text, cls } = pillText(i, room.info(i));
    el.classList.remove('on', 'drop');
    el.textContent = text;
    if (cls) el.classList.add(cls);
  }
}

/** The lobby's buttons show the current mode and match options. */
function renderLobbyChoices(): void {
  for (const b of document.querySelectorAll<HTMLButtonElement>('#modeSeg button')) b.classList.toggle('on', b.dataset.mode === mode);
  for (const b of document.querySelectorAll<HTMLButtonElement>('#halfSeg button')) b.classList.toggle('on', Number(b.dataset.half) === halfMinutes);
  for (const b of document.querySelectorAll<HTMLButtonElement>('#diffSeg button')) b.classList.toggle('on', b.dataset.diff === difficulty);
  $('matchOpts').classList.toggle('hidden', mode !== 'match');
  $('kickoff').classList.toggle('hidden', mode !== 'match');
  $('kickoffHint').classList.toggle('hidden', mode !== 'match');
  $('lobby').classList.toggle('hidden', lobbyHidden);
}

async function startRoom(): Promise<void> {
  const transport = new PeerHostTransport();
  transport.onLink = (link) => room.handleLink(link);
  transport.onError = (m) => showBanner(m);
  try {
    roomCode = await transport.open();
    pad = padUrl(padOrigin(), roomCode, import.meta.env.BASE_URL);
    $('roomCode').textContent = roomCode;
    $('padUrl').textContent = pad;
    renderQr(pad);
    showBanner(null);
  } catch (err) {
    $('roomCode').textContent = '----';
    showBanner(`Pairing is not available: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// ------------------------------------------------------------------ the match

/** The humans of a match: the home team always; the away team too when a second phone has joined. */
function seatsNow(): { team: 0 | 1 }[] {
  return room.isReserved(1) ? [{ team: 0 }, { team: 1 }] : [{ team: 0 }];
}

/** A fresh match from the lobby's choices. The seed is the address's, or a new one each time (the host page may use a clock; the simulation never does). */
function rebuildMatch(seedOverride?: number): void {
  goalShow?.cancel();
  const seed = seedOverride ?? urlSeed ?? 1 + Math.floor(Math.random() * 0x7ffffffe);
  match = new Match(HOME_TEAM, AWAY_TEAM, {
    seed,
    halfMinutes,
    difficulty,
    addedTime: true,
    computerSubs: true,
    humans: seatsNow(),
    ...(urlKickoff !== null ? { kickoffTeam: urlKickoff } : {}),
  });
  world = match.world;
  sound?.watch(match);
  started = false;
  holdUntil = 0;
  fullTimeAt = 0;
  prevKick[0] = prevKick[1] = false;
  refSeen = 0;
  subsSeen = 0;
  refKeys.length = 0;
  pauseMenu?.close();
  hud.hideResult();
  hud.say('', 0, 0);
  stage?.afterStep(world, true); // the 22 bodies stand at the kick-off before the first step
}

function rebuildMatchIfSeatsChanged(): void {
  if (mode !== 'match' || started) return;
  const had = match?.control?.seats.length ?? 0;
  if (had !== seatsNow().length) rebuildMatch();
}

/** Switch between the two modes (the lobby buttons; the address picks the first one). */
function setMode(next: Mode): void {
  if (next === mode && (next === 'practice' || match)) return;
  goalShow?.cancel();
  mode = next;
  ballTest?.show(mode === 'practice');
  const url = new URL(location.href);
  url.searchParams.set('mode', mode);
  history.replaceState(null, '', url);
  paused = false;
  pauseMenu?.close();
  acc = 0;
  if (mode === 'match') {
    stage?.setPlayers(matchLooks(HOME_TEAM, AWAY_TEAM));
    lobbyHidden = false;
    $('overlay').classList.add('hidden');
    hud.setTeams(HOME_TEAM, AWAY_TEAM);
    hud.show(true);
    rebuildMatch();
  } else {
    stage?.setPlayers(PLAYER_LOOKS);
    match = null;
    world = new World();
    started = false;
    lobbyHidden = false;
    hud.show(false);
  }
  renderLobbyChoices();
  renderPills();
}

function kickOff(): void {
  if (mode !== 'match' || started || !match) return;
  started = true;
  lobbyHidden = true;
  acc = 0;
  $('lobby').classList.add('hidden');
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
  return m.squads.playerOf(index)?.number ?? TEAMS[m.teamOf(index)].players[index % 11]?.number;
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
      if (first) hud.say('Offside', 2000, now, { priority: 1 });
    } else if (e.card === 'yellow' || e.card === 'red') {
      hud.say(e.card === 'red' ? 'Red card' : 'Yellow card', 2600, now, { priority: 1, card: e.card, number: shirtNumber(m, e.tackler) });
    } else if (e.advantage === 'played') hud.say('Advantage', 2000, now, { priority: 1 });
    else if (first || e.advantage === 'calledBack') hud.say('Foul', 2000, now, { priority: 1 });
  }
  refSeen = m.refEvents.length;
  const r = m.lastEvents.restart;
  if (r === 'throwIn') hud.say('Throw-in', 1800, now, { priority: 0 });
  else if (r === 'corner') hud.say('Corner', 1800, now, { priority: 0 });
  else if (r === 'goalKick') hud.say('Goal kick', 1800, now, { priority: 0 });
}

/** One simulation step of the match, and what the page does about what happened on it. */
function stepMatchOnce(inputs: (SimInput | null)[], feed: boolean, now: number): void {
  const m = match;
  if (!m || m.finished) return;
  m.step([], inputs);
  sound?.step(m, now);
  const ev = m.lastEvents;
  if (feed) stage?.afterStep(m.world, ev.restart === 'kickoff');
  // after a goal: the celebration, then the replay with the match held. Messages that belong to the kick-off wait for it (`afterReplay`)
  if (!manual) goalShow?.stepped(m);
  const afterReplay = (then: () => void): void => (goalShow ? goalShow.after(then) : then());
  refereeCaptions(m, now);
  while (subsSeen < m.squads.book.made.length) {
    const c = m.squads.book.made[subsSeen++]!;
    const on = TEAMS[c.team].players[c.bench]?.number;
    const off = TEAMS[c.team].players[c.off]?.number;
    afterReplay(() => hud.say(`Substitution ${TEAMS[c.team].shortName}: #${on ?? '?'} on for #${off ?? '?'}`, 3000, performance.now(), { priority: 1 }));
  }
  if (ev.goal >= 0) hud.say(`Goal ${TEAMS[ev.goal === 1 ? 1 : 0].shortName}`, 3500, now);
  if (ev.halfTime) {
    afterReplay(() => {
      const t = performance.now();
      hud.say('Half time. The sides change ends', 3500, t);
      holdUntil = t + 2500;
    });
  }
  if (ev.fullTime) {
    afterReplay(() => {
      fullTimeAt = performance.now();
      hud.say('Full time', 0, fullTimeAt);
    });
  }
}

// ------------------------------------------------------------------ inputs

function keyboardSlot(): number {
  for (let i = 0; i < 2; i++) if (!room.isReserved(i)) return i;
  return -1;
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
    if (room.isConnected(i)) state = room.getInput(i);
    else if (i === kbSlot) state = keyboard.read(now);
    out.push(padToSim(state));
    if (!lobbyHidden && state && (Math.abs(state.stickX) > 25 || Math.abs(state.stickY) > 25)) {
      lobbyHidden = true;
      $('lobby').classList.add('hidden');
    }
  }
  return out;
}

const KICKS = BTN.pass | BTN.shoot | BTN.through | BTN.long;

/**
 * Match mode: the inputs of the humans. Human 1 (home) is the first phone, or the keyboard when no phone is connected for it;
 * human 2 (away) is the second phone. A human with no controller does nothing (his player stands). Moving a stick closes the
 * lobby and kicks off, as in practice; at full time a kick button on a phone plays again.
 */
function readHumanInputs(now: number): SimInput[] {
  const seats = match?.control?.seats.length ?? 1;
  const out: SimInput[] = [];
  for (let h = 0; h < seats; h++) {
    let state: PadState | null = null;
    if (room.isConnected(h)) state = room.getInput(h);
    else if (h === 0) state = keyboard.read(now);
    if (state && goalShow) state = { ...state, buttons: (state.buttons & ~KICKS) | goalShow.buttons(room.isConnected(h) ? h : 2, state.buttons & KICKS, paused) };
    const input = state ? inputFromPad(state) : { ...NO_INPUT };
    out.push(input);
    if (!started && state && (Math.abs(state.stickX) > 25 || Math.abs(state.stickY) > 25)) kickOff();
    const kick = !!state && (state.buttons & (BTN.pass | BTN.shoot | BTN.through | BTN.long)) !== 0;
    if (match?.finished && !goalShow?.active && kick && !prevKick[h] && now - fullTimeAt > 1500 && room.isConnected(h)) playAgain();
    prevKick[h] = kick;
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
      if (!goalShow.holding) hud.update(match, performance.now(), [HOME_TEAM, AWAY_TEAM]);
      return;
    }
    stage?.draw(world, frameDt, {
      controlled: (match.control?.snapshot() ?? []) as readonly number[],
      passTargets: Array.from({ length: seats }, (_, h) => match!.passPreview(h)),
    });
    hud.update(match, performance.now(), [HOME_TEAM, AWAY_TEAM]);
  } else {
    stage?.draw(world, frameDt);
  }
}

function frame(nowMs: number): void {
  const realDt = (nowMs - last) / 1000;
  /** The drawing's delta stays short (camera easing, animation); the simulation gets the real one, bounded by MAX_CATCH_UP. */
  const frameDt = Math.min(0.1, realDt);
  const owed = Math.min(MAX_CATCH_UP, realDt);
  if (realDt > MAX_CATCH_UP && realDt <= STALL && !paused && (mode !== 'match' || started)) noteBehind(realDt - MAX_CATCH_UP);
  last = nowMs;
  room.update();
  if (manual) {
    // a test drives the page (`__game.advance`), so the page neither steps nor draws by itself
    requestAnimationFrame(frame);
    return;
  }
  if (mode === 'match') {
    // the keyboard or a phone's stick closes the lobby and kicks off; nothing runs before that, and not while paused or held
    const humanIn = readHumanInputs(nowMs);
    if (paused && pauseMenu?.isOpen && room.isConnected(pauseHuman)) {
      // the phone's stick and Pass drive the pause menu (Shoot goes back)
      const st = room.getInput(pauseHuman);
      if (st) for (const k of (padNav[pauseHuman] as PadNav).read(st.stickX, st.stickY, st.buttons, nowMs)) pauseMenu.key(k);
    }
    if (started && !paused && nowMs >= holdUntil && !goalShow?.holding) {
      acc += goalShow ? goalShow.pace(owed) : owed;
      catchUp(() => {
        if (goalShow?.holding) return;
        const skipping = goalShow?.skipping;
        stepMatchOnce(humanIn, true, nowMs);
        if (skipping && !goalShow?.skipping) acc = SIM.dt; // the celebration was run through at once: play starts from here, not half a second on
      });
    } else {
      acc = 0;
    }
    if (match) {
      // the settled meaning of the buttons (hysteresis, see src/sim/mode.ts), never the raw owner: that flickers in a close duel
      for (let h = 0; h < 2; h++) {
        if (!room.isConnected(h)) continue;
        room.setPossession(h, match.control?.modeOf(h) ?? 'attack');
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
  drawFrame(frameDt);
  sound?.setScene(goalShow?.holding ? 'replay' : 'live');
  sound?.frame(nowMs, { playing: mode === 'match' ? started : lobbyHidden, paused, crowd: mode === 'match' });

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
  sound = new GameSound({ lobby: document.getElementById('soundRow'), place: ballOnScreen });
  pauseMenu = new PauseMenu({
    view: (team) => (match as Match).squads.view(team),
    request: (team, slot, bench) => {
      const r = (match as Match).requestSubstitution(team, slot, bench);
      return r.ok ? r : { ok: false, reason: r.reason };
    },
    cancel: (team, slot) => {
      match?.squads.cancel(team, slot);
    },
    close: () => setPaused(false),
    footer: sound.row(),
  });
  hud.setTeams(HOME_TEAM, AWAY_TEAM);
  try {
    stage = new Stage($<HTMLCanvasElement>('scene'), mode === 'match' ? matchLooks(HOME_TEAM, AWAY_TEAM) : PLAYER_LOOKS);
    goalShow = new GoalShow(stage, (m, i, team) => ({ number: i >= 0 ? shirtNumber(m, i) : undefined, team: TEAMS[team].shortName, colour: KITS[team].main }));
  } catch (err) {
    stageError = err instanceof Error ? err.message : String(err);
    console.warn('3D scene could not start, the simulation and the link still run:', stageError);
    showBanner(`3D drawing is not available here (${stageError}). The link and simulation still run.`);
  }
  if (mode === 'match') {
    hud.show(true);
    rebuildMatch();
    // the debug panel sits over the near side of the pitch: in a match it starts hidden (the ` key shows it)
    $('overlay').classList.add('hidden');
  }

  window.addEventListener('keydown', (e) => {
    // The plan says "D", but D is also "move right" on the keyboard controller, so the toggle is the ` key.
    if (e.code === 'Backquote' && !e.repeat) $('overlay').classList.toggle('hidden');
    // Escape pauses the match and opens the substitutions menu (match mode, after kick-off); with the menu open the arrows, Enter and Escape drive it
    if (e.code === 'Escape' && !e.repeat) {
      if (pauseMenu?.isOpen) pauseMenu.key('back');
      else if (paused) setPaused(false);
      else if (mode === 'match' && started && match && !match.finished) setPaused(true, 0);
      e.preventDefault();
      return;
    }
    if (pauseMenu?.isOpen) {
      const keys: Record<string, PauseKey> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'confirm', NumpadEnter: 'confirm' };
      const k = keys[e.code];
      if (k) {
        if (!e.repeat || k === 'up' || k === 'down') pauseMenu.key(k);
        e.preventDefault();
        return;
      }
    }
    // Enter and Space skip the celebration and the replay (so does a fresh press of any kick button: see `readHumanInputs`)
    if ((e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') && !e.repeat && !paused && goalShow?.skip()) {
      e.preventDefault();
      return;
    }
    if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !e.repeat && mode === 'match') {
      if (match?.finished) playAgain();
      else kickOff();
    }
  });
  for (const b of document.querySelectorAll<HTMLButtonElement>('#modeSeg button')) b.addEventListener('click', () => setMode(b.dataset.mode === 'practice' ? 'practice' : 'match'));
  for (const b of document.querySelectorAll<HTMLButtonElement>('#halfSeg button'))
    b.addEventListener('click', () => {
      halfMinutes = Number(b.dataset.half) as HalfMinutes;
      renderLobbyChoices();
      if (mode === 'match' && !started) rebuildMatch();
    });
  for (const b of document.querySelectorAll<HTMLButtonElement>('#diffSeg button'))
    b.addEventListener('click', () => {
      difficulty = (b.dataset.diff ?? 'normal') as Difficulty;
      renderLobbyChoices();
      if (mode === 'match' && !started) rebuildMatch();
    });
  $('kickoff').addEventListener('click', kickOff);
  $('playAgain').addEventListener('click', playAgain);
  // Keyboard play hides the lobby too, through readInputs (practice) and readHumanInputs (match).
  renderLobbyChoices();
  renderPills();
  setInterval(renderOverlay, 200);
  // The frame loop stops in a hidden tab; the link keepalive must not.
  setInterval(() => room.update(), 250);
  void startRoom();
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
    get lobbyHidden() {
      return lobbyHidden;
    },
    get world() {
      return world;
    },
    /** Where the ball and each active player are on the screen, in pixels (null while the 3D scene is off). For the headless test. */
    screen: () => (stage ? stage.screenPositions(world) : null),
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
    /** The state of the sound (blocked, running, which files arrived). */
    sound: () => sound?.state() ?? null,
    /** The text of the match display, as shown. */
    hudText: () => document.getElementById('hud')?.textContent ?? '',
    get manual() {
      return manual;
    },
    set manual(v: boolean) {
      goalShow?.cancel();
      manual = v;
      acc = 0;
    },
    /**
     * Moves a match by `n` simulation steps with the inputs the page reads now (the keyboard, a phone), read once, as a frame does.
     * Used with `manual = true` so a headless browser, slower than real time, plays a match step for step. `feed: false` skips the
     * movement solvers (to run far ahead quickly); `draw` draws that many frames afterwards (a big frame time, so the camera settles).
     */
    advance: (n: number, opts: { feed?: boolean; draw?: number } = {}) => {
      const now = performance.now();
      if (mode === 'match' && match) {
        if (!started && n > 0) kickOff();
        const inputs = readHumanInputs(now);
        for (let i = 0; i < n && !match.finished; i++) stepMatchOnce(inputs, opts.feed !== false, now);
        hud.update(match, now, [HOME_TEAM, AWAY_TEAM]);
      } else {
        const inputs = readInputs(now);
        for (let i = 0; i < n; i++) {
          world.step(inputs);
          ballTest?.afterStep(world);
          if (opts.feed !== false) stage?.afterStep(world);
        }
      }
      for (let i = 0; i < (opts.draw ?? 0); i++) drawFrame(0.25);
      return matchSummary();
    },
  };
}

// ?bench=1, ?bench=all or ?bench=api: the speed test (src/host/bench.ts) runs instead of the lobby. It loads only with this parameter.
if (params.has('bench')) void import('./bench').then((m) => m.startBench(params));
else boot();
