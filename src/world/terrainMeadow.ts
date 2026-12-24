import * as THREE from 'three/webgpu';
import { rng } from './noise';
import { CLOSE_ROCK_BELOW, reliefOf } from './closeRock';
import type { RockInstance } from './terrainRocks';

const CELL = 4;
const STOREY = 12;
/** Ground steeper than this grows nothing but moss. The y of its normal. */
const STEEPEST = 0.6;
/** Numbers kept per triangle: three corners, its flat normal, the y of the smooth normal at each corner, and whether close rock grows over it. */
const STRIDE = 16;

/** A few square metres of level ground, and what is scattered on it. */
export interface Cell {
  centre: THREE.Vector3;
  radius: number;
  area: number;
  triangles: Float32Array;
  /** Running total of area, for picking an even spread of places. */
  areas: Float32Array;
  seed: number;
  /** 1 in a hollow that never dries, where moss and ferns grow and grass hardly does. */
  damp: number;
  /** How far the close-up rock may stand out here. See closeRock.ts. */
  relief: number;
  /** Points along the foot of whatever rises out of this ground, and along the brink where it drops away: x, y, z of each. */
  feet: Float32Array;
  brinks: Float32Array;
  scattered: (Float32Array | undefined)[];
}

/** Numbers per scattered thing: x, y, z, rank + seed, slope x, slope z, smooth normal y, and how well it does there. */
export const SPOT = 8;

/** A box that nothing may grow in, such as a house. round: only the round of it seen from above, with a ragged edge. */
export interface Footprint { inverse: THREE.Matrix4; low: THREE.Vector3; high: THREE.Vector3; round?: boolean }

/** How far the close-up rock stands out from the coarse one at a place on a slope, given its flat normal and the y of its smooth one. */
export type Lift = (x: number, y: number, z: number, nx: number, nz: number, up: number, relief: number, blocked: readonly Footprint[]) => number;

/** A corner: x, y, z, and the y of its smooth normal. */
type Corner = [number, number, number, number];

/** How near a place must be to a wall to be in its lee, in metres. */
const LEE = 1.7;

/** The points within reach of a cell. */
function gather(plots: Map<string, number[]>, box: THREE.Box3): Float32Array {
  const out: number[] = [], [low, high] = [box.min, box.max];
  for (let u = Math.floor((low.x - LEE) / CELL); u <= Math.floor((high.x + LEE) / CELL); u++) {
    for (let w = Math.floor((low.z - LEE) / CELL); w <= Math.floor((high.z + LEE) / CELL); w++) {
      const plot = plots.get(`${u},${w}`) ?? [];
      for (let i = 0; i < plot.length; i += 3) if (plot[i + 1]! > low.y - 0.6 && plot[i + 1]! < high.y + 0.6) out.push(plot[i]!, plot[i + 1]!, plot[i + 2]!);
    }
  }
  return new Float32Array(out);
}

/** How close a place lies to the foot of a wall or stone: 1 right against it, 0 out in the open. */
export function lee({ feet }: Cell, x: number, y: number, z: number): number {
  let near = LEE;
  for (let i = 0; i < feet.length; i += 3) if (Math.abs(feet[i + 1]! - y) < 0.7) near = Math.min(near, Math.hypot(feet[i]! - x, feet[i + 2]! - z));
  return 1 - near / LEE;
}

/** File a triangle under its cell. Flat ground has triangles far larger than a cell, so those are halved first. */
function split(a: Corner, b: Corner, c: Corner, flat: THREE.Vector3, bins: Map<string, number[]>, covered: number): void {
  const across = (p: Corner, q: Corner) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
  const [ab, bc, ca] = [across(a, b), across(b, c), across(c, a)];
  if (Math.max(ab, bc, ca) > CELL * CELL) {
    if (bc >= ab && bc >= ca) return split(b, c, a, flat, bins, covered);
    if (ca >= ab && ca >= bc) return split(c, a, b, flat, bins, covered);
    const m = a.map((v, i) => (v + b[i]!) / 2) as Corner;
    split(a, m, c, flat, bins, covered);
    split(m, b, c, flat, bins, covered);
    return;
  }
  const key = [0, 1, 2].map((k) => Math.floor((a[k]! + b[k]! + c[k]!) / 3 / (k === 1 ? STOREY : CELL))).join();
  let bin = bins.get(key);
  if (!bin) bins.set(key, bin = []);
  bin.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], ...flat, a[3], b[3], c[3], covered);
}

/** The level ground of one copy of a rock, cut into cells. */
export function meadowCells(geometry: THREE.BufferGeometry, rock: RockInstance): Cell[] {
  const position = geometry.getAttribute('position'), normal = geometry.getAttribute('normal'), index = geometry.getIndex()!, tint = geometry.getAttribute('color') as THREE.BufferAttribute | undefined;
  const turn = new THREE.Matrix3().getNormalMatrix(rock.matrix);
  const count = position.count;
  const points = new Float32Array(count * 3), ups = new Float32Array(count);
  let soaked = 0;
  for (let i = 0; tint && i < count; i++) soaked = Math.max(soaked, tint.getZ(i));
  const p = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    p.fromBufferAttribute(position, i).applyMatrix4(rock.matrix).toArray(points, i * 3);
    ups[i] = p.fromBufferAttribute(normal, i).applyMatrix3(turn).normalize().y;
  }
  const bins = new Map<string, number[]>(), feet = new Map<string, number[]>(), brinks = new Map<string, number[]>();
  const mark = (plots: Map<string, number[]>, i: number, j: number) => {
    const long = Math.hypot(points[i * 3]! - points[j * 3]!, points[i * 3 + 1]! - points[j * 3 + 1]!, points[i * 3 + 2]! - points[j * 3 + 2]!), n = Math.min(Math.ceil(long / 0.6), 12);
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n, [x, y, z] = [0, 1, 2].map((m) => points[i * 3 + m]! * (1 - t) + points[j * 3 + m]! * t) as [number, number, number];
      const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`, plot = plots.get(key);
      if (plot) plot.push(x, y, z);
      else plots.set(key, [x, y, z]);
    }
  };
  const [a, b, c, n] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < index.count; i += 3) {
    const [ia, ib, ic] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    const slope = ups[ia]! + ups[ib]! + ups[ic]!;
    if (slope < 1.6 && slope > -0.6) {
      const [low, middle, high] = [ia, ib, ic].sort((p, q) => points[p * 3 + 1]! - points[q * 3 + 1]!) as [number, number, number];
      const tall = points[high * 3 + 1]! - points[low * 3 + 1]!;
      if (tall > 0.07) {
        // An edge counts only where the triangle leaves it, upwards for a foot and downwards for a brink
        if (points[middle * 3 + 1]! - points[low * 3 + 1]! < tall * 0.5) mark(feet, low, middle);
        if (points[high * 3 + 1]! - points[middle * 3 + 1]! < tall * 0.5) mark(brinks, middle, high);
      }
    }
    if (slope < STEEPEST * 3) continue;
    a.fromArray(points, ia * 3);
    b.fromArray(points, ib * 3);
    c.fromArray(points, ic * 3);
    n.copy(b).sub(a).cross(p.copy(c).sub(a));
    const area = n.length() / 2;
    if (area < 1e-4 || a.y < 6) continue;
    n.divideScalar(area * 2);
    if (n.y < STEEPEST) continue;
    split([a.x, a.y, a.z, ups[ia]!], [b.x, b.y, b.z, ups[ib]!], [c.x, c.y, c.z, ups[ic]!], n, bins, +(Math.min(ups[ia]!, ups[ib]!, ups[ic]!) <= CLOSE_ROCK_BELOW));
  }
  const box = new THREE.Box3();
  return [...bins].map(([key, bin]) => {
    const triangles = new Float32Array(bin), areas = new Float32Array(bin.length / STRIDE);
    box.makeEmpty();
    let total = 0;
    for (let t = 0; t < areas.length; t++) {
      for (const [v, k] of [[a, 0], [b, 3], [c, 6]] as const) box.expandByPoint(v.fromArray(triangles, t * STRIDE + k));
      total += n.copy(b).sub(a).cross(p.copy(c).sub(a)).length() / 2;
      areas[t] = total;
    }
    const seed = [...key].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619), 2166136261) >>> 0;
    return { centre: box.getCenter(new THREE.Vector3()), radius: box.getSize(p).length() / 2 + 0.6, area: total, triangles, areas, seed, damp: soaked, relief: reliefOf(rock.matrix), feet: gather(feet, box), brinks: gather(brinks, box), scattered: [] };
  });
}

/**
 * An even random spread over a cell, about perMetre to the square metre. Any run from the start is just as even.
 * thrives says how well a place suits it, from 0 (nothing there) to 1.
 */
export function scatter(
  cell: Cell, kind: number, perMetre: number, blocked: readonly Footprint[], thrives: (x: number, y: number, z: number, luck: number) => number = () => 1, lift: Lift = () => 0,
): Float32Array {
  const random = rng(cell.seed + kind * 7919);
  const wanted = cell.area * perMetre;
  const count = Math.floor(wanted) + (random() < wanted % 1 ? 1 : 0);
  const out = new Float32Array(count * SPOT);
  const p = new THREE.Vector3(), q = new THREE.Vector3();
  const { triangles: t, areas } = cell;
  let made = 0;
  for (let i = 0; i < count; i++) {
    const pick = random() * cell.area;
    let low = 0, high = areas.length - 1;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (areas[mid]! < pick) low = mid + 1;
      else high = mid;
    }
    let u = random(), v = random();
    if (u + v > 1) [u, v] = [1 - u, 1 - v];
    const w = 1 - u - v, k = low * STRIDE, seed = random();
    p.set(t[k]! * w + t[k + 3]! * u + t[k + 6]! * v, t[k + 1]! * w + t[k + 4]! * u + t[k + 7]! * v, t[k + 2]! * w + t[k + 5]! * u + t[k + 8]! * v);
    if (blocked.some(({ inverse, low: l, high: h, round }) => {
      q.copy(p).applyMatrix4(inverse);
      if (!(q.x > l.x && q.x < h.x && q.z > l.z && q.z < h.z && q.y > l.y && q.y < h.y)) return false;
      return !round || Math.hypot((2 * q.x - l.x - h.x) / (h.x - l.x), (2 * q.z - l.z - h.z) / (h.z - l.z)) < 0.8 + 0.2 * seed;
    })) continue;
    const well = thrives(p.x, p.y, p.z, seed);
    if (well <= 0) continue;
    const up = t[k + 12]! * w + t[k + 13]! * u + t[k + 14]! * v;
    if (t[k + 15]) p.y += lift(p.x, p.y, p.z, t[k + 9]!, t[k + 11]!, up, cell.relief, blocked) / Math.max(up, 0.5);
    out.set([p.x, p.y, p.z, seed * 0.98 + 0.01, t[k + 9]!, t[k + 11]!, up, well], made++ * SPOT);
  }
  // Rank says how early something disappears with distance, so it follows the order.
  for (let i = 0; i < made; i++) out[i * SPOT + 3]! += Math.floor((i / made) * 1000);
  return out.slice(0, made * SPOT);
}
