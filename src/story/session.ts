import type { Vec3 } from '../physics/flightModel';
import { idleFeet, type Controls } from '../play/controls';
import { StoryHud, type Mark } from '../ui/storyHud';
import { ACT_ONE } from './actOne';
import { ACT_TWO } from './actTwo';
import { ACT_FOUR } from './actFour';
import { FightHud } from '../ui/fightHud';
import type { CopyKey } from '../core/copy';
import { FIGHT } from './lynxFight';
import { RAID } from './raid';
import { LEDGE } from './places';
import { Runner, type Scene } from './runner';
import { saveProgress } from './save';
import type { Stage } from './stage';
import * as THREE from 'three/webgpu';

/** Every scene that is built, by its name in docs/STORY_SCRIPT.md. */
export const SCENES: Readonly<Record<string, Scene<Stage>>> = { ...ACT_ONE, ...ACT_TWO, ...ACT_FOUR };
/** Scenes that open an act, with its title. */
const TITLES: Partial<Record<string, CopyKey>> = { a1_hum: 'story.act_1_title', a2_tithe: 'story.act_2_title', a4_maelstrom: 'story.act_4_title' };
const ACTS: Partial<Record<string, CopyKey>> = { a2: 'story.act_2_title', a3: 'story.act_3_title', a4: 'story.act_4_title' };
export const FIRST_SCENE = 'a1_hum';

/** How long the closing card stays, in seconds. */
const CARD = 4.5;
const STILL = idleFeet();

/** The story being played: joins the runner, the stage, the controls and the screen. */
export class StorySession {
  readonly runner: Runner<Stage>;
  private readonly hud: StoryHud;
  private readonly fight: FightHud;
  private closing = 0;
  /** Title of the act being played. */
  private act: CopyKey;
  private readonly marks: Mark[] = [];
  private readonly mark: Mark = { at: new THREE.Vector3(), kind: 'goal' };

  constructor(private readonly stage: Stage, private readonly camera: THREE.PerspectiveCamera, ui: HTMLElement, scene: string, private readonly over: () => void) {
    this.hud = stage.hud = new StoryHud(ui);
    this.act = ACTS[scene.slice(0, 2)] ?? 'story.act_1_title';
    this.fight = new FightHud(ui);
    stage.setActive(true);
    this.runner = new Runner(SCENES, scene in SCENES ? scene : FIRST_SCENE, {
      world: stage,
      say: (lines) => stage.say(lines),
      hush: () => this.hud.hush(),
      started: (id, { place, objective }) => {
        saveProgress({ scene: id });
        this.hud.scene(place, objective);
        const opening = TITLES[id];
        if (opening) this.hud.title(this.act = opening, CARD);
        else this.hud.tell('hud.objective_new');
      },
      checkpoint: () => this.hud.tell('hud.checkpoint'),
      finished: (next) => {
        saveProgress({ scene: next });
        this.hud.title(this.act, CARD);
        this.hud.tell('hud.checkpoint');
        this.closing = CARD;
      },
    });
  }

  get done(): boolean {
    return this.runner.phase === 'over';
  }

  update(controls: Controls, invertPitch: boolean, time: number, dt: number): void {
    const { stage, runner, hud } = this;
    const flying = !!stage.flying;
    const pilot = flying ? controls.read(dt, invertPitch) : undefined;
    // Behind the curtain nothing moves
    const feet = !flying && runner.curtain < 0.6 && !this.done ? controls.readFeet(dt) : STILL;
    stage.spitting = !!stage.ride && controls.spitting && runner.curtain < 0.6;
    stage.siphon = !!stage.ride && controls.siphon && runner.curtain < 0.6;
    if (stage.stormy && controls.aimed) stage.storm?.skirmish.fight?.lock();
    feet.tool = flying ? controls.hooked : feet.tool;
    const asked = this.done ? undefined : runner.scene.steps[runner.step]?.hint?.(stage);
    // Those who have read a line may go on
    if (feet.use && !asked) hud.next();
    stage.update(dt, time, feet, pilot);
    runner.update(dt);

    const step = this.done ? undefined : runner.scene.steps[runner.step];
    this.marks.length = 0;
    this.marks.push(...stage.dangers());
    const goal: Vec3 | undefined = runner.phase === 'closing' || stage.storm?.filming ? undefined : step?.goal?.(stage);
    if (goal) {
      this.mark.at.set(goal.x, goal.y, goal.z);
      this.marks.push(this.mark);
    }
    const { fight, raid, flying: state } = stage, tyrant = stage.stormy && !stage.storm!.filming ? stage.storm!.tyrant : undefined;
    const boss = tyrant && stage.storm!.skirmish.fight?.rivals.includes(tyrant.who) ? tyrant.who : undefined;
    hud.update({
      hint: runner.phase === 'closing' ? undefined : step?.hint?.(stage), marks: this.marks, curtain: Math.max(runner.curtain, stage.dim), quiet: !!stage.hero.camera.shot || !!stage.storm?.filming,
      tally: fight && { gone: fight.repelled, of: fight.pack.length, jostles: fight.jostles, lives: FIGHT.jostles, charge: fight.charge },
      bars: boss ? [{ name: 'combat.boss_ignis_maw' as const, left: boss.vigour, foe: true, boss: true }] : raid && [...raid.raiders.map((r) => ({ name: 'combat.enemy_crimson_drake' as const, left: r.resolve / RAID.resolve, foe: true })), { name: 'names.vael', left: raid.health / RAID.health, foe: false }],
      flying: state && !stage.storm?.filming ? { speed: state.airspeed, height: state.position.y } : undefined,
    }, this.camera, dt);
    this.fight.show(stage.stormy && !stage.storm!.filming ? stage.storm!.skirmish : undefined, this.camera);
    if (this.closing > 0 && (this.closing -= dt) <= 0) this.over();
  }

  /** For tests/story.play.mjs: what is going on, in plain numbers. */
  report(): object {
    const { stage, runner, camera } = this;
    const { hero, fight } = stage;
    const flat = ({ x, y, z }: Vec3) => ({ x, y, z });
    const site = LEDGE.local(hero.position);
    const goal = this.done ? undefined : runner.scene.steps[runner.step]?.goal?.(stage);
    return {
      caught: stage.caught, prey: stage.prey && flat(stage.prey), height: stage.height, skimmed: stage.skimmed, dim: stage.dim, grown: stage.chick.shown ? stage.chick.size : null,
      scene: runner.id, step: runner.step, phase: runner.phase, failures: runner.failures, mode: stage.ride ? 'ride' : hero.mode,
      at: flat(hero.position), site: flat(site), heading: hero.heading, siteTurn: LEDGE.turn, yaw: hero.camera.yaw, grounded: hero.walker.grounded, canHook: hero.canHook, still: hero.still ?? null,
      flight: stage.flying && { speed: stage.flying.airspeed, pitch: stage.flying.pitch, heading: stage.flying.heading, lift: hero.lift },
      goal: goal && flat(goal),
      fight: fight && { jostles: fight.jostles, repelled: fight.repelled, charge: fight.charge, pack: fight.pack.map(({ x, z, mood, hits, time }) => ({ x, z, mood, hits, time })) },
      raid: stage.raid && { health: stage.raid.health, routed: stage.raid.routed, burning: stage.raid.burning.size, hits: stage.hits, target: stage.target, inbound: stage.inbound, raiders: stage.raid.raiders.map(({ x, y, z, mood, resolve }) => ({ x, y, z, mood, resolve })) },
      storm: stage.stormy ? stage.storm!.report() : null,
      chick: stage.chick.shown ? { ...flat(stage.chick.at), wants: { ...stage.chick.wants } } : null,
      camera: flat(LEDGE.local(camera.position)), cameraClear: stage.clearance(camera.position), speaking: this.hud.speaking,
    };
  }

  retry(): void {
    this.runner.retry();
  }

  dispose(): void {
    this.stage.setActive(false);
  }
}
