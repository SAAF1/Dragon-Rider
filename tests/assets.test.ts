import { BoxGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, type InstancedMesh } from 'three/webgpu';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { InstancedLods, pickLod } from '../src/world/assets';

describe('levels of detail', () => {
  it.each([[0, 0], [99, 0], [100, 1], [499, 1], [500, 2], [9999, 2]])('at %i m uses level %i', (distance, level) => {
    expect(pickLod(distance, [100, 500])).toBe(level);
  });

  const scene = new Group();
  for (const level of [0, 1]) {
    const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    mesh.name = `rock_LOD${level}`;
    scene.add(mesh);
  }
  const gltf = { scene } as unknown as GLTF;
  const counts = (lods: InstancedLods) => lods.children.map((m) => (m as InstancedMesh).count);

  it('draws every copy exactly once and moves copies between levels', () => {
    const lods = new InstancedLods(gltf, 'rock', [{ position: [0, 0, 0] }, { position: [0, 0, -300] }], [100]);
    const camera = new PerspectiveCamera();
    lods.update(camera);
    expect(counts(lods)).toEqual([1, 1]);
    camera.position.z = 1000;
    lods.update(camera);
    expect(counts(lods)).toEqual([0, 2]);
  });
  it('reports a missing level by name', () => {
    expect(() => new InstancedLods(gltf, 'rock', [], [100, 200])).toThrow('rock_LOD2');
  });
});
