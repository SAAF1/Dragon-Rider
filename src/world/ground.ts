import * as THREE from 'three/webgpu';
import { RockLods } from './terrainRocks';

export type Spot = readonly [x: number, z: number];

const CELL = 0.5;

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
}
