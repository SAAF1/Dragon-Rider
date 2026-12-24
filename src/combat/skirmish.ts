import * as THREE from 'three/webgpu';
import { audio } from '../audio';
import { FightSounds } from './fightSounds';
import { Dragon } from '../dragon/dragon';
import type { Collider } from '../physics/collider';
import { idlePilot, takeBlow, wrap, type Pilot, type Tuning, TUNING, type Vec3 } from '../physics/flightModel';
import { stillAir, windAt } from '../physics/wind';
import { Flyer } from '../play/flyer';
import type { FlightSession } from '../play/session';
import { swellHeight } from '../rendering/sea';
import { hasAsset } from '../world/assets';
import type { WorldPart } from '../world';
import { LAMPS } from '../world/lamps';
import { rng } from '../world/noise';
import { Fight, fighter, type Fighter } from './fight';
import { Blaze, EFFECTS, FIRELIGHT } from '../effects';
import { Flames } from './flames';
import { Mind, type Brain } from './mind';
import type { Rider } from '../characters/rider';

/** Wild ones fly a little slower than Vael, and turn wider. */
const WILD: Tuning = { ...TUNING, thrust: 9, cruise: 25, bank: (60 * Math.PI) / 180 };
const SCORCHED = new THREE.Color(1.6, 0.55, 0.12);
/** Beyond this nobody can make out a dragon. */
const SEEN = 1600;
const push = new THREE.Vector3(), facing = new THREE.Quaternion(), angles = new THREE.Euler(), mouth = new THREE.Vector3();

/** Where the boards round a place burn. */
const pyre = (at: Vec3): Vec3[] => Array.from({ length: 9 }, (_, i) => ({ x: at.x + Math.sin(i * 2.4) * 0.95 * Math.sqrt(i), y: at.y + 0.05, z: at.z + Math.cos(i * 2.4) * 0.95 * Math.sqrt(i) }));

interface Rival { dragon: Dragon; flyer: Flyer; who: Fighter; home: Vec3; aim: string; /** Places it sets on fire, one after another. */ prey: readonly Vec3[]; first: number; razed: number; rider?: Rider | undefined }
/** Lines for the player, most urgent first. */
export interface FightNotice { downed: boolean; incoming: boolean; staggered: boolean; cleared: boolean }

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
  readonly notice: FightNotice = { downed: false, incoming: false, staggered: false, cleared: false };
  fight?: Fight | undefined;
  private readonly flames = new Flames();
  private readonly rivals: Rival[] = [];
  /** Everyone who fights against Vael, in the air. */
  get flyers(): Flyer[] { return this.rivals.map((r) => r.flyer); }
  private session?: FlightSession;
  private rocks?: Collider;
  private readonly air = stillAir();
  private readonly random = rng(77);
  private readonly shown = { cleared: 0, staggered: 0 };
  private roaring = 0;
  private now = 0;
  /** Places that burn. */
  readonly burning = new Map<Vec3, Blaze>();
  /** Dives on a prey that were carried out. */
  razings = 0;

  static async load(vael: Dragon, count: number): Promise<Skirmish> {
    return new Skirmish(vael, count ? await Dragon.flock(hasAsset('crimson_drake') ? 'crimson_drake' : 'vael', count) : []);
  }

  private constructor(private readonly vael: Dragon, private readonly dragons: Dragon[]) {
    this.object.add(this.flames.object, ...dragons.map((d) => d.object));
    this.object.visible = false;
  }

  enter(session: FlightSession, rocks: Collider): void {
    this.leave();
    this.session = session;
    this.rocks = rocks;
    this.fight = new Fight(fighter(session.state), {
      open: (from, to) => rocks.sweep(from, to, 1.2),
      sea: (x, z) => swellHeight(x, z, this.now),
    });
    this.object.visible = true;
  }

  leave(): void {
    for (const { dragon } of this.rivals) dragon.hide();
    this.rivals.length = 0;
    this.fight = undefined;
    this.sounds.end();
    for (const blaze of this.burning.values()) blaze.out();
    this.burning.clear();
    this.razings = 0;
    this.flames.clear();
    this.object.visible = false;
    Object.assign(this.notice, { downed: false, incoming: false, staggered: false, cleared: false });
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

  /**
   * Wild dragons that circle a place, as far as there are dragons to spare. prey: places that those who wait for their turn dive on and
   * set on fire. tough: how many times as much they can take, and bite how much more their fire hurts. finest: the finest level of detail to draw them at.
   */
  raise(home: Vec3, count: number, { prey = [], tough = 1, bite = 1, finest = 0 }: { prey?: readonly Vec3[]; tough?: number; bite?: number; finest?: number } = {}): void {
    const { fight, rocks } = this;
    if (!fight || !rocks) return;
    const spare = this.dragons.filter((d) => !this.rivals.some((r) => r.dragon === d)).slice(0, count);
    spare.forEach((dragon, i) => {
      const angle = (i / spare.length) * Math.PI * 2 + 0.7, at = { x: home.x + Math.sin(angle) * 210, y: home.y + 18 * i, z: home.z + Math.cos(angle) * 210 };
      const flyer = new Flyer(rocks, at, angle + Math.PI / 2, 26, WILD), who = Object.assign(fighter(flyer.state, new Mind(this.random)), { tough, bite });
      dragon.finest = finest;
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

  /** Levels of detail, for the picture. */
  update(camera: THREE.Camera, time: number): void {
    for (const { dragon, rider } of this.rivals) { dragon.update(camera, time); rider?.update(camera); }
    for (const blaze of this.burning.values()) blaze.shine();
    this.glow();
  }

  play(fire: boolean, time: number, dt: number): void {
    const { fight, session, flames, air } = this;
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
      dragon.fly(flyer.drawn, flyer.motion, passed, flyer.spin);
      r.rider?.fly(flyer.drawn, flyer.motion, passed, flyer.spin);
      dragon.object.visible = Math.hypot(flyer.drawn.x - s.position.x, flyer.drawn.y - s.position.y, flyer.drawn.z - s.position.z) < SEEN;
      dragon.object.updateMatrixWorld(true);
      dragon.socket('socket_breath_origin')?.getWorldPosition(mouth);
      Object.assign(who.mouth, { x: mouth.x, y: mouth.y, z: mouth.z });
    }
    fight.update(fire, passed);
    this.show(passed);
    session.watch(fight.locked && fight.target ? fight.target.state.position : undefined);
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

  private rivalOf(who: Fighter | undefined): Rival | undefined {
    return this.rivals.find((r) => r.who === who);
  }

  /** Turn what happened into fire, sound, blows and words. */
  private show(dt: number): void {
    const { flames, session, shown, notice } = this, fight = this.fight!, me = fight.vael;
    const carried = (f: Fighter) => ({ x: f.state.air.x + f.state.wind.x, y: f.state.air.y + f.state.wind.y, z: f.state.air.z + f.state.wind.z });
    for (const f of [me, ...fight.rivals]) {
      if (!f.blowing) continue;
      flames.jet(f, f.mouth, f.aim, carried(f), dt);
      this.scorch(f, carried(f), dt);
      if (f === me) session!.act('blow');
      this.roaring -= dt;
      if (this.roaring <= 0) {
        this.roaring = 0.32;
        audio.play('torch_whoosh', f.mouth, { speed: 0.5, gain: 1.5 });
      }
    }
    for (const blaze of this.burning.values()) blaze.burn(dt);
    for (const b of fight.bolts) flames.bolt(b, b.at, b.going, dt);
    shown.cleared -= dt; shown.staggered -= dt;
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
      } else if (n.kind === 'warn') audio.play('vael_grown_roar', n.at, { speed: 0.72, gain: 1.4 });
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
    notice.incoming = fight.rivals.some((r) => r.mind!.plan === 'warn' || (r.mind!.plan === 'breathe' && r.blowing)) || fight.bolts.some((b) => b.by !== me);
    notice.staggered = shown.staggered > 0;
    notice.cleared = shown.cleared > 0;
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
