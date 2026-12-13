/**
 * Every word of the phone page, in English and Arabic. The phone shows the computer's language: the host says it in its hud messages
 * (`lang`, src/host/padfeed.ts), the phone keeps it for its next visit, and until the first message it follows its own browser's languages.
 * (Following the phone's own language alone would have been simpler, but then a phone set to English would play an Arabic game with English
 * buttons; the notes and lines the computer sends are already in its language, so the page around them has to agree.)
 *
 * The words that `src/input/labels.ts` hands out ('Pass', 'Slide', 'OK' ...) are keys: the logic of the page compares them, and only the
 * drawing turns them into the words of the language (`W.buttons`).
 *
 * The English words that sit in pad/index.html stay there (the page works before any script); `applyStatic` writes the language over them.
 * Pure apart from `applyStatic`, which touches the page it is given.
 */
import { detectLang, isLang, isRtl, type Lang } from '../ui/lang';

export const en = {
  rotate: { head: 'Turn your phone sideways', body: 'Not turning? Switch off the rotation lock in your phone\'s quick settings.' },
  connect: {
    roomAsk: 'The 4 letters on the big screen',
    roomInput: 'Room letters',
    play: 'Play',
    tryAgain: 'Try again',
    intro: 'Your phone is the controller',
    room: (code: string) => `Room ${code}`,
    typeLetters: 'Type the 4 letters from the big screen.',
    looking: 'Looking for the computer...',
    lookingSlow: 'Still looking. The first time can take a little longer.',
    motionAsk: 'Your phone will ask about motion. Say yes: tilting is how you sprint.',
    joining: 'Joining your game...',
    start: 'Start',
    anotherGame: 'Another game? Type its letters',
    fullscreen: 'Full screen',
    leaveFullscreen: 'Leave full screen',
    installTip: 'For full screen: tap <b>Share</b>, then <b>Add to Home Screen</b>',
    closeTip: 'Close this tip',
    connectedTapStart: 'Connected to the computer. Tap Start to play.',
    trouble: {
      service: "The pairing service is not answering right now. Check the phone's internet. This page keeps trying by itself.",
      room: 'That game is not open any more. Check the letters on the big screen, or scan the code again.',
      silent: 'The computer did not answer. Is the game still open on it? Put the phone on the same Wi-Fi as the computer. This page keeps trying by itself.',
      network: 'The phone could not reach the computer. Put the phone on the same Wi-Fi as the computer, then try again. If it already is, check that the game is still open. This page keeps trying by itself.',
    },
  },
  calibrate: {
    player: 'Player',
    hold: 'Hold it the way you like to play',
    readyQ: 'Ready to play?',
    still: 'Keep still for a moment',
    noTilt: 'This phone plays without tilt. Sprint has its own button.',
    upright: 'A little more upright, so there is room to tilt',
    ready: 'Ready',
  },
  full: { head: 'Two players are already in', body: 'This game has room for two phones. When one leaves, try again.', again: 'Try again' },
  play: {
    player: (n: number) => `Player ${n}`,
    connection: 'Connection',
    pause: 'Pause',
    recentre: 'Re-centre',
    recentreHelp: 'Re-centre the tilt: hold the phone the way you play and keep still',
    settings: 'Settings',
    sprint: 'Sprint',
    tiltHead: 'Lay it flatter to sprint',
    tiltBody: 'Tilt the top edge away from you. The flatter, the faster.',
    reconnecting: 'Reconnecting...',
    lostHead: 'Lost the computer',
    lostBody: "Your place is kept. This page keeps trying by itself. If the phone changed Wi-Fi or went to mobile data, put it back on the computer's Wi-Fi.",
    goneHead: 'The computer started a new game',
    goneBody: 'Scan the new code on the big screen with your camera, or type its 4 letters here:',
    newRoomInput: 'The new room letters',
    join: 'Join',
    paused: 'Paused',
    helpHint: 'hold: keeper comes out',
    zoom: 'The screen is zoomed. Pinch with two fingers to zoom back out.',
  },
  moments: { goal: 'Goal!', yellow: 'Yellow card', red: 'Red card', half: 'Half time', full: 'Full time' },
  /** The words on the four buttons, by the key `ButtonLabels` gives (and the two of a menu). */
  buttons: { Pass: 'Pass', Shoot: 'Shoot', Through: 'Through', Long: 'Long', Press: 'Press', Tackle: 'Tackle', Switch: 'Switch', Help: 'Help', Slide: 'Slide', OK: 'OK', Back: 'Back', Chip: 'Chip', Finesse: 'Finesse' } as Readonly<Record<string, string>>,
  motion: {
    denied: 'Tilt is off because motion was not allowed. Everything else works, and sprint has its own button. To allow it: close this tab and scan again, or clear this site in Settings > Safari > Advanced > Website Data.',
    unsupported: 'This phone gives no tilt, so sprint has its own button.',
    whyDenied: '(motion not allowed)',
    whyNone: '(this phone gives no tilt)',
  },
  settings: {
    head: 'Settings',
    done: 'Done',
    sens: 'Tilt sensitivity',
    sprintBy: 'Sprint by',
    lift: 'Lift for close control',
    stick: 'Stick on the',
    size: 'Button size',
    sound: 'Sound',
    twist: 'Twist direction',
    low: 'Low',
    normal: 'Normal',
    high: 'High',
    tilt: 'Tilt',
    button: 'Button',
    off: 'Off',
    on: 'On',
    left: 'Left',
    right: 'Right',
    large: 'Large',
    flipped: 'Flipped',
  },
};

export type PadWords = typeof en;

export const ar: PadWords = {
  rotate: { head: 'اقلب الموبايل بالعرض', body: 'ما ينقلب؟ أوقف قفل الدوران من الإعدادات السريعة في الموبايل.' },
  connect: {
    roomAsk: 'الحروف الأربعة على الشاشة الكبيرة',
    roomInput: 'حروف الغرفة',
    play: 'العب',
    tryAgain: 'حاول مرة ثانية',
    intro: 'موبايلك هو ذراع اللعب',
    room: (code) => `الغرفة ${code}`,
    typeLetters: 'اكتب الحروف الأربعة من الشاشة الكبيرة.',
    looking: 'جارٍ البحث عن الكمبيوتر...',
    lookingSlow: 'ما زلنا نبحث. أول مرة قد تأخذ وقتاً أطول قليلاً.',
    motionAsk: 'سيسألك الموبايل عن الحركة. وافق: بالإمالة تعدو.',
    joining: 'جارٍ الدخول إلى مباراتك...',
    start: 'ابدأ',
    anotherGame: 'مباراة ثانية؟ اكتب حروفها',
    fullscreen: 'ملء الشاشة',
    leaveFullscreen: 'الخروج من ملء الشاشة',
    installTip: 'لملء الشاشة: اضغط <b>مشاركة</b>، ثم <b>إضافة إلى الشاشة الرئيسية</b>',
    closeTip: 'أغلق هذه النصيحة',
    connectedTapStart: 'تم الاتصال بالكمبيوتر. اضغط ابدأ لتلعب.',
    trouble: {
      service: 'خدمة الربط لا تردّ الآن. تأكد من إنترنت الموبايل. هذه الصفحة تحاول لوحدها.',
      room: 'هذه المباراة لم تعد مفتوحة. تأكد من الحروف على الشاشة الكبيرة، أو امسح الرمز من جديد.',
      silent: 'الكمبيوتر لم يردّ. هل اللعبة ما زالت مفتوحة عليه؟ خلّ الموبايل على نفس شبكة الواي فاي التي عليها الكمبيوتر. هذه الصفحة تحاول لوحدها.',
      network: 'الموبايل لم يصل إلى الكمبيوتر. خلّ الموبايل على نفس شبكة الواي فاي التي عليها الكمبيوتر، ثم حاول مرة ثانية. إذا كان عليها أصلاً، تأكد أن اللعبة ما زالت مفتوحة. هذه الصفحة تحاول لوحدها.',
    },
  },
  calibrate: {
    player: 'اللاعب',
    hold: 'أمسكه بالطريقة التي تحب أن تلعب بها',
    readyQ: 'جاهز للعب؟',
    still: 'ثبّته لحظة',
    noTilt: 'هذا الموبايل يلعب بدون إمالة. للعدو زر خاص.',
    upright: 'اجعله أكثر استقامة قليلاً ليبقى مكان للإمالة',
    ready: 'جاهز',
  },
  full: { head: 'اللاعبان داخل أصلاً', body: 'في هذه اللعبة مكان لموبايلين فقط. عندما يخرج أحدهما، حاول مرة ثانية.', again: 'حاول مرة ثانية' },
  play: {
    player: (n) => `اللاعب ${n}`,
    connection: 'الاتصال',
    pause: 'إيقاف',
    recentre: 'معايرة',
    recentreHelp: 'أعد معايرة الإمالة: أمسك الموبايل بالطريقة التي تلعب بها وثبّته',
    settings: 'الإعدادات',
    sprint: 'عدو',
    tiltHead: 'أسند الموبايل أكثر لتعدو',
    tiltBody: 'أمِل الحافة العليا بعيداً عنك. كلما أسندته أكثر، زادت السرعة.',
    reconnecting: 'جارٍ إعادة الاتصال...',
    lostHead: 'انقطع الاتصال بالكمبيوتر',
    lostBody: 'مكانك محفوظ. هذه الصفحة تحاول لوحدها. إذا غيّر الموبايل الواي فاي أو صار على بيانات الهاتف، رجّعه على واي فاي الكمبيوتر.',
    goneHead: 'بدأ الكمبيوتر مباراة جديدة',
    goneBody: 'امسح الرمز الجديد على الشاشة الكبيرة بالكاميرا، أو اكتب حروفه الأربعة هنا:',
    newRoomInput: 'حروف الغرفة الجديدة',
    join: 'ادخل',
    paused: 'متوقفة',
    helpHint: 'مطولاً: الحارس يخرج',
    zoom: 'الشاشة مكبّرة. اضغط بإصبعين للتصغير من جديد.',
  },
  moments: { goal: 'هدف!', yellow: 'بطاقة صفراء', red: 'بطاقة حمراء', half: 'استراحة', full: 'نهاية المباراة' },
  buttons: { Pass: 'تمرير', Shoot: 'تسديد', Through: 'بينية', Long: 'طويلة', Press: 'ضغط', Tackle: 'تدخل', Switch: 'تغيير', Help: 'دعم', Slide: 'انزلاق', OK: 'تأكيد', Back: 'رجوع', Chip: 'ساقطة', Finesse: 'مقوّسة' },
  motion: {
    denied: 'الإمالة متوقفة لأنك لم تسمح بالحركة. كل شيء آخر يعمل، وللعدو زر خاص. للسماح: أغلق هذه الصفحة وامسح الرمز من جديد، أو امسح بيانات هذا الموقع من الإعدادات > Safari > متقدّم > بيانات المواقع.',
    unsupported: 'هذا الموبايل لا يعطي إمالة، لذلك للعدو زر خاص.',
    whyDenied: '(الحركة غير مسموحة)',
    whyNone: '(هذا الموبايل لا يعطي إمالة)',
  },
  settings: {
    head: 'الإعدادات',
    done: 'تم',
    sens: 'حساسية الإمالة',
    sprintBy: 'العدو بواسطة',
    lift: 'الرفع للتحكم القريب',
    stick: 'العصا على',
    size: 'حجم الأزرار',
    sound: 'الصوت',
    twist: 'اتجاه اللَّف',
    low: 'منخفضة',
    normal: 'عادية',
    high: 'عالية',
    tilt: 'إمالة',
    button: 'زر',
    off: 'إيقاف',
    on: 'تشغيل',
    left: 'اليسار',
    right: 'اليمين',
    large: 'كبير',
    flipped: 'معكوس',
  },
};

export const WORDS: Readonly<Record<Lang, PadWords>> = { en, ar };

/** The words in use. Read it when something is drawn. */
export let W: PadWords = en;
let lang: Lang = 'en';
export const padLang = (): Lang => lang;

export const LANG_KEY = 'shoothabibi-pad-lang';

/** The language to start in: the one this phone kept from its last visit, else the browser's. */
export function startLang(stored: string | null, languages: readonly string[] | undefined): Lang {
  return isLang(stored) ? stored : detectLang(languages);
}

/** Switches the page to `next` (and says whether it was a change). The caller redraws what it drew with the old words. */
export function setPadLang(next: Lang): boolean {
  if (next === lang) return false;
  lang = next;
  W = WORDS[next];
  return true;
}

// ------------------------------------------------------------------ the words that sit in pad/index.html

/** Sets the text of the first thing `selector` finds; a node with children of its own (an icon, a number) has only its first text node set. */
function put(root: ParentNode, selector: string, text: string): void {
  const el = root.querySelector(selector);
  if (!el) return;
  const first = [...el.childNodes].find((n) => n.nodeType === Node.TEXT_NODE);
  if (el.children.length > 0 && first) first.nodeValue = `${text} `;
  else if (el.children.length === 0) el.textContent = text;
}
/** A button that shows one of a few words: whichever it shows in some language is shown in this one. */
function turn(root: ParentNode, selector: string, pick: (w: PadWords) => readonly string[]): void {
  const el = root.querySelector(selector);
  if (!el) return;
  const now = (el.textContent ?? '').trim();
  for (const other of Object.values(WORDS)) {
    const at = pick(other).indexOf(now);
    if (at >= 0) return void (el.textContent = pick(W)[at] ?? now);
  }
}
const label = (root: ParentNode, selector: string, text: string): void => root.querySelector(selector)?.setAttribute('aria-label', text);

/** Writes the language over the words that pad/index.html holds, and sets the language and reading direction of the page. */
export function applyStatic(root: Document = document): void {
  const w = W;
  const html = root.documentElement;
  html.lang = lang;
  html.dataset.dir = isRtl(lang) ? 'rtl' : 'ltr';
  put(root, '#rotate h1', w.rotate.head);
  put(root, '#rotate p', w.rotate.body);
  put(root, '#roomRow p', w.connect.roomAsk);
  label(root, '#roomInput', w.connect.roomInput);
  // these two change by themselves (Play becomes Try again, Try again becomes Join): the one on show is turned, not reset
  turn(root, '#connectBtn', (x) => [x.connect.play, x.connect.tryAgain, x.connect.start]);
  turn(root, '#retryBtn', (x) => [x.play.join, x.connect.tryAgain]);
  put(root, '#calBadge', w.calibrate.player);
  put(root, '#setBtn', w.calibrate.ready);
  put(root, '#full h1', w.full.head);
  put(root, '#full p', w.full.body);
  put(root, '#fullBtn', w.full.again);
  label(root, '#link', w.play.connection);
  label(root, '#pauseBtn', w.play.pause);
  label(root, '#recalBtn', w.play.recentreHelp);
  put(root, '#recalBtn span', w.play.recentre);
  label(root, '#gearBtn', w.play.settings);
  put(root, '#sprintBtn .word', w.play.sprint);
  put(root, '#tiltShow .say b', w.play.tiltHead);
  put(root, '#tiltShow .say span', w.play.tiltBody);
  put(root, '#lostChip', w.play.reconnecting);
  label(root, '#newRoomInput', w.play.newRoomInput);
  put(root, '#settings h1', w.settings.head);
  put(root, '#closeSettings', w.settings.done);
  put(root, '#zoomMsg', w.play.zoom);
  // Round 7 (builder C): the remembered game, full screen and the Home Screen tip
  put(root, '#changeRoom', w.connect.anotherGame);
  turn(root, '#fsConnect', (x) => [x.connect.fullscreen, x.connect.leaveFullscreen]);
  label(root, '#fsPlay', w.connect.fullscreen);
  const tip = root.querySelector('#tipText');
  if (tip) tip.innerHTML = w.connect.installTip;
  label(root, '#tipClose', w.connect.closeTip);
  const s = w.settings;
  const rows: readonly [string, string, readonly [string, string][]][] = [
    ['sensSeg', s.sens, [['low', s.low], ['normal', s.normal], ['high', s.high]]],
    ['tiltSeg', s.sprintBy, [['on', s.tilt], ['off', s.button]]],
    ['liftSeg', s.lift, [['off', s.off], ['on', s.on]]],
    ['handSeg', s.stick, [['left', s.left], ['right', s.right]]],
    ['sizeSeg', s.size, [['normal', s.normal], ['large', s.large]]],
    ['soundSeg', s.sound, [['on', s.on], ['off', s.off]]],
    ['twistSeg', s.twist, [['normal', s.normal], ['flipped', s.flipped]]],
  ];
  for (const [id, name, values] of rows) {
    const seg = root.getElementById(id);
    if (!seg) continue;
    put(seg.closest('.row') ?? root, 'label', name);
    for (const [v, text] of values) {
      const b = seg.querySelector(`button[data-v="${v}"]`);
      if (b) b.textContent = text;
    }
  }
}
