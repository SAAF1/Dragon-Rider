import * as THREE from 'three/webgpu';
import type { FlightAttitude } from '../dragon/dragon';
import { steadyMotion, type FlightMotion } from '../dragon/flight';
import type { Collider } from '../physics/collider';
import { Bumper } from '../physics/contact';
import { motionOn, type Rail } from './rail';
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
  /** The wingbeat one step ago. */
  private beaten = 0;
  private left = 0;
  flown = 0;

  constructor(rocks: Collider, start: Vec3, heading: number, speed: number, readonly tuning = TUNING) {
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

  private rail?: { way: Rail; t: number } | undefined;

  /** Fly along a rail from now on, or let go of it. It ends by itself, and flight goes on from there. */
  follow(way: Rail | undefined): void {
    this.rail = way && { way, t: 0 };
  }

  /** Seconds left on the rail, or undefined when flying freely. */
  get guided(): number | undefined {
    return this.rail && this.rail.way.seconds - this.rail.t;
  }

  /** Move along the rail for a frame instead of step(). False when there is none. */
  glide(passed: number): boolean {
    const { rail, state: s } = this;
    if (!rail) return false;
    rail.t += passed;
    this.left = 0;
    this.flown += passed;
    const { way, t } = rail, { v, a } = motionOn(way, Math.min(t, way.seconds)), flat = Math.hypot(v.x, v.z), speed = Math.hypot(flat, v.y);
    Object.assign(s.position, way.at(Math.min(t, way.seconds)));
    s.air.x = v.x - s.wind.x; s.air.y = v.y - s.wind.y; s.air.z = v.z - s.wind.z;
    s.airspeed = speed;
    const near = (rate: number) => 1 - Math.exp(-rate * passed), ease = (now: number, goal: number, rate: number) => now + (goal - now) * near(rate);
    s.tuck = ease(s.tuck, way.tuck?.(t) ?? 0, 7); s.flare = ease(s.flare, way.flare?.(t) ?? 0, 7);
    s.effort = ease(s.effort, way.effort?.(t) ?? 0.4, 5);
    s.beat += (0.5 + 0.7 * s.effort) * passed;
    // It leans until the pull of the turn runs down through its body
    const aside = flat > 1 ? (-Math.cos(s.heading) * a.x + Math.sin(s.heading) * a.z) : 0;
    const bank = Math.max(-1.2, Math.min(1.2, Math.atan2(aside, 9.81 + Math.max(a.y, -5))));
    const was = s.bank;
    s.bankAim = bank;
    s.bank = ease(s.bank, bank, 6);
    s.bankRate = passed > 0 ? (s.bank - was) / passed : 0;
    const slow = 1 - Math.min(flat / 7, 1), course = flat > 0.5 ? Math.atan2(v.x, v.z) : s.heading;
    let turn = wrap(course - s.heading);
    // Slow and with a way to face, it drifts backwards without turning round
    if (way.facing !== undefined) turn = turn * (1 - slow) * (1 - Math.max(-Math.cos(turn), 0) * Math.min(slow * 12, 1)) + wrap(way.facing - s.heading) * slow;
    s.heading += turn * near(9);
    s.pitch = ease(s.pitch, speed > 1 ? Math.asin(Math.max(-1, Math.min(1, v.y / speed))) * (1 - s.flare) + s.flare * 0.42 * Math.min(speed / 9, 1) : 0, 8);
    s.aim = s.pitch;
    s.load = Math.min(3.4, Math.hypot(a.x, a.y + 9.81, a.z) / 9.81);
    s.stall = 0;
    this.remember();
    if (t >= way.seconds) this.rail = undefined;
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

    motion.beat = mix(this.beaten, s.beat);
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
    this.beaten = this.state.beat;
    const { before, state: s } = this;
    before.x = s.position.x; before.y = s.position.y; before.z = s.position.z;
    before.heading = s.heading; before.pitch = s.pitch; before.bank = s.bank;
    this.spun = s.spin;
  }
}

/**
 * Do something while the state of these flyers says where they are drawn. Physics moves in steps of a fixed length, so a camera that
 * followed the state itself would stand still for a frame now and then, and in every other one when time runs slowly.
 */
export function asDrawn<T>(flyers: readonly (Flyer | undefined)[], look: () => T): T {
  const kept = flyers.map((f) => f && { s: f.state, x: f.state.position.x, y: f.state.position.y, z: f.state.position.z, heading: f.state.heading, drawn: f.drawn });
  for (const k of kept) if (k) { Object.assign(k.s.position, { x: k.drawn.x, y: k.drawn.y, z: k.drawn.z }); k.s.heading = k.drawn.heading; }
  try {
    return look();
  } finally {
    for (const k of kept) if (k) { Object.assign(k.s.position, { x: k.x, y: k.y, z: k.z }); k.s.heading = k.heading; }
  }
}
