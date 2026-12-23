import * as THREE from 'three/webgpu';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const urls = import.meta.glob<string>('/assets/processed/*.glb', { query: '?url', import: 'default', eager: true });

/** Load assets/processed/<name>.glb. */
export function loadAsset(name: string): Promise<GLTF> {
  const url = urls[`/assets/processed/${name}.glb`];
  if (!url) throw new Error(`No processed asset called ${name}`);
  return loader.loadAsync(url);
}

export interface Placement {
  position: [number, number, number];
  /** Turn about the vertical axis, in radians. */
  turn?: number;
  scale?: number | [number, number, number];
}

/** Which level of detail to draw at a distance, given the distance where each lower level starts. */
export function pickLod(distance: number, switchAt: readonly number[]): number {
  let level = 0;
  while (level < switchAt.length && distance >= switchAt[level]!) level++;
  return level;
}

/**
 * Many copies of one model in at most one draw call per level of detail and material.
 * Expects <name>_LOD0, <name>_LOD1 and so on inside the loaded file.
 */
export class InstancedLods extends THREE.Group {
  private readonly levels: THREE.InstancedMesh[][] = [];
  private readonly matrices: THREE.Matrix4[];
  private readonly centres: THREE.Vector3[];
  private assigned = '';

  constructor(gltf: GLTF, name: string, placements: Placement[], private readonly switchAt: readonly number[], shadows = true) {
    super();
    const helper = new THREE.Object3D();
    this.matrices = placements.map(({ position, turn = 0, scale = 1 }) => {
      helper.position.set(...position);
      helper.rotation.set(0, turn, 0);
      if (typeof scale === 'number') helper.scale.setScalar(scale);
      else helper.scale.set(...scale);
      helper.updateMatrix();
      return helper.matrix.clone();
    });
    this.centres = placements.map((p) => new THREE.Vector3(...p.position));
    for (let level = 0; level <= switchAt.length; level++) {
      const node = gltf.scene.getObjectByName(`${name}_LOD${level}`);
      if (!node) throw new Error(`${name}_LOD${level} is missing`);
      const meshes: THREE.InstancedMesh[] = [];
      node.updateMatrixWorld(true);
      node.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        const mesh = new THREE.InstancedMesh(child.geometry, child.material, placements.length);
        mesh.castShadow = mesh.receiveShadow = shadows;
        // Instances spread across the map, so one bounding sphere would never be culled usefully.
        mesh.frustumCulled = false;
        mesh.count = 0;
        meshes.push(mesh);
        this.add(mesh);
      });
      this.levels.push(meshes);
    }
  }

  /** Call when the camera moves. Buffers are only rewritten when some copy changes level. */
  update(camera: THREE.Camera): void {
    const chosen = this.centres.map((c) => pickLod(c.distanceTo(camera.position), this.switchAt));
    const key = chosen.join('');
    if (key === this.assigned) return;
    this.assigned = key;
    this.levels.forEach((meshes, level) => {
      for (const mesh of meshes) {
        mesh.count = 0;
        chosen.forEach((l, i) => l === level && mesh.setMatrixAt(mesh.count++, this.matrices[i]!));
        mesh.visible = mesh.count > 0;
        mesh.instanceMatrix.needsUpdate = true;
      }
    });
  }
}
