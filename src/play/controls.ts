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
  breath: ['KeyR'],
  lock: ['KeyC'],
  vault: ['KeyV'],
  siphon: ['KeyG'],
  pause: ['Escape', 'KeyP'],
} as const;
type Action = keyof typeof KEYS;
/** The same keys on foot. Mouse0 and Mouse2 are the left and right mouse buttons. */
export const FOOT_KEYS = {
  up: KEYS.up, down: KEYS.down, left: KEYS.left, right: KEYS.right,
  run: ['ShiftLeft', 'ShiftRight'],
  jump: ['Space'],
  use: ['KeyE'],
  tool: ['KeyF', 'Mouse0'],
  burst: ['KeyR', 'Mouse2'],
} as const;
/** The four direction keys in the order they lie under the hand. */
export const STEER_KEYS = [FOOT_KEYS.up[0], FOOT_KEYS.left[0], FOOT_KEYS.down[0], FOOT_KEYS.right[0]] as const;
type FootAction = keyof typeof FOOT_KEYS;
const KNOWN = new Set<string>([...Object.values(KEYS), ...Object.values(FOOT_KEYS)].flat());
const PAUSE: readonly string[] = KEYS.pause;

/** Every list of keys that can be changed, as air.beat or foot.jump. The directions are the same lists on both sides. */
const LISTS = Object.fromEntries([
  ...Object.entries(KEYS).filter(([name]) => name !== 'pause').map(([name, codes]) => [`air.${name}`, codes]),
  ...Object.entries(FOOT_KEYS).filter(([, codes]) => !Object.values<readonly string[]>(KEYS).includes(codes)).map(([name, codes]) => [`foot.${name}`, codes]),
]) as unknown as Record<string, string[]>;
const FIRST_KEYS = structuredClone(LISTS);

/** Take over the keys that the player chose, as saved by changedKeys(). The lists change in place, so prompts that hold one follow. */
export function bindKeys(keys: Readonly<Record<string, readonly string[]>>): void {
  for (const [name, list] of Object.entries(LISTS)) list.splice(0, list.length, ...(keys[name] ?? FIRST_KEYS[name]!));
  (STEER_KEYS as unknown as string[]).splice(0, 4, KEYS.up[0], KEYS.left[0], KEYS.down[0], KEYS.right[0]);
  KNOWN.clear();
  for (const code of [...Object.values(LISTS).flat(), ...PAUSE]) KNOWN.add(code);
}
export const changedKeys = (): Record<string, string[]> =>
  Object.fromEntries(Object.entries(LISTS).filter(([name, list]) => list.join() !== FIRST_KEYS[name]!.join()).map(([name, list]) => [name, [...list]]));

/** Give an action another first key. Whatever had that key before gets the old one, so nothing is ever left without. */
export function rebind(name: string, code: string): void {
  const list = LISTS[name];
  if (!list || PAUSE.includes(code) || list[0] === code) return;
  const before = structuredClone(LISTS), old = list[0]!, [ground] = name.split('.');
  // The directions steer both in the air and on foot
  const shared = ['air.up', 'air.down', 'air.left', 'air.right'];
  for (const [other, codes] of Object.entries(LISTS)) {
    if (codes === list || !(other.startsWith(ground!) || shared.includes(name) || shared.includes(other))) continue;
    const at = codes.indexOf(code);
    if (at >= 0) codes.splice(at, 1, ...(codes.includes(old) ? [] : [old]));
  }
  list.splice(0, list.length, code, ...list.slice(1).filter((c) => c !== code));
  // A key of the directions, asked for on foot, may leave its old holder with a key that is taken in the air. Then nothing changes
  const clash = ['air', 'foot'].some((side) => {
    const all = Object.entries(LISTS).filter(([other]) => other.startsWith(side) || shared.includes(other)).flatMap(([, codes]) => codes);
    return new Set(all).size < all.length;
  });
  bindKeys(structuredClone(clash ? before : LISTS));
}

/** What the player wants while walking. x is right and y forwards, as seen by the camera. Turns of the view in radians. */
export interface FootWish { x: number; y: number; run: boolean; jump: boolean; use: boolean; tool: boolean; burst: boolean; turn: number; tilt: number }
export const idleFeet = (): FootWish => ({ x: 0, y: 0, run: false, jump: false, use: false, tool: false, burst: false, turn: 0, tilt: 0 });

const ARROWS: Record<string, string> = { ArrowUp: '\u2191', ArrowDown: '\u2193', ArrowLeft: '\u2190', ArrowRight: '\u2192' };
/** What is printed on a key, from its code: KeyW is W, ShiftLeft is Shift. */
export const keyCap = (code: string): string => ARROWS[code] ?? code.replace(/^Key/, '').replace(/(?<=.)(Left|Right)$/, '').replace(/^Escape$/, 'Esc');

/** Standard gamepad layout. */
export const PAD = { beat: [0, 7], flare: [1, 5], tuck: [6], gust: [2], breath: [3], lock: [11], vault: [10], siphon: [4], pause: 9 } as const;
export const FOOT_PAD: Record<Exclude<FootAction, 'up' | 'down' | 'left' | 'right'>, readonly number[]> = { run: [4, 6, 10], jump: [0], use: [2], tool: [5, 7], burst: [3] };
/** Radians per pixel of mouse travel, and per second with the stick held over. */
const LOOK = { mouse: 0.0024, stick: 2.8 };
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
  private readonly held = new Set<string>();
  /** Keys that went down since the last read, so that a quick tap is never lost. */
  private readonly tapped = new Set<string>();
  private readonly feet = idleFeet();
  private readonly look = { x: 0, y: 0 };
  private readonly padHeld = new Set<string>();
  private readonly pilot = idlePilot();
  /** The hook was thrown since the last read() in flight. */
  hooked = false;
  /** Breath is held in flight, and the target key went down since the last read(). */
  fire = false;
  aimed = false;
  /** Vael holds the wings open to the storm. */
  siphon = false;
  /** Pressed since the last read(): jump off, whistle (the use key), and open or fold the glider (the beat key). */
  vaulted = false;
  whistled = false;
  opened = false;
  /** The grapple's key is held. */
  hooking = false;
  /** Wings are held spread. */
  spread = false;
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
      if (!KNOWN.has(e.code) || !this.active || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      if (!PAUSE.includes(e.code)) this.press(e.code, e.repeat);
      else if (!e.repeat) this.onPause();
    }, { signal });
    addEventListener('keyup', (e) => this.held.delete(e.code), { signal });
    surface.addEventListener('mousemove', (e) => {
      if (!this.active || document.pointerLockElement !== surface) return;
      this.look.x += e.movementX;
      this.look.y += e.movementY;
      this.mouse.x = Math.max(-1, Math.min(1, this.mouse.x + e.movementX / MOUSE_TRAVEL));
      this.mouse.y = Math.max(-1, Math.min(1, this.mouse.y - e.movementY / MOUSE_TRAVEL));
    }, { signal });
    surface.addEventListener('mousedown', (e) => {
      if (!this.active) return;
      this.lock();
      this.press(`Mouse${e.button}`, false);
      if (e.button === 0) this.mouse.beat = true;
      if (e.button === 2) this.mouse.tuck = true;
    }, { signal });
    addEventListener('mouseup', (e) => {
      this.held.delete(`Mouse${e.button}`);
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
    this.tapped.clear();
    this.look.x = this.look.y = 0;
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

  private press(code: string, repeat: boolean): void {
    this.held.add(code);
    if (!repeat) this.tapped.add(code);
  }

  /** The gamepad, after acting on its start button and on being unplugged. */
  poll(): Gamepad | undefined {
    const pad = this.pad();
    const start = !!pad?.buttons[PAD.pause]?.pressed;
    if (start && !this.pausePressed) this.onPause();
    this.pausePressed = start;
    if (this.padSeen && !pad && this.active) this.onPause(); // unplugged in the air
    this.padSeen = !!pad;
    return pad;
  }

  /** What the walker wants now. */
  readFeet(dt: number): FootWish {
    const { feet, held, tapped, look, padHeld } = this;
    const pad = this.poll();
    if (!this.active) return Object.assign(feet, idleFeet());
    const down = (action: FootAction) => FOOT_KEYS[action].some((code) => held.has(code) || tapped.has(code));
    const limit = (v: number) => Math.max(-1, Math.min(1, v));
    feet.x = limit(+down('right') - +down('left') + stickAxis(pad?.axes[0] ?? 0));
    feet.y = limit(+down('up') - +down('down') - stickAxis(pad?.axes[1] ?? 0));
    for (const action of ['run', 'jump', 'use', 'tool', 'burst'] as const) {
      const onPad = FOOT_PAD[action].some((i) => pad?.buttons[i]?.pressed);
      if (action === 'run') feet.run = down('run') || onPad;
      else feet[action] = FOOT_KEYS[action].some((code) => tapped.has(code)) || (onPad && !padHeld.has(action));
      if (onPad) padHeld.add(action);
      else padHeld.delete(action);
    }
    feet.turn = -look.x * LOOK.mouse - stickAxis(pad?.axes[2] ?? 0) * LOOK.stick * dt;
    feet.tilt = -look.y * LOOK.mouse - stickAxis(pad?.axes[3] ?? 0) * LOOK.stick * 0.7 * dt;
    look.x = look.y = 0;
    tapped.clear();
    return feet;
  }

  /** What the pilot wants now. */
  read(dt: number, invertPitch: boolean): Pilot {
    const { pilot, mouse, keys } = this;
    const held = { has: (action: Action) => KEYS[action].some((code) => this.held.has(code)) };
    const pad = this.poll();
    const pressed = !!pad?.buttons[2]?.pressed;
    this.hooked = FOOT_KEYS.tool.some((code) => this.tapped.has(code)) || (pressed && !this.padHeld.has('hook'));
    if (pressed) this.padHeld.add('hook');
    else this.padHeld.delete('hook');
    const locks = PAD.lock.some((i) => pad?.buttons[i]?.pressed);
    this.aimed = this.active && (KEYS.lock.some((code) => this.tapped.has(code)) || (locks && !this.padHeld.has('lock')));
    if (locks) this.padHeld.add('lock');
    else this.padHeld.delete('lock');
    const hit = (name: string, keys: readonly string[], buttons: readonly number[]) => {
      const down = buttons.some((i) => pad?.buttons[i]?.pressed), fresh = down && !this.padHeld.has(name);
      if (down) this.padHeld.add(name);
      else this.padHeld.delete(name);
      return this.active && (keys.some((code) => this.tapped.has(code)) || fresh);
    };
    this.vaulted = hit('vault', KEYS.vault, PAD.vault);
    this.whistled = hit('whistle', FOOT_KEYS.use, [1]);
    this.opened = hit('open', KEYS.beat, [0]);
    this.spread = this.active && (held.has('flare') || PAD.flare.some((i) => !!pad?.buttons[i]?.pressed));
    this.hooking = this.active && (this.held.has(FOOT_KEYS.tool[0]) || pressed);
    this.fire = this.active && (KEYS.breath.some((code) => this.held.has(code) || this.tapped.has(code)) || PAD.breath.some((i) => !!pad?.buttons[i]?.pressed));
    this.siphon = this.active && (KEYS.siphon.some((code) => this.held.has(code)) || PAD.siphon.some((i) => !!pad?.buttons[i]?.pressed));
    this.tapped.clear();
    this.look.x = this.look.y = 0;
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
