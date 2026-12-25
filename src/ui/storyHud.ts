import * as THREE from 'three/webgpu';
import { t, written, type CopyKey } from '../core/copy';
import { FOOT_KEYS, STEER_KEYS } from '../play/controls';
import type { Hint } from '../story/runner';
import { stage, Talk } from '../story/talk';
import { el, named, svg, words } from './dom';
import { floor } from './floor';
import { Fade, Instruments, Meter, moveTo, Notices, nowhere, project, Shy, type Seen } from './hudParts';
import { icon } from './icons';
import { knows, learn } from './lessons';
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
  /** Where rivals are on the screen, from FightHud. */
  rivals?: readonly Seen[];
  /** What the player does with hands and mouse on foot, so that what has been done need not be explained. */
  does?: { walk: boolean; look: boolean } | undefined;
  /** Who is ahead in a friendly bout, and how much each has left, 0..1. */
  bars?: readonly Bar[];
  /** On the sly: whether light is about, and how sure the watch is, 0..1. */
  watch?: { near: boolean; seen: number } | undefined;
  /** The one great foe: its strength stands across the top, marked where each part of the battle ends. */
  boss?: { name: CopyKey; left: number } | undefined;
}
export interface Bar { name: CopyKey; left: number; foe: boolean }

const NOTICE_FOR = 3.2;
/** How long the mission stays in the corner before it steps back, in seconds. */
const MISSION_FOR = 6;
/** News that could not be told for this long is old. */
const STALE = 8;
/** How long a key that is needed at once holds up the talk, in seconds. */
const TEACH_FOR = 3.6;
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

/** The strength of the one great foe, marked where each part of the battle ends, after plate 24. */
class BossBar {
  private readonly name = el('span');
  private readonly fill = el('i');
  readonly node = el('div', 'great', undefined, this.name, el('b', '', undefined, this.fill));
  private readonly fade = new Fade(this.node);
  private left = -1;

  show(boss: { name: CopyKey; left: number } | undefined): void {
    this.fade.set(!!boss);
    if (!boss) return;
    if (!this.name.textContent) this.name.textContent = t(boss.name);
    const left = Math.round(boss.left * 200) / 200;
    if (left !== this.left) this.fill.style.transform = `scaleX(${this.left = left})`;
  }
}

/** Everything on screen during the story. It is empty unless there is something to say. After plates 23 and 24. */
export class StoryHud {
  private readonly mission = el('section', 'mission');
  private readonly missionFade: Fade;
  private missionLeft = 0;
  private readonly notices = new Notices();
  private readonly news: { key: CopyKey; left: number; waited: number }[] = [];
  private readonly speech = el('p', 'speech');
  private readonly speechFade: Fade;
  private readonly prompt = new Prompt();
  private readonly lesson = new Prompt('lesson');
  /** Which key lets a scene run by, for those who only watch: the key and a double arrow, with words once they are written. */
  private readonly skip = new Prompt('skip');
  private skipLeft = 0;
  /** Seconds for which the present key has been explained ahead of all talk. */
  private taught = 0;
  private teaches?: CopyKey | undefined;
  /** The title of the act kept the last lines waiting, so they are still to be heard. */
  private held = false;
  private readonly field = el('div', 'marks');
  private readonly marks: WorldMark[] = [];
  private readonly tally = el('div', 'tally');
  private readonly tallyFade: Fade;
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
  private readonly bout = el('div', 'bout');
  private readonly boutFade: Fade;
  private boutBars: Meter[] = [];
  private boutNames = '';
  private readonly sure = new Meter('sure', 'hud.spotted');
  private readonly sureFade = new Fade(this.sure.node);
  private readonly eyeOpen = new Fade(icon('eye'));
  private readonly eyeShut = new Fade(icon('lid'), true);
  private readonly eye = named(el('div', 'eye', undefined, el('div', '', undefined, this.eyeOpen.node as HTMLElement, this.eyeShut.node as HTMLElement), this.sure.node), 'hud.hidden');
  private readonly eyeFade: Fade;
  private lit = false;

  private cardLeft = 0;
  private readonly boss = new BossBar();
  private tallied = '';
  private readonly stopSpark: () => void;

  /** misty: the story comes out of the same mist that the title went into, and not out of darkness. */
  constructor(root: HTMLElement, private misty = false) {
    this.speech.setAttribute('role', 'status');
    this.stopSpark = perDevicePrompt(() => this.spark.replaceChildren(...caps(FOOT_KEYS.burst, 'foot'), ...(written('ui.controls.spark') ? [el('small', '', 'ui.controls.spark')] : [])));
    this.tally.append(this.counts, el('div', 'torch', undefined, this.charge.node, this.spark));
    const corner = el('div', 'corner', undefined, this.mission), side = el('div', 'side', undefined, this.instruments.node), low = el('div', 'low', undefined, this.speech, this.lesson.node, this.prompt.node);
    root.replaceChildren(el('div', 'story', undefined, this.field, corner, this.tally, this.eye, this.bout, this.boss.node, this.notices.node, low, side, this.curtain, this.card, el('div', 'hurry', undefined, this.skip.node)));
    this.eye.setAttribute('role', 'img');
    this.eyeFade = new Fade(this.eye);
    this.boutFade = new Fade(this.bout);
    this.missionFade = new Fade(this.mission);
    this.speechFade = new Fade(this.speech);
    this.tallyFade = new Fade(this.tally);
    this.cardFade = new Fade(this.card);
    this.curtain.style.opacity = '1';
    this.curtain.classList.toggle('misty', misty);
    this.card.classList.toggle('dark', misty);
    for (const part of [corner, side]) this.shy.add(part);
  }

  dispose(): void {
    floor.clear();
    this.stopSpark();
    this.prompt.dispose();
    this.lesson.dispose();
    this.skip.dispose();
    this.shy.dispose();
  }

  /** Show once that holding a key makes the scene run by faster. */
  offerHurry(): void {
    this.skipLeft = 6;
    this.skip.show('hud.hurry', FOOT_KEYS.use, 'foot');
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
    this.missionLeft = MISSION_FOR;
  }

  tell(key: CopyKey): void {
    // The mission in the corner already says that it is new
    if (key === 'hud.objective_new') return;
    if (DANGERS.has(key)) this.news.length = 0;
    if (this.news.at(-1)?.key !== key) this.news.push({ key, left: NOTICE_FOR, waited: 0 });
  }

  /** Lines wait for each other. cast: who is there to hear them. */
  say(lines: readonly CopyKey[], cast?: ReadonlySet<string>): void {
    // What the last step still had to say is out of date by now
    const cues = stage(lines, cast);
    if (this.held) this.talk.add(cues);
    else if (cues.length) this.talk.play(cues);
    this.held = lines.length > 0 && this.cardLeft > 0;
  }

  /** On to the next line. */
  next(): void {
    this.talk.next();
  }

  /** The scene runs by several times as fast. */
  skim(): void {
    this.talk.skim();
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
    // One thing to read at a time: whoever has the floor is seen, and only then does its time run
    const titled = floor.ask('card', this.cardLeft > 0);
    if (titled) this.cardLeft -= dt;
    this.cardFade.set(titled && this.cardLeft > 0);

    // A key that is needed right now comes before the next line, though never into the middle of one
    const need = state.hint?.first ? state.hint.text : undefined;
    if (need !== this.teaches) this.taught = 0;
    this.teaches = need;
    const teaching = floor.ask('teach', !!need && this.taught < TEACH_FOR && !covered && !quiet && !this.talk.line && this.cardLeft <= 0);
    if (teaching) this.taught += dt;

    // Nobody begins to speak before the title of the act has gone: shots and gestures follow the speaker. The floor stays theirs between two lines
    const heard = floor.ask('speech', this.cardLeft <= 0 && this.talk.speaking);
    if (heard && curtain < 0.7) this.talk.update(dt, state.wait);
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

    const [news] = this.news, danger = !!news && DANGERS.has(news.key);
    const warned = floor.ask('warning', danger && !quiet), told = floor.ask('news', !!news && !danger && !quiet);
    this.notices.show(news && !quiet && (danger || told) ? news.key : undefined, danger ? 'danger' : 'news', danger ? warned : told);
    if (news && (danger || told ? (news.left -= dt) <= 0 : (news.waited += dt) > STALE)) this.news.shift();

    const guided = floor.ask('mission', this.missionLeft > 0 && !state.boss && !quiet && !covered);
    if (guided) this.missionLeft -= dt;
    this.missionFade.set(guided);

    this.curtain.style.opacity = curtain.toFixed(2);
    if (this.misty && curtain < 0.55) this.card.classList.remove('dark');
    if (this.misty && curtain < 0.01) this.curtain.classList.toggle('misty', this.misty = false);
    const { hint } = state;
    // In a filmed talk nothing stands beside the words
    this.prompt.show(covered || (quiet && speaking) ? undefined : hint?.text, hint?.keys, state.flying ? 'air' : 'foot');
    // The very first steps: how to walk, and then how to look around
    const { does } = state;
    if (does?.walk) learn('walk');
    if (does?.look) learn('look');
    const teach = !does || covered || quiet || this.cardLeft > 0 ? undefined : !knows('walk') ? 'walk' : !knows('look') && !hint ? 'look' : undefined; // whoever steers with keys alone must not wait for it
    if (teach) this.lesson.show(teach === 'walk' ? 'ui.controls.move' : 'ui.controls.look', teach === 'walk' ? STEER_KEYS : ['MouseMove'], 'foot');
    else this.lesson.show();
    this.lesson.tick(dt, floor.ask('lesson', this.lesson.wanted), floor.talking);
    this.prompt.tick(dt, floor.ask('prompt', this.prompt.wanted) || teaching, floor.talking && !this.lesson.wanted);
    this.skipLeft -= dt;
    this.skip.tick(dt, this.skipLeft > 0 && written('hud.hurry'), this.skipLeft > 0);
    floor.settle(dt);
    this.showTally(quiet ? undefined : state.tally);
    this.boss.show(quiet || covered ? undefined : state.boss);
    this.showBout(quiet ? undefined : state.bars);
    this.showWatch(quiet || covered ? undefined : state.watch);
    this.instruments.show(quiet || covered ? undefined : state.flying || undefined, dt);
    this.showMarks(quiet || curtain > 0.3 ? [] : state.marks, camera, state.rivals);
  }

  /** Astrid's strength on one side and Vael's on the other, as at a fencing match. */
  private showBout(bars: readonly Bar[] | undefined): void {
    this.boutFade.set(!!bars?.length);
    if (!bars) return;
    const names = bars.map((b) => b.name).join();
    if (names !== this.boutNames) {
      this.boutNames = names;
      this.boutBars = bars.map((b) => new Meter(b.foe ? 'foe' : 'own', b.name));
      this.bout.replaceChildren(...bars.map((b, i) => el('div', b.foe ? 'theirs' : 'ours', undefined, el('span', '', b.name), this.boutBars[i]!.node)));
    }
    bars.forEach(({ left }, i) => this.boutBars[i]!.set(left, 0.35));
  }

  /** The eye of the watch: shut while nobody looks, open while light is near, with how sure they are below it. */
  private showWatch(watch: HudState['watch']): void {
    this.eyeFade.set(!!watch);
    if (!watch) { this.lit = false; return; }
    const near = watch.near || watch.seen > 0;
    if (near && !this.lit) this.tell('hud.stealth_alert');
    if (near !== this.lit) {
      this.lit = near;
      this.eyeOpen.set(near);
      this.eyeShut.set(!near);
      named(this.eye, near ? 'hud.stealth_alert' : 'hud.hidden');
    }
    this.sure.set(watch.seen, 0);
    this.sureFade.set(watch.seen > 0);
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

  private showMarks(marks: readonly Mark[], camera: THREE.PerspectiveCamera, rivals: readonly Seen[] = []): void {
    while (this.marks.length < marks.length) this.field.append(this.marks[this.marks.push(new WorldMark()) - 1]!.node);
    this.seen.length = 0;
    this.marks.forEach((node, i) => {
      node.show(marks[i], camera);
      if (marks[i]) this.seen.push(node.seen);
    });
    this.seen.push(...rivals);
    this.shy.check(this.seen);
  }
}
