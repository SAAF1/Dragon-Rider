import * as THREE from 'three/webgpu';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { ktx2Loader } from '../rendering/ktx2';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const urls = import.meta.glob<string>('/assets/processed/*.glb', { query: '?url', import: 'default', eager: true });

/** True once assets/processed/<name>.glb has been made. */
export const hasAsset = (name: string): boolean => `/assets/processed/${name}.glb` in urls;

/** Load assets/processed/<name>.glb. Throws at once if there is no such model. */
export function loadAsset(name: string): Promise<GLTF> {
  const url = urls[`/assets/processed/${name}.glb`];
  if (!url) throw new Error(`No processed asset called ${name}`);
  return ktx2Loader().then((ktx2) => loader.setKTX2Loader(ktx2).loadAsync(url));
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

export function pickLod(distance: number, switchAt: readonly number[]): number {
  let level = 0;
  while (level < switchAt.length && distance >= switchAt[level]!) level++;
  return level;
}
