import * as THREE from 'three/webgpu';
import type { Rider } from '../characters/rider';
import type { Dragon, FlightAttitude } from './dragon';
import { steadyMotion } from './flight';
import { wrap } from '../physics/flightModel';

const want = new THREE.Vector3(), push = new THREE.Vector3();
const { clamp, smoothstep, RAD2DEG } = THREE.MathUtils;

/** Where a puppet should be, and how fast it should be going there. */
export interface Cue { at: THREE.Vector3; going?: THREE.Vector3; /** Heading to turn to when it hovers. */ face?: number; /** Hang on the air and keep facing that way however fast it is carried along. */ firm?: boolean; /** Most metres per second, and how sharply it may turn, in m/s². */ fast?: number; grip?: number }

/**
 * A dragon that acts instead of being flown: it goes where a scene wants it, banks into its turns, beats when it climbs and spreads its wings to hover.
 * Nothing about it can fail, which is what a scene needs and a fight does not.
 */
export class Puppet {
  readonly at = new THREE.Vector3();
  readonly going = new THREE.Vector3();
  readonly attitude: FlightAttitude = { x: 0, y: 0, z: 0, heading: 0, pitch: 0, bank: 0 };
  readonly motion = steadyMotion();
  /** A full roll on top of the bank, for joy. */
  private rolled = 1;
  private rollSide = 1;

  constructor(readonly dragon: Dragon, readonly rider?: Rider) {}

  put(at: THREE.Vector3, heading: number, speed = 24): void {
    this.at.copy(at);
    this.going.set(Math.sin(heading) * speed, 0, Math.cos(heading) * speed);
    Object.assign(this.attitude, { x: at.x, y: at.y, z: at.z, heading, pitch: 0, bank: 0 });
    Object.assign(this.motion, { beat: Math.random(), effort: 0.4, flare: 0, tuck: 0, load: 1, speed });
    this.rolled = 1;
  }

  roll(side: 1 | -1): void {
    if (this.rolled < 1) return;
    this.rolled = 0;
    this.rollSide = side;
  }

  update({ at, going, face, firm = false, fast = 48, grip = 24 }: Cue, time: number, dt: number): void {
    const { attitude: a, motion: m } = this, ease = (rate: number) => 1 - Math.exp(-rate * dt);
    want.subVectors(at, this.at).multiplyScalar(1.1);
    if (going) want.add(going);
    want.clampLength(0, fast);
    push.subVectors(want, this.going).multiplyScalar(2.6).clampLength(0, grip);
    this.going.addScaledVector(push, dt);
    this.at.addScaledVector(this.going, dt);
    const speed = this.going.length(), level = Math.hypot(this.going.x, this.going.z), hover = firm ? 1 : 1 - smoothstep(speed, 5, 15);
    const heading = level > 3 ? Math.atan2(this.going.x, this.going.z) : a.heading, aim = face === undefined ? heading : heading + wrap(face - heading) * hover;
    const turn = clamp(wrap(aim - a.heading) * 4, -1.9, 1.9);
    a.heading = wrap(a.heading + turn * dt);
    const bank = clamp(Math.atan2(-turn * Math.max(speed, 8), 9.8), -1.2, 1.2) * (1 - hover * 0.8);
    a.bank += (bank - a.bank) * ease(4);
    const climb = Math.asin(clamp(this.going.y / Math.max(speed, 1), -1, 1));
    const pitch = climb * (1 - hover) + hover * 0.5;
    const was = a.pitch;
    a.pitch += (pitch - a.pitch) * ease(3.5);
    a.x = this.at.x; a.y = this.at.y; a.z = this.at.z;
    const gains = push.dot(this.going) / Math.max(speed, 1);
    m.effort += (clamp(0.25 + climb * 1.6 + gains * 0.06 + hover, 0, 1) - m.effort) * ease(3);
    m.tuck += (smoothstep(-climb, 0.45, 0.9) * 0.8 - m.tuck) * ease(3);
    m.flare += (hover - m.flare) * ease(3.5);
    m.beat += (0.45 + 0.55 * m.effort + 0.2 * hover) * dt;
    m.time = time;
    m.speed = speed;
    m.load = clamp(1 / Math.max(Math.cos(a.bank), 0.35) + (a.pitch - was) / Math.max(dt, 1e-3) * 0.3, 0.3, 3);
    m.roll = ((bank - a.bank) * 4) * RAD2DEG * 0.5;
    m.bank = a.bank * RAD2DEG;
    m.turnRate = -turn * RAD2DEG;
    m.climbRate = dt > 0 ? ((a.pitch - was) / dt) * RAD2DEG : 0;
    let spin = 0;
    if (this.rolled < 1) {
      this.rolled = Math.min(1, this.rolled + dt / 1.15);
      const p = this.rolled;
      spin = this.rollSide * Math.PI * 2 * p * p * p * (p * (p * 6 - 15) + 10);
    }
    this.dragon.fly(a, m, dt, spin);
    this.rider?.fly(a, m, dt, spin);
  }

  draw(camera: THREE.Camera, time: number): void {
    this.dragon.update(camera, time);
    this.rider?.update(camera);
  }
}
