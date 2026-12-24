import { readFileSync } from 'node:fs';
import { Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { fishPose, FISH_SHOAL, rayPose, RAY_SCHOOL } from '../src/world/wildlife';

/** The JSON part of a .glb. */
function read(name: string) {
  const file = readFileSync(new URL(`../assets/processed/${name}.glb`, import.meta.url));
  return JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString()) as {
    nodes: { name: string; mesh?: number }[];
    meshes: { primitives: { indices: number }[] }[];
    accessors: { count: number }[];
    animations?: { name: string }[];
  };
}
const triangles = (gltf: ReturnType<typeof read>, node: string) => {
  const mesh = gltf.nodes.find((n) => n.name === node)?.mesh;
  if (mesh === undefined) throw new Error(`${node} is missing`);
  return gltf.meshes[mesh]!.primitives.reduce((sum, p) => sum + gltf.accessors[p.indices]!.count / 3, 0);
};

describe('wildlife assets', () => {
  it.each([['glimmer_ray', 9500], ['silverfin', 2200]])('%s has three levels within budget', (name, limit) => {
    const gltf = read(name);
    const counts = [0, 1, 2].map((l) => triangles(gltf, `${name}_LOD${l}`));
    expect(counts[0]).toBeLessThanOrEqual(limit);
    expect(counts[1]).toBeLessThan(counts[0]! * 0.5);
    expect(counts[2]).toBeLessThan(counts[1]! * 0.6);
  });
});

describe('ambient motion', () => {
  it('depends only on time', () => {
    for (const t of [0, 20, 30, 1234.5]) {
      expect(rayPose(3, t)).toEqual(rayPose(3, t));
      expect(fishPose(7, t)).toEqual(fishPose(7, t));
    }
  });
  it('keeps rays moving smoothly at a slow pace', () => {
    const at = (i: number, t: number) => new Vector3().setFromMatrixPosition(rayPose(i, t).matrix);
    for (let i = 0; i < RAY_SCHOOL.count; i++) {
      for (let t = 0; t < 400; t += 13) expect(at(i, t).distanceTo(at(i, t + 0.1))).toBeLessThan(1);
    }
  });
  it('shows some of the shoal at any time, and never high above the water', () => {
    for (let t = 0; t < 60; t += 1.7) {
      const seen = Array.from({ length: FISH_SHOAL.count }, (_, i) => fishPose(i, t)).filter((p) => p !== null);
      expect(seen.length).toBeGreaterThan(8);
      for (const p of seen) expect(p.matrix.elements[13]).toBeLessThan(1.3);
    }
  });
});
