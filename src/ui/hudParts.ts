import * as THREE from 'three/webgpu';
import { written, type CopyKey } from '../core/copy';
import { el, named, svg, words } from './dom';
import { icon, type IconName } from './icons';

/*
 * What the screens in flight, in a fight and in the story are made of. Everything here may be called in every frame: it writes nothing but
 * transform and opacity, and only when they change, so the page never has to be laid out again while the game runs.
 */

/** The window's size in CSS pixels, kept here because reading it can force a layout. */
export const view = { width: 1280, height: 720 };
if (typeof window !== 'undefined') {
  const measure = () => { view.width = innerWidth; view.height = innerHeight; };
  measure();
  addEventListener('resize', measure);
}

/** Fades a node in and out. The time it takes is in the style sheet. */
export class Fade {
  private lit: boolean | undefined;
  constructor(readonly node: HTMLElement | SVGElement, lit = false) { this.set(lit); }
  set(lit: boolean): void {
    if (lit === this.lit) return;
    this.lit = lit;
    this.node.style.opacity = lit ? '1' : '0';
  }
}

/** A number on little wheels, like the counter of an old instrument. Turning a wheel is only a transform. full: with zeros in front. */
export class Digits {
  readonly node: HTMLElement;
  private readonly wheels: HTMLElement[];
  private shown = -1;

  constructor(places: number, private readonly full = false) {
    this.wheels = Array.from({ length: places }, () => words('i', '', '0\n1\n2\n3\n4\n5\n6\n7\n8\n9'));
    this.node = el('span', 'wheels', undefined, ...this.wheels.map((wheel) => el('span', '', undefined, wheel)));
    this.node.style.width = `${places * 0.56 + 0.04}em`;
    this.node.setAttribute('aria-hidden', 'true');
    this.set(0);
  }

  set(value: number): void {
    const next = Math.min(Math.max(Math.round(value), 0), 10 ** this.wheels.length - 1);
    if (next === this.shown) return;
    const was = this.shown;
    this.shown = next;
    this.wheels.forEach((wheel, i) => {
      const unit = 10 ** (this.wheels.length - 1 - i), digit = Math.floor(next / unit) % 10, seen = this.full || next >= unit || unit === 1;
      if (was >= 0 && digit === Math.floor(was / unit) % 10 && seen === (this.full || was >= unit || unit === 1)) return;
      wheel.style.transform = `translateY(${-digit * 10}%)`;
      wheel.style.opacity = seen ? '1' : '0';
    });
  }
}

/** A number with its name above and its unit behind. */
export class Counter {
  readonly node: HTMLElement;
  private readonly digits: Digits;
  constructor(label: CopyKey, unit: CopyKey | undefined, places: number) {
    this.digits = new Digits(places);
    this.node = el('p', 'counter', undefined, el('span', 'name', label), this.digits.node, ...(unit && written(unit) ? [el('span', 'unit', unit)] : []));
  }
  set(value: number): void {
    this.digits.set(value);
  }
}

/** A slim bar with cut ends and a sign beside it. share is 0..1. */
export class Meter {
  readonly node: HTMLElement;
  private readonly fill = el('i');
  private readonly alarm = el('em');
  private shown = -1;
  private low = false;

  constructor(kind: string, name: CopyKey, sign?: IconName) {
    const bar = named(el('span', 'bar', undefined, this.fill, this.alarm), name);
    bar.setAttribute('role', 'meter');
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', '100');
    this.node = el('div', `meter ${kind}`, undefined, ...(sign ? [icon(sign) as Element as HTMLElement] : []), bar);
  }

  set(share: number, warnsBelow = 0): void {
    const next = Math.round(Math.min(Math.max(share, 0), 1) * 200) / 200, low = share < warnsBelow;
    if (next !== this.shown) {
      this.shown = next;
      this.fill.style.transform = `scaleX(${next})`;
    }
    if (low !== this.low) this.alarm.style.opacity = (this.low = low) ? '1' : '0';
  }
}

/** The storm charge: an arc of lightning round the other meters, after plate 24. Its length is a turn of the arc behind a half mask. */
export class StormGauge {
  readonly node: HTMLElement;
  private readonly arc: SVGSVGElement;
  constructor() {
    this.arc = svg('0 0 100 100', 'charge', { d: 'M50 4A46 46 0 0 0 50 96' });
    this.node = named(el('div', 'storm', undefined, svg('0 0 100 100', 'ring', { d: 'M50 1A49 49 0 0 0 50 99M50 9A41 41 0 0 0 50 91' }) as Element as HTMLElement, el('div', 'half', undefined, this.arc as Element as HTMLElement)), 'hud.storm_gauge_label');
    this.node.setAttribute('role', 'meter');
  }
  set(share: number): void {
    this.arc.style.transform = `rotate(${(-180 * (1 - Math.min(Math.max(share, 0), 1))).toFixed(0)}deg)`;
  }
}

export interface Seen { x: number; y: number; outside: boolean; turn: number; away: number }
const point = new THREE.Vector3();
/** Where a place in the world is on the screen, in pixels. Places out of sight are put at the edge, on the side where they are. */
export function project(at: THREE.Vector3, camera: THREE.PerspectiveCamera, out: Seen): Seen {
  out.away = camera.position.distanceTo(at);
  point.copy(at).applyMatrix4(camera.matrixWorldInverse);
  const behind = point.z > -0.1, side = point.x < 0 ? -1 : 1;
  point.applyMatrix4(camera.projectionMatrix);
  let { x, y } = point;
  // What lies behind is shown at the left or right, where the player has to turn, and never at the bottom, where speech is
  if (behind) { x = side; y = -0.2; }
  const reach = Math.max(Math.abs(x) / 0.94, Math.abs(y) / 0.88);
  out.outside = behind || reach > 1;
  if (out.outside) { x /= reach; y /= reach; }
  out.turn = Math.atan2(x * view.width, y * view.height);
  out.x = (x + 1) * 0.5 * view.width;
  out.y = (1 - y) * 0.5 * view.height;
  return out;
}
export const nowhere = (): Seen => ({ x: 0, y: 0, outside: false, turn: 0, away: 0 });

/** Writes only what has changed by at least a quarter of a pixel. */
export function moveTo(node: HTMLElement, x: number, y: number): void {
  const next = [x, y].map((v) => `${Math.round(v * 4) / 4}px`).join(' ');
  if (node.dataset.at === next) return;
  node.dataset.at = next;
  node.style.translate = next;
}

/** Parts of the screen that step aside for whatever they would cover: a goal, a rival. */
export class Shy {
  private readonly parts: { fade: Fade; box?: DOMRect }[] = [];
  private readonly watcher = new ResizeObserver(() => { this.stale = true; });
  private stale = true;

  add(node: HTMLElement): void {
    this.parts.push({ fade: new Fade(node, true) });
    this.watcher.observe(node);
  }

  dispose(): void {
    this.watcher.disconnect();
  }

  /** places: what must stay in sight, in pixels. */
  check(places: readonly Seen[]): void {
    if (this.stale) {
      this.stale = false;
      for (const part of this.parts) part.box = part.fade.node.getBoundingClientRect();
    }
    const room = 0.03 * view.height;
    for (const { fade, box } of this.parts) {
      fade.set(!box || !places.some(({ x, y }) => x > box.left - room && x < box.right + room && y > box.top - room && y < box.bottom + room));
    }
  }
}

/** Speed and height at the lower right. They step back in calm, steady flight, and come when something changes. */
export class Instruments {
  readonly node: HTMLElement;
  private readonly speed = new Counter('hud.airspeed_label', 'hud.unit_speed', 3);
  private readonly height = new Counter('hud.altitude_label', 'hud.unit_height', 4);
  private readonly fade: Fade;
  private readonly slow = { speed: 0, height: 0 };
  private awake = 6;

  constructor() {
    this.node = el('div', 'instruments', undefined, this.speed.node, this.height.node);
    this.fade = new Fade(this.node);
  }

  /** speed in m/s, height in m. */
  show(motion: { speed: number; height: number } | undefined, dt: number): void {
    if (!motion) return this.fade.set(false);
    const { speed, height } = motion, { slow } = this, lag = 1 - Math.exp(-dt / 2.2);
    slow.speed += (speed - slow.speed) * lag;
    slow.height += (height - slow.height) * lag;
    if (Math.abs(speed - slow.speed) > 3.5 || Math.abs(height - slow.height) > 14 || height < 45) this.awake = 3.5;
    this.awake -= dt;
    this.fade.set(this.awake > 0);
    if (this.awake < -1) return;
    this.speed.set(speed * 3.6);
    this.height.set(height);
  }
}

/** A short line at the top: news in brass, danger between chevrons, after plate 24. */
export class Notices {
  readonly node = el('p', 'notice');
  private readonly fade: Fade;
  private shown?: CopyKey | undefined;
  private worded = true;

  constructor() {
    this.node.setAttribute('role', 'status');
    this.fade = new Fade(this.node);
  }

  /** words: false leaves only the chevrons of a danger, for when something else is being read. */
  show(key: CopyKey | undefined, tone: 'news' | 'danger' = 'news', words = true): void {
    this.fade.set(!!key && (words || tone === 'danger'));
    if (key && words !== this.worded) this.node.classList.toggle('wordless', !(this.worded = words));
    if (!key || key === this.shown) { this.shown = key; return; }
    this.shown = key;
    const chevrons = () => svg('0 0 40 24', 'chevrons', { d: 'M4 4L12 12L4 20M15 4L23 12L15 20M26 4L34 12L26 20' }) as Element as HTMLElement;
    this.node.className = `notice ${tone}${words ? '' : ' wordless'}`;
    this.node.replaceChildren(...(tone === 'danger' ? [chevrons(), el('span', '', key), chevrons()] : [el('span', '', key)]));
  }
}
