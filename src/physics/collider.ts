import { atOnce, type Work } from '../core/slices';
import type { Vec3 } from './flightModel';

/** A mesh that stands somewhere in the world. matrix is column-major, as in three.js. */
export interface Solid {
  position: ArrayLike<number>;
  index: ArrayLike<number>;
  matrix: ArrayLike<number>;
  /** Its matrix changes as time goes by, and is read again. */
  moves?: boolean;
}

export interface Contact {
  /** Metres from the point to the nearest surface, negative just behind one. */
  distance: number;
  /** Points away from the surface. */
  x: number; y: number; z: number;
}

/** Triangles of one mesh sorted into a grid of boxes, shared by all its copies. */
interface Shape {
  position: ArrayLike<number>;
  index: ArrayLike<number>;
  low: [number, number, number];
  high: [number, number, number];
  cell: number;
  size: [number, number, number];
  /** Triangles of box i are items[start[i]] to items[start[i + 1]]. */
  start: Uint32Array;
  items: Uint32Array;
}
interface Copy { shape: Shape; m: Float64Array; inverse: Float64Array; stretch: number; x: number; y: number; z: number; radius: number; from?: ArrayLike<number> | undefined }

/** The smallest useful box: smaller ones cost memory without saving triangles. */
const MIN_CELL = 2;
const BOXES_ALONG = 56;

function makeShape(position: ArrayLike<number>, index: ArrayLike<number>): Shape {
  const low: Shape['low'] = [Infinity, Infinity, Infinity], high: Shape['high'] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < position.length; i++) {
    low[i % 3] = Math.min(low[i % 3]!, position[i]!);
    high[i % 3] = Math.max(high[i % 3]!, position[i]!);
  }
  const cell = Math.max(MIN_CELL, Math.max(high[0] - low[0], high[1] - low[1], high[2] - low[2]) / BOXES_ALONG);
  const size = [0, 1, 2].map((k) => Math.floor((high[k]! - low[k]!) / cell) + 1) as Shape['size'];
  const start = new Uint32Array(size[0] * size[1] * size[2] + 1);
  const from = [0, 0, 0], to = [0, 0, 0];
  const visit = (each: (box: number, triangle: number) => void) => {
    for (let t = 0; t < index.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const a = position[index[t]! * 3 + k]!, b = position[index[t + 1]! * 3 + k]!, c = position[index[t + 2]! * 3 + k]!;
        from[k] = Math.floor((Math.min(a, b, c) - low[k]!) / cell);
        to[k] = Math.floor((Math.max(a, b, c) - low[k]!) / cell);
      }
      for (let z = from[2]!; z <= to[2]!; z++) {
        for (let y = from[1]!; y <= to[1]!; y++) {
          for (let x = from[0]!; x <= to[0]!; x++) each((z * size[1] + y) * size[0] + x, t);
        }
      }
    }
  };
  visit((box) => { start[box + 1]!++; });
  for (let i = 1; i < start.length; i++) start[i]! += start[i - 1]!;
  const items = new Uint32Array(start.at(-1)!), next = start.slice();
  visit((box, triangle) => { items[next[box]!++] = triangle; });
  return { position, index, low, high, cell, size, start, items };
}

function invert(m: Float64Array): Float64Array {
  const [a, b, c, , d, e, f, , g, h, i, , x, y, z] = m as unknown as number[] as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
  const k = 1 / (a * A + b * B + c * C);
  const r = [A * k, (c * h - b * i) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, (c * d - a * f) * k, C * k, (b * g - a * h) * k, (a * e - b * d) * k];
  return Float64Array.of(...r, -(r[0]! * x + r[3]! * y + r[6]! * z), -(r[1]! * x + r[4]! * y + r[7]! * z), -(r[2]! * x + r[5]! * y + r[8]! * z));
}

/** Bring something that moves up to date. */
function follow(copy: Copy): void {
  const { m, from } = copy as Required<Copy>, x = from[12]! - m[12]!, y = from[13]! - m[13]!, z = from[14]! - m[14]!;
  if (!x && !y && !z) return;
  m.set(from);
  copy.inverse = invert(m);
  copy.x += x; copy.y += y; copy.z += z;
}

/** Answers "how far is the nearest rock?" for points in the world, from the few triangles around each point. */
export class Collider {
  private readonly copies: Copy[] = [];

  private readonly shapes = new Map<ArrayLike<number>, Shape>();

  constructor(solids: Iterable<Solid>) {
    atOnce(this.add(solids));
  }

  /** More things to run into, one after another. */
  *add(solids: Iterable<Solid>): Work {
    const { shapes } = this;
    for (const { position, index, matrix, moves } of solids) {
      let shape = shapes.get(position);
      if (!shape) {
        shapes.set(position, shape = makeShape(position, index));
        yield;
      }
      const m = Float64Array.from(matrix);
      const { low, high } = shape;
      const [cx, cy, cz] = [0, 1, 2].map((k) => (low[k]! + high[k]!) / 2) as [number, number, number];
      const inverse = invert(m);
      // How long a world metre can be in the mesh's own units
      const stretch = Math.max(...[0, 1, 2].map((r) => Math.hypot(inverse[r]!, inverse[r + 3]!, inverse[r + 6]!)));
      const widest = Math.max(...[0, 4, 8].map((c) => Math.hypot(m[c]!, m[c + 1]!, m[c + 2]!)));
      this.copies.push({
        from: moves ? matrix : undefined, shape, m, inverse, stretch,
        x: m[0]! * cx + m[4]! * cy + m[8]! * cz + m[12]!, y: m[1]! * cx + m[5]! * cy + m[9]! * cz + m[13]!, z: m[2]! * cx + m[6]! * cy + m[10]! * cz + m[14]!,
        radius: Math.hypot(high[0] - low[0], high[1] - low[1], high[2] - low[2]) / 2 * widest,
      });
    }
  }

  /** The nearest surface within reach, written into out. Returns false if there is none. */
  nearest(p: Vec3, reach: number, out: Contact): boolean {
    run[BEST] = reach;
    found = false;
    for (const copy of this.copies) {
      if (copy.from) follow(copy);
      const dx = p.x - copy.x, dy = p.y - copy.y, dz = p.z - copy.z, near = copy.radius + reach;
      if (dx * dx + dy * dy + dz * dz < near * near) search(copy, p, reach);
    }
    if (!found) return false;
    const best = run[BEST]!, behind = run[SIDE]! < -1e-6;
    out.distance = behind ? -best : best;
    if (behind || best < 1e-6) {
      out.x = run[FACE]!; out.y = run[FACE + 1]!; out.z = run[FACE + 2]!;
    } else {
      out.x = (p.x - run[HIT]!) / best; out.y = (p.y - run[HIT + 1]!) / best; out.z = (p.z - run[HIT + 2]!) / best;
    }
    return true;
  }

  /** How far a ball gets from a towards b before touching, as a share of the way. */
  sweep(a: Vec3, b: Vec3, radius: number): number {
    const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    if (length < 1e-6) return 1;
    let gone = 0;
    for (let i = 0; i < 40; i++) {
      const k = gone / length;
      probe.x = a.x + (b.x - a.x) * k; probe.y = a.y + (b.y - a.y) * k; probe.z = a.z + (b.z - a.z) * k;
      // Anything further than this cannot be touched during the next stride
      const stride = 6;
      const free = this.nearest(probe, radius + stride, met) ? met.distance - radius : stride;
      if (free <= 0.02) return Math.min(k, 1);
      gone += free;
      if (gone >= length) return 1;
    }
    return gone / length;
  }
}

const probe = { x: 0, y: 0, z: 0 };
const met: Contact = { distance: 0, x: 0, y: 0, z: 0 };
// Results of the running search. In an array, because the browser makes a new object for every fraction that is written to a variable out here,
// and thousands of those per picture have to be cleared away again
const run = new Float64Array(8);
const BEST = 0, SIDE = 1, HIT = 2, FACE = 5;
let found = false;
const corner = new Float64Array(9);
/** How far v lies outside from..from + size. */
const outside = (v: number, from: number, size: number) => (v < from ? from - v : v > from + size ? v - from - size : 0);

function search({ shape, m, inverse: n, stretch }: Copy, p: Vec3, reach: number): void {
  const { low, cell, size, start, items, index, position } = shape;
  const lx = n[0]! * p.x + n[3]! * p.y + n[6]! * p.z + n[9]! - low[0];
  const ly = n[1]! * p.x + n[4]! * p.y + n[7]! * p.z + n[10]! - low[1];
  const lz = n[2]! * p.x + n[5]! * p.y + n[8]! * p.z + n[11]! - low[2];
  const r = reach * stretch;
  const x0 = Math.max(0, Math.floor((lx - r) / cell)), x1 = Math.min(size[0] - 1, Math.floor((lx + r) / cell));
  const y0 = Math.max(0, Math.floor((ly - r) / cell)), y1 = Math.min(size[1] - 1, Math.floor((ly + r) / cell));
  const z0 = Math.max(0, Math.floor((lz - r) / cell)), z1 = Math.min(size[2] - 1, Math.floor((lz + r) / cell));
  for (let z = z0; z <= z1; z++) {
    const oz = outside(lz, z * cell, cell);
    for (let y = y0; y <= y1; y++) {
      const oy = outside(ly, y * cell, cell);
      for (let x = x0; x <= x1; x++) {
        const box = (z * size[1] + y) * size[0] + x;
        if (start[box] === start[box + 1]) continue;
        // Nothing in this box can be nearer than what is found already. A little more, for faces that share an edge
        const ox = outside(lx, x * cell, cell), limit = (run[BEST]! + 2e-4) * stretch;
        if (ox * ox + oy * oy + oz * oz > limit * limit) continue;
        for (let i = start[box]!; i < start[box + 1]!; i++) {
          const t = items[i]!;
          for (let k = 0; k < 3; k++) {
            const v = index[t + k]! * 3, a = position[v]!, b = position[v + 1]!, c = position[v + 2]!;
            corner[k * 3] = m[0]! * a + m[4]! * b + m[8]! * c + m[12]!;
            corner[k * 3 + 1] = m[1]! * a + m[5]! * b + m[9]! * c + m[13]!;
            corner[k * 3 + 2] = m[2]! * a + m[6]! * b + m[10]! * c + m[14]!;
          }
          touch(p);
        }
      }
    }
  }
}

/** Compare the triangle in corner with the best so far. Closest point after Ericson, Real-Time Collision Detection 5.1.5. */
function touch(p: Vec3): void {
  const px = p.x, py = p.y, pz = p.z, best = run[BEST]!;
  const ax = corner[0]!, ay = corner[1]!, az = corner[2]!;
  const abx = corner[3]! - ax, aby = corner[4]! - ay, abz = corner[5]! - az;
  const acx = corner[6]! - ax, acy = corner[7]! - ay, acz = corner[8]! - az;
  const nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
  const area = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (area < 1e-9) return;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const height = (apx * nx + apy * ny + apz * nz) / area;
  if (Math.abs(height) > best + 1e-4) return;

  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  const bpx = apx - abx, bpy = apy - aby, bpz = apz - abz;
  const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
  const cpx = apx - acx, cpy = apy - acy, cpz = apz - acz;
  const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
  const va = d3 * d6 - d5 * d4, vb = d5 * d2 - d1 * d6, vc = d1 * d4 - d3 * d2;
  let v: number, w: number;
  if (d1 <= 0 && d2 <= 0) v = w = 0;
  else if (d3 >= 0 && d4 <= d3) { v = 1; w = 0; }
  else if (d6 >= 0 && d5 <= d6) { v = 0; w = 1; }
  else if (vc <= 0 && d1 >= 0 && d3 <= 0) { v = d1 / (d1 - d3); w = 0; }
  else if (vb <= 0 && d2 >= 0 && d6 <= 0) { v = 0; w = d2 / (d2 - d6); }
  else if (va <= 0 && d4 >= d3 && d5 >= d6) { w = (d4 - d3) / (d4 - d3 + d5 - d6); v = 1 - w; }
  else { v = vb / (va + vb + vc); w = vc / (va + vb + vc); }

  const qx = ax + abx * v + acx * w, qy = ay + aby * v + acy * w, qz = az + abz * v + acz * w;
  const dx = px - qx, dy = py - qy, dz = pz - qz, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  // Two faces meet at every edge. The one that faces the point more squarely says which side the point is on.
  const tie = found && Math.abs(d - best) < 1e-4;
  if (tie ? Math.abs(height) <= Math.abs(run[SIDE]!) : d >= best) return;
  run[BEST] = Math.min(d, best);
  found = true;
  run[SIDE] = height;
  run[HIT] = qx; run[HIT + 1] = qy; run[HIT + 2] = qz;
  run[FACE] = nx / area; run[FACE + 1] = ny / area; run[FACE + 2] = nz / area;
}
