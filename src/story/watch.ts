import type { Vec3 } from '../physics/flightModel';

/** The lantern watch over the bay: lamps on the decks whose beams go to and fro. Pure numbers in metres and seconds. */
export interface Lamp {
  at: Vec3;
  /** The beam's middle goes from one of these places to the other and back in round seconds. */
  from: Vec3; to: Vec3; round: number; /** Where in its round it starts, 0..1. */ phase: number;
}
export const WATCH = {
  /** Half the beam's opening in radians, and how far it carries. */
  wide: 0.085, reach: 330,
  /** Seconds in the light until the watch is sure, and in the dark until it has forgotten. */
  sure: 2.2, forgets: 1.6,
} as const;

const apart = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** Where a beam points now. It dwells a little at each end, so that there is a moment to go. */
export function aim({ from, to, round, phase }: Lamp, time: number): Vec3 {
  const wave = Math.sin((time / round + phase) * Math.PI * 2), k = 0.5 + 0.5 * Math.sign(wave) * Math.abs(wave) ** 0.8;
  return { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, z: from.z + (to.z - from.z) * k };
}

/** Radians between the middle of a beam and somebody. */
export function off(lamp: Lamp, time: number, p: Vec3): number {
  const a = aim(lamp, time), d = apart(a, lamp.at), e = apart(p, lamp.at);
  const dot = ((a.x - lamp.at.x) * (p.x - lamp.at.x) + (a.y - lamp.at.y) * (p.y - lamp.at.y) + (a.z - lamp.at.z) * (p.z - lamp.at.z)) / Math.max(d * e, 1e-6);
  return Math.acos(Math.min(1, Math.max(-1, dot)));
}

export class Watch {
  /** 0 nobody has noticed anything, 1 the horn is blown. */
  seen = 0;
  /** The lamp whose light is on Kael, or -1. */
  by = -1;
  /** A beam passes close by. */
  near = false;

  /** clear: share of the way from one place to another that is free of rock. */
  constructor(readonly lamps: readonly Lamp[], private readonly clear: (a: Vec3, b: Vec3) => number) {}

  get caught(): boolean {
    return this.seen >= 1;
  }

  update(p: Vec3, time: number, dt: number): void {
    this.by = -1;
    this.near = false;
    this.lamps.forEach((lamp, i) => {
      if (apart(p, lamp.at) > WATCH.reach) return;
      const angle = off(lamp, time, p);
      if (angle > WATCH.wide * 2.6 || this.clear(lamp.at, p) < 1) return;
      this.near = true;
      if (angle < WATCH.wide) this.by = i;
    });
    this.seen = Math.min(1, Math.max(0, this.seen + (this.by >= 0 ? dt / WATCH.sure : -dt / WATCH.forgets)));
  }
}
