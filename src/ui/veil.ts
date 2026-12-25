import { t, type CopyKey } from '../core/copy';
import { el, words } from './dom';

/**
 * Bright mist that rolls over the picture and off again, where other games cut to black. It only changes opacity, so it goes on smoothly while the
 * page is busy loading behind it.
 */
export class Veil {
  private readonly text = words('p', '', '');
  private readonly line = el('b');
  private far = 0;
  private readonly node = el('div', 'veil', undefined, el('i'), el('i'), this.text, el('span', 'path', undefined, this.line));
  private waiting = 0;

  /** It covers the page from the start, until open() is called. */
  constructor(host: HTMLElement, tip: CopyKey) {
    this.text.setAttribute('role', 'status');
    this.text.textContent = t(tip);
    this.node.classList.add('closed', 'at-once');
    host.append(this.node);
  }

  /** How much has been fetched, 0..1. The line never runs back, although new things are found on the way. */
  progress(share: number): void {
    if (share <= this.far) return;
    this.far = share;
    this.line.style.transform = `scaleX(${share})`;
  }

  /** The line begins anew, for another wait. */
  again(): void {
    this.far = 0;
    this.line.style.transform = 'scaleX(0)';
  }

  /** Cover the picture from one moment to the next, where it is bright mist or darkness already. */
  cut(tone: 'mist' | 'ink'): void {
    this.node.className = `veil closed at-once ${tone}`;
    this.text.style.opacity = '0';
  }

  /** Cover the picture. Resolves when nothing can be seen through it any more. tip appears if it takes long. */
  async close(tip?: CopyKey): Promise<void> {
    this.node.className = 'veil closed mist';
    clearTimeout(this.waiting);
    if (tip) this.waiting = window.setTimeout(() => { this.text.textContent = t(tip); this.text.style.opacity = '1'; }, 1900);
    await new Promise((done) => setTimeout(done, 1150));
  }

  open(): void {
    clearTimeout(this.waiting);
    this.text.style.opacity = '0';
    void this.node.offsetWidth; // so that it fades from where it is
    this.node.classList.remove('closed', 'at-once');
  }
}
