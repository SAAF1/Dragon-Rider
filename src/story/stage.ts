import * as THREE from 'three/webgpu';
import { audio, type Egg as Hum, type Lasting, type Mood as Tune } from '../audio';
import type { CopyKey } from '../core/copy';
import { Dragon } from '../dragon/dragon';
import type { Collider } from '../physics/collider';
import { idlePilot, type FlightState, type Pilot, type Vec3 } from '../physics/flightModel';
import { idleFeet, type FootWish } from '../play/controls';
import { FOOT_NEAR } from '../play/footCamera';
import { FlightSession, gatherSolids } from '../play/session';
import type { Atmosphere } from '../rendering/atmosphere';
import type { Picture } from '../rendering/picture';
import type { FlightEffects } from '../play/flightEffects';
import { SUN } from '../rendering/sun';
import { FIRES } from '../light/fires';
import type { Mood } from '../light/moods';
import { Weather, type Region } from '../light/weather';
import { AIR } from '../light/worldField';
import type { Jet, Thermal } from '../physics/wind';
import type { Mark, StoryHud } from '../ui/storyHud';
import { Egg, loadFish, loadGlider, riggingPack, Torch } from './figures';
import { Person } from './person';
import { Figure } from '../characters/figure';
import type { Rider } from '../characters/rider';
import { Shoal } from './shoal';
import { LAMPS } from '../world/lamps';
import { swellHeight } from '../rendering/sea';
import { EFFECTS, FIRELIGHT, SmokeColumns, Torchlight } from '../effects';
import { RisingAir, Shaft } from '../effects/air';
import { Hatchling } from './hatchling';
import { Hero } from './hero';
import { FIGHT, LynxFight } from './lynxFight';
import type { Skirmish } from '../combat/skirmish';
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
  effects: FlightEffects;
  rider: Rider | undefined;
  /** The weather of each part of the world, for scenes that do not ask for their own. */
  regions: Region[];
  /** Fetches the wild dragons, once. */
  wild(): Promise<Skirmish>;
}

/** A fire near the player that lights everything round it. strength is what arrives one metre away; size keeps it soft close by. */
export interface Glow { at: THREE.Vector3; to?: THREE.Vector3; colour: THREE.Color; strength: number; size: number }
export const TEAL = new THREE.Color(0.1, 0.85, 0.75), FLAME = new THREE.Color(1, 0.46, 0.13), GOLD = new THREE.Color(1, 0.7, 0.32);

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
  private readonly columns = new RisingAir();
  private readonly beam = new Shaft();

  static async load(parts: StageParts, calm: boolean): Promise<Stage> {
    const [folkA, folkB, halvard, kael, glider, egg, pack, fish, shoal, young] = await Promise.all([
      Figure.load('villager_a'), Figure.load('villager_b'), Figure.load('halvard'), Figure.load('kael'), loadGlider(), Egg.load(), LynxPack.load(), loadFish(), Shoal.load(), Dragon.load('vael_hatchling'),
    ]);
    if (!kael) throw new Error('No model of Kael');
    const solids = gatherSolids(parts.world);
    return new Stage(parts, solids, buildNest(LEDGE, NEST_AT, 0.85, 5), buildNest(GROTTO, { x: 0, z: 0 }, 0.8, 17), new Hero(parts.camera, solids, new Person(kael), glider, calm), egg, pack, fish, shoal, calm, [folkA, folkB, halvard].filter((f) => f !== undefined), young);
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
    private readonly parts: StageParts, readonly solids: Collider, readonly ledge: Set, readonly grotto: Set, readonly hero: Hero,
    readonly egg: Egg, private readonly lynxes: LynxPack, readonly fish: THREE.Object3D,
    readonly shoal: Shoal, private readonly calm: boolean, private readonly folk: readonly Figure[], young: Dragon,
  ) {
    this.chick = new Hatchling(parts.vael, young);
    this.gate.visible = false;
    this.root.add(
      ledge.object, grotto.object, hero.object, egg, lynxes.object, ...folk.map((f) => f.object), shoal, this.gate, this.torch, this.bundle, this.fish, this.columns.object, this.beam.object, young.object,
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
    this.torchlight.out();
    this.columns.hide();
    this.fight = undefined;
    this.glow = undefined;
    FIRES.near.glow.value.setRGB(0, 0, 0);
    this.lit.colour.setRGB(0, 0, 0);
    this.quiet();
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
    // At home in the glade Kael puts the wings down
    this.hero.glider.object.visible = outside;
    this.hero.glider.finest = 0;
    this.smoke(false);
    this.columns.hide();
    this.shone = undefined;
    this.beam.object.visible = this.torch.visible = this.bundle.visible = this.fish.visible = false;
    this.fight = undefined;
    this.dismount();
    // The gear of the grown dragon hangs on the same bones
    this.parts.rider?.wear({ saddle: false, fin: false, winch: false });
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
    this.glow = outside ? { at: LEDGE.at(24, 2.6, 0), colour: TEAL, strength: 14, size: 3.5 } : { at: GROTTO.at(7.4, 1.7, 1.8), colour: TEAL, strength: 15, size: 2 };
    this.snap = true;
  }

  /** Mount Vael in mid-air. */
  takeWing(at: THREE.Vector3, heading: number, jets: readonly Jet[] = []): void {
    const { camera, vael, effects, rider } = this.parts;
    rider?.wear({ saddle: true });
    this.chick.hide();
    this.hero.away = true;
    this.skimmed = 0;
    // The camera starts right behind them
    camera.position.copy(at).add(new THREE.Vector3(-Math.sin(heading) * 14, 4, -Math.cos(heading) * 14));
    camera.lookAt(at);
    this.ride = new FlightSession(camera, vael, rider, this.solids, effects, this.calm, { at, heading, jets });
    this.columns.show([], jets);
    this.hero.position.copy(at);
  }

  private dismount(): void {
    this.endRaid();
    this.parts.vael.finest = 0;
    if (!this.ride) return;
    this.ride = undefined;
    this.hero.away = false;
    this.parts.effects.clear();
    this.parts.vael.place(undefined, undefined, false);
    audio.flight(null);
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
    // Half a kilometre away and round the corner
    this.ledge.object.visible = false;
    this.parts.vael.finest = this.hero.glider.finest = 1;
  }

  /** Bring villagers on, each busy with one of their clips and turned to face a place. */
  gather(...places: readonly { who: string; at: THREE.Vector3; facing: THREE.Vector3; clip: string }[]): void {
    this.folk.forEach((figure) => {
      const place = places.find((p) => p.who === figure.object.name);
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
    // Nobody fights with wings on the back: they lie with the pack
    this.hero.glider.object.visible = false;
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

  /** Vael sneezes a whole storm, for so small a storm. */
  sneeze(): void {
    const { heading, size, at } = this.chick;
    EFFECTS.sneeze(this.chick.mouth(new THREE.Vector3()), way.set(Math.sin(heading), -0.12, Math.cos(heading)), 0.25 + size * 1.1, at.y);
    this.bristle(3, 1.3);
  }

  /** Somebody who is on stage starts something else. */
  has(who: string, clip: string): void {
    this.folk.find((f) => f.object.name === who)?.play(clip);
  }

  private cuts = 0;

  /** Runs once per step of the game. Kael and the camera move first, then everything around them. */
  update(dt: number, time: number, feet: FootWish, pilot: Pilot | undefined): void {
    this.time = time;
    this.feet = feet;
    const { hero, egg } = this;
    if (hero.armed) this.useTorch(dt);
    hero.camera.attend = this.fight && this.worry();
    if (this.ride) {
      const wishes = pilot ?? idlePilot();
      this.raid?.guide(wishes, dt);
      this.ride.update(wishes, time, dt);
      this.raid?.play(this.breathing, time, dt);
      const { x, y, z } = this.ride.state.position;
      hero.position.set(x, y, z);
      this.skimmed = this.height < 13 ? this.skimmed + dt : 0;
    } else hero.update(dt, time, feet, pilot);
    // After a cut the old view must not melt into the new one
    if (this.cuts !== hero.camera.cuts) this.parts.picture.restart();
    this.cuts = hero.camera.cuts;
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
    // Now and then a thread of it crawls over Vael's crest, more often when something excites them
    if (this.chick.shown && Math.random() < dt * (0.35 + 2.2 * Math.max(this.chick.wants.flutter, this.chick.wants.shake))) this.bristle(1, 0.8);
    if (this.torch.visible) this.torchlight.burn(this.torch.tip(v), dt, 1 + Math.min(this.flare * 1.6, 1.8));
    else this.torchlight.out();
    if (this.fishAt) this.fish.position.copy(this.fishAt);
    this.fish.visible = !!this.fishAt;
  }

  /** The wild dragons of free flight, once they are here. */
  private skirmish?: Skirmish;
  /** Those that a scene has called, until it ends. */
  raid?: Skirmish;

  /** Fetch the drakes before they are needed. */
  callDrakes(): void {
    void this.parts.wild().then((s) => { this.skirmish = s; }, console.error);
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
    const { skirmish, ride } = this;
    if (!skirmish) return false;
    if (!ride || this.raid) return !!this.raid;
    this.crowded();
    skirmish.enter(ride, this.solids);
    skirmish.raise(RAID_MIDDLE, 2, { prey: RAID_DECKS, tough: 2.2, finest: 1 });
    this.raid = skirmish;
    return true;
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
  private worry(): number | undefined {
    const at = LEDGE.local(this.hero.position, new THREE.Vector3());
    const pack = this.fight!.pack.filter((l) => l.mood !== 'wait' && l.mood !== 'gone' && l.mood !== 'flee');
    const rank = (m: string) => (m === 'lunge' ? 0 : m === 'crouch' ? 1 : m === 'recover' ? 2 : 3);
    const lynx = pack.sort((a, b) => rank(a.mood) - rank(b.mood) || Math.hypot(a.x - at.x, a.z - at.z) - Math.hypot(b.x - at.x, b.z - at.z))[0];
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
    for (const figure of this.folk) if (figure.object.visible) figure.update(dt, camera);
    this.lynxes.update(this.fight, LEDGE, camera, this.time, dt);
    // The fight's own fires hold the light
    if (this.raid) return void (this.snap = true);
    let { glow } = this;
    if (torch.visible) {
      // A small flame lights what is near it and not the air, so it is a lamp. The moss pales beside it
      const flicker = 1 + Math.sin(this.time * 17) * 0.07 + Math.sin(this.time * 29) * 0.05;
      LAMPS.shine(torch.tip(v).setY(v.y + 0.2), FIRELIGHT, 5.5 * flicker + this.flare * 11);
      glow &&= { ...glow, strength: glow.strength * 0.3 };
    }
    // Light given off by a ball so big that this much arrives a metre away
    const share = this.snap ? 1 : 1 - Math.exp(-dt * 6);
    this.snap = false;
    lit.size += ((glow?.size ?? 1) - lit.size) * share;
    lit.colour.lerp(glow ? shade.copy(glow.colour).multiplyScalar(glow.strength / (glow.size * glow.size)) : shade.setRGB(0, 0, 0), share);
    if (glow) {
      near.set(near.from.value.lerp(glow.at, share), near.to.value.lerp(glow.to ?? glow.at, share), lit.size);
    }
    near.glow.value.copy(lit.colour);
  }

  /** What the sharp shadows and the eye should stay with. */
  get focus(): THREE.Vector3 {
    return this.ride ? this.parts.vael.object.position : this.hero.position;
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

/** Where the lynx come down the wall and go up again, in the ledge's own metres. */
const LAIRS = [{ x: 14.5, z: -1.5 }, { x: 25, z: -8 }, { x: 37.5, z: -6.5 }];

