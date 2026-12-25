import * as THREE from 'three/webgpu';
import { audio, type Lasting, type LoopName } from '../audio';
import { FightSounds } from './fightSounds';
import { Dragon } from '../dragon/dragon';
import type { Collider } from '../physics/collider';
import { idlePilot, takeBlow, wrap, type Pilot, type Tuning, type Vec3 } from '../physics/flightModel';
import { stillAir, windAt } from '../physics/wind';
import { Flyer } from '../play/flyer';
import type { FlightSession } from '../play/session';
import { swellHeight } from '../rendering/sea';
import { hasAsset } from '../world/assets';
import type { WorldPart } from '../world';
import { LAMPS } from '../world/lamps';
import { rng } from '../world/noise';
import { summon } from '../light/fires';
import { Arcs } from './arcs';
import type { StormSky } from './storm';
import { TempestBeam } from './tempest';
import { Fight, fighter, RULES, type Fighter } from './fight';
import { Blaze, EFFECTS, FIRELIGHT } from '../effects';
import { Flames } from './flames';
import { Mind, WILD, type Brain } from './mind';
import type { Rider } from '../characters/rider';

/** Grown wild drakes are half as big again as Vael. */
export const DRAKE = 1.55;
const SCORCHED = new THREE.Color(1.6, 0.55, 0.12);
/** Beyond this nobody can make out a dragon. */
const SEEN = 1600;
const push = new THREE.Vector3(), facing = new THREE.Quaternion(), turned = new THREE.Quaternion(), angles = new THREE.Euler(), mouth = new THREE.Vector3(), spot = new THREE.Vector3(), cloud = new THREE.Vector3();
const FAIR: StormSky = { cloud: 0, fierce: 0 };
const FINGERS = ['_L', '_R'].flatMap((side) => [1, 2, 3, 4, 5].map((i) => `wing_finger_${i}${side}`));

/** Where the boards round a place burn. */
const pyre = (at: Vec3): Vec3[] => Array.from({ length: 9 }, (_, i) => ({ x: at.x + Math.sin(i * 2.4) * 0.95 * Math.sqrt(i), y: at.y + 0.05, z: at.z + Math.cos(i * 2.4) * 0.95 * Math.sqrt(i) }));

interface Rival { dragon: Dragon; flyer: Flyer; who: Fighter; home: Vec3; aim: string; /** Places it sets on fire, one after another. */ prey: readonly Vec3[]; first: number; razed: number; rider?: Rider | undefined }
/**
 * course: places to lead the player past before it turns to fight. at: where they come from, instead of from round their home. tough: how many times
 * as much they can take, and bite: how many times as much their fire hurts. prey: places that those who wait for their turn dive on and set on fire. finest: the finest level of detail to draw them at.
 */
export interface Raising { course?: readonly Vec3[]; bulk?: number; tough?: number; bite?: number; at?: { at: Vec3; heading: number }; prey?: readonly Vec3[]; finest?: number }
/** Lines for the player, most urgent first. */
export interface FightNotice { downed: boolean; incoming: boolean; staggered: boolean; cleared: boolean; primed: boolean }

/**
 * Vael against wild dragons, for free flight and for the story alike: puts the rules of fight.ts into the world.
 *
 *   const skirmish = await Skirmish.load(scene, vael, 3);
 *   skirmish.enter(session, rocks);           // when a flight begins
 *   skirmish.raise({ x, y, z }, 3);           // rivals that circle a place until Vael comes near
 *   skirmish.guide(wishes, dt);               // before session.update()
 *   skirmish.play(fire, time, dt);            // after it
 *   skirmish.leave();
 */
export class Skirmish implements WorldPart {
  readonly object = new THREE.Group();
  readonly notice: FightNotice = { downed: false, incoming: false, staggered: false, cleared: false, primed: false };
  fight?: Fight | undefined;
  readonly flames = new Flames();
  private readonly arcs = new Arcs();
  private readonly beam = new TempestBeam(this.arcs);
  /** What the sky holds at a place. Without it there is no storm to drink. */
  private sky?: ((at: Vec3) => StormSky) | undefined;
  /** The player holds Vael's wings open to the storm. */
  siphon = false;
  /** How brightly Vael's veins shine when the storm in them is spent. */
  ember = 0;
  private crawling = 0;
  private readonly fingers: THREE.Object3D[];
  private gleam = 0;
  private readonly rivals: Rival[] = [];
  /** Everyone who fights against Vael, in the air. */
  get flyers(): Flyer[] { return this.rivals.map((r) => r.flyer); }
  private session?: FlightSession;
  private rocks?: Collider;
  private readonly air = stillAir();
  private readonly random = rng(77);
  private readonly shown = { cleared: 0, staggered: 0, primed: 0 };
  private now = 0;
  /** Places that burn. */
  readonly burning = new Map<Vec3, Blaze>();
  /** Dives on a prey that were carried out. */
  razings = 0;

  static async load(vael: Dragon, count: number): Promise<Skirmish> {
    return new Skirmish(vael, count ? await Dragon.flock(hasAsset('crimson_drake') ? 'crimson_drake' : 'vael', count) : []);
  }

  private constructor(private readonly vael: Dragon, private readonly dragons: Dragon[]) {
    this.object.add(this.flames.object, this.arcs.object, this.beam.object, ...dragons.map((d) => d.object));
    this.object.visible = false;
    for (const d of dragons) d.bulk = DRAKE;
    this.fingers = FINGERS.map((name) => vael.socket(name)).filter((bone) => bone !== undefined);
  }

  enter(session: FlightSession, rocks: Collider, sky?: (at: Vec3) => StormSky): Fight {
    this.leave();
    this.sky = sky;
    this.session = session;
    this.rocks = rocks;
    this.fight = new Fight(fighter(session.state), {
      open: (from, to) => rocks.sweep(from, to, 1.2),
      sea: (x, z) => swellHeight(x, z, this.now),
    });
    this.object.visible = true;
    return this.fight;
  }

  leave(): void {
    for (const { dragon } of this.rivals) dragon.hide();
    this.rivals.length = 0;
    this.fight = undefined;
    for (const song of this.songs.values()) song.stop(0.2);
    this.songs.clear();
    this.siphon = false;
    this.gleam = 0;
    this.vael.veins = 0;
    this.arcs.clear();
    this.beam.clear();
    this.sounds.end();
    for (const blaze of this.burning.values()) blaze.out();
    this.burning.clear();
    this.razings = 0;
    this.flames.clear();
    this.object.visible = false;
    Object.assign(this.notice, { downed: false, incoming: false, staggered: false, cleared: false, primed: false });
  }

  /** Fire of this fight lights things up right now. */
  get aflame(): boolean {
    return !!this.fight && this.flames.burning;
  }

  /** Rivals that have not been driven off yet. */
  get left(): number {
    return this.fight?.rivals.filter((r) => r.vigour > 0).length ?? 0;
  }

  /** Whether any rival has Vael in its eye. */
  get hunted(): boolean {
    return !!this.fight?.rivals.some((r) => r.vigour > 0 && r.mind!.plan !== 'roam');
  }

  /** Wild dragons that circle a place, as far as there are dragons to spare. */
  raise(home: Vec3, count: number, { course, bulk = 1, tough = 1, bite = 1, at: start, prey = [], finest = 0 }: Raising = {}): void {
    const { fight, rocks } = this;
    if (!fight || !rocks) return;
    const spare = this.dragons.filter((d) => !this.rivals.some((r) => r.dragon === d)).slice(0, count);
    spare.forEach((dragon, i) => {
      const angle = (i / spare.length) * Math.PI * 2 + 0.7, at = start ? { x: start.at.x + 40 * i, y: start.at.y + 14 * i, z: start.at.z } : { x: home.x + Math.sin(angle) * 210, y: home.y + 18 * i, z: home.z + Math.cos(angle) * 210 };
      const flyer = new Flyer(rocks, at, start ? start.heading : angle + Math.PI / 2, 30, WILD), who = Object.assign(fighter(flyer.state, new Mind(this.random)), { bulk, tough, bite });
      dragon.bulk = DRAKE * bulk;
      dragon.finest = finest;
      if (course) who.mind!.lead?.(course);
      this.rivals.push({ dragon, flyer, who, home, aim: 'roam', prey, first: i, razed: 0 });
      fight.add(who);
    });
  }

  /** Someone in particular joins, on a dragon that belongs to somebody else. */
  enlist(dragon: Dragon, rider: Rider | undefined, at: Vec3, heading: number, speed: number, brain: Brain, tuning: Tuning = WILD): Fighter | undefined {
    const { fight, rocks } = this;
    if (!fight || !rocks) return undefined;
    const flyer = new Flyer(rocks, at, heading, speed, tuning), who = fighter(flyer.state, brain);
    this.rivals.push({ dragon, flyer, who, home: { ...at }, aim: 'roam', prey: [], first: 0, razed: 0, rider });
    fight.add(who);
    return who;
  }

  /** While Vael is beaten the player has little say: first a tumble, then the wind comes up under the wings. */
  guide(wishes: Pilot, dt: number): void {
    const { fight, session } = this;
    if (!fight || !session || fight.down <= 0) return;
    const { state: s } = session, falling = fight.down > 1.3;
    Object.assign(wishes, idlePilot(), falling ? { roll: Math.sin(fight.down * 5) * 0.8, tuck: 0.35 } : { pitch: 0.5, beat: 1 });
    if (!falling) s.air.y += 15 * dt;
  }

  /** A sound that lasts as long as something goes on. */
  private sing(what: string, on: boolean, name: LoopName, at: Vec3): void {
    const now = this.songs.get(what);
    if (on && !now) this.songs.set(what, audio.loop(name, at));
    else if (on) now!.move(at);
    else if (now) {
      now.stop(0.25);
      this.songs.delete(what);
    }
  }
  private readonly songs = new Map<string, Lasting>();

  /** Levels of detail, for the picture. */
  update(camera: THREE.Camera, time: number): void {
    cloud.setFromMatrixPosition(camera.matrixWorld);
    this.arcs.update(cloud, time);
    for (const { dragon, rider } of this.rivals) { dragon.update(camera, time); rider?.update(camera); }
    for (const blaze of this.burning.values()) blaze.shine();
    this.glow();
  }

  play(fire: boolean, time: number, dt: number): void {
    const { fight, session, flames, air } = this;
    this.now = time;
    if (!fight || !session) return;
    const passed = Math.min(dt, 0.1), { state: s } = session, me = fight.vael;
    this.now = time;
    this.hot = [];
    flames.begin(time);
    this.vael.socket('socket_breath_origin')?.getWorldPosition(mouth);
    Object.assign(me.mouth, { x: mouth.x, y: mouth.y, z: mouth.z });
    const quarry = { position: s.position, velocity: { x: s.air.x + s.wind.x, y: s.air.y + s.wind.y, z: s.air.z + s.wind.z } };
    for (let i = this.rivals.length - 1; i >= 0; i--) {
      const r = this.rivals[i]!, { who, flyer, dragon, home } = r, mind = who.mind!, prey = r.prey[(r.first + r.razed) % Math.max(r.prey.length, 1)];
      if (!fight.rivals.includes(who)) {
        dragon.hide();
        this.rivals.splice(i, 1);
        continue;
      }
      const pilot = mind.think(flyer.state, { quarry, turn: fight.mayAttack(who), open: (a, b) => this.rocks!.sweep(a, b, 5), home, prey }, passed);
      if (mind.rail) { flyer.follow(mind.rail); mind.rail = undefined; }
      if (mind.razed !== undefined && mind.razed > r.razed) {
        r.razed = mind.razed;
        if (!this.burning.has(prey!)) this.burning.set(prey!, new Blaze(pyre(prey!), 3.4));
        this.razings++;
        flames.burst(prey!, { x: 0, y: 4, z: 0 }, 1.6);
      }
      flyer.begin(passed);
      if (!flyer.glide(passed)) while (flyer.step(pilot, (at) => windAt(at, air).wind, (x, z) => swellHeight(x, z, time))) { /* the whole frame */ }
      flyer.settle(pilot, time, passed);
      if (mind.plan !== r.aim && (mind.plan === 'warn' || mind.plan === 'raze')) dragon.act('roar');
      if (mind.plan === 'raze' && r.aim !== 'raze') audio.play('vael_grown_roar', flyer.state.position, { speed: 0.66, gain: 1.6 });
      if (mind.plan === 'breathe' || mind.scorching) dragon.act('blow');
      r.aim = mind.plan;
      // Whoever is about to breathe turns its head to Vael, however its body flies
      const glares = mind.plan === 'warn' || mind.plan === 'breathe' || mind.scorching;
      if (glares) mouth.copy(who.aim as THREE.Vector3).applyQuaternion(turned.copy(dragon.object.quaternion).invert());
      flyer.motion.gaze = glares ? { side: Math.atan2(-mouth.x, mouth.z) * THREE.MathUtils.RAD2DEG, up: Math.asin(THREE.MathUtils.clamp(mouth.y, -1, 1)) * THREE.MathUtils.RAD2DEG } : undefined;
      dragon.fly(flyer.drawn, flyer.motion, passed, flyer.spin);
      r.rider?.fly(flyer.drawn, flyer.motion, passed, flyer.spin);
      dragon.object.visible = Math.hypot(flyer.drawn.x - s.position.x, flyer.drawn.y - s.position.y, flyer.drawn.z - s.position.z) < SEEN;
      dragon.object.updateMatrixWorld(true);
      dragon.socket('socket_breath_origin')?.getWorldPosition(mouth);
      Object.assign(who.mouth, { x: mouth.x, y: mouth.y, z: mouth.z });
    }
    const { storm } = fight;
    storm.update(this.siphon && fight.down <= 0, 1 - s.tuck, this.sky?.(s.position) ?? FAIR, passed);
    const poured = me.tempest;
    fight.update(fire, passed);
    if (me.tempest && !poured) audio.play('tempest_start', me.mouth);
    this.show(passed);
    this.sing('beam', me.tempest, 'tempest_beam', me.mouth);
    this.sing('drink', storm.open > 0.4 && storm.here > 0.06, 'storm_drink', s.position);
    this.charge(passed);
    // The eye goes to the chosen target, or else to whoever is about to breathe
    const threat = fight.rivals.find((r) => r.mind!.plan === 'warn' || r.mind!.plan === 'breathe');
    session.watch((fight.locked && fight.target ? fight.target : threat)?.state.position);
    flames.end(passed);
    this.sounds.hear(fight, this.burning, passed);
  }

  private readonly sounds = new FightSounds();
  /** What flame does to the air it goes through: soot where it burns out, and light on the jaws it comes from. */
  private scorch(f: Fighter, { x, y, z }: Vec3, dt: number): void {
    const { mouth: from, aim } = f, spread = () => (Math.random() - 0.5) * 9;
    // Tongues that roll along the jet and give it its shape
    this.owed = Math.min(this.owed + dt * 62, 8);
    for (; this.owed >= 1; this.owed--) {
      const pace = 92 + Math.random() * 34, before = Math.random() * dt;
      EFFECTS.pool.flame({ x: from.x - x * before, y: from.y - y * before, z: from.z - z * before }, { height: 4.6 + Math.random() * 3, wide: 1.25, light: 0.62, pace: 34, life: 0.75 + Math.random() * 0.45, lean: aim, going: { x: x + aim.x * pace + spread(), y: y + aim.y * pace + spread(), z: z + aim.z * pace + spread() }, drag: 1.35 }, undefined, before);
    }
    if (Math.random() < dt * 16) {
      const pace = 62 + Math.random() * 40, far = 7 + Math.random() * 9;
      EFFECTS.pool.puff({ x: from.x + aim.x * far, y: from.y + aim.y * far + 0.8, z: from.z + aim.z * far }, { x: x + aim.x * pace, y: y + aim.y * pace + 3, z: z + aim.z * pace }, { size: 1.4, grow: 4, life: 1.8 + Math.random(), rise: 3.5, white: 0.08, cover: 0.5, drag: 1.7, carried: 0.8, under: SCORCHED });
    }
    this.hot.push({ x: from.x, y: from.y, z: from.z, aim: { ...aim } });
  }
  private owed = 0;
  private hot: (Vec3 & { aim: Vec3 })[] = [];

  /** Once per picture. */
  private glow(): void {
    for (const { x, y, z, aim } of this.hot) {
      LAMPS.shine(push.set(x + aim.x * 1.1, y + aim.y * 1.1 - 0.1, z + aim.z * 1.1), FIRELIGHT, 34);
      for (const far of [3, 9]) EFFECTS.shimmer.over({ x: x + aim.x * far, y: y + aim.y * far + 0.9, z: z + aim.z * far }, 1.6 + far * 0.35, 1.6 + far * 0.35);
    }
  }

  /** The storm in Vael: light in the veins, lightning over the wings, and the beam. */
  private charge(dt: number): void {
    const { fight, beam, flames, session, vael, now } = this, { storm, vael: me } = fight!, { state: s } = session!;
    const live = storm.drinking ? 0.6 + 0.5 * storm.here : 0, pouring = me.blowing && me.tempest;
    const goal = this.ember + storm.charge * 1.15 + live + (pouring ? 0.8 : 0);
    this.gleam += (goal - this.gleam) * (1 - Math.exp(-dt * 7));
    // It throbs like something alive, and quivers while lightning runs
    vael.veins = this.gleam * (1 + 0.14 * Math.sin(now * 5.3) + (live || pouring ? 0.2 * Math.sin(now * 43) * Math.sin(now * 29) : 0));
    if (storm.open > 0.3) session!.act('drink');
    session!.peer(pouring ? 4.2 : 0);
    this.crawling += dt * (storm.charge ** 2 * 7 + live * 24 + (pouring ? 16 : 0));
    for (; this.crawling >= 1; this.crawling--) this.crawl(0.55 + 0.6 * Math.min(1, this.gleam));
    const velocity = { x: s.air.x + s.wind.x, y: s.air.y + s.wind.y, z: s.air.z + s.wind.z };
    const power = beam.update(pouring, me.mouth, me.aim, me.reach, cloud, now, dt);
    if (pouring) flames.tempest(me.mouth, me.aim, me.reach, me.reach < RULES.tempest.reach * 0.98, velocity, dt);
    else if (power < 0.05 && live) flames.flash(s.position, 0.16 + 0.1 * Math.random(), 5);
  }

  /** One thread of lightning from a wrist out along a finger of the wing. */
  private crawl(light: number): void {
    const finger = this.fingers[Math.floor(Math.random() * this.fingers.length)];
    if (!finger) return;
    const start = Math.random() * 0.8, long = 1.2 + Math.random() * 2.6, side = Math.random() - 0.5;
    this.arcs.strike({ x: 0, y: start, z: 0.06 }, { x: side * 0.9, y: start + long, z: 0.06 + Math.random() * 0.2 }, this.now, { on: finger.matrixWorld, width: 0.022, rough: 0.13, forks: 3, life: 0.07 + Math.random() * 0.1, light });
  }

  /** Vael breathes flame at a place with nobody in the saddle and no fight on. */
  solo(at: Vec3 | undefined, dt: number): void {
    const { flames } = this;
    flames.begin(this.now);
    if (at) {
      this.object.visible = true;
      this.vael.socket('socket_breath_origin')?.getWorldPosition(mouth);
      spot.set(at.x, at.y, at.z).sub(mouth).normalize();
      flames.jet(this, mouth, spot, { x: 0, y: 0, z: 0 }, dt);
    }
    flames.end(dt);
  }

  /** Vael's Tempest-Fire and another's flame meet at a point between them. gathers: 0..1, how far the other has drawn breath. fierce: 0..1. */
  clash(me: { mouth: Vec3; fire: boolean; eye: THREE.Vector3 }, foe: { mouth: Vec3; who: object; gathers: number; roars: boolean }, point: Vec3, fierce: number, dt: number): void {
    const { flames, beam, now } = this, still = { x: 0, y: 0, z: 0 };
    this.object.visible = true;
    flames.begin(now);
    beam.wide = 1.7 + 0.5 * fierce;
    const way = spot.set(point.x - me.mouth.x, point.y - me.mouth.y, point.z - me.mouth.z), far = way.length();
    way.normalize();
    const aim = { x: way.x, y: way.y, z: way.z }, back = Math.hypot(point.x - foe.mouth.x, point.y - foe.mouth.y, point.z - foe.mouth.z), to = { x: -aim.x, y: -aim.y, z: -aim.z };
    beam.update(me.fire, me.mouth, aim, far, me.eye, now, dt);
    if (me.fire) flames.tempest(me.mouth, aim, far, true, still, dt);
    if (foe.roars) flames.jet(foe.who, foe.mouth, to, still, dt, 2.7, Math.max(back - 4, 6), back);
    else if (foe.gathers) flames.gather(foe.who, foe.mouth, to, still, foe.gathers, dt, 3.4);
    if (foe.roars && me.fire) {
      // Where they meet, neither gets on: a small sun of both, that lashes out all round
      flames.crush(point, fierce, dt);
      this.crushed += dt * (16 + 26 * fierce);
      for (; this.crushed >= 1; this.crushed--) {
        const a = Math.random() * 6.3, up = Math.random() * 2 - 1, out = (9 + Math.random() * 17) * (0.7 + 0.6 * fierce), flat = Math.sqrt(1 - up * up) * out;
        this.arcs.strike(point, { x: point.x + Math.sin(a) * flat, y: point.y + up * out, z: point.z + Math.cos(a) * flat }, now, { width: 0.1, rough: 0.2, forks: 4, life: 0.09 + Math.random() * 0.12, light: 1.1 });
      }
      flames.flash(point, 4.5 + 2.5 * fierce, 11);
    }
    this.sing('beam', me.fire, 'tempest_beam', me.mouth);
    this.sing('foe', foe.roars, 'fire_breath', foe.mouth);
    this.crawling += dt * 18;
    for (; this.crawling >= 1; this.crawling--) this.crawl(1.1);
    flames.end(dt);
    if (!me.fire && !foe.roars) beam.wide = 1;
  }
  private crushed = 0;

  /** A stroke that is seen from afar. */
  fork(from: Vec3, to: Vec3, width: number): void {
    this.arcs.strike(from, to, this.now, { width, rough: 0.12, forks: 7, life: 0.62, heat: 0.45, light: 1.1, sky: true });
    this.object.visible = true;
  }

  /** Lightning runs over both wings at once. */
  surge(threads: number): void {
    for (let k = 0; k < threads; k++) this.crawl(1.4);
  }

  /** All that Vael has drunk breaks out at once: a ring of light and thunder. */
  burst(at: Vec3): void {
    for (const way of [{ x: 0, y: 1, z: 0 }, { x: 1, y: 0.3, z: 0 }, { x: 0, y: 0.3, z: 1 }]) this.flames.boom(at, way);
    this.flames.sear(at, 110);
    this.flames.flash(at, 7, 14);
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * Math.PI * 2;
      this.arcs.strike(at, { x: at.x + Math.sin(a) * 34, y: at.y + (Math.random() - 0.4) * 24, z: at.z + Math.cos(a) * 34 }, this.now, { width: 0.09, rough: 0.16, forks: 4, life: 0.4, light: 1.3 });
    }
    this.surge(24);
  }

  /** Keeps time while no fight is on. */
  clock(time: number): void {
    this.now = time;
  }

  /** The air crackles round a place. */
  spark(at: Vec3, wide: number, time: number): void {
    const off = () => (Math.random() - 0.5) * 2 * wide;
    this.arcs.strike({ x: at.x + off(), y: at.y + off(), z: at.z + off() }, { x: at.x + off(), y: at.y + off(), z: at.z + off() }, time, { width: 0.05, rough: 0.2, forks: 2, life: 0.1, heat: 0.8, light: 0.9 });
    this.object.visible = true;
  }

  /** Every rival goes home at once. */
  bench(): void {
    for (const { dragon } of this.rivals) dragon.hide();
    this.rivals.length = 0;
    if (this.fight) this.fight.rivals.length = this.fight.bolts.length = 0;
  }

  /** Lightning out of the clouds to a place. from: the side that it comes from, as a heading. */
  bolt(to: Vec3, power = 1, from = Math.random() * 6.3): void {
    const { now } = this, a = from;
    spot.set(to.x + Math.sin(a) * 130, to.y + 240 + Math.random() * 80, to.z + Math.cos(a) * 130);
    this.arcs.strike(spot, to, now, { width: 0.42 * power, rough: 0.11, forks: 6, life: 0.6, heat: 0.75, light: 1.3, sky: true });
    summon(spot, mouth.set(to.x, to.y, to.z), now, power);
    audio.play('storm_bolt', to);
  }

  private rivalOf(who: Fighter | undefined): Rival | undefined {
    return this.rivals.find((r) => r.who === who);
  }

  /** Turn what happened into fire, sound, blows and words. */
  private show(dt: number): void {
    const { flames, session, shown, notice } = this, fight = this.fight!, me = fight.vael;
    const carried = (f: Fighter) => ({ x: f.state.air.x + f.state.wind.x, y: f.state.air.y + f.state.wind.y, z: f.state.air.z + f.state.wind.z });
    for (const f of [me, ...fight.rivals]) {
      if (!f.blowing) continue;
      if (f.tempest) {
        session!.act('blow');
        continue;
      }
      flames.jet(f, f.mouth, f.aim, carried(f), dt, f.plume ? 2.1 : 1, f === me ? 40 : Math.hypot(f.mouth.x - me.mouth.x, f.mouth.y - me.mouth.y, f.mouth.z - me.mouth.z) - 16);
      this.scorch(f, carried(f), dt);
      if (f === me) session!.act('blow');
    }
    // Fire gathers in the throat of whoever is about to breathe
    for (const f of fight.rivals) if (f.mind?.plan === 'warn') flames.gather(f, f.mouth, f.aim, carried(f), Math.min(1, f.mind.since), dt, f.plume ? 2.9 : 1.7);
    for (const blaze of this.burning.values()) blaze.burn(dt);
    for (const b of fight.bolts) flames.bolt(b, b.at, b.going, dt, b.by.plume ? 2.2 : 1);
    shown.cleared -= dt; shown.staggered -= dt; shown.primed -= dt;
    for (const n of fight.news) {
      const rival = this.rivalOf(n.who);
      if (n.push && n.who) {
        if (n.who === me) session!.strike(n.push.x, n.push.y, n.push.z, n.strength ?? 0);
        else if (rival) {
          takeBlow(rival.flyer.state, n.push.x, n.push.y, n.push.z, n.strength ?? 0);
          if (n.strength) this.shake(rival, n.push, n.strength);
        }
      }
      if (n.kind === 'bolt') {
        if (n.who === me) session!.act('ember');
        audio.play('torch_whoosh', n.at, { speed: 0.8, gain: 1.3 });
      } else if (n.kind === 'spent') {
        flames.burst(n.at, { x: 0, y: 0, z: 0 }, 1);
        audio.play('torch_whoosh', n.at, { speed: 0.42, gain: 1.6 });
      } else if (n.kind === 'drink') {
        this.bolt(n.at, 0.8);
        for (let k = 0; k < 14; k++) this.crawl(1.3);
        flames.flash(n.at, 3.5, 7);
        session!.strike(0, -2, 0, 0.22);
        audio.play('storm_bolt', n.at);
      } else if (n.kind === 'primed') {
        shown.primed = 3;
        audio.vael('roar', n.at);
      } else if (n.kind === 'sear') {
        flames.sear(n.at, 34, carried(n.who!));
        flames.flash(n.at, 3, 6);
      } else if (n.kind === 'call') audio.play('vael_grown_question', n.at, { speed: 0.62 + 0.1 * Math.random(), gain: 1.5 });
      else if (n.kind === 'warn') audio.play('vael_grown_roar', n.at, { speed: 0.72, gain: 1.4 });
      else if (n.kind === 'beaten') audio.play('vael_grown_worry', n.at, { speed: 0.7, gain: 1.3 });
      else if (n.kind === 'downed') audio.vael('worry', n.at);
      else if (n.kind === 'parry') {
        flames.boom(n.at, carried(me));
        audio.play('wing_flare', n.at, { speed: 0.7, gain: 1.6 });
      } else if (n.kind === 'boom') {
        flames.boom(n.at, carried(me));
        audio.play('wing_flare', n.at, { speed: 0.45, gain: 2 });
        audio.vael('roar', n.at);
      } else if (n.kind === 'bump') audio.play('wing_beat', n.at, { speed: 0.6, gain: 1.6 });
      else if (n.kind === 'cleared') {
        shown.cleared = 4;
        audio.vael('joy', n.at);
      } else if (n.kind === 'hit' && rival && (n.strength ?? 0) > 0.6) shown.staggered = 1.4;
      if (n.kind === 'hit' && rival && n.who!.vigour > 0) audio.play('vael_grown_anger', n.at, { speed: 0.72 });
      if (n.kind === 'hit' && n.who === me) audio.vael('worry', n.at);
    }
    notice.downed = fight.down > 0;
    notice.incoming = fight.rivals.some((r) => r.mind!.plan === 'warn' || (r.mind!.plan === 'breathe' && r.blowing)) || fight.bolts.some((b) => b.by !== me && (me.state.position.x - b.at.x) * b.going.x + (me.state.position.y - b.at.y) * b.going.y + (me.state.position.z - b.at.z) * b.going.z > 0);
    notice.staggered = shown.staggered > 0;
    notice.cleared = shown.cleared > 0;
    notice.primed = shown.primed > 0;
  }

  private shake({ dragon, flyer: { drawn, spin } }: Rival, by: Vec3, strength: number): void {
    push.copy(by as THREE.Vector3).normalize().applyQuaternion(facing.setFromEuler(angles.set(-drawn.pitch, drawn.heading, drawn.bank + spin, 'YXZ')).invert());
    dragon.hit(push, strength);
  }
}

/** Fly and shoot as a fair player would. For staged pictures and tests. */
export function hunt(fight: Fight, time: number, wishes: Pilot): boolean {
  const { state: s } = fight.vael, goal = fight.target ?? fight.rivals.find((r) => r.vigour > 0);
  if (!goal) return false;
  const { x, y, z } = goal.state.position, to = { x: x - s.position.x, y: y - s.position.y, z: z - s.position.z }, far = Math.hypot(to.x, to.y, to.z);
  const off = wrap(Math.atan2(to.x, to.z) - s.heading);
  wishes.roll = THREE.MathUtils.clamp(-off * 2, -1, 1);
  wishes.pitch = THREE.MathUtils.clamp(to.y / 60, -1, 1);
  wishes.beat = s.airspeed < 38 ? 1 : 0;
  wishes.flare = far < 30 ? 0.5 : 0;
  return Math.abs(off) < (far < 62 ? 0.7 : 0.4) && (far < 62 || Math.floor(time / 0.3) % 2 === 0);
}
