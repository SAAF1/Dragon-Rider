import type { Collider, Contact } from './collider';
import { setGroundVelocity, STEP, type FlightState, type Vec3 } from './flightModel';

/** The dragon's body as a ball. Wingtips may brush rock; the body never enters it. */
export const BODY_RADIUS = 2.2;
/** Slowest the dragon leaves a surface, so a crash always ends in flight. */
const ESCAPE_SPEED = 13;
/** A dragon that has stayed within STUCK_RANGE metres for STUCK_AFTER seconds while touching rock is put back into open air. */
const STUCK_AFTER = 4;
const STUCK_RANGE = 12;

const contact: Contact = { distance: 0, x: 0, y: 0, z: 0 };

/** Keeps the dragon out of rock and water. Holds only what it needs to notice a trapped dragon. */
export class Bumper {
  /** How hard the last step hit something, in m/s. */
  impact = 0;
  /** True while the body touches the water. */
  wet = false;
  /** How level the steepest-facing surface touched in the last step was: 1 is flat ground, 0 a wall or nothing. */
  floor = 0;
  private readonly free: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly watched: Vec3 = { x: 0, y: 0, z: 0 };
  private since = 0;
  private touching = 0;
  private clear = 0;

  constructor(private readonly rocks: Collider, start: Vec3, private readonly radius = BODY_RADIUS) {
    Object.assign(this.free, start);
    Object.assign(this.watched, start);
  }

  /** Call after each flight step. water is the height of the sea under the dragon. */
  resolve(s: FlightState, water: number): void {
    this.impact = this.floor = 0;
    const p = s.position;
    let touched = false;
    for (let pass = 0; pass < 4; pass++) {
      if (!this.rocks.nearest(p, this.radius, contact)) break;
      const out = this.radius - contact.distance + 0.001;
      p.x += contact.x * out; p.y += contact.y * out; p.z += contact.z * out;
      this.deflect(s, contact.x, contact.y, contact.z);
      this.floor = Math.max(this.floor, contact.y);
      touched = true;
    }
    this.wet = p.y < water + this.radius * 0.6;
    if (this.wet) {
      p.y = water + this.radius * 0.6;
      this.deflect(s, 0, 1, 0);
    }
    this.watch(s, touched);
  }

  /** Slide along a surface: lose the speed that went into it, keep the rest, and leave it a little. */
  private deflect(s: FlightState, nx: number, ny: number, nz: number): void {
    let x = s.air.x + s.wind.x, y = s.air.y + s.wind.y, z = s.air.z + s.wind.z;
    const into = -(x * nx + y * ny + z * nz);
    if (into <= 0) return;
    this.impact = Math.max(this.impact, into);
    const speed = Math.hypot(x, y, z);
    x += nx * into; y += ny * into; z += nz * into;
    let along = Math.hypot(x, y, z);
    if (along < speed * 0.25) {
      // Head on: glance off to the side the nose leans to, and upwards
      const fx = Math.sin(s.heading), fz = Math.cos(s.heading);
      const turn = nz * fx - nx * fz >= 0 ? 1 : -1;
      const steep = Math.abs(ny);
      x = nz * turn * (1 - steep) + fx * steep;
      y = 0.5 * (1 - steep);
      z = -nx * turn * (1 - steep) + fz * steep;
      const off = x * nx + y * ny + z * nz;
      x -= nx * off; y -= ny * off; z -= nz * off;
      along = Math.max(Math.hypot(x, y, z), 1e-6);
    }
    const kept = Math.max(Math.hypot(speed, 0) - into * 0.55, Math.min(speed, ESCAPE_SPEED)) / along;
    const bounce = Math.min(into * 0.22, 6);
    setGroundVelocity(s, x * kept + nx * bounce, y * kept + ny * bounce, z * kept + nz * bounce);
  }

  private watch(s: FlightState, touched: boolean): void {
    const p = s.position;
    this.since += STEP;
    this.clear = touched ? 0 : this.clear + STEP;
    if (touched) this.touching += STEP;
    if (Math.hypot(p.x - this.watched.x, p.y - this.watched.y, p.z - this.watched.z) > STUCK_RANGE) {
      // Remember open air, but only once well away from the last rock
      if (this.clear > 1) Object.assign(this.free, this.watched);
      this.restart(p);
    } else if (this.since > STUCK_AFTER && this.touching > 0.5) {
      Object.assign(p, this.free);
      const away = s.heading + Math.PI;
      s.heading = away;
      s.bank = s.bankRate = s.stall = 0;
      setGroundVelocity(s, Math.sin(away) * 20, 2, Math.cos(away) * 20);
      this.restart(p);
    }
  }

  private restart(p: Vec3): void {
    Object.assign(this.watched, p);
    this.since = this.touching = 0;
  }
}
