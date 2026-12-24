import * as THREE from 'three/webgpu';
import { AIR } from '../light/worldField';
import { audio } from '../audio';
import type { Rider } from '../characters/rider';
import type { Dragon, FlightAttitude } from '../dragon/dragon';
import type { Act } from '../dragon/acts';
import { steadyMotion } from '../dragon/flight';
import { Collider, type Solid } from '../physics/collider';
import { Bumper } from '../physics/contact';
import { idlePilot, rollOver, startFlight, STEP, stepFlight, takeBlow, wrap, type FlightState, type Pilot, type Vec3 } from '../physics/flightModel';
import { JETS, stillAir, THERMALS, windAt, type Jet } from '../physics/wind';
import { swellHeight } from '../rendering/sea';
import { Buildings } from '../world/architecture';
import { RockLods } from '../world/terrainRocks';
import { WORLD_SIZE } from '../world/zones';
import { ChaseCamera } from './chaseCamera';
import type { FlightEffects } from './flightEffects';

/** A slow frame may advance the flight by this much at most; beyond it the game slows down instead of jumping. */
const LONGEST_FRAME = 0.1;
const START_SPEED = 21;
/** Past this distance from the middle of the world the dragon turns for home by itself. */
const EDGE = WORLD_SIZE * 0.72;

/** Everything solid in the finished world. Call once buildings stand, which is after the first drawn frame. */
function solidsOf(world: THREE.Object3D): Solid[] {
  const solids: Solid[] = [];
  const add = (geometry: THREE.BufferGeometry, matrix: THREE.Matrix4) => {
    solids.push({ position: geometry.attributes.position!.array, index: geometry.index!.array, matrix: matrix.elements });
  };
  world.traverse((node) => {
    if (node instanceof RockLods) {
      const { geometry } = node.solid();
      for (const { matrix } of node.instances) add(geometry, matrix);
    } else if (node instanceof Buildings) {
      for (const { geometry, matrix } of node.solids()) add(geometry, matrix);
    }
  });
  return solids;
}

/** more: sets that the story brings along. */
export const gatherSolids = (world: THREE.Object3D, more: readonly { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }[] = []): Collider =>
  new Collider([...solidsOf(world), ...more.map(({ geometry, matrix }) => ({ position: geometry.attributes.position!.array, index: geometry.index!.array, matrix: matrix.elements }))]);

/** Every rock and building as plain triangles where they stand, nine numbers each. */
export function solidTriangles(world: THREE.Object3D): Float32Array {
  const solids = solidsOf(world), out = new Float32Array(solids.reduce((sum, s) => sum + s.index.length * 3, 0));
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
  private readonly bumper: Bumper;
  private readonly chase: ChaseCamera;
  private readonly air = stillAir();
  private readonly jets: readonly Jet[];
  private readonly wish = idlePilot();
  /** The dragon one step ago, to draw it between steps. */
  private readonly before: FlightAttitude = { x: 0, y: 0, z: 0, heading: 0, pitch: 0, bank: 0 };
  private readonly drawn: FlightAttitude = { x: 0, y: 0, z: 0, heading: 0, pitch: 0, bank: 0 };
  private readonly motion = steadyMotion();
  /** The full roll one step ago, and as last drawn. */
  private spun = 0;
  private lastSpin = 0;
  private gusting = false;
  /** The hardest knock since the last frame, as the change of velocity that it gave. */
  private readonly knock = new THREE.Vector3();
  private sore = 0;
  private left = 0;
  private flown = 0;
  private crashed = -Infinity;
  private impact = 0;
  /** Collisions harder than 3 m/s so far, with rock and with water, for tests. */
  readonly log = { hits: 0, wet: 0 };

  constructor(
    private readonly camera: THREE.PerspectiveCamera, private readonly dragon: Dragon, private readonly rider: Rider | undefined, private readonly rocks: Collider,
    private readonly effects: FlightEffects, calm: boolean, from?: { at: Vec3; heading: number; jets?: readonly Jet[] },
  ) {
    const ahead = camera.getWorldDirection(new THREE.Vector3());
    const start = camera.position.clone().addScaledVector(ahead, 14);
    start.y = Math.max(start.y - 1.5, 12);
    if (from) start.set(from.at.x, from.at.y, from.at.z);
    const heading = from ? from.heading : openHeading(rocks, start, Math.atan2(ahead.x, ahead.z));
    this.jets = [...JETS, ...(from?.jets ?? [])];
    this.state = startFlight(start, heading, START_SPEED);
    this.remember();
    this.bumper = new Bumper(rocks, start);
    this.chase = new ChaseCamera(camera, rocks, { ...start, heading, pitch: 0, bank: 0 }, calm);
  }

  /** time is the world's clock, which also moves the sea. dt is the time since the last frame. */
  update(pilot: Pilot, time: number, dt: number): void {
    const { state: s, air, notice, drawn, before, motion } = this;
    const passed = Math.min(dt, LONGEST_FRAME);
    this.left += passed;
    this.knock.set(0, 0, 0);
    this.guide(pilot);
    const { wish } = this;
    if (wish.gust > 0.5 && !this.gusting && rollOver(s, (wish.roll || s.bank) < 0 ? -1 : 1)) this.dragon.act('gust');
    this.gusting = wish.gust > 0.5;
    while (this.left >= STEP) {
      this.left -= STEP;
      this.flown += STEP;
      this.remember();
      const water = swellHeight(s.position.x, s.position.z, time);
      windAt(s.position, air, THERMALS, this.jets);
      stepFlight(s, this.wish, air.wind, s.position.y - water);
      const { x, y, z } = s.air;
      this.bumper.resolve(s, water);
      jolt.set(s.air.x - x, s.air.y - y, s.air.z - z);
      if (jolt.lengthSq() > this.knock.lengthSq()) this.knock.copy(jolt);
      this.impact = Math.max(this.impact, this.bumper.impact);
      if (this.bumper.impact > CRASH && !this.bumper.wet) this.crashed = this.flown;
      if (this.bumper.impact > 3) this.log[this.bumper.wet ? 'wet' : 'hits']++;
    }
    // Sliding along rock knocks on every step, so only the first and the harder ones shake the dragon
    this.sore = Math.max(0, this.sore - passed * 1.5);
    const strength = Math.min(1, this.knock.length() / 24) * (this.bumper.wet ? 0.5 : 1);
    if (strength > 0.12 && strength > this.sore + 0.1) {
      this.sore = strength;
      s.stagger = Math.max(s.stagger, strength * 0.7);
      this.shaken(this.knock, strength);
    }
    // Braking on purpose is no reason to warn
    notice.stall = pilot.flare < 0.5 && s.stall > (notice.stall ? 0.08 : 0.25);
    notice.crash = this.flown - this.crashed < CRASH_SHOWN;
    notice.thermal = air.thermal > (notice.thermal ? 0.25 : 0.4);
    notice.jet = air.jet > (notice.jet ? 0.3 : 0.5);

    const k = this.left / STEP;
    const mix = (a: number, b: number) => a + (b - a) * k;
    const [oldHeading, oldPitch] = [drawn.heading, drawn.pitch];
    drawn.x = mix(before.x, s.position.x);
    drawn.y = mix(before.y, s.position.y);
    drawn.z = mix(before.z, s.position.z);
    drawn.heading = before.heading + wrap(s.heading - before.heading) * k;
    drawn.pitch = mix(before.pitch, s.pitch);
    drawn.bank = mix(before.bank, s.bank);

    const degrees = THREE.MathUtils.RAD2DEG;
    motion.beat = s.beat;
    motion.effort = s.effort;
    motion.time = time;
    motion.tuck = s.tuck;
    motion.flare = s.flare;
    motion.load = s.load;
    motion.speed = s.airspeed;
    const spin = this.spun + wrap(s.spin - this.spun) * k;
    motion.bank = drawn.bank * degrees;
    motion.roll = (s.bankRate + (passed > 0 ? wrap(spin - this.lastSpin) / passed : 0)) * degrees;
    this.lastSpin = spin;
    motion.warp = THREE.MathUtils.clamp((s.bankAim - s.bank) / 0.7, -1, 1);
    motion.wishRoll = wish.roll;
    motion.wishPitch = wish.pitch;
    motion.turnRate = passed > 0 && this.flown > 0.1 ? (-wrap(drawn.heading - oldHeading) / passed) * degrees : 0;
    motion.climbRate = passed > 0 && this.flown > 0.1 ? ((drawn.pitch - oldPitch) / passed) * degrees : 0;
    this.dragon.fly(drawn, motion, passed, spin);
    this.rider?.fly(drawn, motion, passed, spin);
    audio.flight(s);
    // Each downstroke throws air at whatever lies below
    AIR.beat(drawn, 2 + s.airspeed * 0.12 + 15 * s.effort * Math.max(0, Math.sin(s.beat * Math.PI * 2)));
    this.chase.update(drawn, s, this.impact, (x, z) => swellHeight(x, z, time), time, passed);
    this.impact = 0;
    const sea = swellHeight(drawn.x, drawn.z, time);
    this.effects.update(s, this.dragon.wingtips(), drawn.y - sea, sea, this.camera.position, time, passed);
  }

  /** What the pilot asks for, plus a strong start and a turn for home at the edge of the world. */
  private guide(pilot: Pilot): void {
    const { wish, state: s } = this;
    Object.assign(wish, pilot);
    if (this.flown < 1.2) wish.beat = 1;
    const { x, z } = s.position;
    const away = Math.hypot(x, z);
    this.notice.edge = away > EDGE;
    if (away < EDGE) return;
    const off = wrap(Math.atan2(-x, -z) - s.heading);
    const pull = Math.min((away - EDGE) / 250, 1) * Math.min(Math.abs(off) / 0.6, 1);
    wish.roll = wish.roll * (1 - pull) - Math.sign(off) * pull;
  }

  private remember(): void {
    const { before, state: s } = this;
    before.x = s.position.x; before.y = s.position.y; before.z = s.position.z;
    before.heading = s.heading; before.pitch = s.pitch; before.bank = s.bank;
    this.spun = s.spin;
  }

  /** Something strikes the dragon and pushes it by x, y, z in m/s. strength, 0..1, is how much it is shaken. */
  strike(x: number, y: number, z: number, strength: number): void {
    takeBlow(this.state, x, y, z, strength);
    this.impact = Math.max(this.impact, strength * 20);
    this.shaken(jolt.set(x, y, z), strength);
  }

  /** Begin a move, such as an attack. */
  act(act: Act): void {
    this.dragon.act(act);
  }

  private shaken(push: THREE.Vector3, strength: number): void {
    const { drawn, state: s } = this;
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
