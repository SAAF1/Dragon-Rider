import type { Vec3 } from '../physics/flightModel';
import { idleFeet, type Controls } from '../play/controls';
import { StoryHud, type Mark } from '../ui/storyHud';
import { ACT_ONE } from './actOne';
import { ACT_TWO } from './actTwo';
import { ACT_FOUR } from './actFour';
import { ACT_THREE } from './actThree';
import type { CopyKey } from '../core/copy';
import { FIGHT } from './lynxFight';
import { FightHud } from '../ui/fightHud';
import { LEDGE } from './places';
import { Runner, type Scene } from './runner';
import { Winnings } from './save';
import { ShopCard } from '../ui/shopCard';
import { TrialHud } from '../ui/trialHud';
import type { Stage } from './stage';
import * as THREE from 'three/webgpu';
import { Foley } from './foley';

/** Every scene that is built, by its name in docs/STORY_SCRIPT.md. */
export const SCENES: Readonly<Record<string, Scene<Stage>>> = { ...ACT_ONE, ...ACT_TWO, ...ACT_THREE, ...ACT_FOUR };
/** Scenes that open an act, with its title. */
const TITLES: Partial<Record<string, CopyKey>> = { a1_hum: 'story.act_1_title', a2_tithe: 'story.act_2_title', a3_ascent: 'story.act_3_title', a4_maelstrom: 'story.act_4_title' };
export const FIRST_SCENE = 'a1_hum';
/** The acts that can be played, each with the scene it opens with. */
export const ACTS = Object.entries(TITLES).map(([scene, title]) => ({ id: scene.slice(0, 2), scene, title: title! }));

/** How long the closing card stays, in seconds. */
const CARD = 4.5;
/** How many times as fast a scene runs for the impatient. */
const HURRY = 4;
const STILL = idleFeet();

/** The story being played: joins the runner, the stage, the controls and the screen. */
export class StorySession {
  readonly runner: Runner<Stage>;
  private readonly hud: StoryHud;
  private readonly fightHud: FightHud;
  private readonly foley: Foley;
  private closing = 0;
  /** Title of the act being played. */
  private act: CopyKey;
  private readonly marks: Mark[] = [];
  private readonly mark: Mark = { at: new THREE.Vector3(), kind: 'goal' };

  constructor(private readonly stage: Stage, private readonly camera: THREE.PerspectiveCamera, ui: HTMLElement, scene: string, private readonly over: () => void) {
    this.hud = stage.hud = new StoryHud(ui, true);
    this.fightHud = new FightHud(ui, false);
    stage.trial = new TrialHud(ui.querySelector<HTMLElement>('.story')!);
    stage.shop = new ShopCard(ui.querySelector<HTMLElement>('.story')!);
    const won = stage.winnings = new Winnings(scene);
    this.act = (ACTS.find((act) => scene.startsWith(act.id)) ?? ACTS[0]!).title;
    stage.setActive(true);
    this.foley = new Foley(stage);
    this.runner = new Runner(SCENES, scene in SCENES ? scene : FIRST_SCENE, {
      world: stage,
      say: (lines) => stage.say(lines),
      hush: () => this.hud.hush(),
      ready: (id) => stage.ready(id),
      started: (id, { place, objective }) => {
        won.reach(id, id === FIRST_SCENE);
        this.hud.scene(place, objective);
        const opening = TITLES[id];
        if (opening) this.hud.title(this.act = opening, CARD);
        else this.hud.tell('hud.objective_new');
      },
      checkpoint: () => this.hud.tell('hud.checkpoint'),
      finished: (next) => {
        won.reach(next);
        this.hud.title(this.act, CARD);
        this.hud.tell('hud.checkpoint');
        this.closing = CARD;
      },
    });
  }

  get done(): boolean {
    return this.runner.phase === 'over';
  }

  /** The player can do nothing but watch: a film shot, a curtain, or Kael held still with nothing asked of them. */
  get watching(): boolean {
    const { stage, runner } = this;
    if (this.done) return true;
    if (runner.curtain > 0.6 || stage.dim > 0.6 || stage.director.showing || stage.storm?.filming) return !this.asks;
    return stage.hero.mode === 'walk' && !stage.ride && !!stage.hero.still && !this.asks;
  }

  private get asks(): boolean {
    return !this.done && this.runner.phase !== 'closing' && !!this.runner.scene.steps[this.runner.step]?.hint?.(this.stage);
  }

  private pressed = 0;
  private quiet = 0;
  private told = false;

  /**
   * One frame. Whoever holds the use key while there is nothing to do sees the scene run by several times as fast. Returns the seconds that this
   * took from the world's clock on top of dt.
   */
  update(controls: Controls, invertPitch: boolean, time: number, dt: number): number {
    this.step(controls, invertPitch, time, dt);
    this.pressed = controls.pressing ? this.pressed + dt : 0;
    // Tell it once, to those who have waited a while
    this.quiet = this.watching ? this.quiet + dt : 0;
    if (this.quiet > 4 && !this.told) {
      this.told = true;
      this.hud.offerHurry();
    }
    let more = 0;
    while (more < dt * (HURRY - 1) - 1e-6 && this.pressed > 0.3 && this.watching && !this.done) {
      more += dt;
      this.hud.skim();
      this.step(controls, invertPitch, time + more, dt);
    }
    return more;
  }

  private step(controls: Controls, invertPitch: boolean, time: number, dt: number): void {
    const { stage, runner, hud } = this;
    const flying = !!stage.flying || !!(stage.stormy && stage.storm?.contest && !stage.storm.contest.won);
    const pilot = flying ? controls.read(dt, invertPitch) : undefined;
    // Behind the curtain nothing moves
    const feet = !flying && runner.curtain < 0.6 && !this.done ? controls.readFeet(dt) : STILL;
    stage.breathing = !!stage.ride && controls.fire && runner.curtain < 0.6;
    stage.siphon = !!stage.ride && controls.siphon && runner.curtain < 0.6;
    if (controls.aimed) (stage.raid ?? (stage.stormy ? stage.storm?.skirmish : undefined))?.fight?.lock();
    feet.tool = flying ? controls.hooked : feet.tool;
    const { ride } = stage;
    if (ride && runner.phase === 'playing' && !stage.director.showing) {
      if (controls.vaulted) ride.vault();
      if (controls.whistled) ride.whistle();
      if (controls.opened && ride.leap?.away) ride.leap.spread();
    }
    if (ride?.grapple) ride.grapple.wanted = controls.hooking && !stage.director.showing;
    stage.pressed = controls;
    const asked = this.done ? undefined : runner.scene.steps[runner.step]?.hint?.(stage);
    // Those who have read a line may go on
    if (feet.use && !asked) hud.next();
    stage.update(dt * stage.tempo, time, feet, pilot);
    this.foley.update(runner.id, runner.phase === 'closing' || this.done, dt);
    runner.update(dt);

    const step = this.done ? undefined : runner.scene.steps[runner.step];
    this.marks.length = 0;
    const filmed = !!stage.hero.camera.shot || stage.director.showing || !!stage.storm?.filming;
    if (!filmed) this.marks.push(...stage.dangers());
    const goal: Vec3 | undefined = runner.phase === 'closing' || filmed ? undefined : step?.goal?.(stage);
    if (goal) {
      this.mark.at.set(goal.x, goal.y, goal.z);
      this.marks.push(this.mark);
    }
    const { fight } = stage, state = stage.ride?.kael ?? stage.flying, tyrant = stage.stormy && !filmed ? stage.storm!.tyrant : undefined;
    const boss = tyrant && stage.storm!.skirmish.fight?.rivals.includes(tyrant.who) ? tyrant.who : undefined;
    hud.update({
      hint: runner.phase === 'closing' ? undefined : step?.hint?.(stage), marks: this.marks, curtain: Math.max(runner.curtain, stage.dim), quiet: filmed, wait: stage.performance.busy,
      tally: fight && { gone: fight.repelled, of: fight.pack.length, jostles: fight.jostles, lives: FIGHT.jostles, charge: fight.charge },
      boss: boss && { name: 'combat.boss_ignis_maw', left: boss.vigour },
      bars: stage.score,
      watch: stage.watch && { near: stage.watch.near, seen: stage.watch.seen },
      flying: !filmed && state && { speed: state.airspeed, height: state.position.y }, rivals: this.fightHud.seen,
      does: flying || stage.hero.mode !== 'walk' || !stage.hero.walker.grounded || stage.hero.still ? undefined : { walk: Math.hypot(feet.x, feet.y) > 0.3, look: Math.hypot(feet.turn, feet.tilt) > 0.01 },
    }, this.camera, dt);
    const seen = runner.curtain > 0.3 || stage.hero.camera.shot ? undefined : stage.raid ?? (stage.stormy && !stage.storm!.filming ? stage.storm!.skirmish : undefined);
    this.fightHud.show(seen, this.camera, dt);
    if (this.closing > 0 && (this.closing -= dt) <= 0) this.over();
  }

  /** For tests/story.play.mjs: what is going on, in plain numbers. */
  report(): object {
    const { stage, runner, camera } = this;
    const { hero, fight } = stage;
    const flat = ({ x, y, z }: Vec3) => ({ x, y, z });
    const site = LEDGE.local(hero.position), flown = stage.ride?.kael ?? stage.flying;
    const goal = this.done ? undefined : runner.scene.steps[runner.step]?.goal?.(stage);
    return {
      watching: this.watching, caught: stage.caught, watch: stage.watch && { seen: stage.watch.seen, by: stage.watch.by, near: stage.watch.near }, prey: stage.prey && flat(stage.prey), height: stage.height, skimmed: stage.skimmed, escort: stage.escort && { met: stage.escort.met, next: stage.escort.next }, dim: stage.dim, grown: stage.chick.shown ? stage.chick.size : null,
      scene: runner.id, step: runner.step, phase: runner.phase, failures: runner.failures, mode: stage.ride ? 'ride' : hero.mode,
      at: flat(hero.position), site: flat(site), heading: hero.heading, siteTurn: LEDGE.turn, yaw: hero.camera.yaw, grounded: hero.walker.grounded, canHook: hero.canHook, still: hero.still ?? null,
      bout: stage.skirmish?.fight && { parries: stage.skirmish.fight.parries, mine: stage.skirmish.fight.vael.touched ?? 0, target: stage.skirmish.fight.target && flat(stage.skirmish.fight.target.state.position), incoming: stage.skirmish.notice.incoming, rivals: stage.skirmish.fight.rivals.map((r) => ({ plan: r.mind!.plan, touched: r.touched ?? 0, bank: r.state.bank, pitch: r.state.pitch, speed: r.state.airspeed, ...flat(r.state.position) })) }, veins: stage.parts.vael.veins,
      leap: stage.leap?.mode, fall: stage.leap?.away ? stage.leap.sinking : 0, run: stage.run && { next: stage.run.next, time: stage.run.time, missed: stage.run.missed, clean: stage.run.clean, done: stage.run.done }, part: stage.stageOf || undefined, gate: stage.run?.gate && { ...stage.run.gate }, course: stage.run?.course.id, drift: stage.leap?.away ? stage.leap.drift : undefined,
      flight: flown && { speed: flown.airspeed, pitch: flown.pitch, heading: flown.heading, bank: flown.bank, lift: hero.lift },
      goal: goal && flat(goal), hint: this.done ? undefined : runner.scene.steps[runner.step]?.hint?.(stage)?.keys, filmed: stage.director.showing, line: this.hud.line,
      wings: stage.troupe?.wings.map((wing) => wing.state && flat(wing.state.position)),
      cue: this.hud.talk.cue && { ...this.hud.talk.cue, part: this.hud.talk.part, t: this.hud.talk.t, count: this.hud.talk.count },
      fight: fight && { jostles: fight.jostles, repelled: fight.repelled, charge: fight.charge, pack: fight.pack.map(({ x, z, mood, hits, time }) => ({ x, z, mood, hits, time })) },
      raid: stage.raid && { village: stage.village, vigour: stage.raid.fight!.vael.vigour, breath: stage.raid.fight!.vael.breath, down: stage.raid.fight!.down, routed: stage.routed, burning: stage.raid.burning.size, incoming: stage.raid.notice.incoming, target: stage.raid.fight!.target?.state.position, rivals: stage.raid.fight!.rivals.map((r) => ({ ...flat(r.state.position), plan: r.mind!.plan, vigour: r.vigour, clear: stage.clearance(r.state.position) })) },
      storm: stage.stormy ? stage.storm!.report() : null,
      chick: stage.chick.shown ? { ...flat(stage.chick.at), wants: { ...stage.chick.wants }, floor: stage.ground(stage.chick.at).y, paws: stage.chick.paws } : null,
      // For pipeline/capture/shake.mjs: whatever a player would see tremble
      seen: Object.fromEntries(Object.entries({ KaelFace: stage.hero.away ? undefined : stage.hero.figure.object.getObjectByName('head'), Soren: stage.troupe?.soren.figure.object.visible && stage.troupe.soren.figure.object.getObjectByName('head'), Astrid: stage.troupe?.astrid.figure.object.visible && stage.troupe.astrid.figure.object.getObjectByName('head'), VaelHead: stage.parts.vael.object.getObjectByName('head'), Cinder: stage.troupe?.wings[0]?.dragon.object.getObjectByName('head') }).filter(([, node]) => node).map(([who, node]) => [who, flat((node as THREE.Object3D).getWorldPosition(new THREE.Vector3()))])),
      camera: flat(LEDGE.local(camera.position)), eye: flat(camera.position), cameraClear: stage.clearance(camera.position), speaking: this.hud.speaking, left: this.hud.left, speaker: this.hud.speaker || null, cast: stage.cast(camera), feet: stage.soles,
    };
  }

  /** For tests. */
  jump(step: number): void {
    this.runner.jump(step);
  }

  /** What to do now, for the pause. */
  get mission(): { place: CopyKey; objective: CopyKey } | undefined {
    return this.done ? undefined : this.runner.scene;
  }

  /** Show the mission again. */
  remind(): void {
    this.hud.remind();
  }

  retry(): void {
    this.runner.retry();
  }

  dispose(): void {
    this.foley.end();
    this.hud.dispose();
    this.stage.setActive(false);
    this.fightHud.dispose();
  }
}
