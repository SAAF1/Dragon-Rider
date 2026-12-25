import * as THREE from 'three/webgpu';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { ktx2Loader } from '../rendering/ktx2';

// Unpacking takes tens of milliseconds a model, which would hold up the picture
if (typeof Worker !== 'undefined') MeshoptDecoder.useWorkers?.(2);
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const urls = import.meta.glob<string>('/assets/processed/*.glb', { query: '?url', import: 'default', eager: true });

/** True once assets/processed/<name>.glb has been made. */
export const hasAsset = (name: string): boolean => `/assets/processed/${name}.glb` in urls;

const loaded = new Map<string, Promise<GLTF>>();

async function fetchModel(url: string): Promise<GLTF> {
  const gltf = await loader.setKTX2Loader(await ktx2Loader()).loadAsync(url);
  // The parser keeps the whole file and every part that it cut out of it
  Reflect.deleteProperty(gltf, 'parser');
  return gltf;
}

/** Nodes and materials of its own, on the same shapes, textures and clips. */
export function copyModel(gltf: GLTF): GLTF {
  const scene = clone(gltf.scene) as THREE.Group, made = new Map<THREE.Material, THREE.Material>();
  const own = (m: THREE.Material) => made.get(m) ?? made.set(m, m.clone()).get(m)!;
  scene.traverse((node) => {
    if (node instanceof THREE.Mesh) node.material = Array.isArray(node.material) ? node.material.map(own) : own(node.material as THREE.Material);
  });
  return { ...gltf, scene, scenes: [scene] };
}

/** Load assets/processed/<name>.glb, once for all who ask. Throws at once if there is no such model. The shapes are shared: do not change them. */
export function loadAsset(name: string): Promise<GLTF> {
  const url = urls[`/assets/processed/${name}.glb`];
  if (!url) throw new Error(`No processed asset called ${name}`);
  let model = loaded.get(name);
  if (!model) {
    loaded.set(name, model = fetchModel(url));
    model.catch(() => loaded.delete(name)); // whoever asks again gets another try
  }
  return model.then(copyModel);
}

export interface Placement {
  position: [number, number, number];
  /** Turn about the vertical axis, in radians. */
  turn?: number;
  scale?: number | [number, number, number];
}

/** Which level of detail to draw at a distance, given the distance where each lower level starts. */
const seen = new THREE.Frustum(), whole = new THREE.Matrix4(), ball = new THREE.Sphere();
/** Whether anything of a ball is in the picture. For models whose own bounds do not follow their bones. */
export function inView(camera: THREE.Camera, at: THREE.Vector3, radius: number): boolean {
  seen.setFromProjectionMatrix(whole.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  return seen.intersectsSphere(ball.set(at, radius));
}

/** How much further off than made the finer models stay in use, by the player's setting. */
export const FINE = { reach: 1 };

export function pickLod(distance: number, switchAt: readonly number[]): number {
  let level = 0;
  while (level < switchAt.length && distance >= switchAt[level]! * FINE.reach) level++;
  return level;
}
