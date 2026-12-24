import type { CopyKey } from '../core/copy';
import type { FlightState } from '../physics/flightModel';
import { keyCap, KEYS } from '../play/controls';
import type { FlightNotice } from '../play/session';
import { button, el } from './dom';

export interface FlightHud {
  /** Show speed, height and at most one message. Cheap to call every frame. */
  show(state: FlightState, notice: FlightNotice): void;
}

/** Most urgent first. */
const NOTICES: [keyof FlightNotice, CopyKey][] = [
  ['stall', 'hud.stall_warning'], ['edge', 'hud.world_edge'], ['crash', 'hud.crash_recover'], ['thermal', 'hud.thermal_detected'], ['jet', 'hud.jetstream_entered'],
];

const CONTROLS: [keyof typeof KEYS, CopyKey][] = [
  ['up', 'ui.controls.pitch_up'], ['down', 'ui.controls.pitch_down'], ['left', 'ui.controls.roll_left'], ['right', 'ui.controls.roll_right'],
  ['beat', 'ui.controls.flap'], ['tuck', 'ui.controls.tuck'], ['flare', 'ui.controls.brake'], ['gust', 'ui.controls.gust'], ['pause', 'ui.controls.pause'],
];

/** Every action with its keys. With pitch inverted, the two pitch keys change places. */
function controlList(invertPitch: boolean): HTMLElement {
  const swap = { up: 'down', down: 'up' } as const;
  return el('ul', 'controls', undefined, ...CONTROLS.map(([action, label]) => {
    const codes = KEYS[invertPitch && (action === 'up' || action === 'down') ? swap[action] : action];
    const caps = [...new Set(codes.map(keyCap))].map((cap) => {
      const key = el('kbd');
      key.textContent = cap;
      return key;
    });
    return el('li', '', undefined, el('span', 'keys', undefined, ...caps), el('span', '', label));
  }));
}

/** A label with a number that only touches the page when the number changes. */
function gauge(label: CopyKey): { node: HTMLElement; set(value: number): void } {
  const number = el('strong');
  let shown = NaN;
  return {
    node: el('p', '', undefined, el('span', '', label), number),
    set(value) {
      const next = Math.round(value);
      if (next === shown) return;
      shown = next;
      number.textContent = String(next);
    },
  };
}

/** What the player sees while flying: speed, height, one line when something changes, and the controls for a moment. */
export function flightHud(root: HTMLElement, invertPitch: boolean): FlightHud {
  const line = el('p', 'notice');
  line.setAttribute('role', 'status');
  const hint = el('div', 'hint', undefined, controlList(invertPitch));
  hint.addEventListener('animationend', () => hint.remove());
  const speed = gauge('hud.airspeed_label'), height = gauge('hud.altitude_label');
  root.replaceChildren(el('div', 'hud', undefined, line, hint, el('div', 'gauges', undefined, speed.node, height.node)));
  const texts = new Map(NOTICES.map(([kind, key]) => [kind, el('span', kind === 'stall' ? 'warn' : '', key)]));
  let shown: keyof FlightNotice | undefined;
  return {
    show(state, notice) {
      speed.set(state.airspeed);
      height.set(state.position.y);
      let next: keyof FlightNotice | undefined;
      for (const [kind] of NOTICES) {
        if (!notice[kind]) continue;
        next = kind;
        break;
      }
      if (next === shown) return;
      shown = next;
      line.replaceChildren(...(next ? [texts.get(next)!] : []));
    },
  };
}

/** Opens over the flight. Closing it by any route other than the title button flies on. */
export function pauseDialog(root: HTMLElement, invertPitch: boolean, on: { resume: () => void; title: () => void }): HTMLDialogElement {
  const heading = el('h2', '', 'ui.pause.title');
  heading.id = 'pause-heading';
  let leaving = false;
  const dialog: HTMLDialogElement = el('dialog', '', undefined, heading, controlList(invertPitch), el('nav', 'menu', undefined,
    button('ui.pause.resume', () => dialog.close()),
    button('ui.pause.quit', () => { leaving = true; dialog.close(); }),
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
