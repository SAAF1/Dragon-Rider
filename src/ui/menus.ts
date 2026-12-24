import { t, type CopyKey } from '../core/copy';
import { onDevice, pad, stirs, used } from './device';
import { el } from './dom';
import { corners, rule } from './icons';
import { learnKeyboard } from './prompts';

/**
 * How every menu behaves: one thing has the focus and is always seen to have it, the mouse moves the focus instead of having a highlight of
 * its own, arrow keys and the gamepad go to the nearest thing in their direction, and Escape or the pad's right face button goes back.
 */
const open: HTMLDialogElement[] = [];

/** The menu in front: the last dialog opened, or the title. */
const front = (): HTMLElement | null => open.at(-1) ?? document.querySelector<HTMLElement>('main.title');

const usable = (root: HTMLElement): HTMLElement[] =>
  [...root.querySelectorAll<HTMLElement>('button:not(:disabled), input, [tabindex="0"]')].filter((n) => n.checkVisibility({ visibilityProperty: true }));

/** Where to begin: what the panel says, and in a row of choices the one that is chosen. */
const first = (root: HTMLElement): HTMLElement | undefined =>
  root.querySelector<HTMLElement>('[data-first]') ?? usable(root).find((n) => !(n instanceof HTMLInputElement && n.type === 'radio' && !n.checked));

/** Something in the menu should take the pressing of keys for itself, such as choosing a new key. */
let capture: ((code: string | undefined) => void) | undefined;
export function captureKey(call: ((code: string | undefined) => void) | undefined): void {
  capture = call;
}

export type Way = 'up' | 'down' | 'left' | 'right';
const WAYS: Record<Way, [number, number]> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };

export interface Box { left: number; top: number; right: number; bottom: number }
/** Which of some boxes lies next in a direction, or -1. Things straight ahead beat things to the side. */
export function nextBox(from: Box, boxes: readonly Box[], way: Way): number {
  const [dx, dy] = WAYS[way], middle = (b: Box) => [(b.left + b.right) / 2, (b.top + b.bottom) / 2] as const;
  const [x, y] = middle(from);
  let best = -1, least = Infinity;
  boxes.forEach((box, i) => {
    const [bx, by] = middle(box), ahead = dx ? (bx - x) * dx : (by - y) * dy;
    if (ahead < 4) return;
    // No distance to the side as long as the two overlap
    const aside = dx ? Math.max(0, box.top - from.bottom, from.top - box.bottom) : Math.max(0, box.left - from.right, from.left - box.right);
    const cost = ahead + aside * 4 + (dx ? Math.abs(by - y) : Math.abs(box.left - from.left)) * 0.25;
    if (cost < least) [best, least] = [i, cost];
  });
  return best;
}

function go(way: Way): void {
  const root = front();
  if (!root) return;
  const all = usable(root), now = document.activeElement as HTMLElement | null;
  if (!now || !root.contains(now) || !all.includes(now)) return void first(root)?.focus();
  if (now instanceof HTMLInputElement && (way === 'left' || way === 'right')) {
    if (now.type === 'range') return slide(now, way === 'right' ? 1 : -1);
    if (now.type === 'radio') return choose(now, way === 'right' ? 1 : -1);
  }
  // Of a row of choices, only the chosen one can be reached
  const others = all.filter((n) => n !== now && !(n instanceof HTMLInputElement && n.type === 'radio' && (!n.checked || (now instanceof HTMLInputElement && n.name === now.name))));
  // In a list of settings one goes from row to row, wherever in its row the control stands
  const box = (n: HTMLElement) => ((way === 'up' || way === 'down') && (n.closest('.settings .row') ?? n.closest('.settings .choices')) || n).getBoundingClientRect();
  const next = nextBox(box(now), others.map(box), way);
  if (next >= 0) {
    others[next]!.focus();
    others[next]!.scrollIntoView({ block: 'nearest' });
  }
}

function slide(input: HTMLInputElement, by: number): void {
  if (by > 0) input.stepUp(); else input.stepDown();
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function choose(input: HTMLInputElement, by: number): void {
  const group = [...document.querySelectorAll<HTMLInputElement>(`input[name="${input.name}"]`)], next = group[group.indexOf(input) + by];
  next?.focus();
  next?.click();
}

const back = (): void => open.at(-1)?.close();

/** The gamepad in menus. It acts when a button is let go, so that the same press does not also make Kael jump. */
const held = { way: undefined as Way | undefined, since: 0, next: 0, yes: false, no: false };
function readPad(now: number): void {
  const one = pad();
  if (!one) return;
  if (stirs(one)) used('pad', one.id);
  if (!front()) { held.yes = held.no = false; held.way = undefined; return; }
  const is = (i: number) => !!one.buttons[i]?.pressed, [x = 0, y = 0] = one.axes;
  const way: Way | undefined = is(12) || y < -0.55 ? 'up' : is(13) || y > 0.55 ? 'down' : is(14) || x < -0.55 ? 'left' : is(15) || x > 0.55 ? 'right' : undefined;
  if (way !== held.way) Object.assign(held, { way, next: now + 380 }), way && go(way);
  else if (way && now >= held.next) { held.next = now + 110; go(way); }
  if (held.yes && !is(0)) (document.activeElement as HTMLElement | null)?.click();
  if (held.no && !is(1)) { if (capture) capture(undefined); else back(); }
  held.yes = is(0);
  held.no = is(1);
}

let running = false;
/** Start listening. Once, when the game starts. */
export function startMenus(): void {
  if (running) return;
  running = true;
  learnKeyboard();
  addEventListener('keydown', (e) => {
    used('keys');
    if (capture) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) capture(e.code === 'Escape' ? undefined : e.code);
      return;
    }
    if (!front() || e.altKey || e.ctrlKey || e.metaKey || !e.code.startsWith('Arrow')) return;
    e.preventDefault();
    go(e.code.slice(5).toLowerCase() as Way);
  }, { capture: true });
  addEventListener('pointerdown', () => used('keys'), { capture: true });
  addEventListener('pointermove', (e) => {
    if (e.movementX === 0 && e.movementY === 0) return;
    const root = front(), over = (e.target as Element | null)?.closest?.<HTMLElement>('button:not(:disabled), label');
    const node = over instanceof HTMLLabelElement ? over.querySelector<HTMLElement>('input') : over;
    if (root && node && root.contains(node) && document.activeElement !== node && !(node instanceof HTMLInputElement && node.type === 'radio')) node.focus({ preventScroll: true });
  });
  const turn = (now: number) => { readPad(now); requestAnimationFrame(turn); };
  requestAnimationFrame(turn);
}

let count = 0;
export interface Panel { dialog: HTMLDialogElement; body: HTMLElement }
/**
 * A leaf of dark leather with a brass edge, over the game. It is shown at once and removed when it closes. A panel opened from another one
 * covers it, and closing the lower one closes both.
 */
export function openPanel(root: HTMLElement, kind: string, heading: CopyKey, fill: (panel: Panel) => void, closed?: () => void): HTMLDialogElement {
  const title = el('h2', '', heading), body = el('div', 'body');
  title.id = `panel-${++count}`;
  const dialog = el('dialog', `panel ${kind}`, undefined, ...(corners() as Element[] as HTMLElement[]), el('header', '', undefined, title, rule() as Element as HTMLElement), body);
  dialog.setAttribute('aria-labelledby', title.id);
  const from = document.activeElement as HTMLElement | null, below = open.at(-1);
  dialog.addEventListener('close', () => {
    capture = undefined;
    // Whatever was opened from here goes along
    for (const upper of open.splice(open.indexOf(dialog)).slice(1)) upper.close();
    dialog.remove();
    if (below?.open) below.classList.remove('covered');
    closed?.();
    if (from?.isConnected) from.focus();
  });
  fill({ dialog, body });
  root.append(dialog);
  below?.classList.add('covered');
  open.push(dialog);
  dialog.showModal();
  first(dialog)?.focus();
  return dialog;
}

/** A question with two answers. The careful answer has the focus. */
export function ask(root: HTMLElement, heading: CopyKey, question: CopyKey, yes: CopyKey, no: CopyKey, onYes: () => void): void {
  let sure = false;
  openPanel(root, 'ask', heading, ({ dialog, body }) => {
    const choices = el('nav', 'menu', undefined, entry(no, () => dialog.close()), entry(yes, () => { sure = true; dialog.close(); }));
    body.append(el('p', '', question), choices);
  }, () => { if (sure) onYes(); });
}

/** One line of a menu. more: a second, smaller line that belongs to it but is not part of its name. */
export function entry(key: CopyKey, onClick: () => void, more: readonly Node[] = []): HTMLElement {
  const node = el('button', 'plate', key);
  node.type = 'button';
  node.addEventListener('click', onClick);
  if (!more.length) return node;
  const small = el('small', '', undefined, ...more), row = el('div', 'entry', undefined, node, small);
  small.id = `more-${++count}`;
  node.setAttribute('aria-describedby', small.id);
  return row;
}

/** Runs now and again whenever the player changes to another device, for as long as the node is on the page. */
export function perDevice(node: Node, write: () => void): void {
  write();
  const stop = onDevice(() => { if (node.isConnected) write(); else stop(); });
}

export const label = (key: CopyKey): string => t(key);
