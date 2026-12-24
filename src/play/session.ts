import * as THREE from 'three/webgpu';
import type { Dragon, FlightAttitude } from '../dragon/dragon';
import type { FlightMotion } from '../dragon/flight';
import { Collider, type Solid } from '../physics/collider';
import { Bumper } from '../physics/contact';
import { idlePilot, startFlight, STEP, stepFlight, wrap, type FlightState, type Pilot, type Vec3 } from '../physics/flightModel';
import { stillAir, windAt } from '../physics/wind';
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
export function gatherSolids(world: THREE.Object3D): Collider {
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
  return new Collider(solids);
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

/** One flight, from the title screen until the player leaves it. */
export class FlightSession {
  readonly state: FlightState;
  readonly notice: FlightNotice = { stall: false, edge: false, crash: false, thermal: false, jet: false };
  private readonly bumper: Bumper;
  private readonly chase: ChaseCamera;
  private readonly air = stillAir();
  private readonly wish = idlePilot();
  /** The dragon one step ago, to draw it between steps. */
  private readonly before: FlightAttitude = { x: 0, y: 0, z: 0, heading: 0, pitch: 0, bank: 0 };
  private readonly drawn: FlightAttitude = { x: 0, y: 0, z: 0, heading: 0, pitch: 0, bank: 0 };
  private readonly motion: FlightMotion = { beat: 0, effort: 1, time: 0, tuck: 0, flare: 0, load: 1, speed: 20, roll: 0, turnRate: 0, climbRate: 0 };
  private left = 0;
  private flown = 0;
  private crashed = -Infinity;
  private impact = 0;
  /** Collisions harder than 3 m/s so far, with rock and with water, for tests. */
  readonly log = { hits: 0, wet: 0 };

  constructor(
    private readonly camera: THREE.PerspectiveCamera, private readonly dragon: Dragon, private readonly rocks: Collider,
    private readonly effects: FlightEffects, calm: boolean,
  ) {
    const ahead = camera.getWorldDirection(new THREE.Vector3());
    const start = camera.position.clone().addScaledVector(ahead, 14);
    start.y = Math.max(start.y - 1.5, 12);
    const heading = openHeading(rocks, start, Math.atan2(ahead.x, ahead.z));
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
    this.impact = 0;
    this.guide(pilot);
    while (this.left >= STEP) {
      this.left -= STEP;
      this.flown += STEP;
      this.remember();
      const water = swellHeight(s.position.x, s.position.z, time);
      windAt(s.position, air);
      stepFlight(s, this.wish, air.wind, s.position.y - water);
      this.bumper.resolve(s, water);
      this.impact = Math.max(this.impact, this.bumper.impact);
      if (this.bumper.impact > CRASH && !this.bumper.wet) this.crashed = this.flown;
      if (this.bumper.impact > 3) this.log[this.bumper.wet ? 'wet' : 'hits']++;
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
    motion.roll = s.bankRate * degrees;
    motion.turnRate = passed > 0 && this.flown > 0.1 ? (-wrap(drawn.heading - oldHeading) / passed) * degrees : 0;
    motion.climbRate = passed > 0 && this.flown > 0.1 ? ((drawn.pitch - oldPitch) / passed) * degrees : 0;
    this.dragon.fly(drawn, motion, passed);
    this.chase.update(drawn, s, this.impact, (x, z) => swellHeight(x, z, time), time, passed);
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
  }

  /** Metres of free space round the camera, up to 5, for tests. */
  clearance(p: Vec3): number {
    const contact = { distance: 5, x: 0, y: 0, z: 0 };
    return this.rocks.nearest(p, 5, contact) ? contact.distance : 5;
  }
}
