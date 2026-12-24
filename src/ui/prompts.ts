import { t, type CopyKey } from '../core/copy';
import { FOOT_KEYS, FOOT_PAD, KEYS, PAD } from '../play/controls';
import { device, isSony, onDevice } from './device';
import { el, svg, words } from './dom';
import { icon } from './icons';

/** In the air and on foot the same key does different things, and so does the same button. */
export type Ground = 'air' | 'foot';

const ARROW_TURNS: Record<string, string> = { ArrowUp: '0', ArrowRight: '90', ArrowDown: '180', ArrowLeft: '270' };
const SIGNS: Record<string, string> = {
  Escape: 'Esc', Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backslash: '\\', Minus: '-', Equal: '=', Backquote: '`',
};
/** What this keyboard prints on its keys, where the browser can tell. */
let printed: { get(code: string): string | undefined } | undefined;
export function learnKeyboard(): void {
  const { keyboard } = navigator as { keyboard?: { getLayoutMap(): Promise<typeof printed> } };
  void keyboard?.getLayoutMap().then((map) => { printed = map; }, () => undefined);
}

function cap(code: string): HTMLElement {
  const turn = ARROW_TURNS[code];
  if (turn) {
    const sign = icon('arrow');
    sign.style.rotate = `${turn}deg`;
    return el('kbd', '', undefined, sign as unknown as Node);
  }
  if (code === 'MouseMove') return el('kbd', 'mouse', undefined, svg('0 0 24 24', 'icon', { d: 'M9 6H15L17 8V16L15 18H9L7 16V8ZM12 8V11M3.6 9.6L1.2 12L3.6 14.4M20.4 9.6L22.8 12L20.4 14.4M9.6 3.2L12 0.8L14.4 3.2M9.6 20.8L12 23.2L14.4 20.8' }));
  if (code.startsWith('Mouse')) return el('kbd', 'mouse', undefined, svg('0 0 24 24', 'icon', { d: 'M7 3H17L20 6V17L16 21H8L4 17V6ZM12 3V10M4 10H20' }, { d: code === 'Mouse0' ? 'M7 3H12V10H4V6Z' : 'M12 3H17L20 6V10H12Z', className: 'filled' }));
  const name = SIGNS[code] ?? (code.startsWith('Key') ? printed?.get(code)?.toUpperCase() : undefined) ?? code.replace(/^(Key|Digit)/, '').replace(/(?<=.)(Left|Right)$/, '');
  return words('kbd', name.length > 1 ? 'wide' : '', name);
}

/** The face buttons as they lie under the thumb, so that they are right on every make of pad. */
const FACE = [['M12 15.4V21.8'], ['M15.4 12H21.8'], ['M2.2 12H8.6'], ['M12 2.2V8.6']];
const SHOULDERS: Record<number, [string, string]> = { 4: ['LB', 'L1'], 5: ['RB', 'R1'], 6: ['LT', 'L2'], 7: ['RT', 'R2'], 10: ['LS', 'L3'], 11: ['RS', 'R3'] };

export function padCap(index: number): HTMLElement {
  if (index < 4) {
    const dots = ['M12 15.6L15.2 18.8L12 22L8.8 18.8Z', 'M18.8 8.8L22 12L18.8 15.2L15.6 12Z', 'M5.2 8.8L8.4 12L5.2 15.2L2 12Z', 'M12 2L15.2 5.2L12 8.4L8.8 5.2Z'];
    return el('kbd', 'face', undefined, svg('0 0 24 24', 'icon', ...FACE.map((_, i) => ({ d: dots[i]!, ...(i === index && { className: 'filled' }) }))));
  }
  const names = SHOULDERS[index];
  if (names) return words('kbd', 'wide', names[isSony() ? 1 : 0]);
  return el('kbd', 'face', undefined, svg('0 0 24 24', 'icon', { d: 'M4 6H20M4 12H20M4 18H20' }));
}
/** The left or right stick. across: only from side to side. */
export const stickCap = (across = false): HTMLElement => el('kbd', 'face', undefined, svg('0 0 24 24', 'icon',
  { d: across ? 'M5 8L1.6 12L5 16M19 8L22.4 12L19 16' : 'M9 4.4L12 1.6L15 4.4M9 19.6L12 22.4L15 19.6M4.4 9L1.6 12L4.4 15M19.6 9L22.4 12L19.6 15' },
  { d: 'M12 8L16 12L12 16L8 12Z', className: 'filled' }));

const STEER = ['up', 'down', 'left', 'right'] as const;

/** The buttons that do what these keys do. */
function buttons(codes: readonly string[], ground: Ground): HTMLElement[] {
  const steers = STEER.filter((way) => codes.some((code) => (KEYS[way] as readonly string[]).includes(code)));
  if (steers.length) return [stickCap(!steers.includes('up') && !steers.includes('down'))];
  const table: Record<string, readonly string[]> = ground === 'foot' ? FOOT_KEYS : KEYS, other: Record<string, readonly string[]> = ground === 'foot' ? KEYS : FOOT_KEYS;
  const find = (from: Record<string, readonly string[]>) => Object.keys(from).find((name) => codes.some((code) => from[name]!.includes(code)));
  const own = find(table), action = own ?? find(other);
  if (!action) return [];
  const list = ((own ? ground === 'foot' : ground !== 'foot') ? FOOT_PAD : PAD) as unknown as Record<string, readonly number[] | number>;
  const found = action === 'pause' ? PAD.pause : list[action];
  return found === undefined ? [] : [padCap(typeof found === 'number' ? found : found[0]!)];
}

/** The keys or buttons for some key codes, on the device that was used last. all: also second choices, for lists. */
export function caps(codes: readonly string[], ground: Ground = 'air'): HTMLElement[] {
  if (device() === 'pad') {
    if (codes[0] === 'MouseMove') return [stickCap()];
    const found = buttons(codes, ground);
    if (found.length) return found;
  }
  return keyCaps(codes);
}
export function keyCaps(codes: readonly string[]): HTMLElement[] {
  const seen = new Set<string>();
  // Left and right Shift look the same, and a mouse button is only worth showing when there is no key
  const plain = codes.filter((code) => !code.startsWith('Mouse'));
  return (plain.length ? plain : codes).map(cap).filter((node) => {
    const id = node.textContent || node.innerHTML;
    return !seen.has(id) && !!seen.add(id);
  });
}

/** Write something now, and again whenever the player changes to another device. Returns a function that stops it. */
export function perDevicePrompt(write: () => void): () => void {
  write();
  return onDevice(write);
}

/** One quiet line that says which key to press. It steps back after a while, and comes again if nothing happens. */
export class Prompt {
  readonly node: HTMLElement;
  private shown = '';
  private age = 0;
  private args?: [CopyKey, readonly string[], Ground];
  private readonly stop = onDevice(() => { if (this.args) this.write(...this.args); });

  constructor(kind = '') {
    this.node = el('p', `prompt ${kind}`.trim());
    this.node.setAttribute('role', 'status');
    this.node.style.opacity = '0';
  }

  dispose(): void {
    this.stop();
  }

  show(text?: CopyKey, keys: readonly string[] = [], ground: Ground = 'air'): void {
    const id = text ? text + keys.join() : '';
    if (id === this.shown) return;
    this.shown = id;
    this.age = 0;
    this.args = text ? [text, keys, ground] : undefined!;
    if (text) this.write(text, keys, ground);
  }

  /** Whether it would like to be read now. */
  get wanted(): boolean {
    // Eleven seconds to read and do it, then twenty of peace
    return !!this.shown && this.age % 31 < 11;
  }

  /**
   * may: it has the floor. Until then it waits, without losing any of its time. sign: while it waits, show the keys alone. They are no words, and
   * whoever does not know what to press sees at least that much.
   */
  tick(dt: number, may: boolean, sign = false): void {
    if (may || !this.wanted) this.age += dt;
    const lit = (may || sign) && this.wanted;
    if (lit && may === this.wordless) this.node.classList.toggle('wordless', this.wordless = !may);
    if (lit === this.lit) return;
    this.lit = lit;
    this.node.style.opacity = lit ? '1' : '0';
  }

  private lit = false;
  private wordless = false;

  /** The keys stand inside the sentence, or in front of a bare label. */
  private write(text: CopyKey, keys: readonly string[], ground: Ground): void {
    const [before, after] = t(text).split('{key}') as [string, string?], marks = caps(keys, ground);
    this.node.replaceChildren(...(after === undefined ? [...marks, words('span', '', before)] : [words('span', '', before), ...marks, words('span', '', after)]));
  }
}
