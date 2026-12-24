import * as THREE from 'three/webgpu';
import { t, written, type CopyKey } from '../core/copy';
import { FOOT_KEYS } from '../play/controls';
import type { Hint } from '../story/runner';
import { stage, Talk } from '../story/talk';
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
  /** Somebody has not finished an answer without words. */
  wait?: boolean;
  tally?: Tally;
  flying?: { speed: number; height: number };
}

const NOTICE_FOR = 3.2;
/** Seconds that a message waits for people to finish, and that a key to press waits for a line. */
const PATIENCE = 3, HINT_AFTER = 6;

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
  /** What is being said, and when. */
  readonly talk = new Talk();
  /** The line that is being spoken. Its end says by whom. */
  line?: CopyKey | undefined;
  private noticeLeft = 0;
  private waiting?: { key: CopyKey; left: number } | undefined;
  private spoke = '';
  private hinting = 0;
  private cardLeft = 0;
  private hinted = '';
  private tallied = '';

  constructor(root: HTMLElement) {
    this.speech.setAttribute('role', 'status');
    this.notice.setAttribute('role', 'status');
    this.gauges.hidden = this.tally.hidden = this.card.hidden = this.key.hidden = this.speech.hidden = true;
    root.replaceChildren(el('div', 'story', undefined, this.marks, this.goal, this.tally, this.notice, el('div', 'low', undefined, this.speech, this.key), this.gauges, this.curtain, this.card));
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

  /** A message of the game. While people speak it waits for a moment, and is dropped if they go on. */
  tell(key: CopyKey): void {
    this.waiting = { key, left: PATIENCE };
  }

  /** Lines wait for each other. cast: who is there to hear them. */
  say(lines: readonly CopyKey[], cast?: ReadonlySet<string>): void {
    // What the last step still had to say is out of date by now
    if (lines.length) this.talk.play(stage(lines, cast));
  }

  /** On to the next line. */
  next(): void {
    this.talk.next();
  }

  hush(): void {
    this.talk.hush();
    this.speech.hidden = true;
    this.line = undefined;
  }

  /** True while someone speaks or is about to. */
  get speaking(): boolean {
    return this.talk.speaking;
  }

  /** Lines still to be heard, with the one being spoken. */
  get left(): number {
    return this.talk.left;
  }

  update(state: HudState, camera: THREE.PerspectiveCamera, dt: number): void {
    // One thing to read at a time: first the title, then what people say, then messages and keys
    if (this.cardLeft <= 0 && state.curtain < 0.7) this.talk.update(dt, state.wait);
    const { line, speaking } = this.talk;
    if (!speaking) this.spoke = '';
    if (line?.key !== this.line) {
      this.line = line?.key as CopyKey | undefined;
      this.speech.hidden = !line;
      if (line) {
        this.speech.className = `speech is-${line.voice}`;
        // The name stands there when somebody else begins
        this.speech.replaceChildren(...(line.who === this.spoke ? [] : [el('b', '', `names.${line.who}` as CopyKey)]), el('span', '', this.line));
        this.spoke = line.who;
      }
    }
    if (this.waiting && !speaking && !state.quiet && this.cardLeft <= 0) {
      this.notice.replaceChildren(el('span', '', this.waiting.key));
      this.noticeLeft = NOTICE_FOR;
      this.waiting = undefined;
    } else if (this.waiting && (this.waiting.left -= dt) <= 0) this.waiting = undefined;
    if (this.noticeLeft > 0 && ((this.noticeLeft -= dt) <= 0 || state.quiet || line)) {
      this.noticeLeft = 0;
      this.notice.replaceChildren();
    }
    if (this.cardLeft > 0 && (this.cardLeft -= dt) <= 0) this.card.hidden = true;
    this.goal.classList.toggle('away', state.quiet || this.cardLeft > 0);
    this.curtain.style.opacity = state.curtain.toFixed(2);
    this.hinting = state.hint && speaking && !state.tally ? this.hinting + dt : 0;
    const later = this.hinting > 0 && (state.quiet || this.hinting < HINT_AFTER);
    this.showHint(state.curtain > 0.5 || later ? undefined : state.hint);
    this.showTally(state.tally);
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
