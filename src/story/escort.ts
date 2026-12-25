import type { Vec3 } from '../physics/flightModel';

/**
 * Glimmer-Rays that rise out of the clouds on Vael's first climb. They come up in threes, a little to one side of the way ahead, and whoever flies
 * close takes them along. Once all have come they turn a wheel round Vael. Nothing is lost by passing them by.
 */
export const ESCORT = {
  pods: 3, each: 3,
  /** How far ahead of Vael a pod comes up, how far to the side of the way, how far below it starts, in metres, and how fast it flies along beside Vael's own speed. */
  ahead: 330, aside: 58, below: 70, pace: 0.45,
  /** Vael takes along whatever is this near. */
  meets: 42,
  /** Shares of the climb at which the pods come up. */
  at: [0.04, 0.24, 0.44],
  /** Seconds that the wheel lasts, how wide it is, and seconds for one turn. */
  wheel: 9, wide: 17, turn: 5,
} as const;

export type RayMood = 'deep' | 'rising' | 'joined' | 'leaving' | 'gone';
export interface EscortRay { x: number; y: number; z: number; vx: number; vy: number; vz: number; mood: RayMood; since: number; beat: number }
/** Where Vael is as drawn, and which way they look. */
export interface Led { position: Vec3; heading: number }

const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

export class Escort {
  readonly rays: EscortRay[] = Array.from({ length: ESCORT.pods * ESCORT.each }, (_, i) => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mood: 'deep', since: 0, beat: i * 2.1 }));
  /** Pods that have come along. */
  met = 0;
  /** Seconds since the last pod came. */
  private round = 0;
  private readonly way: Vec3[] = [];
  private last?: Vec3;
  /** Vael's way over the ground, evened out over a few frames. */
  private readonly v: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly far: number;

  constructor(from: Vec3, private readonly to: Vec3) {
    this.far = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
  }

  /** The pod that Vael may still meet. */
  get next(): Vec3 | undefined {
    const ray = this.rays.find((r) => r.mood === 'rising');
    return ray && { x: ray.x, y: ray.y, z: ray.z };
  }

  /** Those that fly along go their own way. */
  leave(): void {
    for (const r of this.rays) if (r.mood === 'joined' || r.mood === 'rising') this.turn(r, 'leaving');
  }

  /** Returns how many pods have come along in this step. */
  update(dt: number, { position: p, heading }: Led): number {
    const { v } = this, was = this.last ?? p, even = ease(12, dt);
    if (dt > 0) for (const axis of ['x', 'y', 'z'] as const) v[axis] += ((p[axis] - was[axis]) / dt - v[axis]) * even;
    this.last = { x: p.x, y: p.y, z: p.z };
    const before = this.met, { to } = this, { pods, each, aside, below, pace } = ESCORT, speed = pace * Math.hypot(v.x, v.y, v.z);
    const dx = to.x - p.x, dy = to.y - p.y, dz = to.z - p.z, left = Math.hypot(dx, dy, dz);
    const right = { x: -Math.cos(heading), z: Math.sin(heading) }, front = { x: Math.sin(heading), z: Math.cos(heading) };
    this.round += dt;
    for (let pod = 0; pod < pods; pod++) {
      const mine = this.rays.slice(pod * each, (pod + 1) * each), lead = mine[0]!;
      if (lead.mood === 'deep' && 1 - left / this.far > ESCORT.at[pod]! && left > ESCORT.ahead + 100) {
        const way = this.way[pod] = { x: dx / left, y: dy / left, z: dz / left }, level = Math.hypot(way.x, way.z) || 1;
        const side = pod % 2 ? -1 : 1, sx = (-way.z / level) * side, sz = (way.x / level) * side;
        mine.forEach((r, i) => {
          this.turn(r, 'rising');
          const out = aside + (i - 1) * 9, on = ESCORT.ahead + (i === 1 ? 12 : 0);
          r.x = p.x + way.x * on + sx * out;
          r.y = p.y + way.y * on - below;
          r.z = p.z + way.z * on + sz * out;
        });
      }
      if (lead.mood !== 'rising') continue;
      if (mine.some((r) => Math.hypot(r.x - p.x, r.y - p.y, r.z - p.z) < ESCORT.meets)) {
        this.met++;
        this.round = 0;
        for (const r of mine) this.turn(r, 'joined');
      } else if (this.behind(pod, lead, p) > 30) for (const r of mine) this.turn(r, 'leaving');
    }
    // The wheel opens and closes again
    const all = this.met === pods ? Math.min(1, Math.max(0, this.round - 1.5) / 1.5) * Math.min(1, Math.max(0, ESCORT.wheel - this.round) / 1.5) : 0;
    this.rays.forEach((r, i) => {
      if (r.mood === 'deep' || r.mood === 'gone') return;
      r.since += dt;
      if (r.mood === 'rising') {
        const way = this.way[Math.floor(i / each)]!, up = (below / 3) * Math.exp(-r.since / 3);
        r.vx = way.x * speed;
        r.vy = way.y * speed + up;
        r.vz = way.z * speed;
      } else if (r.mood === 'joined') {
        // In a loose wedge that spreads from Vael's shoulders forwards, where whoever rides can see them
        const side = i % 2 ? -1 : 1, rank = Math.floor(i / 2), a = (i / this.rays.length + this.round / ESCORT.turn) * Math.PI * 2;
        const drift = Math.sin(r.since * 0.7 + r.beat) * 1.6;
        const out = side * (13 + rank * 5) * (1 - all) + Math.cos(a) * ESCORT.wide * all + drift * (1 - all);
        const up = (2 + Math.sin(r.since * 0.9 + r.beat) * 2.2 + rank * 0.8) * (1 - all) + Math.sin(a) * ESCORT.wide * all;
        const on = (8 + rank * 7) * (1 - all) + 12 * all;
        const gx = p.x + right.x * out + front.x * on - r.x, gy = p.y + up + (v.y / (Math.hypot(v.x, v.z) || 1)) * on - r.y, gz = p.z + right.z * out + front.z * on - r.z;
        // They close in gently however fast Vael goes, for they are carried by the same wind
        const pull = 1.1 + Math.min(r.since, 2) * 0.7, gap = Math.hypot(gx, gy, gz), reach = Math.min(gap * pull, 32) / Math.max(gap, 0.01), k = ease(5, dt);
        r.vx += (v.x + gx * reach - r.vx) * k;
        r.vy += (v.y + gy * reach - r.vy) * k;
        r.vz += (v.z + gz * reach - r.vz) * k;
      } else {
        // Up and outwards, each a little differently
        const a = heading + (i % 2 ? -1 : 1) * (0.5 + 0.12 * i), k = ease(0.8, dt);
        r.vx += (Math.sin(a) * 42 - r.vx) * k;
        r.vy += (13 + i - r.vy) * k;
        r.vz += (Math.cos(a) * 42 - r.vz) * k;
        if (r.since > 14) this.turn(r, 'gone');
      }
      r.x += r.vx * dt;
      r.y += r.vy * dt;
      r.z += r.vz * dt;
      r.beat += dt * (r.mood === 'rising' ? 3.2 : 2.2);
    });
    return this.met - before;
  }

  /** How far Vael is past a pod on its way. Turning round for it is no use: the wind is stronger than wings. */
  private behind(pod: number, ray: Vec3, p: Vec3): number {
    const way = this.way[pod]!;
    return (p.x - ray.x) * way.x + (p.y - ray.y) * way.y + (p.z - ray.z) * way.z;
  }

  private turn(ray: EscortRay, mood: RayMood): void {
    ray.mood = mood;
    ray.since = 0;
  }
}
