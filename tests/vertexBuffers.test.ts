import { readFileSync } from 'node:fs';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import * as THREE from 'three/webgpu';
import { beforeAll, describe, expect, it } from 'vitest';
import { MOST_BUFFERS, overfull, vertexBuffers } from '../src/rendering/vertexBuffers';
import { figure } from '../src/world/spectators';
import { Herd } from '../src/world/herd';

const NAMES: Record<string, [string, number]> = { POSITION: ['position', 3], NORMAL: ['normal', 3], TANGENT: ['tangent', 4], TEXCOORD_0: ['uv', 2], TEXCOORD_1: ['uv1', 2], COLOR_0: ['color', 4], JOINTS_0: ['skinIndex', 4], WEIGHTS_0: ['skinWeight', 4] };
interface Json { nodes: { name: string; mesh?: number }[]; meshes: { primitives: { attributes: Record<string, number> }[] }[] }

/** One triangle for every level, with the attributes that the real file has. */
function like(name: string): GLTF {
  const file = readFileSync(`assets/processed/${name}.glb`), json = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString()) as Json;
  const rig = new THREE.Group(), bones = ['hips', 'head', 'hand_R'].map((n) => Object.assign(new THREE.Bone(), { name: n }));
  rig.name = `${name}_rig`;
  rig.userData.clips = JSON.stringify({ idle: { seconds: 1, loop: true } });
  rig.add(...bones);
  const skeleton = new THREE.Skeleton(bones);
  for (const node of json.nodes) {
    if (!/_(LOD\d|CROWD)$/.test(node.name) || node.mesh === undefined) continue;
    const geometry = new THREE.BufferGeometry().setIndex([0, 1, 2]);
    for (const key of Object.keys(json.meshes[node.mesh]!.primitives[0]!.attributes)) {
      const [own, size] = NAMES[key]!;
      geometry.setAttribute(own, new THREE.BufferAttribute(own === 'skinIndex' ? new Uint16Array(3 * size) : new Float32Array(3 * size).map((_, i) => i % 5), size));
    }
    const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial());
    mesh.name = node.name;
    mesh.bind(skeleton);
    rig.add(mesh);
  }
  return { scene: new THREE.Group().add(rig), animations: [new THREE.AnimationClip('idle', 1, [new THREE.QuaternionKeyframeTrack('hips.quaternion', [0, 1], [0, 0, 0, 1, 0, 0, 0, 1])])] } as unknown as GLTF;
}

describe('vertex buffers, of which WebGPU takes eight', () => {
  beforeAll(() => MeshoptSimplifier.ready);

  it('counts what shares a buffer once', () => {
    const geometry = new THREE.BoxGeometry(), data = new THREE.InstancedInterleavedBuffer(new Float32Array(16), 8, 1);
    geometry.setAttribute('a', new THREE.InterleavedBufferAttribute(data, 4, 0));
    geometry.setAttribute('b', new THREE.InterleavedBufferAttribute(data, 4, 4));
    expect(vertexBuffers(new THREE.Mesh(geometry))).toBe(4);
    expect(vertexBuffers(new THREE.InstancedMesh(new THREE.BoxGeometry(), undefined, 5000))).toBe(4);
  });
  it('names what has too many', () => {
    const geometry = new THREE.BoxGeometry();
    for (let i = 0; i < 6; i++) geometry.setAttribute(`own${i}`, new THREE.BufferAttribute(new Float32Array(24), 1));
    const mesh = new THREE.Mesh(geometry);
    mesh.name = 'greedy';
    expect(overfull(new THREE.Group().add(mesh))).toEqual([expect.stringContaining('greedy: 9')]);
  });
  it.each(['villager_a', 'villager_b', 'villager_c', 'villager_d', 'crag_ram'])('a crowd of %s keeps to them, at every level and in the shadow', (name) => {
    const herd = new Herd(name, like(name), 4);
    expect(herd.children.length).toBe(5);
    for (const mesh of herd.children) expect(vertexBuffers(mesh as THREE.Mesh)).toBeLessThanOrEqual(MOST_BUFFERS);
  });
  it('so do the people on the benches, with a buffer left for where each of them sits', () => {
    expect(vertexBuffers(new THREE.Mesh(figure()))).toBeLessThan(MOST_BUFFERS);
  });
});
