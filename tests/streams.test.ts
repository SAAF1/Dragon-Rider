import { readdirSync, readFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { describe, expect, it } from 'vitest';
import { cutGround, EDGES, groundOf, levelAt, streamOf, widthAt, type Stream } from '../src/world/streamBed';
import { BROOK } from '../src/world/brook';
import { fallCourse } from '../src/world/fallCourse';
import { fed, type Fall } from '../src/world/terrainWater';

const rocks = readdirSync('assets/processed').filter((f) => /^terrain_.*\.json$/.test(f)).map((f) => f.slice(8, -5))
  .map((name) => ({ name, falls: (JSON.parse(readFileSync(`assets/processed/terrain_${name}.json`, 'utf8')) as { falls: Fall[] }).falls })).filter((r) => r.falls.length && r.name !== 'glade');

async function shape(name: string, level: number): Promise<THREE.Mesh> {
  const file = readFileSync(`assets/processed/${name}.glb`), gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer, '');
  gltf.scene.updateMatrixWorld(true);
  return gltf.scene.getObjectByName(`${name}_LOD${level}`) as THREE.Mesh;
}

/** Edges with a triangle on one side only, by where they lie. */
function open(geometry: THREE.BufferGeometry, place = new THREE.Matrix4()): number {
  const at = geometry.attributes.position as THREE.BufferAttribute, index = geometry.getIndex()!, v = new THREE.Vector3(), sides = new Map<string, number>();
  const keys = Array.from({ length: at.count }, (_, i) => v.fromBufferAttribute(at, i).applyMatrix4(place).toArray().map((c) => Math.round(c * 100)).join());
  for (let t = 0; t < index.count; t += 3) for (let k = 0; k < 3; k++) {
    const [a, b] = [keys[index.getX(t + k)]!, keys[index.getX(t + (k + 1) % 3)]!];
    if (a === b) continue;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    sides.set(key, (sides.get(key) ?? 0) + (a < b ? 1 : -1));
  }
  return [...sides.values()].filter((n) => n !== 0).length;
}

const at = (s: Stream, share: number, q: number) => {
  const aside = widthAt(s, share, q) * q;
  return [s.from.x + s.way.x * share * s.long - s.way.z * aside, s.from.z + s.way.z * share * s.long + s.way.x * aside] as const;
};

describe('the streams above the great falls', () => {
  it.each(rocks)('run downhill in a bed that holds them on $name', async ({ name, falls }) => {
    const finest = await shape(name, 0), known = groundOf(finest.geometry, finest.matrixWorld, falls), streams = falls.map((f) => streamOf(f, known)).filter((s) => s !== undefined);
    for (const { level } of streams) for (let i = 1; i < level.length; i++) expect(level[i]).toBeLessThanOrEqual(level[i - 1]!);
    for (const level of [0, 1, 2]) {
      const mesh = await shape(name, level), cut = cutGround(mesh.geometry, mesh.matrixWorld, streams, EDGES[level]!), under = groundOf(cut, new THREE.Matrix4(), falls);
      expect(open(cut), 'gaps').toBeLessThanOrEqual(open(mesh.geometry, mesh.matrixWorld));
      let dry = 0, leaks = 0, all = 0;
      for (const s of streams) for (let share = 0.05; share < 0.97; share += 0.1) {
        const height = (q: number) => (under(...at(s, share, q), levelAt(s, share) + 14) ?? -999) - levelAt(s, share);
        all++;
        if (height(0) > -0.3 || height(0) < -2) dry++;
        if (Math.min(height(-1.12), height(1.12)) < -0.25) leaks++;
      }
      // From afar it only has to look right
      if (level < 2) expect(dry, `dry at level ${level}`).toBeLessThanOrEqual(all / 10);
      if (level < 2) expect(leaks, `leaks at level ${level}`).toBeLessThanOrEqual(all / 5);
      expect((cut.getIndex()!.count - mesh.geometry.getIndex()!.count) / 3, 'more triangles').toBeLessThan(5000);
    }
  }, 60000);

  it('keep a great fall great, however narrow the stream is at the lip', () => {
    const course = () => fallCourse([new THREE.Vector3(0, 200, -20), new THREE.Vector3(0, 200, -1), new THREE.Vector3(0, 199, 0), new THREE.Vector3(0, 100, 1), new THREE.Vector3(0, 0, 2)], 12), whole = course();
    const s: Stream = { from: new THREE.Vector3(), way: new THREE.Vector3(0, 0, 1), long: 20, level: [200, 200], left: [0.3, 0.6], right: [0.3, 1], path: [] };
    const made = fed(course(), s, 1);
    expect(made.half[0]! * 2).toBeGreaterThan(BROOK);
    expect(made.half[0]).toBeLessThan(whole.half[0]!);
    expect(made.half.at(-1)).toBeCloseTo(whole.half.at(-1)!);
  });
});
