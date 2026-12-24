import { written, type CopyKey } from '../core/copy';
import type { FlightState } from '../physics/flightModel';
import { FOOT_KEYS, keyCap, KEYS, STEER_KEYS } from '../play/controls';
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
  ['beat', 'ui.controls.flap'], ['tuck', 'ui.controls.tuck'], ['flare', 'ui.controls.brake'], ['gust', 'ui.controls.gust'], ['breath', 'ui.controls.breath'], ['siphon', 'ui.controls.siphon'], ['lock', 'ui.controls.lock_on'], ['pause', 'ui.controls.pause'],
];

/** Every action with its keys. With pitch inverted, the two pitch keys change places. */
export function controlList(invertPitch: boolean): HTMLElement {
  const swap = { up: 'down', down: 'up' } as const;
  return el('ul', 'controls', undefined, ...CONTROLS.map(([action, label]) => {
    const codes = KEYS[invertPitch && (action === 'up' || action === 'down') ? swap[action] : action];
    return row(codes, label);
  }));
}

const row = (codes: readonly string[], label: CopyKey) => el('li', '', undefined, el('span', 'keys', undefined, ...caps(codes)), el('span', '', label));

/** The keys as they look on the keyboard. Mouse buttons are left out. */
export function caps(codes: readonly string[]): HTMLElement[] {
  return [...new Set(codes.filter((code) => !code.startsWith('Mouse')).map(keyCap))].map((cap) => {
    const key = el('kbd');
    key.textContent = cap;
    return key;
  });
}

/** The controls on foot, for the pause screen. */
export const footControlList = (): HTMLElement => el('ul', 'controls', undefined,
  row([...STEER_KEYS, FOOT_KEYS.run[0]], 'ui.controls.move'),
  row(FOOT_KEYS.jump, 'ui.controls.jump'), row(FOOT_KEYS.use, 'ui.controls.interact'), row(FOOT_KEYS.tool, 'ui.controls.grapple'),
  row(FOOT_KEYS.tool, 'ui.controls.torch'), ...(written('ui.controls.spark') ? [row(FOOT_KEYS.burst, 'ui.controls.spark')] : []), row(KEYS.pause, 'ui.controls.pause'),
);

/** A label with a number that only touches the page when the number changes. */
export function gauge(label: CopyKey): { node: HTMLElement; set(value: number): void } {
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
export function pauseDialog(
  root: HTMLElement, controls: HTMLElement, on: { resume: () => void; retry?: () => void; title: () => void },
): HTMLDialogElement {
  const heading = el('h2', '', 'ui.pause.title');
  heading.id = 'pause-heading';
  let choice = on.resume;
  const dialog: HTMLDialogElement = el('dialog', '', undefined, heading, controls, el('nav', 'menu', undefined,
    button('ui.pause.resume', () => dialog.close()),
    ...(on.retry ? [button('ui.pause.retry', () => { choice = on.retry!; dialog.close(); })] : []),
    button('ui.pause.quit', () => { choice = on.title; dialog.close(); }),
  ));
  dialog.setAttribute('aria-labelledby', heading.id);
  dialog.addEventListener('close', () => {
    dialog.remove();
    choice();
  });
  root.append(dialog);
  dialog.showModal();
  return dialog;
}
