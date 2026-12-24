import * as THREE from 'three/webgpu';
import type { FlightAttitude } from '../dragon/dragon';
import { steadyMotion, type FlightMotion } from '../dragon/flight';
import type { Collider } from '../physics/collider';
import { Bumper } from '../physics/contact';
import { startFlight, STEP, stepFlight, TUNING, wrap, type FlightState, type Pilot, type Vec3 } from '../physics/flightModel';

const jolt = new THREE.Vector3();
const degrees = THREE.MathUtils.RAD2DEG;

/** A dragon in flight: steps of a fixed length, and between them what to draw. The player's and its rivals all fly through this. */
export class Flyer {
  readonly state: FlightState;
  readonly bumper: Bumper;
  /** Where to draw it, and how its body moves. */
  readonly drawn: FlightAttitude = { x: 0, y: 0, z: 0, heading: 0, pitch: 0, bank: 0 };
  readonly motion: FlightMotion = steadyMotion();
  /** A full roll on top of the bank, as last drawn. */
  spin = 0;
  /** The hardest knock since the last begin(), as the change of velocity that it gave. */
  readonly knock = new THREE.Vector3();
  /** The dragon one step ago, to draw it between steps. */
  private readonly before: FlightAttitude = { x: 0, y: 0, z: 0, heading: 0, pitch: 0, bank: 0 };
  private spun = 0;
  private left = 0;
  flown = 0;

  constructor(rocks: Collider, start: Vec3, heading: number, speed: number, private readonly tuning = TUNING) {
    this.state = startFlight(start, heading, speed);
    this.bumper = new Bumper(rocks, start);
    this.remember();
  }

  /** Let a frame of time pass. Then call step() until it says that no time is left. */
  begin(passed: number): void {
    this.left += passed;
    this.knock.set(0, 0, 0);
  }

  step(wish: Pilot, wind: (at: Vec3) => Vec3, water: (x: number, z: number) => number): boolean {
    if (this.left < STEP) return false;
    const { state: s, bumper } = this;
    this.left -= STEP;
    this.flown += STEP;
    this.remember();
    const sea = water(s.position.x, s.position.z);
    stepFlight(s, wish, wind(s.position), s.position.y - sea, this.tuning);
    const { x, y, z } = s.air;
    bumper.resolve(s, sea);
    jolt.set(s.air.x - x, s.air.y - y, s.air.z - z);
    if (jolt.lengthSq() > this.knock.lengthSq()) this.knock.copy(jolt);
    return true;
  }

  /** Work out drawn, motion and spin after the last step of a frame. */
  settle(wish: Pilot, time: number, passed: number): void {
    const { state: s, before, drawn, motion } = this, k = this.left / STEP;
    const mix = (a: number, b: number) => a + (b - a) * k;
    const [oldHeading, oldPitch] = [drawn.heading, drawn.pitch];
    drawn.x = mix(before.x, s.position.x);
    drawn.y = mix(before.y, s.position.y);
    drawn.z = mix(before.z, s.position.z);
    drawn.heading = before.heading + wrap(s.heading - before.heading) * k;
    drawn.pitch = mix(before.pitch, s.pitch);
    drawn.bank = mix(before.bank, s.bank);

    motion.beat = s.beat;
    motion.effort = s.effort;
    motion.time = time;
    motion.tuck = s.tuck;
    motion.flare = s.flare;
    motion.load = s.load;
    motion.speed = s.airspeed;
    const spin = this.spun + wrap(s.spin - this.spun) * k;
    motion.bank = drawn.bank * degrees;
    motion.roll = (s.bankRate + (passed > 0 ? wrap(spin - this.spin) / passed : 0)) * degrees;
    this.spin = spin;
    motion.warp = THREE.MathUtils.clamp((s.bankAim - s.bank) / 0.7, -1, 1);
    motion.wishRoll = wish.roll;
    motion.wishPitch = wish.pitch;
    const turning = passed > 0 && this.flown > 0.1;
    motion.turnRate = turning ? (-wrap(drawn.heading - oldHeading) / passed) * degrees : 0;
    motion.climbRate = turning ? ((drawn.pitch - oldPitch) / passed) * degrees : 0;
  }

  private remember(): void {
    const { before, state: s } = this;
    before.x = s.position.x; before.y = s.position.y; before.z = s.position.z;
    before.heading = s.heading; before.pitch = s.pitch; before.bank = s.bank;
    this.spun = s.spin;
  }
}
