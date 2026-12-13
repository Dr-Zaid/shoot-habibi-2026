/**
 * The pause menu (Milestone 4, step 6; PRD sections 6 and 7): a plain, small list of the eleven on the pitch and the bench, where a person
 * picks the man who goes off and the man who comes on. The change is queued and made at the next stoppage (Law 3: only while play is stopped).
 * Another builder will restyle it later; what must stay is how it works.
 *
 * Two parts. `PauseModel` and `PadNav` are pure logic with no page in them (they run under vitest in Node): the cursor, the choosing, the
 * key presses, and the phone's stick turned into key presses. `PauseMenu` is the page: it draws the model into a box and passes keys and clicks
 * to it. Nothing here touches the simulation: the host page carries out the model's `queue` and `cancel` actions on the match.
 *
 * Keys: Up and Down move, Right and Left change column, Enter chooses, Escape goes back and then closes (the host also closes it with Escape or
 * the phone's Pause). On the phone: the stick moves, Pass chooses, Shoot goes back. The mouse clicks a row.
 */
import { BTN } from '../net/protocol';
import type { MenuPlayer, MenuView } from '../sim/rules/squads';

export type PauseKey = 'up' | 'down' | 'left' | 'right' | 'confirm' | 'back';

export type PauseAction =
  | { type: 'none' }
  | { type: 'close' }
  /** Queue the change: the man in `slot` comes off and the bench man `bench` (a team-file index) comes on. */
  | { type: 'queue'; slot: number; bench: number }
  /** Take back the waiting change for this slot. */
  | { type: 'cancel'; slot: number };

export type PauseColumn = 'pitch' | 'bench';

/** Can this bench man replace the man in `slot`? The keeper is replaced by the bench keeper only, an outfield man by an outfield man. */
export function fits(slot: number, bench: MenuPlayer): boolean {
  return (slot === 0) === (bench.position === 'GK');
}

/** "Changes 1 of 5 · windows 1 of 3 · 2 waiting for the next stoppage": where the limits stand. */
export function limitsText(v: MenuView): string {
  const waiting = v.queued > 0 ? ` · ${v.queued} waiting for the next stoppage` : '';
  return `Changes ${v.changesMade} of 5 · stoppages used ${v.windowsUsed} of 3 (half-time is free)${waiting}`;
}

/** The ratings that matter for a position, for the one line of text beside each man. */
export function keyRatings(p: MenuPlayer): string {
  const r = p.ratings;
  const pick: Array<[string, number]> =
    p.position === 'GK'
      ? [['gk', r.goalkeeping], ['pace', r.pace]]
      : p.position === 'CB' || p.position === 'LB' || p.position === 'RB'
        ? [['tackle', r.tackling], ['strength', r.strength], ['pace', r.pace]]
        : p.position === 'ST'
          ? [['shoot', r.shooting], ['power', r.shotPower], ['pace', r.pace]]
          : [['pass', r.passing], ['dribble', r.dribbling], ['pace', r.pace]];
  return pick.map(([k, v]) => `${k} ${v}`).join('  ');
}

export class PauseModel {
  view: MenuView;
  column: PauseColumn = 'pitch';
  row = 0;
  /** The slot of the man chosen to go off, or -1 while nobody is. */
  out = -1;
  message = '';

  constructor(view: MenuView) {
    this.view = view;
  }

  /** The match moved on (a change was queued or taken back): new facts, the cursor kept where it makes sense. */
  setView(view: MenuView): void {
    this.view = view;
    this.row = Math.min(this.row, Math.max(0, this.rows() - 1));
  }

  notify(text: string): void {
    this.message = text;
  }

  private list(column: PauseColumn): readonly MenuPlayer[] {
    return column === 'pitch' ? this.view.onPitch : this.view.bench;
  }

  private rows(): number {
    return this.list(this.column).length;
  }

  /** The first bench row the man chosen to go off can be replaced by (or 0). */
  private firstBench(): number {
    const at = this.view.bench.findIndex((b) => !b.unavailable && !b.queued && fits(this.out, b));
    return at < 0 ? 0 : at;
  }

  /** One key press. Returns what the page has to do (queue, cancel, close) or nothing. */
  press(key: PauseKey): PauseAction {
    switch (key) {
      case 'up':
      case 'down': {
        const n = this.rows();
        if (n > 0) this.row = (this.row + (key === 'down' ? 1 : n - 1)) % n;
        return { type: 'none' };
      }
      case 'left':
        this.column = 'pitch';
        this.row = Math.min(this.row, Math.max(0, this.rows() - 1));
        return { type: 'none' };
      case 'right':
        if (this.out >= 0) {
          this.column = 'bench';
          this.row = Math.min(this.row, Math.max(0, this.rows() - 1));
        }
        return { type: 'none' };
      case 'back':
        if (this.out >= 0) {
          this.out = -1;
          this.column = 'pitch';
          this.message = '';
          return { type: 'none' };
        }
        return { type: 'close' };
      case 'confirm':
        return this.confirm();
    }
  }

  private confirm(): PauseAction {
    if (this.column === 'pitch') {
      const p = this.view.onPitch[this.row];
      if (!p) return { type: 'none' };
      if (p.queued) {
        this.message = `Change for #${p.number} taken back`;
        return { type: 'cancel', slot: p.slot };
      }
      this.out = p.slot;
      this.column = 'bench';
      this.row = this.firstBench();
      this.message = `Who comes on for #${p.number} ${p.name}?`;
      return { type: 'none' };
    }
    const b = this.view.bench[this.row];
    if (!b) return { type: 'none' };
    if (this.out < 0) {
      this.column = 'pitch';
      this.row = 0;
      this.message = 'Choose the man who goes off first';
      return { type: 'none' };
    }
    if (b.unavailable) {
      this.message = `#${b.number} cannot come on`;
      return { type: 'none' };
    }
    if (b.queued) {
      this.message = `#${b.number} is already waiting to come on`;
      return { type: 'none' };
    }
    if (!fits(this.out, b)) {
      this.message = this.out === 0 ? 'Only the bench keeper can replace the keeper' : 'The bench keeper can only replace the keeper';
      return { type: 'none' };
    }
    const action: PauseAction = { type: 'queue', slot: this.out, bench: b.roster };
    this.out = -1;
    this.column = 'pitch';
    this.row = 0;
    return action;
  }

  /** The mouse: a click on a row moves the cursor there and chooses it. */
  pick(column: PauseColumn, row: number): PauseAction {
    if (column === 'bench' && this.out < 0) {
      this.message = 'Choose the man who goes off first';
      return { type: 'none' };
    }
    this.column = column;
    this.row = Math.max(0, Math.min(row, Math.max(0, this.list(column).length - 1)));
    return this.confirm();
  }
}

/** Turns the phone's stick and buttons into key presses (an edge, then a repeat while the stick stays pushed): up, down, left, right; Pass chooses, Shoot goes back. */
export class PadNav {
  private dir: PauseKey | '' = '';
  private since = 0;
  private lastRepeat = 0;
  private prevButtons = 0;
  /** The stick must go this far (of 127) to count, the repeat starts after `holdMs` and then fires every `repeatMs`. */
  constructor(
    private readonly threshold = 70,
    private readonly holdMs = 450,
    private readonly repeatMs = 170,
  ) {}

  read(stickX: number, stickY: number, buttons: number, nowMs: number): PauseKey[] {
    const out: PauseKey[] = [];
    let dir: PauseKey | '' = '';
    if (Math.max(Math.abs(stickX), Math.abs(stickY)) >= this.threshold) {
      dir = Math.abs(stickY) >= Math.abs(stickX) ? (stickY > 0 ? 'up' : 'down') : stickX > 0 ? 'right' : 'left';
    }
    if (dir !== this.dir) {
      this.dir = dir;
      this.since = nowMs;
      this.lastRepeat = nowMs;
      if (dir) out.push(dir);
    } else if (dir && nowMs - this.since >= this.holdMs && nowMs - this.lastRepeat >= this.repeatMs) {
      this.lastRepeat = nowMs;
      out.push(dir);
    }
    const pressed = buttons & ~this.prevButtons;
    if (pressed & BTN.pass) out.push('confirm');
    if (pressed & BTN.shoot) out.push('back');
    this.prevButtons = buttons;
    return out;
  }

  reset(buttons = 0): void {
    this.dir = '';
    this.prevButtons = buttons;
  }
}

// ------------------------------------------------------------------ the page

/** What the page gives the menu: the facts, and the two things it may ask for. */
export interface PauseHost {
  view(team: 0 | 1): MenuView;
  request(team: 0 | 1, slot: number, bench: number): { ok: true } | { ok: false; reason: string };
  cancel(team: 0 | 1, slot: number): void;
  /** The menu asks to be closed (Escape at the top level): the page resumes the match. */
  close(): void;
  /** Shown under the list (the sound volumes). One element for the life of the page: the menu is drawn afresh at every key. */
  footer?: HTMLElement;
}

const REASONS: Record<string, string> = {
  changes: 'No changes left (five at most)',
  windows: 'No stoppage left for a change (three at most; half-time is free)',
  duplicate: 'That change is already waiting',
  notOnPitch: 'He is not on the pitch',
  notOnBench: 'He cannot come on',
  sentOff: 'A man sent off cannot be replaced',
  goalkeeper: 'Only the bench keeper can replace the keeper',
};

export class PauseMenu {
  private root: HTMLElement | null = null;
  private model: PauseModel | null = null;
  private team: 0 | 1 = 0;

  constructor(private readonly host: PauseHost) {}

  get isOpen(): boolean {
    return this.model !== null;
  }

  open(team: 0 | 1): void {
    this.team = team;
    this.model = new PauseModel(this.host.view(team));
    this.model.message = 'Choose the man who goes off';
    this.render();
  }

  close(): void {
    this.model = null;
    this.root?.remove();
    this.root = null;
  }

  /** A key (from the keyboard or from `PadNav`). */
  key(key: PauseKey): void {
    if (!this.model) return;
    this.act(this.model.press(key));
  }

  private act(a: PauseAction): void {
    const m = this.model;
    if (!m) return;
    if (a.type === 'close') {
      this.host.close();
      return;
    }
    if (a.type === 'queue') {
      const r = this.host.request(this.team, a.slot, a.bench);
      m.notify(r.ok ? 'Change queued: it is made at the next stoppage' : (REASONS[r.reason] ?? r.reason));
    } else if (a.type === 'cancel') this.host.cancel(this.team, a.slot);
    m.setView(this.host.view(this.team));
    this.render();
  }

  private row(p: MenuPlayer, column: PauseColumn, i: number): HTMLElement {
    const m = this.model as PauseModel;
    const d = document.createElement('div');
    const here = m.column === column && m.row === i;
    const chosen = column === 'pitch' && m.out === p.slot;
    d.style.cssText = `padding:3px 8px;border-radius:4px;cursor:pointer;white-space:nowrap;${here ? 'background:rgba(244,198,28,0.28);' : ''}${chosen ? 'outline:1px solid #f4c61c;' : ''}${p.unavailable ? 'opacity:0.4;' : ''}`;
    const tired = column === 'pitch' ? `  stamina ${Math.round(p.stamina * 100)}%` : '';
    const tag = p.queued ? (column === 'pitch' ? '  [off at next stoppage]' : '  [on at next stoppage]') : p.unavailable ? '  [not available]' : '';
    d.textContent = `#${String(p.number).padStart(2, ' ')}  ${p.position.padEnd(2, ' ')}  ${p.name}${tired}   ${keyRatings(p)}${tag}`;
    d.addEventListener('click', () => this.act(m.pick(column, i)));
    return d;
  }

  private render(): void {
    const m = this.model;
    if (!m) return;
    if (!this.root) {
      this.root = document.createElement('div');
      this.root.id = 'pauseMenu';
      this.root.style.cssText =
        'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:40;background:rgba(8,11,16,0.92);border:1px solid rgba(255,255,255,0.15);border-radius:10px;padding:14px 18px;font:13px/1.35 ui-monospace,Menlo,monospace;color:#e8edf3;max-height:90vh;overflow:auto;';
      document.body.append(this.root);
    }
    const r = this.root;
    r.replaceChildren();
    const h = document.createElement('div');
    h.style.cssText = 'font-weight:600;margin-bottom:6px;';
    h.textContent = `Paused: substitutions (${this.host.view(this.team).team === 0 ? 'home' : 'away'})`;
    const limits = document.createElement('div');
    limits.style.cssText = 'color:#8fa0b3;margin-bottom:8px;';
    limits.textContent = limitsText(m.view);
    const cols = document.createElement('div');
    cols.style.cssText = 'display:flex;gap:18px;align-items:flex-start;';
    const left = document.createElement('div');
    const lh = document.createElement('div');
    lh.style.cssText = 'color:#8fa0b3;margin-bottom:2px;';
    lh.textContent = 'On the pitch';
    left.append(lh, ...m.view.onPitch.map((p, i) => this.row(p, 'pitch', i)));
    const right = document.createElement('div');
    const rh = document.createElement('div');
    rh.style.cssText = 'color:#8fa0b3;margin-bottom:2px;';
    rh.textContent = 'Bench';
    right.append(rh, ...m.view.bench.map((p, i) => this.row(p, 'bench', i)));
    cols.append(left, right);
    const msg = document.createElement('div');
    msg.style.cssText = 'margin-top:8px;min-height:1.4em;color:#f4c61c;';
    msg.textContent = m.message;
    const help = document.createElement('div');
    help.style.cssText = 'margin-top:4px;color:#8fa0b3;';
    help.textContent = 'Arrows move, Enter chooses, Esc goes back and then resumes. Phone: stick moves, Pass chooses, Shoot goes back, Pause resumes.';
    r.append(h, limits, cols, msg, help);
    if (this.host.footer) r.append(this.host.footer);
  }
}
