import * as THREE from 'three/webgpu';
import type { Vec3 } from '../physics/flightModel';
import { STEPS, type Course } from '../world/fallCourse';
import type { Pool } from './pool';

/** From how many metres a fall throws off spray of its own, and from where on it does so with all its might. Further away, terrainWater.ts draws it. */
export const SPRAY_SEEN = 190, SPRAY_WHOLE = 110;
/** Pieces per second from a fall of ten metres' width: white water thrown out where it lands, veils torn off its front, drops beside it and drops at the foot. */
const BOIL = 15, VEIL = 26, FLUNG = 34, SPLASH = 30;
/** Seconds of spray that hang about already when somebody comes upon a fall all at once. */
const BEFORE = 2.6;
/** Metres to either side of the eye in which a broad fall is given spray. */
const REACH = 24;

const at = new THREE.Vector3(), way = new THREE.Vector3(), side = new THREE.Vector3();
const off = () => (Math.random() - 0.5) * 2;
const { smoothstep, lerp } = THREE.MathUtils;

/** As many falls at once, the nearest first, and from how much further away. */
export const SPRAY = { most: 2, reach: 1 };

/** The falls that throw off spray for an eye, and with how much of their might. terrainWater.ts leaves the foot of these to it. */
export function sprayed(falls: readonly Course[], eye: Vec3): { fall: Course; strength: number }[] {
  const found: { fall: Course; strength: number }[] = [];
  for (const fall of falls) {
    if (fall.half[0]! * 2 < 4) continue; // brook.ts has those
    const strength = 1 - smoothstep(distanceTo(fall, eye) / SPRAY.reach, SPRAY_WHOLE, SPRAY_SEEN);
    if (strength > 0.02) found.push({ fall, strength });
  }
  found.sort((a, b) => b.strength - a.strength).splice(SPRAY.most);
  return found;
}

/** What leaves a great waterfall on its way: it is this that makes it stand in the air, and not hang there like a curtain. */
export class FallSpray {
  private readonly near = new Map<Course, { owed: number[]; strength: number }>();

  /** One second of a fall's spray counts as four purses, which are emptied piece by piece, however long a picture takes. */
  update(pool: Pool, falls: readonly Course[], eye: Vec3, dt: number): void {
    const found = sprayed(falls, eye);
    for (const fall of this.near.keys()) if (!found.some((f) => f.fall === fall)) this.near.delete(fall);
    for (const { fall, strength } of found) {
      const known = this.near.get(fall), owed = known?.owed ?? [Math.random(), Math.random(), Math.random(), Math.random()];
      this.near.set(fall, { owed, strength });
      // Flying up to a fall lets its spray grow little by little. Whoever is suddenly there finds it in full swing
      const time = known || strength < 0.3 ? Math.min(dt, 0.25) : BEFORE, broad = Math.min((fall.half[0]! / 5) ** 0.6, 1.7) * strength * pool.share;
      const rates = [fall.arrives ? BOIL : 0, VEIL, FLUNG, fall.arrives ? SPLASH : 0];
      rates.forEach((rate, what) => {
        const pieces = owed[what]! + rate * broad * time, whole = Math.floor(pieces);
        owed[what] = pieces - whole;
        for (let k = 0; k < whole; k++) this.piece(pool, fall, what, eye, Math.random() * time);
      });
    }
  }

  private piece(pool: Pool, c: Course, what: number, eye: Vec3, before: number): void {
    side.set(-c.out.z, 0, c.out.x);
    const last = STEPS - 1, foot = c.points[last]!, whole = c.half[last]!, wide = Math.min(whole, 14);
    // Some falls are seventy metres wide. Only the part of them that lies before the eye is worth its spray
    const beside = (middle: THREE.Vector3, half: number) => THREE.MathUtils.clamp((eye.x - middle.x) * side.x + (eye.z - middle.z) * side.z, -Math.max(half - REACH, 0), Math.max(half - REACH, 0)) + off() * Math.min(half, REACH);
    if (what === 0) {
      // It strikes, and the air that it brought along drives it outwards in all directions but the cliff's
      const turn = off() * 1.25, fast = (6 + Math.random() * 9) * Math.min(wide / 7, 1.5), up = 1.5 + Math.random() ** 2 * 9;
      at.copy(foot).addScaledVector(side, beside(foot, whole * 0.8)).addScaledVector(c.out, Math.random() * wide * 0.4).setY(foot.y + 0.6);
      way.copy(c.out).multiplyScalar(Math.cos(turn) * fast).addScaledVector(side, Math.sin(turn) * fast).setY(up);
      const life = 1.8 + Math.random() * 2.2;
      if (before < life) pool.puff(at, way, { wet: c.out, soft: Math.random() < 0.6, size: wide * (0.16 + Math.random() * 0.2), grow: 3.6, life, rise: 0.7, white: 0.88, cover: 0.55, drag: 1.1, carried: 0.8 }, undefined, before);
      return;
    }
    if (what === 3) {
      const turn = off() * 1.3, fast = 4 + Math.random() * 10, up = 5 + Math.random() ** 1.5 * 11, life = Math.min(up / 5.2 + 0.3, 2.4);
      at.copy(foot).addScaledVector(side, beside(foot, whole)).addScaledVector(c.out, Math.random() * wide * 0.5).setY(foot.y + 0.4);
      way.copy(c.out).multiplyScalar(Math.cos(turn) * fast).addScaledVector(side, Math.sin(turn) * fast).setY(up);
      if (before < life) pool.drops(at, way, { wet: c.out, size: 0.9 + Math.random() * 1.3, life, cover: 0.75, fast: 14, grow: 2.2 }, before);
      return;
    }
    // Most of it leaves the water at about the height of the eye, where it can be seen
    const height = eye.y + 26 * off() + 14;
    let i = 1;
    while (i < last - 1 && c.points[i]!.y > height) i++;
    const run = i + Math.random(), k = Math.min(Math.floor(run), last - 1), f = run - k, half = lerp(c.half[k]!, c.half[k + 1]!, f), speed = lerp(c.speed[k]!, c.speed[k + 1]!, f), much = c.much[k]!;
    if (Math.random() > much + 0.25) return;
    at.lerpVectors(c.points[k]!, c.points[k + 1]!, f);
    if (what === 1) {
      const over = beside(at, half * 0.95), across = over / half;
      at.addScaledVector(side, over).addScaledVector(c.out, 0.5 + Math.random() ** 2 * Math.min(half, 9));
      way.copy(c.out).multiplyScalar(1 + Math.random() * 4).addScaledVector(side, across * 1.6).setY(-speed * (0.55 + Math.random() * 0.3));
      const life = 1.1 + Math.random() * 1.3;
      if (before < life) pool.puff(at, way, { wet: c.out, soft: true, size: Math.min(half, 9) * (0.09 + Math.random() ** 2 * 0.3), grow: 3.6, life, rise: -3, white: 0.85, cover: (0.4 + Math.random() * 0.35) * (much * 0.6 + 0.4) * (1 - 0.8 * Math.min(Math.abs(across), 1) ** 2), drag: 0.9, carried: 0.9 }, undefined, before);
      return;
    }
    const level = Math.hypot(eye.x - at.x, eye.z - at.z);
    if (Math.random() < 0.5 * (1 - smoothstep(level, 30, 75))) {
      // Whoever comes close is in the middle of it: spray that has left the fall and sinks through the air before it
      const life = 1 + Math.random() * 0.8;
      at.addScaledVector(side, beside(at, half) * 0.6).lerp(eye as THREE.Vector3, 0.2 + Math.random() * 0.6).setY(eye.y + off() * 6 + 5);
      way.copy(c.out).multiplyScalar(1.5 + Math.random() * 4).addScaledVector(side, off() * 1.5).setY(-4 - Math.random() * 4);
      if (before < life) pool.drops(at, way, { wet: c.out, size: 1.6 + Math.random() * 2.2, life, cover: 0.55, fast: 10, grow: 1.4 }, before);
      return;
    }
    // Rather off the edges, if they are near
    const free = off() * half * 1.2, over = half < REACH && Math.random() < 0.6 ? Math.sign(free) * half * (0.75 + Math.random() * 0.5) : beside(at, half * 1.1), edge = over / half;
    at.addScaledVector(side, over).addScaledVector(c.out, 0.2 + Math.random() ** 2 * Math.min(half, 12) * 0.8);
    way.copy(c.out).multiplyScalar(0.6 + Math.random() * 3.4).addScaledVector(side, edge * (0.5 + Math.random() * 2)).setY(-speed * (0.75 + Math.random() * 0.25));
    const life = 0.8 + Math.random() * 0.8;
    if (before < life) pool.drops(at, way, { wet: c.out, size: 0.7 + Math.random() * 1.6, life, cover: 0.8, fast: 24 }, before);
  }
}

/** Metres from a place to the nearest part of a fall. */
function distanceTo({ points }: Course, p: Vec3): number {
  let least = Infinity;
  for (let i = 0; i < points.length; i += 3) least = Math.min(least, Math.hypot(points[i]!.x - p.x, points[i]!.y - p.y, points[i]!.z - p.z));
  return least;
}
