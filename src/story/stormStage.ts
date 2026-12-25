import * as THREE from 'three/webgpu';
import type { Contest } from './clash';
import { audio } from '../audio';
import { Actor } from '../characters/actor';
import { Figure } from '../characters/figure';
import { Rider } from '../characters/rider';
import type { Skirmish } from '../combat/skirmish';
import { Tyrant } from '../combat/tyrant';
import { Dragon } from '../dragon/dragon';
import { summon } from '../light/fires';
import { MOODS, type Mood } from '../light/moods';
import { idlePilot, wrap, type Pilot, type Vec3 } from '../physics/flightModel';
import type { Air, Jet } from '../physics/wind';
import { MAELSTROM } from '../rendering/clouds';
import type { Beacon } from '../world/crown';
import { LAMPS } from '../world/lamps';
import { Puppet } from '../dragon/puppet';
import type { Spire } from './spire';
import type { Stage } from './stage';
import { EYE, JetRoads, NightWindow } from './stormSky';

const { clamp, lerp, smoothstep, smootherstep } = THREE.MathUtils;
const v = new THREE.Vector3(), w = new THREE.Vector3(), eye = new THREE.Vector3(), goal = new THREE.Vector3();
const look = new THREE.Matrix4(), facing = new THREE.Quaternion();
const chance = (from: number, to: number) => from + Math.random() * (to - from);

/** A filmed moment: where the camera is and what it looks at while it lasts, seconds after it began. */
export interface Shot { seconds: number; /** Seconds to glide into it and out of it. 0 cuts. */ in?: number; out?: number; fov?: number; pose(t: number, eye: THREE.Vector3, at: THREE.Vector3): void; /** Hold what the player steers, as nobody can fly by a view from elsewhere. */ fly?(pilot: Pilot, t: number): void }

/**
 * How the storm looks once so many beacons burn. All four are the crown's own light, charcoal and indigo without a sun, and warmth comes only from what burns.
 * First hardly anything can be seen for rain; with every beacon the air clears; and at last the core opens and its light comes up from below.
 */
const CROWN = MOODS.storm_crown;
export const STORM_STEPS: readonly Mood[] = [
  { ...CROWN, haze: 2.4, cover: 0.99, veil: 0.62, storm: 1, mist: 0.0006, key: -1.35 },
  { ...CROWN, haze: 1.4, cover: 0.96, veil: 0.32, storm: 0.95, mist: 0.0002, key: -1.15 },
  { ...CROWN, haze: 0.9, cover: 0.84, storm: 0.78, key: -0.95 },
  { ...CROWN, haze: 0.6, cover: 0.93, storm: 0.9, key: -1.1 },
];
/** Where the eye goes in the battle with Ignis-Maw. */
const REGARD = new THREE.Vector3();
/** Metres round each beacon that it clears, and round the eye. */
const RENT = 720, EYE_WIDE = 1500;
/** Share of that which is clear round a dark one: room to fight, with walls of cloud about it. */
const CLEARING = 0.5;
/** Lower than this the storm itself carries Vael up again. */
const LOWEST = 1950;

/** What Act IV needs beyond the common stage: the pack, the beacons, the roads between them, the storm's own moves, and a camera that can film. */
export class StormStage {
  /** Vael in the fight, or undefined on foot. */
  readonly roads = new JetRoads();
  readonly night = new NightWindow();
  readonly beacons: readonly Beacon[];
  /** Beacons that burn. */
  lit = 0;
  /** 0..1: how hard the gale throws a dragon about. */
  gale = 1;
  /** The storm lets nobody sink out of it. Only for scenes that stay up at the crown: anywhere else this air would blow Vael up into the sky. */
  carries = true;
  /** Slows down everything but the player's own clock. */
  pace = 1;
  /** Seconds between strokes of lightning, on average. 0 for none. */
  strikes = 3.2;
  /** Vael on their own, while Kael is elsewhere. */
  readonly lone: Puppet;
  /** Times that Vael was beaten since the last checkpoint. */
  downs = 0;
  /** Extra air of the running step, on top of the gale. */
  breeze?: ((at: Vec3, air: Air) => void) | undefined;
  private shot?: Shot | undefined;
  private filmed = 0;
  private readonly rents: { at: readonly [number, number]; goal: number; wide: number; pace: number }[];
  private next = 1.5;
  private shear = { in: 6, left: 0, x: 0, y: 0, z: 0 };
  private friend?: Promise<Puppet>;
  astrid?: Puppet | undefined;
  /** Kael's work on the lantern floor, while it lasts. */
  spire?: Spire | undefined;
  /** Notes of the running scene: a cloud to fly to, the next beat of the lightning, and when Vael last sank and was last told so. */
  found?: { at: THREE.Vector3; in: number };
  beatAt = 0;
  sinking = -99;
  warned = -99;
  /** The curtain falls while this is true. */
  dark = false;
  private day = false;
  /** Seconds that Vael has drunk from the heart of the storm, and whether it now pours into them of itself. */
  held = 0;
  drinks = false;
  /** The fires of all three beacons meet in the eye, and lightning stands there like a tree. */
  heart = false;
  phase: 0 | 1 | 2 | 3 = 0;
  /** Vael acts by themselves, with Kael in the saddle. */
  acting = false;
  /** Fire against fire at the end, while it lasts and until the scene is over. */
  contest?: Contest | undefined;
  /** No shaking of the picture, for those who asked for that. */
  get calmly(): boolean { return this.stage.calm; }
  stagePlace?: THREE.Vector3;
  stageWay?: THREE.Vector3;
  tyrant?: Tyrant | undefined;
  private waking?: Promise<Tyrant>;
  readonly object = new THREE.Group();

  static async load(stage: Stage): Promise<StormStage> {
    const storm = new StormStage(stage, await stage.parts.wild());
    storm.object.add(storm.roads.object, storm.night.object);
    stage.root.add(storm.object);
    return storm;
  }

  private constructor(private readonly stage: Stage, readonly skirmish: Skirmish) {
    this.beacons = stage.parts.crown.beacons;
    this.lone = new Puppet(stage.parts.vael, stage.parts.rider);
    this.rents = [{ at: MAELSTROM, goal: 0, wide: EYE_WIDE, pace: 0.16 }, ...this.beacons.map((b) => ({ at: [b.mouth.x, b.mouth.z] as const, goal: 0, wide: RENT, pace: 0.2 }))];
  }

  /** Soren on the court of the Ring, who watches from afar and speaks. light: what he sees shines back from his face. */
  soren?: Actor | undefined;
  private master?: Promise<Actor | undefined>;
  private readonly shine = { at: new THREE.Vector3(), colour: GOLDEN, strength: 0 };

  /** Astrid is on her own, a long way from Vael. */
  afar = false;

  callSoren(): Promise<Actor | undefined> {
    return this.master ??= (async () => {
      const figure = await Figure.load('soren'), { stage } = this;
      if (!figure) return undefined;
      const soren = new Actor(figure, (p) => stage.ground(p).y);
      this.object.add(figure.object);
      return this.soren = soren;
    })();
  }

  /** Let Soren stand at a place and look at something far away. */
  post(at: THREE.Vector3, sees: THREE.Vector3, colour = GOLDEN, strength = 1.5): Actor | undefined {
    const { soren } = this, heading = Math.atan2(sees.x - at.x, sees.z - at.z);
    if (!soren) return undefined;
    soren.put(at, heading, 'idle');
    soren.gaze.at = sees;
    this.shine.at.set(at.x + Math.sin(heading + 0.7) * 1.9, at.y + 2.1, at.z + Math.cos(heading + 0.7) * 1.9);
    this.shine.colour = colour;
    this.shine.strength = strength;
    return soren;
  }

  private speaks(dt: number, time: number): void {
    const { soren, stage } = this, { talk } = stage.hud;
    if (!soren?.figure.object.visible) return;
    const { cue, line } = talk, own = cue?.who === 'soren';
    soren.speaking = own && !!line && line.voice !== 'whisper';
    soren.acting.speaking = own ? talk.loud : 0;
    soren.acting.line = own && line ? { text: line.text, seconds: line.spoken, at: talk.t } : undefined;
    if (own) { soren.acting.mood = cue.mood; soren.acting.strength = cue.strength; }
    soren.update(dt, time);
  }

  /** Astrid on her bronze Cinder-Blood. Fetched when a scene first asks for her. */
  callAstrid(): Promise<Puppet> {
    return this.friend ??= (async () => {
      const [dragon] = await Dragon.flock('cinder_blood', 1);
      dragon!.become('tier_2_soarer');
      const friend = new Puppet(dragon!, await Rider.load(dragon!, 'astrid'));
      friend.rider?.wear({ saddle: true, fin: false, winch: false });
      this.object.add(dragon!.object);
      return this.astrid = friend;
    })();
  }

  /** Ignis-Maw, fetched while the storm still hides it. */
  callTyrant(): Promise<Tyrant> {
    return this.waking ??= Tyrant.load().then((tyrant) => {
      this.object.add(tyrant.dragon.object);
      return this.tyrant = tyrant;
    });
  }

  private welcomes = false;
  /** Halvard and the village at the rail, waving. */
  welcome(on: boolean): void {
    this.welcomes = on;
    const { stage } = this;
    const out = new THREE.Vector3(-1500, 284, 700);
    if (on) stage.gather({ who: 'villager_a', at: new THREE.Vector3(-1603.6, 283.6, 526.5), facing: out, clip: 'cheer' }, { who: 'villager_b', at: new THREE.Vector3(-1597.4, 283.6, 526.2), facing: out, clip: 'wave' }, { who: 'halvard', at: new THREE.Vector3(-1600.6, 284, 526), facing: out, clip: 'wave' });
    else stage.gather();
  }

  /** For the battle the walls come nearer. */
  narrowEye(): void {
    this.rents[0]!.wide = 1080;
    this.stage.parts.clouds.tears[0]!.value.z = 1080;
  }

  /** Day again: no stars, and no storm for them to look through. */
  closeNight(): void {
    this.day = true;
    this.night.open.value = 0;
  }

  /** The storm as it stands with the first so many beacons lit, at once: for the start of a scene and for checkpoints. */
  stand(lit: number): void {
    this.lit = lit;
    this.beacons.forEach((b, i) => b.put(i < lit));
    this.rents.forEach((r, i) => { r.goal = i ? (i <= lit ? 1 : CLEARING) : +(lit >= 3); });
    this.stage.parts.clouds.tears.forEach(({ value }, i) => { const r = this.rents[i]!; value.set(r.at[0], r.at[1], r.wide * (r.goal || 0.15), Math.min(1, r.goal * 2)); });
    this.night.open.value = lit >= 3 ? 1 : 0;
    this.roads.show(this.jets);
    this.gale = 1;
    this.carries = true;
    this.pace = 1;
    this.strikes = 3.2;
    this.breeze = undefined;
    this.shot = undefined;
    this.downs = 0;
    this.dark = this.drinks = this.heart = this.acting = false;
    this.held = this.phase = 0;
    this.contest = undefined;
    this.day = false;
    this.rents[0]!.wide = EYE_WIDE;
    this.tyrant?.dragon.hide();
    this.welcome(false);
    this.soren?.hide();
    this.afar = false;
    this.skirmish.bench();
    this.marks.length = 0;
  }

  /** The jetstreams that burn between lit beacons. */
  get jets(): Jet[] {
    const [west, north, summit] = this.beacons.map((b) => b.mouth) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    const road = (a: THREE.Vector3, b: THREE.Vector3): Jet => {
      const way = w.subVectors(b, a).normalize();
      return { from: [a.x + way.x * 70, a.y + 45, a.z + way.z * 70], to: [b.x - way.x * 110, b.y + 45, b.z - way.z * 110], radius: 85, speed: 30 };
    };
    return [road(west, north), road(north, summit)].slice(0, this.lit);
  }

  /** Mount Vael in mid-air, in a fight or not. */
  ride(at: THREE.Vector3, heading: number, jets: readonly Jet[] = this.jets, charge = 0): void {
    const { stage } = this;
    stage.takeWing(at, heading, jets, { gale: (p, air) => this.blow(p, air) });
    stage.parts.rider!.object.visible = true;
    stage.parts.rider!.wear({ saddle: true, fin: true, winch: true });
    const fight = this.skirmish.enter(stage.ride!, stage.solids, (p) => ({ cloud: stage.parts.clouds.thicknessAt(p), fierce: smoothstep(stage.mood.storm, 0.4, 0.85) }));
    fight.storm.awake = true;
    fight.storm.charge = charge;
  }

  /** A fire has caught. Its pillar goes up, the clouds tear open round it, and the road to the next one opens. */
  ignite(i: number): void {
    const b = this.beacons[i]!;
    b.ignite();
    this.lit = i + 1;
    this.rents[i + 1]!.goal = 1;
    this.stage.shift(STORM_STEPS[this.lit]!, 6);
    this.roads.show(this.jets, true);
    this.stage.sparks.throw(90, b.mouth, w.set(0, 34, 0), 16, GOLDEN, 2, 0.14);
    this.skirmish.flames.burst(b.mouth, { x: 0, y: 26, z: 0 }, 3);
    audio.play('thunder', b.mouth, { speed: 0.8, gain: 1.4 });
    audio.play('tempest_start', b.mouth, { speed: 0.5, gain: 2 });
    audio.vael('roar', this.stage.hero.position);
  }

  /** The eye of the storm opens, and the night shows through. */
  openEye(): void {
    this.rents[0]!.goal = 1;
  }

  film(shot: Shot): void {
    this.shot = shot;
    this.filmed = 0;
  }

  /** Back to the player's own view at once. */
  cut(): void {
    this.shot = undefined;
  }

  get filming(): boolean {
    return !!this.shot;
  }

  /** The gale at a place: never still, now and then a shove, and warm air below that lets nobody sink out of the storm. */
  private blow(p: Vec3, air: Air): void {
    const { wind } = air, { time } = this.stage, a = this.gale;
    const n = (k: number, s: number) => Math.sin(time * k + p.x * 0.011 + s) * 0.5 + Math.sin(time * k * 2.3 + p.z * 0.017 + s * 2) * 0.32 + Math.sin(time * k * 4.9 + p.y * 0.03 + s * 3) * 0.18;
    wind.x += (5 + 8 * n(0.7, 1)) * a + this.shear.x;
    wind.y += 7 * n(0.9, 4) * a + this.shear.y;
    wind.z += (2 + 8 * n(0.8, 8)) * a + this.shear.z;
    if (this.carries && p.y < LOWEST) wind.y += Math.min((LOWEST - p.y) / 9, 26);
    this.breeze?.(p, air);
  }

  /** Vael breathes at a place by themselves, with Kael out of the saddle. Call in every step, with nothing to stop. */
  breath(at: THREE.Vector3 | undefined, dt: number): void {
    this.skirmish.solo(at, dt);
  }

  /** What the pilot's hands may do now. */
  steer(pilot: Pilot): Pilot {
    if (this.shot?.fly) this.shot.fly(Object.assign(pilot, idlePilot()), this.filmed);
    return pilot;
  }

  /** Lightning that will fall on a place in some seconds. The air there crackles until then. */
  mark(at: THREE.Vector3, seconds: number): void {
    this.marks.push({ at: at.clone(), in: seconds });
  }
  private readonly marks: { at: THREE.Vector3; in: number }[] = [];

  private fall(dt: number, time: number): void {
    const { skirmish, stage } = this;
    for (let i = this.marks.length - 1; i >= 0; i--) {
      const m = this.marks[i]!;
      m.in -= dt;
      if (Math.random() < dt * 34) skirmish.spark(m.at, 9, time);
      if (m.in > 0) continue;
      this.marks.splice(i, 1);
      skirmish.bolt(m.at, 1.2);
      this.booms.push({ at: m.at, in: 0.05 });
      const { fight } = skirmish, near = stage.near(m.at, 30);
      if (!fight || !near) continue;
      if (fight.storm.open > 0.4) {
        // Held open, the wings drink it
        fight.storm.charge = Math.min(1, fight.storm.charge + 0.35);
        fight.news.push({ kind: 'drink', at: { ...fight.vael.state.position }, who: fight.vael });
        audio.vael('joy', stage.hero.position);
      } else {
        v.copy(stage.hero.position).sub(m.at).normalize();
        fight.vael.vigour = Math.max(0.12, fight.vael.vigour - 0.12);
        stage.ride!.strike(v.x * 15, 4 + v.y * 8, v.z * 15, 0.85);
        audio.vael('worry', stage.hero.position);
      }
    }
  }

  /** Vael's fire on a beacon. Ice goes first, and then the hearth catches. need: seconds of flame for all of the ice. True once it burns. */
  thaw(i: number, need: number, dt: number): boolean {
    const b = this.beacons[i]!, { fight } = this.skirmish, { sparks } = this.stage;
    if (fight) fight.mark = b.lit ? undefined : b.mouth;
    if (b.lit || !fight) return b.lit;
    const heat = fight.heat(b.mouth, 11 * b.size, dt);
    if (heat <= 0) return false;
    if (b.ice.value > 0) {
      const before = b.ice.value;
      b.ice.value = Math.max(0, before - heat / need);
      for (let k = 0; k < 3; k++) sparks.throw(2, v.copy(b.floor).add(w.set(chance(-9, 9), chance(2, 12), chance(-9, 9)).multiplyScalar(b.size)), w.set(0, 7, 0), 7, FROST, 1.4, 0.2);
      if (Math.floor(before * 4) !== Math.floor(b.ice.value * 4)) {
        audio.play('egg_hatch', b.mouth, { speed: 0.5, gain: 9 });
        sparks.throw(60, v.copy(b.mouth), w.set(0, 12, 0), 15, FROST, 2, 0.28);
      }
      this.kindled = 0;
      return false;
    }
    this.kindled += heat;
    if (this.kindled < 0.35) return false;
    this.ignite(i);
    return true;
  }
  private kindled = 0;

  /** Every step of the game, after everyone has moved. */
  update(dt: number, time: number): void {
    const { stage, skirmish } = this, { clouds } = stage.parts, { mood } = stage;
    clouds.low.value = mood.low; clouds.cover.value = mood.cover; clouds.storm.value = mood.storm; clouds.tempest.value = mood.tempest ?? 0;
    this.rents.forEach((r, i) => {
      const { value: t } = clouds.tears[i]!;
      t.w += (Math.min(1, r.goal * 2) - t.w) * (1 - Math.exp(-dt * 0.9));
      t.z += (r.wide * (r.goal || 0.15) - t.z) * (1 - Math.exp(-dt * r.pace * 3));
    });
    this.night.open.value += ((this.rents[0]!.goal && !this.day ? 1 : 0) - this.night.open.value) * (1 - Math.exp(-dt * 0.5));
    this.roads.update(time, dt);
    stage.parts.crown.core = this.rents[0]!.goal && !this.day ? 1 : 0;
    skirmish.clock(time);
    const { tyrant } = this;
    if (stage.ride) {
      if (tyrant && skirmish.fight!.rivals.includes(tyrant.who)) this.duel(tyrant, dt, time);
      skirmish.siphon = this.drinks || (stage.siphon && !this.shot);
      skirmish.play(stage.breathing && !this.shot, time, dt);
      // Something so big wants room in the picture, and most of all when it is about to strike
      if (tyrant && skirmish.fight!.target === tyrant.who) stage.ride.watch(REGARD, 0.4 + 0.6 * tyrant.regard(REGARD));
      if (skirmish.fight!.news.some((n) => n.kind === 'downed')) this.downs++;
      if (tyrant) for (const n of skirmish.fight!.news) if (n.who === tyrant.who && n.push) tyrant.shaken(n.push, n.strength ?? 0);
      this.throwAbout(dt);
    }
    this.fall(dt, time);
    this.speaks(dt, time);
    if (this.heart && (this.pulse -= dt) < 0) {
      // A tree of light in the middle of the eye
      this.pulse = chance(0.05, 0.16);
      const a = chance(0, 6.3), r = chance(0, 26), low = v.set(EYE.x + Math.sin(a) * r, 1500, EYE.z + Math.cos(a) * r), high = w.set(EYE.x + chance(-60, 60), 3300, EYE.z + chance(-60, 60));
      skirmish.fork(high, low, chance(0.7, 1.7));
      if (Math.random() < 0.25) summon(high, low, time, 2.4, 60);
    }
    if (this.strikes > 0 && (this.next -= dt) < 0) {
      this.next = this.strikes * chance(0.45, 1.6);
      this.thunder();
    }
    if (this.shot) {
      this.filmed += dt;
      if (this.filmed > this.shot.seconds) this.shot = undefined;
    }
  }

  /** Ignis-Maw moves, and what it does to the air is felt. */
  private duel(tyrant: Tyrant, dt: number, time: number): void {
    const { stage, skirmish } = this, { state } = stage.ride!, { flames } = skirmish, p = stage.hero.position;
    tyrant.update(state, flames, time, dt);
    for (const n of tyrant.news) {
      const away = v.subVectors(p, n.at), far = away.length();
      if (n.kind === 'roar') audio.play('ignis_roar', n.at);
      else if (n.kind === 'reel') audio.play('ignis_pain', n.at);
      else if (n.kind === 'charge') audio.play('wing_flare', n.at, { speed: 0.32, gain: 12 });
      else if (n.kind === 'gale' || n.kind === 'lash') {
        const reach = n.kind === 'gale' ? 150 : 46, hard = clamp(1 - far / reach, 0, 1) * (n.kind === 'gale' ? 26 : 34);
        flames.boom(n.at, away.clone().normalize().multiplyScalar(20));
        audio.play('wing_flare', n.at, { speed: 0.35, gain: 12 });
        // A roll cuts through the wall of wind
        if (hard > 0 && !state.spinSide) {
          away.normalize();
          stage.ride!.strike(away.x * hard, away.y * hard * 0.5 + 3, away.z * hard, clamp(hard / 24, 0.2, 0.9));
          if (n.kind === 'lash') skirmish.fight!.vael.vigour = Math.max(0.05, skirmish.fight!.vael.vigour - 0.12);
        }
      } else if (n.kind === 'ram') {
        flames.burst(n.at, { x: 0, y: -6, z: 0 }, 2);
        for (let k = 0; k < 3; k++) stage.sparks.throw(16, w.copy(n.at).add(v.set(chance(-14, 14), chance(4, 16), chance(-14, 14))), v.set(0, -9, 0), 12, STONE, 2.4, 0.7);
        audio.play('egg_hatch', n.at, { speed: 0.3, gain: 14 });
      }
    }
    if (tyrant.puppet.at.y < 40) for (const side of [-1, 1]) {
      // Low over the sea the wash of its wings tears the water up
      const { heading } = tyrant.puppet.attitude;
      v.set(tyrant.puppet.at.x + Math.cos(heading) * side * 13, 1.5, tyrant.puppet.at.z - Math.sin(heading) * side * 13);
      flames.wake(v, w.copy(tyrant.puppet.going).multiplyScalar(0.25).setY(9), 1);
    }
  }

  /** Sudden shoves that the wings must catch. The dragon rolls and drops a little, and the hands stay on the reins. */
  private throwAbout(dt: number): void {
    const { shear, stage } = this;
    const decay = Math.exp(-dt * 1.3);
    shear.x *= decay; shear.y *= decay; shear.z *= decay;
    if (this.gale < 0.5 || (shear.in -= dt) > 0) return;
    shear.in = chance(5, 11);
    const a = chance(0, 6.3), hard = chance(9, 17) * this.gale;
    shear.x = Math.sin(a) * hard; shear.z = Math.cos(a) * hard; shear.y = chance(-9, 6) * this.gale;
    stage.ride?.strike(shear.x * 0.2, shear.y * 0.2, shear.z * 0.2, 0.2);
    audio.play('wing_flare', stage.hero.position, { speed: 0.6, gain: 1.1 });
  }

  /** On up (1) or down (-1) from a place until there is cloud, or as far as a height. */
  private toCloud(at: THREE.Vector3, way: 1 | -1, last: number): void {
    const { clouds } = this.stage.parts;
    for (let k = 0; k < 16 && (last - at.y) * way > 0 && clouds.thicknessAt(at) < 0.25; k++) at.y += way * Math.min(120, Math.abs(last - at.y));
  }

  /** A stroke somewhere in the cloud wall round the player: some only light the cloud from inside, others are seen. at: strike a certain place instead. */
  thunder(at?: THREE.Vector3): void {
    const { stage, skirmish } = this, p = stage.parts.camera.position, ahead = stage.facing + chance(-1.25, 1.25), far = chance(420, 1300);
    if (at) v.copy(at);
    else v.set(p.x + Math.sin(ahead) * far, p.y + chance(-320, -60), p.z + Math.cos(ahead) * far);
    // One in three goes to a dark tower, if one stands before the player
    const tower = at || Math.random() > 0.33 ? undefined : this.beacons.find((b) => !b.lit && Math.abs(wrap(Math.atan2(b.mouth.x - p.x, b.mouth.z - p.z) - this.stage.facing)) < 0.9 && b.mouth.distanceTo(p) < 1900 && b.mouth.distanceTo(p) > 260);
    if (tower) v.copy(tower.mouth);
    w.set(v.x + chance(-190, 190), v.y + chance(330, 560), v.z + chance(-190, 190));
    // It leaves a cloud, and ends in a cloud, on a tower or on the sea: never in empty air
    this.toCloud(w, 1, 2900);
    if (!tower && !at) this.toCloud(v, -1, 4);
    const away = v.distanceTo(p);
    // The eye is used to the dark: a little light is much
    summon(w, v, stage.time, clamp(away / 110, 1, 9) * 0.28, clamp(away * 0.24, 40, 190));
    if (at || Math.random() < 0.5) skirmish.fork(w, v, clamp(away / 420, 0.6, 3));
    // Sound walks
    const boom = { at: v.clone(), in: away / 340, far: away > 750 };
    this.booms.push(boom);
  }
  private pulse = 0;
  private readonly booms: { at: THREE.Vector3; in: number; far?: boolean }[] = [];

  /** The picture's part: film shots go over whatever camera the game has set. */
  draw(camera: THREE.PerspectiveCamera, time: number, dt: number): void {
    // Nobody waves when nobody sees it: their shadows would be drawn all the same
    if (this.welcomes) this.stage.crowdSeen(camera, 260);
    for (let i = this.booms.length - 1; i >= 0; i--) {
      const b = this.booms[i]!;
      if ((b.in -= dt) > 0) continue;
      audio.play(b.far ? 'thunder_far' : 'thunder', b.at);
      this.booms.splice(i, 1);
    }
    this.frame(camera);
    if (!this.stage.ride && this.lone.dragon.object.visible) this.lone.draw(camera, time);
    this.night.update(camera.position, time);
    if (this.astrid?.dragon.object.visible) {
      const { astrid } = this, h = astrid.attitude.heading, face = astrid.rider?.face;
      astrid.draw(camera, time);
      // Far from any fight, what she sees shines back from her face as well
      if (this.afar && face) LAMPS.shine(face.add(v.set(Math.sin(h + 0.7) * 1.9, 0.4, Math.cos(h + 0.7) * 1.9)), GOLDEN, 1.3);
    }
    if (this.soren?.figure.object.visible) {
      this.soren.figure.choose(camera);
      LAMPS.shine(this.shine.at, this.shine.colour, this.shine.strength);
    }
    if (this.tyrant?.dragon.object.visible) this.tyrant.dragon.update(camera, time);
  }

  /** Where the camera was, before a shot took it: the shot glides away from it and back to it. */
  frame(camera: THREE.PerspectiveCamera): void {
    const { shot } = this;
    if (!shot) return;
    const t = this.filmed, share = Math.min(shot.in ? smootherstep(t, 0, shot.in) : 1, shot.out ? 1 - smootherstep(t, shot.seconds - shot.out, shot.seconds) : 1);
    shot.pose(t, eye, goal);
    facing.setFromRotationMatrix(look.lookAt(eye, goal, THREE.Object3D.DEFAULT_UP));
    camera.position.lerp(eye, share);
    camera.quaternion.slerp(facing, share);
    camera.fov = lerp(camera.fov, shot.fov ?? 52, share);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  /** For tests: how things stand, in plain numbers. */
  report(): object {
    const { fight } = this.skirmish;
    return {
      lit: this.lit, phase: this.phase, clash: this.contest && !this.contest.won ? this.contest.share : null, tyrant: this.tyrant?.dragon.object.visible ? { move: this.tyrant.move, vigour: this.tyrant.who.vigour, spent: this.tyrant.spent, ...this.tyrant.puppet.at } : null, filming: this.filming, downs: this.downs, ice: this.beacons.map((b) => +b.ice.value.toFixed(3)), locks: this.spire?.left ?? null, landed: this.spire?.landed ?? null,
      ...(fight && { vigour: fight.vael.vigour, breath: fight.vael.breath, charge: fight.storm.charge, here: fight.storm.here, tempest: fight.vael.tempest, target: fight.target && { ...fight.target.state.position }, incoming: this.skirmish.notice.incoming, rivals: fight.rivals.map((r) => ({ plan: r.mind!.plan, vigour: r.vigour, ...r.state.position })) }),
    };
  }

  /** Leave the stage as other acts found it. */
  leave(): void {
    this.skirmish.leave();
    this.beacons.forEach((b) => b.put(true));
    this.stage.parts.clouds.clearEye();
    this.stage.parts.crown.core = 0;
    this.roads.show([]);
    this.night.open.value = 0;
    this.shot = undefined;
    this.astrid?.dragon.hide();
    this.soren?.hide();
    this.tyrant?.dragon.hide();
    this.acting = false;
    this.spire?.dispose();
    this.spire = undefined;
  }
}
const STONE = new THREE.Color(0.09, 0.085, 0.08);
const GOLDEN = new THREE.Color(4, 1.9, 0.5), FROST = new THREE.Color(0.22, 0.42, 0.6);

/** Turn a wish towards a place, gently, for moments when nobody steers. */
export function flyTo(pilot: Pilot, from: { position: Vec3; heading: number; pitch: number }, to: Vec3, beat = 1): void {
  const x = to.x - from.position.x, y = to.y - from.position.y, z = to.z - from.position.z;
  pilot.roll = clamp(-wrap(Math.atan2(x, z) - from.heading) * 1.4, -0.8, 0.8);
  pilot.pitch = clamp(Math.atan2(y, Math.hypot(x, z)) * 1.6, -0.8, 0.9);
  pilot.beat = beat;
}
export { EYE };
