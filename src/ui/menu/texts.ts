/**
 * Every word of the menus, the match display and the lesson, in one place, in two languages. `en` is the source: the type `Texts` is its
 * shape, and `ar` (texts-ar.ts) must fill every place of it (a test checks keys, function arities and list lengths, that every Arabic text has
 * Arabic letters, no long dash, and that what is sent to a phone fits the link's limits).
 *
 * `t` is a live binding: `useLang` points it at the language in use, so a screen drawn after the change shows the new words and nothing is
 * kept from before. Never keep a piece of `t` in a constant at the top of a module (it would stay in the language it was loaded in).
 *
 * Team names, player names and the name of the game are not here: they stay as they are in both languages.
 */
import { AIM_TEXT } from '../../render/aim-mark';
import { setCurrentLang, type Lang } from '../lang';
import { useCupLang } from './cup-texts';
import { useLinkLang } from './link-texts';
import { ar } from './texts-ar';

export const en = {
  title: { press: 'Press any key' },
  connect: {
    heading: 'Your phone is the controller',
    steps: ['Point your phone camera at the code', 'Tap Play, then hold it sideways'],
    code: 'Room code',
    player: (n: number) => `Player ${n}`,
    waiting: 'Waiting for a phone',
    waitingTwo: 'For a friend, same code',
    almost: 'Linked. Tap Ready on the phone',
    in: 'You are in!',
    dropped: 'Lost. Open the page on the phone again',
    keyboard: 'Play with the keyboard',
    go: 'Let’s play',
    retry: 'Try again',
    searching: 'Getting your room code',
    slowHead: 'No room code yet',
    slow: 'The free service that links phones is not answering. We keep trying. The keyboard works right now.',
    /** The address to type when the camera will not scan: the pad page, short. */
    orType: 'No camera? Open',
    andCode: 'and type the code',
  },
  welcome: {
    heading: 'First time here?',
    body: 'Run, pass, shoot and tackle. It takes about half a minute.',
    learn: 'Show me how',
    slash: 'Before the slash: you have the ball. After it: they have it.',
    skip: 'Skip',
  },
  main: {
    quick: 'Quick match',
    exhibition: 'Exhibition',
    exhibitionLine: 'Choose both teams. Play the computer, or a friend with a second phone.',
    cup: 'Cup',
    cupLine: 'Eight teams, three matches, one trophy.',
    cupOn: (round: string) => `Cup in progress: ${round}`,
    practice: 'Practice',
    practiceLine: 'An empty pitch, a ball and no pressure.',
    versus: (a: string, b: string) => `${a} v ${b}`,
    quickLine: (half: string, difficulty: string) => `${half} minute halves, ${difficulty}`,
    phones: 'Phones',
    controls: 'Controls',
    settings: 'Settings',
    credits: 'Credits',
  },
  credits: {
    heading: 'Credits',
    made: 'Shoot Habibi 2026 is a free, open source game by Zaid Fouad, built with Claude Code.',
    back: 'Back',
    short: 'Crowd recording by Work With Sounds / Torsten Nilsson, CC BY 4.0, edited',
    /** The list, with the words that carry a link passed in (`rec`, `licence`, `notes`, `github`). The crowd credit keeps the licence and the word "edited". */
    crowd: 'Stadium crowd',
    crowdBody: (rec: string, licence: string) => `Includes ${rec} by Work With Sounds / Torsten Nilsson, ${licence}, edited.`,
    recording: 'a recording',
    others: 'Other sounds',
    othersBody: (notes: string) => `Public domain recordings, listed one by one in ${notes}. Kicks, post and net are made in code.`,
    notes: 'the sound notes',
    lettering: 'Lettering',
    letteringBody: 'Lalezar and Rubik, SIL Open Font License 1.1.',
    posters: 'Posters',
    postersBody: 'Made for this game with an image model, then edited. Everyone in them is invented.',
    code: 'Code',
    codeBody: (github: string) => `${github}, MIT licence. Built with three.js, PeerJS and Vite.`,
    github: 'Open on GitHub',
  },
  cup: {
    heading: 'Cup',
    soon: 'Coming next',
    body: 'Pick one of eight teams and win three matches in a row: quarter-final, semi-final, final. A draw goes to penalties. The cup is being polished.',
  },
  teams: {
    yours: 'Your team',
    theirs: 'Opponent',
    player: (n: number) => `Player ${n}`,
    attack: 'Attack',
    midfield: 'Midfield',
    defence: 'Defence',
    ready: 'Ready',
    /** Said of a team whose file has no line of its own, from its three bars. */
    lines: { attack: 'Best going forward.', midfield: 'Strongest in midfield.', defence: 'Hard to score against.' },
  },
  /** The one-line description of each team, by its id, where the language differs from the team file's own (English). */
  teamLines: {} as Readonly<Record<string, string>>,
  setup: {
    heading: 'Match settings',
    half: 'Half length',
    minutes: (n: string) => `${n} min`,
    difficulty: 'Computer',
    kit: 'Your kit',
    home: 'Home',
    away: 'Away',
    lineup: 'Line-up',
    kickOff: 'Kick off',
    levels: { easy: 'Easy', normal: 'Normal', hard: 'Hard', legend: 'Legend' },
    /** True to src/sim/ai/tuning.ts: difficulty changes thinking time, options seen and reactions, never speed or strength. */
    lines: {
      easy: 'Thinks slowly, sees few passes and is late to tackle.',
      normal: 'Takes half a second to decide and misses some chances.',
      hard: 'Decides fast, sees most passes and tackles early.',
      legend: 'Decides at once and rarely picks the wrong pass.',
    },
    fair: 'It never runs faster than you on any level.',
  },
  lineup: { heading: 'Line-up', bench: 'Bench', back: 'Back' },
  settings: {
    heading: 'Settings',
    tabs: { match: 'Match', controls: 'Controls', picture: 'Picture', sound: 'Sound', access: 'Accessibility' },
    /** The same in both languages, so a player who landed in the wrong one can find it. */
    language: 'Language · اللغة',
    langNames: { en: 'English', ar: 'العربية' },
    graphicsLevels: { Auto: 'Auto', Low: 'Low', Medium: 'Medium', High: 'High', Ultra: 'Ultra' },
    nextMatch: 'These count from the next match.',
    on: 'On',
    off: 'Off',
    hints: 'Button reminder in matches',
    seeControls: 'See all the buttons',
    lesson: 'Play the lesson again',
    tilt: 'Tilt sensitivity is on the phone itself: tap the gear while you play.',
    graphics: 'Graphics',
    graphicsAuto: 'Auto finds the best picture this computer draws smoothly.',
    graphicsAutoNow: (level: string) => `Auto finds the best picture this computer draws smoothly. Now: ${level}.`,
    players: 'Players',
    playerKinds: { realistic: 'Realistic', classic: 'Classic (lighter)' },
    zoom: 'Zoom',
    zooms: { near: 'Near', normal: 'Normal', far: 'Far' },
    camera: 'Camera',
    cameras: { tv: 'TV', close: 'TV Close', wide: 'Wide', high: 'High', end: 'End to End' },
    showFps: 'Show frame rate',
    bench: 'Test this computer’s speed',
    benchLine: 'Plays a short fixed match and shows the numbers. Nothing is sent anywhere.',
    soundNone: 'There is no sound on this computer.',
    soundKey: 'The M key switches all sound off and on at any time.',
    sounds: { on: 'Sound', volumes: ['Crowd', 'Match: kicks, whistle, net'] },
    reducedMotion: 'Less movement in menus',
    safeMarkers: 'Markers for colour blindness',
    safeMarkersLine: 'Player 1 light blue, Player 2 orange.',
    bigHud: 'Larger score and clock',
    done: 'Done',
  },
  controls: {
    heading: 'Controls',
    attack: 'You have the ball',
    defence: 'They have the ball',
    phone: 'Phone',
    keyboard: 'Keyboard',
    attacking: 'Attacking',
    defending: 'Defending',
    tackleTap: 'Tackle (tap)',
    slideHold: 'Slide (hold)',
    stick: 'Stick',
    stickSay: 'Run. Push a little to walk with the ball close',
    sprintShort: 'Tilt to sprint',
    sprintKeys: 'Hold to sprint',
    closeSay: 'Hold to keep the ball close',
    feintSay: 'Twist the phone quickly',
    sprintTilt: 'Lay the phone flatter (no tilt: the Sprint button)',
    pauseSay: 'The pause button at the top',
    camera: 'Camera angle',
    cameraSay: 'Goes round TV, TV Close, Wide, High and End to End',
    recentre: 'Re-centre',
    recentreSay: 'Hold it the way you play: that is "no tilt"',
    dual: 'The four buttons change meaning when the ball changes hands.',
    helpHold: 'Hold: your keeper comes out',
    pass: 'Pass', shoot: 'Shoot', through: 'Through', long: 'Long',
    press: 'Press', tackle: 'Tackle', switch: 'Switch', help: 'Help',
    say: {
      pass: 'To the teammate you point at', shoot: 'Hold for power, let go to strike', through: 'Into space ahead of a runner', long: 'High and far',
      press: 'Hold to chase the ball', tackle: 'Slide in and win it', switch: 'Take the player nearest the ball', help: 'A teammate closes in too. Hold it half a second and your keeper comes off his line',
    },
    move: 'Run',
    moveSay: 'Push a little to walk with the ball close',
    sprint: 'Sprint',
    sprintPhone: 'Lay the phone flatter',
    feint: 'Step-over',
    feintPhone: 'Twist the phone quickly',
    close: 'Close control',
    pause: 'Pause',
    lesson: 'Play the lesson',
    back: 'Back',
  },
  lesson: {
    skip: 'Skip the lesson',
    skipPhone: 'Pause on the phone skips',
    run: { head: 'Run to the ball', phone: 'Push the stick. Lay the phone flatter to sprint.', keyboard: 'Hold D to run right. Add Shift to sprint.' },
    runSprint: { head: 'Now sprint with it', phone: 'Keep the stick pushed and lay the phone flatter.', keyboard: 'Hold D and Shift together.' },
    pass: { head: 'Pass to your teammate', phone: 'Point the stick at him and tap Pass.', keyboard: 'Hold D towards him and tap J.' },
    shoot: { head: 'Shoot!', phone: 'Point at the goal, hold Shoot, let go.', keyboard: 'Hold D, hold K for a moment, let go.' },
    tackle: { head: 'Win it back', phone: 'Run at him and press Tackle. It is the Shoot button.', keyboard: 'Run at him with D and press K.' },
    tackleMiss: { head: 'Closer!', phone: 'Run right up to him, then tap Tackle.', keyboard: 'Run right up to him with D, then tap K.' },
    good: ['Yes, habibi!', 'Nice ball!', 'What a strike!', 'It’s yours!'],
    doneHead: 'You know how to play',
    doneBody: 'The four buttons change when you lose the ball. Hold Help and your keeper comes off his line to meet the attacker. A small reminder stays on screen in your matches.',
    play: 'Play a match',
    practice: 'Keep practising',
    menu: 'Menu',
  },
  pause: {
    heading: 'Paused',
    half: (n: number): string => (n === 1 ? 'First half' : 'Second half'),
    practice: 'Practice',
    resume: 'Resume',
    subs: 'Substitutions',
    settings: 'Settings',
    controls: 'Controls',
    lesson: 'Play the lesson',
    restart: 'Restart',
    restartSure: 'Restart: lose this score?',
    quit: 'Quit to menu',
    quitSure: 'Quit: lose this match?',
  },
  result: {
    heading: 'Full time',
    shots: 'Shots',
    onTarget: 'On target',
    possession: 'Possession',
    passes: 'Passes completed',
    cards: 'Cards',
    best: 'Best player',
    ownGoal: 'own goal',
    goals: (n: number) => `${n} ${n === 1 ? 'goal' : 'goals'}`,
    saves: (n: number) => `${n} ${n === 1 ? 'save' : 'saves'}`,
    tackles: (n: number) => `${n} ${n === 1 ? 'tackle' : 'tackles'} won`,
    passesOf: (n: number) => `${n} passes completed`,
    rematch: 'Rematch',
    toCup: 'Back to the cup',
    changeTeams: 'Change teams',
    menu: 'Menu',
  },
  ready: {
    match: 'Kick off',
    practice: 'Start practice',
    hint: 'Press Enter, or push the stick on a phone',
  },
  hud: {
    /** The caption when the camera angle changes in a match. */
    cameraNow: (name: string) => `Camera: ${name}`,
    dropped: (n: number) => `Player ${n} dropped. Open the page on the phone again`,
    joined: (n: number) => `Player ${n} is in`,
    linked: (n: number) => `Player ${n}: tap Ready on the phone`,
    back: (n: number) => `Player ${n} is back: tap Ready on the phone to play on`,
    joinsNext: 'Player 2 plays from the next match',
    leftOut: (n: number, team: string) => `Player ${n} did not tap Ready: the computer plays ${team}`,
    notYours: (n: number) => `Player ${n} paused. Only Player ${n} can resume`,
    backIn: (n: number) => `Back in ${n}`,
    waitingFor: (n: number) => `Waiting for Player ${n}`,
    inSettings: (n: number) => `Player ${n} is in the phone settings`,
    pausedBy: (n: number) => `Player ${n} paused`,
    hiddenTab: 'The game window was hidden',
    pausedHere: 'Paused on the computer',
    kickKeys: 'Press J (Pass) to kick off',
    kickPhone: 'Tap Pass on your phone to kick off',
    /** What the referee's decisions and the restarts say under the score. */
    offside: 'Offside',
    redCard: 'Red card',
    yellowCard: 'Yellow card',
    advantage: 'Advantage',
    foul: 'Foul',
    throwIn: 'Throw-in',
    corner: 'Corner',
    goalKick: 'Goal kick',
    goal: (team: string) => `Goal ${team}`,
    substitution: (team: string, on: string, off: string) => `Substitution ${team}: #${on} on for #${off}`,
    halfTime: 'Half time. The sides change ends',
    fullTime: 'Full time',
    /** The phone's line under a card ("Number 7"). At most 40 characters. */
    number: (n: number) => `Number ${n}`,
  },
  /** The half-time card, and the one before extra time. */
  break: {
    half: 'Half time',
    extra: 'Extra time next',
    shots: 'Shots',
    onTarget: 'On target',
    possession: 'Possession',
    subs: 'Substitutions',
    subsFree: 'Changes chosen now are made at the next stoppage.',
    second: 'Second half',
    extraGo: 'Extra time',
    auto: 'Starts by itself after 20 seconds with nobody pressing anything.',
  },
  /**
   * The corner reminder and the phone's note at the moments that are not open play: a penalty or a free kick near goal (the taker, the keeper),
   * and a goal's celebration and replay. The same words as the hint under the aim mark (src/render/aim-mark.ts).
   */
  coach: {
    aim: 'Aim',
    aimStick: 'Stick: aim',
    aimTilt: 'Tilt: aim',
    shoot: 'Hold Shoot, let go to shoot',
    curl: 'Twist: curl',
    dive: 'Dive as he strikes',
    diveTilt: 'Tilt left or right to dive',
    diveStick: 'Stick left or right to dive',
    skip: 'Any button skips',
    skipPhone: 'Any button skips',
    takerTilt: 'Tilt to aim, hold Shoot, twist to curl',
    takerStick: 'Stick to aim, hold Shoot, let go',
    keeperTilt: 'Tilt left or right to dive as he strikes',
    keeperStick: 'Stick left or right to dive as he strikes',
    helpHold: 'hold: keeper out',
  },
  /** What a phone is told while it waits for something. */
  phone: {
    kick: 'Tap Pass to kick off',
    leftOut: 'This match started without you. You play from the next one',
    watch: 'Cup matches are for one player. Enjoy this one',
  },
  /** The substitutions list (src/host/pause.ts). */
  subs: {
    heading: 'Substitutions',
    limits: (made: number, used: number, waiting: number) => `Changes ${made} of 5 · stoppages used ${used} of 3${waiting > 0 ? ` · ${waiting} waiting for the next stoppage` : ''}`,
    back: 'Back to pause',
    onPitch: 'On the pitch',
    bench: 'Bench',
    hint: 'Arrows move, Enter chooses, Esc goes back. On the phone: stick, OK and Back.',
    chooseOff: 'Choose the man who goes off',
    chooseOffFirst: 'Choose the man who goes off first',
    takenBack: (n: number) => `Change for #${n} taken back`,
    whoOn: (n: number, name: string) => `Who comes on for #${n} ${name}?`,
    cannotOn: (n: number) => `#${n} cannot come on`,
    alreadyOn: (n: number) => `#${n} is already waiting to come on`,
    onlyKeeper: 'Only the bench keeper can replace the keeper',
    keeperOnly: 'The bench keeper can only replace the keeper',
    queued: 'Change queued: it is made at the next stoppage',
    offNext: 'off at the next stoppage',
    onNext: 'on at the next stoppage',
    unavailable: 'not available',
    stamina: (pct: number) => `Stamina ${pct}%`,
    /** The sentences for the reasons a change is refused (the keys are the simulation's). */
    reasons: {
      changes: 'No changes left (five at most)',
      windows: 'No stoppage left for a change (three at most)',
      duplicate: 'That change is already waiting',
      notOnPitch: 'He is not on the pitch',
      notOnBench: 'He cannot come on',
      sentOff: 'A man sent off cannot be replaced',
      goalkeeper: 'Only the bench keeper can replace the keeper',
    } as Readonly<Record<string, string>>,
    positions: { GK: 'GK', LB: 'LB', CB: 'CB', RB: 'RB', LM: 'LM', CM: 'CM', RM: 'RM', ST: 'ST' } as Readonly<Record<string, string>>,
    /** The ratings listed beside a man. */
    ratings: { gk: 'gk', pace: 'pace', tackle: 'tackle', strength: 'strength', shoot: 'shoot', power: 'power', pass: 'pass', dribble: 'dribble' } as Readonly<Record<string, string>>,
  },
  /** The sound chip in the corner (src/audio). */
  sound: { click: 'Click for sound', off: 'Sound off (M)', on: 'Sound on (M)' },
  /**
   * Words drawn by files that belong to the look of the game (src/render, Codex's): the hint under the aim mark (it reads `AIM_TEXT` of
   * src/render/aim-mark.ts, which `useLang` fills from here) and the replay's captions (src/render/replay-overlay.ts: when that file reads
   * `t.replay`, these are its words).
   */
  aim: {
    tilt: 'Tilt to aim, hold Shoot, twist to curl',
    keys: 'Arrows to aim, hold K, let go to shoot',
    keeper: 'Tilt left or right to dive as he strikes',
    keeperKeys: 'Left or right to dive as he strikes',
  },
  replay: { word: 'Replay', skip: 'Press any button to skip', ownGoal: 'own goal' },
  help: {
    keys: 'Arrows move, Enter chooses, Esc goes back',
    phone: 'Stick moves, OK chooses, Back goes back',
  },
};

export type Texts = typeof en;
export const TEXTS: Readonly<Record<Lang, Texts>> = { en, ar };

/** The words in use. Read it when something is drawn, never keep a part of it. */
export let t: Texts = en;

/** Switches every text of the page to `lang`: this file's, the cup's, the sound chip's and the phones' (through `getLang`). */
export function useLang(lang: Lang): void {
  t = TEXTS[lang];
  useCupLang(lang);
  useLinkLang(lang);
  setCurrentLang(lang);
  // the aim mark reads its words from this object (src/render/aim-mark.ts); it is an `as const` constant there, so it is changed in place
  Object.assign(AIM_TEXT as Record<string, string>, t.aim);
}
