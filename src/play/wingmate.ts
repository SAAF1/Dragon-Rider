import * as THREE from 'three/webgpu';
import type { Rider } from '../characters/rider';
import { steer } from '../combat/mind';
import type { Dragon } from '../dragon/dragon';
import type { Collider } from '../physics/collider';
import { idlePilot, TUNING, type FlightState, type Tuning, type Vec3 } from '../physics/flightModel';
import { stillAir } from '../physics/wind';
import { swellHeight } from '../rendering/sea';
import { Flyer } from './flyer';

/** Where to fly, and how fast. */
export interface Course { to: Vec3; pace: number }
/** They must be able to catch up with anyone, however late they are. */
const EAGER: Tuning = { ...TUNING, thrust: 19, thrustEnds: 78, bank: (70 * Math.PI) / 180 };
const way = { x: 0, y: 0, z: 0 };

/** Another dragon and its rider in the air. It flies by the same rules as the player's, after a point that a scene moves. */
export class Wingmate {
  flyer?: Flyer | undefined;
  private readonly pilot = idlePilot();
  private readonly air = stillAir();

  constructor(readonly dragon: Dragon, readonly rider: Rider | undefined, private readonly rocks: Collider) {
    dragon.object.visible = false;
  }

  get state(): FlightState | undefined {
    return this.flyer?.state;
  }

  launch(at: Vec3, heading: number, speed = 26): void {
    this.flyer = new Flyer(this.rocks, at, heading, speed, EAGER);
    if (this.rider) this.rider.object.visible = true;
  }

  land(): void {
    this.flyer = undefined;
    this.dragon.hide();
  }

  /** Beside another flyer: metres to its right, up, and ahead. Meant for every frame. */
  beside(lead: FlightState, right: number, up: number, ahead: number): Course {
    const { position: p, heading: h } = lead, [sin, cos] = [Math.sin(h), Math.cos(h)], v = { x: lead.air.x + lead.wind.x, y: lead.air.y + lead.wind.y, z: lead.air.z + lead.wind.z };
    const s = this.flyer!.state.position, slot = { x: p.x - cos * right + sin * ahead, y: p.y + up, z: p.z + sin * right + cos * ahead };
    // Aim ahead of the place itself, or a late one would weave about for ever. Those who are behind hurry
    const late = (slot.x - s.x) * sin + (slot.z - s.z) * cos;
    return { to: { x: slot.x + v.x * 1.3, y: slot.y + v.y * 0.9, z: slot.z + v.z * 1.3 }, pace: Math.max(14, lead.airspeed + Math.max(-16, Math.min(26, late * 0.7))) };
  }

  update(course: Course | undefined, dt: number, time: number): void {
    const { flyer, dragon, rider, pilot } = this;
    if (!flyer) return;
    const { position: p } = flyer.state;
    if (course) {
      way.x = course.to.x - p.x; way.y = course.to.y - p.y; way.z = course.to.z - p.z;
      steer(flyer.state, way, course.pace, pilot);
    } else Object.assign(pilot, idlePilot());
    flyer.begin(dt);
    if (!flyer.glide(dt)) while (flyer.step(pilot, () => this.air.wind, (x, z) => swellHeight(x, z, time))) { /* the whole frame */ }
    flyer.settle(pilot, time, dt);
    dragon.fly(flyer.drawn, flyer.motion, dt, flyer.spin);
    rider?.fly(flyer.drawn, flyer.motion, dt, flyer.spin);
  }

  /** Levels of detail, for the picture. */
  draw(camera: THREE.Camera, time: number): void {
    if (!this.dragon.object.visible) return;
    this.dragon.update(camera, time);
    if (this.flyer) this.rider?.update(camera);
  }
}
