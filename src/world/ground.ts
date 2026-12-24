import * as THREE from 'three/webgpu';
import { RockLods } from './terrainRocks';

export type Spot = readonly [x: number, z: number];

const CELL = 0.5;
/** Metres up or down per metre walked. */
const STEEPEST = 0.5;

/** Something an animal must not walk through. */
export interface Obstacle { centre: THREE.Vector3; radius: number }

export interface Site { middle: THREE.Vector3; turn: number }

/** A flat offset turned about the vertical axis and moved to a site. */
export function onSite({ middle, turn }: Site, [x, z]: Spot): Spot {
  const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
  return [middle.x + x * cos + z * sin, middle.z - x * sin + z * cos];
}

/** Exact heights of the rock surface inside a small box, read from the finest mesh, so feet touch what is drawn. */
export class GroundPatch {
  private readonly width: number;
  private readonly depth: number;
  private readonly heights: Float32Array;

  constructor(private readonly low: Spot, high: Spot) {
    this.width = Math.ceil((high[0] - low[0]) / CELL) + 1;
    this.depth = Math.ceil((high[1] - low[1]) / CELL) + 1;
    this.heights = new Float32Array(this.width * this.depth).fill(NaN);
  }

  /** Read one mesh. Only surfaces between floor and ceiling count, and the highest wins. */
  add(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4, floor: number, ceiling: number): void {
    const position = geometry.getAttribute('position');
    const index = geometry.getIndex();
    const points = Array.from({ length: position.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(matrix));
    const count = index?.count ?? position.count;
    for (let i = 0; i < count; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => points[index ? index.getX(i + k) : i + k]!) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
      if (Math.max(a.y, b.y, c.y) < floor || Math.min(a.y, b.y, c.y) > ceiling) continue;
      const area = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
      if (!area) continue;
      const range = (p: number, q: number, r: number, from: number, size: number) => [
        Math.max(Math.ceil((Math.min(p, q, r) - from) / CELL), 0), Math.min(Math.floor((Math.max(p, q, r) - from) / CELL), size - 1),
      ] as const;
      const [x0, x1] = range(a.x, b.x, c.x, this.low[0], this.width), [z0, z1] = range(a.z, b.z, c.z, this.low[1], this.depth);
      for (let u = x0; u <= x1; u++) {
        for (let v = z0; v <= z1; v++) {
          const x = this.low[0] + u * CELL, z = this.low[1] + v * CELL;
          const p = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / area;
          const q = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / area;
          if (p < -1e-6 || q < -1e-6 || p + q > 1 + 1e-6) continue;
          const y = p * a.y + q * b.y + (1 - p - q) * c.y;
          const at = u * this.depth + v;
          if (y >= floor && y <= ceiling && !(this.heights[at]! >= y)) this.heights[at] = y;
        }
      }
    }
  }

  /** Read every rock of the terrain that reaches into the box. */
  addRocks(world: THREE.Object3D, floor: number, ceiling: number): void {
    const middle = new THREE.Vector3(this.low[0] + (this.width * CELL) / 2, (floor + ceiling) / 2, this.low[1] + (this.depth * CELL) / 2);
    world.traverse((rocks) => {
      if (!(rocks instanceof RockLods)) return;
      const finest = rocks.children[0] as THREE.InstancedMesh;
      for (const { centre, radius, matrix } of rocks.instances) {
        if (centre.distanceTo(middle) < radius + this.width * CELL) this.add(finest.geometry, matrix, floor, ceiling);
      }
    });
  }

  /** Ground height, or NaN where there is none. */
  height(x: number, z: number): number {
    const u = (x - this.low[0]) / CELL, v = (z - this.low[1]) / CELL;
    const i = Math.floor(u), j = Math.floor(v);
    if (i < 0 || j < 0 || i >= this.width - 1 || j >= this.depth - 1) return NaN;
    const h = (a: number, b: number) => this.heights[(i + a) * this.depth + j + b]!;
    const s = u - i, t = v - j;
    return (h(0, 0) * (1 - s) + h(1, 0) * s) * (1 - t) + (h(0, 1) * (1 - s) + h(1, 1) * s) * t;
  }

  /**
   * The best place near the wanted point where every path can be walked: rock underfoot all the way, no steep steps and
   * nothing in the way. paths are lines between offsets from the middle. Undefined if there is no such place.
   */
  site(wanted: THREE.Vector3, reach: number, paths: readonly (readonly [Spot, Spot])[], obstacles: Obstacle[]): Site | undefined {
    const samples = paths.map(([a, b]) => {
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])));
      return Array.from({ length: n + 1 }, (_, i): Spot => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);
    });
    const size = Math.max(...samples.flat().map(([x, z]) => Math.hypot(x, z)));
    const at = new THREE.Vector3();
    let best: { site: Site; cost: number } | undefined;
    const spots: Spot[] = [];
    for (let x = -reach; x <= reach; x += 3) for (let z = -reach; z <= reach; z += 3) if (Math.hypot(x, z) <= reach) spots.push([x, z]);
    spots.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
    for (const [dx, dz] of spots) {
      const away = Math.hypot(dx, dz) * 0.004;
      if (best && away > best.cost) break;
      const x = wanted.x + dx, z = wanted.z + dz, y = this.height(x, z);
      if (Number.isNaN(y)) continue;
      const middle = new THREE.Vector3(x, y, z);
      const near = obstacles.filter((o) => o.centre.distanceTo(middle) < o.radius + size + 12);
      for (let turn = 0; turn < Math.PI * 2; turn += Math.PI / 6) {
        const site = { middle, turn };
        let climb = 0, count = 0, clear = true;
        for (const path of samples) {
          let last = NaN;
          for (const spot of path) {
            const [px, pz] = onSite(site, spot);
            const ground = this.height(px, pz);
            const step = Number.isNaN(last) ? 0 : Math.abs(ground - last);
            at.set(px, ground + 0.8, pz);
            clear = step < STEEPEST && near.every((o) => o.centre.distanceTo(at) > o.radius); // A gap in the rock is NaN, which fails too
            if (!clear || Number.isNaN(ground)) {
              clear = false;
              break;
            }
            climb += step;
            count++;
            last = ground;
          }
          if (!clear) break;
        }
        const cost = climb / count + away;
        if (clear && (!best || cost < best.cost)) best = { site, cost };
      }
    }
    return best?.site;
  }
}
