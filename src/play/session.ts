import * as THREE from 'three/webgpu';
import { AIR } from '../light/worldField';
import { audio } from '../audio';
import type { Rider } from '../characters/rider';
import type { Dragon } from '../dragon/dragon';
import type { Act } from '../dragon/acts';
import { Collider, type Solid } from '../physics/collider';
import { RIDDEN, idlePilot, rollOver, takeBlow, wrap, type FlightState, type Pilot, type Tuning, type Vec3 } from '../physics/flightModel';
import { JETS, stillAir, THERMALS, windAt, type Air, type Jet, type Thermal } from '../physics/wind';
import { swellHeight } from '../rendering/sea';
import { Buildings } from '../world/architecture';
import { RockLods } from '../world/terrainRocks';
import { WORLD_SIZE } from '../world/zones';
import { ChaseCamera } from './chaseCamera';
import type { FlightEffects } from './flightEffects';
import { WASH_REACH, WingWash } from '../effects/wash';
import { Flyer } from './flyer';
import type { Grapple } from './grapple';
import type { Leap } from './leap';
import type { Rail } from './rail';

/** A slow frame may advance the flight by this much at most; beyond it the game slows down instead of jumping. */
const LONGEST_FRAME = 0.1;
const START_SPEED = 21;
/** Past this distance from the middle of the world the dragon turns for home by itself. */
const EDGE = WORLD_SIZE * 0.72;

/** Everything solid in the finished world. Call once buildings stand, which is after the first drawn frame. */
export function solidsOf(world: THREE.Object3D, near?: { at: THREE.Vector3; reach: number; but: string }): Solid[] {
  const solids: Solid[] = [];
  const add = (geometry: THREE.BufferGeometry, matrix: THREE.Matrix4, moves = false) => {
    solids.push({ position: geometry.attributes.position!.array, index: geometry.index!.array, matrix: matrix.elements, moves });
  };
  world.traverse((node) => {
    if (node instanceof RockLods) {
      if (near && node.name === near.but) return;
      const { geometry } = node.solid();
      for (const { matrix, centre, radius } of node.instances) if (!near || centre.distanceTo(near.at) < radius + near.reach) add(geometry, matrix);
    } else if (!near && node instanceof Buildings) {
      for (const { geometry, matrix } of node.solids()) add(geometry, matrix);
    } else if (node instanceof THREE.Mesh && node.userData.solid) {
      node.updateWorldMatrix(true, false);
      add(node.geometry, node.matrixWorld, !!node.userData.moves);
    }
  });
  return solids;
}

/** Only the natural rock round a place, but for the formation that one stands on. */
export const gatherRock = (world: THREE.Object3D, at: THREE.Vector3, reach: number, but: string): Collider => new Collider(solidsOf(world, { at, reach, but }));

/** more: sets that the story brings along. */
export const gatherSolids = (world: THREE.Object3D, more: readonly { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }[] = []): Collider =>
  new Collider([...solidsOf(world), ...more.map(({ geometry, matrix }) => ({ position: geometry.attributes.position!.array, index: geometry.index!.array, matrix: matrix.elements }))]);

/** Every rock and building as plain triangles where they stand, nine numbers each. */
export function solidTriangles(world: THREE.Object3D): Float32Array {
  const solids = solidsOf(world).filter((s) => !s.moves), out = new Float32Array(solids.reduce((sum, s) => sum + s.index.length * 3, 0));
  let at = 0;
  for (const { position, index, matrix: m } of solids) {
    for (let i = 0; i < index.length; i++) {
      const v = index[i]! * 3, x = position[v]!, y = position[v + 1]!, z = position[v + 2]!;
      for (let k = 0; k < 3; k++) out[at++] = m[k]! * x + m[k + 4]! * y + m[k + 8]! * z + m[k + 12]!;
    }
  }
  return out;
}

/** The straightest way ahead of the camera that is open for a good while. */
function openHeading(rocks: Collider, from: Vec3, wished: number): number {
  let best = wished, furthest = -1;
  for (const turn of [0, 0.25, -0.25, 0.5, -0.5, 0.9, -0.9, 1.5, -1.5, Math.PI]) {
    const heading = wished + turn;
    const share = rocks.sweep(from, { x: from.x + Math.sin(heading) * 220, y: from.y, z: from.z + Math.cos(heading) * 220 }, 8);
    if (share >= 1) return heading;
    if (share > furthest) [best, furthest] = [heading, share];
  }
  return best;
}

export interface FlightNotice { stall: boolean; edge: boolean; crash: boolean; thermal: boolean; jet: boolean }
/** A knock into rock this hard, in m/s, counts as a crash, and is mentioned for this many seconds. */
const CRASH = 10;
const CRASH_SHOWN = 4;

const jolt = new THREE.Vector3(), towards = new THREE.Vector3();
const facing = new THREE.Quaternion(), angles = new THREE.Euler();

/** One flight, from the title screen until the player leaves it. */
export class FlightSession {
  readonly state: FlightState;
  readonly notice: FlightNotice = { stall: false, edge: false, crash: false, thermal: false, jet: false };
  readonly flyer: Flyer;
  private chase: ChaseCamera;
  /** Lets Kael jump off and be caught. Flights without one have no vault. */
  leap?: Leap | undefined;
  /** The winch's line. Flights without one cannot throw it. */
  grapple?: Grapple | undefined;
  private readonly air = stillAir();
  private readonly jets: readonly Jet[];
  private readonly thermals: readonly Thermal[];
  private readonly wish = idlePilot();
  private gusting = false;
  private sore = 0;
  private readonly wash: WingWash;
  private crashed = -Infinity;
  private impact = 0;
  /** Collisions harder than 3 m/s so far, with rock and with water, for tests. */
  readonly log = { hits: 0, wet: 0 };

  constructor(
    private readonly camera: THREE.PerspectiveCamera, private readonly dragon: Dragon, private readonly rider: Rider | undefined, private readonly rocks: Collider,
    private readonly effects: FlightEffects, private readonly calm: boolean, private readonly from?: { at: Vec3; heading: number; jets?: readonly Jet[]; thermals?: readonly Thermal[]; tuning?: Tuning; /** More wind than the world has, added to what is there. */ gale?: ((at: Vec3, air: Air) => void) | undefined },
  ) {
    const ahead = camera.getWorldDirection(new THREE.Vector3());
    const start = camera.position.clone().addScaledVector(ahead, 14);
    start.y = Math.max(start.y - 1.5, 12);
    if (from) start.set(from.at.x, from.at.y, from.at.z);
    const heading = from ? from.heading : openHeading(rocks, start, Math.atan2(ahead.x, ahead.z));
    this.jets = [...JETS, ...(from?.jets ?? [])];
    this.thermals = [...THERMALS, ...(from?.thermals ?? [])];
    this.flyer = new Flyer(rocks, start, heading, START_SPEED, from?.tuning ?? RIDDEN);
    this.state = this.flyer.state;
    // Only rock and boards give dust and straw. What the sea gives is in flightEffects.ts
    this.wash = new WingWash((p) => { const share = rocks.sweep(p, { x: p.x, y: p.y - WASH_REACH, z: p.z }, 0.05); return share < 1 ? p.y - share * WASH_REACH : undefined; });
    this.chase = new ChaseCamera(camera, rocks, { ...start, heading, pitch: 0, bank: 0 }, calm);
  }

  /** time is the world's clock, which also moves the sea. dt is the time since the last frame. */
  update(pilot: Pilot, time: number, dt: number): void {
    const { state: s, air, notice, flyer } = this, { bumper, drawn, motion } = flyer;
    const passed = Math.min(dt, LONGEST_FRAME);
    flyer.begin(passed);
    const { leap } = this, apart = leap?.away ? leap : undefined;
    this.guide(apart ? apart.alone(s, passed) : pilot, passed);
    const { wish } = this;
    if (wish.gust > 0.5 && !this.gusting && rollOver(s, (wish.roll || s.bank) < 0 ? -1 : 1)) this.dragon.act('gust');
    this.gusting = wish.gust > 0.5;
    const line = apart ? undefined : this.grapple;
    line?.aim(s, flyer.guided === undefined, passed);
    if (line?.held) wish.roll = THREE.MathUtils.clamp(wish.roll + line.side * 1.2, -1, 1);
    if (!flyer.glide(passed)) while (flyer.step(wish, (at) => { windAt(at, air, this.thermals, this.jets); this.from?.gale?.(at, air); return air.wind; }, (x, z) => swellHeight(x, z, time))) {
      line?.pull(s);
      this.impact = Math.max(this.impact, bumper.impact);
      if (bumper.impact > CRASH && !bumper.wet) this.crashed = flyer.flown;
      if (bumper.impact > 3) this.log[bumper.wet ? 'wet' : 'hits']++;
    }
    // Sliding along rock knocks on every step, so only the first and the harder ones shake the dragon
    this.sore = Math.max(0, this.sore - passed * 1.5);
    const strength = Math.min(1, flyer.knock.length() / 24) * (bumper.wet ? 0.5 : 1);
    if (strength > 0.12 && strength > this.sore + 0.1) {
      this.sore = strength;
      audio.play(bumper.wet ? 'splash' : 'knock', s.position, { gain: 0.3 + strength });
      s.stagger = Math.max(s.stagger, strength * 0.7);
      this.shaken(flyer.knock, strength);
    }
    // Braking on purpose is no reason to warn
    notice.stall = pilot.flare < 0.5 && s.stall > (notice.stall ? 0.08 : 0.25);
    notice.crash = flyer.flown - this.crashed < CRASH_SHOWN;
    notice.thermal = air.thermal > (notice.thermal ? 0.25 : 0.4);
    notice.jet = air.jet > (notice.jet ? 0.3 : 0.5);

    flyer.settle(wish, time, passed);
    const { spin } = flyer;
    this.dragon.fly(drawn, motion, passed, spin);
    this.rider?.fly(drawn, motion, passed, spin);
    audio.flight(apart?.mode === 'glide' ? apart.state : s, apart?.mode === 'glide' ? 'glider' : 'dragon');
    line?.draw();
    // Each downstroke throws air at whatever lies below
    AIR.beat(drawn, 2 + s.airspeed * 0.12 + 15 * s.effort * Math.max(0, Math.sin(s.beat * Math.PI * 2)));
    const water = (x: number, z: number) => swellHeight(x, z, time);
    if (apart) this.accompany(apart, pilot, water, time, passed);
    else this.chase.update(drawn, s, this.impact, water, time, passed);
    this.impact = 0;
    const sea = swellHeight(drawn.x, drawn.z, time);
    const tips = this.dragon.wingtips();
    this.effects.update(s, tips, drawn.y - sea, sea, this.camera.position, time, passed);
    this.wash.update(s, drawn, tips, passed);
  }

  private accompany(leap: Leap, pilot: Pilot, water: (x: number, z: number) => number, time: number, passed: number): void {
    const { state: s, flyer } = this;
    leap.watch(leap.mode === 'called' ? s.position : undefined);
    const what = leap.update(pilot, water, flyer.guided, time, passed);
    if (what === 'help' && leap.whistle()) flyer.follow(leap.rescue(s));
    if (what !== 'caught') return;
    // Caught: the weight comes down on Vael, and the view swings in behind them
    this.chase = new ChaseCamera(this.camera, this.rocks, { ...s.position, heading: s.heading, pitch: s.pitch, bank: s.bank }, this.calm);
    s.shove.y -= 3;
    this.impact = 11;
    this.dragon.act('gust');
    audio.play('wing_flare', s.position, { gain: 1.4 });
    audio.vael('joy', s.position);
  }

  /** Kael jumps off, if this flight allows it. */
  vault(): boolean {
    return !!this.leap && this.flyer.guided === undefined && this.leap.jump(this.state);
  }

  /** Kael whistles, and Vael comes. */
  whistle(): boolean {
    if (!this.leap?.whistle()) return false;
    this.flyer.follow(this.leap.rescue(this.state));
    return true;
  }

  /** Where Kael is, on Vael's back or off it. */
  get kael(): FlightState {
    return this.leap?.away ? this.leap.state : this.state;
  }

  /** What the pilot asks for, plus a strong start and a turn for home at the edge of the world. */
  private guide(pilot: Pilot, passed: number): void {
    const { wish, state: s } = this;
    Object.assign(wish, pilot);
    if (this.flyer.guided !== undefined) wish.look = undefined;
    this.chase.aim.steer(wish, s, passed, this.flyer.tuning);
    if (this.flyer.flown < 1.2) wish.beat = 1;
    const { x, z } = s.position;
    const away = Math.hypot(x, z);
    this.notice.edge = away > EDGE;
    if (away < EDGE) return;
    const off = wrap(Math.atan2(-x, -z) - s.heading);
    const pull = Math.min((away - EDGE) / 250, 1) * Math.min(Math.abs(off) / 0.6, 1);
    wish.roll = wish.roll * (1 - pull) - Math.sign(off) * pull;
  }

  /** Something strikes the dragon and pushes it by x, y, z in m/s. strength, 0..1, is how much it is shaken. */
  strike(x: number, y: number, z: number, strength: number): void {
    takeBlow(this.state, x, y, z, strength);
    this.impact = Math.max(this.impact, strength * 20);
    this.shaken(jolt.set(x, y, z), strength);
  }

  /** Fly along a rail, such as a landing. See Flyer.follow. */
  follow(way: Rail | undefined): void {
    this.flyer.follow(way);
  }

  /** Seconds left on the rail, or undefined when the pilot flies. */
  get guided(): number | undefined {
    return this.flyer.guided;
  }

  /** Keep something else in view as well. back: 0..1, how far to step back for it, for something huge. */
  watch(at: Vec3 | undefined, back = 0): void {
    this.chase.interest = at;
    this.chase.back = back;
  }

  /** Look past the dragon from so many metres to its right. */
  peer(aside: number): void {
    this.chase.aside = aside;
  }

  /** Begin a move, such as an attack. */
  act(act: Act): void {
    this.dragon.act(act);
  }

  private shaken(push: THREE.Vector3, strength: number): void {
    const { drawn, state: s } = this.flyer;
    towards.copy(push).normalize().applyQuaternion(facing.setFromEuler(angles.set(-drawn.pitch, drawn.heading, drawn.bank + s.spin, 'YXZ')).invert());
    this.dragon.hit(towards, strength);
    this.rider?.hit(towards, strength);
  }

  /** Metres of free space round the camera, up to 5, for tests. */
  clearance(p: Vec3): number {
    const contact = { distance: 5, x: 0, y: 0, z: 0 };
    return this.rocks.nearest(p, 5, contact) ? contact.distance : 5;
  }
}
