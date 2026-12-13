/**
 * The words of Round 7 builder C: full screen and game controllers, on the computer's screens, in English and Arabic. `lk` follows the
 * chosen language (`useLang` in texts.ts calls `useLinkLang`); every English key has an Arabic one (tests/language.test.ts).
 */
import type { Lang } from '../lang';

const en = {
  fullscreen: 'Full screen',
  exitFullscreen: 'Exit full screen',
  /** A press that was not a click or a key (a controller's button) cannot start full screen in a browser. */
  fullscreenRefused: 'Press F on the keyboard, or click Full screen, to fill the screen',
  /** Help's page for game controllers. */
  controller: 'Game controller',
  gamepad: {
    heading: 'Game controller',
    buttons: 'Buttons',
    more: 'Sticks and triggers',
    sub: 'PlayStation, Xbox and most others, USB or Bluetooth. Plug it in or switch it on, then press any button. Two players in all: phones and controllers mix.',
    cross: 'Cross / A',
    square: 'Square / X',
    triangle: 'Triangle / Y',
    circle: 'Circle / B',
    leftStick: 'Left stick or d-pad',
    rightStick: 'Right stick',
    r2: 'R2 / RT',
    l2: 'L2 / LT',
    r1: 'R1 / RB + Shoot',
    l1: 'L1 / LB + Shoot',
    options: 'Options / Menu',
    view: 'View / Share',
    camera: 'Camera angle',
    cameraSay: 'TV, TV Close, Wide, High, End to End',
    move: 'Run',
    moveSay: 'Push a little to walk with the ball close',
    sprint: 'Sprint',
    sprintSay: 'As far as you push it',
    close: 'Close control',
    closeSay: 'As far as you push it',
    finesse: 'Finesse shot',
    finesseSay: 'Placed, and it curls. Push the right stick left to curl it left',
    chip: 'Chip shot',
    chipSay: 'High and soft, over the keeper',
    aim: 'Aim',
    aimSay: 'Penalties and free kicks, and the keeper’s dive',
    pause: 'Pause',
    inMenus: 'In menus: stick or d-pad moves, Cross / A is OK, Circle / B is Back.',
  },
  /** The notices when a controller comes or goes, and the slot's word. */
  pad: {
    name: { playstation: 'PlayStation controller', xbox: 'Xbox controller', nintendo: 'Nintendo controller', other: 'Controller' },
    joined: (n: number, name: string) => `${name}: Player ${n} is in`,
    back: (n: number, name: string) => `${name} is back: Player ${n} plays on`,
    left: (n: number, name: string) => `${name} unplugged (Player ${n}). Plug it back in`,
    full: 'Two players are already in. A seat is free when one leaves',
    unsupported: 'This controller has no standard layout, so it cannot be used. Try another',
    kick: 'Press Cross / A to kick off',
    /** The line at the foot of the menus when only controllers are in. */
    help: 'Stick or d-pad moves, Cross / A chooses, Circle / B goes back',
    in: 'Controller ready',
  },
};

export type LinkTexts = typeof en;

const ar: LinkTexts = {
  fullscreen: 'ملء الشاشة',
  exitFullscreen: 'الخروج من ملء الشاشة',
  fullscreenRefused: 'اضغط F في الكيبورد، أو انقر على ملء الشاشة',
  controller: 'يد التحكم',
  gamepad: {
    heading: 'يد التحكم',
    buttons: 'الأزرار',
    more: 'العصي والزنادات',
    sub: 'بلايستيشن وإكس بوكس وأغلب الأنواع، بسلك USB أو بلوتوث. وصّلها أو شغّلها، ثم اضغط أي زر. لاعبان بالمجموع: الموبايلات ويد التحكم تشتغل سوا.',
    cross: '✕ / A',
    square: '□ / X',
    triangle: '△ / Y',
    circle: '○ / B',
    leftStick: 'العصا اليسرى أو الأسهم',
    rightStick: 'العصا اليمنى',
    r2: 'R2 / RT',
    l2: 'L2 / LT',
    r1: 'R1 / RB + تسديد',
    l1: 'L1 / LB + تسديد',
    options: 'Options / Menu',
    view: 'زر View / Share',
    camera: 'زاوية الكاميرا',
    cameraSay: 'تلفزيون، تلفزيون قريبة، واسعة، من فوق، من ورا اللعب',
    move: 'الركض',
    moveSay: 'ادفعها قليلاً لتمشي والكرة قريبة منك',
    sprint: 'عدو',
    sprintSay: 'على قدر ما تضغط',
    close: 'تحكم قريب',
    closeSay: 'على قدر ما تضغط',
    finesse: 'تسديدة مقوّسة',
    finesseSay: 'مركّزة وتلتف. ادفع العصا اليمنى لليسار لتلتف لليسار',
    chip: 'تسديدة ساقطة',
    chipSay: 'عالية وناعمة، فوق الحارس',
    aim: 'التصويب',
    aimSay: 'ضربات الجزاء والحرة، وارتماء الحارس',
    pause: 'إيقاف مؤقت',
    inMenus: 'في القوائم: العصا أو الأسهم للتنقل، ✕ / A للتأكيد، ○ / B للرجوع.',
  },
  pad: {
    name: { playstation: 'يد بلايستيشن', xbox: 'يد إكس بوكس', nintendo: 'يد نينتندو', other: 'يد تحكم' },
    joined: (n: number, name: string) => `${name}: اللاعب ${n} دخل`,
    back: (n: number, name: string) => `رجعت ${name}: اللاعب ${n} يكمل`,
    left: (n: number, name: string) => `انفصلت ${name} (اللاعب ${n}). وصّلها من جديد`,
    full: 'لاعبان داخل أصلاً. يتوفر مكان عندما يخرج أحدهما',
    unsupported: 'يد التحكم هذه ليس لها ترتيب أزرار قياسي، فلا يمكن استخدامها. جرّب غيرها',
    kick: 'اضغط ✕ / A لضربة البداية',
    help: 'العصا أو الأسهم للتنقل، ✕ / A للاختيار، ○ / B للرجوع',
    in: 'يد التحكم جاهزة',
  },
};

const LINK: Readonly<Record<Lang, LinkTexts>> = { en, ar };

/** The words in the chosen language (a live binding: importers always read the current one). */
export let lk: LinkTexts = en;

export function useLinkLang(lang: Lang): void {
  lk = LINK[lang];
}

/** For the language test: both languages. */
export const LINK_TEXTS = LINK;
