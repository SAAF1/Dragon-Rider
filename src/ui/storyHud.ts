import * as THREE from 'three/webgpu';
import { t, written, type CopyKey } from '../core/copy';
import { FOOT_KEYS } from '../play/controls';
import type { Hint } from '../story/runner';
import { el } from './dom';
import { caps, gauge } from './flightScreens';

export interface Mark { at: THREE.Vector3; kind: 'goal' | 'danger' }
/** What the lynx fight shows: how many lynx are gone, how often the egg was jostled, and the torch's charge. */
export interface Tally { gone: number; of: number; jostles: number; lives: number; charge: number }
export interface HudState {
  hint?: Hint;
  marks: readonly Mark[];
  curtain: number;
  /** A quiet scene: only speech and keys on screen. */
  quiet: boolean;
  tally?: Tally;
  flying?: { speed: number; height: number } | false | undefined;
  /** On the sly: whether light is about, and how sure the watch is, 0..1. */
  watch?: { near: boolean; seen: number };
}

const NOTICE_FOR = 3.2;
/** Reading time for a line of speech, in seconds. */
export const lineSeconds = (text: string): number => 1.6 + text.length * 0.052;

const point = new THREE.Vector3();

/** Everything on screen during the story: goal, speech, keys to press, and marks in the world. Follows plates 23 and 24. */
export class StoryHud {
  private readonly goal = el('section', 'goal');
  private readonly notice = el('p', 'notice');
  private readonly speech = el('p', 'speech');
  private readonly key = el('p', 'key');
  private readonly marks = el('div', 'marks');
  private readonly tally = el('div', 'tally');
  private readonly curtain = el('div', 'curtain');
  private readonly card = el('h2', 'card');
  private readonly speed = gauge('hud.airspeed_label');
  private readonly height = gauge('hud.altitude_label');
  private readonly gauges = el('div', 'gauges', undefined, this.speed.node, this.height.node);
  private readonly charge = el('i');
  private readonly queue: CopyKey[] = [];
  private lineLeft = 0;
  private noticeLeft = 0;
  private cardLeft = 0;
  private readonly wary = el('i');
  private readonly eye = el('div', 'eye', undefined, el('span', 'calm', 'hud.hidden'), el('span', 'alert', 'hud.stealth_alert'), el('b', '', undefined, this.wary));
  private hinted = '';
  private tallied = '';

  constructor(root: HTMLElement) {
    this.speech.setAttribute('role', 'status');
    this.notice.setAttribute('role', 'status');
    this.eye.hidden = this.gauges.hidden = this.tally.hidden = this.card.hidden = this.key.hidden = this.speech.hidden = true;
    root.replaceChildren(el('div', 'story', undefined, this.marks, this.goal, this.tally, this.eye, this.notice, el('div', 'low', undefined, this.speech, this.key), this.gauges, this.curtain, this.card));
  }

  scene(place: CopyKey, objective: CopyKey): void {
    this.goal.replaceChildren(el('h3', '', place), el('p', '', objective));
    this.goal.classList.remove('fresh');
    void this.goal.offsetWidth; // so that the animation starts again
    this.goal.classList.add('fresh');
  }

  /** A title across the picture, for a few seconds. */
  title(key: CopyKey, seconds: number): void {
    this.card.textContent = t(key);
    this.card.hidden = false;
    this.cardLeft = seconds;
  }

  tell(key: CopyKey): void {
    this.notice.replaceChildren(el('span', '', key));
    this.noticeLeft = NOTICE_FOR;
  }

  /** Lines wait for each other. */
  say(lines: readonly CopyKey[]): void {
    // What the last step still had to say is out of date by now
    if (lines.length) this.queue.length = 0;
    this.queue.push(...lines);
  }

  /** On to the next line. */
  next(): void {
    this.lineLeft = Math.min(this.lineLeft, 0);
  }

  hush(): void {
    this.queue.length = 0;
    this.lineLeft = 0;
    this.speech.hidden = true;
  }

  /** True while someone speaks or is about to. */
  get speaking(): boolean {
    return this.lineLeft > 0 || this.queue.length > 0;
  }

  /** Lines still to be heard, with the one being spoken. Shots change with it. */
  get left(): number {
    return this.queue.length + (this.lineLeft > 0 ? 1 : 0);
  }

  /** Who is speaking, as in names.*, or nobody. */
  speaker = '';

  update(state: HudState, camera: THREE.PerspectiveCamera, dt: number): void {
    this.lineLeft -= dt;
    if (this.lineLeft <= 0) {
      const next = this.queue.shift();
      this.speech.hidden = !next;
      this.speaker = '';
      if (next) {
        // The end of a line's key says who speaks: 01_kael
        const who = `names.${next.slice(next.lastIndexOf('_') + 1)}` as CopyKey;
        this.speech.replaceChildren(el('b', '', who), el('span', '', next));
        this.lineLeft = lineSeconds(t(next));
        this.speaker = who.slice(who.indexOf('.') + 1);
      }
    }
    if (this.noticeLeft > 0 && (this.noticeLeft -= dt) <= 0) this.notice.replaceChildren();
    if (this.cardLeft > 0 && (this.cardLeft -= dt) <= 0) this.card.hidden = true;
    this.goal.classList.toggle('away', state.quiet);
    this.curtain.style.opacity = state.curtain.toFixed(2);
    this.showHint(state.curtain > 0.5 ? undefined : state.hint);
    this.showTally(state.tally);
    this.eye.hidden = !state.watch;
    if (state.watch) {
      this.eye.classList.toggle('near', state.watch.near || state.watch.seen > 0);
      this.wary.style.width = `${Math.round(state.watch.seen * 100)}%`;
    }
    this.gauges.hidden = !state.flying;
    this.tally.style.opacity = state.quiet ? '0' : '';
    if (state.flying) {
      this.speed.set(state.flying.speed);
      this.height.set(state.flying.height);
    }
    this.showMarks(state.curtain > 0.3 || state.quiet ? [] : state.marks, camera);
  }

  private showHint(hint: Hint | undefined): void {
    const id = hint ? hint.text + hint.keys.join() : '';
    if (id === this.hinted) return;
    this.hinted = id;
    this.key.hidden = !hint;
    if (!hint) return;
    const [before, after] = t(hint.text).split('{key}') as [string, string?];
    const words = (text: string) => {
      const span = el('span');
      span.textContent = text;
      return span;
    };
    // The key stands inside the sentence, or in front of a bare label
    this.key.replaceChildren(...(after === undefined ? [...caps(hint.keys), words(before)] : [words(before), ...caps(hint.keys), words(after)]));
  }

  private showTally(tally: Tally | undefined): void {
    this.tally.hidden = !tally;
    if (!tally) return;
    const id = `${tally.gone}/${tally.of}/${tally.jostles}`;
    this.charge.style.width = `${Math.round(tally.charge * 100)}%`;
    this.charge.classList.toggle('full', tally.charge >= 1);
    if (id === this.tallied) return;
    this.tallied = id;
    const row = (kind: string, n: number, off: number) => el('span', kind, undefined, ...Array.from({ length: n }, (_, i) => el('i', i < off ? 'off' : '')));
    this.tally.replaceChildren(
      row('lynxes', tally.of, tally.gone), row('eggs', tally.lives, tally.jostles),
      el('span', 'charge', undefined, ...caps(FOOT_KEYS.burst), el('span', 'bar', undefined, this.charge), ...(written('ui.controls.spark') ? [el('small', '', 'ui.controls.spark')] : [])),
    );
  }

  private showMarks(marks: readonly Mark[], camera: THREE.PerspectiveCamera): void {
    while (this.marks.children.length < marks.length) this.marks.append(el('div', 'mark', undefined, el('i'), el('small')));
    for (let i = 0; i < this.marks.children.length; i++) {
      const node = this.marks.children[i] as HTMLElement, mark = marks[i];
      node.hidden = !mark;
      if (!mark) continue;
      const away = camera.position.distanceTo(mark.at);
      point.copy(mark.at).applyMatrix4(camera.matrixWorldInverse);
      const behind = point.z > -0.1;
      point.applyMatrix4(camera.projectionMatrix);
      let { x, y } = point;
      if (behind) { x = -x; y = -1; }
      // Things out of view sit at the edge, on the side where they are
      const reach = Math.max(Math.abs(x) / 0.92, Math.abs(y) / 0.8);
      const outside = behind || reach > 1;
      // Never under the lines in the corner
      if (x < -0.3 && y > 0.68) y = 0.68;
      if (outside && reach > 0) { x /= reach; y /= reach; }
      node.className = `mark is-${mark.kind}${outside ? ' edge' : ''}`;
      node.style.left = `${((x + 1) * 50).toFixed(2)}vw`;
      node.style.top = `${((1 - y) * 50).toFixed(2)}vh`;
      const far = mark.kind === 'goal' && away > 12;
      node.lastElementChild!.textContent = far ? String(Math.round(away)) : '';
    }
  }
}
