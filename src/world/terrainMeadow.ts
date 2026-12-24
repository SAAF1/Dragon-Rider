import * as THREE from 'three/webgpu';
import { rng } from './noise';
import { CLOSE_ROCK_BELOW } from './closeRock';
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
  scattered: (Float32Array | undefined)[];
}

/** Numbers per scattered thing: x, y, z, rank + seed, slope x, slope z, smooth normal y, and how well it does there. */
export const SPOT = 8;

/** A box that nothing may grow in, such as a house. */
export interface Footprint { inverse: THREE.Matrix4; low: THREE.Vector3; high: THREE.Vector3 }

/** How far the close-up rock stands out from the coarse one at a place on a slope, given its flat normal and the y of its smooth one. */
export type Lift = (x: number, y: number, z: number, nx: number, nz: number, up: number, blocked: readonly Footprint[]) => number;

/** A corner: x, y, z, and the y of its smooth normal. */
type Corner = [number, number, number, number];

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
  const position = geometry.getAttribute('position'), normal = geometry.getAttribute('normal'), index = geometry.getIndex()!;
  const turn = new THREE.Matrix3().getNormalMatrix(rock.matrix);
  const count = position.count;
  const points = new Float32Array(count * 3), ups = new Float32Array(count);
  const p = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    p.fromBufferAttribute(position, i).applyMatrix4(rock.matrix).toArray(points, i * 3);
    ups[i] = p.fromBufferAttribute(normal, i).applyMatrix3(turn).normalize().y;
  }
  const bins = new Map<string, number[]>();
  const [a, b, c, n] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < index.count; i += 3) {
    const [ia, ib, ic] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    if (ups[ia]! + ups[ib]! + ups[ic]! < STEEPEST * 3) continue;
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
    return { centre: box.getCenter(new THREE.Vector3()), radius: box.getSize(p).length() / 2 + 0.6, area: total, triangles, areas, seed, scattered: [] };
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
    if (blocked.some(({ inverse, low: l, high: h }) => {
      q.copy(p).applyMatrix4(inverse);
      return q.x > l.x && q.x < h.x && q.z > l.z && q.z < h.z && q.y > l.y && q.y < h.y;
    })) continue;
    const well = thrives(p.x, p.y, p.z, seed);
    if (well <= 0) continue;
    const up = t[k + 12]! * w + t[k + 13]! * u + t[k + 14]! * v;
    if (t[k + 15]) p.y += lift(p.x, p.y, p.z, t[k + 9]!, t[k + 11]!, up, blocked) / Math.max(up, 0.5);
    out.set([p.x, p.y, p.z, seed * 0.98 + 0.01, t[k + 9]!, t[k + 11]!, up, well], made++ * SPOT);
  }
  // Rank says how early something disappears with distance, so it follows the order.
  for (let i = 0; i < made; i++) out[i * SPOT + 3]! += Math.floor((i / made) * 1000);
  return out.slice(0, made * SPOT);
}
