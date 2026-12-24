import * as THREE from 'three/webgpu';
import { audio, type Egg as Hum, type Lasting, type Mood as Tune } from '../audio';
import type { CopyKey } from '../core/copy';
import type { Dragon } from '../dragon/dragon';
import { steadyMotion } from '../dragon/flight';
import type { Collider } from '../physics/collider';
import { idlePilot, type FlightState, type Pilot, type Vec3 } from '../physics/flightModel';
import { idleFeet, type FootWish } from '../play/controls';
import { FOOT_NEAR } from '../play/footCamera';
import { FlightSession, gatherSolids } from '../play/session';
import type { Atmosphere } from '../rendering/atmosphere';
import type { Picture } from '../rendering/picture';
import type { FlightEffects } from '../play/flightEffects';
import { FIRES } from '../light/fires';
import type { Mood } from '../light/moods';
import { Weather, type Region } from '../light/weather';
import { AIR } from '../light/worldField';
import type { Jet, Thermal } from '../physics/wind';
import type { Bar, Mark, StoryHud } from '../ui/storyHud';
import { Egg, loadFish, loadGlider, riggingPack, Torch } from './figures';
import { Person } from './person';
import { Figure } from '../characters/figure';
import type { Rider } from '../characters/rider';
import { Shoal } from './shoal';
import { Troupe } from './troupe';
import { Gates } from './gates';
import { StormIce } from './stormIce';
import { Flames } from '../combat/flames';
import { Lightning } from '../combat/lightning';
import { Skirmish } from '../combat/skirmish';
import { Rain } from '../play/rain';
import { Rack } from './armoryScene';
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
import { swellHeight } from '../rendering/sea';
import { Hatchling } from './hatchling';
import { Hero } from './hero';
import { FIGHT, LynxFight } from './lynxFight';
import { Drakes } from './drakes';
import { off, Raid, type Flyer } from './raid';
import { LynxPack } from './lynxPack';
import { GROTTO, LEDGE, NEST_AT, PORCH, RAID_DECKS, RAID_MIDDLE, SHELTER, UPDRAFTS } from './places';
import { buildGrotto, buildLedge, buildPorch, gateRing, solidsIn, sowGrotto, sowLedge, Sparks, sunShaft, swingTrail, updraftColumns, type Set } from './sets';

export interface StageParts {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  atmosphere: Atmosphere;
  picture: Picture;
  vael: Dragon;
  world: THREE.Object3D;
  effects: FlightEffects;
  rider: Rider | undefined;
  /** The weather of each part of the world, for scenes that do not ask for their own. */
  regions: Region[];
  renderer: THREE.WebGPURenderer;
}

/** A fire near the player that lights everything round it. strength is what arrives one metre away; size keeps it soft close by. */
export interface Glow { at: THREE.Vector3; to?: THREE.Vector3; colour: THREE.Color; strength: number; size: number }
export const TEAL = new THREE.Color(0.1, 0.85, 0.75), FLAME = new THREE.Color(1, 0.46, 0.13), GOLD = new THREE.Color(1, 0.7, 0.32);

const ORANGE = new THREE.Color(3, 1.1, 0.25), BLUE = new THREE.Color(0.12, 0.6, 3.2);
const NO_LINES: readonly CopyKey[] = [];
/** Moments of a torch swing at which the flame hits, in seconds after the press. */
const STRIKES = [0.14, 0.24];

/** Metres that the hook flies from the glider to a fish. */
const REACH = 17;

const v = new THREE.Vector3(), way = new THREE.Vector3();
const shade = new THREE.Color();

/** The cast, the sets and everything that scenes can ask of them. Built once, the first time the story starts. */
export class Stage {
  readonly root = new THREE.Group();
  readonly sparks = new Sparks();
  readonly chick: Hatchling;
  /** What the player pressed in this step of the game. */
  feet: FootWish = idleFeet();
  time = 0;
  /** Wooden boards underfoot. */
  timber = false;
  hud!: StoryHud;
  fight?: LynxFight;
  raid?: Raid;
  /** Hits on the drakes so far, for scenes that teach one thing after another. */
  hits = 0;
  private weather!: Weather;
  /** Where the egg lies, and its hum. */
  private nest?: THREE.Vector3;
  private hum?: Hum;
  private burning?: Lasting;
  private purr?: Lasting;
  /** The one light near the player that is not the sun. It eases from one to the next. */
  glow?: Glow;
  private readonly lit = { colour: new THREE.Color(0, 0, 0), size: 1 };
  fishAt?: THREE.Vector3;
  private strikes: number[] = [];
  private beat = 0;
  private inUpdraft = false;
  private gliding = false;
  private inJet = false;
  /** Seconds that the glider has dragged through the water. */
  soaked = 0;
  private flare = 0;
  private drawnAt = 0;
  private readonly columns = updraftColumns();
  private readonly beam = sunShaft();
  private readonly trail: ReturnType<typeof swingTrail>;

  static async load(parts: StageParts, calm: boolean): Promise<Stage> {
    const [folkA, folkB, kael, ledge, grotto, porch, glider, egg, pack, fish, shoal, drakes] = await Promise.all([
      Figure.load('villager_a'), Figure.load('villager_b'), Figure.load('kael'), buildLedge(LEDGE), buildGrotto(GROTTO), buildPorch(PORCH), loadGlider(), Egg.load(), LynxPack.load(), loadFish(), Shoal.load(), Drakes.load(),
    ]);
    if (!kael) throw new Error('No model of Kael');
    const solids = gatherSolids(parts.world, [...solidsIn(ledge), ...solidsIn(grotto), ...solidsIn(porch)]);
    sowLedge(ledge, solids);
    sowGrotto(grotto, solids);
    return new Stage(parts, solids, ledge, grotto, new Hero(parts.camera, solids, new Person(kael), glider, calm), egg, pack, fish, porch, shoal, calm, [folkA, folkB].filter((f) => f !== undefined), drakes);
  }

  /** Films a scene when asked to, and then gives the camera back. */
  readonly director = new Director();
  /** The people and dragons of the Aether Ring, once prepare() has fetched them. */
  troupe!: Troupe;
  /** Kael off Vael's back in mid-air. A scene that allows it says so in takeWing. */
  leap?: Leap | undefined;
  grapple?: Grapple;
  rack!: Rack;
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
  pressed?: { fire: boolean; whistled: boolean; opened: boolean; spread: boolean };
  private fetching?: Promise<void> | undefined;
  /** Vael flies by itself along this instead of answering the player. */
  course?: Course | undefined;
  private readonly alone = idlePilot();

  /** Fetch what a scene needs before it begins. True once everything is there. */
  ready(scene: string): boolean {
    if (!/^a[34]_/.test(scene) || this.troupe) return true;
    this.fetching ??= this.prepare(scene).catch((error: unknown) => { this.fetching = undefined; console.error(error); });
    return false;
  }

  async prepare(scene: string): Promise<void> {
    if (!/^a[34]_/.test(scene) || this.troupe) return;
    const troupe = await Troupe.load(this.solids, this.hero.figure.object), { renderer, camera, scene: whole } = this.parts;
    if (this.parts.rider) this.leap = await Leap.load(camera, this.solids, this.parts.rider, this.root, this.calm);
    [this.gates, this.rack] = await Promise.all([Gates.build(), Rack.load()]);
    this.skirmish = await Skirmish.load(this.parts.vael, 0);
    this.ice = new StormIce();
    this.root.add(this.rack.object, this.skirmish.object, this.lightning.object, this.rain.object, this.tempest.object, this.ice.object);
    this.root.add((this.grapple = new Grapple(this.parts.vael, this.solids)).object);
    this.root.add(troupe.object, this.gates.object);
    await renderer.compileAsync(troupe.object, camera, whole);
    troupe.clear();
    this.troupe = troupe;
  }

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

  private constructor(
    readonly parts: StageParts, readonly solids: Collider, readonly ledge: Set, readonly grotto: Set, readonly hero: Hero,
    readonly egg: Egg, private readonly lynxes: LynxPack, readonly fish: THREE.Object3D,
    private readonly porch: Set, readonly shoal: Shoal, private readonly calm: boolean, private readonly folk: readonly Figure[], private readonly drakes: Drakes,
  ) {
    this.chick = new Hatchling(parts.vael);
    this.gate.visible = false;
    this.trail = swingTrail();
    this.trail.frustumCulled = false;
    this.root.add(
      ledge.object, grotto.object, hero.object, egg, lynxes.object, ...folk.map((f) => f.object), porch.object, shoal, this.gate, this.torch, this.bundle, this.fish, this.sparks, this.columns.object, this.trail, this.beam, drakes.object,
    );
    hero.on.landed = () => audio.play('step_rock', hero.position, { gain: 2 });
    hero.on.hooked = () => audio.play('hook_throw', hero.position);
    hero.on.caught = () => audio.play('hook_catch', hero.hold?.at);
    hero.on.step = () => audio.play(this.timber ? 'step_wood' : 'step_rock', hero.position);
    this.root.visible = false;
    parts.scene.add(this.root);
  }

  /** Take over the picture from the title screen, or give it back. */
  setActive(active: boolean): void {
    this.root.visible = active;
    const { camera, world } = this.parts;
    camera.near = active ? FOOT_NEAR : 1;
    camera.updateProjectionMatrix();
    if (active) return;
    world.visible = true;
    this.fight = this.raid = undefined;
    this.glow = undefined;
    FIRES.near.glow.value.setRGB(0, 0, 0);
    this.lit.colour.setRGB(0, 0, 0);
    this.quiet();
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

  /** Clear the stage for a scene: nothing on it but Kael. */
  clear(place: 'world' | 'grotto'): void {
    const outside = place === 'world';
    this.parts.world.visible = this.ledge.object.visible = outside;
    this.grotto.object.visible = !outside;
    this.beam.visible = this.columns.object.visible = this.torch.visible = this.bundle.visible = this.fish.visible = false;
    this.fight = this.raid = undefined;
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
    this.rack?.show(undefined);
    this.run = this.score = undefined;
    this.stageOf = '';
    this.director.drop();
    this.course = undefined;
    this.dismount();
    // The gear of the grown dragon hangs on the same bones
    this.parts.rider?.wear({ saddle: false, fin: false, winch: false });
    this.porch.object.visible = outside;
    this.shoal.visible = this.gate.visible = false;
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
    // Lumen-Moss lights the nest's ledge a little, and the grotto on its own
    this.glow = outside ? { at: LEDGE.at(24, 2.6, 0), colour: TEAL, strength: 14, size: 3.5 } : { at: GROTTO.at(3.6, 2.8, 4.6), colour: TEAL, strength: 15, size: 2 };
    this.snap = true;
  }

  /** Mount Vael in mid-air. */
  takeWing(at: THREE.Vector3, heading: number, jets: readonly Jet[] = [], { vault = false, thermals = [] as readonly Thermal[] } = {}): void {
    const { camera, vael, effects, rider } = this.parts;
    const { gear } = this.winnings;
    if (rider) {
      rider.wear({ saddle: true, fin: gear.includes('fin'), winch: gear.includes('winch') });
      rider.seated = true;
    }
    vael.build = gear.length ? 'tier_2_soarer' : 'tier_1_scout';
    this.chick.hide();
    this.hero.away = true;
    this.skimmed = 0;
    // The camera starts right behind them
    camera.position.copy(at).add(new THREE.Vector3(-Math.sin(heading) * 14, 4, -Math.cos(heading) * 14));
    camera.lookAt(at);
    this.ride = new FlightSession(camera, vael, rider, this.solids, effects, this.calm, { at, heading, jets, thermals, tuning: tuned(gear) });
    if (gear.includes('winch')) this.ride.grapple = this.grapple;
    if (vault) this.ride.leap = this.leap;
    this.columns.show(thermals, jets);
    this.hero.position.copy(at);
  }

  /** Kael sits on Vael, who stands. */
  mounted = false;
  private readonly resting = steadyMotion();

  /** From the air onto the ground in one movement, with Kael still in the saddle. */
  alight(at: THREE.Vector3, heading: number, age = this.winnings.gear.length ? 2 : 1): void {
    this.parts.vael.ease(0.7);
    this.ride = undefined;
    this.parts.effects.clear();
    audio.flight(null);
    this.hero.put(at, heading);
    this.hero.away = this.mounted = true;
    this.chick.put(at, heading, age);
  }

  private dismount(): void {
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

  /** Vael on the ground wears what has been bought, with Kael on foot. */
  dress(): void {
    const { rider } = this.parts, { gear } = this.winnings;
    if (!rider) return;
    rider.wear({ saddle: gear.includes('saddle'), fin: gear.includes('fin'), winch: gear.includes('winch') });
    rider.seated = false;
  }

  /** Light up an arch to fly through, or none. */
  showGate(arch?: { at: THREE.Vector3; heading: number; radius: number }): void {
    this.gate.visible = !!arch;
    if (!arch) return;
    this.gate.position.copy(arch.at);
    this.gate.rotation.set(0, arch.heading, 0);
    this.gate.scale.set(arch.radius, arch.radius, 1);
  }

  /** Where rising air is, both to feel and to see. */
  blowUp(thermals: readonly Thermal[]): void {
    this.hero.thermals = thermals;
    this.columns.show(thermals);
  }

  /** A leaping fish that the hook could reach from the glider. */
  get prey(): THREE.Vector3 | undefined {
    return this.hero.mode === 'glide' && this.caught === 0 && this.reeling > 1 ? this.shoal.near(this.hero.position, REACH)?.at : undefined;
  }

  /** Metres above the waves. */
  get height(): number {
    const { x, y, z } = this.hero.position;
    return y - swellHeight(x, z, this.time);
  }

  private fishing(dt: number): void {
    const { prey, hero } = this;
    this.reeling += dt;
    if (this.feet.tool && prey) {
      this.from.copy(prey);
      this.reeling = 0;
      this.shoal.take();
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
    this.parts.vael.finest = 1;
  }

  /** Bring villagers on, each busy with one of their clips and turned to face a place. */
  gather(...places: readonly { at: THREE.Vector3; facing: THREE.Vector3; clip: string }[]): void {
    this.folk.forEach((figure, i) => {
      const place = places[i];
      figure.object.visible = !!place;
      if (!place) return;
      figure.object.position.copy(this.ground(place.at));
      figure.object.rotation.y = Math.atan2(place.facing.x - place.at.x, place.facing.z - place.at.z);
      figure.play(place.clip, { fade: 0 });
    });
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

  /** One ray of sun through the cave's opening onto a place on the floor. */
  shaft(on: THREE.Vector3): void {
    const top = GROTTO.at(-2.2, 5.6, -5);
    this.beam.visible = true;
    this.beam.position.copy(top);
    this.beam.lookAt(on);
    this.beam.scale.set(1, 1, top.distanceTo(on));
    this.glow = { at: on.clone().setY(on.y - 0.6), to: top, colour: GOLD, strength: 0.85, size: 1.7 };
  }

  /** Kael's open hand. */
  palm(): THREE.Vector3 {
    return this.hero.figure.socket('hand_R').getWorldPosition(new THREE.Vector3());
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
    return at.clone().setY(share < 1 ? from.y - 4 * share - 0.05 : at.y);
  }

  say(lines: readonly CopyKey[] = NO_LINES): void {
    this.hud.say(lines);
  }

  near(p: Vec3, reach: number): boolean {
    const { x, y, z } = this.hero.position;
    return Math.hypot(p.x - x, p.y - y, p.z - z) < reach;
  }

  /** Kael reaches for something close by. */
  used(p: Vec3, reach: number): boolean {
    return this.hero.mode === 'walk' && this.feet.use && this.near(p, reach);
  }

  startFight(): void {
    this.strikes = [];
    this.fight = new LynxFight(NEST_AT, LAIRS, {
      crouched: (l) => audio.play('lynx_growl', LEDGE.at(l.x, 0.6, l.z)),
      jostled: () => {
        this.egg.shake(1);
        audio.play('egg_crack', this.egg.position);
        this.static(26);
      },
      knocked: (lynx) => {
        this.hero.knock(LEDGE.at(lynx.x, 0, lynx.z));
        audio.play('lynx_snarl', this.hero.position);
      },
      hit: (l) => audio.play('lynx_yelp', LEDGE.at(l.x, 0.6, l.z)),
      fled: (l) => audio.play('lynx_yelp', LEDGE.at(l.x, 0.6, l.z)),
    });
  }

  /** Blue static from the egg. */
  static(n: number): void {
    v.copy(this.egg.position);
    v.y += 0.55;
    this.sparks.throw(n, v, way.set(0, 1.4, 0), 2.2, BLUE, 0.5, 0.022);
  }

  spark(at: THREE.Vector3, n: number, spread: number): void {
    this.sparks.throw(n, at, way.set(0, 0.6, 0), spread, BLUE, 0.6, 0.026);
  }

  /** Runs once per step of the game. Kael and the camera move first, then everything around them. */
  update(dt: number, time: number, feet: FootWish, pilot: Pilot | undefined): void {
    this.time = time;
    this.feet = feet;
    const { hero, egg } = this;
    if (hero.armed) this.useTorch(dt);
    hero.camera.attend = this.fight && this.worry();
    if (this.ride) {
      if (this.course) {
        const { position: p } = this.ride.state, { to, pace } = this.course;
        steer(this.ride.state, { x: to.x - p.x, y: to.y - p.y, z: to.z - p.z }, pace, this.alone);
      }
      const wishes = this.course ? this.alone : pilot ?? idlePilot(), { skirmish } = this;
      if (skirmish?.fight) skirmish.guide(wishes, dt);
      this.ride.update(wishes, time, dt);
      if (skirmish?.fight) skirmish.play(!!this.pressed?.fire && !this.director.showing, time, dt);
      const { x, y, z } = this.ride.kael.position;
      hero.position.set(x, y, z);
      this.skimmed = this.height < 13 ? this.skimmed + dt : 0;
      if (this.raid) this.battle(dt, this.raid, this.ride);
    } else hero.update(dt, time, feet, pilot);
    if (this.shoal.visible) this.fishing(dt);
    this.shoal.update(time);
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
    this.chick.update(dt, time);
    if (this.mounted) {
      const { vael, rider } = this.parts, { x, y, z } = vael.object.position;
      vael.object.updateMatrixWorld(true);
      rider?.fly({ x, y, z, heading: this.chick.heading, pitch: 0, bank: 0 }, Object.assign(this.resting, { speed: 0, time }), dt);
    }
    this.sparks.update(dt);
    if (this.fishAt) this.fish.position.copy(this.fishAt);
    this.fish.visible = !!this.fishAt;
    const { camera, picture } = this.parts;
    this.troupe?.update(dt, time, this.hud?.line);
    if (this.troupe && hero.mode === 'walk' && !hero.away && hero.figure.object.visible) {
      hero.figure.object.updateMatrixWorld(true);
      this.troupe.kael.update(hero.heading, dt, time);
    }
    if (this.director.update(camera, dt, this.calm)) picture.restart();
  }

  /** Two Crimson Sky-Drakes come down on the village. */
  startRaid(): void {
    const say = (name: 'roar' | 'anger' | 'worry', p: Vec3, speed: number) => audio.play(`vael_grown_${name}`, v.set(p.x, p.y, p.z), { speed, gain: 4 });
    const burst = (p: Vec3, n: number) => this.drakes.burst(v.set(p.x, p.y, p.z), n);
    this.hits = 0;
    // Half a kilometre away and round the corner
    this.ledge.object.visible = false;
    // Three dragons and a village: nobody counts scales in a dogfight
    this.crowded();
    this.raid = new Raid(RAID_MIDDLE, RAID_DECKS, {
      diving: (r) => say('roar', r, 0.72),
      warned: (r) => { say('anger', r, 0.8); this.hud.tell('combat.incoming'); },
      spat: (r) => audio.play('torch_whoosh', v.set(r.x, r.y, r.z), { speed: 0.45, gain: 16 }),
      hit: (r, how) => {
        this.hits++;
        burst(r, how === 'bolt' ? 30 : 110);
        this.blaze = Math.max(this.blaze, 0.5);
        if (r.mood !== 'reel' && how === 'bolt') return void audio.play('torch_whoosh', v.set(r.x, r.y, r.z), { speed: 1.5, gain: 8 });
        say('worry', r, 0.75);
        if (r.resolve > 0) this.hud.tell('combat.staggered');
      },
      fled: (r) => say('worry', r, 0.62),
      burnt: (deck) => burst(RAID_DECKS[deck]!, 90),
      struck: (b) => {
        burst(b, 120);
        this.blaze = 1;
        this.ride?.strike(b.vx * 0.16, 1, b.vz * 0.16, 0.6);
        audio.play('torch_whoosh', v.set(b.x, b.y, b.z), { speed: 0.7, gain: 12 });
        audio.vael('worry', this.hero.position);
      },
      parried: () => { burst(this.hero.position, 100); this.blaze = 1; audio.play('wing_flare', this.hero.position, { gain: 8 }); audio.vael('anger', this.hero.position); },
    }, (a, b) => this.solids.sweep(a, b, 1.5));
  }

  /** Light from fire that has just burst, fading. */
  private blaze = 0;
  private readonly flyer: Flyer = { x: 0, y: 0, z: 0, heading: 0, pitch: 0, speed: 0, rolling: false };

  private battle(dt: number, raid: Raid, ride: FlightSession): void {
    const { flyer } = this, s = ride.state;
    Object.assign(flyer, { ...s.position, heading: s.heading, pitch: Math.asin(THREE.MathUtils.clamp(s.air.y / Math.max(s.airspeed, 1), -1, 1)), speed: s.airspeed, rolling: s.spinSide !== 0 });
    if (this.spitting && raid.shoot(flyer, this.parts.vael.socket('socket_breath_origin')?.getWorldPosition(way) ?? flyer)) {
      ride.act('breath');
      this.blaze = Math.max(this.blaze, 0.35);
      audio.play('torch_whoosh', this.hero.position, { speed: 1.15, gain: 6 });
    }
    raid.update(dt, flyer);
    this.blaze *= Math.exp(-3.5 * dt);
    // The one fire that lights things: whatever just burst by Vael, or else the nearest burning deck
    const deck = [...raid.burning].map((i) => RAID_DECKS[i]!).sort((a, b) => a.distanceTo(this.hero.position) - b.distanceTo(this.hero.position))[0];
    this.glow = this.blaze > 0.08 ? { at: this.hero.position.clone(), colour: FLAME, strength: 90 * this.blaze, size: 7 }
      : deck && { at: deck.clone().setY(deck.y + 2.5), colour: FLAME, strength: 150 + Math.sin(this.time * 9) * 20, size: 4 };
  }

  /** The player holds the key that makes Vael spit. */
  spitting = false;

  /** Wildfire on its way to Vael, close enough to answer. */
  get inbound(): boolean {
    return !!this.raid?.bolts.some((b) => b.at < 0 && this.near(b, 75) && off({ x: b.x, y: b.y, z: b.z, heading: Math.atan2(b.vx, b.vz), pitch: Math.atan2(b.vy, Math.hypot(b.vx, b.vz)) }, this.hero.position) < 1);
  }

  /** The drake in Vael's line of fire. */
  get target(): number {
    return this.raid ? this.raid.aim(this.flyer) : -1;
  }

  /** Where the camera should look in the fight: at a lynx about to jump, or else over Kael at the egg's nearest hunter. */
  private worry(): number | undefined {
    const at = LEDGE.local(this.hero.position, new THREE.Vector3());
    const pack = this.fight!.pack.filter((l) => l.mood !== 'wait' && l.mood !== 'gone' && l.mood !== 'flee');
    const rank = (m: string) => (m === 'lunge' ? 0 : m === 'crouch' ? 1 : m === 'recover' ? 2 : 3);
    const lynx = pack.sort((a, b) => rank(a.mood) - rank(b.mood) || Math.hypot(a.x - at.x, a.z - at.z) - Math.hypot(b.x - at.x, b.z - at.z))[0];
    return lynx && Math.atan2(lynx.x - at.x, lynx.z - at.z) + LEDGE.turn;
  }

  private useTorch(dt: number): void {
    const { hero, fight, feet, torch } = this;
    torch.update(dt, this.time);
    this.flare = Math.max(0, this.flare - dt * 2.6);
    const at = LEDGE.local(hero.position, new THREE.Vector3());
    const facing = () => hero.heading - LEDGE.turn;
    if (fight && hero.mode === 'walk' && !hero.still && hero.stunned <= 0) {
      if (feet.tool && fight.swing()) {
        hero.face(fight.aimFrom(at, facing()) + LEDGE.turn);
        hero.swing();
        this.strikes = [...STRIKES];
        torch.flare.value = 1;
        audio.play('torch_whoosh', hero.position);
      } else if (feet.burst && fight.charge >= 1) {
        hero.face(fight.aimFrom(at, facing(), FIGHT.burst.reach) + LEDGE.turn);
        hero.swing();
        fight.burst(at, facing());
        torch.flare.value = 2.2;
        this.flare = 1;
        audio.play('torch_whoosh', hero.position, { speed: 0.6, gain: 5 });
        for (const turn of [-0.6, -0.3, 0, 0.3, 0.6]) {
          const a = hero.heading + turn;
          v.copy(hero.position).add(way.set(Math.sin(a) * 0.7, 1.2, Math.cos(a) * 0.7));
          this.sparks.throw(24, v, way.set(Math.sin(a) * 9, 1.6, Math.cos(a) * 9), 2.4, ORANGE, 0.75, 0.05);
        }
      }
    }
    if (hero.swinging > 0.5) this.strikes = [];
    while (fight && this.strikes.length && hero.swinging >= this.strikes[0]!) {
      this.strikes.shift();
      if (!fight.strike(at, facing())) continue;
      this.flare = Math.max(this.flare, 0.6);
      v.copy(hero.position).add(way.set(Math.sin(hero.heading) * 1.7, 0.9, Math.cos(hero.heading) * 1.7));
      this.sparks.throw(34, v, way.set(0, 1.5, 0), 3, ORANGE, 0.5, 0.035);
    }
    const swept = THREE.MathUtils.clamp((hero.swinging - 0.08) / 0.26, 0, 1);
    this.trail.visible = swept > 0 && hero.swinging < 0.42;
    this.trail.userData.strength.value = 0.8 * (1 - THREE.MathUtils.smoothstep(hero.swinging, 0.2, 0.42));
    this.trail.position.copy(hero.position).setY(hero.position.y + 1.05);
    // The ring's first edge lies along +x; the sweep goes from Kael's left to the right
    this.trail.rotation.y = hero.heading - Math.PI / 2 + 0.75 - 1.5 * swept;
  }

  /** The parts of the picture that only need doing once per frame. */
  draw(): void {
    const { hero, torch, lit } = this, { near } = FIRES, { atmosphere, camera } = this.parts;
    const dt = THREE.MathUtils.clamp(this.time - this.drawnAt, 0, 0.25);
    this.drawnAt = this.time;
    atmosphere.follow(this.weather.now, this.weather.heading);
    this.columns.update(this.time);
    this.grotto.update(this.time);
    this.porch.update(this.time);
    for (const figure of this.folk) if (figure.object.visible) figure.update(dt, camera);
    this.drakes.update(this.raid, RAID_DECKS, camera, this.time, dt);
    hero.figure.choose(camera);
    this.troupe?.draw(camera, this.time);
    this.gates?.draw(dt);
    if (this.skirmish?.fight) this.skirmish.update(camera, this.time);
    this.lightning.draw(camera, dt);
    this.rain.draw(camera, dt);
    this.ice?.draw(dt);
    this.lynxes.update(this.fight, LEDGE, camera, this.time, dt);
    let glow = this.glow;
    if (torch.visible) {
      torch.updateWorldMatrix(true, false);
      const flicker = 1 + Math.sin(this.time * 17) * 0.07 + Math.sin(this.time * 29) * 0.05;
      glow = { at: v.set(0, 0.8, 0).applyMatrix4(torch.matrixWorld), colour: FLAME, strength: 3.4 * flicker + this.flare * 9, size: 1.1 };
    }
    // Light given off by a ball so big that this much arrives a metre away
    const share = this.snap ? 1 : 1 - Math.exp(-dt * 6);
    this.snap = false;
    lit.size += ((glow?.size ?? 1) - lit.size) * share;
    lit.colour.lerp(glow ? shade.copy(glow.colour).multiplyScalar(glow.strength / (glow.size * glow.size)) : shade.setRGB(0, 0, 0), share);
    if (glow && !this.tempest.burning && !this.skirmish?.burning) {
      near.set(near.from.value.lerp(glow.at, share), near.to.value.lerp(glow.to ?? glow.at, share), lit.size);
    }
    // Dragon fire keeps the light to itself while it burns
    if (!this.tempest.burning && !this.skirmish?.burning) near.glow.value.copy(lit.colour);
    if (!hero.armed) this.trail.visible = false;
  }

  /** What the sharp shadows and the eye should stay with. */
  get focus(): THREE.Vector3 {
    return this.ride && !this.leap?.away ? this.parts.vael.object.position : this.hero.position;
  }

  get facing(): number {
    return this.flying?.heading ?? this.hero.heading;
  }

  /** Warnings over lynx that are about to jump. */
  dangers(): Mark[] {
    const { raid } = this;
    if (raid) {
      const up = raid.raiders.filter((r) => r.mood !== 'flee' && r.mood !== 'gone');
      return up.map((r) => ({ at: new THREE.Vector3(r.x, r.y + 5, r.z), kind: r.mood === 'dive' || r.mood === 'burn' || r.mood === 'warn' ? 'danger' as const : 'goal' as const }));
    }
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

/** Where the lynx come down the wall and go up again, in the ledge's own metres. */
const LAIRS = [{ x: 14.5, z: -1.5 }, { x: 25, z: -8 }, { x: 37.5, z: -6.5 }];

