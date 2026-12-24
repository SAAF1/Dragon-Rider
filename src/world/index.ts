import * as THREE from 'three/webgpu';
import { buildGreybox } from './greybox';
import { buildTerrain } from './terrain';

/** One part of the world. update runs every frame, before drawing. */
export interface WorldPart {
  object: THREE.Object3D;
  update?: (camera: THREE.Camera, time: number) => void;
}

/** Finished kits are added here, one line each, and replace their section of greybox.ts. */
const PARTS: (() => Promise<WorldPart>)[] = [
  async () => ({ object: buildGreybox() }),
  buildTerrain,
];

export async function buildWorld(): Promise<WorldPart> {
  const parts = await Promise.all(PARTS.map((build) => build()));
  const object = new THREE.Group();
  object.add(...parts.map((p) => p.object));
  return { object, update: (camera, time) => parts.forEach((p) => p.update?.(camera, time)) };
}
