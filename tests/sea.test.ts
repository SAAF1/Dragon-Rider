import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { rippleTexture } from '../src/rendering/ripples';
import { MIRROR, swellHeight } from '../src/rendering/sea';
import { findShore, SHORE_REACH } from '../src/world/shore';

/** Copies of a cylinder that stands in the water. */
function pillars(radius: number, height: number, spots: [number, number, number][]): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(radius, radius, height, 64, 4), new THREE.MeshBasicMaterial(), spots.length);
  spots.forEach((p, i) => mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(...p)));
  return mesh;
}

describe('shore map', () => {
  const shore = findShore([pillars(50, 200, [[-150, 0, 0], [400, 20, 130], [0, 900, 0]])], 256);
  const cell = shore.span / shore.size;
  const read = (x: number, z: number) => {
    const at = (v: number, middle: number) => Math.floor((v - middle + shore.span / 2) / cell);
    const i = (at(z, shore.centre[1]) * shore.size + at(x, shore.centre[0])) * 2;
    return [shore.cells[i]!, shore.cells[i + 1]!] as const;
  };

  it('knows how far each place is from the nearest rock, and how tall that rock is', () => {
    for (const [x, z, distance, top] of [[-150, 90, 40, 100], [-60, 0, 40, 100], [400, 300, 120, 120], [250, 130, 100, 120]] as const) {
      expect(Math.abs(read(x, z)[0] - distance)).toBeLessThan(cell);
      expect(read(x, z)[1]).toBeCloseTo(top, 1);
    }
  });

  it('ignores rocks that float above the sea', () => {
    expect(read(120, -60)[0]).toBeGreaterThan(180);
    expect(Math.max(...shore.cells.filter((_, i) => i % 2 === 0))).toBeLessThanOrEqual(SHORE_REACH);
  });

  it('runs round each rock with open water on the outer side', () => {
    const { line } = shore;
    expect(line.length).toBeGreaterThan(400);
    for (let i = 0; i < line.length; i += 4) {
      const [ax, az, bx, bz] = line.subarray(i, i + 4) as unknown as [number, number, number, number];
      const [mx, mz] = ax < 125 ? [-150, 0] : [400, 130];
      if (Math.hypot(bx - ax, bz - az) < 1e-3) continue;
      expect(-(bz - az) * (ax - mx) + (bx - ax) * (az - mz)).toBeGreaterThan(0);
    }
  });
});

describe('sea surface', () => {
  it('keeps swells low enough to skim over', () => {
    for (let i = 0; i < 400; i++) expect(Math.abs(swellHeight(i * 7.3, i * -3.1, i * 0.7))).toBeLessThan(3);
  });

  it('comes in groups: a few high waves, then a few low ones', () => {
    const highest = Array.from({ length: 24 }, (_, group) => Math.max(...Array.from({ length: 60 }, (_, i) => swellHeight(120, 340, group * 30 + i * 0.5))));
    expect(Math.max(...highest)).toBeGreaterThan(Math.min(...highest) * 1.6);
  });

  it('has ripples that lean every way equally and join up at the edges', () => {
    const n = 128;
    const data = rippleTexture(n).image.data as Uint8Array;
    let [u, v, seam, inside] = [0, 0, 0, 0];
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        u += data[(r * n + c) * 4]!;
        v += data[(r * n + c) * 4 + 1]!;
      }
      seam += Math.abs(data[r * n * 4]! - data[(r * n + n - 1) * 4]!);
      inside += Math.abs(data[(r * n + 60) * 4]! - data[(r * n + 59) * 4]!);
    }
    expect(Math.abs(u / n / n - 127.5)).toBeLessThan(8);
    expect(Math.abs(v / n / n - 127.5)).toBeLessThan(8);
    expect(seam).toBeLessThan(inside * 1.8);
  });
});

describe('screen mirror', () => {
  it('costs nothing at performance and looks far enough at the others', () => {
    expect(MIRROR.performance.steps + MIRROR.performance.halvings).toBe(0);
    expect(MIRROR.balanced.steps + MIRROR.balanced.halvings).toBeLessThanOrEqual(10);
    for (const { steps, growth } of [MIRROR.balanced, MIRROR.cinematic]) {
      let far = 1.2;
      for (let i = 1; i < steps; i++) far = far * growth + 1;
      expect(far).toBeGreaterThan(500);
    }
  });
});
