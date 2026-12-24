/** Which device the player used last, so that prompts show its keys. */
export type Device = 'keys' | 'pad';

let now: Device = 'keys';
/** PlayStation pads print other names on their shoulders. */
let sony = false;
const listeners = new Set<() => void>();

export const device = (): Device => now;
export const isSony = (): boolean => sony;

/** Calls back whenever the player changes over. Returns a function that stops it. */
export function onDevice(call: () => void): () => void {
  listeners.add(call);
  return () => listeners.delete(call);
}

export function used(next: Device, id = ''): void {
  const print = next === 'pad' ? /sony|054c|playstation|dualse|dualshock/i.test(id) : sony;
  if (next === now && print === sony) return;
  now = next;
  sony = print;
  document.documentElement.dataset.device = next;
  for (const call of [...listeners]) call();
}

/** The gamepad in use, and whether anything on it moves. */
export function pad(): Gamepad | undefined {
  for (const one of navigator.getGamepads?.() ?? []) if (one?.connected && one.mapping === 'standard') return one;
  return undefined;
}
export const stirs = (one: Gamepad): boolean => one.buttons.some((b) => b.pressed) || one.axes.some((a) => Math.abs(a) > 0.5);
