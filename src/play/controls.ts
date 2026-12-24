import { idlePilot, type Pilot } from '../physics/flightModel';

/** Keys by their place on the keyboard, so other layouts keep the same shape under the hand. */
export const KEYS = {
  up: ['KeyW', 'ArrowUp'],
  down: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  beat: ['Space'],
  tuck: ['ShiftLeft', 'ShiftRight'],
  flare: ['KeyE'],
  gust: ['KeyQ'],
  pause: ['Escape', 'KeyP'],
} as const;
type Action = keyof typeof KEYS;
const ACTIONS = new Map<string, Action>(Object.entries(KEYS).flatMap(([action, codes]) => codes.map((code) => [code, action as Action] as const)));

const ARROWS: Record<string, string> = { ArrowUp: '\u2191', ArrowDown: '\u2193', ArrowLeft: '\u2190', ArrowRight: '\u2192' };
/** What is printed on a key, from its code: KeyW is W, ShiftLeft is Shift. */
export const keyCap = (code: string): string => ARROWS[code] ?? code.replace(/^Key/, '').replace(/(?<=.)(Left|Right)$/, '').replace(/^Escape$/, 'Esc');

/** Standard gamepad layout. */
const PAD = { beat: [0, 7], flare: [1, 5], tuck: [6], gust: [2], pause: 9 } as const;
const DEAD = 0.14;
/** Mouse travel in pixels from the middle to the edge of the unseen stick, and how fast that stick drifts back per second. */
const MOUSE_TRAVEL = 260;
const MOUSE_RETURN = { x: 1.1, y: 0.6 };

/** A stick axis without its dead zone, gentler near the middle. */
export function stickAxis(raw: number): number {
  const size = Math.abs(raw);
  if (size < DEAD) return 0;
  return Math.sign(raw) * Math.min(1, (size - DEAD) / (1 - DEAD)) ** 1.5;
}

/** Keyboard, mouse and gamepad in one place. read() gives what the pilot wants now. */
export class Controls {
  private readonly held = new Set<Action>();
  private readonly pilot = idlePilot();
  private readonly mouse = { x: 0, y: 0, beat: false, tuck: false };
  /** Keys ramp up instead of jumping, so a tap is a nudge. */
  private readonly keys = { x: 0, y: 0 };
  private readonly stop = new AbortController();
  private active = false;
  private pausePressed = false;
  private padSeen = false;

  constructor(private readonly surface: HTMLElement, private readonly onPause: () => void) {
    const { signal } = this.stop;
    addEventListener('keydown', (e) => {
      const action = ACTIONS.get(e.code);
      if (!action || !this.active || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      if (action !== 'pause') this.held.add(action);
      else if (!e.repeat) this.onPause();
    }, { signal });
    addEventListener('keyup', (e) => {
      const action = ACTIONS.get(e.code);
      if (action) this.held.delete(action);
    }, { signal });
    surface.addEventListener('mousemove', (e) => {
      if (!this.active || document.pointerLockElement !== surface) return;
      this.mouse.x = Math.max(-1, Math.min(1, this.mouse.x + e.movementX / MOUSE_TRAVEL));
      this.mouse.y = Math.max(-1, Math.min(1, this.mouse.y - e.movementY / MOUSE_TRAVEL));
    }, { signal });
    surface.addEventListener('mousedown', (e) => {
      if (!this.active) return;
      this.lock();
      if (e.button === 0) this.mouse.beat = true;
      if (e.button === 2) this.mouse.tuck = true;
    }, { signal });
    addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouse.beat = false;
      if (e.button === 2) this.mouse.tuck = false;
    }, { signal });
    surface.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
    // Escape leaves pointer lock without a key event, so losing the lock is the pause.
    document.addEventListener('pointerlockchange', () => {
      if (this.active && document.pointerLockElement !== surface) this.onPause();
    }, { signal });
    addEventListener('blur', () => { if (this.active) this.onPause(); }, { signal });
    document.addEventListener('visibilitychange', () => { if (this.active && document.hidden) this.onPause(); }, { signal });
  }

  /** Listen while flying, let go of everything while paused. */
  setActive(active: boolean): void {
    this.active = active;
    this.held.clear();
    Object.assign(this.mouse, { x: 0, y: 0, beat: false, tuck: false });
    this.keys.x = this.keys.y = 0;
    if (active) this.lock();
    else if (document.pointerLockElement === this.surface) document.exitPointerLock();
  }

  dispose(): void {
    this.setActive(false);
    this.stop.abort();
  }

  /** The mouse only steers while the page holds it. Browsers may refuse, and then the next click asks again. */
  private lock(): void {
    if (document.pointerLockElement === this.surface) return;
    try {
      void Promise.resolve(this.surface.requestPointerLock()).catch(() => undefined);
    } catch {
      // No pointer lock here: keyboard and gamepad still work.
    }
  }

  read(dt: number, invertPitch: boolean): Pilot {
    const { pilot, held, mouse, keys } = this;
    const pad = this.pad();
    const start = !!pad?.buttons[PAD.pause]?.pressed;
    if (start && !this.pausePressed) this.onPause();
    this.pausePressed = start;
    if (this.padSeen && !pad && this.active) this.onPause(); // unplugged in the air
    this.padSeen = !!pad;
    if (!this.active) return Object.assign(pilot, idlePilot());

    const axis = (now: number, goal: number) => now + Math.max(-dt * 5, Math.min(dt * 5, goal - now));
    keys.x = axis(keys.x, +held.has('right') - +held.has('left'));
    keys.y = axis(keys.y, +held.has('up') - +held.has('down'));
    mouse.x *= Math.exp(-MOUSE_RETURN.x * dt);
    mouse.y *= Math.exp(-MOUSE_RETURN.y * dt);
    const button = (list: readonly number[]) => (pad ? Math.max(...list.map((i) => pad.buttons[i]?.value ?? 0)) : 0);
    const limit = (v: number) => Math.max(-1, Math.min(1, v));
    pilot.roll = limit(keys.x + mouse.x + stickAxis(pad?.axes[0] ?? 0));
    pilot.pitch = limit(keys.y + mouse.y - stickAxis(pad?.axes[1] ?? 0)) * (invertPitch ? -1 : 1);
    pilot.beat = Math.max(+(held.has('beat') || mouse.beat), button(PAD.beat));
    pilot.tuck = Math.max(+(held.has('tuck') || mouse.tuck), button(PAD.tuck));
    pilot.flare = Math.max(+held.has('flare'), button(PAD.flare));
    pilot.gust = Math.max(+held.has('gust'), button(PAD.gust));
    return pilot;
  }

  private pad(): Gamepad | undefined {
    for (const pad of navigator.getGamepads?.() ?? []) if (pad?.connected && pad.mapping === 'standard') return pad;
    return undefined;
  }
}
