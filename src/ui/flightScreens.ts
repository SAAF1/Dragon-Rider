import type { CopyKey } from '../core/copy';
import type { FlightNotice } from '../play/session';
import { button, el } from './dom';

export interface FlightHud {
  /** Show at most one message. Cheap to call every frame. */
  show(notice: FlightNotice): void;
}

/** What the player sees while flying: the controls for a moment, and one line when the air changes. */
export function flightHud(root: HTMLElement): FlightHud {
  const line = el('p', 'notice');
  line.setAttribute('role', 'status');
  const hint = el('p', 'hint', 'hud.controls_hint');
  root.replaceChildren(el('div', 'hud', undefined, line, hint));
  hint.addEventListener('animationend', () => hint.remove());
  const texts: Record<'stall' | 'thermal' | 'jet', HTMLElement> = {
    stall: el('span', 'warn', 'hud.stall_warning'), thermal: el('span', '', 'hud.thermal_detected'), jet: el('span', '', 'hud.jetstream_entered'),
  };
  let shown: keyof typeof texts | undefined;
  return {
    show(notice) {
      const next = notice.stall ? 'stall' : notice.thermal ? 'thermal' : notice.jet ? 'jet' : undefined;
      if (next === shown) return;
      shown = next;
      line.replaceChildren(...(next ? [texts[next]] : []));
    },
  };
}

const CONTROLS: CopyKey[] = ['ui.controls.steer', 'ui.controls.beat', 'ui.controls.tuck', 'ui.controls.flare', 'ui.controls.gamepad'];

/** Opens over the flight. Closing it by any route other than the title button flies on. */
export function pauseDialog(root: HTMLElement, on: { resume: () => void; title: () => void }): HTMLDialogElement {
  const heading = el('h2', '', 'ui.pause.heading');
  heading.id = 'pause-heading';
  const list = el('ul', 'controls', undefined, ...CONTROLS.map((key) => el('li', '', key)));
  let leaving = false;
  const dialog: HTMLDialogElement = el('dialog', '', undefined, heading, list, el('nav', 'menu', undefined,
    button('ui.pause.resume', () => dialog.close()),
    button('ui.pause.to_title', () => { leaving = true; dialog.close(); }),
  ));
  dialog.setAttribute('aria-labelledby', heading.id);
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (leaving) on.title();
    else on.resume();
  });
  root.append(dialog);
  dialog.showModal();
  return dialog;
}
