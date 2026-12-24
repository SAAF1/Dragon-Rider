import { expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { letGo } from '../src/rendering/ktx2';
import { copyModel, pickLod } from '../src/world/assets';

it.each([[0, 0], [99, 0], [100, 1], [499, 1], [500, 2], [9999, 2]])('at %i m uses level of detail %i', (distance, level) => {
  expect(pickLod(distance, [100, 500])).toBe(level);
});

it('gives everyone nodes and materials of their own, on one shape and one texture', () => {
  const map = new THREE.Texture(), mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map }));
  const gltf = { scene: new THREE.Group().add(mesh, mesh.clone()), animations: [] } as unknown as GLTF;
  const [one, two] = [copyModel(gltf), copyModel(gltf)].map(({ scene }) => scene.children as THREE.Mesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>[]);
  expect(one![0]).not.toBe(two![0]);
  expect(one![0]!.material).not.toBe(two![0]!.material);
  expect(one![0]!.material).toBe(one![1]!.material);
  expect(one![0]!.geometry).toBe(two![0]!.geometry);
  expect(one![0]!.material.map).toBe(map);
});

it('drops the pixels of a texture once it is on the graphics card, and keeps the sizes', () => {
  const texture = letGo(new THREE.CompressedTexture([{ data: new Uint8Array(16), width: 4, height: 4 }, { data: new Uint8Array(16), width: 2, height: 2 }] as never, 4, 4));
  expect((texture.mipmaps![0] as { data: Uint8Array }).data.length).toBe(16);
  texture.onUpdate!(texture);
  expect(texture.mipmaps).toMatchObject([{ width: 4, height: 4, data: { length: 0 } }, { width: 2, height: 2, data: { length: 0 } }]);
});
