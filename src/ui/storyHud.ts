import * as THREE from 'three/webgpu';
import { t, written, type CopyKey } from '../core/copy';
import { FOOT_KEYS } from '../play/controls';
import type { Hint } from '../story/runner';
import { stage, Talk } from '../story/talk';
import { el, svg, words } from './dom';
import { Fade, Instruments, Meter, moveTo, Notices, nowhere, project, Shy, type Seen } from './hudParts';
import { icon } from './icons';
import { caps, perDevicePrompt, Prompt } from './prompts';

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
  flying?: { speed: number; height: number } | false | undefined;
  /** Who is in a fight, and how much each has left, 0..1. */
  bars?: readonly Bar[];
  /** On the sly: whether light is about, and how sure the watch is, 0..1. */
  watch?: { near: boolean; seen: number } | undefined;
}
export interface Bar { name: CopyKey; left: number; foe: boolean }

const NOTICE_FOR = 3.2;
/** How long the mission stays in the corner before it steps back, in seconds. */
const MISSION_FOR = 9;
/** Seconds that a message waits for people to finish, and that a key to press waits for a line. */
const PATIENCE = 3, HINT_AFTER = 6;
const DANGERS: ReadonlySet<CopyKey> = new Set<CopyKey>(['combat.incoming', 'hud.stall_warning', 'hud.pull_up_warning', 'hud.downdraft_warning', 'hud.spotted', 'hud.stealth_alert']);

/** A place to go, or something that is about to strike. */
class WorldMark {
  readonly node: HTMLElement;
  readonly seen: Seen = nowhere();
  private readonly fade: Fade;
  private readonly goal = new Fade(svg('-20 -20 40 40', 'goal-mark', { d: 'M0 -11L11 0L0 11L-11 0Z' }, { d: 'M0 -4.5L4.5 0L0 4.5L-4.5 0Z', className: 'filled' }));
  private readonly danger = new Fade(svg('-20 -20 40 40', 'danger-mark', { d: 'M0 -13L13 0L0 13L-13 0Z' }));
  private readonly arrow = new Fade(svg('-20 -20 40 40', 'pointer', { d: 'M-5 -14L0 -19L5 -14' }));
  private readonly metres = words('small', '', '');
  private readonly far = new Fade(this.metres);
  private count = -1;
  private turned = 9;

  constructor() {
    this.node = el('div', 'mark', undefined, ...[this.arrow, this.goal, this.danger, this.far].map(({ node }) => node as HTMLElement));
    this.fade = new Fade(this.node);
  }

  show(mark: Mark | undefined, camera: THREE.PerspectiveCamera): void {
    this.fade.set(!!mark);
    if (!mark) return;
    const { seen } = this, goal = mark.kind === 'goal';
    project(mark.at, camera, seen);
    moveTo(this.node, seen.x, seen.y);
    this.goal.set(goal);
    this.danger.set(!goal);
    this.arrow.set(seen.outside);
    if (seen.outside && Math.abs(seen.turn - this.turned) > 0.02) (this.arrow.node.style as CSSStyleDeclaration).transform = `rotate(${(this.turned = seen.turn).toFixed(2)}rad)`;
    this.far.set(goal && seen.away > 12);
    // Every five metres is often enough, and hardly ever lays the number out again
    const metres = seen.away > 100 ? Math.round(seen.away / 10) * 10 : Math.round(seen.away / 5) * 5;
    if (metres !== this.count) this.metres.textContent = String(this.count = metres);
  }
}

/** Everything on screen during the story. It is empty unless there is something to say. After plates 23 and 24. */
export class StoryHud {
  private readonly mission = el('section', 'mission');
  private readonly missionFade: Fade;
  private missionLeft = 0;
  private readonly notices = new Notices();
  private readonly news: { key: CopyKey; left: number; waits: number }[] = [];
  private readonly speech = el('p', 'speech');
  private readonly speechFade: Fade;
  private readonly prompt = new Prompt();
  private readonly field = el('div', 'marks');
  private readonly marks: WorldMark[] = [];
  private readonly tally = el('div', 'tally');
  private readonly tallyFade: Fade;
  private readonly wary = new Meter('wary', 'hud.stealth_alert');
  private readonly eye = el('div', 'eye', undefined, el('span', 'calm', 'hud.hidden'), el('span', 'alert', 'hud.stealth_alert'), this.wary.node);
  private readonly eyeFade: Fade;
  private readonly charge = new Meter('charge', 'hud.stamina_label', 'flame');
  private readonly counts = el('div', 'counts');
  private readonly spark = el('div', 'spark');
  private readonly instruments = new Instruments();
  private readonly curtain = el('div', 'curtain');
  private readonly card = el('h2', 'card');
  private readonly cardFade: Fade;
  private readonly shy = new Shy();
  private readonly seen: Seen[] = [];
  /** What is being said, and when. */
  readonly talk = new Talk();
  /** The line that is being spoken. Its end says by whom. */
  line?: CopyKey | undefined;
  /** Whose name was shown last. */
  private spoke = '';
  /** Seconds that a key to press has waited for people to finish. */
  private hinting = 0;
  private readonly bars = el('div', 'bout');

  private cardLeft = 0;
  private tallied = '';
  private readonly stopSpark: () => void;

  /** misty: the story comes out of the same mist that the title went into, and not out of darkness. */
  constructor(root: HTMLElement, private misty = false) {
    this.speech.setAttribute('role', 'status');
    this.stopSpark = perDevicePrompt(() => this.spark.replaceChildren(...caps(FOOT_KEYS.burst, 'foot'), ...(written('ui.controls.spark') ? [el('small', '', 'ui.controls.spark')] : [])));
    this.tally.append(this.counts, el('div', 'torch', undefined, this.charge.node, this.spark));
    const corner = el('div', 'corner', undefined, this.mission), side = el('div', 'side', undefined, this.instruments.node), low = el('div', 'low', undefined, this.speech, this.prompt.node);
    root.replaceChildren(el('div', 'story', undefined, this.field, corner, this.tally, this.eye, this.bars, this.notices.node, low, side, this.curtain, this.card));
    this.missionFade = new Fade(this.mission);
    this.speechFade = new Fade(this.speech);
    this.tallyFade = new Fade(this.tally);
    this.eyeFade = new Fade(this.eye);
    this.cardFade = new Fade(this.card);
    this.curtain.style.opacity = '1';
    this.curtain.classList.toggle('misty', misty);
    this.card.classList.toggle('dark', misty);
    for (const part of [corner, side]) this.shy.add(part);
  }

  dispose(): void {
    this.stopSpark();
    this.prompt.dispose();
    this.shy.dispose();
  }

  scene(place: CopyKey, objective: CopyKey): void {
    this.mission.replaceChildren(el('h3', '', place), el('p', '', objective));
    this.remind();
  }

  /** Show the mission again for a while, for example after a pause. */
  remind(): void {
    this.missionLeft = MISSION_FOR;
  }

  /** A title across the picture, for a few seconds. */
  title(key: CopyKey, seconds: number): void {
    this.card.textContent = t(key);
    this.cardLeft = seconds;
    // The mission waits until the title has gone
    this.missionLeft = MISSION_FOR + seconds;
  }

  tell(key: CopyKey): void {
    // The mission in the corner already says that it is new
    if (key === 'hud.objective_new') return;
    if (DANGERS.has(key)) this.news.length = 0;
    if (this.news.at(-1)?.key !== key) this.news.push({ key, left: NOTICE_FOR, waits: DANGERS.has(key) ? 0 : PATIENCE });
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
    this.line = undefined;
    this.speechFade.set(false);
  }

  /** True while someone speaks or is about to. */
  get speaking(): boolean {
    return this.talk.speaking;
  }

  /** Lines still to be heard, with the one being spoken. Shots change with it. */
  get left(): number {
    return this.talk.left;
  }

  /** Who is speaking, as in names.*, or nobody. */
  get speaker(): string {
    return this.talk.line?.who ?? '';
  }

  update(state: HudState, camera: THREE.PerspectiveCamera, dt: number): void {
    const { curtain, quiet } = state, covered = curtain > 0.5;
    // One thing to read at a time: first the title, then what people say, then messages and keys
    if (this.cardLeft <= 0 && curtain < 0.7) this.talk.update(dt, state.wait);
    const { line, speaking } = this.talk;
    if (!speaking) this.spoke = '';
    if (line?.key !== this.line) {
      this.line = line?.key as CopyKey | undefined;
      this.speechFade.set(!!line);
      if (line) {
        this.speech.classList.remove('is-whisper', 'is-quiet', 'is-plain', 'is-call', 'is-shout');
        this.speech.classList.add(`is-${line.voice}`);
        // The name stands there when somebody else begins
        this.speech.replaceChildren(...(line.who === this.spoke ? [] : [el('b', '', `names.${line.who}` as CopyKey)]), el('span', '', this.line));
        this.spoke = line.who;
      }
    }
    // Messages wait for people to finish, and are dropped if they go on
    const [news] = this.news, held = !!news && news.waits > 0 && (speaking || quiet);
    this.notices.show(quiet || held ? undefined : news?.key, news && DANGERS.has(news.key) ? 'danger' : 'news');
    if (news && (held ? (news.waits -= dt) <= 0 : (news.left -= dt) <= 0)) this.news.shift();
    this.cardLeft -= dt;
    this.cardFade.set(this.cardLeft > 0);
    if (!covered && !quiet && this.cardLeft <= 0) this.missionLeft -= dt;
    this.missionFade.set(this.missionLeft > 0 && !line && !quiet && !covered && this.cardLeft <= 0);
    this.curtain.style.opacity = curtain.toFixed(2);
    if (this.misty && curtain < 0.55) this.card.classList.remove('dark');
    if (this.misty && curtain < 0.01) this.curtain.classList.toggle('misty', this.misty = false);
    const { hint } = state;
    this.hinting = hint && speaking && !state.tally ? this.hinting + dt : 0;
    const later = this.hinting > 0 && (quiet || this.hinting < HINT_AFTER);
    this.prompt.show(covered || later ? undefined : hint?.text, hint?.keys, state.flying ? 'air' : 'foot');
    this.prompt.tick(dt);
    this.showTally(quiet ? undefined : state.tally);
    this.eyeFade.set(!!state.watch && !quiet && !covered);
    this.showBars(quiet ? undefined : state.bars);
    if (state.watch) {
      this.eye.classList.toggle('near', state.watch.near || state.watch.seen > 0);
      this.wary.set(state.watch.seen);
    }
    this.instruments.show(quiet || covered || !state.flying ? undefined : state.flying, dt);
    this.showMarks(quiet || curtain > 0.3 ? [] : state.marks, camera);
  }

  private showBars(bars: readonly Bar[] = []): void {
    this.bars.hidden = !bars.length;
    if (this.bars.children.length !== bars.length) this.bars.replaceChildren(...bars.map((b) => el('div', b.foe ? 'foe' : 'own', undefined, el('span', '', b.name), el('b', '', undefined, el('i')))));
    bars.forEach(({ left }, i) => {
      const row = this.bars.children[i] as HTMLElement;
      row.classList.toggle('beaten', left <= 0);
      row.classList.toggle('low', left < 0.35);
      (row.querySelector('i') as HTMLElement).style.width = `${Math.round(left * 100)}%`;
    });
  }


  private showTally(tally: Tally | undefined): void {
    this.tallyFade.set(!!tally);
    if (!tally) return;
    this.charge.set(tally.charge);
    this.spark.style.opacity = tally.charge >= 1 ? '1' : '0.35';
    const id = `${tally.gone}/${tally.of}/${tally.jostles}`;
    if (id === this.tallied) return;
    this.tallied = id;
    const row = (name: 'lynx' | 'egg', n: number, off: number) => el('span', name, undefined, ...Array.from({ length: n }, (_, i) => icon(name, i < off ? 'off' : '') as Element as HTMLElement));
    this.counts.replaceChildren(row('lynx', tally.of, tally.gone), row('egg', tally.lives, tally.jostles));
  }

  private showMarks(marks: readonly Mark[], camera: THREE.PerspectiveCamera): void {
    while (this.marks.length < marks.length) this.field.append(this.marks[this.marks.push(new WorldMark()) - 1]!.node);
    this.seen.length = 0;
    this.marks.forEach((node, i) => {
      node.show(marks[i], camera);
      if (marks[i]) this.seen.push(node.seen);
    });
    this.shy.check(this.seen);
  }
}
