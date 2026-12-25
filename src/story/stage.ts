import * as THREE from 'three/webgpu';
import { length, mx_noise_float, normalView, positionLocal, positionView, smoothstep, vec3 } from 'three/tsl';
import { shines } from '../rendering/behind';
import { audio, type Egg as Hum, type Lasting, type Mood as Tune } from '../audio';
import type { CopyKey } from '../core/copy';
import { Dragon } from '../dragon/dragon';
import { steadyMotion } from '../dragon/flight';
import type { Collider, Contact } from '../physics/collider';
import { idlePilot, type FlightState, type Pilot, type Vec3 } from '../physics/flightModel';
import { idleFeet, type FootWish } from '../play/controls';
import { FOOT_NEAR } from '../play/footCamera';
import { asDrawn } from '../play/flyer';
import { FlightSession, gatherRock } from '../play/session';
import type { Atmosphere } from '../rendering/atmosphere';
import type { Picture } from '../rendering/picture';
import type { FlightEffects } from '../play/flightEffects';
import { SUN } from '../rendering/sun';
import { FIRES } from '../light/fires';
import type { Mood } from '../light/moods';
import { Weather, type Region } from '../light/weather';
import { AIR } from '../light/worldField';
import type { Air, Jet, Thermal } from '../physics/wind';
import type { CloudField } from '../rendering/clouds';
import type { CrownPart } from '../world/crown';
import { StormStage } from './stormStage';
import type { Bar, Mark, StoryHud } from '../ui/storyHud';
import { Egg, loadFish, loadGlider, riggingPack, Torch } from './figures';
import { Person } from './person';
import { Figure } from '../characters/figure';
import type { Rider } from '../characters/rider';
import { Shoal } from './shoal';
import { Horn } from './horn';
import { Actor } from '../characters/actor';
import { Performance } from './performance';
import { SaddleFaces } from './saddle';
import { Barker } from './talk';
import { LAMPS } from '../world/lamps';
import { Troupe } from './troupe';
import { Gates } from './gates';
import { StormIce } from './stormIce';
import { Flames } from '../combat/flames';
import { Lightning } from '../combat/lightning';
import { Skirmish } from '../combat/skirmish';
import { Rain } from '../play/rain';
import { TACK } from '../world/academy';
import { STABLE } from '../world/stabled';
import type { ShopCard } from '../ui/shopCard';
import type { TrialHud } from '../ui/trialHud';
import type { Run } from '../play/trials';
import type { Winnings } from './save';
import { Leap } from '../play/leap';
import { Grapple } from '../play/grapple';
import { tuned } from '../play/gear';
import { Director } from '../play/director';
import { steer } from '../combat/mind';
import type { Course } from '../play/wingmate';
import { RaySchool } from './rays';
import { Stones } from './stones';
import { Escort, ESCORT } from './escort';
import { aim, Watch, WATCH, type Lamp } from './watch';
import { swellHeight } from '../rendering/sea';
import { Blaze, EFFECTS, FIRELIGHT, SmokeColumns, Torchlight } from '../effects';
import { RisingAir, Shaft } from '../effects/air';
import { dustRing } from '../effects/wash';
import { Hatchling } from './hatchling';
import { Hero } from './hero';
import { FIGHT, LynxFight, type Flat } from './lynxFight';
import { LynxPack } from './lynxPack';
import { FIRES_AFAR, GROTTO, LEDGE, NEST_AT, PALL, RAID_DECKS, RAID_MIDDLE, SHELTER, UPDRAFTS } from './places';
import { buildNest, gateRing, type Set } from './sets';

export interface StageParts {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  atmosphere: Atmosphere;
  picture: Picture;
  vael: Dragon;
  world: THREE.Object3D;
  /** Everything in the world that can be run into. */
  solids: Collider;
  crown: CrownPart;
  clouds: CloudField;
  effects: FlightEffects;
  rider: Rider | undefined;
  /** The weather of each part of the world, for scenes that do not ask for their own. */
  regions: Region[];
  renderer: THREE.WebGPURenderer;
  /** Whether everything that a scene needs has been fetched. If not, that comes first from now on. */
  arrived(scene: string): boolean;
  /** Fetches the wild dragons, once. */
  wild(): Promise<Skirmish>;
}

/** A fire near the player that lights everything round it. strength is what arrives one metre away; size keeps it soft close by. */
export interface Glow { at: THREE.Vector3; to?: THREE.Vector3; colour: THREE.Color; strength: number; size: number; /** How much the mist round it glows, 1 by itself. */ haze?: number }
export const GLIMMER = new THREE.Color(0.1, 0.9, 0.86), FLAME = new THREE.Color(1, 0.46, 0.13), GOLD = new THREE.Color(1, 0.7, 0.32), LAMP = new THREE.Color(1, 0.74, 0.5);

const NO_LINES: readonly CopyKey[] = [];
/** Moments of a torch swing at which the flame hits, in seconds after the press. */
const STRIKES = [0.14, 0.24];

/** Middle of the fish from the middle of the palm, in metres: away from the palm, towards the thumb, towards the fingertips. */
const FISH_IN_HAND = { x: 0.034, y: 0, z: 0.075 };
/** Metres that the hook flies from the glider to a fish. */
const REACH = 30;

const v = new THREE.Vector3(), way = new THREE.Vector3();
const shade = new THREE.Color();
const under: Contact = { distance: 0, x: 0, y: 0, z: 0 };

/** Who is not there from the beginning. */
export type Late = 'egg' | 'lynx' | 'hatchling' | 'halvard';

/** The cast, the sets and everything that scenes can ask of them. Built once, the first time the story starts. */
export class Stage {
  readonly root = new THREE.Group();
  /** Glowing specks of any colour. way: where most of them go, spread: how far they stray, both in m/s. */
  readonly sparks = {
    throw: (n: number, at: THREE.Vector3, going: THREE.Vector3, spread: number, colour: THREE.Color, life = 0.6, size = 0.03) => EFFECTS.sparks(n, at, going, spread, { colour, life, size: size * 0.4, floor: this.hero.walker.grounded ? this.hero.position.y : -1e4 }),
  };
  private readonly torchlight = new Torchlight();
  readonly chick: Hatchling;
  /** What the player pressed in this step of the game. */
  feet: FootWish = idleFeet();
  time = 0;
  /** Wooden boards underfoot. */
  timber = false;
  hud!: StoryHud;
  fight?: LynxFight;
  private weather!: Weather;
  /** Act IV's own cast and tricks, fetched when it begins. */
  storm?: StormStage | undefined;
  private calling = false;
  /** The player holds Vael's wings open to the storm. */
  siphon = false;
  /** Where the egg lies, and its hum. */
  private nest?: THREE.Vector3;
  private hum?: Hum;
  private burning?: Lasting;
  private purr?: Lasting;
  /** The one light near the player that is not the sun. It eases from one to the next. */
  glow?: Glow;
  /** The light as it is now, on its way from one to another. colour is what arrives a metre away: were it kept per size, a big light that shrinks to a small one would blaze on the way. */
  private readonly lit = { colour: new THREE.Color(0, 0, 0), size: 1 };
  fishAt?: THREE.Vector3;
  private strikes: number[] = [];
  private beat = 0;
  private inUpdraft = false;
  private gliding = false;
  private inJet = false;
  /** Seconds that the glider has dragged through the water. */
  soaked = 0;
  /** Glimmer-Rays that come along with Vael. */
  escort: Escort | undefined;
  private flare = 0;
  private drawnAt = 0;
  private readonly columns = new RisingAir();
  private readonly beam = new Shaft();

  static async load(parts: StageParts, calm: boolean): Promise<Stage> {
    const [folkA, folkB, kael, glider, fish, shoal, rays] = await Promise.all([
      Figure.load('villager_a'), Figure.load('villager_b'), Figure.load('kael'), loadGlider(), loadFish(), Shoal.load(), RaySchool.load(),
    ]);
    if (!kael) throw new Error('No model of Kael');
    const { solids } = parts;
    return new Stage(parts, solids, buildNest(LEDGE, NEST_AT, 0.85, 5), buildNest(GROTTO, { x: 0, z: 0 }, 0.8, 17), new Hero(parts.camera, solids, new Person(kael, solids), glider, calm, gatherRock(parts.world, LEDGE.origin, 60, 'ledge')), fish, shoal, calm, [folkA, folkB].filter((f) => f !== undefined), rays);
  }

  /** Those who join the first acts later on, by the name of their models. */
  async fetch(who: Late): Promise<void> {
    const { root, parts: { picture, scene, camera } } = this;
    const ready = (object: THREE.Object3D) => picture.prepare(object, scene, camera);
    if (who === 'egg') {
      await this.egg.fetch();
      await ready(this.egg);
    } else if (who === 'lynx') {
      await this.lynxes.fetch();
      await ready(this.lynxes.object);
    } else if (who === 'hatchling') {
      const young = await Dragon.load('vael_hatchling');
      await ready(young.object);
      this.chick.bear(young);
      root.add(young.object);
    } else {
      const figure = await Figure.load(who);
      if (!figure) return;
      await ready(figure.object);
      const actor = new Actor(figure, (p) => this.ground(p).y);
      actor.hide();
      this.people.set(who, actor);
      root.add(figure.object);
    }
  }

  /** Films a scene when asked to, and then gives the camera back. */
  readonly director = new Director();
  /** Whoever is on stage, while lines are spoken. */
  readonly performance: Performance;
  /** The people of the village, by the names of their models. */
  readonly people: Map<string, Actor>;
  /** The people and dragons of the Aether Ring, once prepare() has fetched them. */
  troupe!: Troupe;
  /** Kael off Vael's back in mid-air. A scene that allows it says so in takeWing. */
  leap?: Leap | undefined;
  grapple?: Grapple;
  /** A bout or a battle in the air, once a scene calls for one. */
  skirmish!: Skirmish;
  readonly lightning = new Lightning();
  readonly rain = new Rain();
  /** Vael's own fire, once the storm is in it. */
  readonly tempest = new Flames(true);
  ice!: StormIce;
  /** How fast the world runs: below 1 for a moment that must be seen. */
  tempo = 1;
  shop!: ShopCard;
  gates!: Gates;
  /** What the player has won. */
  winnings!: Winnings;
  trial!: TrialHud;
  /** The run on a course that is under way. */
  run?: Run | undefined;
  /** Who is ahead in a friendly bout, for the screen. */
  score?: readonly Bar[] | undefined;
  /** Where a scene with parts of its own is, for tests. */
  stageOf = '';
  /** Keys that a scene in the air may read: fire and use. */
  pressed?: { fire: boolean; vaulted: boolean; whistled: boolean; opened: boolean; spread: boolean };
  private fetching?: Promise<void> | undefined;
  /** Vael flies by itself along this instead of answering the player. */
  course?: Course | undefined;
  private readonly alone = idlePilot();

  /** Fetch what a scene needs before it begins. True once everything is there. */
  ready(scene: string): boolean {
    if (!this.parts.arrived(scene)) return false;
    if (!/^a3_/.test(scene) || this.troupe) return true;
    this.fetching ??= this.prepare(scene).catch((error: unknown) => { this.fetching = undefined; console.error(error); });
    return false;
  }

  async prepare(scene: string): Promise<void> {
    if (!/^a3_/.test(scene) || this.troupe) return;
    const troupe = await Troupe.load(this.solids, this.hero.figure.object), { picture, camera, scene: whole } = this.parts;
    if (this.parts.rider) this.leap = await Leap.load(camera, this.solids, this.parts.rider, this.root, this.calm);
    this.gates = await Gates.build();
    this.skirmish = await Skirmish.load(this.parts.vael, 0);
    this.ice = new StormIce();
    this.root.add(this.skirmish.object, this.lightning.object, this.rain.object, this.tempest.object, this.ice.object);
    this.root.add((this.grapple = new Grapple(this.parts.vael, this.solids)).object);
    this.root.add(troupe.object, this.gates.object);
    await picture.prepare(troupe.object, whole, camera);
    troupe.clear();
    this.troupe = troupe;
    this.performance.invite([{ name: 'astrid', actor: troupe.astrid }, { name: 'soren', actor: troupe.soren }]);
  }

  readonly egg = new Egg();
  private readonly lynxes = new LynxPack();
  private readonly gate = gateRing();
  /** Vael in the air with Kael on their back. */
  ride?: FlightSession;
  /** 0 to 1: the picture fades for a moment while days pass. */
  dim = 0;
  /** Silverfin in the net. */
  caught = 0;
  private reeling = Infinity;
  private readonly from = new THREE.Vector3();
  /** Seconds spent close over the water on Vael's back. */
  skimmed = 0;

  readonly torch = new Torch();
  readonly bundle = riggingPack();
  readonly horn = new Horn();

  private constructor(
    readonly parts: StageParts, readonly solids: Collider, readonly ledge: Set, readonly grotto: Set, readonly hero: Hero,
    readonly fish: THREE.Object3D,
    readonly shoal: Shoal, readonly calm: boolean, folk: readonly Figure[], readonly rays: RaySchool,
  ) {
    this.chick = new Hatchling(parts.vael);
    this.people = new Map(folk.map((figure) => [figure.object.name, new Actor(figure, (p) => this.ground(p).y)]));
    this.performance = new Performance(hero, this.chick, this.director, solids, this.egg);
    this.ray.add(rays.one());
    this.ray.visible = false;
    this.gate.visible = false;
    this.root.add(
      ledge.object, grotto.object, hero.object, this.egg, this.lynxes.object, this.stones.mesh, ...folk.map((f) => f.object), shoal, this.gate, this.torch, this.bundle, this.horn.object, this.fish, this.columns.object, this.beam.object, rays, rays.herd, this.ray, ...this.lampBeams,
    );
    hero.on.hooked = () => audio.play('hook_throw', hero.position);
    hero.on.caught = () => audio.play('hook_catch', hero.hold?.at);
    this.root.visible = false;
    parts.scene.add(this.root);
  }

  /** Bring on what Act IV needs. False until it is there: meanwhile the curtain stays down. */
  fetchStorm(): boolean {
    if (!this.storm && !this.calling) {
      this.calling = true;
      void StormStage.load(this).then((storm) => { this.storm = storm; this.calling = false; }, console.error);
    }
    return !!this.storm;
  }

  /** The light and weather of this moment. */
  get mood(): Mood {
    return this.weather.now;
  }

  /** Take over the picture from the title screen, or give it back. */
  setActive(active: boolean): void {
    this.root.visible = active;
    const { camera, world } = this.parts;
    camera.near = active ? FOOT_NEAR : 1;
    camera.updateProjectionMatrix();
    if (active) return;
    world.visible = true;
    this.storm?.leave();
    this.parts.vael.become('tier_1_scout');
    this.torchlight.out();
    this.columns.hide();
    this.fight = undefined;
    this.glow = undefined;
    FIRES.near.glow.value.setRGB(0, 0, 0);
    this.lit.colour.setRGB(0, 0, 0);
    this.quiet();
    this.stormy = false;
    this.performance.stop();
    this.troupe?.clear();
    this.director.drop();
    this.dismount();
    this.parts.rider?.wear({ saddle: true, fin: true, winch: true });
    audio.flight(null);
    this.chick.hide();
  }

  /** End every lasting sound of a scene. */
  private quiet(): void {
    for (const sound of [this.hum, this.burning, this.purr]) sound?.stop(0.4);
    this.hum = this.burning = this.purr = undefined;
  }

  /** Cut to a light and a tune, behind the curtain. sun is the heading that the sun stands at. */
  set(mood: Mood, sun: number, tune: Tune): void {
    const { atmosphere, picture, regions } = this.parts;
    this.weather = new Weather(regions, mood, sun, this.time);
    this.weather.take(mood, 0.01);
    const p = this.hero.position;
    this.weather.update(p.x, p.y, p.z, this.time + 0.02);
    atmosphere.follow(this.weather.now, sun);
    atmosphere.light.become(this.weather.now, true);
    AIR.settle(mood);
    picture.restart();
    audio.mood(tune, 2);
  }

  /** Let the light melt into another over some seconds. */
  shift(mood: Mood, seconds: number): void {
    this.weather.take(mood, seconds);
  }

  /** Give the light back to each place's own weather. */
  free(seconds: number): void {
    this.weather.release(seconds);
  }

  /** Clear the stage for a scene: nothing on it but Kael. */
  clear(): void {
    // At home in the glade Kael puts the wings down
    this.hero.glider.finest = 0;
    this.smoke(false);
    this.columns.hide();
    this.shone = undefined;
    this.beam.object.visible = this.torch.visible = this.bundle.visible = this.fish.visible = this.horn.object.visible = false;
    this.fight = undefined;
    this.halt = this.jolt.share = 0;
    this.stones.clear();
    this.stormy = false;
    this.troupe?.clear();
    this.skirmish?.leave();
    this.lightning.clear();
    this.tempest.clear();
    this.ice?.hide();
    this.rain.strength = 0;
    this.tempo = 1;
    this.parts.vael.veins = 0;
    this.gates?.show([]);
    this.trial?.clear();
    this.shop?.clear();
    TACK.taken = [];
    STABLE.empty = false;
    this.run = this.score = undefined;
    this.stageOf = '';
    this.director.drop();
    this.course = undefined;
    this.dismount();
    // The gear of the grown dragon hangs on the same bones
    this.parts.rider?.wear({ saddle: false, fin: false, winch: false });
    this.shoal.visible = this.rays.visible = this.gate.visible = false;
    this.escort = undefined;
    this.watch = undefined;
    this.embers = [];
    this.gather();
    this.dim = this.caught = 0;
    this.reeling = Infinity;
    this.fishAt = undefined;
    this.timber = false;
    this.quiet();
    this.nest = undefined;
    this.strikes = [];
    this.flare = 0;
    this.chick.hide();
    this.egg.reset();
    this.egg.visible = true;
    this.hero.thermals = [];
    this.root.attach(this.torch);
    this.glow = undefined;
    this.snap = true;
  }

  /** Mount Vael in mid-air. */
  takeWing(at: THREE.Vector3, heading: number, jets: readonly Jet[] = [], { vault = false, thermals = [] as readonly Thermal[], gale = undefined as ((at: Vec3, air: Air) => void) | undefined } = {}): void {
    const { camera, vael, effects, rider } = this.parts;
    const { gear } = this.winnings;
    if (rider) {
      this.gird(rider);
      rider.seated = true;
    }
    vael.build = gear.length ? 'tier_2_soarer' : 'tier_1_scout';
    this.chick.hide();
    this.hero.away = true;
    this.mounted = false;
    this.skimmed = 0;
    // The camera starts right behind them, unless a film shot is on: that would flash up the other view for one picture
    const eye = camera.position.clone(), facing = camera.quaternion.clone();
    camera.position.copy(at).add(new THREE.Vector3(-Math.sin(heading) * 14, 4, -Math.cos(heading) * 14));
    camera.lookAt(at);
    this.ride = new FlightSession(camera, vael, rider, this.solids, effects, this.calm, { at, heading, jets, thermals, tuning: tuned(gear), gale });
    if (gear.includes('winch')) this.ride.grapple = this.grapple;
    if (vault) this.ride.leap = this.leap;
    this.columns.show(thermals, gale ? [] : jets);
    this.hero.position.copy(at);
    if (this.director.showing) { camera.position.copy(eye); camera.quaternion.copy(facing); }
  }

  /** Out of the saddle in mid-air: Vael stays aloft, and somebody else flies them from here on. */
  letGo(): void {
    this.ride = undefined;
    this.hero.away = false;
    this.parts.effects.clear();
    audio.flight(null);
  }

  /** Kael sits on Vael, who stands. */
  mounted = false;
  private readonly resting = steadyMotion();

  /** From the air onto the ground in one movement, with Kael still in the saddle. */
  alight(at: THREE.Vector3, heading: number, age = this.winnings.gear.length ? 2 : 1): void {
    this.parts.vael.ease(0.7);
    dustRing(at, 1);
    this.ride = undefined;
    this.parts.effects.clear();
    audio.flight(null);
    this.hero.put(at, heading);
    this.hero.away = this.mounted = true;
    this.chick.put(at, heading, age);
  }

  /** Kael climbs onto Vael, who stands where it stood. */
  mount(): void {
    this.hero.put(this.chick.at, this.chick.heading);
    this.hero.away = this.mounted = true;
    // Kael comes and goes with the saddle, so it is there even before the armory, as in the air
    this.parts.rider?.wear({ saddle: true, fin: this.winnings.gear.includes('fin'), winch: this.winnings.gear.includes('winch') });
    if (this.parts.rider) this.parts.rider.seated = true;
    audio.play('hook_catch', this.chick.at, { speed: 0.7, gain: 0.6 });
  }

  private dismount(): void {
    this.endRaid();
    this.mounted = this.hero.away = false;
    this.parts.vael.finest = 0;
    this.leap?.end();
    this.grapple?.release();
    if (!this.ride) return;
    this.ride = undefined;
    this.hero.away = false;
    this.parts.effects.clear();
    this.parts.vael.place(undefined, undefined, false);
    audio.flight(null);
  }

  /** What has been bought, and the makeshift harness for want of a saddle. */
  private gird(rider: Rider): void {
    const { gear } = this.winnings, saddle = gear.includes('saddle');
    rider.wear({ saddle, harness: !saddle, fin: gear.includes('fin'), winch: gear.includes('winch') });
  }

  /** Vael on the ground wears what has been bought, with Kael on foot. */
  dress(): void {
    const { rider } = this.parts;
    if (!rider) return;
    this.gird(rider);
    rider.seated = false;
  }

  /** Light up an arch to fly through, or none. */
  showGate(arch?: { at: THREE.Vector3; heading: number; radius: number }): void {
    if (this.gate.visible) audio.play('gate_pass', this.gate.position);
    this.gate.visible = !!arch;
    if (!arch) return;
    this.gate.position.copy(arch.at);
    this.gate.rotation.set(0, arch.heading, 0);
    this.gate.scale.set(arch.radius, arch.radius, 1);
  }

  /** Where rising air is, both to feel and to see. */
  blowUp(thermals: readonly Thermal[], shown = true): void {
    this.hero.thermals = thermals;
    this.columns.show(shown ? thermals : []);
  }

  /** A leaping fish that the hook could reach from the glider. */
  get prey(): THREE.Vector3 | undefined {
    return this.hero.mode === 'glide' && this.caught === 0 && this.reeling > 1 ? (this.rays.visible ? this.rays : this.shoal).near(this.hero.position, REACH)?.at : undefined;
  }

  /** How thick the air is with mist or cloud just now. */
  get mist(): number {
    return this.weather.now.mist;
  }

  /** Metres above the waves. */
  get height(): number {
    const { x, y, z } = this.hero.position;
    return y - swellHeight(x, z, this.time);
  }

  /** The caught ray under the glider, the lanterns on watch, and the beams that show them. */
  private readonly ray = new THREE.Group();
  watch?: Watch | undefined;
  private readonly lampBeams = [0, 1, 2].map(() => lampBeam());

  /** The village looks out over the bay. */
  keepWatch(lamps: readonly Lamp[]): void {
    this.watch = new Watch(lamps, (a, b) => this.solids.sweep(a, b, 0.4));
  }

  private lookOut(dt: number): void {
    const { watch, hero } = this;
    watch?.update(hero.position, this.time, dt);
    this.lampBeams.forEach((beam, i) => {
      const lamp = watch?.lamps[i];
      beam.visible = !!lamp;
      if (!lamp) return;
      beam.position.copy(lamp.at as THREE.Vector3);
      beam.lookAt(v.copy(aim(lamp, this.time) as THREE.Vector3));
    });
    if (!watch) return;
    const lamp = watch.lamps[watch.by];
    // The light falls on Kael from where the lamp is
    this.glow = lamp && { at: hero.position.clone().lerp(v.copy(lamp.at as THREE.Vector3), 0.03), colour: GOLD, strength: 70, size: 3, haze: 0.01 };
  }

  /** Glimmer-Rays shine on whoever is near: the one that hangs under the glider, or else the nearest that flies by. */
  private glimmer(): Glow | undefined {
    if (!this.rays.visible) return undefined;
    const at = this.caught ? this.fishAt : this.rays.near(this.hero.position, 16)?.at;
    return at && { at, colour: GLIMMER, strength: 2.4, size: 1.1, haze: 0.25 };
  }

  private fishing(dt: number): void {
    const { prey, hero } = this;
    this.reeling += dt;
    if (this.feet.tool && prey) {
      this.from.copy(prey);
      this.reeling = 0;
      if (this.rays.visible) this.rays.take(this.rays.near(hero.position, REACH)!.index);
      else this.shoal.take();
      audio.play('hook_throw', hero.position);
    }
    if (this.reeling > 0.5) {
      hero.tether = undefined;
      if (this.reeling < 1 && !this.caught) {
        this.caught = 1;
        this.hud.tell('hud.catch_success');
        audio.play('hook_catch', hero.position);
      }
      if (this.caught && hero.flight) this.fishAt = this.belly();
      return;
    }
    // Out along the line, and back with the fish
    this.fishAt = this.from.clone().lerp(this.belly(), THREE.MathUtils.smoothstep(this.reeling, 0.16, 0.5));
    hero.tether = this.fishAt;
  }

  /** Where a catch hangs under the glider. */
  private belly(): THREE.Vector3 {
    return this.hero.position.clone().add(new THREE.Vector3(0, -0.75, 0));
  }

  /** The next picture shows the glow at once, without easing. */
  private snap = true;

  /** Much to draw: Vael makes do with fewer triangles until the stage is cleared. */
  crowded(): void {
    // Half a kilometre away and round the corner
    this.ledge.object.visible = false;
    this.parts.vael.finest = 1;
  }

  /** Whoever was brought on is there only while the camera can see them, from so many metres. */
  crowdSeen(camera: THREE.Camera, reach: number): void {
    camera.getWorldDirection(way);
    for (const { figure: { object } } of this.people.values()) object.visible = v.subVectors(object.position, camera.position).length() < reach && v.dot(way) > 0;
  }

  /** Bring villagers on, each busy with one of their clips and turned to face a place. */
  gather(...places: readonly { who: string; at: THREE.Vector3; facing: THREE.Vector3; clip: string }[]): void {
    for (const actor of this.people.values()) actor.hide();
    this.performance.bring(places.flatMap(({ who, at, facing, clip }) => {
      const actor = this.people.get(who);
      actor?.put(this.ground(at), Math.atan2(facing.x - at.x, facing.z - at.z), clip);
      // villager_a and villager_b both speak as villager
      return actor ? [{ name: who.replace(/_[a-z]$/, ''), actor }] : [];
    }));
  }

  /** The updrafts and boards of the first scene. */
  dressDeck(): void {
    this.timber = true;
    this.columns.show(UPDRAFTS);
    this.hero.thermals = [...UPDRAFTS, SHELTER];
  }

  putEgg(at: THREE.Vector3): void {
    this.egg.position.copy(at);
    this.nest = at.clone().setY(at.y + 0.4);
    this.hum ??= audio.egg(this.nest);
    this.hum.move(this.nest);
  }

  /** One ray of sun through the cleft onto a place on the floor. */
  shaft(on: THREE.Vector3): void {
    this.shone = on.clone();
  }
  private shone?: THREE.Vector3 | undefined;

  /** Put it on the nearest spot that the sun can truly reach past the rock. */
  private aimShaft(on: THREE.Vector3): void {
    const spots = [0, 0.5, 1, 1.5, 2, 2.5, 3].flatMap((far) => Array.from({ length: far ? 12 : 1 }, (_, i) => on.clone().add(v.set(Math.sin(i * 0.524) * far, 0.15, Math.cos(i * 0.524) * far))));
    const { value: sun } = SUN.direction, free = spots.find((p) => this.solids.sweep(p, p.clone().addScaledVector(sun, 60), 0.05) >= 1);
    this.beam.place(free ?? on);
  }

  private readonly saddle = new SaddleFaces();

  /** Somebody else is speaking. */
  private heard = false;

  /** Kael's open hand. */
  palm(): THREE.Vector3 {
    return this.hero.figure.socket('hand_R').getWorldPosition(new THREE.Vector3());
  }

  /** Lay the fish across Kael's palm, its head past the fingertips. */
  offerFish(): void {
    const hand = this.hero.figure.socket('hand_R');
    hand.getWorldQuaternion(this.fish.quaternion);
    this.fish.rotateZ(-0.7); // propped up by the thumb, so that its flank shows
    this.fishAt = hand.localToWorld((this.fishAt ?? new THREE.Vector3()).set(FISH_IN_HAND.x, FISH_IN_HAND.y, FISH_IN_HAND.z));
  }

  /** The egg is an egg no longer. */
  hushEgg(): void {
    this.hum?.stop(0.3);
    this.hum = undefined;
  }

  /** Vael purrs, or stops. */
  purrs(on: boolean): void {
    if (on) this.purr ??= audio.loop('vael_hatchling_purr', this.chick.at);
    else this.purr?.stop(0.5);
    if (!on) this.purr = undefined;
  }

  /** Lay the torch down beside the pack, or put it in Kael's hand. */
  putTorch(at?: THREE.Vector3): void {
    this.torch.visible = true;
    this.hero.armed = !at;
    this.burning ??= audio.loop('torch_burn', at ?? this.hero.position);
    if (at) {
      this.root.add(this.torch);
      this.torch.position.copy(at);
      this.torch.rotation.set(0.35, 0, 0.5);
    } else {
      // +y runs out of the thumb side of the fist
      this.hero.figure.socket('hand_R').add(this.torch);
      this.torch.position.set(0, 0, 0);
      this.torch.rotation.set(0, 0, 0);
    }
  }

  /** The solid ground below a point. */
  ground(at: THREE.Vector3): THREE.Vector3 {
    const from = { x: at.x, y: at.y + 1, z: at.z }, to = { x: at.x, y: at.y - 3, z: at.z };
    const share = this.solids.sweep(from, to, 0.05);
    if (share >= 1) return at.clone();
    // The sweep ends up to two centimetres early
    from.y -= 4 * share;
    const early = this.solids.nearest(from, 0.1, under) && under.y > 0.3 ? (under.distance - 0.05) / under.y : 0;
    return at.clone().setY(from.y - 0.05 - early);
  }

  say(lines: readonly CopyKey[] = NO_LINES): void {
    if (lines.length) this.performance.begins();
    this.hud.say(lines, this.ride ? undefined : this.performance.cast);
  }

  private readonly barker = new Barker();
  private vigour = 1;

  /** Kael calls out about something that has just happened, unless somebody is speaking or has just called. */
  bark(about: string): void {
    const line = this.barker.pick(about, this.hud.speaking);
    if (line) this.hud.say([line]);
  }

  /** Being hit is worth a word, and more so when Vael is in a bad way. */
  private feel(dt: number): void {
    this.barker.update(dt);
    const vigour = this.raid?.fight?.vael.vigour ?? 1;
    if (vigour < this.vigour - 0.04) this.bark(vigour < 0.45 ? 'vael_hurt' : 'kael_hit');
    // Small losses add up, and getting better is no news
    if (vigour < this.vigour - 0.04 || vigour > this.vigour) this.vigour = vigour;
  }

  near(p: Vec3, reach: number): boolean {
    const { x, y, z } = this.hero.position;
    return Math.hypot(p.x - x, p.y - y, p.z - z) < reach;
  }

  /** Kael reaches for something close by. */
  used(p: Vec3, reach: number): boolean {
    return this.hero.mode === 'walk' && this.feet.use && this.near(p, reach);
  }

  /** The lynxes drop from the overhang on to the rim and look on, until beginFight() lets the first one come. */
  startFight(): void {
    this.strikes = [];
    this.stones.clear();
    const feet = (l: Flat) => LEDGE.at(l.x, 0.05, l.z);
    const from = (l: Flat) => feet(l).sub(this.hero.position).setY(0).normalize();
    this.fight = new LynxFight(NEST_AT, LAIRS, {
      landed: (l) => {
        this.stones.kick(feet(l), new THREE.Vector3(), 5);
        this.kick(0.25, feet(l));
      },
      crouched: (l) => audio.play('lynx_growl', LEDGE.at(l.x, 0.6, l.z)),
      jostled: () => {
        this.egg.shake(1);
        audio.play('egg_crack', this.egg.position);
        this.static(26);
        this.kick(0.7, this.egg.position);
      },
      knocked: (lynx) => {
        this.hero.knock(LEDGE.at(lynx.x, 0, lynx.z));
        audio.play('lynx_snarl', this.hero.position);
        audio.play('knock', this.hero.position);
        this.halt = 0.08;
        this.kick(1, feet(lynx));
      },
      // A blow that lands stops the world for a blink, and throws the beast back over loose stones
      hit: (l) => {
        audio.play('lynx_yelp', LEDGE.at(l.x, 0.6, l.z));
        audio.play('knock', LEDGE.at(l.x, 0.6, l.z), { gain: 0.6 });
        this.halt = 0.09;
        this.kick(0.6, feet(l));
        this.stones.kick(feet(l), from(l).multiplyScalar(3.4), 6);
      },
      fled: (l) => {
        audio.play('lynx_yelp', LEDGE.at(l.x, 0.6, l.z));
        this.halt = 0.13;
        this.kick(0.8, feet(l));
        this.stones.kick(feet(l), from(l).multiplyScalar(4), 8);
      },
    }, Math.random, { dens: DENS, arc: 1.15, brink: 11, patient: true });
  }

  beginFight(): void {
    this.fight?.begin();
  }

  /** Seconds for which a blow holds everything still. */
  private halt = 0;
  private readonly jolt = { share: 0, t: 0 };
  private readonly stones = new Stones();
  /** Something heavy happens there: the camera feels it, less from further off. */
  private kick(strength: number, at: THREE.Vector3): void {
    if (this.calm) return;
    this.jolt.share = Math.max(this.jolt.share, strength / (1 + this.parts.camera.position.distanceTo(at) / 9));
    this.jolt.t = 0;
  }

  /** Blue static from the egg. */
  static(n: number): void {
    audio.crackle(this.egg.position, Math.min(1, 0.3 + n / 40));
    const { position: p, shell: { min, max } } = this.egg, floor = p.y + 0.02, wide = (max.x - min.x) / 2, tall = (max.y - min.y) / 2;
    const on = (out: THREE.Vector3, high: number, turn: number, far = 1) => out.set(p.x + Math.sin(turn) * Math.cos(high) * wide * far, p.y + min.y + tall * (1 + Math.sin(high)), p.z + Math.cos(turn) * Math.cos(high) * wide * far);
    for (let k = Math.ceil(n / 8); k > 0; k--) {
      const turn = Math.random() * 6.3, high = Math.random() * 1.3 - 0.2;
      on(v, high, turn);
      // Over the shell, or down into the sticks of the nest
      if (Math.random() < 0.6) on(way, high + (Math.random() - 0.5) * 1.2, turn + (Math.random() - 0.5) * 1.6, 1.06);
      else on(way, 0, turn + (Math.random() - 0.5) * 0.8, 2.5 + Math.random() * 2.5).setY(floor + Math.random() * 0.12);
      EFFECTS.crackle(v, way, { power: 1 + Math.min(n / 60, 1), floor });
    }
    if (n > 12) EFFECTS.specks(n / 2, on(v, 0.6, Math.random() * 6.3), way.set(0, 1.2, 0), 1.6, floor);
  }

  /** Static runs over Vael's crest. */
  bristle(times: number, power = 1): void {
    for (let k = 0; k < times; k++) {
      this.chick.crest(v, way);
      EFFECTS.crackle(v, way, { power, floor: this.chick.at.y });
    }
  }

  /** A few threads and specks that leap about a place. */
  spark(at: THREE.Vector3, n: number, spread: number): void {
    audio.crackle(at, Math.min(1, 0.2 + n / 60));
    for (let k = Math.ceil(n / 9); k > 0; k--) EFFECTS.crackle(at, way.set(Math.random() - 0.5, Math.random() - 0.4, Math.random() - 0.5).multiplyScalar(spread * 0.5).add(at));
    EFFECTS.specks(n / 2, at, way.set(0, 0.6, 0), spread);
  }

  /** Vael sneezes a whole storm, for so small a storm. */
  sneeze(): void {
    const { heading, size } = this.chick;
    EFFECTS.sneeze(() => this.chick.mouth(new THREE.Vector3()), way.set(Math.sin(heading), -0.42, Math.cos(heading)), 0.25 + size * 1.1);
  }

  /** Somebody who is on stage starts something else. */
  has(who: string, clip: string): void {
    this.people.get(who)?.gesture(clip);
  }

  private cuts = 0;

  /** Places that still burn a little. */
  embers: readonly THREE.Vector3[] = [];
  private scars: { at?: readonly THREE.Vector3[]; fires: Blaze[] } = { fires: [] };

  /** Runs once per step of the game. Kael and the camera move first, then everything around them. */
  update(dt: number, time: number, feet: FootWish, pilot: Pilot | undefined): void {
    this.time = time;
    this.feet = feet;
    if (this.stormy) dt *= this.storm!.pace;
    if (this.halt > 0) {
      this.halt -= dt;
      dt *= 0.05;
    }
    const { hero, egg } = this;
    if (hero.armed) this.useTorch(dt);
    hero.camera.attend = this.fight && this.worry();
    if (hero.camera.attend !== undefined) hero.gaze = LEDGE.at(this.foe!.x, 0.5, this.foe!.z);
    else if (this.fight) hero.gaze = undefined;
    if (this.ride) {
      if (this.course) {
        const { position: p } = this.ride.state, { to, pace } = this.course;
        steer(this.ride.state, { x: to.x - p.x, y: to.y - p.y, z: to.z - p.z }, pace, this.alone);
      }
      const wishes = this.course ? this.alone : this.storm?.steer(pilot ?? idlePilot()) ?? pilot ?? idlePilot(), { skirmish } = this;
      (this.raid ?? this.storm?.skirmish)?.guide(wishes, dt);
      if (skirmish?.fight) skirmish.guide(wishes, dt);
      this.ride.update(wishes, time, dt);
      this.raid?.play(this.breathing, time, dt);
      this.feel(dt);
      if (skirmish?.fight) skirmish.play(!!this.pressed?.fire && !this.director.showing, time, dt);
      const { x, y, z } = this.ride.kael.position;
      hero.position.set(x, y, z);
      this.skimmed = this.height < 13 ? this.skimmed + dt : 0;
    } else {
      hero.update(dt, time, feet, pilot);
    }
    // After a cut the old view must not melt into the new one
    if (this.cuts !== hero.camera.cuts) this.parts.picture.restart();
    this.cuts = hero.camera.cuts;
    if (this.shoal.visible || this.rays.visible) this.fishing(dt);
    this.shoal.update(time);
    this.rays.update(time);
    if (this.escort && this.ride) {
      const { position, heading } = this.ride.kael;
      if (this.escort.update(dt, { position, heading })) audio.vael(this.escort.met === ESCORT.pods ? 'joy' : 'chirp', position);
    }
    this.rays.along(this.escort, this.parts.camera);
    this.lookOut(dt);
    if (this.fight) {
      const at = LEDGE.local(hero.position, v);
      this.fight.update(dt, { x: at.x, z: at.z });
      if (this.fight.pack.some((l) => l.mood !== 'wait' && l.mood !== 'gone' && Math.hypot(l.x - NEST_AT.x, l.z - NEST_AT.z) < 3)) {
        egg.shake(0.25);
        if (Math.random() < dt * 5) this.static(4);
      }
    }

    if (this.ride?.notice.jet && !this.inJet) this.hud.tell('hud.jetstream_entered');
    this.inJet = !!this.ride?.notice.jet;
    this.soaked = this.hero.flight && this.height < 1.4 ? this.soaked + dt : 0;
    const lifted = this.ride ? +this.ride.notice.thermal : hero.lift;
    const up = lifted > (this.inUpdraft ? 0.2 : 0.35);
    if (up && !this.inUpdraft) this.hud.tell('hud.thermal_detected');
    this.inUpdraft = up;

    const away = this.nest ? hero.position.distanceTo(this.nest) : 400;
    // The pulse quickens as Kael comes near
    this.beat += dt * THREE.MathUtils.lerp(2.3, 0.55, THREE.MathUtils.smoothstep(away, 1.2, 14));
    egg.update(dt, this.beat, THREE.MathUtils.lerp(1.5, 0.7, THREE.MathUtils.smoothstep(away, 2, 16)), time);
    this.hum?.warm(Math.max(1 - THREE.MathUtils.smoothstep(away, 1.2, 16), Math.min(egg.heat.value, 1)));
    if (!this.ride && (hero.flight || this.gliding)) audio.flight(hero.flight?.state ?? null, 'glider');
    this.gliding = !!hero.flight;
    this.burning?.move(this.torch.getWorldPosition(v));
    this.purr?.move(this.chick.at);
    this.weather.update(hero.position.x, hero.position.y, hero.position.z, time);
    if (this.chick.shown) this.chick.floor = this.ground(this.chick.at).y;
    this.chick.update(dt, time);
    this.performance.update(this.hud.talk, dt, time);
    const hers = this.stormy ? this.storm?.astrid : this.troupe?.wings[0];
    this.saddle.update({ kael: this.ride && this.parts.rider, astrid: hers?.dragon.object.visible ? hers.rider : undefined, cadet: this.stormy ? undefined : this.troupe?.wings[1]?.rider }, this.hud.talk, dt);
    for (const actor of this.people.values()) actor.update(dt, time);
    if (this.mounted) {
      const { vael, rider } = this.parts, { x, y, z } = vael.object.position;
      vael.object.updateMatrixWorld(true);
      rider?.fly({ x, y, z, heading: this.chick.heading, pitch: 0, bank: 0 }, Object.assign(this.resting, { speed: 0, time }), dt);
    }
    if (this.stormy) this.storm!.update(dt, time);
    if (this.embers !== this.scars.at) {
      for (const fire of this.scars.fires) fire.out();
      this.scars = { at: this.embers, fires: this.embers.map((place) => new Blaze([place], 0.4, 0.8)) };
    }
    for (const fire of this.scars.fires) fire.burn(dt, 0.6);
    // Now and then a thread of it crawls over Vael's crest, more often when something excites them
    if (this.chick.shown && Math.random() < dt * (0.35 + 2.2 * Math.max(this.chick.wants.flutter, this.chick.wants.shake))) this.bristle(1, 0.8);
    if (this.torch.visible) this.torchlight.burn(this.torch.tip(v), dt, 1 + Math.min(this.flare * 1.6, 1.8));
    else this.torchlight.out();
    if (this.fishAt) (this.rays.visible ? this.ray : this.fish).position.copy(this.fishAt);
    this.fish.visible = !!this.fishAt && !this.rays.visible;
    this.ray.visible = !!this.fishAt && this.rays.visible;
    this.ray.rotation.set(0.15, hero.heading, 0.1 * Math.sin(time * 2));
    if (this.horn.object.visible) this.horn.hold(this.people.get('halvard')!);
    const { camera, picture } = this.parts;
    const line = this.hud?.line;
    hero.talking = this.performance.handsTalk;
    // A nod to the last word that somebody else has said, unless Kael answers
    if (line) this.heard = !line.endsWith('_kael');
    else if (this.heard && !this.hud?.speaking) { hero.nods++; this.heard = false; }
    this.troupe?.update(dt, time, line);
    if (this.troupe?.kael.at) hero.gaze = this.troupe.kael.at;
    const flyers = [this.ride?.flyer, ...(this.troupe?.wings.map((wing) => wing.flyer) ?? []), ...(this.skirmish?.flyers ?? [])];
    if (asDrawn(flyers, () => this.director.update(camera, dt, this.calm))) {
      picture.restart();
      this.snap = true;
    }
    if (this.jolt.share > 0.004) {
      const { jolt } = this, t = jolt.t += dt;
      camera.rotateX(Math.sin(t * 62) * 0.014 * jolt.share);
      camera.rotateZ(Math.sin(t * 47 + 1) * 0.01 * jolt.share);
      camera.updateMatrixWorld();
      jolt.share *= Math.exp(-9 * dt);
    }
    // The walker's own camera may stand close by, but it is not the one that looks
    if (this.director.showing && hero.mode === 'walk') hero.figure.object.visible = true;
  }

  /** Act IV is on. */
  stormy = false;

  /** The wild dragons of free flight, once they are here. */
  private drakes?: Skirmish;
  /** Those that a scene has called, until it ends. */
  raid?: Skirmish;

  /** Fetch the drakes before they are needed. */
  callDrakes(): void {
    void this.parts.wild().then((s) => { this.drakes = s; }, console.error);
  }

  private pall?: SmokeColumns | undefined;

  /** Smoke over the village, to be seen from far out at sea. */
  smoke(on: boolean): void {
    if (on === !!this.pall) return;
    this.pall?.out();
    this.pall = on ? new SmokeColumns(FIRES_AFAR, PALL) : undefined;
  }

  /** Two Crimson Sky-Drakes come down on the village. False while they are not here yet. */
  startRaid(): boolean {
    const { drakes: skirmish, ride } = this;
    if (!skirmish) return false;
    if (!ride || this.raid) return !!this.raid;
    this.crowded();
    skirmish.enter(ride, this.solids);
    skirmish.raise(RAID_MIDDLE, 2, { prey: RAID_DECKS, tough: 2.4, bite: 1.7, finest: 1 });
    this.raid = skirmish;
    return true;
  }

  /** Dives that the village can stand before it burns down. */
  static readonly STANDS = 5;

  /** What is left of the village, 1 to 0. */
  get village(): number {
    return this.raid ? Math.max(0, 1 - this.raid.razings / Stage.STANDS) : 1;
  }

  /** How many drakes have been driven off, and how much of their strength is gone, 0..1. */
  get routed(): number {
    return this.raid ? 2 - this.raid.left : 0;
  }

  get worn(): number {
    return this.raid ? 1 - this.raid.fight!.rivals.reduce((sum, r) => sum + r.vigour, 0) / 2 : 0;
  }

  private endRaid(): void {
    this.raid?.leave();
    this.raid = undefined;
  }

  /** The player holds the key that makes Vael breathe fire. */
  breathing = false;

  /** Where the camera should look in the fight: at a lynx about to jump, or else over Kael at the egg's nearest hunter. */
  private foe?: { x: number; z: number } | undefined;
  private worry(): number | undefined {
    const at = LEDGE.local(this.hero.position, new THREE.Vector3());
    const pack = this.fight!.pack.filter((l) => l.mood !== 'wait' && l.mood !== 'gone' && l.mood !== 'flee');
    const rank = (m: string) => (m === 'lunge' ? 0 : m === 'crouch' ? 1 : m === 'recover' ? 2 : m === 'watch' ? 9 : 3);
    const lynx = pack.sort((a, b) => rank(a.mood) - rank(b.mood) || Math.hypot(a.x - at.x, a.z - at.z) - Math.hypot(b.x - at.x, b.z - at.z))[0];
    this.foe = lynx;
    return lynx && Math.atan2(lynx.x - at.x, lynx.z - at.z) + LEDGE.turn;
  }

  private useTorch(dt: number): void {
    const { hero, fight, feet } = this;
    this.flare = Math.max(0, this.flare - dt * 2.6);
    const at = LEDGE.local(hero.position, new THREE.Vector3());
    const facing = () => hero.heading - LEDGE.turn;
    if (fight && hero.mode === 'walk' && !hero.still && hero.stunned <= 0) {
      if (feet.tool && fight.swing()) {
        hero.face(fight.aimFrom(at, facing()) + LEDGE.turn);
        hero.swing();
        this.strikes = [...STRIKES];
        this.flare = Math.max(this.flare, 0.5);
        audio.play('torch_whoosh', hero.position);
      } else if (feet.burst && fight.charge >= 1) {
        hero.face(fight.aimFrom(at, facing(), FIGHT.burst.reach) + LEDGE.turn);
        hero.swing();
        fight.burst(at, facing());
        this.flare = 1;
        audio.play('torch_whoosh', hero.position, { speed: 0.6, gain: 5 });
        for (const turn of [-0.6, -0.3, 0, 0.3, 0.6]) {
          const a = hero.heading + turn;
          v.copy(hero.position).add(way.set(Math.sin(a) * 0.7, 1.2, Math.cos(a) * 0.7));
          EFFECTS.sparks(24, v, way.set(Math.sin(a) * 9, 1.6, Math.cos(a) * 9), 2.4, { size: 0.007, floor: hero.position.y });
          EFFECTS.pool.flame(v, { height: 0.9, lean: way.multiplyScalar(0.12), life: 0.35, light: 0.7, wide: 1.4 });
        }
      }
    }
    if (hero.swinging > 0.5) this.strikes = [];
    while (fight && this.strikes.length && hero.swinging >= this.strikes[0]!) {
      this.strikes.shift();
      if (!fight.strike(at, facing())) continue;
      this.flare = Math.max(this.flare, 0.6);
      v.copy(hero.position).add(way.set(Math.sin(hero.heading) * 1.7, 0.9, Math.cos(hero.heading) * 1.7));
      EFFECTS.sparks(40, v, way.set(Math.sin(hero.heading) * 2, 1.5, Math.cos(hero.heading) * 2), 3.2, { size: 0.005, floor: hero.position.y });
    }
  }

  /** The parts of the picture that only need doing once per frame. */
  draw(): void {
    const { torch, lit } = this, { near } = FIRES, { atmosphere, camera } = this.parts;
    const dt = THREE.MathUtils.clamp(this.time - this.drawnAt, 0, 0.25);
    this.drawnAt = this.time;
    atmosphere.follow(this.weather.now, this.weather.heading);
    this.columns.update(this.time, camera);
    if (this.shone) this.aimShaft(this.shone);
    this.shone = undefined;
    this.beam.update(dt);
    for (const { figure } of this.people.values()) if (figure.object.visible) figure.choose(camera);
    this.hero.figure.choose(camera);
    this.troupe?.draw(camera, this.time);
    this.gates?.draw(dt);
    if (this.skirmish?.fight) this.skirmish.update(camera, this.time);
    this.lightning.draw(camera, dt);
    this.rain.draw(camera, dt);
    this.ice?.draw(dt);
    this.lynxes.update(this.fight, LEDGE, camera, this.time, dt);
    this.stones.update(dt, (p) => this.ground(p).y);
    if (this.stormy) this.storm!.draw(camera, this.time, dt);
    // The fight's own fires hold the light
    if (this.raid || (this.stormy && (this.ride || this.storm!.spire || this.storm!.acting))) {
      near.haze.value = 1;
      return void (this.snap = true);
    }
    const { key } = this.performance;
    let glow = this.director.showing && key ? { colour: LAMP, size: 0.7, haze: 0.02, ...key } : this.glow ?? this.glimmer();
    near.haze.value = glow?.haze ?? 1;
    if (torch.visible) {
      // Most of its light goes to what is near, as a lamp's does. A little is left for the mist round it, unless a film lamp needs that place
      const flicker = 1 + Math.sin(this.time * 17) * 0.07 + Math.sin(this.time * 29) * 0.05, strength = 6.5 * flicker + this.flare * 12;
      const at = torch.tip(v).setY(v.y + 0.2);
      LAMPS.shine(at, FIRELIGHT, strength * 0.8, torch);
      if (!(this.director.showing && key)) {
        glow = { at, colour: FLAME, strength: strength * 0.2, size: 0.5 };
        near.haze.value = 0.38;
      }
    }
    // Light given off by a ball so big that this much arrives a metre away
    const share = this.snap ? 1 : 1 - Math.exp(-dt * 6);
    this.snap = false;
    lit.size += ((glow?.size ?? 1) - lit.size) * share;
    lit.colour.lerp(glow ? shade.copy(glow.colour).multiplyScalar(glow.strength) : shade.setRGB(0, 0, 0), share);
    if (glow && !this.tempest.burning && !this.skirmish?.aflame) {
      near.set(near.from.value.lerp(glow.at, share), near.to.value.lerp(glow.to ?? glow.at, share), lit.size);
    }
    // Dragon fire keeps the light to itself while it burns
    if (!this.tempest.burning && !this.skirmish?.aflame) near.glow.value.copy(lit.colour).multiplyScalar(1 / (lit.size * lit.size));
  }

  /** For tests: who is on stage, how far from the player, and whether the camera sees their head. */
  cast(camera: THREE.PerspectiveCamera): { who: string; far: number; seen: boolean }[] {
    const heads = [...this.people.values()].map(({ figure }) => figure).filter((f) => f.object.visible).map((f) => ({ who: f.object.name, at: f.object.position.clone().setY(f.object.position.y + 1.6) }));
    const { x, y, z } = this.hero.position;
    heads.push({ who: 'kael', at: new THREE.Vector3(x, y + (this.ride ? 1.6 : this.hero.still === 'kneel' ? 1.05 : 1.6), z) });
    if (this.ride || this.chick.shown) heads.push({ who: 'vael', at: this.ride ? new THREE.Vector3(x, y, z) : this.chick.mouth(new THREE.Vector3()) });
    if (this.troupe) {
      const { astrid, soren, wings } = this.troupe;
      for (const [who, actor] of [['astrid', astrid], ['soren', soren]] as const) if (actor.figure.object.visible) heads.push({ who, at: actor.face });
      // The first wing carries Astrid, the others cadets
      wings.forEach(({ rider, dragon }, i) => { if (rider?.object.visible && dragon.object.visible) heads.push({ who: i ? 'cadet' : 'astrid', at: rider.object.getWorldPosition(new THREE.Vector3()) }); });
    }
    camera.updateMatrixWorld();
    return heads.map(({ who, at }) => {
      const p = at.clone().project(camera), eye = camera.position;
      const inside = p.z < 1 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1;
      return { who, far: Math.hypot(at.x - x, at.y - y, at.z - z), seen: inside && this.solids.sweep(eye, at, 0.05) * eye.distanceTo(at) > eye.distanceTo(at) - 0.5 };
    });
  }

  /** For tests: where the soles of Kael's feet are, to find out whether they slide. */
  get soles(): number[][] {
    return ['foot_L', 'foot_R', 'toe_L', 'toe_R'].flatMap((name) => {
      const bone = this.hero.figure.object.getObjectByName(name);
      return bone ? [bone.getWorldPosition(new THREE.Vector3()).toArray()] : [];
    });
  }

  /** What the sharp shadows and the eye should stay with. */
  get focus(): THREE.Vector3 {
    return (this.ride && !this.leap?.away) || this.storm?.acting ? this.parts.vael.object.position : this.hero.position;
  }

  get facing(): number {
    return this.flying?.heading ?? this.hero.heading;
  }

  /** Warnings over lynx that are about to jump. */
  dangers(): Mark[] {
    return (this.fight?.pack ?? []).filter((l) => l.mood === 'crouch' || l.mood === 'lunge').map((l) => ({ at: LEDGE.at(l.x, 1.75, l.z), kind: 'danger' as const }));
  }

  /** Metres of free space round a point, up to 3, for tests. */
  clearance(p: Vec3): number {
    const contact = { distance: 3, x: 0, y: 0, z: 0 };
    return this.solids.nearest(p, 3, contact) ? contact.distance : 3;
  }

  get flying(): FlightState | undefined {
    return this.ride?.state ?? this.hero.flight?.state;
  }
}

/** The beam of a lantern in misty air: bright near the lamp, soft at its edge. It lies along +z. */
function lampBeam(): THREE.Mesh {
  const long = WATCH.reach, material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  const along = positionLocal.z.div(long), edge = normalView.z.abs().pow(2.6), away = length(positionView);
  shines(material, vec3(1, 0.62, 0.24).mul(edge).mul(along.oneMinus().pow(1.6).mul(0.007).add(0.0006)).mul(mx_noise_float(vec3(positionLocal.x.mul(0.09), positionLocal.y.mul(0.09), positionLocal.z.mul(0.035).sub(AIR.time.mul(0.5)))).mul(0.45).add(0.8)).mul(smoothstep(12, 90, away).mul(0.93).add(0.07)).mul(smoothstep(0.0, 0.02, along)).mul(smoothstep(1, 0.8, along)));
  const shape = new THREE.ConeGeometry(Math.tan(WATCH.wide) * long, long, 40, 12, true).translate(0, -long / 2, 0).rotateX(-Math.PI / 2);
  const beam = new THREE.Mesh(shape, material);
  beam.visible = beam.frustumCulled = false;
  return beam;
}

/** Where the lynx come down the wall and go up again, in the ledge's own metres. */
/** Where they come from: along the rim, with the bright sky behind them. The first is straight ahead of the nest. */
const LAIRS = [{ x: 26.6, z: 10.8 }, { x: 21, z: 10.4 }, { x: 31.2, z: 10 }];
/** The two crags that they climb away on. */
const DENS = [{ x: 14.5, z: -1.5 }, { x: 37.5, z: -6.5 }];

