import { device } from './device';
import { el, svg, words } from './dom';
import { Fade } from './hudParts';
import { t } from '../core/copy';

/** Seconds without the mouse before the sign comes, and how long it stays: some play without one. */
const AFTER = 1.8, FOR = 14;

/** Asks for a click on the picture when the browser has not handed over the mouse, because then it cannot turn the view and nothing else would say why. */
export class MouseSign {
  private readonly node = el('div', 'mouse-sign', undefined,
    svg('0 0 24 24', 'icon', { d: 'M8 3H16L19 6V17L15 21H9L5 17V6ZM12 3V10M5 10H19' }, { d: 'M8 3H12V10H5V6Z', className: 'filled' }) as Element as HTMLElement, words('span', '', t('ui.controls.look')));
  private readonly fade = new Fade(this.node);
  private missing = 0;

  constructor(host: HTMLElement) {
    this.node.setAttribute('role', 'status');
    host.append(this.node);
  }

  show(mouseless: boolean, dt: number): void {
    this.missing = mouseless && device() === 'keys' ? this.missing + dt : 0;
    this.fade.set(this.missing > AFTER && this.missing < AFTER + FOR);
  }
}
