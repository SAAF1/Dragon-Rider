import { TUNING, wrap, type FlightState, type Pilot, type Tuning } from '../physics/flightModel';

/** Radians that the way ahead may lie to the side of the flyer's nose. */
const ASIDE = 1.35;
/** Seconds in which a flyer wants to have turned to where the pilot looks. */
const TURN = 0.42;
const G = 9.81;

const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));

/**
 * Where the pilot looks. The mouse turns it at once and by itself, without waiting for a heavy animal, and the flyer comes after: it banks and
 * climbs until it goes where the pilot looks. With keys or a stick it is the other way round, and the view follows the flyer.
 */
export class Aim {
  heading: number;
  /** Climb asked for, in radians above or below what the flyer does with hands off. */
  climb = 0;
  /** What the view adds to the climb. It melts away while the mouse steers. */
  private rest = 0;
  /** The mouse has the say, for each axis. */
  turning = false;
  climbing = false;

  constructor(heading: number) {
    this.heading = heading;
  }

  /** How high the view points. */
  get pitch(): number {
    return this.climb + this.rest;
  }

  /** Let the mouse, if it was moved, choose the way, and tell the flyer how to get there. Changes pilot. */
  steer(pilot: Pilot, s: FlightState, dt: number, T: Tuning = TUNING): void {
    const { look } = pilot;
    if (!look) {
      this.turning = this.climbing = false;
      return;
    }
    if (pilot.roll) this.turning = false;
    else if (look.x) this.turning = true;
    if (pilot.pitch) this.climbing = false;
    else if (look.y && !this.climbing) {
      this.climbing = true;
      // Begin with the way it flies now, so that the first touch asks for nothing else
      const now = this.pitch;
      this.climb = clamp(s.aim - T.trim, -T.dive, T.climb);
      this.rest = now - this.climb;
    }
    this.heading = wrap(this.heading + look.x);
    if (this.turning) {
      const off = clamp(wrap(this.heading - s.heading), -ASIDE, ASIDE);
      this.heading = wrap(s.heading + off);
      // The bank whose pull turns it that fast. Its roll takes a moment, so it levels out a little before it is there
      const rate = (off - s.headingRate * 0.24) / TURN;
      pilot.roll = clamp(-Math.atan((rate * Math.max(s.airspeed, 8)) / (G * (T.carve ?? 1))) / T.bank, -1, 1);
    }
    if (this.climbing) {
      this.climb = clamp(this.climb + look.y, -T.dive, T.climb);
      this.rest *= Math.exp(-1.2 * dt);
      pilot.pitch = this.climb > 0 ? this.climb / (T.climb - T.trim) : this.climb / (T.dive + T.trim);
    }
  }

  /** The view comes after the flyer, on each axis that the mouse leaves alone. */
  follow(heading: number, pitch: number, dt: number): void {
    if (!this.turning) this.heading += wrap(heading - this.heading) * (1 - Math.exp(-3.6 * dt));
    if (this.climbing) return;
    this.rest += this.climb;
    this.climb = 0;
    this.rest += (pitch * 0.75 - this.rest) * (1 - Math.exp(-3 * dt));
  }
}
